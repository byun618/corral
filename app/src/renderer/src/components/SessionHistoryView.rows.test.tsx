// @vitest-environment happy-dom
// CORR-41 C2·C3·C4(화면)·C5ⓑ(글)·C6ⓐⓓⓔⓕ·C8 — 세션 기록 행: hover 단추·우클릭/⋯ 메뉴·행 재개·복사·마지막 턴·메시지 수(보이는 행만)·늦은 응답.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  HistoryProvider,
  SessionHistoryCountResult,
  SessionHistoryDetail,
  SessionHistoryDetailResult,
  SessionHistoryListResult,
  SessionHistoryResumeResult,
  SessionHistoryRevealResult,
  SessionHistoryRow,
  SessionKey,
} from '../../../shared/session-history.js'
import { useSessionHistory } from '../hooks/useSessionHistory.js'
import { CODEX_FOLDER_NOTE, ELSEWHERE_NOTE, SUCCESS_NOTE_MS, SessionHistoryView, type CreatedRow, type HistoryRepo } from './SessionHistoryView.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const ID = {
  alpha: '11111111-1111-4111-8111-111111111111',
  beta: '22222222-2222-4222-8222-222222222222',
  gamma: '33333333-3333-4333-8333-333333333333',
}
function row(input: { id: string; provider: HistoryProvider; title: string; cwd: string; at: number; stamp?: string; model?: string | null; lastTurn?: SessionHistoryRow['lastTurn'] }): SessionHistoryRow {
  return {
    provider: input.provider, id: input.id, file: `/h/.${input.provider}/${input.id}.jsonl`, title: input.title, cwd: input.cwd, cwdKey: input.cwd, cwdExists: true, branch: 'main',
    model: input.model === undefined ? 'claude-fixture-1' : input.model, firstPrompt: `${input.title} prompt`, lastPrompt: null,
    lastTurn: input.lastTurn === undefined ? { role: 'reply', text: `${input.title} 마지막 응답` } : input.lastTurn, stamp: input.stamp ?? `100:${input.at}`, lastActivityAt: input.at, empty: false,
  }
}
/** alpha = Claude · /w/a(현재 worktree) · beta = Codex · 열린 pane w1:p1 · gamma = Claude · /w/b(다른 worktree), 모델 없음, 마지막 턴 「사람」. */
const ROWS: SessionHistoryRow[] = [
  row({ id: ID.alpha, provider: 'claude', title: 'Alpha', cwd: '/w/a', at: 4 }),
  row({ id: ID.beta, provider: 'codex', title: 'Beta', cwd: '/w/a/sub', at: 3, model: 'gpt-fixture' }),
  row({ id: ID.gamma, provider: 'claude', title: 'Gamma', cwd: '/w/b', at: 2, model: null, lastTurn: { role: 'prompt', text: 'Gamma 마지막 지시' } }),
]
const ok = (rows: SessionHistoryRow[] = ROWS): SessionHistoryListResult => ({ kind: 'ok', rows, unreadable: 0, realpaths: {} })
function detailOf(key: SessionKey): SessionHistoryDetail {
  return {
    provider: key.provider, id: key.id, file: `/h/.${key.provider}/${key.id}.jsonl`, firstPrompt: `전문 첫 프롬프트 ${key.id}\n둘째 줄`, recent: [{ role: 'reply', text: 'r', at: null }],
    messageCount: 7, cwd: '/w/a', cwdExists: true, resume: { argv: ['claude', '--resume', key.id], cwd: '/w/a', fallback: false, disabled: null }, command: `cd /w/a && claude --resume ${key.id}`,
  }
}

type Deferred<I, R> = { input: I; resolve: (result: R) => void; reject: (error: unknown) => void }
function deferred<I, R>(list: Deferred<I, R>[], input: I): Promise<R> {
  return new Promise<R>((resolve, reject) => { list.push({ input, resolve, reject }) })
}
let lists: Deferred<{ providers: HistoryProvider[] }, SessionHistoryListResult>[] = []
let details: Deferred<SessionKey, SessionHistoryDetailResult>[] = []
let resumes: Deferred<{ provider: HistoryProvider; id: string; workspaceId: string }, SessionHistoryResumeResult>[] = []
let countCalls: Deferred<{ provider: HistoryProvider; id: string }, SessionHistoryCountResult>[] = []
let reveals: unknown[] = []
let folders: unknown[] = []
let copied: string[] = []
let clipboardFails = false
let revealedPanes: string[] = []
let adopted: CreatedRow[] = []
let reserved = 0
let activated: { repoRoot: string; worktreePath: string }[] = []
let host: HTMLDivElement
let root: Root

/** 보이는 행 판정 가짜 — 시험이 어느 행이 보이는지 정한다(실제 레이아웃 판정은 C7 Chromium 하네스 몫). */
class FakeObserver {
  static live: FakeObserver[] = []
  readonly targets = new Set<Element>()
  constructor(readonly callback: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
    FakeObserver.live.push(this)
  }
  observe(target: Element): void {
    this.targets.add(target)
  }
  unobserve(target: Element): void {
    this.targets.delete(target)
  }
  disconnect(): void {
    this.targets.clear()
    FakeObserver.live = FakeObserver.live.filter((entry) => entry !== this)
  }
  takeRecords(): never[] {
    return []
  }
}
async function showRows(keys: readonly string[]): Promise<void> {
  await act(async () => {
    for (const observer of FakeObserver.live)
      observer.callback([...observer.targets].map((target) => ({ target, isIntersecting: target instanceof HTMLElement && keys.includes(target.dataset['historyRowItem'] ?? '') })))
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
  })
}

