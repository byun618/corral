// @vitest-environment happy-dom
// 개인 에이전트 대화 화면 렌더 (CORR-51 C1~C8·C10 · 상태 표 S1~S10) — 가짜 `window.corral` 로 기록 프레임·입력 결과·신뢰 창 판독을 넣는다.
// 말풍선·질문·경로는 전부 지어낸 것(시안 문구 수준). 키는 실제 DOM 이벤트로 넣는다.
import { act } from 'react'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import type { SkipResult, TalkEvent, TalkFrame, TalkInputState, TalkItem, TalkRequestResult, TrustResult, TrustScreen } from '../../../shared/agent-talk.js'
import { EMPTY_SESSION_DIGEST, type AgentStatus, type PaneRow, type TabRow } from '../../../shared/types.js'
import { BLOCKED_GRACE_MS, TalkStore, talkStore } from '../agent-talk.js'
import { AgentChatView } from './AgentChatView.js'
import { AgentTalkView, TALK_TEXT } from './AgentTalkView.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const T = Date.parse('2026-12-01T01:00:00.000Z')
const HOME = '/Users/Shared/c51-home/agents/default'
const USER_HOME = '/Users/Shared/c51-home'

type Calls = { kind: string; input: unknown }[]
let calls: Calls
let eventListeners: ((event: TalkEvent) => void)[]
let inputListeners: ((state: TalkInputState) => void)[]
let screen: TrustScreen
let screenReply: () => Promise<TrustScreen>
let skipReply: () => Promise<SkipResult>
let sendReply: () => Promise<TalkRequestResult>
let trustReply: () => Promise<TrustResult>
let requestReply: TalkRequestResult
let root: Root
let host: HTMLElement

function pane(input: { paneId: string; status?: AgentStatus; observedAt?: number; session?: string }): PaneRow {
  return {
    paneId: input.paneId,
    tabId: `t-${input.paneId}`,
    workspaceId: 'wa',
    title: '',
    agent: 'claude',
    agentStatus: input.status ?? 'idle',
    agentState: emptyAgentState(input.observedAt ?? 1),
    cwd: HOME,
    stableCwd: HOME,
    focused: true,
    agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: input.session ?? `s-${input.paneId}` },
    digest: EMPTY_SESSION_DIGEST,
  }
}

const prompt = (id: number, at: number | null, text: string): TalkItem => ({ id, kind: 'prompt', at, body: { text, clipped: null } })
const reply = (id: number, at: number | null, text: string): TalkItem => ({ id, kind: 'reply', at, body: { text, clipped: null } })
const QUESTION = (state: 'pending' | 'answered' | 'closed'): Extract<TalkItem, { kind: 'question' }> => ({
  id: 5,
  kind: 'question',
  at: T + 2000,
  call: 'call-dir',
  digest: 'dg-1',
  questions: [{ question: '어떤 방향으로 줄일까요?', header: '방향', multiSelect: false, options: [{ label: '성과 중심', description: '숫자로 말할 수 있는 결과 두 개만' }, { label: '한 줄 요약', description: '첫 문단을 한 줄로' }] }],
  state,
  answer: state === 'answered' ? '성과 중심' : null,
  clipped: false,
})

beforeEach(() => {
  calls = []
  eventListeners = []
  inputListeners = []
  screen = { kind: 'none' }
  screenReply = async () => screen
  skipReply = async () => ({ ok: true })
  sendReply = async () => requestReply
  trustReply = async () => ({ ok: true })
  requestReply = { ok: true }
  const api = {
    onAgentTalkEvent: (listener: (event: TalkEvent) => void) => {
      eventListeners.push(listener)
      return () => {
        eventListeners = eventListeners.filter((one) => one !== listener)
      }
    },
    agentTalkSubscribe: async (input: { subId: string; paneId: string }) => {
      calls.push({ kind: 'subscribe', input })
      return { ok: true, subId: input.subId }
    },
    agentTalkUnsubscribe: (input: unknown) => calls.push({ kind: 'unsubscribe', input }),
    agentTalkSend: async (input: unknown) => {
      calls.push({ kind: 'send', input })
      return sendReply()
    },
    agentTalkSkip: async (input: unknown) => {
      calls.push({ kind: 'skip', input })
      return skipReply()
    },
    agentTalkAnswer: async (input: unknown) => {
      calls.push({ kind: 'answer', input })
      return requestReply
    },
    agentTalkStop: async (input: unknown) => {
      calls.push({ kind: 'stop', input })
      return requestReply
    },
    agentTalkCancel: (input: unknown) => calls.push({ kind: 'cancel', input }),
    agentTalkTrace: (input: unknown) => calls.push({ kind: 'trace', input }),
    onAgentTalkInput: (listener: (state: TalkInputState) => void) => {
      inputListeners.push(listener)
      return () => undefined
    },
    agentTalkScreen: async (input: unknown) => {
      calls.push({ kind: 'screen', input })
      return screenReply()
    },
    agentTalkTrust: async (input: unknown) => {
      calls.push({ kind: 'trust', input })
      return trustReply()
    },
    agentTalkReveal: async (input: unknown) => {
      calls.push({ kind: 'reveal', input })
      return { ok: true }
    },
  }
  Reflect.set(window, 'corral', new Proxy(api, { get: (target, key) => (typeof key === 'string' && key in target ? Reflect.get(target, key) : () => () => undefined) }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const q = (selector: string): HTMLElement | null => host.querySelector(selector)
const all = (selector: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(selector)]
const flush = (): Promise<void> => act(async () => {
  await new Promise((done) => setTimeout(done, 0))
})
const of = (kind: string): unknown[] => calls.filter((call) => call.kind === kind).map((call) => call.input)
const subIdOf = (paneId: string): string => {
  const found = [...of('subscribe')].reverse().find((input) => Reflect.get(Object(input), 'paneId') === paneId)
  const subId = Reflect.get(Object(found), 'subId')
  if (typeof subId !== 'string') throw new Error(`구독 없음 ${paneId}`)
  return subId
}
const frame = async (paneId: string, value: TalkFrame, subId = subIdOf(paneId)): Promise<void> => {
  await act(async () => {
    for (const listener of eventListeners) listener({ subId, frame: value })
  })
}
const result = async (state: TalkInputState): Promise<void> => {
  await act(async () => {
    for (const listener of inputListeners) listener(state)
  })
}
const key = async (target: Element, init: KeyboardEventInit & { keyCode?: number }): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  if (init.keyCode !== undefined) Object.defineProperty(event, 'keyCode', { value: init.keyCode })
  await act(async () => {
    target.dispatchEvent(event)
  })
  await flush()
  return event
}
const click = async (selector: string): Promise<void> => {
  const element = q(selector)
  if (element === null) throw new Error(`없음 ${selector}`)
  await act(async () => {
    element.click()
  })
  await flush()
}
const type = async (target: HTMLTextAreaElement | HTMLInputElement, text: string): Promise<void> => {
  const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (setter === undefined) throw new Error('value setter 없음')
    setter.call(target, text)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const textarea = (): HTMLTextAreaElement => {
  const element = q('[data-agent-talk-textarea]')
  if (!(element instanceof HTMLTextAreaElement)) throw new Error('입력창 없음')
  return element
}

type ViewProps = { tabId?: string; pane?: PaneRow; store?: TalkStore; now?: () => number; onTerminal?: () => void; focusToken?: number; trustPollMs?: number }
let store: TalkStore
let terminalCalls = 0
async function render(props: ViewProps = {}): Promise<void> {
  await act(async () => {
    root.render(
      createElement(AgentTalkView, {
        tabId: props.tabId ?? 'ta',
        pane: props.pane ?? pane({ paneId: 'pa1' }),
        home: HOME,
        userHome: USER_HOME,
        focusable: true,
        focusToken: props.focusToken ?? 0,
        onTerminal: props.onTerminal ?? (() => (terminalCalls += 1)),
        store: props.store ?? store,
        now: props.now ?? (() => T),
        trustPollMs: props.trustPollMs ?? 60_000,
      }),
    )
  })
  await flush()
}

beforeEach(() => {
  store = new TalkStore()
  terminalCalls = 0
})

describe('C1 대화 그리기', () => {
  it('C1①~⑤ 사용자 말풍선 · 답 마크다운(목록·코드·링크) · 도구 접힌 한 줄(펼치기) · 파일 링크 · 턴 끝 「완료 · 14초」', async () => {
    await render()
    await frame('pa1', {
      kind: 'page',
      reset: true,
      items: [
        prompt(1, T, 'inbox 에 던져 둔 거랑 내일 일정 보고 오늘 할 일 정리해 줘'),
        { id: 2, kind: 'tools', at: T + 1000, tools: [{ name: 'Read', target: 'inbox/a.md', status: 'ok' }, { name: 'Glob', target: 'inbox/*', status: 'error' }], count: 2 },
        reply(3, T + 14_000, '오늘은 세 가지만 하면 돼요.\n\n- 오후 3시 치과\n- 영수증 두 장 정리\n\n```\n코드 줄\n```\n\n「목요일 저녁은 운동」 을 `MEMORY.md` 에 적어 뒀어요. [안내](https://example.com/guide)'),
      ],
    })
    expect(q('[data-agent-talk-item="prompt"]')?.textContent).toBe('inbox 에 던져 둔 거랑 내일 일정 보고 오늘 할 일 정리해 줘')
    const replyBox = q('[data-agent-talk-item="reply"]')
    expect(replyBox?.querySelectorAll('li')).toHaveLength(2)
    expect(replyBox?.querySelector('pre code')?.textContent).toContain('코드 줄')
    expect(replyBox?.querySelector('a[data-md-link="external"]')?.textContent).toBe('안내')
    // ③ 접힌 한 줄 — 누르면 도구마다 이름·대상·결과.
    expect(q('[data-agent-talk-tool-toggle]')?.textContent).toContain('Glob inbox/* · 도구 2개')
    expect(q('[data-agent-talk-tool-list]')).toBeNull()
    await click('[data-agent-talk-tool-toggle]')
    expect(all('[data-agent-talk-tool-list] li').map((li) => li.textContent)).toEqual(['Readinbox/a.md완료', 'Globinbox/*오류'])
    // ④ 파일 링크 — 누르면 main 에 그 경로(보인 모양 그대로)로 Finder 보이기를 청한다.
    expect(q('[data-md-path="MEMORY.md"]')).not.toBeNull()
    expect(q('pre [data-md-path]')).toBeNull()
    await click('[data-md-path="MEMORY.md"]')
    expect(of('reveal')).toEqual([{ paneId: 'pa1', path: 'MEMORY.md' }])
    // ⑤ 턴 끝.
    expect(q('[data-agent-talk-turn-end]')?.textContent).toBe('완료 · 14초')
  })
  it('C1 살아 있는 갱신 — 바뀐 말풍선 프레임이 오면 그 자리에서 다시 그린다', async () => {
    await render()
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '첫 지시')] })
    await frame('pa1', { kind: 'items', items: [reply(2, T + 3000, '첫 답')] })
    expect(all('[data-agent-talk-item]').map((element) => element.getAttribute('data-agent-talk-item'))).toEqual(['prompt', 'reply'])
  })
  it('C1 세션이 아직 없으면(기동 직후·신뢰 창) 오류 없이 시작 중 안내', async () => {
    await render()
    expect(q('[data-agent-talk-empty]')?.getAttribute('data-agent-talk-empty')).toBe('loading')
    await frame('pa1', { kind: 'unavailable', reason: 'no_session', retrying: true })
    expect(q('[data-agent-talk-empty]')?.textContent).toBe('Claude Code 를 시작하는 중이에요')
  })
})

