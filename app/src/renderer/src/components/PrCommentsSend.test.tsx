// @vitest-environment happy-dom
// CORR-40 C1·C3·C5·C7 — PR 보기: 위치 → 열기 요청, 미해소 고르기, 확인 단계(diff 메모 장치), 배달 상태. main push 는 저장소 `apply` 로 흉내 낸다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { DIFF_NOTES_LEAD, PR_COMMENTS_LEAD, type DiffNotesPhase, type DiffNotesSendInput } from '../../../shared/diff-notes.js'
import type { PrComment, PrComments, PrThread } from '../../../shared/pr-comments.js'
import { formatPrCommentsBody } from '../../../shared/pr-comments-send.js'
import type { PrInfo } from '../../../shared/pr-status.js'
import { EMPTY_SESSION_DIGEST, type PaneRow, type WorktreeRow } from '../../../shared/types.js'
import type { PrCommentsApi } from '../hooks/usePrComments.js'
import type { SearchOpenRequest } from '../hooks/useSearchOpen.js'
import { prSends } from '../pr-send-store.js'
import { sendResultText } from './DiffNotes.js'
import { PrCommentsView } from './PrCommentsView.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const PR: PrInfo = { number: 77, state: 'open', url: 'https://github.com/o/r/pull/77', headRefName: 'feat', baseRefName: 'main', createdAt: null, mergedAt: null, closedAt: null }
const comment = (patch: Partial<PrComment> & { id: string }): PrComment => ({ author: 'alice', body: `본문 ${patch.id}`, at: null, url: `https://github.com/o/r/pull/77#${patch.id}`, minimized: false, ...patch })
const thread = (patch: Partial<PrThread> & { id: string }): PrThread => ({ path: 'src/a.ts', line: 1, resolved: false, outdated: false, comments: [comment({ id: `${patch.id}c` })], more: 0, ...patch })

/** t1 미해소(줄 15) · t2 해소 · t3 미해소 outdated 줄 없음. 리뷰·일반 코멘트 하나씩. */
const THREADS: PrThread[] = [thread({ id: 't1', path: 'pkg/cmd/delete.go', line: 15 }), thread({ id: 't2', path: 'pkg/b.go', line: 3, resolved: true }), thread({ id: 't3', path: 'pkg/c.go', line: null, outdated: true })]
const commentsOf = (threads: PrThread[]): PrComments => ({
  reviews: [{ ...comment({ id: 'rv' }), state: 'CHANGES_REQUESTED' }],
  threads,
  comments: [comment({ id: 'gc' })],
  more: { reviews: 0, threads: 0, comments: 0 },
})

let host: HTMLDivElement
let root: Root
let sends: DiffNotesSendInput[]
let cancels: { requestId: string }[]
let opens: SearchOpenRequest[]
let seq = 0
let pathA = ''
let pathB = ''

const pane = (id: string, agent: string | null, session: boolean): PaneRow => ({
  paneId: id,
  tabId: 't1',
  workspaceId: 'ws',
  title: `${id} 제목`,
  agent,
  agentStatus: 'idle',
  agentState: emptyAgentState(0),
  cwd: null,
  focused: false,
  agentSession: session ? { kind: 'id', agent: agent ?? 'claude', source: 'herdr', id: `s-${id}` } : null,
  digest: EMPTY_SESSION_DIGEST,
})

const worktreeOf = (input: { path: string; panes: PaneRow[] }): WorktreeRow => ({
  path: input.path,
  branch: 'feat',
  head: 'abc',
  repoName: 'r',
  isLinked: true,
  openWorkspaceId: 'ws',
  workspace: {
    workspaceId: 'ws',
    label: 'feat',
    number: 1,
    agentStatus: 'idle',
    focused: false,
    tabs: input.panes.length === 0 ? [] : [{ tabId: 't1', workspaceId: 'ws', label: '', number: 1, order: 0, agentStatus: 'idle', focused: false, panes: input.panes, digest: EMPTY_SESSION_DIGEST }],
  },
  gitStatus: { branch: 'feat', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null },
  displayName: null,
  comment: null,
  parentPath: null,
})