beforeEach(() => {
  lists = []
  details = []
  resumes = []
  countCalls = []
  reveals = []
  folders = []
  copied = []
  clipboardFails = false
  revealedPanes = []
  adopted = []
  reserved = 0
  activated = []
  FakeObserver.live = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  Reflect.set(window, 'corral', {
    getUiPrefs: () => Promise.resolve({}),
    setUiPrefs: () => undefined,
    activateWindow: () => undefined,
    sessionHistoryList: (input: { providers: HistoryProvider[] }) => deferred(lists, input),
    sessionHistoryDetail: (input: SessionKey) => deferred(details, input),
    sessionHistoryResume: (input: { provider: HistoryProvider; id: string; workspaceId: string }) => deferred(resumes, input),
    sessionHistoryCount: (input: { provider: HistoryProvider; id: string }) => deferred(countCalls, input),
    sessionHistoryReveal: (input: unknown): Promise<SessionHistoryRevealResult> => { reveals.push(input); return Promise.resolve({ kind: 'ok' }) },
    sessionHistoryOpenFolder: (input: unknown): Promise<SessionHistoryRevealResult> => { folders.push(input); return Promise.resolve({ kind: 'rejected', reason: '작업 폴더가 사라졌습니다' }) },
  })
  Reflect.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { if (clipboardFails) return Promise.reject(new Error('denied')); copied.push(text); return Promise.resolve() } } })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const REPOS: HistoryRepo[] = [{ root: '/w', worktrees: [{ path: '/w/a', workspace: { tabs: [{ panes: [{ paneId: 'w1:p1', agent: 'codex', agentSession: { kind: 'id', agent: 'codex', source: 'herdr:codex', id: ID.beta } }] }] } }, { path: '/w/b', workspace: null }] }]
type Props = { worktree?: string | null; workspaceId?: string | null }
function Harness({ worktree = '/w/a', workspaceId = 'w1' }: Props): React.JSX.Element {
  const api = useSessionHistory({ active: true })
  return createElement(SessionHistoryView, {
    api, repos: REPOS, worktree, workspaceId,
    onRevealPane: (paneId: string) => { revealedPanes.push(paneId) },
    onReserveCreatedRow: () => { reserved += 1; return (created: CreatedRow) => { adopted.push(created); return true } },
    onActivateWorktree: (input: { repoRoot: string; worktreePath: string }) => { activated.push(input) },
  })
}
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() }) }
const settle = async <I, R>(call: Deferred<I, R> | undefined, result: R): Promise<void> => { await act(async () => { call?.resolve(result); for (let i = 0; i < 8; i += 1) await Promise.resolve() }) }
const q = (selector: string): HTMLElement | null => host.querySelector<HTMLElement>(selector)
const all = (selector: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(selector)]
const need = (selector: string): HTMLElement => {
  const element = q(selector)
  if (element === null) throw new Error(`없음: ${selector}`)
  return element
}
const item = (key: string): HTMLElement => need(`[data-history-row-item="${key}"]`)
const click = async (element: Element | null): Promise<void> => { await act(async () => { if (element instanceof HTMLElement) element.click(); for (let i = 0; i < 8; i += 1) await Promise.resolve() }) }
const hover = async (element: HTMLElement, on: boolean): Promise<void> => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent(on ? 'mouseover' : 'mouseout', { bubbles: true, relatedTarget: on ? document.body : document.body }))
    await Promise.resolve()
  })
}
const rightClick = async (element: HTMLElement, at: { x: number; y: number }): Promise<void> => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }))
    await Promise.resolve()
  })
}
const menuActions = (): string[] => all('[data-history-row-menu] [data-menu-action]').map((node) => node.dataset['menuAction'] ?? '')
const menuPick = async (action: string): Promise<void> => click(q(`[data-history-row-menu] [data-menu-action="${action}"]`))
const actionsOf = (key: string): HTMLElement => need(`[data-history-row-item="${key}"] [data-history-row-actions]`)
async function shown(props: Props = {}, rows: SessionHistoryRow[] = ROWS): Promise<void> {
  act(() => root.render(createElement(Harness, props)))
  await flush()
  await settle(lists.at(-1), ok(rows))
  await click(q('[data-history-scope="machine"]'))
}
const keyA = `claude:${ID.alpha}`
const keyB = `codex:${ID.beta}`
const keyG = `claude:${ID.gamma}`
const ALL_ACTIONS = ['resume', 'worktree', 'copy-first', 'copy-command', 'copy-id', 'copy-path', 'open-folder', 'reveal']