describe('C2 입력창', () => {
  it('C2① Enter 보내기 · ⇧Enter 줄바꿈 · IME 조합 중 Enter 는 보내지 않는다', async () => {
    await render()
    await type(textarea(), '한글 조합')
    await key(textarea(), { key: 'Enter', isComposing: true })
    await key(textarea(), { key: 'Enter', keyCode: 229 })
    const shift = await key(textarea(), { key: 'Enter', shiftKey: true })
    expect(shift.defaultPrevented).toBe(false)
    expect(of('send')).toEqual([])
    // r1 G6 — 막지 않은 ⇧Enter 는 브라우저가 줄을 넣는다(happy-dom 은 기본 동작을 안 하므로 그 입력을 그대로 넣는다) — 초안에 줄이 늘고, 보내면 줄바꿈째 간다.
    await type(textarea(), '한글 조합\n둘째 줄')
    expect(textarea().value.split('\n')).toHaveLength(2)
    expect(store.draftOf('ta')).toBe('한글 조합\n둘째 줄')
    expect(of('send')).toEqual([])
    await key(textarea(), { key: 'Enter' })
    expect(of('send')).toMatchObject([{ paneId: 'pa1', text: '한글 조합\n둘째 줄' }])
    // S9 — 받아들여지면 초안이 빈다.
    expect(textarea().value).toBe('')
  })
  it('C2② 빈 글·공백만은 보내지 않는다', async () => {
    await render()
    await type(textarea(), '   \n  ')
    await key(textarea(), { key: 'Enter' })
    expect(of('send')).toEqual([])
  })
  it('C2④ `/` 로 시작하는 글은 보내지 않고 「터미널」 로 안내(초안은 남는다)', async () => {
    await render()
    await type(textarea(), '/clear')
    await key(textarea(), { key: 'Enter' })
    expect(of('send')).toEqual([])
    expect(q('[data-agent-talk-notice]')?.textContent).toContain(TALK_TEXT.slash)
    expect(textarea().value).toBe('/clear')
    await click('[data-agent-talk-notice] button')
    expect(terminalCalls).toBe(1)
  })
  it('C2⑤·S9 초안은 대화마다 — 다른 대화로 갔다 와도 남고, 거절이면 그대로', async () => {
    await render({ tabId: 'ta', pane: pane({ paneId: 'pa1' }) })
    await type(textarea(), 'A 에 쓰던 글')
    await render({ tabId: 'tb', pane: pane({ paneId: 'pb1' }) })
    expect(textarea().value).toBe('')
    await render({ tabId: 'ta', pane: pane({ paneId: 'pa1' }) })
    expect(textarea().value).toBe('A 에 쓰던 글')
    requestReply = { ok: false, reason: 'not_ready' }
    await key(textarea(), { key: 'Enter' })
    expect(textarea().value).toBe('A 에 쓰던 글')
    expect(q('[data-agent-talk-notice]')?.textContent).toContain('보내지 못했습니다')
  })
})

