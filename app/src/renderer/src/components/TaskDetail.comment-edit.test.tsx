// @vitest-environment happy-dom
// 활동 코멘트 수정·삭제: 화면 수정(C7) · 삭제 확인(C8) · 코멘트 쓰기 줄 서기(C9 상태 표 Q1–Q8) · 사라진 코멘트(C10) · 새 코멘트 입력 회귀(C11) · 다른 출처의 흐림·숨김(G5).
// 실제 WorkService(모의 출처 — `cap-commentEdit-on` 토큰으로 켠 것 · 메모리 활동 저장소)를 preload 자리에 잇는다. 판정은 쓰기 호출(출처에 간 요청)과 DOM 으로 한다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMENT_EDIT_OFF, type WorkCall, type WorkConnectionStatus, type WorkRequest, type WorkResponse, type WorkSettingsState } from '../../../shared/work.js'
import { MemoryActivity } from '../../../main/work/activity-store.js'
import { mockSourceEntry, seedMockDemoState, type MockState } from '../../../main/work/mock-source.js'
import { WorkService } from '../../../main/work/service.js'
import { WorkSourceRegistry } from '../../../main/work/source.js'
import { CredentialVault } from '../../../main/work/vault.js'
import { FakeCipher, MemoryStore } from '../../../main/work/test-kit.js'
import { QUEUE_CLOSED, QUEUE_DROPPED } from '../hooks/useTaskDetail.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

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
})

type Rig = { service: WorkService; state: MockState; calls: WorkCall[]; pushStatus: (status: WorkConnectionStatus) => void }

const ON = 'mock_l602_fixture_cap-commentEdit-on'
const MISSING = '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.'

const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

/** CORE-2(m-2) 에 코멘트 셋 — 시각 순(활동 칸은 새 것이 위). */
function seedComments(state: MockState): void {
  state.comments['m-2'] = [
    { id: 'c-a', author: '모의 웹', body: 'alpha', createdAt: '2026-10-13T00:00:01.000Z' },
    { id: 'c-b', author: '모의 웹', body: 'bravo', createdAt: '2026-10-13T00:00:02.000Z' },
    { id: 'c-c', author: '모의 웹', body: 'charlie', createdAt: '2026-10-13T00:00:03.000Z' },
  ]
}

async function rig({ token = ON }: { token?: string } = {}): Promise<Rig> {
  const state = seedMockDemoState()
  seedComments(state)
  let seq = 0
  let listener: (value: WorkSettingsState) => void = () => {}
  const service = new WorkService({
    store: new MemoryStore(), vault: new CredentialVault(new FakeCipher()), sources: new WorkSourceRegistry([mockSourceEntry({ state })]), activity: new MemoryActivity(),
    repos: () => [], onChange: (value) => listener(value), now: () => Date.now(), newId: () => `id-${(seq += 1)}`,
  })
  const added = await service.addConnection({ sourceId: 'mock-jira', token, replaceId: null })
  if (!added.ok) throw new Error('연결 실패')
  const page = createElement('div', null, createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {}, focus: null }), createElement(Toaster))
  const result: Rig = {
    service, state, calls: [],
    pushStatus: (status) => { const value = service.settings(); act(() => listener({ ...value, connections: value.connections.map((connection) => ({ ...connection, status })) })) },
  }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: undefined }),
    setUiPrefs: () => {},
    getWorkSettings: async () => service.settings(),
    onWorkSettings: (next: (value: WorkSettingsState) => void) => { listener = next; return () => {} },
    workRequest: (request: WorkRequest) => { result.calls.push(request.call); return service.request(request) },
    workActivity: async (query: unknown) => service.activity(query),
  })
  act(() => root.render(page))
  await settle()
  return result
}

