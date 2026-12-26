// @vitest-environment happy-dom
// CORR-56 M5 — 사이드바 개인 에이전트 섹션의 에이전트 여러 개(①⑦⑧) · 「새 대화」·닫기·사라짐이 에이전트 안에서 갈린다(②③④) · 가운데 머리(⑤)
// · 목적지 표지 분류 표(⑥ — corral-specs `CORR-56-multi-agent/raw/claude/destination-table.md` N1~N11, 부류마다 한 줄).
// 섹션과 `usePersonalAgent` 를 App 처럼 이어 붙인 하네스로 본다. 가짜 `window.corral` 이 IPC 호출을 적는다.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type ArchiveAgentResult, type CreateAgentResult, type OpenAgentChatResult, type RetainedAgentRow } from '../../../shared/types.js'
import { usePersonalAgent, type PersonalAgentView } from '../hooks/usePersonalAgent.js'
import { agentOfTab } from '../personal-agent.js'
import { AgentChatView } from './AgentChatView.js'
import { archiveRestoreHint, PersonalAgentSection } from './PersonalAgentSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const ROOT = '/agents-root'
/** 에이전트 행 — `paneIds` 마다 탭 하나(`t-<pane>`). 빈 배열이면 workspace 는 있고 탭 0, null 이면 workspace 없음. */
function agent(input: { agentId: string; name?: string | null; workspaceId: string; paneIds: string[] | null }): AgentHomeRow {
  const home = `${ROOT}/${input.agentId}`
  return {
    agentId: input.agentId,
    name: input.name ?? null,
    home,
    tool: { kind: 'ok', tool: 'claude' },
    workspace:
      input.paneIds === null
        ? null
        : {
            workspaceId: input.workspaceId, label: input.agentId, number: 9, agentStatus: 'idle', focused: false,
            tabs: input.paneIds.map((paneId, index) => ({
              tabId: `t-${paneId}`, workspaceId: input.workspaceId, label: '', number: index + 1, order: index, agentStatus: 'idle', focused: false, digest: EMPTY_SESSION_DIGEST,
              panes: [{ paneId, tabId: `t-${paneId}`, workspaceId: input.workspaceId, title: '', agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0), cwd: home, stableCwd: home, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST }],
            })),
          },
  }
}
const homes = (input: { a?: string[] | null; b?: string[] | null; extra?: AgentHomeRow[] } = {}): AgentHomeRow[] => [
  agent({ agentId: 'default', workspaceId: 'wa', paneIds: input.a === undefined ? ['pa1'] : input.a }),
  agent({ agentId: 'bee', name: '회사 비서', workspaceId: 'wb', paneIds: input.b === undefined ? ['pb1'] : input.b }),
  ...(input.extra ?? []),
]

let root: Root
let host: HTMLElement
let view: PersonalAgentView
let calls: Array<[string, unknown]>
let closeRequests: Array<{ tabId: string; onClosed: (closed: readonly string[]) => void }>
let focusCalls: number
let answers: Array<(result: OpenAgentChatResult) => void>
let createReply: CreateAgentResult
let archiveReply: ArchiveAgentResult
let retained: RetainedAgentRow[]