describe('C2 hover·⋯·우클릭 DOM', () => {
  it('ⓐ hover 또는 행 안 포커스 때만 ▶·⋯ (접근 이름 있음) — 아닐 때는 hidden(Tab·클릭 대상 아님) · 열린 세션은 ▶ 대신 「탭으로 이동」', async () => {
    await shown()
    expect(actionsOf(keyA).hidden).toBe(true)
    await hover(item(keyA), true)
    expect(actionsOf(keyA).hidden).toBe(false)
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-resume]`).getAttribute('aria-label')).toBe('재개')
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-more]`).getAttribute('aria-label')).toBe('세션 동작 더보기')
    await hover(item(keyA), false)
    expect(actionsOf(keyA).hidden).toBe(true)
    // 키보드로 행 단추에 오면 보이고, 행 밖으로 나가면 숨는다
    await act(async () => { need(`[data-history-row="${keyA}"]`).focus(); await Promise.resolve() })
    expect(actionsOf(keyA).hidden).toBe(false)
    await act(async () => { need('[data-history-search]').focus(); await Promise.resolve() })
    expect(actionsOf(keyA).hidden).toBe(true)
    await hover(item(keyB), true)
    expect(q(`[data-history-row-item="${keyB}"] [data-history-row-resume]`)).toBeNull()
    expect(need(`[data-history-row-item="${keyB}"] [data-history-row-goto]`).getAttribute('aria-label')).toBe('탭으로 이동')
  })
  it('ⓑ 우클릭 → 포인터 자리에 C1ⓑ 메뉴 · ⋯ 클릭 → 같은 항목 · 열린 세션은 「탭으로 이동」', async () => {
    await shown()
    await rightClick(need(`[data-history-row="${keyA}"] .history-row-title`), { x: 50, y: 60 })
    const menu = need('[data-history-row-menu]')
    expect(menu.dataset['historyRowMenu']).toBe(keyA)
    expect([menu.style.left, menu.style.top]).toEqual(['50px', '60px'])
    expect(menuActions()).toEqual(ALL_ACTIONS)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await Promise.resolve() })
    expect(q('[data-history-row-menu]')).toBeNull()
    await hover(item(keyA), true)
    await click(q(`[data-history-row-item="${keyA}"] [data-history-row-more]`))
    expect(menuActions()).toEqual(ALL_ACTIONS)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await Promise.resolve() })
    await rightClick(item(keyB), { x: 10, y: 10 })
    expect(menuActions()).toEqual(['goto', ...ALL_ACTIONS.slice(1)])
  })
  it('ⓒ 중첩 대화형 요소 0 — 행 안의 단추가 다른 대화형 요소 안에 없다(hover 상태 포함)', async () => {
    await shown()
    for (const key of [keyA, keyB, keyG]) await hover(item(key), true)
    const interactive = all('[data-history-list] button, [data-history-list] a, [data-history-list] [role=button]')
    expect(interactive.length).toBeGreaterThanOrEqual(9)
    expect(interactive.filter((node) => node.parentElement?.closest('button, a, [role=button]') != null)).toEqual([])
  })
  it('ⓓ 행 단추 = 네이티브 button(Enter/Space 로 고르기) · 클릭 = 선택·상세 · aria-pressed ⓔ ▶·⋯ 클릭은 선택을 바꾸지 않는다', async () => {
    await shown()
    const main = need(`[data-history-row="${keyA}"]`)
    expect([main.tagName, main.getAttribute('type')]).toEqual(['BUTTON', 'button'])
    await hover(item(keyG), true)
    await click(q(`[data-history-row-item="${keyG}"] [data-history-row-more]`))
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await Promise.resolve() })
    await click(q(`[data-history-row-item="${keyG}"] [data-history-row-resume]`))
    expect(details).toHaveLength(0)
    expect(need(`[data-history-row="${keyG}"]`).getAttribute('aria-pressed')).toBe('false')
    await click(main)
    expect(details.map((call) => call.input)).toEqual([{ provider: 'claude', id: ID.alpha }])
    expect(main.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('C3 재개 경로 동일성', () => {
  it('ⓐ 행 ▶ · 메뉴 「재개」 · 상세 「재개」 가 같은 IPC 입력 · 요청 순간 채택 예약 1회씩', async () => {
    await shown()
    await hover(item(keyA), true)
    await click(q(`[data-history-row-item="${keyA}"] [data-history-row-resume]`))
    expect(reserved).toBe(1)
    await settle(resumes[0], { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: false })
    await rightClick(item(keyA), { x: 1, y: 1 })
    await menuPick('resume')
    expect(reserved).toBe(2)
    await settle(resumes[1], { kind: 'started', paneId: 'w1:p6', tabId: 'w1:t6', workspaceId: 'w1', fallback: false })
    await click(q(`[data-history-row="${keyA}"]`))
    await settle(details[0], { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.alpha }) })
    await click(q('[data-history-resume]'))
    expect(reserved).toBe(3)
    const input = { provider: 'claude', id: ID.alpha, workspaceId: 'w1' }
    expect(resumes.map((call) => call.input)).toEqual([input, input, input])
    await settle(resumes[2], { kind: 'started', paneId: 'w1:p7', tabId: 'w1:t7', workspaceId: 'w1', fallback: false })
    expect(adopted.map((created) => created.paneId)).toEqual(['w1:p5', 'w1:p6', 'w1:p7'])
  })
  it('ⓑ 응답별 결과 글 — 상세가 닫혀 있어도 행 아래에 · 상세가 열려 있으면 상세에(같은 글) · open → 그 pane 으로 · 다른 worktree·Codex 대체 cwd 안내', async () => {
    await shown()
    const resumeRow = async (key: string): Promise<void> => {
      await hover(item(key), true)
      await click(q(`[data-history-row-item="${key}"] [data-history-row-resume]`))
    }
    const rowMessage = (key: string): string | null => q(`[data-history-row-item="${key}"] [data-history-row-message]`)?.textContent ?? null
    await resumeRow(keyA)
    await settle(resumes.at(-1), { kind: 'pending' })
    expect(rowMessage(keyA)).toBe('이 세션의 재개가 이미 진행 중입니다')
    await resumeRow(keyA)
    await settle(resumes.at(-1), { kind: 'rejected', reason: '목록에 없는 세션입니다 — 새로고침하세요' })
    expect(rowMessage(keyA)).toBe('목록에 없는 세션입니다 — 새로고침하세요')
    await resumeRow(keyA)
    await settle(resumes.at(-1), { kind: 'error', message: 'tab.create 실패' })
    expect(rowMessage(keyA)).toBe('재개하지 못했습니다 — tab.create 실패')
    await resumeRow(keyA)
    await settle(resumes.at(-1), { kind: 'open', paneId: 'w1:p9' })
    expect(revealedPanes).toEqual(['w1:p9'])
    // 다른 worktree(/w/b) 의 세션 — 상세와 같은 안내
    await resumeRow(keyG)
    await settle(resumes.at(-1), { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: false })
    expect(rowMessage(keyG)).toBe(`새 탭에서 재개했습니다 — ${ELSEWHERE_NOTE}`)
    // 상세가 열리면 같은 글이 상세에, 행 아래에는 겹쳐 그리지 않는다
    await click(q(`[data-history-row="${keyG}"]`))
    await settle(details.at(-1), { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.gamma }) })
    expect(q('[data-history-message]')?.textContent).toBe(`새 탭에서 재개했습니다 — ${ELSEWHERE_NOTE}`)
    expect(rowMessage(keyG)).toBeNull()
  })
  it('ⓑ Codex 대체 cwd 재개 — 행에서도 상세와 같은 폴더 안내', async () => {
    const codex = row({ id: ID.beta, provider: 'codex', title: 'Beta', cwd: '/w/a/gone', at: 3 })
    await shown({}, [codex])
    await hover(item(keyB), true)
    await click(q(`[data-history-row-item="${keyB}"] [data-history-row-more]`))
    expect(menuActions()[0]).toBe('goto') // REPOS 의 w1:p1 이 이 세션을 열고 있다
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await Promise.resolve() })
    const other = row({ id: ID.gamma, provider: 'codex', title: 'Gone', cwd: '/w/a/gone', at: 3 })
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok([other]))
    const key = `codex:${ID.gamma}`
    await hover(item(key), true)
    await click(q(`[data-history-row-item="${key}"] [data-history-row-resume]`))
    await settle(resumes.at(-1), { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: true })
    expect(q(`[data-history-row-item="${key}"] [data-history-row-message]`)?.textContent).toBe(`새 탭에서 재개했습니다 · ${CODEX_FOLDER_NOTE}`)
  })
  it('ⓒ 같은 세션 재개가 진행 중이면 행 ▶·메뉴·상세 재개를 또 눌러도 IPC 1회 — ▶·메뉴 항목은 비활성', async () => {
    await shown()
    await hover(item(keyA), true)
    const play = need(`[data-history-row-item="${keyA}"] [data-history-row-resume]`)
    await act(async () => { play.click(); play.click(); await Promise.resolve() })
    await flush()
    expect(play.hasAttribute('disabled')).toBe(true)
    expect(play.getAttribute('title')).toBe('이 세션의 재개가 이미 진행 중입니다')
    await rightClick(item(keyA), { x: 1, y: 1 })
    expect(need('[data-history-row-menu] [data-menu-action="resume"]').getAttribute('aria-disabled')).toBe('true')
    await menuPick('resume')
    await click(q(`[data-history-row="${keyA}"]`))
    await settle(details.at(-1), { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.alpha }) })
    expect(q('[data-history-resume]')?.hasAttribute('disabled')).toBe(true)
    await click(q('[data-history-resume]'))
    expect(resumes).toHaveLength(1)
    expect(reserved).toBe(1)
    await settle(resumes[0], { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: false })
    expect(q('[data-history-resume]')?.hasAttribute('disabled')).toBe(false)
  })
  it('ⓓ 열린 세션의 「탭으로 이동」(행·메뉴) → 그 pane 만, 재개 IPC 0', async () => {
    await shown()
    await hover(item(keyB), true)
    await click(q(`[data-history-row-item="${keyB}"] [data-history-row-goto]`))
    await rightClick(item(keyB), { x: 1, y: 1 })
    await menuPick('goto')
    expect(revealedPanes).toEqual(['w1:p1', 'w1:p1'])
    expect([resumes.length, reserved]).toEqual([0, 0])
  })
  it('활성 worktree 없음 → 행 ▶ 비활성(상세와 같은 사유) · 누르면 IPC 0', async () => {
    await shown({ worktree: null, workspaceId: null })
    await hover(item(keyA), true)
    const play = need(`[data-history-row-item="${keyA}"] [data-history-row-resume]`)
    expect([play.hasAttribute('disabled'), play.getAttribute('title')]).toEqual([true, '열린 worktree 가 없어 새 탭을 만들 수 없습니다'])
    await click(play)
    expect(resumes).toHaveLength(0)
  })
})

