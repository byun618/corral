// @vitest-environment happy-dom
// 작업 상세 재구성(CORR-18): 부모 칸(C1–C3·G5) · 칸별 저장 중·줄 서기(C5 상태 표 S1–S8) · 본문 Esc 두 번(C6) · 이동 확인(C7) ·
// 경로 막대·이동 이력(C8 상태 표 H1–H11) · 두 열·좁을 때(C9·C10) · 자식 종류(C11) · 이 작업의 자식으로 만들기(C12) · 피커 단독(C13).
// 실제 WorkService(모의 출처 · 메모리 활동 저장소)를 preload 자리에 잇는다. 판정은 쓰기 호출(출처에 간 요청)과 DOM 으로 한다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkCall, WorkCapability, WorkConnectionStatus, WorkItem, WorkRequest, WorkResponse, WorkSettingsState } from '../../../shared/work.js'
import { MemoryActivity } from '../../../main/work/activity-store.js'
import { mockSourceEntry, seedMockDemoState, type MockState } from '../../../main/work/mock-source.js'
import { WorkService } from '../../../main/work/service.js'
import { WorkSourceRegistry } from '../../../main/work/source.js'
import { CredentialVault } from '../../../main/work/vault.js'
import { FakeCipher, MemoryStore } from '../../../main/work/test-kit.js'
import { TasksPageInPanel } from './TasksPage.harness.js'
import type { TasksFocus } from './TasksPage.js'
import { WorkParentPicker } from './WorkParentPicker.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => { toast.dismiss() })
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

type Rig = {
  service: WorkService; state: MockState; calls: WorkCall[]; connectionId: string
  /** 같은 페이지를 다른 사이드바 작업 줄(`focus`)로 다시 그린다(r1 D). */
  focus: (value: TasksFocus) => void
  /** 연결 요약을 바꿔 알린다(r1 G — 연결 끊김). */
  pushStatus: (status: WorkConnectionStatus) => void
}

const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

/** 두 번째 에픽(CORE-90) — 부모 후보를 둘로. */
function addEpic(state: MockState): void {
  const epic = state.items.find((row) => row.id === 'm-1')
  if (epic === undefined) throw new Error('seed')
  state.items.push({ ...epic, id: 'm-90', key: 'CORE-90', title: '두번째 에픽', body: '', parentId: null, rank: '0', version: 1 })
}

async function rig({ seed, parentChange, token = 'mock_l602_fixture' }: { seed?: (state: MockState) => void; parentChange?: WorkCapability; token?: string } = {}): Promise<Rig> {
  const state = seedMockDemoState()
  seed?.(state)
  const activity = new MemoryActivity()
  let seq = 0
  let listener: (value: WorkSettingsState) => void = () => {}
  const service = new WorkService({
    store: new MemoryStore(), vault: new CredentialVault(new FakeCipher()), sources: new WorkSourceRegistry([mockSourceEntry({ state })]), activity,
    repos: () => [], onChange: (value) => listener(tweak(value)), now: () => Date.now(), newId: () => `id-${(seq += 1)}`,
  })
  // G5 — 부모 바꾸기 능력만 바꾼 능력 표(모의 출처는 늘 켬).
  const tweak = (value: WorkSettingsState): WorkSettingsState => (parentChange === undefined ? value : { ...value, connections: value.connections.map((connection) => ({ ...connection, capabilities: connection.capabilities === null ? null : { ...connection.capabilities, parentChange } })) })
  const added = await service.addConnection({ sourceId: 'mock-jira', token, replaceId: null })
  if (!added.ok) throw new Error('연결 실패')
  const connectionId = service.settings().connections[0]?.id ?? ''
  const page = (focus: TasksFocus | null): React.ReactElement => createElement('div', null, createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {}, focus }), createElement(Toaster))
  const result: Rig = {
    service, state, calls: [], connectionId,
    focus: (value) => { act(() => root.render(page(value))) },
    pushStatus: (status) => { const value = tweak(service.settings()); act(() => listener({ ...value, connections: value.connections.map((connection) => ({ ...connection, status })) })) },
  }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: undefined }),
    setUiPrefs: () => {},
    getWorkSettings: async () => tweak(service.settings()),
    onWorkSettings: (next: (value: WorkSettingsState) => void) => { listener = next; return () => {} },
    workRequest: (request: WorkRequest) => { result.calls.push(request.call); return service.request(request) },
    workActivity: async (query: unknown) => service.activity(query),
  })
  act(() => root.render(page(null)))
  await settle()
  return result
}

const q = (selector: string): Element | null => document.querySelector(selector)
function el(selector: string): HTMLElement {
  const found = q(selector)
  if (!(found instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  return found
}
function press(target: Element): void {
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
function click(selector: string): void {
  press(el(selector))
}
function setValue(target: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function key(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => { target.dispatchEvent(event) })
  return event
}
function input(selector: string): HTMLInputElement | HTMLTextAreaElement {
  const target = el(selector)
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) throw new Error(selector)
  return target
}
async function openCard(itemKey: string): Promise<void> {
  click(`[data-tasks-board] [data-issue-card="${itemKey}"]`)
  await settle()
  expect(q(`[data-issue-detail="${itemKey}"]`)).not.toBeNull()
}
const writes = (calls: WorkCall[]): WorkCall[] => calls.filter((call) => ['updateItem', 'changeStatus', 'setPlacement', 'setParent', 'createItem', 'addComment', 'addRelation', 'removeRelation'].includes(call.op))
function serverItem(r: Rig, id: string): MockState['items'][number] {
  const found = r.state.items.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`서버에 없음: ${id}`)
  return found
}
/** 맞는 요청을 붙들었다가 놓는다(응답은 원래대로, `refuse` 면 거절로). 붙든 요청도 보낸 때 `calls` 에 적는다(요청 순서 단언). */
function holdWhere(r: Rig, match: (call: WorkCall) => boolean, { refuse = null }: { refuse?: 'rejected' | null } = {}): { release: () => Promise<void>; held: () => number } {
  const original = window.corral.workRequest
  let release: (() => void) | undefined
  let count = 0
  const pending = new Promise<void>((resolve) => { release = resolve })
  window.corral.workRequest = async (request: WorkRequest) => {
    if (!match(request.call)) return original(request)
    count += 1
    r.calls.push(request.call)
    await pending
    if (refuse === 'rejected') {
      const refused: WorkResponse = { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: 'fixture refused', status: 400 } }
      return refused
    }
    return r.service.request(request)
  }
  return { release: async () => { release?.(); await settle(20) }, held: () => count }
}
const slot = (field: string): string | null => q(`[data-side-row="${field}"] [data-slot-state]`)?.getAttribute('data-slot-state') ?? null
const banner = (): Element | null => q('[data-issue-conflict]')
const pickPriority = (value: string): void => { click('[data-field="priority"]'); click(`[data-priority-row="${value}"]`) }
const setDue = (value: string): void => setValue(input('[data-field="due"]'), value)
async function dragTo({ card, zone }: { card: string; zone: string }): Promise<void> {
  const target = q(`[data-drop-zone="${zone}"]`); const handle = el(`[data-tasks-board] [data-issue-card="${card}"]`)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  const mouse = (at: EventTarget, name: string, x = 10, y = 10): void => { act(() => { at.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) }) }
  mouse(handle, 'mousedown'); mouse(document, 'mousemove', 50, 500); await settle(); mouse(document, 'mousemove', 52, 502); mouse(document, 'mouseup', 52, 502); await settle(16)
}
const pickRows = (): string[] => [...document.querySelectorAll('[data-parent-pick]')].map((row) => row.getAttribute('data-parent-pick') ?? '')
const undoToast = (label: string): Element | null => [...document.querySelectorAll('[data-toast="moved"]')].find((entry) => entry.closest('[data-sonner-toast]')?.getAttribute('data-removed') !== 'true' && entry.textContent?.includes(label))?.querySelector('[data-toast-undo]') ?? null