function Harness({ agentHomes }: { agentHomes: AgentHomeRow[] }): React.JSX.Element {
  view = usePersonalAgent({ agentHomes, notify: () => undefined, onShow: () => undefined, intentMark: () => 0, closeTab: (request) => { closeRequests.push(request) }, focusChat: () => { focusCalls += 1 } })
  return (
    <PersonalAgentSection
      agents={agentHomes}
      retained={retained}
      activeTabId={view.open ? view.tabId : null}
      openingAgentId={view.openingAgentId}
      onEnter={view.enter}
      onClose={view.close}
      onNewChat={view.newChat}
      onDismissRetained={(paneId) => calls.push(['dismiss', paneId])}
      onCreate={(name) => window.corral.createAgent({ name })}
      onArchive={(agentId) => window.corral.archiveAgent({ agentId })}
    />
  )
}
const render = (agentHomes: AgentHomeRow[]): void => act(() => root.render(<Harness agentHomes={agentHomes} />))

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  calls = []
  closeRequests = []
  focusCalls = 0
  answers = []
  retained = []
  createReply = { kind: 'created', agentId: 'made', name: 'Made' }
  archiveReply = { kind: 'archived', agentId: 'bee', archivedTo: `${ROOT}/.archive/bee-20261226000000` }
  Reflect.set(window, 'corral', {
    openAgentChat: (input: unknown) => {
      calls.push(['openAgentChat', input])
      return new Promise<OpenAgentChatResult>((resolve) => answers.push(resolve))
    },
    createAgent: async (input: unknown) => {
      calls.push(['createAgent', input])
      return createReply
    },
    archiveAgent: async (input: unknown) => {
      calls.push(['archiveAgent', input])
      return archiveReply
    },
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  for (const element of document.querySelectorAll('[data-modal-scrim]')) element.remove()
})