describe('C4 메뉴 동작 (화면)', () => {
  it('ⓐ 복사 4종 — 첫 프롬프트 전문·재개 명령은 상세와 같은 값(그 세션 상세를 묻는다), ID·기록 경로는 행 값 · 결과 글', async () => {
    await shown()
    const message = (): string | null => q(`[data-history-row-item="${keyG}"] [data-history-row-message]`)?.textContent ?? null
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-first')
    expect(details.map((call) => call.input)).toEqual([{ provider: 'claude', id: ID.gamma }])
    await settle(details[0], { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.gamma }) })
    expect(copied).toEqual([`전문 첫 프롬프트 ${ID.gamma}\n둘째 줄`])
    expect(message()).toBe('첫 프롬프트를 복사했습니다')
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-command')
    await settle(details[1], { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.gamma }) })
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-id')
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-path')
    expect(copied.slice(1)).toEqual([`cd /w/a && claude --resume ${ID.gamma}`, ID.gamma, `/h/.claude/${ID.gamma}.jsonl`])
    expect(message()).toBe('기록 경로를 복사했습니다')
    clipboardFails = true
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-id')
    expect(message()).toBe('세션 ID 를 복사하지 못했습니다')
  })
  it('ⓐ 그 세션 상세가 이미 열려 있으면 다시 묻지 않고 그 값을 쓴다 · 상세 조회 실패면 못 했다는 글', async () => {
    await shown()
    await click(q(`[data-history-row="${keyA}"]`))
    await settle(details[0], { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.alpha }) })
    await rightClick(item(keyA), { x: 1, y: 1 })
    await menuPick('copy-command')
    expect(details).toHaveLength(1)
    expect(copied).toEqual([`cd /w/a && claude --resume ${ID.alpha}`])
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-first')
    await settle(details[1], { kind: 'error', message: '기록 파일이 사라졌습니다' })
    expect(q(`[data-history-row-item="${keyG}"] [data-history-row-message]`)?.textContent).toBe('첫 프롬프트를 복사하지 못했습니다 — 기록 파일이 사라졌습니다')
  })
  it('ⓑ 기록 Finder = base sessionHistoryReveal · ⓒ 작업 폴더 열기 = 식별자만 보낸다(경로 없음), 거절 사유를 행에 · ⓓ worktree 로 이동 = 대상 worktree 활성 함수', async () => {
    await shown()
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('reveal')
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('open-folder')
    expect(reveals).toEqual([{ provider: 'claude', id: ID.gamma }])
    expect(folders).toEqual([{ provider: 'claude', id: ID.gamma }])
    expect(q(`[data-history-row-item="${keyG}"] [data-history-row-message]`)?.textContent).toBe('작업 폴더가 사라졌습니다')
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('worktree')
    expect(activated).toEqual([{ repoRoot: '/w', worktreePath: '/w/b' }])
    // 지금 활성 worktree(/w/a) 의 세션은 비활성 + 사유
    await rightClick(item(keyA), { x: 1, y: 1 })
    expect(need('[data-history-row-menu] [data-menu-action="worktree"]').getAttribute('title')).toBe('지금 보고 있는 worktree 입니다')
    await menuPick('worktree')
    expect(activated).toHaveLength(1)
  })
})