describe('C1 부모 고르기·바꾸기·떼기', () => {
  it('후보 = 같은 스페이스에서 이 종류를 받는 작업(자기 제외) + 「부모 없음」 — 고르면 setParent 1건(판 포함), 상세·보드가 새 부모', async () => {
    const r = await rig({ seed: addEpic }); await openCard('CORE-2')
    expect(el('[data-side-row="parent"] [data-parent-value]').getAttribute('data-parent-value')).toBe('CORE-1')
    click('[data-parent-change]')
    expect(pickRows()).toEqual(['none', 'CORE-90', 'CORE-1'])
    const version = String(serverItem(r, 'm-2').version)
    click('[data-parent-pick="CORE-90"]'); await settle(16)
    expect(writes(r.calls)).toEqual([{ op: 'setParent', itemId: 'm-2', spaceKey: 'CORE', parentId: 'm-90', ifVersion: version }])
    expect(serverItem(r, 'm-2').parentId).toBe('m-90')
    expect(el('[data-side-row="parent"] [data-parent-value]').getAttribute('data-parent-value')).toBe('CORE-90')
    expect(q('[data-issue-parents] [data-issue-parent="CORE-90"]')).not.toBeNull()
    expect(q('[data-issue-parents] [data-issue-parent="CORE-1"]')).toBeNull()
    // 작업 페이지 목록 행의 parentId 도 새 값 — 보드 카드의 부모 칩이 따라간다.
    expect(q('[data-tasks-board] [data-issue-card="CORE-2"] [data-parent-chip]')?.getAttribute('data-parent-chip')).toBe('CORE-90')
  })
  it('지금 부모를 다시 고르면 쓰기 0', async () => {
    const r = await rig({ seed: addEpic }); await openCard('CORE-2')
    click('[data-parent-change]'); click('[data-parent-pick="CORE-1"]'); await settle(16)
    expect(writes(r.calls)).toHaveLength(0)
    expect(q('[data-parent-picker]')).toBeNull()
  })
  it('「부모 없음」 = parentId null 1건 — 경로 막대의 조상이 사라진다', async () => {
    const r = await rig(); await openCard('CORE-2')
    click('[data-parent-change]'); click('[data-parent-pick="none"]'); await settle(16)
    expect(writes(r.calls)).toEqual([expect.objectContaining({ op: 'setParent', itemId: 'm-2', parentId: null })])
    expect(serverItem(r, 'm-2').parentId).toBeNull()
    expect(q('[data-side-row="parent"] [data-parent-value="none"]')).not.toBeNull()
    expect(q('[data-issue-parents]')).toBeNull()
  })
})

describe('C2 후보가 빈 이유 · 검색', () => {
  it('후보 0 — 이 종류와 받는 종류 이름', async () => {
    // CORE 의 에픽을 스토리로 — 스토리를 받는 작업이 없다.
    await rig({ seed: (state) => { const epic = state.items.find((row) => row.id === 'm-1'); const story = state.items.find((row) => row.id === 'm-3'); if (epic !== undefined && story !== undefined) epic.kind = { key: 'story', label: 'Story', childKinds: [] } } })
    await openCard('CORE-2')
    click('[data-parent-change]')
    expect(el('[data-parent-empty]').textContent).toBe('이 종류(Story)를 자식으로 받는 작업이 받아 둔 목록에 없습니다 — 받는 종류: Epic')
    expect(pickRows()).toEqual(['none'])
  })
  it('받는 종류가 없는 종류(Epic) — 「받는 종류 없음」', async () => {
    await rig(); await openCard('CORE-1')
    click('[data-parent-change]')
    expect(el('[data-parent-empty]').textContent).toContain('이 종류(Epic)')
    expect(el('[data-parent-empty]').textContent).toContain('받는 종류 없음')
  })
  it('검색 입력 — 키·제목 글 거름', async () => {
    await rig({ seed: addEpic }); await openCard('CORE-2')
    click('[data-parent-change]')
    setValue(input('[data-parent-search]'), '두번째')
    expect(pickRows()).toEqual(['CORE-90'])
    setValue(input('[data-parent-search]'), 'core-1')
    expect(pickRows()).toEqual(['CORE-1'])
    setValue(input('[data-parent-search]'), '없는말')
    expect(q('[data-parent-empty="query"]')).not.toBeNull()
  })
})

describe('C3 되돌리기·실패', () => {
  it('성공 → 되돌리기 토스트 → 이전 부모로 setParent', async () => {
    const r = await rig({ seed: addEpic }); await openCard('CORE-2')
    click('[data-parent-change]'); click('[data-parent-pick="CORE-90"]'); await settle(16)
    const undo = undoToast('부모')
    if (undo === null) throw new Error('되돌리기 토스트 없음')
    press(undo); await settle(16)
    expect(writes(r.calls).map((call) => (call.op === 'setParent' ? call.parentId : null))).toEqual(['m-90', 'm-1'])
    expect(serverItem(r, 'm-2').parentId).toBe('m-1')
    expect(el('[data-side-row="parent"] [data-parent-value]').getAttribute('data-parent-value')).toBe('CORE-1')
  })
  it('출처 거절 → 그 칸에 사유 · 낙관 값 되돌림', async () => {
    const r = await rig({ seed: addEpic }); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'setParent', { refuse: 'rejected' })
    click('[data-parent-change]'); click('[data-parent-pick="CORE-90"]'); await settle()
    expect(el('[data-side-row="parent"] [data-parent-value]').getAttribute('data-parent-value')).toBe('CORE-90')
    await held.release()
    expect(el('[data-parent-error]').textContent).toContain('fixture refused')
    expect(el('[data-side-row="parent"] [data-parent-value]').getAttribute('data-parent-value')).toBe('CORE-1')
    expect(serverItem(r, 'm-2').parentId).toBe('m-1')
    expect(banner()).toBeNull()
  })
  it('충돌 → 기존 충돌 배너(부모 칸)', async () => {
    const r = await rig({ seed: addEpic }); await openCard('CORE-2')
    const server = serverItem(r, 'm-2'); server.parentId = 'm-90'; server.version += 1
    click('[data-parent-change]'); click('[data-parent-pick="none"]'); await settle(16)
    expect(banner()).not.toBeNull()
    expect(q('[data-conflict-field="parent"]')).not.toBeNull()
    expect(q('[data-parent-error]')).toBeNull()
    expect(server.parentId).toBe('m-90')
  })
})