describe('C3 작업 중 표시·멈추기', () => {
  it('C3①·S4·S5 「작업 중 · m:ss」(시작 = 그 턴 사용자 기록 시각) + 진행 중 도구 한 줄', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }), now: () => T + 72_000 })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '교토 숙소 비교해 줘'), { id: 2, kind: 'tools', at: T + 1000, tools: [{ name: 'WebSearch', target: '료칸 1박 가격', status: 'running' }], count: 1 }] })
    expect(q('[data-agent-talk-working]')?.textContent).toContain('작업 중 · 1:12')
    expect(q('[data-agent-talk-running]')?.textContent).toBe('WebSearch 료칸 1박 가격')
    // 턴이 진행 중이라 턴 끝 표지는 없다.
    expect(q('[data-agent-talk-turn-end]')).toBeNull()
  })
  it('S4 그 턴 사용자 기록에 시각이 없으면 경과를 그리지 않는다(메우지 않음)', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }), now: () => T + 72_000 })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, null, '시각 없는 지시')] })
    expect(q('[data-agent-talk-elapsed]')?.getAttribute('data-agent-talk-elapsed')).toBe('')
    expect(q('[data-agent-talk-working]')?.textContent).not.toContain(':')
  })
  it('C3② 초안이 없으면 Esc 로 멈추기 1회 · 멈추기 단추도 같은 길', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await key(textarea(), { key: 'Escape' })
    expect(of('stop')).toMatchObject([{ paneId: 'pa1' }])
    await click('[data-agent-talk-stop]')
    expect(of('stop')).toHaveLength(2)
  })
  it('C3② 해석 — 입력창에 초안이 있으면 첫 Esc 는 입력창에서 빠지기만(초안 유지), 다음 Esc 가 멈춘다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await type(textarea(), '쓰던 글')
    await act(async () => textarea().focus())
    await key(textarea(), { key: 'Escape' })
    expect(of('stop')).toEqual([])
    expect(textarea().value).toBe('쓰던 글')
    expect(document.activeElement).toBe(q('[data-agent-talk]'))
    await key(q('[data-agent-talk]')!, { key: 'Escape' })
    expect(of('stop')).toHaveLength(1)
  })
  it('C3③·S8 작업 중 보냄 — 대기 글로 남고 「이번 답이 끝난 뒤」 안내, 들어감이 오면 사라진다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.workingHint)
    await type(textarea(), '가격은 1박 기준으로')
    await key(textarea(), { key: 'Enter' })
    const requestId = String(Reflect.get(Object(of('send')[0]), 'requestId'))
    await result({ requestId, op: 'send', state: 'queued', wait: 'turn', reason: null })
    expect(q('[data-agent-talk-pending]')?.textContent).toContain('가격은 1박 기준으로')
    await click('[data-agent-talk-pending] button')
    expect(of('cancel')).toEqual([{ requestId }])
    await result({ requestId, op: 'send', state: 'delivered', wait: null, reason: null })
    expect(q('[data-agent-talk-pending]')).toBeNull()
  })
  it('S4 r1 R1-7 — 답으로 끝난 턴 뒤 새 working 이 오면 새 사용자 기록 전까지 경과를 그리지 않는다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 1 }), now: () => T + 300_000 })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '앞 지시'), reply(2, T + 1000, '앞 답')] })
    await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: 2 }), now: () => T + 300_000 })
    expect(q('[data-agent-talk-working]')).not.toBeNull()
    expect(q('[data-agent-talk-elapsed]')?.getAttribute('data-agent-talk-elapsed')).toBe('')
    expect(q('[data-agent-talk-working]')?.textContent).not.toContain('5:00')
    // 새 턴의 사용자 기록이 오면 그 시각부터.
    await frame('pa1', { kind: 'items', items: [prompt(3, T + 290_000, '새 지시')] })
    expect(q('[data-agent-talk-working]')?.textContent).toContain('작업 중 · 0:10')
  })
  it('S4 r1 R1-7 — working 이 이어지며 같은 턴에 말풍선이 붙으면(답 뒤 도구) 그 턴 시작으로 다시 그린다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: 2 }), now: () => T + 60_000 })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), reply(2, T + 1000, '먼저 찾아볼게요')] })
    expect(q('[data-agent-talk-elapsed]')?.getAttribute('data-agent-talk-elapsed')).toBe('')
    await frame('pa1', { kind: 'items', items: [{ id: 3, kind: 'tools', at: T + 2000, tools: [{ name: 'Read', target: 'notes.md', status: 'running' }], count: 1 }] })
    expect(q('[data-agent-talk-working]')?.textContent).toContain('작업 중 · 1:00')
  })
  it('r1 R1-4 — 보내기 통로가 거부돼도 다음 Enter 가 다시 보낸다(초안 유지 · 안내)', async () => {
    sendReply = async () => {
      throw new Error('ipc gone')
    }
    await render()
    await type(textarea(), '다시 보낼 글')
    await key(textarea(), { key: 'Enter' })
    expect(of('send')).toHaveLength(1)
    expect(textarea().value).toBe('다시 보낼 글')
    expect(q('[data-agent-talk-notice]')?.textContent).toContain('보내지 못했습니다 (ipc)')
    sendReply = async () => requestReply
    await key(textarea(), { key: 'Enter' })
    expect(of('send')).toHaveLength(2)
  })
})

describe('C4 질문 카드', () => {
  const pendingQuestion = async (): Promise<void> => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '자기소개 첫 문단을 더 짧게 다듬어 줘'), reply(2, T + 1000, '방향을 골라 주세요.'), QUESTION('pending')] })
  }
  it('C4①·S1 카드 — 머리글·문항·선택지 라벨+설명·「직접 입력…」·[건너뛰기][답하기] · S2 입력창 잠금(초안 유지)', async () => {
    store.setDraft({ tabId: 'ta', text: '잠금 전에 쓰던 글' })
    await pendingQuestion()
    const card = q('[data-agent-talk-question]')
    expect(card?.textContent).toContain('● 답을 기다리는 중')
    expect(card?.textContent).toContain('방향')
    expect(card?.textContent).toContain('어떤 방향으로 줄일까요?')
    expect(all('[data-agent-talk-option]').map((option) => option.textContent)).toEqual(['○성과 중심숫자로 말할 수 있는 결과 두 개만', '○한 줄 요약첫 문단을 한 줄로'])
    expect(q('.agent-talk-other-input')?.getAttribute('placeholder')).toBe('직접 입력…')
    expect(q('[data-agent-talk-skip]')?.textContent).toBe('건너뛰기')
    expect(q('[data-agent-talk-answer]')?.textContent).toBe('답하기')
    expect(textarea().disabled).toBe(true)
    expect(textarea().placeholder).toBe(TALK_TEXT.questionLock)
    expect(textarea().value).toBe('잠금 전에 쓰던 글')
    expect(q('[data-agent-talk-hint]')?.textContent).toContain(TALK_TEXT.questionHint)
  })
  it('C4②③ ↓ 고르기 · Enter 답하기 → 폰과 같은 답 경로(질문 id·호출 id·지문 + 고른 번호) · S3 보내는 중', async () => {
    await pendingQuestion()
    const card = q('[data-agent-talk-question]')!
    await key(card, { key: 'ArrowDown' })
    await key(card, { key: 'Enter' })
    expect(of('answer')).toMatchObject([{ paneId: 'pa1', question: 5, call: 'call-dir', digest: 'dg-1', answers: [{ choices: [1], other: null }] }])
    expect(q('[data-agent-talk-answer]')?.textContent).toBe('보내는 중…')
  })
  it('C4 직접 입력 — 글을 쓰고 Enter 면 other 로 답한다', async () => {
    await pendingQuestion()
    const input = q('.agent-talk-other-input')
    if (!(input instanceof HTMLInputElement)) throw new Error('직접 입력 없음')
    await act(async () => input.focus())
    await type(input, '두 문장으로')
    await key(input, { key: 'Enter' })
    expect(of('answer')).toMatchObject([{ answers: [{ choices: [], other: '두 문장으로' }] }])
  })
  it('C4④ Esc 건너뛰기 = 건너뛰기 길(멈추기 아님 — r1 G3) · 단추도 같은 길', async () => {
    await pendingQuestion()
    await key(q('[data-agent-talk-question]')!, { key: 'Escape' })
    expect(of('skip')).toEqual([{ paneId: 'pa1' }])
    expect(of('stop')).toEqual([])
    expect(of('answer')).toEqual([])
  })
  it('C4④ r1 G3 — 카드는 기록으로 섰는데 herdr 는 아직 working: 건너뛰기가 멈추기(턴 중단)로 가지 않고 안내만', async () => {
    skipReply = async () => ({ ok: false, reason: 'not_waiting' })
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), QUESTION('pending')] })
    expect(q('[data-agent-talk-question]')).not.toBeNull()
    await key(q('[data-agent-talk-question]')!, { key: 'Escape' })
    expect(of('stop')).toEqual([])
    expect(of('skip')).toEqual([{ paneId: 'pa1' }])
    expect(q('[data-agent-talk-notice]')?.textContent).toContain('질문이 아직 그 터미널에 뜨지 않았어요')
  })
  it('C4④ r1 G3 — 막힘 + 사유 unknown + digest 빈 장면(F9·agent-dot 실측 모양)에서도 건너뛰기는 그 길로 — stop_hidden 아님', async () => {
    await render({ pane: { ...pane({ paneId: 'pa1', status: 'blocked' }), agentState: { ...emptyAgentState(1), blockedReason: 'unknown' } } })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    await click('[data-agent-talk-question] [data-agent-talk-skip]')
    expect(of('skip')).toEqual([{ paneId: 'pa1' }])
    expect(of('stop')).toEqual([])
    expect(q('[data-agent-talk-notice]')).toBeNull()
  })
  it('r2 R2-1 — 건너뛰기가 진행 중이면 Esc 를 또 눌러도(단추+Esc) 요청은 1회', async () => {
    let resolve: (value: SkipResult) => void = () => undefined
    skipReply = () => new Promise((done) => (resolve = done))
    await pendingQuestion()
    const card = q('[data-agent-talk-question]')!
    await key(card, { key: 'Escape' })
    await key(card, { key: 'Escape', repeat: true })
    await click('[data-agent-talk-question] [data-agent-talk-skip]')
    expect(of('skip')).toHaveLength(1)
    await act(async () => resolve({ ok: true }))
    await flush()
    await key(card, { key: 'Escape' })
    expect(of('skip')).toHaveLength(2)
  })
  it('r3 R3-3 — 건너뛰기 응답이 상태가 바뀐 뒤에 오면(working → blocked) 낡은 실패 안내를 걸지 않는다', async () => {
    let resolve: (value: SkipResult) => void = () => undefined
    skipReply = () => new Promise((done) => (resolve = done))
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), QUESTION('pending')] })
    await key(q('[data-agent-talk-question]')!, { key: 'Escape' })
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await act(async () => resolve({ ok: false, reason: 'not_waiting' }))
    await flush()
    expect(q('[data-agent-talk-question]')).not.toBeNull()
    expect(q('[data-agent-talk-notice]')).toBeNull()
  })
  it('r2 R2-7 — 건너뛰기 실패 안내는 카드·상태가 바뀌면 지운다', async () => {
    skipReply = async () => ({ ok: false, reason: 'not_waiting' })
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), QUESTION('pending')] })
    await key(q('[data-agent-talk-question]')!, { key: 'Escape' })
    expect(q('[data-agent-talk-notice]')?.textContent).toContain('질문이 아직 그 터미널에 뜨지 않았어요')
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    expect(q('[data-agent-talk-notice]')).toBeNull()
  })
  it('C4① 못 그리는 모양(덜어 낸 질문)은 「터미널에서 답하기」', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [{ ...QUESTION('pending'), clipped: true }] })
    expect(q('[data-agent-talk-option]')).toBeNull()
    await click('[data-agent-talk-terminal]')
    expect(terminalCalls).toBe(1)
  })
  it('C4⑥ 막혔는데 기록에 짝 없는 질문이 없고 신뢰 창도 아니면 「터미널에서 답하세요」 + [터미널]', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시')] })
    expect(q('[data-agent-talk-blocked]')?.textContent).toContain('터미널에서 답하세요')
    expect(textarea().disabled).toBe(true)
    await click('[data-agent-talk-blocked] button')
    expect(terminalCalls).toBe(1)
  })
})