describe('C5ⓑ·C6ⓐ 행 정보 — 마지막 턴 표지·모델·메시지 수', () => {
  it('역할 표지 「사람」/「응답」 + 글 · 모델은 있을 때만 · 메시지 수 칸', async () => {
    await shown()
    await showRows([keyA, keyG])
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-turn]`).dataset['historyRowTurn']).toBe('reply')
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-turn]`).textContent).toBe('응답 Alpha 마지막 응답')
    expect(need(`[data-history-row-item="${keyG}"] [data-history-row-turn]`).textContent).toBe('사람 Gamma 마지막 지시')
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-model]`).textContent).toBe('claude-fixture-1')
    expect(q(`[data-history-row-item="${keyG}"] [data-history-row-model]`)).toBeNull()
    await settle(countCalls.find((call) => call.input.id === ID.alpha), { kind: 'ok', count: 12, stamp: '100:4' })
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-count]`).textContent).toBe('메시지 12개')
  })
})

describe('C6ⓓⓔⓕ 메시지 수 — 보이는 행만·캐시·모르면 0 을 그리지 않는다', () => {
  const many = Array.from({ length: 200 }, (_, index) => row({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, provider: 'claude', title: `S${index}`, cwd: '/w/a', at: 1000 - index }))
  const keyOf = (index: number): string => `claude:${many[index]?.id ?? ''}`
  it('ⓓ 200 행 중 K=7 행이 보이면 요청 7 개(여유 상수 0) — 스크롤로 새로 보인 행만 더 센다', async () => {
    await shown({}, many)
    expect(countCalls).toHaveLength(0)
    const first = [0, 1, 2, 3, 4, 5, 6].map(keyOf)
    await showRows(first)
    expect(countCalls.map((call) => `claude:${call.input.id}`)).toEqual(first)
    const scrolled = [5, 6, 7, 8, 9, 10, 11].map(keyOf)
    await showRows(scrolled)
    expect(countCalls.map((call) => `claude:${call.input.id}`)).toEqual([...first, ...[7, 8, 9, 10, 11].map(keyOf)])
    expect(new Set(countCalls.map((call) => call.input.id)).size).toBe(countCalls.length)
  })
  it('ⓕ 응답 전 「메시지 …」·못 셈 「메시지 ?」 — 0 을 그리지 않는다 ⓔ 센 값은 새로고침 뒤 다시 묻지 않고, 바뀐 stamp·모름(오류)만 다시 묻는다', async () => {
    await shown()
    await showRows([keyA, keyG])
    const text = (key: string): string => need(`[data-history-row-item="${key}"] [data-history-row-count]`).textContent ?? ''
    expect([text(keyA), text(keyG), text(keyB)]).toEqual(['메시지 …', '메시지 …', '메시지 …'])
    await settle(countCalls.find((call) => call.input.id === ID.alpha), { kind: 'ok', count: 3, stamp: '100:4' })
    await settle(countCalls.find((call) => call.input.id === ID.gamma), { kind: 'error', message: 'EMFILE' })
    expect([text(keyA), text(keyG)]).toEqual(['메시지 3개', '메시지 ?'])
    expect(need(`[data-history-row-item="${keyG}"] [data-history-row-count]`).getAttribute('title')).toBe('메시지 수를 세지 못했습니다 — 새로고침하면 다시 셉니다')
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.beta ? { ...entry, stamp: '200:9' } : entry))))
    await showRows([keyA, keyG])
    expect(countCalls.map((call) => call.input.id)).toEqual([ID.alpha, ID.gamma, ID.gamma])
    expect(countCalls.map((call) => call.input)).toEqual([{ provider: 'claude', id: ID.alpha }, { provider: 'claude', id: ID.gamma }, { provider: 'claude', id: ID.gamma }])
    expect(text(keyA)).toBe('메시지 3개')
  })
  it('ⓖ (r1 F) 일시 오류 뒤 새로고침 — 파일이 그대로(같은 stamp)여도 다시 세어 그린다', async () => {
    await shown()
    await showRows([keyG])
    await settle(countCalls[0], { kind: 'error', message: 'EMFILE' })
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok())
    expect(countCalls).toHaveLength(2)
    await settle(countCalls[1], { kind: 'ok', count: 5, stamp: '100:2' })
    expect(need(`[data-history-row-item="${keyG}"] [data-history-row-count]`).textContent).toBe('메시지 5개')
  })
  it('(r1 J) 진행 중 세션 — 스캔 뒤 자란 파일의 응답(행 stamp 보다 새 정체)은 새로고침 없이 그린다 · 행보다 옛 정체면 그리지 않는다', async () => {
    await shown()
    await showRows([keyA, keyG])
    await settle(countCalls.find((call) => call.input.id === ID.alpha), { kind: 'ok', count: 9, stamp: '150:7' })
    await settle(countCalls.find((call) => call.input.id === ID.gamma), { kind: 'ok', count: 4, stamp: '90:1' })
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-count]`).textContent).toBe('메시지 9개')
    expect(need(`[data-history-row-item="${keyG}"] [data-history-row-count]`).textContent).toBe('메시지 ?')
    // 새로고침으로 행 stamp 가 그 정체에 닿았으면 다시 묻지 않는다(이미 그 값을 셌다)
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp: '150:7' } : entry))))
    expect(countCalls.filter((call) => call.input.id === ID.alpha)).toHaveLength(1)
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-count]`).textContent).toBe('메시지 9개')
  })
  it('(r1 H) 행 목록이 바뀌면 새 옵저버가 판정하기 전까지 옛 보이는 집합으로 세지 않는다', async () => {
    await shown()
    await showRows([keyG])
    expect(countCalls.map((call) => call.input.id)).toEqual([ID.gamma])
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.filter((entry) => entry.id !== ID.alpha).map((entry) => (entry.id === ID.gamma ? { ...entry, stamp: '500:9' } : entry))))
    expect(countCalls).toHaveLength(1)
    await showRows([keyG])
    expect(countCalls.map((call) => call.input.id)).toEqual([ID.gamma, ID.gamma])
  })
})