describe('G5 다른 출처 — parentChange 능력', () => {
  it('hidden → 부모 칸은 값만(바꾸기 없음)', async () => {
    await rig({ parentChange: { state: 'hidden' } }); await openCard('CORE-2')
    expect(q('[data-side-row="parent"] [data-parent-value="CORE-1"]')).not.toBeNull()
    expect(q('[data-parent-change]')).toBeNull()
  })
  it('disabled → 흐림 + 사유 · 누름에 쓰기 0', async () => {
    const r = await rig({ parentChange: { state: 'disabled', reason: '이 출처는 부모를 바꾸지 않습니다' } }); await openCard('CORE-2')
    expect(el('[data-parent-change]').getAttribute('aria-disabled')).toBe('true')
    expect(el('[data-parent-reason]').textContent).toBe('이 출처는 부모를 바꾸지 않습니다')
    click('[data-parent-change]'); await settle()
    expect(q('[data-parent-picker]')).toBeNull()
    expect(writes(r.calls)).toHaveLength(0)
  })
  it('on(모의 기본) → 바꾸기 단추가 켜져 있다', async () => {
    await rig(); await openCard('CORE-2')
    expect(el('[data-parent-change]').getAttribute('aria-disabled')).toBeNull()
  })
})

describe('C5 상태 표 — 칸별 저장 중 · 쓰기 줄 서기', () => {
  it('S1 우선순위 저장 중 마감 고름 → 동시에 두 요청 없음, 앞 ok 뒤 새 판으로 마감 · 칸 「저장 중」→「대기」→ 끝', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    expect(slot('priority')).toBe('saving')
    expect(q('[data-issue-busy]')).toBeNull()
    setDue('2026-12-31'); await settle()
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('due')).toBe('waiting')
    await held.release()
    const sent = writes(r.calls)
    expect(sent.map((call) => (call.op === 'updateItem' ? Object.keys(call.fields)[0] : call.op))).toEqual(['priority', 'dueAt'])
    const [first, second] = sent
    if (first?.op !== 'updateItem' || second?.op !== 'updateItem') throw new Error('모양')
    expect(Number(second.ifVersion)).toBe(Number(first.ifVersion) + 1)
    expect(serverItem(r, 'm-2').priority).toBe('high')
    expect(serverItem(r, 'm-2').dueAt?.slice(0, 10)).toBe('2026-12-31')
    expect(slot('priority')).toBeNull(); expect(slot('due')).toBeNull()
    expect(banner()).toBeNull()
  })
  it('S2 앞 쓰기 거절 → 줄에 선 마감은 보내지 않고 그 칸에 「보내지 않았습니다」', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined, { refuse: 'rejected' })
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    await held.release()
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('due')).toBe('dropped')
    expect(el('[data-side-row="due"] [data-slot-state]').textContent).toContain('앞 변경이 실패해 보내지 않았습니다')
    expect(serverItem(r, 'm-2').dueAt).toBeNull()
  })
  it('S2 앞 쓰기 충돌 → 배너 · 줄은 비운다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    const server = serverItem(r, 'm-2'); server.title = '외부 제목'; server.version += 1
    await held.release()
    expect(banner()).not.toBeNull()
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('due')).toBe('dropped')
  })
  it('S3 앞 쓰기가 늦음(30초) → 줄은 계속 기다리고, 늦은 확정 ok 뒤 보낸다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    pickPriority('high')
    await act(async () => { await vi.advanceTimersByTimeAsync(30001) })
    vi.useRealTimers()
    await settle(20)
    setDue('2026-12-31'); await settle(10)
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('due')).toBe('waiting')
    expect(slot('priority')).toBe('saving')
    await held.release()
    await settle(20)
    expect(writes(r.calls).map((call) => (call.op === 'updateItem' ? Object.keys(call.fields)[0] : call.op))).toEqual(['priority', 'dueAt'])
    expect(serverItem(r, 'm-2').dueAt?.slice(0, 10)).toBe('2026-12-31')
    expect(banner()).toBeNull()
  })
  it('S4 저장 중 같은 칸을 다시 고름 → 줄에 마지막 값 1건 · 그 값이 base 와 같으면 보내지 않음', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-30'); await settle()
    setDue('2026-12-31'); await settle()
    click('[data-placement="backlog"]'); await settle()
    click('[data-placement="board"]'); await settle()
    await held.release()
    const sent = writes(r.calls)
    expect(sent).toHaveLength(2)
    expect(sent[1]?.op === 'updateItem' ? sent[1].fields.dueAt?.slice(0, 10) : null).toBe('2026-12-31')
    expect(sent.some((call) => call.op === 'setPlacement')).toBe(false)
    expect(slot('placement')).toBeNull()
  })
  it('S5 줄이 있는 채 다른 작업으로 → 줄은 버림, 새 화면에 흔적 없음', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    await openCard('CORE-4')
    await held.release()
    expect(writes(r.calls)).toHaveLength(1)
    expect(serverItem(r, 'm-2').dueAt).toBeNull()
    expect(q('[data-slot-state]')).toBeNull()
  })
  it('S6 보드 끌기 확인 중 상세에서 고름 → 보드 쓰기를 앞 쓰기로 본다(ok 뒤 보냄)', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'changeStatus')
    await dragTo({ card: 'CORE-2', zone: 'col:st:core-doing' })
    expect(held.held()).toBe(1)
    pickPriority('high'); await settle()
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('priority')).toBe('waiting')
    await held.release()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['changeStatus', 'updateItem'])
    expect(serverItem(r, 'm-2').priority).toBe('high')
    expect(banner()).toBeNull()
  })
  it('S6 보드 끌기가 실패하면 줄에 선 상세 쓰기는 보내지 않는다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'changeStatus', { refuse: 'rejected' })
    await dragTo({ card: 'CORE-2', zone: 'col:st:core-doing' })
    pickPriority('high'); await settle()
    await held.release()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['changeStatus'])
    expect(slot('priority')).toBe('dropped')
  })
  it('S7 상세 읽기 중(코멘트 뒤 재조회)에는 줄 서지 않고 지금처럼 막는다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'getItem')
    setValue(input('[data-comment-composer] textarea'), 'SYNC'); key(input('[data-comment-composer] textarea'), { key: 'Enter', metaKey: true }); await settle(16)
    expect(el('[data-field="priority"]').hasAttribute('disabled')).toBe(true)
    expect(el('[data-field="priority"]').getAttribute('title')).toBe('상세를 다시 받는 중…')
    expect(q('[data-issue-busy]')).not.toBeNull()
    await held.release()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['addComment'])
    expect(el('[data-field="priority"]').hasAttribute('disabled')).toBe(false)
  })
  it('S8 쓰기 진행 중에도 제목·본문 편집기·코멘트 입력·메뉴 열기는 막히지 않고, 그 저장만 줄에 선다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    const title = input('[data-issue-title]')
    expect(title.readOnly).toBe(false)
    act(() => title.focus()); setValue(title, '새 제목'); act(() => title.blur()); await settle()
    expect(title.value).toBe('새 제목')
    expect(q('[data-detail-main] [data-slot-state="waiting"]')).not.toBeNull()
    expect(el('[data-issue-body-edit]').hasAttribute('disabled')).toBe(false)
    click('[data-issue-body-edit]'); setValue(input('[data-md-editor] textarea'), '새 본문'); expect(input('[data-md-editor] textarea').value).toBe('새 본문')
    setValue(input('[data-comment-composer] textarea'), '코멘트 초안'); expect(input('[data-comment-composer] textarea').value).toBe('코멘트 초안')
    click('[data-issue-status]'); expect(q('[data-tasks-menu="status"]')).not.toBeNull()
    expect(el('[data-issue-status]').getAttribute('aria-disabled')).toBeNull()
    expect(writes(r.calls)).toHaveLength(1)
    await held.release()
    expect(writes(r.calls).map((call) => (call.op === 'updateItem' ? Object.keys(call.fields)[0] : call.op))).toEqual(['priority', 'title'])
    expect(serverItem(r, 'm-2').title).toBe('새 제목')
  })
})