describe('C5 요청 없이 닫힘', () => {
  it('C5ⓐ·S1·S2 폰에서 답함 — 데스크톱 요청 0, 기록에 답만 오면 카드·잠금이 풀린다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), QUESTION('pending')] })
    expect(q('[data-agent-talk-question]')).not.toBeNull()
    await frame('pa1', { kind: 'items', items: [QUESTION('answered')] })
    await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: 2 }) })
    expect(q('[data-agent-talk-question]')).toBeNull()
    expect(textarea().disabled).toBe(false)
    expect(of('answer')).toEqual([])
    expect(q('[data-agent-talk-question-state="answered"]')?.textContent).toContain('성과 중심')
  })
  it('C5ⓑ 터미널에서 직접 답함 — 상태가 막힘 그대로여도 기록의 답으로 카드가 닫힌다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    await frame('pa1', { kind: 'items', items: [QUESTION('answered')] })
    expect(q('[data-agent-talk-question]')).toBeNull()
    expect(of('answer')).toEqual([])
  })
  it('C5ⓒ·S3 데스크톱 답 보내는 중 다른 경로 답이 먼저 기록되면 카드는 되살아나지 않고 결과만 받는다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    await key(q('[data-agent-talk-question]')!, { key: 'ArrowDown' })
    await click('[data-agent-talk-answer]')
    const requestId = String(Reflect.get(Object(of('answer')[0]), 'requestId'))
    await frame('pa1', { kind: 'items', items: [QUESTION('answered')] })
    expect(q('[data-agent-talk-question]')).toBeNull()
    await result({ requestId, op: 'answer', state: 'failed', wait: null, reason: 'question_closed' })
    expect(q('[data-agent-talk-question]')).toBeNull()
    expect(q('[data-agent-talk-notice]')?.textContent).toContain('질문이 이미 닫혔습니다')
    expect(store.answeringOf('ta')).toBeNull()
  })
  it('C5ⓓ·S4·S5 터미널에서 Esc 로 턴 중단 — 작업 중 표시·진행 중 도구가 지워진다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), { id: 2, kind: 'tools', at: T, tools: [{ name: 'Bash', target: 'ls', status: 'running' }], count: 1 }] })
    expect(q('[data-agent-talk-running]')).not.toBeNull()
    await frame('pa1', { kind: 'items', items: [{ id: 2, kind: 'tools', at: T, tools: [{ name: 'Bash', target: 'ls', status: 'unknown' }], count: 1 }, { id: 3, kind: 'note', at: T + 5000, note: 'interrupted', text: null }] })
    await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 2 }) })
    expect(q('[data-agent-talk-working]')).toBeNull()
    expect(q('[data-agent-talk-running]')).toBeNull()
    expect(q('[data-agent-talk-turn-end]')?.textContent).toBe('중단됨')
    expect(of('stop')).toEqual([])
  })
  it('C5ⓔ·S6 신뢰 창을 터미널에서 직접 치움 — 상태 발행 때 다시 읽어 카드가 지워진다', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked', observedAt: 10 }) })
    expect(q('[data-agent-talk-trust]')).not.toBeNull()
    expect(textarea().placeholder).toBe(TALK_TEXT.trustLock)
    // 막힘이 아닌 상태가 발행되면 판독 없이 지워진다.
    await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 13 }) })
    expect(q('[data-agent-talk-trust]')).toBeNull()
  })
  it('C5ⓔ·S6 r1 G1 — 같은 blocked 스냅샷이 그대로 다시 발행되고(observedAt 불변) 화면만 바뀌어도 주기 재판독으로 카드가 진다', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    const blocked = pane({ paneId: 'pa1', status: 'blocked', observedAt: 10 })
    await render({ pane: blocked, trustPollMs: 20 })
    expect(q('[data-agent-talk-trust]')).not.toBeNull()
    // 터미널에서 신뢰를 끝냈는데 다음 막힘 창이 바로 떠 herdr 는 같은 blocked — 상태는 그대로 재발행.
    screen = { kind: 'none' }
    await render({ pane: blocked, trustPollMs: 20 })
    await act(async () => {
      await new Promise((done) => setTimeout(done, 60))
    })
    expect(q('[data-agent-talk-trust]')).toBeNull()
    expect(q('[data-agent-talk-blocked]')?.textContent).toContain('터미널에서 답하세요')
  })
})