const q = (selector: string): Element | null => document.querySelector(selector)
function el(selector: string): HTMLElement {
  const found = q(selector)
  if (!(found instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  return found
}
function click(selector: string): void {
  const target = el(selector)
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
function setValue(target: HTMLTextAreaElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function key(target: EventTarget, init: KeyboardEventInit): void {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
}
function area(selector: string): HTMLTextAreaElement {
  const target = el(selector)
  if (!(target instanceof HTMLTextAreaElement)) throw new Error(selector)
  return target
}
async function openCard(itemKey: string): Promise<void> {
  click(`[data-tasks-board] [data-issue-card="${itemKey}"]`)
  await settle()
  expect(q(`[data-issue-detail="${itemKey}"]`)).not.toBeNull()
}

const row = (id: string): string => `[data-comment-id="${id}"]`
const rowSlot = (id: string): string | null => q(`${row(id)} [data-slot-state]`)?.getAttribute('data-slot-state') ?? null
const editorOf = (id: string): HTMLTextAreaElement => area(`${row(id)} [data-md-editor] textarea`)
const bodyOf = (id: string): string => el(`${row(id)} .issue-activity-comment`).textContent ?? ''
const shownIds = (): string[] => [...document.querySelectorAll('[data-comment-id]')].map((entry) => entry.getAttribute('data-comment-id') ?? '')
const commentCount = (): string => el('[data-activity-filter="comment"] .issue-count').textContent ?? ''
const serverBodies = (r: Rig): string[] => (r.state.comments['m-2'] ?? []).map((comment) => `${comment.id}:${comment.body}`)
/** 출처에 간 쓰기(읽기 제외) — 요청 순서. */
const writes = (calls: WorkCall[]): WorkCall[] => calls.filter((call) => ['updateItem', 'changeStatus', 'setPlacement', 'setParent', 'createItem', 'addComment', 'updateComment', 'deleteComment', 'addRelation', 'removeRelation'].includes(call.op))
const commentWrites = (calls: WorkCall[]): WorkCall[] => calls.filter((call) => call.op === 'updateComment' || call.op === 'deleteComment')

function startEdit(id: string, body: string): void {
  click(`${row(id)} [data-comment-edit]`)
  setValue(editorOf(id), body)
}
function save(id: string): void {
  key(editorOf(id), { key: 'Enter', metaKey: true })
}
function confirmDelete(id: string): void {
  click(`${row(id)} [data-comment-delete]`)
  click(`${row(id)} [data-comment-delete-confirm]`)
}

/** 맞는 요청을 붙들었다가 놓는다(응답은 원래대로, `refuse` 면 거절로). 붙든 요청도 보낸 때 `calls` 에 적는다. */
function holdWhere(r: Rig, match: (call: WorkCall) => boolean, { refuse = false }: { refuse?: boolean } = {}): { release: () => Promise<void> } {
  const original = window.corral.workRequest
  let release: (() => void) | undefined
  const pending = new Promise<void>((resolve) => { release = resolve })
  window.corral.workRequest = async (request: WorkRequest) => {
    if (!match(request.call)) return original(request)
    r.calls.push(request.call)
    await pending
    if (refuse) {
      const refused: WorkResponse = { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: 'fixture refused', status: 400 } }
      return refused
    }
    return r.service.request(request)
  }
  return { release: async () => { release?.(); await settle(20) } }
}
const holdPriority = (r: Rig, options?: { refuse?: boolean }) => holdWhere(r, (call) => call.op === 'updateItem' && call.fields.priority !== undefined, options)
const pickPriority = (value: string): void => { click('[data-field="priority"]'); click(`[data-priority-row="${value}"]`) }

describe('C7 화면 — 코멘트 수정', () => {
  it('「수정」 → 그 본문으로 편집기 → 바꾸고 ⌘↵ → updateComment 1건(그 일감·그 코멘트·새 본문) → 닫히고 행이 새 본문', async () => {
    const r = await rig(); await openCard('CORE-2')
    expect(shownIds()).toEqual(['c-c', 'c-b', 'c-a'])
    click(`${row('c-b')} [data-comment-edit]`)
    expect(editorOf('c-b').value).toBe('bravo')
    setValue(editorOf('c-b'), 'bravo — 고침'); save('c-b'); await settle(16)
    expect(writes(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-b', body: 'bravo — 고침' }])
    expect(q(`${row('c-b')} [data-md-editor]`)).toBeNull()
    expect(bodyOf('c-b')).toBe('bravo — 고침')
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo — 고침', 'c-c:charlie'])
    expect(shownIds()).toEqual(['c-c', 'c-b', 'c-a'])
  })

  it('저장 단추도 같다 · 연 값 그대로면 쓰기 0 으로 닫는다 · 공백뿐이면 쓰기 0 + 그 자리 문구', async () => {
    const r = await rig(); await openCard('CORE-2')
    click(`${row('c-a')} [data-comment-edit]`); save('c-a'); await settle()
    expect(q(`${row('c-a')} [data-md-editor]`)).toBeNull()
    startEdit('c-a', '  \n\t'); save('c-a'); await settle()
    expect(el(`${row('c-a')} [data-md-editor]`).textContent).toContain('코멘트 본문이 비었습니다 — 지우려면 「삭제」 를 쓰세요.')
    expect(editorOf('c-a').value).toBe('  \n\t')
    setValue(editorOf('c-a'), 'alpha 2'); click(`${row('c-a')} [data-md-save]`); await settle(16)
    expect(writes(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: 'alpha 2' }])
    expect(bodyOf('c-a')).toBe('alpha 2')
  })

  it('실패(failed) → 편집기·초안 유지 + 그 자리 문구', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateComment', { refuse: true })
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    await held.release()
    expect(editorOf('c-a').value).toBe('alpha 2')
    expect(el(`${row('c-a')} [data-md-editor]`).textContent).toContain('저장하지 못했습니다 — fixture refused')
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo', 'c-c:charlie'])
  })

  it('실패(busy — 연결 막힘) → 편집기·초안 유지 + 그 자리 문구, 쓰기 0', async () => {
    const r = await rig(); await openCard('CORE-2')
    startEdit('c-a', 'alpha 2')
    r.pushStatus('offline'); await settle()
    save('c-a'); await settle()
    expect(commentWrites(r.calls)).toEqual([])
    expect(editorOf('c-a').value).toBe('alpha 2')
    expect(el(`${row('c-a')} [data-md-editor]`).textContent).toContain('앞 변경을 출처가 확인하는 중입니다.')
  })

  it('Esc — 바뀐 게 없으면 닫음 · 바뀌었으면 첫 Esc 경고, 두 번째 Esc 에 버림(쓰기 0) · 경고 뒤 입력하면 다시 첫 Esc · IME 조합 중 Esc 는 세지 않음', async () => {
    const r = await rig(); await openCard('CORE-2')
    click(`${row('c-a')} [data-comment-edit]`); key(editorOf('c-a'), { key: 'Escape' })
    expect(q(`${row('c-a')} [data-md-editor]`)).toBeNull()
    startEdit('c-a', 'changed')
    key(editorOf('c-a'), { key: 'Escape', isComposing: true })
    expect(q(`${row('c-a')} [data-md-discard-warn]`)).toBeNull()
    key(editorOf('c-a'), { key: 'Escape' })
    expect(q(`${row('c-a')} [data-md-discard-warn]`)).not.toBeNull()
    setValue(editorOf('c-a'), 'changed more')
    expect(q(`${row('c-a')} [data-md-discard-warn]`)).toBeNull()
    key(editorOf('c-a'), { key: 'Escape' })
    expect(q(`${row('c-a')} [data-md-editor]`)).not.toBeNull()
    key(editorOf('c-a'), { key: 'Escape' })
    expect(q(`${row('c-a')} [data-md-editor]`)).toBeNull()
    expect(bodyOf('c-a')).toBe('alpha')
    expect(writes(r.calls)).toEqual([])
  })

  it('상세 단건 읽기를 붙든 동안 쓰기 0 — 첫 읽기(base 없음)엔 코멘트 행·단추가 없고, 다시 읽는 중엔 수정·삭제가 흐리고 사유를 단다', async () => {
    const r = await rig()
    // 첫 읽기: base 가 없는 동안(`stale` 이 나는 유일한 때) 코멘트 목록을 읽지 않아 수정·삭제 단추가 없다.
    const first = holdWhere(r, (call) => call.op === 'getItem')
    await openCard('CORE-2')
    expect(q('[data-comment-edit]')).toBeNull()
    expect(q('[data-comment-delete]')).toBeNull()
    await first.release()
    expect(el(`${row('c-b')} [data-comment-edit]`).hasAttribute('disabled')).toBe(false)
    // 다시 읽기: A 수정 뒤 단건 재조회를 붙든다 — 다른 코멘트의 단추가 흐리고 사유를 달며, 눌러도 쓰기 0.
    const again = holdWhere(r, (call) => call.op === 'getItem')
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    expect(bodyOf('c-a')).toBe('alpha 2')
    for (const selector of ['[data-comment-edit]', '[data-comment-delete]']) {
      const button = el(`${row('c-b')} ${selector}`)
      expect(button.hasAttribute('disabled'), selector).toBe(true)
      expect(button.getAttribute('title'), selector).toBe('상세를 다시 받는 중…')
    }
    click(`${row('c-b')} [data-comment-edit]`); click(`${row('c-b')} [data-comment-delete]`); await settle()
    expect(q(`${row('c-b')} [data-md-editor]`)).toBeNull()
    expect(q(`${row('c-b')} [data-comment-delete-confirm]`)).toBeNull()
    expect(commentWrites(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: 'alpha 2' }])
    await again.release()
    expect(el(`${row('c-b')} [data-comment-edit]`).hasAttribute('disabled')).toBe(false)
  })
})

describe('C8 화면 — 코멘트 삭제', () => {
  it('「삭제」 → 같은 행에 확인(쓰기 0) · 취소·Esc → 닫힘(쓰기 0) · 확인 → deleteComment 1건 → 행이 사라지고 코멘트 수 -1 · 네이티브 대화상자 0', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const alertSpy = vi.spyOn(window, 'alert')
    const r = await rig(); await openCard('CORE-2')
    expect(commentCount()).toBe('3')
    click(`${row('c-b')} [data-comment-delete]`)
    expect(q(`${row('c-b')} [data-comment-confirm]`)).not.toBeNull()
    expect(document.activeElement).toBe(el(`${row('c-b')} [data-comment-delete-confirm]`))
    expect(writes(r.calls)).toEqual([])
    click(`${row('c-b')} [data-comment-delete-cancel]`)
    expect(q(`${row('c-b')} [data-comment-confirm]`)).toBeNull()
    click(`${row('c-b')} [data-comment-delete]`)
    key(el(`${row('c-b')} [data-comment-delete-confirm]`), { key: 'Escape' })
    expect(q(`${row('c-b')} [data-comment-confirm]`)).toBeNull()
    expect(writes(r.calls)).toEqual([])
    confirmDelete('c-b'); await settle(16)
    expect(writes(r.calls)).toEqual([{ op: 'deleteComment', itemId: 'm-2', commentId: 'c-b' }])
    expect(shownIds()).toEqual(['c-c', 'c-a'])
    expect(commentCount()).toBe('2')
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-c:charlie'])
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('실패 → 행 유지 + 그 자리 문구', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'deleteComment', { refuse: true })
    confirmDelete('c-b'); await settle()
    await held.release()
    expect(shownIds()).toEqual(['c-c', 'c-b', 'c-a'])
    expect(el(`${row('c-b')} [data-comment-row-error]`).textContent).toBe('삭제하지 못했습니다 — fixture refused')
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo', 'c-c:charlie'])
  })
})

describe('C9 상태 표 — 코멘트 쓰기 줄 서기(코멘트마다 칸)', () => {
  it('Q1 다른 칸 저장 중 A 수정 → 줄 1건, 앞 ok 뒤 보냄(동시 두 요청 없음) · A 「대기」→ 새 본문', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r)
    pickPriority('high'); await settle()
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['updateItem'])
    expect(rowSlot('c-a')).toBe('waiting')
    await held.release()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['updateItem', 'updateComment'])
    expect(rowSlot('c-a')).toBeNull()
    expect(bodyOf('c-a')).toBe('alpha 2')
  })

  it('Q2 저장 중 A 수정, 이어 B 삭제 확인 → 둘 다 줄(대신하지 않음) → 들어온 순서로 각 1건', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r)
    pickPriority('high'); await settle()
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    confirmDelete('c-b'); await settle()
    expect(rowSlot('c-a')).toBe('waiting'); expect(rowSlot('c-b')).toBe('waiting')
    await held.release()
    expect(writes(r.calls)).toEqual([expect.objectContaining({ op: 'updateItem' }), { op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: 'alpha 2' }, { op: 'deleteComment', itemId: 'm-2', commentId: 'c-b' }])
    expect(serverBodies(r)).toEqual(['c-a:alpha 2', 'c-c:charlie'])
    expect(shownIds()).toEqual(['c-c', 'c-a'])
  })

  it('Q3 저장 중 새 코멘트 남기기, 이어 A 수정 → 둘 다 줄 → 순서대로 각 1건', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r)
    pickPriority('high'); await settle()
    const composer = area('[data-comment-composer] textarea'); setValue(composer, '새 코멘트'); key(composer, { key: 'Enter', metaKey: true }); await settle()
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    await held.release()
    expect(writes(r.calls).map((call) => call.op)).toEqual(['updateItem', 'addComment', 'updateComment'])
    expect(serverBodies(r).slice(0, 3)).toEqual(['c-a:alpha 2', 'c-b:bravo', 'c-c:charlie'])
    expect((r.state.comments['m-2'] ?? []).map((comment) => comment.body)).toContain('새 코멘트')
    expect(bodyOf('c-a')).toBe('alpha 2')
  })

  it('Q4 저장 중 A 수정(본문1), 다시 A 수정(본문2) → A 칸 1건 — 본문2 만 보냄, 편집기는 본문2 기준', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r)
    pickPriority('high'); await settle()
    startEdit('c-a', '본문1'); save('c-a'); await settle()
    expect(rowSlot('c-a')).toBe('waiting')
    setValue(editorOf('c-a'), '본문2'); save('c-a'); await settle()
    expect(editorOf('c-a').value).toBe('본문2')
    await held.release()
    expect(commentWrites(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: '본문2' }])
    expect(bodyOf('c-a')).toBe('본문2')
  })

  it('Q5 저장 중 A 수정, 이어 A 삭제 확인 → A 칸 1건 — 삭제만 보냄, 수정 요청 0', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r)
    pickPriority('high'); await settle()
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    confirmDelete('c-a'); await settle()
    await held.release()
    expect(commentWrites(r.calls)).toEqual([{ op: 'deleteComment', itemId: 'm-2', commentId: 'c-a' }])
    expect(shownIds()).toEqual(['c-c', 'c-b'])
  })

  it('Q6 Q2 에서 앞 쓰기 실패 → 줄 비움·보내지 않음 · A·B 행에 「보내지 않았습니다」, A 편집 초안 유지, B 행 유지', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r, { refuse: true })
    pickPriority('high'); await settle()
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    confirmDelete('c-b'); await settle()
    await held.release()
    expect(commentWrites(r.calls)).toEqual([])
    expect(rowSlot('c-a')).toBe('dropped'); expect(rowSlot('c-b')).toBe('dropped')
    expect(el(`${row('c-a')} [data-slot-state]`).textContent).toBe(QUEUE_DROPPED)
    expect(el(`${row('c-b')} [data-slot-state]`).textContent).toBe(QUEUE_DROPPED)
    expect(editorOf('c-a').value).toBe('alpha 2')
    expect(el(`${row('c-a')} [data-md-editor]`).textContent).toContain(`저장하지 않았습니다 — ${QUEUE_DROPPED}`)
    expect(el(`${row('c-b')} [data-comment-row-error]`).textContent).toBe(`삭제하지 않았습니다 — ${QUEUE_DROPPED}`)
    expect(shownIds()).toEqual(['c-c', 'c-b', 'c-a'])
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo', 'c-c:charlie'])
  })

  it('Q7 줄이 있는 채 대상 바뀜 → 조용히 버림(left), 새 대상 화면에 흔적 없음 · 닫힘 → 사유 있는 버림', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdPriority(r)
    pickPriority('high'); await settle()
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    await openCard('CORE-4')
    await held.release()
    expect(commentWrites(r.calls)).toEqual([])
    expect(q('[data-slot-state]')).toBeNull()
    expect(q('[data-comment-gone]')).toBeNull()
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo', 'c-c:charlie'])

    // 닫힘 — 줄에 선 삭제는 보내지 않는다(QUEUE_CLOSED 칸 사유).
    await openCard('CORE-2')
    const again = holdPriority(r)
    pickPriority('low'); await settle()
    confirmDelete('c-b'); await settle()
    click('[data-issue-close]'); await settle()
    await again.release()
    expect(commentWrites(r.calls)).toEqual([])
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo', 'c-c:charlie'])
    // 숨긴 상세의 그 행에 사유(QUEUE_CLOSED) — 삭제 확인 결과도 같은 사유.
    expect(q(`${row('c-b')} [data-slot-state="dropped"]`)?.textContent).toBe(QUEUE_CLOSED)
    expect(q(`${row('c-b')} [data-comment-row-error]`)?.textContent).toBe(`삭제하지 않았습니다 — ${QUEUE_CLOSED}`)
  })

  it('Q8 A 수정 「저장 중」 — A 의 수정·삭제는 다시 누를 수 없고(중복 0), 다른 코멘트 수정·삭제·새 코멘트 입력은 막히지 않는다', async () => {
    const r = await rig(); await openCard('CORE-2')
    const held = holdWhere(r, (call) => call.op === 'updateComment' && call.commentId === 'c-a')
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    expect(rowSlot('c-a')).toBe('saving')
    const deleteA = el(`${row('c-a')} [data-comment-delete]`)
    expect(deleteA.hasAttribute('disabled')).toBe(true)
    expect(el(`${row('c-a')} [data-md-save]`).hasAttribute('disabled')).toBe(true)
    click(`${row('c-a')} [data-comment-delete]`); save('c-a'); await settle()
    expect(commentWrites(r.calls)).toHaveLength(1)
    expect(el(`${row('c-b')} [data-comment-edit]`).hasAttribute('disabled')).toBe(false)
    expect(el(`${row('c-c')} [data-comment-delete]`).hasAttribute('disabled')).toBe(false)
    startEdit('c-b', 'bravo 2'); save('c-b'); await settle()
    expect(rowSlot('c-b')).toBe('waiting')
    const composer = area('[data-comment-composer] textarea'); setValue(composer, '입력 가능')
    expect(composer.value).toBe('입력 가능')
    await held.release()
    expect(commentWrites(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: 'alpha 2' }, { op: 'updateComment', itemId: 'm-2', commentId: 'c-b', body: 'bravo 2' }])
    expect(bodyOf('c-a')).toBe('alpha 2'); expect(bodyOf('c-b')).toBe('bravo 2')
  })

  it('늦게 온 옛 코멘트 목록은 새 목록을 덮지 않는다 — A 수정의 재조회 응답을 붙든 채 B 삭제 완료 → 붙든 응답 전달 → B 행이 되살아나지 않음', async () => {
    const r = await rig(); await openCard('CORE-2')
    const original = window.corral.workRequest
    let release: (() => void) | undefined
    const pending = new Promise<void>((resolve) => { release = resolve })
    let stolen: WorkResponse | null = null
    // A 수정 뒤 첫 코멘트 목록 읽기: 응답은 지금(B 가 있을 때) 계산하고 전달만 붙든다.
    window.corral.workRequest = async (request: WorkRequest) => {
      if (stolen !== null || request.call.op !== 'listComments' || !r.calls.some((call) => call.op === 'updateComment')) return original(request)
      r.calls.push(request.call)
      const answer = await r.service.request(request)
      stolen = answer
      await pending
      return answer
    }
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    expect(stolen).toMatchObject({ ok: true, result: { op: 'listComments', comments: expect.arrayContaining([expect.objectContaining({ id: 'c-b' })]) } })
    confirmDelete('c-b'); await settle()
    expect(shownIds()).toEqual(['c-c', 'c-a'])
    release?.(); await settle(20)
    expect(commentWrites(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: 'alpha 2' }, { op: 'deleteComment', itemId: 'm-2', commentId: 'c-b' }])
    expect(shownIds()).toEqual(['c-c', 'c-a'])
    expect(bodyOf('c-a')).toBe('alpha 2')
    expect(serverBodies(r)).toEqual(['c-a:alpha 2', 'c-c:charlie'])
  })
})