describe('C6 본문 Esc 두 번', () => {
  async function openEditor(): Promise<HTMLInputElement | HTMLTextAreaElement> {
    click('[data-issue-body-edit]'); await settle()
    return input('[data-md-editor] textarea')
  }
  it('초안 = 연 때 값 → Esc 한 번에 닫음', async () => {
    await rig(); await openCard('CORE-2')
    const area = await openEditor()
    key(area, { key: 'Escape' }); await settle()
    expect(q('[data-md-editor]')).toBeNull()
  })
  it('바뀐 초안 → 첫 Esc = 경고(버리지 않음) · 두 번째 Esc = 버리고 닫음 · 요청 0', async () => {
    const r = await rig(); await openCard('CORE-2')
    const area = await openEditor()
    setValue(area, '고친 본문')
    const first = key(area, { key: 'Escape' }); await settle()
    expect(first.defaultPrevented).toBe(true)
    expect(q('[data-md-discard-warn]')?.textContent).toContain('한 번 더 Esc')
    expect(input('[data-md-editor] textarea').value).toBe('고친 본문')
    key(area, { key: 'Escape' }); await settle()
    expect(q('[data-md-editor]')).toBeNull()
    expect(writes(r.calls)).toHaveLength(0)
  })
  it('경고 뒤 입력하면 경고가 풀리고 다시 첫 Esc 부터', async () => {
    await rig(); await openCard('CORE-2')
    const area = await openEditor()
    setValue(area, '고친 본문')
    key(area, { key: 'Escape' }); await settle()
    setValue(area, '고친 본문 더')
    expect(q('[data-md-discard-warn]')).toBeNull()
    key(area, { key: 'Escape' }); await settle()
    expect(q('[data-md-editor]')).not.toBeNull()
    expect(q('[data-md-discard-warn]')).not.toBeNull()
  })
  it('IME 조합 중 Esc 는 세지 않는다', async () => {
    await rig(); await openCard('CORE-2')
    const area = await openEditor()
    setValue(area, '한글')
    key(area, { key: 'Escape', isComposing: true }); await settle()
    expect(q('[data-md-discard-warn]')).toBeNull()
    key(area, { key: 'Escape', keyCode: 229 }); await settle()
    expect(q('[data-md-discard-warn]')).toBeNull()
    expect(q('[data-md-editor]')).not.toBeNull()
  })
  it('「취소」 단추도 같은 규칙 — 바뀐 초안이면 첫 누름은 경고', async () => {
    await rig(); await openCard('CORE-2')
    const area = await openEditor()
    setValue(area, '고친 본문')
    click('[data-md-cancel]'); await settle()
    expect(q('[data-md-editor]')).not.toBeNull()
    expect(q('[data-md-discard-warn]')).not.toBeNull()
    click('[data-md-cancel]'); await settle()
    expect(q('[data-md-editor]')).toBeNull()
  })
})

describe('C7 이동 시 초안 보호', () => {
  async function dirty(): Promise<void> {
    click('[data-issue-body-edit]'); await settle()
    setValue(input('[data-md-editor] textarea'), '저장 안 한 초안')
  }
  it('보드 카드 클릭 → 확인 · 「계속 편집」 = 대상·초안 그대로', async () => {
    await rig(); await openCard('CORE-2'); await dirty()
    click('[data-tasks-board] [data-issue-card="CORE-4"]'); await settle()
    expect(q('[data-issue-leave-confirm]')).not.toBeNull()
    expect(q('[data-issue-detail="CORE-2"]')).not.toBeNull()
    click('[data-leave-keep]'); await settle()
    expect(q('[data-issue-leave-confirm]')).toBeNull()
    expect(q('[data-issue-detail="CORE-2"]')).not.toBeNull()
    expect(input('[data-md-editor] textarea').value).toBe('저장 안 한 초안')
  })
  it('「버리고 이동」 = 그 작업으로', async () => {
    await rig(); await openCard('CORE-2'); await dirty()
    click('[data-tasks-board] [data-issue-card="CORE-4"]'); await settle()
    click('[data-leave-discard]'); await settle()
    expect(q('[data-issue-detail="CORE-4"]')).not.toBeNull()
    expect(q('[data-md-editor]')).toBeNull()
  })
  it('상세 안 링크(부모 경로·부모 칸) · 닫기(✕) 도 같은 확인', async () => {
    await rig(); await openCard('CORE-2'); await dirty()
    click('[data-issue-parents] [data-issue-parent="CORE-1"]'); await settle()
    expect(q('[data-issue-leave-confirm]')).not.toBeNull(); click('[data-leave-keep]')
    click('[data-side-row="parent"] [data-parent-value]'); await settle()
    expect(q('[data-issue-leave-confirm]')).not.toBeNull(); click('[data-leave-keep]')
    click('[data-issue-close]'); await settle()
    expect(q('[data-issue-leave-confirm]')).not.toBeNull()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('true')
    click('[data-leave-discard]'); await settle()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('false')
  })
  it('초안이 연 값 그대로면 묻지 않고 이동', async () => {
    await rig(); await openCard('CORE-2')
    click('[data-issue-body-edit]'); await settle()
    click('[data-tasks-board] [data-issue-card="CORE-4"]'); await settle()
    expect(q('[data-issue-leave-confirm]')).toBeNull()
    expect(q('[data-issue-detail="CORE-4"]')).not.toBeNull()
  })
})