describe('C6 신뢰 카드', () => {
  it('C6② 시안 문구 · 집 경로(~ 로 줄임) · [나가기][신뢰하고 시작] · 설정 파일을 고치지 않는다는 안내', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    const card = q('[data-agent-talk-trust]')
    expect(card?.textContent).toContain('● Claude Code 가 묻는 중')
    expect(card?.textContent).toContain('이 폴더를 신뢰할까요?')
    expect(card?.textContent).toContain('~/agents/default')
    expect(card?.textContent).toContain('고른 답은 그 터미널에 그대로 전해진다 — corral 은 Claude 설정 파일을 고치지 않는다')
    expect(card?.textContent).toContain('「나가기」 를 고르면 이 대화의 Claude Code 가 끝나요.')
  })
  it('C6③ 「신뢰하고 시작」 → 그 pane 에 trust · 재판독 실패면 터미널로 안내 · C6④ 「나가기」 → exit', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    trustReply = async () => ({ ok: false, reason: 'not_selected' })
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await click('[data-agent-talk-trust-yes]')
    expect(of('trust')).toEqual([{ paneId: 'pa1', choice: 'trust' }])
    expect(q('[data-agent-talk-trust-failed]')?.textContent).toContain('「터미널」 에서 고르세요')
    await click('[data-agent-talk-trust-failed] button')
    expect(terminalCalls).toBe(1)
    trustReply = async () => ({ ok: true })
    await click('[data-agent-talk-trust-exit]')
    expect(of('trust')).toEqual([
      { paneId: 'pa1', choice: 'trust' },
      { paneId: 'pa1', choice: 'exit' },
    ])
  })
  it('C6③ r1 R1-2 — 신뢰 성공 뒤 상태가 그대로(blocked)여도 곧바로 다시 읽어 카드가 지고, 그 사이 두 번째 클릭은 없다', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    trustReply = async () => {
      screen = { kind: 'none' }
      return { ok: true }
    }
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked', observedAt: 10 }) })
    await click('[data-agent-talk-trust-yes]')
    const yes = q('[data-agent-talk-trust-yes]')
    expect(yes === null || (yes instanceof HTMLButtonElement && yes.disabled)).toBe(true)
    await flush()
    expect(q('[data-agent-talk-trust]')).toBeNull()
    expect(of('trust')).toHaveLength(1)
    expect(q('[data-agent-talk-trust-failed]')).toBeNull()
  })
  it('C6 r2 R2-4·r3 R3-2 — 신뢰 성공 응답인데 성공 뒤 둘째 판독까지 신뢰 창이면 단추를 되살리고 안내(첫 판독만으론 아직)', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked', observedAt: 10 }), trustPollMs: 30 })
    await click('[data-agent-talk-trust-yes]')
    await flush()
    // 성공 직후 첫 재판독(trust) — 아직 안내 없음·단추 잠김.
    expect(q('[data-agent-talk-trust-failed]')).toBeNull()
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50))
    })
    const yes = q('[data-agent-talk-trust-yes]')
    expect(yes instanceof HTMLButtonElement && !yes.disabled).toBe(true)
    expect(q('[data-agent-talk-trust-failed]')?.textContent).toContain(TALK_TEXT.trustStuck)
    expect(of('trust')).toHaveLength(1)
  })
  it('C6 r3 R3-2 — 신뢰 성공 + 첫 재판독 trust · 둘째 재판독 none → 안내 없이 카드가 내려간다', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    let after = 0
    trustReply = async () => {
      screenReply = async () => {
        after += 1
        return after >= 2 ? { kind: 'none' } : { kind: 'trust', selected: 'trust' }
      }
      return { ok: true }
    }
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked', observedAt: 10 }), trustPollMs: 30 })
    await click('[data-agent-talk-trust-yes]')
    await flush()
    expect(q('[data-agent-talk-trust]')).not.toBeNull()
    expect(q('[data-agent-talk-trust-failed]')).toBeNull()
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50))
    })
    expect(after).toBeGreaterThanOrEqual(2)
    expect(q('[data-agent-talk-trust]')).toBeNull()
    expect(q('[data-agent-talk-trust-failed]')).toBeNull()
  })
  it('S6 r2 G-r2-2 — 늦게 끝난 옛 판독(trust)이 그 뒤 시작한 빠른 판독(none)을 덮지 않는다', async () => {
    let slow: (value: TrustScreen) => void = () => undefined
    let first = true
    screenReply = () => {
      if (!first) return Promise.resolve({ kind: 'none' })
      first = false
      return new Promise((done) => (slow = done))
    }
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }), trustPollMs: 20 })
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50))
    })
    expect(q('[data-agent-talk-blocked]')).not.toBeNull()
    await act(async () => slow({ kind: 'trust', selected: 'exit' }))
    await flush()
    expect(q('[data-agent-talk-trust]')).toBeNull()
  })
  it('S6 r2 R2-7 — 질문 카드가 서 있는 동안은 화면을 읽지 않는다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }), trustPollMs: 20 })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    const reads = of('screen').length
    await act(async () => {
      await new Promise((done) => setTimeout(done, 70))
    })
    expect(of('screen').length).toBe(reads)
  })
  it('C17-d1 — 잠금 종류마다 입력창 아래 안내가 그 상태에 맞다(판독 전·신뢰·터미널에서 답하세요·질문)', async () => {
    let resolve: (value: TrustScreen) => void = () => undefined
    screenReply = () => new Promise((done) => (resolve = done))
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.checkingHint)
    await act(async () => resolve({ kind: 'trust', selected: 'exit' }))
    await flush()
    expect(q('[data-agent-talk-trust]')).not.toBeNull()
    expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.trustHint)
    screenReply = async () => ({ kind: 'none' })
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }), trustPollMs: 20 })
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50))
    })
    expect(q('[data-agent-talk-blocked]')).not.toBeNull()
    expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.terminalHint)
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.questionHint)
    for (const text of [TALK_TEXT.checkingHint, TALK_TEXT.trustHint, TALK_TEXT.terminalHint]) expect(text).not.toBe(TALK_TEXT.hint)
  })
  it('S2 r1 G7 — 막혔는데 화면 판독이 아직 안 왔으면 입력창을 잠근다(보내기 접수 0)', async () => {
    let resolve: (value: TrustScreen) => void = () => undefined
    screenReply = () => new Promise((done) => (resolve = done))
    store.setDraft({ tabId: 'ta', text: '판독 전에 보낸 글' })
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    expect(textarea().disabled).toBe(true)
    expect(textarea().placeholder).toBe(TALK_TEXT.checking)
    await key(textarea(), { key: 'Enter' })
    expect(of('send')).toEqual([])
    await act(async () => resolve({ kind: 'trust', selected: 'exit' }))
    await flush()
    expect(textarea().placeholder).toBe(TALK_TEXT.trustLock)
    expect(textarea().value).toBe('판독 전에 보낸 글')
  })
  it('S7 신뢰 결과는 그 카드가 아직 그 pane 의 것일 때만 보인다 — 다른 대화로 옮긴 뒤 온 실패는 버린다', async () => {
    screen = { kind: 'trust', selected: 'exit' }
    let resolve: (value: TrustResult) => void = () => undefined
    trustReply = () => new Promise((done) => (resolve = done))
    await act(async () => {
      root.render(createElement(AgentChatView, chatProps({ tabId: 'ta', paneId: 'pa1', status: 'blocked' })))
    })
    await flush()
    await click('[data-agent-talk-trust-yes]')
    await act(async () => {
      root.render(createElement(AgentChatView, chatProps({ tabId: 'tb', paneId: 'pb1', status: 'blocked' })))
    })
    await flush()
    await act(async () => resolve({ ok: false, reason: 'not_selected' }))
    await flush()
    expect(of('trust')).toEqual([{ paneId: 'pa1', choice: 'trust' }])
    expect(q('[data-agent-talk-trust-failed]')).toBeNull()
  })
})

describe('C8 대화끼리 안 섞임 · C10 구독 해제', () => {
  it('C8 A → B 로 옮기면 A 의 말풍선·초안이 B 에 없고, 옮긴 뒤 도착한 A 의 프레임은 B 에 적용되지 않는다', async () => {
    await render({ tabId: 'ta', pane: pane({ paneId: 'pa1' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, 'A 의 지시')] })
    await type(textarea(), 'A 초안')
    const subA = subIdOf('pa1')
    await render({ tabId: 'tb', pane: pane({ paneId: 'pb1' }) })
    expect(host.textContent).not.toContain('A 의 지시')
    expect(textarea().value).toBe('')
    // 늦은 응답 — A 구독의 프레임이 B 로 옮긴 뒤 온다.
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(9, T, 'A 의 늦은 말풍선')] }, subA)
    expect(host.textContent).not.toContain('A 의 늦은 말풍선')
    await frame('pb1', { kind: 'page', reset: true, items: [prompt(1, T, 'B 의 지시')] })
    expect(q('[data-agent-talk-item="prompt"]')?.textContent).toBe('B 의 지시')
  })
  it('C10 pane 이 바뀌면 옛 구독을 끊고 새로 구독, 화면을 닫으면 구독을 끊는다', async () => {
    await render({ tabId: 'ta', pane: pane({ paneId: 'pa1' }) })
    const subA = subIdOf('pa1')
    await render({ tabId: 'tb', pane: pane({ paneId: 'pb1' }) })
    expect(of('unsubscribe')).toEqual([{ subId: subA }])
    const subB = subIdOf('pb1')
    await act(async () => root.render(createElement('div')))
    expect(of('unsubscribe')).toEqual([{ subId: subA }, { subId: subB }])
  })
})