beforeEach(() => {
  sends = []
  cancels = []
  opens = []
  seq += 1
  pathA = `/pr${seq}a`
  pathB = `/pr${seq}b`
  Reflect.set(window, 'corral', {
    diffNotesSend: async (input: DiffNotesSendInput) => {
      sends.push(input)
      return { ok: true }
    },
    diffNotesCancel: (input: { requestId: string }) => cancels.push(input),
    onDiffNotesState: () => () => {},
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

type View = { path?: string | null; threads?: PrThread[]; panes?: PaneRow[]; worktree?: WorktreeRow | null }
const render = (view: View = {}): void => {
  const path = view.path === undefined ? pathA : view.path
  const api: PrCommentsApi = { path, state: path === null ? { kind: 'idle' } : { kind: 'ready', result: { kind: 'comments', pr: PR, comments: commentsOf(view.threads ?? THREADS) }, refreshing: false }, refresh: () => undefined }
  const worktree = view.worktree !== undefined ? view.worktree : path === null ? null : worktreeOf({ path, panes: view.panes ?? [pane('c1', 'claude', true), pane('c4', 'claude', false), pane('s1', null, false)] })
  act(() => root.render(createElement(PrCommentsView, { api, title: 'feat', worktree, onOpen: (input: SearchOpenRequest) => opens.push(input) })))
}
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await act(async () => await Promise.resolve())
}
const q = (selector: string): HTMLElement | null => host.querySelector<HTMLElement>(selector)
const all = (selector: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(selector)]
const threadEl = (id: string): HTMLElement | null => q(`[data-pr-thread="${id}"]`)
const inThread = (id: string, selector: string): HTMLElement | null => threadEl(id)?.querySelector<HTMLElement>(selector) ?? null
const isOpen = (id: string): boolean => threadEl(id)?.hasAttribute('data-pr-thread-open') ?? false
const click = (element: HTMLElement | null): void => {
  if (element === null) throw new Error('없는 요소')
  act(() => element.click())
}
const pick = (id: string): void => click(inThread(id, '[data-pr-thread-pick]'))
const picked = (id: string): boolean | null => {
  const box = inThread(id, '[data-pr-thread-pick]')
  return box instanceof HTMLInputElement ? box.checked : null
}
const sendButton = (): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>('[data-pr-send]')

describe('C1 위치 → 열기 요청', () => {
  it('ⓐ 줄 코멘트 위치 클릭 → 열기 콜백 정확히 1회 { rel, line, column: 1, preview: true }(검색 결과 행 한 번 클릭과 같은 preview) · 접힘 그대로', () => {
    render()
    const before = isOpen('t1')
    click(inThread('t1', '[data-pr-thread-location]'))
    expect(opens).toEqual([{ rel: 'pkg/cmd/delete.go', line: 15, column: 1, preview: true }])
    expect(isOpen('t1')).toBe(before)
  })
  it('ⓑ line null 스레드 → 줄 없이 파일만 여는 요청', () => {
    render()
    click(inThread('t3', '[data-pr-thread-location]'))
    expect(opens).toEqual([{ rel: 'pkg/c.go', line: null, preview: true }])
  })
  it('ⓒ 꺾쇠·위치 밖 머리 클릭은 접기/펼치기만, 열기 0 · 위치 클릭은 접기/펼치기를 안 바꾼다', () => {
    render()
    expect(isOpen('t2')).toBe(false)
    click(inThread('t2', '[data-pr-thread-toggle]'))
    expect(isOpen('t2')).toBe(true)
    expect(inThread('t2', '[data-pr-thread-toggle]')?.getAttribute('aria-expanded')).toBe('true')
    click(inThread('t2', '.pr-thread-count'))
    expect(isOpen('t2')).toBe(false)
    click(inThread('t2', '.pr-badge'))
    expect(isOpen('t2')).toBe(true)
    expect(opens).toHaveLength(0)
    click(inThread('t2', '[data-pr-thread-location]'))
    click(inThread('t2', '[data-pr-thread-line]'))
    expect(isOpen('t2')).toBe(true)
    expect(opens).toHaveLength(2)
  })
  it('ⓓ 위치는 Tab 으로 닿는 네이티브 단추다(Enter·Space 활성은 브라우저 몫 — 실제 키 입력은 C11 하네스)', () => {
    render()
    const location = inThread('t1', '[data-pr-thread-location]')
    expect(location).toBeInstanceOf(HTMLButtonElement)
    expect(location?.getAttribute('type')).toBe('button')
    expect(location?.hasAttribute('disabled')).toBe(false)
    expect(location?.tabIndex).toBe(0)
    act(() => location?.focus())
    expect(document.activeElement).toBe(location)
    // 꺾쇠도 단추 — 키보드로 접기/펼치기에 닿는다.
    expect(inThread('t1', '[data-pr-thread-toggle]')).toBeInstanceOf(HTMLButtonElement)
  })
  it('ⓔ 접근 이름에 「경로:줄 열기」 · 줄 없음이면 「경로 · 줄 없음 열기」', () => {
    render()
    expect(inThread('t1', '[data-pr-thread-location]')?.getAttribute('aria-label')).toBe('pkg/cmd/delete.go:15 열기')
    expect(inThread('t3', '[data-pr-thread-location]')?.getAttribute('aria-label')).toBe('pkg/c.go · 줄 없음 열기')
  })
})

describe('C3 미해소 고르기', () => {
  it('ⓐ 미해소 스레드(outdated 포함)마다 고르기 칸 — 해소 스레드·리뷰·일반 코멘트에는 없다', () => {
    render()
    expect(all('[data-pr-thread-pick]')).toHaveLength(2)
    expect(picked('t1')).toBe(false)
    expect(picked('t3')).toBe(false)
    expect(inThread('t2', '[data-pr-thread-pick]')).toBeNull()
    expect(q('[data-pr-section="reviews"] [data-pr-thread-pick]')).toBeNull()
    expect(q('[data-pr-section="comments"] [data-pr-thread-pick]')).toBeNull()
  })
  it('ⓑ 「미해소 전부」 한 번으로 전부 고름 / 다시 누르면 전부 해제', () => {
    render()
    pick('t1')
    click(q('[data-pr-choose-all]'))
    expect([picked('t1'), picked('t3')]).toEqual([true, true])
    expect(q('[data-pr-choose-all]')?.getAttribute('aria-pressed')).toBe('true')
    click(q('[data-pr-choose-all]'))
    expect([picked('t1'), picked('t3')]).toEqual([false, false])
  })
  it('ⓒ 보내기 단추에 고른 수 · 0 이면 비활성', () => {
    render()
    expect(sendButton()?.textContent).toBe('보내기 0')
    expect(sendButton()?.disabled).toBe(true)
    pick('t3')
    expect(sendButton()?.textContent).toBe('보내기 1')
    expect(sendButton()?.disabled).toBe(false)
  })
  it('ⓓ 새로고침으로 고른 스레드가 해소·사라지면 고른 목록에서 빠진다 — 다시 미해소로 와도 저절로 골라지지 않는다', async () => {
    render()
    click(q('[data-pr-choose-all]'))
    render({ threads: [thread({ id: 't1', path: 'pkg/cmd/delete.go', line: 15, resolved: true }), THREADS[1] ?? thread({ id: 'x' }), THREADS[2] ?? thread({ id: 'y' })] })
    await flush()
    expect(sendButton()?.textContent).toBe('보내기 1')
    expect([...prSends.chosenOf(pathA)]).toEqual(['t3'])
    render()
    await flush()
    expect(picked('t1')).toBe(false)
  })
  it('ⓔ worktree 가 바뀌면 다른 worktree 의 고름이 보이지 않고, 돌아오면 그대로', () => {
    render()
    pick('t1')
    render({ path: pathB })
    expect(picked('t1')).toBe(false)
    expect(sendButton()?.textContent).toBe('보내기 0')
    render()
    expect(picked('t1')).toBe(true)
  })
  it('ⓕ 고르기 칸 클릭은 접기/펼치기·열기를 일으키지 않는다', () => {
    render()
    const before = isOpen('t1')
    pick('t1')
    expect(isOpen('t1')).toBe(before)
    expect(opens).toHaveLength(0)
  })
})

describe('C5 확인 단계', () => {
  const open = (): void => {
    pick('t1')
    pick('t3')
    click(sendButton())
  }
  it('ⓐ 대상 = 그 worktree 의 에이전트 pane(noteTargets 규칙) · 기본 선택 = 고를 수 있는 것이 하나면 그것 · 세션 없는 후보는 이유와 함께 못 고름', () => {
    render()
    open()
    expect(q('[data-diff-notes-confirm] [role="dialog"]')?.getAttribute('aria-label')).toBe('PR 코멘트 보내기 확인')
    expect(all('[data-diff-notes-target]').map((el) => el.getAttribute('data-diff-notes-target'))).toEqual(['c1', 'c4'])
    const radio = (id: string): HTMLInputElement | null => host.querySelector<HTMLInputElement>(`[data-diff-notes-target="${id}"] input`)
    expect(radio('c1')?.checked).toBe(true)
    expect(radio('c4')?.disabled).toBe(true)
    expect(q('[data-diff-notes-target="c4"]')?.textContent).toContain('세션 기록을 찾을 수 없어')
  })
  it('ⓑ 보낼 글 = PR 리드 한 줄 + 본문 전체', () => {
    render()
    open()
    expect(q('[data-diff-notes-lead]')?.textContent).toBe(PR_COMMENTS_LEAD)
    expect(q('[data-diff-notes-lead]')?.textContent).not.toBe(DIFF_NOTES_LEAD)
    const t1 = THREADS[0]
    const t3 = THREADS[2]
    if (t1 === undefined || t3 === undefined) throw new Error('fixture')
    expect(q('[data-diff-notes-body]')?.textContent).toBe(formatPrCommentsBody({ pr: 77, threads: [t1, t3] }))
    expect(q('.diff-notes-confirm-title')?.textContent).toBe('코멘트 스레드 2개 보내기')
  })
  it('ⓒ 연 순간의 본문을 붙든다 — 열린 동안 새로고침으로 코멘트가 바뀌어도 보인 글 그대로 나간다(IPC text = 보인 본문, kind = pr_comments, 리드 칸 없음)', async () => {
    render()
    open()
    const shown = q('[data-diff-notes-body]')?.textContent ?? ''
    render({ threads: [thread({ id: 't1', path: 'pkg/cmd/delete.go', line: 16, comments: [comment({ id: 'new', body: '바뀐 글' })] }), ...THREADS.slice(1)] })
    expect(q('[data-diff-notes-body]')?.textContent).toBe(shown)
    click(q('[data-diff-notes-confirm-send]'))
    await flush()
    expect(sends).toHaveLength(1)
    expect(sends[0]).toMatchObject({ worktree: pathA, paneId: 'c1', text: shown, kind: 'pr_comments' })
    expect(sends[0]?.text).not.toContain('바뀐 글')
    expect(Object.keys(sends[0] ?? {})).not.toContain('lead')
    expect(q('[data-diff-notes-confirm]')).toBeNull()
  })
  it('ⓓ 후보가 없으면 안내 글 + 보내기 비활성', () => {
    render({ panes: [pane('s1', null, false)] })
    open()
    expect(q('[data-diff-notes-no-target]')).not.toBeNull()
    expect(q('[data-diff-notes-blocked]')?.textContent).toContain('에이전트 pane 이 없어')
    expect(host.querySelector<HTMLButtonElement>('[data-diff-notes-confirm-send]')?.disabled).toBe(true)
  })
  it('ⓔ 취소·Esc 로 닫으면 IPC 0 · 조합 중 Esc 는 닫지 않는다', async () => {
    render()
    open()
    click(q('[data-diff-notes-confirm-cancel]'))
    expect(q('[data-diff-notes-confirm]')).toBeNull()
    click(sendButton())
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
    })
    expect(q('[data-diff-notes-confirm]')).not.toBeNull()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(q('[data-diff-notes-confirm]')).toBeNull()
    await flush()
    expect(sends).toHaveLength(0)
  })
  it('C4ⓖ 본문이 65536 바이트를 넘으면 이유를 보이고 보내기 비활성 — main 에 요청 0', async () => {
    render({ threads: [thread({ id: 't1', comments: [comment({ id: 'big', body: '가'.repeat(25_000) })] })] })
    pick('t1')
    click(sendButton())
    expect(q('[data-diff-notes-blocked]')?.textContent).toContain('상한(65536 바이트)을 넘어')
    expect(q('[data-diff-notes-blocked]')?.textContent).toContain('고른 스레드를 줄이세요')
    const confirmSend = host.querySelector<HTMLButtonElement>('[data-diff-notes-confirm-send]')
    expect(confirmSend?.disabled).toBe(true)
    click(confirmSend)
    await flush()
    expect(sends).toHaveLength(0)
  })
  it('worktree 가 바뀌면 확인 단계를 닫고, 돌아와도 다시 열리지 않는다', () => {
    render()
    open()
    render({ path: pathB })
    expect(q('[data-diff-notes-confirm]')).toBeNull()
    render()
    expect(q('[data-diff-notes-confirm]')).toBeNull()
  })
})

describe('C7 배달 상태', () => {
  const sent = async (): Promise<string> => {
    render()
    pick('t1')
    pick('t3')
    click(sendButton())
    click(q('[data-diff-notes-confirm-send]'))
    await flush()
    return sends[0]?.requestId ?? ''
  }
  const push = (input: { requestId: string; state: DiffNotesPhase; wait?: 'turn' | 'gate' | null; reason?: string | null }): void =>
    act(() => prSends.apply({ requestId: input.requestId, state: input.state, wait: input.wait ?? null, reason: input.reason ?? null }))
  const resultText = (): string | null => q('[data-pr-send-result]')?.textContent ?? null

  it('ⓐ 각 상태가 글로 보인다(실패는 사유 글)', async () => {
    const requestId = await sent()
    expect(q('[data-pr-send-result]')?.getAttribute('data-pr-send-result')).toBe('queued')
    expect(resultText()).toContain('대기 — 곧 넣습니다')
    push({ requestId, state: 'queued', wait: 'turn' })
    expect(resultText()).toContain('에이전트가 작업 중입니다')
    push({ requestId, state: 'sending' })
    expect(resultText()).toBe('보내는 중')
    push({ requestId, state: 'failed', reason: 'mac_draft' })
    expect(resultText()).toContain('실패 — 그 pane 입력창에 쓰던 글이 있어 넣지 않았습니다')
    const cases: [DiffNotesPhase, string | null, string][] = [
      ['delivered', null, '들어감 — 코멘트 스레드 2개를 보냈습니다'],
      ['unconfirmed', 'record_missing', '확인 못 함 — 그 pane 을 보고 판단하세요'],
      ['cancelled', null, '취소됨 — 아무것도 넣지 않았습니다'],
      ['unknown', null, '앱이 이 요청을 모릅니다'],
    ]
    for (const [state, reason, text] of cases) {
      click(q('[data-pr-send-dismiss]'))
      expect(q('[data-pr-send-result]')).toBeNull()
      // 실패·취소 등은 고름을 그대로 둔다 — 비었을 때(delivered 뒤)만 다시 고른다.
      if (sendButton()?.disabled === true) click(q('[data-pr-choose-all]'))
      click(sendButton())
      click(q('[data-diff-notes-confirm-send]'))
      await flush()
      push({ requestId: sends.at(-1)?.requestId ?? '', state, reason })
      expect(resultText()).toContain(text)
    }
  })
  it('ⓑ queued 동안 취소 단추 → diffNotesCancel 1회(그 요청 id)', async () => {
    const requestId = await sent()
    click(q('[data-pr-send-cancel]'))
    expect(cancels).toEqual([{ requestId }])
    push({ requestId, state: 'sending' })
    expect(q('[data-pr-send-cancel]')).toBeNull()
  })
  it('ⓒ 보내는 중에는 보내기 비활성 — 확인 단계를 다시 열 수 없다', async () => {
    const requestId = await sent()
    push({ requestId, state: 'sending' })
    pick('t1')
    expect(sendButton()?.disabled).toBe(true)
    expect(sendButton()?.title).toBe('보내는 중입니다')
    push({ requestId, state: 'failed', reason: 'backend' })
    expect(sendButton()?.disabled).toBe(false)
  })
  it('ⓓ delivered 면 그 요청에 실린 스레드의 고름을 비운다 — 다른 결과는 고름을 그대로 둔다', async () => {
    const requestId = await sent()
    push({ requestId, state: 'failed', reason: 'mac_input' })
    expect([picked('t1'), picked('t3')]).toEqual([true, true])
    click(sendButton())
    click(q('[data-diff-notes-confirm-send]'))
    await flush()
    push({ requestId: sends.at(-1)?.requestId ?? '', state: 'delivered' })
    expect([picked('t1'), picked('t3')]).toEqual([false, false])
    expect(sendButton()?.textContent).toBe('보내기 0')
  })
  it('R1-01 보내는 중에 새로 고른 스레드는 delivered 뒤에도 남는다 — 그 요청에 실린 스레드만 풀린다', async () => {
    const extra = thread({ id: 't4', path: 'pkg/d.go', line: 9 })
    render({ threads: [...THREADS, extra] })
    pick('t1')
    pick('t3')
    click(sendButton())
    click(q('[data-diff-notes-confirm-send]'))
    await flush()
    const requestId = sends[0]?.requestId ?? ''
    for (const state of ['queued', 'sending'] satisfies DiffNotesPhase[]) push({ requestId, state })
    pick('t4')
    expect([picked('t1'), picked('t3'), picked('t4')]).toEqual([true, true, true])
    push({ requestId, state: 'delivered' })
    expect([picked('t1'), picked('t3'), picked('t4')]).toEqual([false, false, true])
    expect(sendButton()?.textContent).toBe('보내기 1')
  })
  it('ⓔ 결과 글은 그 worktree 것만 — 바꾸면 남지 않고, 돌아오면 그 worktree 의 마지막 결과', async () => {
    const requestId = await sent()
    push({ requestId, state: 'failed', reason: 'closed' })
    render({ path: pathB })
    expect(q('[data-pr-send-result]')).toBeNull()
    render()
    expect(resultText()).toContain('그 pane 이 닫혔습니다')
  })
  it('ⓕ 렌더러 교체(renderer_gone) 결과가 diff 메모와 같은 문구로 닫힌다 — 「보내는 중」 이 풀린다', async () => {
    const requestId = await sent()
    push({ requestId, state: 'sending' })
    push({ requestId, state: 'unknown', reason: 'renderer_gone' })
    const diffText = sendResultText({ send: { state: 'unknown', wait: null, reason: 'renderer_gone' }, delivered: '' })
    expect(diffText).toBe('확인 못 함 — 화면이 다시 그려지는 동안 결과를 받지 못했습니다. 그 pane 을 보고 판단하세요')
    expect(resultText()).toContain(diffText)
    expect(prSends.busy(pathA)).toBe(false)
  })
  it('끝난 요청에 늦게 온 상태·다른 요청 id 는 무시', async () => {
    const requestId = await sent()
    push({ requestId, state: 'cancelled' })
    push({ requestId, state: 'delivered' })
    push({ requestId: 'someone-else', state: 'delivered' })
    expect(resultText()).toContain('취소됨')
    expect([picked('t1'), picked('t3')]).toEqual([true, true])
  })
})