describe('C8 경로 막대 · 이동 이력', () => {
  const back = (): HTMLButtonElement => { const found = el('[data-detail-back]'); if (!(found instanceof HTMLButtonElement)) throw new Error('back'); return found }
  const forward = (): HTMLButtonElement => { const found = el('[data-detail-forward]'); if (!(found instanceof HTMLButtonElement)) throw new Error('forward'); return found }
  const shownKey = (): string | null => q('[data-issue-detail]')?.getAttribute('data-issue-detail') ?? null
  it('경로 막대 = ← → + 조상 경로 + 지금 키', async () => {
    await rig(); await openCard('CORE-2')
    expect(q('[data-detail-path] [data-detail-back]')).not.toBeNull()
    expect(q('[data-detail-path] [data-issue-parents] [data-issue-parent="CORE-1"]')).not.toBeNull()
    expect(el('[data-detail-path] [data-detail-path-current]').textContent).toBe('CORE-2')
  })
  it('H1–H5 · H9 — 열기·자식·←·→·잘림·사라진 작업은 건너뛰지 않음', async () => {
    const r = await rig(); await openCard('CORE-1')
    expect(back().disabled).toBe(true); expect(forward().disabled).toBe(true) // H1
    click('[data-child-row="CORE-2"]'); await settle()
    expect(shownKey()).toBe('CORE-2'); expect(back().disabled).toBe(false) // H2
    press(back()); await settle()
    expect(shownKey()).toBe('CORE-1'); expect(forward().disabled).toBe(false) // H3
    press(forward()); await settle()
    expect(shownKey()).toBe('CORE-2'); expect(forward().disabled).toBe(true) // H4
    press(back()); await settle()
    click('[data-link-row="WEB-1"] .issue-link-open'); await settle()
    expect(shownKey()).toBe('WEB-1'); expect(forward().disabled).toBe(true) // H5 — B 잘림
    press(back()); await settle()
    expect(shownKey()).toBe('CORE-1')
    press(forward()); await settle()
    expect(shownKey()).toBe('WEB-1')
    // H9 — 이력의 작업이 사라져도 그 위치로 가면 「없는 작업」.
    r.state.items = r.state.items.filter((row) => row.id !== 'm-1')
    press(back()); await settle(16)
    expect(q('[data-issue-gone]')).not.toBeNull()
  })
  it('H6 상세가 열린 채 보드에서 연 작업도 이력에 든다', async () => {
    await rig(); await openCard('CORE-2')
    await openCard('CORE-4')
    expect(back().disabled).toBe(false)
    press(back()); await settle()
    expect(shownKey()).toBe('CORE-2')
  })
  it('H7 상세를 닫았다 다시 열면 새 이력 · H8 넓은/좁은 전환은 그대로', async () => {
    await rig(); await openCard('CORE-2'); await openCard('CORE-4')
    click('[data-issue-full]'); await settle()
    expect(q('.issue-detail.is-full')).not.toBeNull()
    expect(back().disabled).toBe(false) // H8
    click('[data-issue-full]'); await settle()
    expect(back().disabled).toBe(false)
    click('[data-issue-close]'); await settle()
    await openCard('CORE-4')
    expect(back().disabled).toBe(true) // H7
  })
  it('H10 키 ←/→ — 상세 안(입력 밖)·수식 키 없음일 때만, 입력 칸 안은 캐럿 그대로', async () => {
    await rig(); await openCard('CORE-2'); await openCard('CORE-4')
    const title = input('[data-issue-title]')
    const inTitle = key(title, { key: 'ArrowLeft' }); await settle()
    expect(inTitle.defaultPrevented).toBe(false); expect(shownKey()).toBe('CORE-4')
    key(el('[data-detail-path-current]'), { key: 'ArrowLeft', metaKey: true }); await settle()
    expect(shownKey()).toBe('CORE-4')
    key(el('[data-detail-path-current]'), { key: 'ArrowLeft', isComposing: true }); await settle()
    expect(shownKey()).toBe('CORE-4')
    click('[data-field="priority"]')
    key(el('[data-detail-path-current]'), { key: 'ArrowLeft' }); await settle()
    expect(shownKey()).toBe('CORE-4') // 열린 메뉴
    click('[data-field="priority"]')
    key(el('[data-detail-path-current]'), { key: 'ArrowLeft' }); await settle()
    expect(shownKey()).toBe('CORE-2')
    key(el('[data-detail-path-current]'), { key: 'ArrowRight' }); await settle()
    expect(shownKey()).toBe('CORE-4')
  })
  it('H11 본문 초안이 바뀐 채 ← → C7 확인', async () => {
    await rig(); await openCard('CORE-2'); await openCard('CORE-4')
    click('[data-issue-body-edit]'); await settle(); setValue(input('[data-md-editor] textarea'), '초안')
    press(back()); await settle()
    expect(q('[data-issue-leave-confirm]')).not.toBeNull(); expect(shownKey()).toBe('CORE-4')
    click('[data-leave-discard]'); await settle()
    expect(shownKey()).toBe('CORE-2')
  })
})