function chatProps(input: { tabId: string; paneId: string; status?: AgentStatus }) {
  const row = pane({ paneId: input.paneId, status: input.status })
  const chat: TabRow = { tabId: input.tabId, workspaceId: 'wa', label: '', number: 1, order: 0, agentStatus: row.agentStatus, focused: true, panes: [row], digest: EMPTY_SESSION_DIGEST }
  return {
    chat,
    title: '대화 제목',
    home: HOME,
    userHome: USER_HOME,
    groupState: null,
    cell: { width: 8, height: 16 },
    boxRef: () => undefined,
    diagnostics: false,
    focusable: true,
    focusToken: 0,
    onResize: () => undefined,
  }
}

describe('C7·S10 [대화 | 터미널] 전환', () => {
  it('C7① 기본 대화 — 터미널은 숨긴 채(inert) 같은 pane 으로 마운트, 토글로 터미널 · 모드는 대화마다 남는다', async () => {
    await act(async () => {
      root.render(createElement(AgentChatView, chatProps({ tabId: 'tm-a', paneId: 'pm1' })))
    })
    await flush()
    expect(q('[data-agent-chat-body]')?.getAttribute('data-agent-chat-body')).toBe('chat')
    expect(q('[data-agent-talk]')?.getAttribute('data-agent-talk')).toBe('pm1')
    expect(q('[data-term-pane-box="pm1"]')).not.toBeNull()
    expect(q('[data-term-group]')?.hasAttribute('inert')).toBe(true)
    await click('[data-agent-chat-mode="terminal"]')
    expect(q('[data-agent-chat-body]')?.getAttribute('data-agent-chat-body')).toBe('terminal')
    expect(q('[data-agent-talk]')).toBeNull()
    expect(q('[data-term-group]')?.hasAttribute('inert')).toBe(false)
    // 다른 대화는 기본 대화 모드, 돌아오면 터미널 그대로.
    await act(async () => {
      root.render(createElement(AgentChatView, chatProps({ tabId: 'tm-b', paneId: 'pm2' })))
    })
    expect(q('[data-agent-chat-body]')?.getAttribute('data-agent-chat-body')).toBe('chat')
    await act(async () => {
      root.render(createElement(AgentChatView, chatProps({ tabId: 'tm-a', paneId: 'pm1' })))
    })
    expect(q('[data-agent-chat-body]')?.getAttribute('data-agent-chat-body')).toBe('terminal')
    expect(talkStore.modeOf('tm-a')).toBe('terminal')
  })
  it('r1 R1-1 — 입력창에 포커스가 있다가 질문이 오면 카드로 옮겨 ↓ 가 먹는다 · 다른 곳에 있으면 뺏지 않는다', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await act(async () => textarea().focus())
    expect(document.activeElement).toBe(textarea())
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    const card = q('[data-agent-talk-question]')
    expect(document.activeElement).toBe(card)
    await key(document.activeElement!, { key: 'ArrowDown' })
    expect(q('[data-agent-talk-option].is-cursor')?.textContent).toContain('한 줄 요약')
    // 다른 곳(사이드바 등)에 포커스가 있으면 새 카드가 서도 뺏지 않는다.
    const outside = document.createElement('button')
    document.body.append(outside)
    await act(async () => outside.focus())
    await frame('pa1', { kind: 'items', items: [{ ...QUESTION('pending'), id: 9, call: 'call-2', digest: 'dg-2' }] })
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })
  it('r2 R2-3 — 카드가 지면 포커스를 입력창으로 돌린다 · 바깥 포커스는 유지', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await act(async () => textarea().focus())
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    expect(document.activeElement).toBe(q('[data-agent-talk-question]'))
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await frame('pa1', { kind: 'items', items: [QUESTION('answered')] })
    expect(q('[data-agent-talk-question]')).toBeNull()
    expect(textarea().disabled).toBe(false)
    expect(document.activeElement).toBe(textarea())
    // 바깥에 포커스가 있으면 카드가 서고 져도 그대로.
    const outside = document.createElement('button')
    document.body.append(outside)
    await act(async () => outside.focus())
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'items', items: [{ ...QUESTION('pending'), id: 9, call: 'call-2', digest: 'dg-2' }] })
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await frame('pa1', { kind: 'items', items: [{ ...QUESTION('answered'), id: 9, call: 'call-2', digest: 'dg-2' }] })
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })
  it('r3 R3-1 — 카드가 질 때 잠금이 남아 루트로 갔으면, 잠금이 풀릴 때 입력창으로(기록이 herdr 보다 먼저 풀리는 순서)', async () => {
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await act(async () => textarea().focus())
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    expect(document.activeElement).toBe(q('[data-agent-talk-question]'))
    let resolve: (value: TrustScreen) => void = () => undefined
    screenReply = () => new Promise((done) => (resolve = done))
    await frame('pa1', { kind: 'items', items: [QUESTION('answered')] })
    expect(textarea().disabled).toBe(true)
    expect(document.activeElement).toBe(q('[data-agent-talk]'))
    await render({ pane: pane({ paneId: 'pa1', status: 'working' }) })
    await act(async () => resolve({ kind: 'none' }))
    await flush()
    expect(textarea().disabled).toBe(false)
    expect(document.activeElement).toBe(textarea())
  })
  it('r1 G4 — 같은 pane 에서 세션이 바뀌면(이어 가기·/clear) 새로 구독하고 옛 구독의 늦은 프레임은 버린다', async () => {
    await render({ pane: pane({ paneId: 'pa1', session: 's-old' }) })
    const oldSub = subIdOf('pa1')
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '옛 세션 지시')] })
    await render({ pane: pane({ paneId: 'pa1', session: 's-new' }) })
    const newSub = subIdOf('pa1')
    expect(newSub).not.toBe(oldSub)
    expect(of('unsubscribe')).toContainEqual({ subId: oldSub })
    await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '새 세션 지시')] }, newSub)
    await frame('pa1', { kind: 'items', items: [reply(2, T + 1000, '옛 세션 늦은 답')] }, oldSub)
    expect(host.textContent).toContain('새 세션 지시')
    expect(host.textContent).not.toContain('옛 세션')
  })
  it('S10 포커스 신호 — 대화 모드는 입력창, 잠금(질문)이면 카드', async () => {
    await render({ focusToken: 1 })
    expect(document.activeElement).toBe(textarea())
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }), focusToken: 1 })
    await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
    await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }), focusToken: 2 })
    expect(document.activeElement).toBe(q('[data-agent-talk-question]'))
  })
})