describe('C10 사라진 코멘트', () => {
  it('저장소에서 이미 지운 코멘트를 수정 → 출처 rejected → 사유가 남고 목록을 다시 읽어 그 행이 사라진다', async () => {
    const r = await rig(); await openCard('CORE-2')
    startEdit('c-b', 'bravo 2')
    r.state.comments['m-2'] = (r.state.comments['m-2'] ?? []).filter((comment) => comment.id !== 'c-b')
    save('c-b'); await settle(16)
    expect(commentWrites(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-b', body: 'bravo 2' }])
    expect(shownIds()).toEqual(['c-c', 'c-a'])
    expect(el('[data-comment-gone="c-b"]').textContent).toBe(`저장하지 못했습니다 — ${MISSING}`)
    expect(r.calls.filter((call) => call.op === 'listComments').length).toBeGreaterThanOrEqual(2)
  })

  it('목록 다시 읽기가 실패한 동안 남은 코멘트의 메모를 「사라진 코멘트」 로 띄우지 않는다 — 사라짐은 목록을 읽었을 때만 판정', async () => {
    const r = await rig(); await openCard('CORE-2')
    const original = window.corral.workRequest
    let listFailed = 0
    // 거절 뒤 코멘트 목록 다시 읽기를 실패로 돌려준다(목록 상태 error).
    window.corral.workRequest = async (request: WorkRequest) => {
      if (request.call.op !== 'listComments' || !r.calls.some((call) => call.op === 'updateComment')) return original(request)
      r.calls.push(request.call)
      listFailed += 1
      const failed: WorkResponse = { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'network', message: 'fixture list failed', status: null } }
      return failed
    }
    const held = holdWhere(r, (call) => call.op === 'updateComment', { refuse: true })
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle()
    await held.release()
    expect(commentWrites(r.calls)).toEqual([{ op: 'updateComment', itemId: 'm-2', commentId: 'c-a', body: 'alpha 2' }])
    expect(listFailed).toBe(1)
    expect(q('[data-comment-id]')).toBeNull()
    expect(q('[data-comment-gone]')).toBeNull()
    expect(serverBodies(r)).toEqual(['c-a:alpha', 'c-b:bravo', 'c-c:charlie'])
  })

  it('저장소에서 이미 지운 코멘트를 삭제 → 출처 rejected → 사유가 남고 그 행이 사라진다', async () => {
    const r = await rig(); await openCard('CORE-2')
    r.state.comments['m-2'] = (r.state.comments['m-2'] ?? []).filter((comment) => comment.id !== 'c-c')
    confirmDelete('c-c'); await settle(16)
    expect(commentWrites(r.calls)).toEqual([{ op: 'deleteComment', itemId: 'm-2', commentId: 'c-c' }])
    expect(shownIds()).toEqual(['c-b', 'c-a'])
    expect(el('[data-comment-gone="c-c"]').textContent).toBe(`삭제하지 못했습니다 — ${MISSING}`)
  })
})

describe('C11 새 코멘트 입력 회귀 없음', () => {
  it('수정·삭제 뒤 남기기 1회 — ⌘↵ → addComment 1건, 초안 비움, 새 행 · 코멘트 수 그대로 셈', async () => {
    const r = await rig(); await openCard('CORE-2')
    startEdit('c-a', 'alpha 2'); save('c-a'); await settle(16)
    confirmDelete('c-b'); await settle(16)
    expect(commentCount()).toBe('2')
    const composer = area('[data-comment-composer] textarea'); setValue(composer, '새 코멘트'); key(composer, { key: 'Enter', metaKey: true }); await settle(16)
    expect(writes(r.calls).map((call) => call.op)).toEqual(['updateComment', 'deleteComment', 'addComment'])
    expect(area('[data-comment-composer] textarea').value).toBe('')
    expect(commentCount()).toBe('3')
    expect(document.querySelectorAll('[data-comment-id]')).toHaveLength(3)
  })
})

describe('G5 다른 출처 — 능력 흐림·숨김', () => {
  it('흐림(모의 기본) — 수정·삭제가 흐리고 사유가 보이며, 눌러도 쓰기 0', async () => {
    const r = await rig({ token: 'mock_l602_fixture' }); await openCard('CORE-2')
    expect(el('[data-comment-edit-off]').textContent).toBe(COMMENT_EDIT_OFF)
    for (const id of ['c-a', 'c-b', 'c-c']) {
      for (const selector of ['[data-comment-edit]', '[data-comment-delete]']) {
        const button = el(`${row(id)} ${selector}`)
        expect(button.hasAttribute('disabled')).toBe(true)
        expect(button.getAttribute('title')).toBe(COMMENT_EDIT_OFF)
      }
    }
    click(`${row('c-a')} [data-comment-edit]`); click(`${row('c-a')} [data-comment-delete]`); await settle()
    expect(q('[data-comment-confirm]')).toBeNull()
    expect(q(`${row('c-a')} [data-md-editor]`)).toBeNull()
    expect(commentWrites(r.calls)).toEqual([])
    // 새 코멘트 입력은 그대로(능력 comments 는 켜짐).
    expect(q('[data-comment-composer]')).not.toBeNull()
  })

  it('숨김(cap-commentEdit-hide) — 수정·삭제 컨트롤 없음, 사유 줄 없음', async () => {
    await rig({ token: 'mock_l602_fixture_cap-commentEdit-hide' }); await openCard('CORE-2')
    expect(shownIds()).toEqual(['c-c', 'c-b', 'c-a'])
    expect(q('[data-comment-edit]')).toBeNull()
    expect(q('[data-comment-delete]')).toBeNull()
    expect(q('[data-comment-edit-off]')).toBeNull()
  })

  it('켜짐 — 사유 줄 없음, 단추 켜짐', async () => {
    await rig(); await openCard('CORE-2')
    expect(q('[data-comment-edit-off]')).toBeNull()
    expect(el(`${row('c-a')} [data-comment-edit]`).hasAttribute('disabled')).toBe(false)
  })
})