const q = (selector: string): Element | null => document.querySelector(selector)
const all = (selector: string): Element[] => [...document.querySelectorAll(selector)]
const press = (selector: string): void => {
  const element = q(selector)
  if (!(element instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  act(() => element.click())
}
const pressAsync = async (selector: string): Promise<void> => {
  const element = q(selector)
  if (!(element instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  await act(async () => element.click())
}
const type = (value: string): void => {
  const input = q('[data-agent-create-input]')
  if (!(input instanceof HTMLInputElement)) throw new Error('입력 줄 없음')
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const key = async (name: string): Promise<void> => {
  const input = q('[data-agent-create-input]')
  if (!(input instanceof HTMLInputElement)) throw new Error('입력 줄 없음')
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  })
}
const of = (name: string): unknown[] => calls.filter(([call]) => call === name).map(([, input]) => input)
/** 기다리던 「새 대화」 에 응답한다. */
const answer = async (input: { agentId: string; workspaceId: string; paneId: string }): Promise<void> => {
  await act(async () => answers.shift()?.({ kind: 'opened', agentId: input.agentId, workspaceId: input.workspaceId, tabId: `t-${input.paneId}`, paneId: input.paneId, createdWorkspace: false }))
}

describe('M5① 섹션 — 에이전트마다 행·대화·끝난 대화·「새 대화」 차례', () => {
  it('에이전트 블록 순서 = 조각 순서, 블록 안은 에이전트 행 → 대화 행 → 끝난 대화 → 「새 대화」', () => {
    retained = [{ paneId: 'r-b', tabId: 't-r-b', workspaceId: 'gone', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd: `${ROOT}/bee/memory`, retainedAt: 1 }]
    render(homes({ a: ['pa1', 'pa2'], b: ['pb1'] }))
    expect(all('[data-personal-agent]').map((element) => element.getAttribute('data-personal-agent'))).toEqual(['default', 'bee'])
    expect(all('[data-personal-agent-row] .personal-agent-name').map((element) => element.textContent)).toEqual(['기본 개인 에이전트', '회사 비서'])
    const order = (agentId: string): string[] =>
      [...(q(`[data-personal-agent="${agentId}"]`)?.querySelectorAll('[data-personal-agent-row],[data-agent-chat-row],[data-agent-retained-row],[data-agent-new-chat]') ?? [])].map(
        (element) => element.getAttribute('data-agent-chat-row') ?? element.getAttribute('data-agent-retained-row') ?? (element.hasAttribute('data-agent-new-chat') ? 'new' : 'row'),
      )
    expect(order('default')).toEqual(['row', 't-pa1', 't-pa2', 'new'])
    expect(order('bee')).toEqual(['row', 't-pb1', 'r-b', 'new'])
  })
})

describe('M5② 「새 대화」 는 그 에이전트를 연다', () => {
  it('B 의 「새 대화」 → openAgentChat({agentId: B}), 응답 pane 이 B workspace 에 나타나면 그 대화로 (N8)', async () => {
    render(homes())
    press('[data-agent-new-chat="bee"]')
    expect(of('openAgentChat')).toEqual([{ agentId: 'bee' }])
    await answer({ agentId: 'bee', workspaceId: 'wb', paneId: 'pb2' })
    expect(view.open).toBe(false)
    render(homes({ b: ['pb1', 'pb2'] }))
    expect([view.open, view.tabId]).toEqual([true, 't-pb2'])
    expect(q('[data-agent-chat-row="t-pb2"]')?.getAttribute('aria-current')).toBe('true')
  })
  it('미뤄 둔 열기는 요청한 에이전트의 workspace 에서만 pane 을 찾는다', async () => {
    render(homes())
    press('[data-agent-new-chat="bee"]')
    await answer({ agentId: 'bee', workspaceId: 'wb', paneId: 'px' })
    render(homes({ a: ['pa1', 'px'] }))
    expect(view.open).toBe(false)
  })
})

describe('M5③④ 닫기·사라짐은 같은 에이전트 안에서', () => {
  it('③ 보던 B 대화를 닫으면 이웃은 B 의 다음(없으면 앞) — A 대화로 가지 않는다', () => {
    render(homes({ a: ['pa1', 'pa2'], b: ['pb1', 'pb2'] }))
    act(() => view.enter('t-pb2'))
    act(() => view.close('t-pb2'))
    act(() => closeRequests[0]?.onClosed(['t-pb2']))
    render(homes({ a: ['pa1', 'pa2'], b: ['pb1'] }))
    expect([view.tabId, focusCalls]).toEqual(['t-pb1', 1])
  })
  it('③ B 의 마지막 대화를 닫으면 빈 상태 — A 에 대화가 있어도', () => {
    render(homes({ a: ['pa1'], b: ['pb1'] }))
    act(() => view.enter('t-pb1'))
    act(() => view.close('t-pb1'))
    act(() => closeRequests[0]?.onClosed(['t-pb1']))
    render(homes({ a: ['pa1'], b: [] }))
    expect([view.open, view.tabId, focusCalls]).toEqual([true, null, 0])
  })
  it('④ 보던 B 대화가 닫기 밖의 이유로 사라지면 선택만 비운다', () => {
    render(homes({ b: ['pb1', 'pb2'] }))
    act(() => view.enter('t-pb1'))
    render(homes({ b: ['pb2'] }))
    expect([view.open, view.tabId, focusCalls]).toEqual([true, null, 0])
  })
  it('④ 에이전트 행이 사라져도(보관·밖에서 폴더 빼기) 보던 그 대화면 선택만 비운다', () => {
    render(homes({ b: ['pb1'] }))
    act(() => view.enter('t-pb1'))
    render(homes().slice(0, 1))
    expect([view.open, view.tabId]).toEqual([true, null])
  })
})

describe('M5⑤ 가운데 머리 — 그 대화의 에이전트 화면 이름', () => {
  it('보는 대화의 에이전트(탭 id 로 가름) 이름이 머리에, 모르면 「개인 에이전트」', () => {
    const rows = homes({ b: ['pb1'] })
    const owner = agentOfTab({ agentHomes: rows, tabId: 't-pb1' })
    expect(owner?.agentId).toBe('bee')
    expect(agentOfTab({ agentHomes: rows, tabId: 't-nope' })).toBeNull()
    const props = { chat: null, title: null, home: null, userHome: '/home-of-user', groupState: null, cell: { width: 8, height: 16 }, boxRef: () => undefined, diagnostics: false, focusable: false, focusToken: 0, onResize: () => undefined }
    act(() => root.render(<AgentChatView {...props} agentName="회사 비서" />))
    expect(q('[data-agent-chat-agent]')?.textContent).toBe('회사 비서')
    act(() => root.render(<AgentChatView {...props} agentName={null} />))
    expect(q('[data-agent-chat-agent]')?.textContent).toBe('개인 에이전트')
  })
})

describe('M5⑦ 만들기 입력 줄', () => {
  it('Enter 로 확정 → createAgent({name}), 만든 뒤 입력 줄이 닫힌다', async () => {
    render(homes())
    press('[data-agent-create-open]')
    type('  Work Notes ')
    await key('Enter')
    expect(of('createAgent')).toEqual([{ name: '  Work Notes ' }])
    expect(q('[data-agent-create-input]')).toBeNull()
  })
  it('거절이면 안내를 보이고 입력을 남긴다', async () => {
    createReply = { kind: 'rejected', reason: 'duplicate_name', message: '같은 이름' }
    render(homes())
    press('[data-agent-create-open]')
    type('회사 비서')
    await key('Enter')
    expect(q('[data-agent-create-notice]')?.textContent).toBe('같은 이름의 에이전트가 이미 있습니다')
    const input = q('[data-agent-create-input]')
    expect(input instanceof HTMLInputElement ? input.value : null).toBe('회사 비서')
  })
  it('Esc 로 취소 — IPC 0회, 입력 줄 닫힘', async () => {
    render(homes())
    press('[data-agent-create-open]')
    type('Draft')
    await key('Escape')
    expect(q('[data-agent-create-input]')).toBeNull()
    expect(of('createAgent')).toEqual([])
  })
})

describe('M5⑧ 보관 단추·확인 창', () => {
  it('기본 에이전트 행에는 보관 단추가 없다 · B 는 있다', () => {
    render(homes())
    expect(all('[data-agent-archive]').map((element) => element.getAttribute('data-agent-archive'))).toEqual(['bee'])
  })
  it('누르면 확인 창(되돌리는 법 한 줄 포함), 취소면 IPC 0회', () => {
    render(homes())
    press('[data-agent-archive="bee"]')
    expect(q('[data-agent-archive-confirm="bee"]')).not.toBeNull()
    expect(q('[data-agent-archive-hint]')?.textContent).toBe(archiveRestoreHint('bee'))
    expect(q('[data-agent-archive-hint]')?.textContent).toContain('「bee」 이름으로')
    press('[data-agent-archive-cancel]')
    expect(q('[data-agent-archive-confirm]')).toBeNull()
    press('[data-agent-archive="bee"]')
    press('[data-agent-archive-close]')
    press('[data-agent-archive="bee"]')
    press('[data-modal-scrim]')
    expect(of('archiveAgent')).toEqual([])
  })
  it('「보관」 → archiveAgent({agentId}) 1회, 성공이면 창이 닫힌다 · 거절이면 사유를 창에 보인다', async () => {
    render(homes())
    press('[data-agent-archive="bee"]')
    await pressAsync('[data-agent-archive-ok]')
    expect(of('archiveAgent')).toEqual([{ agentId: 'bee' }])
    expect(q('[data-agent-archive-confirm]')).toBeNull()
    archiveReply = { kind: 'rejected', reason: 'has_panes', message: 'x' }
    press('[data-agent-archive="bee"]')
    await pressAsync('[data-agent-archive-ok]')
    expect(q('[data-agent-archive-error]')?.textContent).toContain('열린 대화를 먼저 닫으세요')
  })
})

describe('M5⑥ 목적지 표지 분류 표 (N1~N11 — 부류마다 한 줄)', () => {
  /** A 의 「새 대화」 를 걸어 두고 동작을 한 뒤 응답 pane 이 나타날 때 화면이 그 대화로 옮겨지나. */
  async function pendingThen(act_: () => Promise<void> | void): Promise<{ open: boolean; tabId: string | null }> {
    render(homes())
    press('[data-agent-new-chat="default"]')
    await act_()
    await answer({ agentId: 'default', workspaceId: 'wa', paneId: 'pa2' })
    render(homes({ a: ['pa1', 'pa2'] }))
    return { open: view.open, tabId: view.tabId }
  }
  it('N1~N3 만들기(입력 줄 열기·Enter 확정·Esc 취소)는 표지가 아니다 — 응답이 화면을 옮긴다', async () => {
    expect(await pendingThen(async () => {
      press('[data-agent-create-open]')
      type('New One')
      await key('Enter')
      press('[data-agent-create-open]')
      await key('Escape')
    })).toEqual({ open: true, tabId: 't-pa2' })
    expect(of('createAgent')).toHaveLength(1)
  })
  it('N4~N6 보관(단추·확인·취소)은 표지가 아니다 — 응답이 화면을 옮긴다', async () => {
    expect(await pendingThen(async () => {
      press('[data-agent-archive="bee"]')
      press('[data-agent-archive-cancel]')
      press('[data-agent-archive="bee"]')
      await pressAsync('[data-agent-archive-ok]')
    })).toEqual({ open: true, tabId: 't-pa2' })
    expect(of('archiveAgent')).toHaveLength(1)
  })
  it('N7 다른 에이전트의 대화 행 클릭은 목적지 — 기다리던 A 응답이 화면을 안 옮긴다', async () => {
    expect(await pendingThen(() => press('[data-agent-chat-row="t-pb1"]'))).toEqual({ open: true, tabId: 't-pb1' })
  })
  it('N9 A 여는 중이면 B 「새 대화」 도 잠김 — openAgentChat 1회', () => {
    render(homes())
    press('[data-agent-new-chat="default"]')
    const button = q('[data-agent-new-chat="bee"]')
    expect(button instanceof HTMLButtonElement && button.disabled).toBe(true)
    press('[data-agent-new-chat="bee"]')
    expect(of('openAgentChat')).toEqual([{ agentId: 'default' }])
  })
  it('N10 다른 에이전트 대화의 ✕ (보던 대화 아님) — 보던 대화 그대로, 포커스 신호 0', () => {
    render(homes({ a: ['pa1'], b: ['pb1', 'pb2'] }))
    act(() => view.enter('t-pa1'))
    press('[data-agent-chat-close="t-pb1"]')
    act(() => closeRequests[0]?.onClosed(['t-pb1']))
    render(homes({ a: ['pa1'], b: ['pb2'] }))
    expect([view.open, view.tabId, focusCalls]).toEqual([true, 't-pa1', 0])
  })
  it('N11 상태 push(다른 에이전트 대화 도착·에이전트 행 생김)는 표지가 아니다 — 보던 대화 그대로, 기다리던 응답은 옮긴다', async () => {
    expect(await pendingThen(() => render(homes({ b: ['pb1', 'pb9'], extra: [agent({ agentId: 'cee', workspaceId: 'wc', paneIds: ['pc1'] })] })))).toEqual({ open: true, tabId: 't-pa2' })
    render(homes({ a: ['pa1', 'pa2'], b: ['pb1', 'pb9', 'pb10'] }))
    expect([view.open, view.tabId]).toEqual([true, 't-pa2'])
  })
})

describe('r1 보강 — F9·R1-11 (렌더러)', () => {
  const docKey = async (input: { key: string; isComposing?: boolean }): Promise<void> => {
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: input.key, isComposing: input.isComposing ?? false, bubbles: true }))
    })
  }
  it('F9 보관 확인 창은 Esc 로 닫힌다 — IPC 0, 조합 중 Esc 는 닫지 않는다', async () => {
    render(homes())
    press('[data-agent-archive="bee"]')
    await docKey({ key: 'Escape', isComposing: true })
    expect(q('[data-agent-archive-confirm]')).not.toBeNull()
    await docKey({ key: 'Escape' })
    expect(q('[data-agent-archive-confirm]')).toBeNull()
    expect(of('archiveAgent')).toEqual([])
  })
  it('F9 만들기 입력 줄 — IME 조합 중 Esc 는 입력 줄을 닫지 않는다, 조합이 끝난 Esc 는 닫는다', async () => {
    render(homes())
    press('[data-agent-create-open]')
    type('회사')
    const input = q('[data-agent-create-input]')
    if (!(input instanceof HTMLInputElement)) throw new Error('입력 줄 없음')
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
    })
    expect(q('[data-agent-create-input]')).not.toBeNull()
    await key('Escape')
    expect(q('[data-agent-create-input]')).toBeNull()
  })
  it('R1-11 보관 요청 중에는 확인 창을 닫지 않는다 — 뒤따라 오는 거절 사유가 창에 보인다', async () => {
    let settle: (result: ArchiveAgentResult) => void = () => undefined
    Reflect.set(window.corral, 'archiveAgent', (input: unknown) => {
      calls.push(['archiveAgent', input])
      return new Promise<ArchiveAgentResult>((resolve) => { settle = resolve })
    })
    render(homes())
    press('[data-agent-archive="bee"]')
    press('[data-agent-archive-ok]')
    press('[data-modal-scrim]')
    await docKey({ key: 'Escape' })
    expect(q('[data-agent-archive-confirm]')).not.toBeNull()
    await act(async () => settle({ kind: 'rejected', reason: 'has_panes', message: 'x' }))
    expect(q('[data-agent-archive-error]')?.textContent).toContain('열린 대화를 먼저 닫으세요')
    expect(of('archiveAgent')).toHaveLength(1)
  })
  it('R1-11 보관 단추 글리프는 지우기 글자(⌫)가 아니고, 만들기·보관 단추는 닫기 클래스를 쓰지 않는다', () => {
    render(homes())
    expect(q('[data-agent-archive="bee"]')?.textContent).not.toContain('⌫')
    expect(q('[data-agent-archive="bee"]')?.classList.contains('personal-agent-dismiss')).toBe(false)
    expect(q('[data-agent-create-open]')?.classList.contains('personal-agent-dismiss')).toBe(false)
  })
  it('G2 집 폴더가 심링크인 행(unsafe_home)은 사유를 보인다', () => {
    const rows = homes()
    const unsafe: AgentHomeRow = { ...rows[0], agentId: 'default', name: null, home: `${ROOT}/default`, tool: { kind: 'unsafe_home', reason: '집 폴더가 심링크라 열지 않는다' }, workspace: null }
    render([unsafe, ...rows.slice(1)])
    expect(q('[data-personal-agent-notice="unsafe_home"]')?.textContent).toContain('심링크')
  })
})