// CORR-52 — 대화 화면 다듬기. 상태 표 T2·T4(01-criteria) · 기준 C2·C3·C4·C7·C8. 말풍선·질문은 지어낸 것.
describe('CORR-52', () => {
  const note = (id: number, at: number | null): TalkItem => ({ id, kind: 'note', at, note: 'interrupted', text: null })
  const interruptCount = (): number => host.textContent?.split('중단됨').length - 1

  describe('C2 「중단됨」 은 중단된 턴당 한 줄', () => {
    it('ⓐ 건너뛰기로 끝난 턴(질문 닫힘 + 중단 기록) — 「중단됨」 1번', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 2 }) })
      await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '고를 것 물어봐 줘'), QUESTION('closed'), note(6, T + 3000)] })
      expect(interruptCount()).toBe(1)
      expect(all('[data-agent-talk-turn-end="interrupted"]')).toHaveLength(1)
    })
    it('ⓑ Esc 멈추기로 끝난 턴(도구 + 중단 기록) — 「중단됨」 1번', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 2 }) })
      await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '오래 걸리는 일'), { id: 2, kind: 'tools', at: T, tools: [{ name: 'Bash', target: 'sleep', status: 'unknown' }], count: 1 }, note(3, T + 5000)] })
      expect(interruptCount()).toBe(1)
    })
    it('ⓒ 중단 뒤 같은 턴에 말풍선이 더 붙은 턴 — 「중단됨」 1번, 다음 턴의 「완료 · N초」 그대로', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 2 }) })
      await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '첫 지시'), note(2, T + 1000), reply(3, T + 2000, '멈춘 뒤 덧붙인 답'), prompt(4, T + 10_000, '둘째 지시'), reply(5, T + 13_000, '둘째 답')] })
      expect(interruptCount()).toBe(1)
      expect(all('[data-agent-talk-turn-end]').map((element) => element.textContent)).toEqual(['중단됨', '완료 · 3초'])
    })
    it('작업 중인 마지막 턴(끝 표지 없음)의 중단 기록은 말풍선이 그대로 그린다 — 0번이 되지 않는다', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: 2 }) })
      await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T, '지시'), note(2, T + 1000)] })
      expect(interruptCount()).toBe(1)
      expect(q('[data-agent-talk-turn-end]')).toBeNull()
    })
  })

  describe('C3·T2 질문 카드 직전 유예 (시작 = 그 blocked 발행 자신의 시각)', () => {
    const T0 = T + 600_000
    let clock = T0
    const now = (): number => clock
    const flashed: string[] = []
    let observer: MutationObserver | null = null
    // 매 렌더(가짜 시계 표본 사이의 DOM 변화 포함)에 「확인 중」 안내·「터미널에서 답하세요」 카드가 한 번이라도 서면 기록한다.
    const watch = (): void => {
      const look = (): void => {
        const text = host.textContent ?? ''
        if (text.includes(TALK_TEXT.checkingHint)) flashed.push('checkingHint')
        if (q('[data-agent-talk-blocked]') !== null) flashed.push('blocked-card')
        const input = q('[data-agent-talk-textarea]')
        if (input instanceof HTMLTextAreaElement && input.placeholder === TALK_TEXT.checking) flashed.push('checking')
      }
      observer = new MutationObserver(look)
      observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true })
      look()
    }
    beforeEach(() => {
      clock = T0
      flashed.splice(0)
    })
    afterEach(() => {
      observer?.disconnect()
      observer = null
    })
    // 막히기 전 작업 중이었다(이력 1칸) — 이력이 비면 유예가 없다(r2 R2-02).
    const blockedAt = (observedAt: number): PaneRow => {
      const base = pane({ paneId: 'pa1', status: 'blocked', observedAt })
      return { ...base, agentState: { ...base.agentState, history: [{ status: 'working', observedAt: observedAt - 4000, observedVia: 'snapshot' }] } }
    }

    it('ⓐ blocked(t0) → 판독 none → 질문 기록(t0+1000) — 그 사이 매 렌더에 확인 중 안내·터미널 카드 0, 입력창은 t0 부터 잠김', async () => {
      screen = { kind: 'none' }
      watch()
      await render({ pane: blockedAt(T0), now })
      expect(of('screen').length).toBeGreaterThan(0)
      expect(textarea().disabled).toBe(true)
      for (let step = 1; step < 10; step += 1) {
        clock = T0 + step * 100
        await render({ pane: blockedAt(T0), now })
        expect(textarea().disabled).toBe(true)
      }
      clock = T0 + 1000
      await frame('pa1', { kind: 'page', reset: true, items: [prompt(1, T0 - 5000, '골라 줘'), QUESTION('pending')] })
      expect(q('[data-agent-talk-question]')).not.toBeNull()
      expect(flashed).toEqual([])
      expect(textarea().placeholder).toBe(TALK_TEXT.questionLock)
    })
    it('ⓑ 판독이 trust 면 유예를 기다리지 않고 신뢰 카드', async () => {
      screen = { kind: 'trust', selected: 'exit' }
      await render({ pane: blockedAt(T0), now })
      expect(q('[data-agent-talk-trust]')).not.toBeNull()
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.trustHint)
    })
    it('ⓒ 질문도 trust 도 없이 유예 만료 — 요청(다시 그리기) 없이 지금 동작(「터미널에서 답하세요」 카드·안내)으로', async () => {
      screen = { kind: 'none' }
      // 유예 끝 타이머는 끝 시각이 정해진 렌더의 시계로 건다 — 가짜 시계를 끝 30ms 전에 두고 연다.
      clock = T0 + BLOCKED_GRACE_MS - 30
      await render({ pane: blockedAt(T0), now })
      expect(q('[data-agent-talk-blocked]')).toBeNull()
      expect(textarea().disabled).toBe(true)
      clock = T0 + BLOCKED_GRACE_MS + 1
      // 새 렌더를 청하지 않는다 — 유예 끝 타이머가 다시 그린다.
      await act(async () => {
        await new Promise((done) => setTimeout(done, 80))
      })
      expect(q('[data-agent-talk-blocked]')?.textContent).toContain('터미널에서 답하세요')
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.terminalHint)
    })
    it('r1 R1-01 유예 끝 타이머가 일찍 울려도 다시 걸어 끝에 지금 동작으로 — 다시 그리기를 청하지 않음', async () => {
      screen = { kind: 'none' }
      clock = T0 + BLOCKED_GRACE_MS - 30
      await render({ pane: blockedAt(T0), now })
      clock = T0 + BLOCKED_GRACE_MS - 5
      await act(async () => {
        await new Promise((done) => setTimeout(done, 60))
      })
      expect(q('[data-agent-talk-blocked]')).toBeNull()
      clock = T0 + BLOCKED_GRACE_MS + 1
      await act(async () => {
        await new Promise((done) => setTimeout(done, 40))
      })
      expect(q('[data-agent-talk-blocked]')).not.toBeNull()
    })
    it('r2 R2-02 이력이 빈 blocked pane(처음 본 pane — observedAt 은 처음 본 시각)을 지금 열면 유예 없이 지금 동작', async () => {
      screen = { kind: 'none' }
      await render({ pane: pane({ paneId: 'pa1', status: 'blocked', observedAt: T0 }), now })
      expect(q('[data-agent-talk-blocked]')).not.toBeNull()
    })
    it('r2 R2-01 유예로 잠겼다가 카드 없이 풀리면 입력창으로 포커스를 돌려준다(잠길 때 포커스를 놓친 경우 — Chromium disabled 모사)', async () => {
      screen = { kind: 'none' }
      await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: T0 - 10_000 }), now })
      await act(async () => textarea().focus())
      await render({ pane: blockedAt(T0), now })
      expect(textarea().disabled).toBe(true)
      // happy-dom 은 disabled 전환·blur 에 포커스를 안 놓는다 — 잠깐 다른 요소로 옮겼다가 그 요소를 지워 Chromium 처럼 body 로 보낸다.
      await act(async () => {
        const away = document.createElement('button')
        document.body.append(away)
        away.focus()
        away.remove()
        if (document.activeElement !== document.body) document.body.focus()
      })
      expect(document.activeElement).toBe(document.body)
      clock = T0 + 800
      await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: T0 + 800 }), now })
      expect(textarea().disabled).toBe(false)
      expect(document.activeElement).toBe(textarea())
    })
    it('r1 R1-04 발행 시각이 미래(남은 시간 > 유예 값)면 유예 없이 지금 동작', async () => {
      screen = { kind: 'none' }
      await render({ pane: blockedAt(T0 + 60_000), now })
      expect(q('[data-agent-talk-blocked]')).not.toBeNull()
    })
    it('ⓒ 판독 전 유예 만료 — 그때부터 「확인 중」 안내(지금 동작)', async () => {
      screenReply = () => new Promise(() => undefined)
      await render({ pane: blockedAt(T0), now })
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.hint)
      expect(textarea().disabled).toBe(true)
      clock = T0 + BLOCKED_GRACE_MS
      await render({ pane: blockedAt(T0), now })
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.checkingHint)
      expect(textarea().placeholder).toBe(TALK_TEXT.checking)
    })
    it('ⓓ 오래전(유예보다 앞) observedAt 의 blocked 대화를 새로 열면 유예 없이 바로 지금 동작 — 마운트 시각으로 메우지 않는다', async () => {
      screen = { kind: 'none' }
      await render({ pane: blockedAt(T0 - 60_000), now })
      expect(q('[data-agent-talk-blocked]')).not.toBeNull()
    })
    it('T2 지움 — 유예 안에 blocked 아닌 발행이 오면(요청 없이) 잠금도 풀린다', async () => {
      screen = { kind: 'none' }
      await render({ pane: blockedAt(T0), now })
      expect(textarea().disabled).toBe(true)
      clock = T0 + 500
      await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: T0 + 500 }), now })
      expect(textarea().disabled).toBe(false)
      expect(q('[data-agent-talk-blocked]')).toBeNull()
    })
    it('T2 적용 시점 — 유예 중 다른 blocked 발행(새 observedAt)이 오면 유예는 그 발행 시각부터 다시', async () => {
      screen = { kind: 'none' }
      await render({ pane: blockedAt(T0), now })
      clock = T0 + 1500
      await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: T0 + 1400 }), now })
      await render({ pane: blockedAt(T0 + 1500), now })
      clock = T0 + BLOCKED_GRACE_MS + 100
      await render({ pane: blockedAt(T0 + 1500), now })
      expect(q('[data-agent-talk-blocked]')).toBeNull()
      expect(textarea().disabled).toBe(true)
    })
  })

  describe('C4·T4 「작업 중에 보내면…」 은 working 발행일 때만', () => {
    it('ⓐ idle 에서 보냄이 받아들여져 대기 글이 있는 동안 — 보통 안내', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 2 }) })
      await type(textarea(), '쉬는 중에 보내는 글')
      await key(textarea(), { key: 'Enter' })
      expect(store.sendsOf('ta')).toHaveLength(1)
      expect(q('[data-agent-talk-pending]')).not.toBeNull()
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.hint)
    })
    it('ⓑ working 이면 「작업 중에 보내면…」 · ⓒ 요청 없이 working → idle 발행(대기 글 남음) → 보통 안내로', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: 2 }) })
      await type(textarea(), '작업 중에 보내는 글')
      await key(textarea(), { key: 'Enter' })
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.workingHint)
      await render({ pane: pane({ paneId: 'pa1', status: 'idle', observedAt: 3 }) })
      expect(store.sendsOf('ta')).toHaveLength(1)
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.hint)
      await render({ pane: pane({ paneId: 'pa1', status: 'working', observedAt: 4 }) })
      expect(q('[data-agent-talk-hint]')?.textContent).toBe(TALK_TEXT.workingHint)
    })
  })

  describe('C7 건너뛰기 안내', () => {
    it('답할 수 있는 질문 카드에만 한 줄 — 「터미널에서 답하기」 카드에는 없다', async () => {
      await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
      await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
      expect(q('[data-agent-talk-question] [data-agent-talk-skip-hint]')?.textContent).toBe(TALK_TEXT.skipHint)
      expect(TALK_TEXT.skipHint).toContain('건너뛰면')
      await frame('pa1', { kind: 'page', reset: true, items: [{ ...QUESTION('pending'), clipped: true }] })
      expect(q('[data-agent-talk-terminal]')).not.toBeNull()
      expect(q('[data-agent-talk-skip-hint]')).toBeNull()
    })
  })

  describe('C8 보내기 진단 기록 — 갈래마다 1줄, 글 내용 0', () => {
    const MARK = '지어낸표지-가나다-7731'
    const traces = (): unknown[] => of('trace')
    const keys = (): unknown[] => traces().filter((input) => Reflect.get(Object(input), 'step') === 'key')
    it('submitted + IPC 받아들임 — key 1줄(length 만) + result accepted 1줄', async () => {
      await render()
      await type(textarea(), MARK)
      await key(textarea(), { key: 'Enter' })
      expect(traces()).toEqual([
        { step: 'key', paneId: 'pa1', branch: 'submitted', length: MARK.length },
        { step: 'result', paneId: 'pa1', outcome: 'accepted', reason: null },
      ])
      expect(JSON.stringify(traces())).not.toContain(MARK)
    })
    it('거절 — result refused(사유) · 통로 거부 — result ipc_error', async () => {
      requestReply = { ok: false, reason: 'not_ready' }
      await render()
      await type(textarea(), MARK)
      await key(textarea(), { key: 'Enter' })
      sendReply = async () => {
        throw new Error('fake channel closed')
      }
      await key(textarea(), { key: 'Enter' })
      expect(traces().filter((input) => Reflect.get(Object(input), 'step') === 'result')).toEqual([
        { step: 'result', paneId: 'pa1', outcome: 'refused', reason: 'not_ready' },
        { step: 'result', paneId: 'pa1', outcome: 'ipc_error', reason: null },
      ])
      expect(JSON.stringify(traces())).not.toContain(MARK)
    })
    it('empty · slash · composing · sending · locked — 각각 key 1줄, result 0', async () => {
      await render()
      await key(textarea(), { key: 'Enter' })
      await type(textarea(), `/${MARK}`)
      await key(textarea(), { key: 'Enter' })
      await type(textarea(), MARK)
      await key(textarea(), { key: 'Enter', isComposing: true })
      await key(textarea(), { key: 'Enter', keyCode: 229 })
      let release: (value: TalkRequestResult) => void = () => undefined
      sendReply = () => new Promise((done) => (release = done))
      await key(textarea(), { key: 'Enter' })
      await key(textarea(), { key: 'Enter' })
      expect(keys().map((input) => Reflect.get(Object(input), 'branch'))).toEqual(['empty', 'slash', 'composing', 'composing', 'submitted', 'sending'])
      await act(async () => release({ ok: true }))
      await flush()
      await render({ pane: pane({ paneId: 'pa1', status: 'blocked' }) })
      await frame('pa1', { kind: 'page', reset: true, items: [QUESTION('pending')] })
      await key(textarea(), { key: 'Enter' })
      expect(keys().at(-1)).toMatchObject({ branch: 'locked' })
      expect(of('send')).toHaveLength(1)
      expect(JSON.stringify(traces())).not.toContain(MARK)
    })
    it('r1 R1-07 Enter 키 반복(누르고 있음)은 기록 0 · 길이는 보내기 상한에서 자른다', async () => {
      await render()
      for (let index = 0; index < 5; index += 1) await key(textarea(), { key: 'Enter', repeat: true })
      expect(traces()).toEqual([])
      await type(textarea(), 'ㄱ'.repeat(70_000))
      await key(textarea(), { key: 'Enter', isComposing: true })
      expect(traces()).toEqual([{ step: 'key', paneId: 'pa1', branch: 'composing', length: 65536 }])
    })
    it('r1 R1-06 기록 통로가 던져도 받아들여진 보내기는 그대로(대기 글 1·실패 안내 0)', async () => {
      Reflect.set(window, 'corral', new Proxy(Reflect.get(window, 'corral'), { get: (target, name) => (name === 'agentTalkTrace' ? () => { throw new Error('fake trace channel') } : Reflect.get(target, name)) }))
      await render()
      await type(textarea(), '보낼 글')
      await key(textarea(), { key: 'Enter' })
      expect(of('send')).toHaveLength(1)
      expect(store.sendsOf('ta')).toHaveLength(1)
      expect(q('[data-agent-talk-notice]')).toBeNull()
    })
    it('r2 R2-04 확정 Enter 가 key Process·229 로 와도(물리 키 Enter) composing 1줄 — 같은 모양의 보통 글자 조합 키는 0', async () => {
      await render()
      await type(textarea(), '한글')
      await key(textarea(), { key: 'Process', keyCode: 229, code: 'KeyA' })
      expect(traces()).toEqual([])
      await key(textarea(), { key: 'Process', keyCode: 229, code: 'Enter' })
      expect(traces()).toEqual([{ step: 'key', paneId: 'pa1', branch: 'composing', length: 2 }])
      expect(of('send')).toEqual([])
    })
    it('ⓓ 보통 글자 입력·⇧Enter 에는 기록 0', async () => {
      await render()
      await type(textarea(), MARK)
      for (const letter of ['가', 'a', ' ']) await key(textarea(), { key: letter })
      await key(textarea(), { key: 'Enter', shiftKey: true })
      expect(traces()).toEqual([])
    })
  })
})