describe('C9·C10 두 열 · 좁을 때', () => {
  const MAIN = ['[data-issue-title]', '[data-issue-body]', '[data-issue-children]', '[data-issue-activity]', '[data-comment-composer]']
  const SIDE = ['[data-issue-status]', '[data-side-row="kind"]', '[data-side-row="parent"]', '[data-field="priority"]', '[data-field="due"]', '[data-field="placement"]', '[data-side-row="blocked"]', '[data-issue-work]', '[data-issue-links]']
  function columns(): { main: string[]; side: string[] } {
    return {
      main: MAIN.filter((selector) => q(`[data-detail-main] ${selector}`) === null),
      side: SIDE.filter((selector) => q(`[data-detail-side] ${selector}`) === null),
    }
  }
  it('C9 넓은 모드 — 가운데 = 제목·본문·자식·활동(코멘트 입력), 사이드바 = 상태·종류·부모·우선순위·마감·배치·막힘·작업·연결', async () => {
    await rig(); await openCard('CORE-1')
    click('[data-issue-full]'); await settle()
    expect(q('.issue-detail.is-full')).not.toBeNull()
    expect(columns()).toEqual({ main: [], side: [] })
    expect(q('[data-detail-side] [data-issue-title]')).toBeNull()
    expect(q('[data-detail-main] [data-issue-status]')).toBeNull()
    expect(el('[data-side-row="kind"]').textContent).toContain('Epic')
    // 종류 바꾸기(CORR-19) — 모의 출처는 능력이 흐림이라 흐린 「바꾸기」 + 이유.
    expect(el('[data-side-row="kind"] [data-kind-change]').getAttribute('aria-disabled')).toBe('true')
  })
  it('C10 좁은 패널 모드 — 같은 칸이 빠짐없이 그려진다', async () => {
    await rig(); await openCard('CORE-1')
    expect(q('.issue-detail.is-full')).toBeNull()
    expect(columns()).toEqual({ main: [], side: [] })
  })
  it('막힘 칸 — 열린 막힘 수·키(CORE-6 ← CORE-2 열림 · CORE-7 완료는 빠짐)', async () => {
    await rig(); await openCard('CORE-6')
    expect(el('[data-side-row="blocked"] [data-blocked-count]').getAttribute('data-blocked-count')).toBe('1')
    expect(q('[data-side-row="blocked"] [data-blocked-key="CORE-2"]')).not.toBeNull()
    expect(q('[data-side-row="blocked"] [data-blocked-key="CORE-7"]')).toBeNull()
  })
})

describe('C11 자식 추가 종류', () => {
  it('childKinds 가 둘 이상(Epic: Story·Bug) → 종류 고르기, 기본 첫 종류 · 보낸 kindKey = 고른 종류', async () => {
    const r = await rig(); await openCard('CORE-1')
    click('[data-child-add]')
    expect([...document.querySelectorAll('[data-child-kind]')].map((entry) => entry.getAttribute('data-child-kind'))).toEqual(['story', 'bug'])
    expect(el('[data-child-kind="story"]').getAttribute('aria-checked')).toBe('true')
    click('[data-child-kind="bug"]')
    setValue(input('[data-child-title]'), '새 버그'); key(input('[data-child-title]'), { key: 'Enter' }); await settle(16)
    expect(writes(r.calls)).toEqual([expect.objectContaining({ op: 'createItem', parentId: 'm-1', kindKey: 'bug', title: '새 버그' })])
    // 모의 출처의 Bug 는 필수 필드가 있어 인라인 추가를 거절한다 — 그 자리에 사유(고른 종류로 갔다는 증거).
    expect(el('[data-child-error]').textContent).toContain('Customer impact')
    click('[data-child-kind="story"]')
    key(input('[data-child-title]'), { key: 'Enter' }); await settle(16)
    expect(writes(r.calls)[1]).toEqual(expect.objectContaining({ op: 'createItem', kindKey: 'story', title: '새 버그' }))
    expect([...document.querySelectorAll('[data-child-row]')].some((row) => row.textContent?.includes('새 버그'))).toBe(true)
  })
  it('childKinds 가 하나면 고르기 없이 그 종류', async () => {
    const r = await rig({ seed: (state) => { const epic = state.items.find((row) => row.id === 'm-1'); if (epic !== undefined) epic.kind = { key: 'epic', label: 'Epic', childKinds: ['story'] } } })
    await openCard('CORE-1')
    click('[data-child-add]')
    expect(q('[data-child-kind]')).toBeNull()
    setValue(input('[data-child-title]'), '새 스토리'); key(input('[data-child-title]'), { key: 'Enter' }); await settle(16)
    expect(writes(r.calls)).toEqual([expect.objectContaining({ op: 'createItem', kindKey: 'story' })])
  })
  it('childKinds 가 빈 종류(Story)는 자식 절이 없다', async () => {
    await rig(); await openCard('CORE-2')
    expect(q('[data-issue-children]')).toBeNull()
  })
})

describe('C12 이 작업의 자식으로 만들기', () => {
  it('만들기 창이 부모 = 이 작업, 종류 = 첫 자식 종류로 열리고, 만든 뒤 상세 자식 목록에 새 자식', async () => {
    const r = await rig(); await openCard('CORE-1')
    click('[data-child-create]'); await settle(16)
    expect(q('[data-quick-create]')).not.toBeNull()
    expect(el('[data-quick-create-parent]').textContent).toContain('CORE-1')
    expect(el('[data-quick-create-kind="story"]').getAttribute('aria-checked')).toBe('true')
    setValue(input('[data-quick-create-title]'), '창에서 만든 자식')
    click('[data-quick-create-submit]'); await settle(30)
    expect(writes(r.calls)).toEqual([expect.objectContaining({ op: 'createItem', parentId: 'm-1', kindKey: 'story', title: '창에서 만든 자식' })])
    // 만들기 창은 만든 작업의 상세를 연다(기존 동작) — 새 자식의 부모 = 이 작업, ← 로 돌아오면 이 작업의 자식 목록에 새 자식.
    expect(input('[data-issue-title]').value).toBe('창에서 만든 자식')
    expect(q('[data-issue-parents] [data-issue-parent="CORE-1"]')).not.toBeNull()
    click('[data-detail-back]'); await settle(16)
    expect(q('[data-issue-detail="CORE-1"]')).not.toBeNull()
    expect([...document.querySelectorAll('[data-issue-children] [data-child-row]')].some((row) => row.textContent?.includes('창에서 만든 자식'))).toBe(true)
  })
  it('만들기 창에서 종류를 Epic 으로 바꾸면 기존 checkParent 안내대로 부모를 비운다', async () => {
    await rig(); await openCard('CORE-1')
    click('[data-child-create]'); await settle(16)
    click('[data-quick-create-kind="epic"]'); await settle()
    expect(el('[data-quick-create-parent]').textContent).toContain('부모 없음')
    expect(q('[data-quick-create-notice]')?.textContent ?? '').toContain('CORE-1')
  })
})