describe('C8 비동기 상태', () => {
  it('ⓐ 메시지 수 요청 중 새로고침으로 파일이 바뀜 → 옛 응답은 버리고 새 stamp 로 다시 센다(응답 순서 무관)', async () => {
    await shown()
    await showRows([keyA])
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp: '300:4' } : entry))))
    expect(countCalls.map((call) => call.input.id)).toEqual([ID.alpha, ID.alpha])
    await settle(countCalls[1], { kind: 'ok', count: 9, stamp: '300:4' })
    await settle(countCalls[0], { kind: 'ok', count: 2, stamp: '100:4' })
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-count]`).textContent).toBe('메시지 9개')
  })
  it('ⓑ 요청 중 그 행이 검색으로 빠짐 → 응답이 와도 다른 행에 그리지 않는다', async () => {
    await shown()
    await showRows([keyA, keyG])
    const input = need('[data-history-search]')
    if (!(input instanceof HTMLInputElement)) throw new Error('검색')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Gamma')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await Promise.resolve()
    })
    expect(all('[data-history-row-item]').map((node) => node.dataset['historyRowItem'])).toEqual([keyG])
    await settle(countCalls.find((call) => call.input.id === ID.alpha), { kind: 'ok', count: 42, stamp: '100:4' })
    expect(need(`[data-history-row-item="${keyG}"] [data-history-row-count]`).textContent).toBe('메시지 …')
    expect(host.textContent?.includes('42')).toBe(false)
  })
  it('ⓒ 행 재개 진행 중 다른 행 재개 → 각자 1회, 결과 글은 자기 요청 것(늦게 온 응답도 자기 행에)', async () => {
    await shown()
    for (const key of [keyA, keyG]) {
      await hover(item(key), true)
      await click(q(`[data-history-row-item="${key}"] [data-history-row-resume]`))
    }
    expect(resumes.map((call) => call.input.id)).toEqual([ID.alpha, ID.gamma])
    await settle(resumes[1], { kind: 'rejected', reason: '감마 사유' })
    await settle(resumes[0], { kind: 'error', message: '알파 오류' })
    expect(q(`[data-history-row-item="${keyA}"] [data-history-row-message]`)?.textContent).toBe('재개하지 못했습니다 — 알파 오류')
    expect(q(`[data-history-row-item="${keyG}"] [data-history-row-message]`)?.textContent).toBe('감마 사유')
  })
  it('ⓓ 메뉴를 연 뒤 포커스가 검색칸으로 가면 닫혀도 뺏지 않는다 · Esc 로 닫으면 ⋯ 에 남는다', async () => {
    await shown()
    await hover(item(keyA), true)
    const more = need(`[data-history-row-item="${keyA}"] [data-history-row-more]`)
    await act(async () => { more.focus(); more.click(); await Promise.resolve() })
    expect(q('[data-history-row-menu]')).not.toBeNull()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await Promise.resolve() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
    expect(document.activeElement).toBe(more)
    await act(async () => { more.click(); await Promise.resolve() })
    expect(q('[data-history-row-menu]')).not.toBeNull()
    const search = need('[data-history-search]')
    await act(async () => {
      search.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      search.focus()
      await Promise.resolve()
    })
    expect(q('[data-history-row-menu]')).toBeNull()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
    expect(document.activeElement).toBe(search)
  })
  it('ⓔ 첫 프롬프트 복사 응답 전 다른 행을 골라도 복사 글은 요청한 세션의 것', async () => {
    await shown()
    await rightClick(item(keyG), { x: 1, y: 1 })
    await menuPick('copy-first')
    await click(q(`[data-history-row="${keyA}"]`))
    expect(details.map((call) => call.input.id)).toEqual([ID.gamma, ID.alpha])
    await settle(details[1], { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.alpha }) })
    await settle(details[0], { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.gamma }) })
    expect(copied).toEqual([`전문 첫 프롬프트 ${ID.gamma}\n둘째 줄`])
    expect(q(`[data-history-row-item="${keyG}"] [data-history-row-message]`)?.textContent).toBe('첫 프롬프트를 복사했습니다')
  })
})

describe('r1 수정 — ⋯ 토글(B) · 성공 글 지움(E) · 빠진 행의 메뉴(G) · 숨은 단추가 행 폭을 안 먹는다(A)', () => {
  it('B ⋯ 를 다시 누르면 메뉴가 닫힌다 · 다른 행 ⋯ 는 그 행 메뉴로 바꾼다', async () => {
    await shown()
    await hover(item(keyA), true)
    const more = need(`[data-history-row-item="${keyA}"] [data-history-row-more]`)
    await click(more)
    expect(q('[data-history-row-menu]')?.dataset['historyRowMenu']).toBe(keyA)
    await click(more)
    expect(q('[data-history-row-menu]')).toBeNull()
    await click(more)
    await hover(item(keyG), true)
    await click(q(`[data-history-row-item="${keyG}"] [data-history-row-more]`))
    expect(q('[data-history-row-menu]')?.dataset['historyRowMenu']).toBe(keyG)
  })
  it('E 성공 글(복사·재개 시작)은 SUCCESS_NOTE_MS 뒤 지워지고, 실패 글은 남는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await shown()
      const message = (key: string): string | null => q(`[data-history-row-item="${key}"] [data-history-row-message]`)?.textContent ?? null
      await rightClick(item(keyG), { x: 1, y: 1 })
      await menuPick('copy-id')
      await hover(item(keyA), true)
      await click(q(`[data-history-row-item="${keyA}"] [data-history-row-resume]`))
      await settle(resumes[0], { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: false })
      clipboardFails = true
      await rightClick(item(keyB), { x: 1, y: 1 })
      await menuPick('copy-id')
      expect([message(keyG), message(keyA), message(keyB)]).toEqual(['세션 ID 를 복사했습니다', '새 탭에서 재개했습니다', '세션 ID 를 복사하지 못했습니다'])
      await act(async () => { vi.advanceTimersByTime(SUCCESS_NOTE_MS - 1) })
      expect(message(keyG)).toBe('세션 ID 를 복사했습니다')
      await act(async () => { vi.advanceTimersByTime(1) })
      expect([message(keyG), message(keyA), message(keyB)]).toEqual([null, null, '세션 ID 를 복사하지 못했습니다'])
    } finally {
      vi.useRealTimers()
    }
  })
  it('E 성공 글 뒤 같은 세션 실패 글 — 앞 성공 글의 타이머가 실패 글을 지우지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await shown()
      await rightClick(item(keyG), { x: 1, y: 1 })
      await menuPick('copy-id')
      clipboardFails = true
      await rightClick(item(keyG), { x: 1, y: 1 })
      await menuPick('copy-path')
      await act(async () => { vi.advanceTimersByTime(SUCCESS_NOTE_MS * 2) })
      expect(q(`[data-history-row-item="${keyG}"] [data-history-row-message]`)?.textContent).toBe('기록 경로를 복사하지 못했습니다')
    } finally {
      vi.useRealTimers()
    }
  })
  it('G 메뉴를 연 행이 검색으로 빠지면 메뉴가 닫히고, 다시 보여도 되살아나지 않는다', async () => {
    await shown()
    await rightClick(item(keyA), { x: 5, y: 5 })
    expect(q('[data-history-row-menu]')).not.toBeNull()
    const input = need('[data-history-search]')
    if (!(input instanceof HTMLInputElement)) throw new Error('검색')
    const typeQuery = async (value: string): Promise<void> => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await Promise.resolve()
      })
    }
    await typeQuery('Gamma')
    expect(q('[data-history-row-menu]')).toBeNull()
    await typeQuery('')
    expect(q(`[data-history-row-item="${keyA}"]`)).not.toBeNull()
    expect(q('[data-history-row-menu]')).toBeNull()
  })
  it('A 동작 단추는 행 위에 떠 있다 — 숨김·보임이 행 칸 배치를 바꾸지 않는다(CSS 규칙 대조, 실제 측정은 C7ⓖ)', () => {
    const css = readFileSync(path.join(import.meta.dirname, 'session-history.css'), 'utf8')
    const rule = (selector: string): string => {
      const match = new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)
      return match?.[2] ?? ''
    }
    expect(rule('.history-row-item')).toContain('position: relative')
    expect(rule('.history-row-actions')).toContain('position: absolute')
    expect(rule('.history-row-actions')).not.toMatch(/padding|margin/)
    expect(css).not.toMatch(/\.history-row-item\s*\{[^}]*grid-template-columns/)
    expect(rule('.history-row > .history-row-line:first-child')).toContain('padding-right')
  })
  it('K3 단추 사각형은 제목 줄 높이 안 — 단추 18px·top 4px(= 행 윗 padding) ≤ 제목 줄 최소 높이 18px(실측은 C7ⓒ B5-2)', () => {
    const css = readFileSync(path.join(import.meta.dirname, 'session-history.css'), 'utf8')
    const px = (pattern: RegExp): number => Number(pattern.exec(css)?.[1] ?? NaN)
    const top = px(/\.history-row-actions \{[^}]*top: (\d+)px/)
    const button = px(/\.history-row-act \{[^}]*height: (\d+)px/)
    const rowPad = px(/\.history-row \{[^}]*padding: (\d+)px/)
    const line = px(/\.history-row > \.history-row-line:first-child \{[^}]*min-height: (\d+)px/)
    expect([top, button, rowPad, line].every(Number.isFinite)).toBe(true)
    expect(top).toBeGreaterThanOrEqual(rowPad)
    expect(top + button).toBeLessThanOrEqual(rowPad + line)
  })
  it('(r3 L4) 제목 줄 padding-right ≥ 단추 폭 합 + gap + 단추 right − 행 padding (단추가 제목·시각과 가로로 안 겹친다)', () => {
    const css = readFileSync(path.join(import.meta.dirname, 'session-history.css'), 'utf8')
    const px = (pattern: RegExp): number => Number(pattern.exec(css)?.[1] ?? NaN)
    const width = px(/\.history-row-act \{[^}]*width: (\d+)px/)
    const gap = px(/\.history-row-actions \{[^}]*gap: (\d+)px/)
    const right = px(/\.history-row-actions \{[^}]*right: (\d+)px/)
    const rowPadRight = px(/\.history-row \{[^}]*padding: \d+px (\d+)px/)
    const reserve = px(/\.history-row > \.history-row-line:first-child \{[^}]*padding-right: (\d+)px/)
    expect([width, gap, right, rowPadRight, reserve].every(Number.isFinite)).toBe(true)
    // 단추 둘의 왼쪽 끝은 행 오른쪽 끝에서 right + 2·width + gap, 제목 줄 안쪽 오른쪽 끝은 rowPadRight + reserve
    expect(rowPadRight + reserve).toBeGreaterThanOrEqual(right + 2 * width + gap)
  })
})

describe('r2 수정 — 안내 글 유지(K1) · 늦은 응답 가드(K2) · 다시 세는 동안 직전 값(K4)', () => {
  it('K1 Codex 폴더 안내·다른 worktree 안내가 붙은 재개 글은 SUCCESS_NOTE_MS 뒤에도 남는다 · 안내 없는 글은 지워진다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const codex = row({ id: ID.alpha, provider: 'codex', title: 'Gone', cwd: '/w/a/gone', at: 9 })
      const plain = row({ id: ID.beta, provider: 'claude', title: 'Plain', cwd: '/w/a', at: 8 })
      const away = row({ id: ID.gamma, provider: 'claude', title: 'Away', cwd: '/w/b', at: 7 })
      await shown({}, [codex, plain, away])
      const keys = [`codex:${ID.alpha}`, `claude:${ID.beta}`, `claude:${ID.gamma}`]
      for (const key of keys) {
        await hover(item(key), true)
        await click(q(`[data-history-row-item="${key}"] [data-history-row-resume]`))
      }
      await settle(resumes[0], { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: true })
      await settle(resumes[1], { kind: 'started', paneId: 'w1:p6', tabId: 'w1:t6', workspaceId: 'w1', fallback: false })
      await settle(resumes[2], { kind: 'started', paneId: 'w1:p7', tabId: 'w1:t7', workspaceId: 'w1', fallback: false })
      const message = (key: string): string | null => q(`[data-history-row-item="${key}"] [data-history-row-message]`)?.textContent ?? null
      await act(async () => { vi.advanceTimersByTime(SUCCESS_NOTE_MS * 3) })
      expect(keys.map(message)).toEqual([`새 탭에서 재개했습니다 · ${CODEX_FOLDER_NOTE}`, null, `새 탭에서 재개했습니다 — ${ELSEWHERE_NOTE}`])
    } finally {
      vi.useRealTimers()
    }
  })
  it('K2 ① 요청 2 응답이 먼저 와 그린 뒤, 행 정체 이상이지만 그보다 옛 정체의 요청 1 응답 → 값 유지', async () => {
    await shown()
    await showRows([keyA])
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp: '300:4' } : entry))))
    expect(countCalls.map((call) => call.input.id)).toEqual([ID.alpha, ID.alpha])
    await settle(countCalls[1], { kind: 'ok', count: 9, stamp: '400:5' })
    await settle(countCalls[0], { kind: 'ok', count: 7, stamp: '300:4' })
    expect(need(`[data-history-row-item="${keyA}"] [data-history-row-count]`).textContent).toBe('메시지 9개')
  })
  it('K2 ② 요청 2 진행 중 요청 1 오류 → 「…」 유지(모름으로 바꾸지 않는다), 요청 2 응답이 그린다', async () => {
    await shown()
    await showRows([keyA])
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp: '300:4' } : entry))))
    const count = (): HTMLElement => need(`[data-history-row-item="${keyA}"] [data-history-row-count]`)
    await settle(countCalls[0], { kind: 'error', message: 'EMFILE' })
    expect([count().textContent, count().dataset['historyRowCount']]).toEqual(['메시지 …', 'loading'])
    await settle(countCalls[1], { kind: 'ok', count: 6, stamp: '300:4' })
    expect(count().textContent).toBe('메시지 6개')
  })
  it('K4 이미 센 행의 정체가 그 값보다 자라 다시 셀 때 — 응답 전엔 직전 실제 값, 응답 뒤 새 값(처음 세는 행은 「…」)', async () => {
    await shown()
    await showRows([keyA, keyG])
    await settle(countCalls.find((call) => call.input.id === ID.alpha), { kind: 'ok', count: 9, stamp: '100:4' })
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp: '500:9' } : entry))))
    const count = (key: string): HTMLElement => need(`[data-history-row-item="${key}"] [data-history-row-count]`)
    expect(countCalls.filter((call) => call.input.id === ID.alpha)).toHaveLength(2)
    expect([count(keyA).textContent, count(keyA).dataset['historyRowCount']]).toEqual(['메시지 9개', 'loading'])
    expect(count(keyG).textContent).toBe('메시지 …')
    await settle(countCalls.filter((call) => call.input.id === ID.alpha)[1], { kind: 'ok', count: 12, stamp: '500:9' })
    expect([count(keyA).textContent, count(keyA).dataset['historyRowCount']]).toEqual(['메시지 12개', 'ok'])
  })
})

describe('r3 수정 — 늦은 오류가 그린 값을 안 지움(L2) · 다시 세는 중 이어받기(L3) · 안내 글은 다른 행 선택 때 지움(I1)', () => {
  it('L2 요청 1 이 usable 로 먼저 그린 뒤 마지막 요청(2) 오류 → 그린 값 유지', async () => {
    await shown()
    await showRows([keyA])
    await click(q('[data-history-refresh]'))
    await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp: '300:4' } : entry))))
    expect(countCalls.map((call) => call.input.id)).toEqual([ID.alpha, ID.alpha])
    await settle(countCalls[0], { kind: 'ok', count: 7, stamp: '300:4' })
    const count = (): HTMLElement => need(`[data-history-row-item="${keyA}"] [data-history-row-count]`)
    expect(count().textContent).toBe('메시지 7개')
    await settle(countCalls[1], { kind: 'error', message: 'EMFILE' })
    expect([count().textContent, count().dataset['historyRowCount']]).toEqual(['메시지 7개', 'ok'])
  })
  it('L3 응답 전 새로고침 두 번(세는 중 → 세는 중) 뒤에도 직전 실제 값을 보인다', async () => {
    await shown()
    await showRows([keyA])
    await settle(countCalls[0], { kind: 'ok', count: 9, stamp: '100:4' })
    for (const stamp of ['500:9', '600:10']) {
      await click(q('[data-history-refresh]'))
      await settle(lists.at(-1), ok(ROWS.map((entry) => (entry.id === ID.alpha ? { ...entry, stamp } : entry))))
    }
    const count = need(`[data-history-row-item="${keyA}"] [data-history-row-count]`)
    expect(countCalls).toHaveLength(3)
    expect([count.textContent, count.dataset['historyRowCount']]).toEqual(['메시지 9개', 'loading'])
    await settle(countCalls[2], { kind: 'ok', count: 14, stamp: '600:10' })
    expect(count.textContent).toBe('메시지 14개')
  })
  it('I1 안내가 붙은 재개 글은 다른 행을 고르면 지워진다 · 실패 글·안내 없는 다른 세션 글은 선택 변경에 남는다', async () => {
    await shown()
    const message = (key: string): string | null => q(`[data-history-row-item="${key}"] [data-history-row-message]`)?.textContent ?? null
    await hover(item(keyG), true)
    await click(q(`[data-history-row-item="${keyG}"] [data-history-row-resume]`))
    await settle(resumes[0], { kind: 'started', paneId: 'w1:p5', tabId: 'w1:t5', workspaceId: 'w1', fallback: false })
    await hover(item(keyA), true)
    await click(q(`[data-history-row-item="${keyA}"] [data-history-row-resume]`))
    await settle(resumes[1], { kind: 'error', message: '실패' })
    expect([message(keyG), message(keyA)]).toEqual([`새 탭에서 재개했습니다 — ${ELSEWHERE_NOTE}`, '재개하지 못했습니다 — 실패'])
    // 안내가 붙은 그 행 자신을 고르면 상세에서 이어 보인다
    await click(q(`[data-history-row="${keyG}"]`))
    await settle(details.at(-1), { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.gamma }) })
    expect(q('[data-history-message]')?.textContent).toBe(`새 탭에서 재개했습니다 — ${ELSEWHERE_NOTE}`)
    // 다른 행을 고르면 안내 글은 지워지고, 실패 글은 남는다
    await click(q(`[data-history-row="${keyB}"]`))
    expect(message(keyG)).toBeNull()
    expect(message(keyA)).toBe('재개하지 못했습니다 — 실패')
    await click(q(`[data-history-row="${keyG}"]`))
    await settle(details.at(-1), { kind: 'ok', detail: detailOf({ provider: 'claude', id: ID.gamma }) })
    expect(q('[data-history-message]')).toBeNull()
  })
})