describe('r3 보강 — F15 (렌더러)', () => {
  it('F15·R3-03 만들기 거절 뒤 입력 줄에 포커스가 돌아온다 — 곧바로 Esc 로 닫을 수 있다', async () => {
    let settle: (result: CreateAgentResult) => void = () => undefined
    Reflect.set(window.corral, 'createAgent', (input: unknown) => {
      calls.push(['createAgent', input])
      return new Promise<CreateAgentResult>((resolve) => { settle = resolve })
    })
    render(homes())
    press('[data-agent-create-open]')
    type('Bee')
    const input = q('[data-agent-create-input]')
    if (!(input instanceof HTMLInputElement)) throw new Error('입력 줄 없음')
    input.focus()
    await key('Enter')
    expect(input.disabled).toBe(true)
    // Chromium 은 disabled 가 된 입력의 포커스를 잃게 한다 — jsdom 은 안 하고 disabled 입력의 blur 도 무시하니, 다른 곳으로 옮겨 같은 상태를 만든다.
    const elsewhere = document.createElement('button')
    document.body.append(elsewhere)
    act(() => elsewhere.focus())
    expect(document.activeElement).toBe(elsewhere)
    await act(async () => settle({ kind: 'rejected', reason: 'duplicate_name', message: '같은 이름' }))
    expect(q('[data-agent-create-notice]')).not.toBeNull()
    expect(document.activeElement).toBe(q('[data-agent-create-input]'))
    await key('Escape')
    expect(q('[data-agent-create-input]')).toBeNull()
    elsewhere.remove()
  })
})