describe('C13 부모 피커 — 상세 없이 단독', () => {
  const kind = { key: 'story', label: 'Story', childKinds: [] }
  const epicKind = { key: 'epic', label: 'Epic', childKinds: ['story'] }
  const base: WorkItem = {
    id: 's', key: 'X-1', spaceKey: 'X', title: '자식', body: null, kind, statusKey: 'todo', category: 'todo', resolution: null, doneAt: null, priority: null, dueAt: null,
    parentId: 'e1', placement: 'board', rank: null, openBlockerCount: 0, openBlockers: [], relations: null, updatedAt: '2026-12-16T00:00:00.000Z', version: '1', workLinks: [], bodyLock: null,
  }
  const epic = (id: string, title: string): WorkItem => ({ ...base, id, key: `X-${id}`, title, kind: epicKind, parentId: null })
  it('후보·「부모 없음」 을 그리고 고름 콜백에 id(없음은 null)를 준다 · Enter 로도 고른다', () => {
    const picks: (string | null)[] = []
    act(() => root.render(createElement(WorkParentPicker, { item: base, candidates: [epic('e1', '하나'), epic('e2', '둘')], emptyReason: '없음', onPick: (id: string | null) => picks.push(id), onClose: () => {} })))
    expect(pickRows()).toEqual(['none', 'X-e1', 'X-e2'])
    expect(el('[data-parent-pick="X-e1"]').classList.contains('is-on')).toBe(true)
    click('[data-parent-pick="X-e2"]')
    click('[data-parent-pick="none"]')
    key(el('[data-parent-search]'), { key: 'ArrowDown' })
    key(el('[data-parent-search]'), { key: 'Enter' })
    expect(picks).toEqual(['e2', null, 'e1'])
  })
  it('후보 0 → 빈 이유 · Esc → 닫기', () => {
    let closed = 0
    act(() => root.render(createElement(WorkParentPicker, { item: base, candidates: [], emptyReason: '받는 종류 없음 이유', onPick: () => {}, onClose: () => { closed += 1 } })))
    expect(el('[data-parent-empty]').textContent).toBe('받는 종류 없음 이유')
    key(el('[data-parent-search]'), { key: 'Escape' })
    expect(closed).toBe(1)
  })
})

describe('리뷰 r1 반영', () => {
  async function lateHeld(r: Rig, { refuse = null }: { refuse?: 'rejected' | null } = {}): Promise<{ release: () => Promise<void> }> {
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined, { refuse })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    pickPriority('high')
    await act(async () => { await vi.advanceTimersByTimeAsync(30001) })
    vi.useRealTimers()
    await settle(20)
    return held
  }
  it('A S3 충돌 검사가 꺼진 출처 — 상세 쓰기가 늦어도 늦은 확정 전에는 줄이 나가지 않고, 늦은 ok 뒤 나간다', async () => {
    const r = await rig({ token: 'mock_l602_cap-conflictCheck-off' }); await openCard('CORE-2')
    const held = await lateHeld(r)
    setDue('2026-12-31'); await settle(10)
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('due')).toBe('waiting')
    await held.release(); await settle(20)
    expect(writes(r.calls).map((call) => (call.op === 'updateItem' ? Object.keys(call.fields)[0] : call.op))).toEqual(['priority', 'dueAt'])
    expect(serverItem(r, 'm-2').dueAt?.slice(0, 10)).toBe('2026-12-31')
  })
  it('A S3·S2 충돌 검사가 꺼진 출처 — 늦은 확정이 실패면 줄은 나가지 않고 dropped', async () => {
    const r = await rig({ token: 'mock_l602_cap-conflictCheck-off' }); await openCard('CORE-2')
    const held = await lateHeld(r, { refuse: 'rejected' })
    setDue('2026-12-31'); await settle(10)
    await held.release(); await settle(20)
    expect(writes(r.calls)).toHaveLength(1)
    expect(slot('due')).toBe('dropped')
    expect(serverItem(r, 'm-2').dueAt).toBeNull()
  })
  it('B S5 닫힘 — 줄이 있는 채 패널을 숨기면(✕) 줄은 버린다, 이미 보낸 쓰기는 확정된다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    click('[data-issue-close]'); await settle()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('false')
    await held.release()
    expect(writes(r.calls)).toHaveLength(1)
    expect(serverItem(r, 'm-2').priority).toBe('high')
    expect(serverItem(r, 'm-2').dueAt).toBeNull()
  })
  it('R2-A 줄에 선 본문·코멘트·마감 + 닫기 → 다시 열기 = 입력 풀림·초안 보존·사유 표시·서버 변경 0·낙관 값은 base', async () => {
    const r = await rig(); await openCard('CORE-2')
    const before = serverItem(r, 'm-2').body
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    click('[data-issue-body-edit]'); await settle(); setValue(input('[data-md-editor] textarea'), '줄에 선 본문')
    click('[data-md-save]'); await settle()
    const composer = input('[data-comment-composer] textarea'); setValue(composer, '줄에 선 코멘트')
    key(composer, { key: 'Enter', metaKey: true }); await settle()
    setDue('2026-12-31'); await settle()
    expect(slot('due')).toBe('waiting')
    click('[data-issue-close]'); await settle()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('false')
    await held.release()
    await openCard('CORE-2')
    // 서버 변경 0 — 붙든 우선순위만 나갔다.
    expect(writes(r.calls)).toHaveLength(1)
    expect(serverItem(r, 'm-2').body).toBe(before)
    expect(serverItem(r, 'm-2').dueAt).toBeNull()
    // 본문 — 편집기·초안 그대로, 저장 단추 풀림, 사유 표시.
    expect(input('[data-md-editor] textarea').value).toBe('줄에 선 본문')
    expect(el('[data-md-save]').hasAttribute('disabled')).toBe(false)
    expect(el('[data-md-editor]').textContent).toContain('상세를 닫아 보내지 않았습니다')
    // 코멘트 — 초안 그대로, 사유 표시, 다시 보내면 나간다.
    expect(input('[data-comment-composer] textarea').value).toBe('줄에 선 코멘트')
    expect(el('[data-comment-error]').textContent).toContain('상세를 닫아 보내지 않았습니다')
    // 마감 — 낙관 값은 base(빈 값), 칸에 사유.
    expect(input('[data-field="due"]').value).toBe('')
    expect(slot('due')).toBe('dropped')
    key(input('[data-comment-composer] textarea'), { key: 'Enter', metaKey: true }); await settle(16)
    expect(writes(r.calls).filter((call) => call.op === 'addComment')).toHaveLength(1)
    click('[data-md-save]'); await settle(16)
    expect(serverItem(r, 'm-2').body).toBe('줄에 선 본문')
  })
  it('R3-1 닫힘의 줄 버림은 버린 칸만 base — 이미 보낸(확정 전) 쓰기의 낙관 값은 둔다(닫은 직후 상세)', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    click('[data-issue-close]'); await settle()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('false')
    // 숨긴 상세 — 보낸 우선순위는 낙관 값 그대로, 줄에 섰던 마감만 base.
    expect(el('[data-field="priority"]').textContent).toContain('높음')
    expect(input('[data-field="due"]').value).toBe('')
    expect(slot('due')).toBe('dropped')
    await held.release()
    expect(serverItem(r, 'm-2').priority).toBe('high')
    expect(serverItem(r, 'm-2').dueAt).toBeNull()
  })
  it('R3-1 연결 막힘(G)의 줄 버림도 버린 칸만 base — 보낸 쓰기의 낙관 값은 둔다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    r.pushStatus('offline'); await settle()
    expect(slot('due')).toBe('dropped')
    expect(input('[data-field="due"]').value).toBe('')
    expect(el('[data-field="priority"]').textContent).toContain('높음')
    expect(slot('priority')).toBe('saving')
    r.pushStatus('ok'); await held.release()
    expect(serverItem(r, 'm-2').priority).toBe('high')
  })
  it('R3-2 닫기 전에 시작된 연결 추가(조회 뒤 쓰기)는 닫힌 상세에서 줄에 서지 않고 버린다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    const lookup = holdWhere(r, (call) => call.op === 'findByKey')
    click('[data-link-add]'); await settle()
    setValue(input('[data-link-key]'), 'CORE-4')
    click('[data-link-submit]'); await settle()
    expect(lookup.held()).toBe(1)
    click('[data-issue-close]'); await settle()
    await lookup.release()
    await held.release()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['updateItem'])
    await openCard('CORE-2')
    expect(el('[data-link-error]').textContent).toContain('상세를 닫아 보내지 않았습니다')
  })
  it('R2-C 앱 사이드바로 지금 보는 작업을 다시 열면 확인 없이 그대로', async () => {
    const r = await rig(); await openCard('CORE-2')
    click('[data-issue-body-edit]'); await settle(); setValue(input('[data-md-editor] textarea'), '초안')
    r.focus({ seq: 1, connectionId: r.connectionId, itemId: 'm-2', key: 'CORE-2' }); await settle()
    expect(q('[data-issue-leave-confirm]')).toBeNull()
    expect(q('[data-issue-detail="CORE-2"]')).not.toBeNull()
    expect(input('[data-md-editor] textarea').value).toBe('초안')
    // 숨긴 패널(✕ 는 초안 확인 → 버리기)도 같은 작업이면 확인 없이 다시 보인다.
    click('[data-issue-close]'); await settle(); click('[data-leave-discard]'); await settle()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('false')
    r.focus({ seq: 2, connectionId: r.connectionId, itemId: 'm-2', key: 'CORE-2' }); await settle()
    expect(el('[data-right-panel-detail]').getAttribute('data-panel-shown')).toBe('true')
    expect(q('[data-issue-leave-confirm]')).toBeNull()
  })
  it('C H9 「없는 작업」 화면에도 ← → (단추·키)', async () => {
    const r = await rig(); await openCard('CORE-1')
    click('[data-child-row="CORE-2"]'); await settle()
    click('[data-detail-back]'); await settle()
    r.state.items = r.state.items.filter((row) => row.id !== 'm-2')
    click('[data-detail-forward]'); await settle(16)
    expect(q('[data-issue-gone]')).not.toBeNull()
    const back = el('[data-issue-gone] [data-detail-back]')
    expect(back.hasAttribute('disabled')).toBe(false)
    press(back); await settle(16)
    expect(q('[data-issue-detail="CORE-1"]')).not.toBeNull()
    click('[data-detail-forward]'); await settle(16)
    expect(q('[data-issue-gone]')).not.toBeNull()
    key(el('[data-issue-gone] [data-detail-path]'), { key: 'ArrowLeft' }); await settle(16)
    expect(q('[data-issue-detail="CORE-1"]')).not.toBeNull()
  })
  it('D 앱 사이드바 작업 줄(focus)로 바꿀 때도 본문 초안 확인', async () => {
    const r = await rig(); await openCard('CORE-2')
    click('[data-issue-body-edit]'); await settle(); setValue(input('[data-md-editor] textarea'), '초안')
    r.focus({ seq: 1, connectionId: r.connectionId, itemId: 'm-4', key: 'CORE-4' }); await settle()
    expect(q('[data-issue-leave-confirm]')).not.toBeNull()
    expect(q('[data-issue-detail="CORE-2"]')).not.toBeNull()
    click('[data-leave-discard]'); await settle()
    expect(q('[data-issue-detail="CORE-4"]')).not.toBeNull()
  })
  it('E 앞 쓰기 확인 중 체크 칸은 막히고 사유 툴팁', async () => {
    const r = await rig(); serverItem(r, 'm-2').body = '- [ ] 하나'; await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    const box = el('[data-issue-body] input[type=checkbox]')
    expect(box.hasAttribute('disabled')).toBe(true)
    expect(box.getAttribute('title')).toContain('확인하는 중')
    await held.release()
    expect(el('[data-issue-body] input[type=checkbox]').hasAttribute('disabled')).toBe(false)
  })
  it('G 줄에 선 뒤 연결 쓰기가 막히면 줄을 비우고 그 칸에 알린다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined)
    pickPriority('high'); await settle()
    setDue('2026-12-31'); await settle()
    r.pushStatus('offline'); await settle()
    expect(slot('due')).toBe('dropped')
    expect(el('[data-side-row="due"] [data-slot-state]').textContent).toContain('연결이 막혀 보내지 않았습니다')
    r.pushStatus('ok'); await held.release()
    expect(writes(r.calls)).toHaveLength(1)
  })
  it('L 만들기 창이 이미 열려 있으면 「이 작업의 자식으로 만들기」 가 사유를 알린다', async () => {
    await rig(); await openCard('CORE-1')
    click('[data-child-create]'); await settle(16)
    expect(q('[data-quick-create]')).not.toBeNull()
    click('[data-child-create]'); await settle(16)
    expect([...document.querySelectorAll('[data-toast="failed"]')].some((entry) => entry.textContent?.includes('만들기 창을 열지 못했습니다'))).toBe(true)
  })
  it('L 편집기 — 저장 실패 뒤 Esc 경고에도 실패 사유가 함께 보인다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateItem' && call.fields.body !== undefined, { refuse: 'rejected' })
    click('[data-issue-body-edit]'); await settle(); const area = input('[data-md-editor] textarea'); setValue(area, '고친 본문')
    click('[data-md-save]'); await held.release()
    key(area, { key: 'Escape' }); await settle()
    expect(el('[data-md-discard-warn]').textContent).toContain('fixture refused')
    expect(el('[data-md-discard-warn]').textContent).toContain('한 번 더 Esc')
  })
})
