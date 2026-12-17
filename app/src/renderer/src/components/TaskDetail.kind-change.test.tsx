// @vitest-environment happy-dom
// 상세 사이드바 「종류」 칸 — 바꾸기(기준 C10) · 막힌 출처(C11) · 목록·보드 전파(C12).
// 켜진 출처는 로컬(화면 → WorkService → 로컬 출처 → 런타임 → SQLite), 막힌 출처는 모의(`kindChange` 흐림·숨김).
// 렌더러와 main·런타임을 함께 import 하므로 web 타입 검사에서 빼고 mixed 검사(tsconfig.mixed.json)에 둔다 — 선례 TaskDetail.local-kinds.test.tsx.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkCall, WorkRequest, WorkResponse } from '../../../shared/work.js'
import { startRuntime } from '../../../runtime/server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../../runtime/local-work/store.js'
import { localSourceEntry } from '../../../main/work/local-source.js'
import { workHarness } from '../../../main/work/test-kit.js'
import { MemoryActivity } from '../../../main/work/activity-store.js'
import { mockSourceEntry, seedMockDemoState } from '../../../main/work/mock-source.js'
import { WorkService } from '../../../main/work/service.js'
import { WorkSourceRegistry } from '../../../main/work/source.js'
import { CredentialVault } from '../../../main/work/vault.js'
import { FakeCipher, MemoryStore } from '../../../main/work/test-kit.js'
import { TasksPageInPanel } from './TasksPage.harness.js'
import type { TasksFocus } from './TasksPage.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
const cleanups: (() => void | Promise<void>)[] = []

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  act(() => { toast.dismiss() })
  act(() => root.unmount())
  host.remove()
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

/**
 * DEMO-1 epic ─ DEMO-2 checkpoint ─ DEMO-3 task
 * DEMO-4 task(부모·자식 없음) · DEMO-5 checkpoint ─ DEMO-6 task(보관됨)
 */
function seed(file: string): { demo: string; alt: string } {
  const opened = openLocalDb({ file })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const inserted = store.insertSpace({ prefix: 'DEMO', name: 'Demo' })
    if (!inserted.ok) throw new Error(inserted.error.message)
    const create = (kindKey: string, parentId: string | null): string => {
      const outcome = store.answer({ call: { op: 'createItem', spaceKey: inserted.space.key, parentId, kindKey, title: `${kindKey} item` }, writeId: null })
      if (!outcome.ok || outcome.result.op !== 'createItem') throw new Error('seed')
      return outcome.result.item.id
    }
    const epic = create('epic', null)
    const checkpoint = create('checkpoint', epic)
    create('task', checkpoint)
    create('task', null)
    const lone = create('checkpoint', null)
    const archived = create('task', lone)
    if (!store.answer({ call: { op: 'archiveItem', itemId: archived }, writeId: null }).ok) throw new Error('archive')
    // 목록을 받지 않은 상세(리뷰 r1 D)용 — 화면은 ALT 스페이스를 열고 DEMO 작업을 사이드바 줄로 연다.
    const alt = store.insertSpace({ prefix: 'ALT', name: 'Alt' })
    if (!alt.ok) throw new Error(alt.error.message)
    if (!store.answer({ call: { op: 'createItem', spaceKey: alt.space.key, parentId: null, kindKey: 'task', title: 'alt item' }, writeId: null }).ok) throw new Error('seed alt')
    return { demo: inserted.space.key, alt: alt.space.key }
  } finally {
    opened.db.close()
  }
}

type LocalRig = { calls: WorkCall[]; connectionId: string; focus: (value: TasksFocus) => void; send: (call: WorkCall) => Promise<WorkResponse>; hold: (match: (call: WorkCall) => boolean) => { release: () => Promise<void> } }

async function localRig({ openSpace = 'demo' }: { openSpace?: 'demo' | 'alt' } = {}): Promise<LocalRig> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcd-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const seeded = seed(path.join(dir, LOCAL_DB_FILE))
  const spaceKey = seeded[openSpace]
  const env = { socket: process.env.CORRAL_RUNTIME_SOCKET, session: process.env.CORRAL_SESSION, backend: process.env.CORRAL_BACKEND_SOCKET, registry: process.env.CORRAL_REGISTRY }
  delete process.env.CORRAL_RUNTIME_SOCKET
  delete process.env.CORRAL_SESSION
  delete process.env.CORRAL_BACKEND_SOCKET
  process.env.CORRAL_REGISTRY = path.join(dir, 'repos.json')
  cleanups.push(() => {
    for (const [name, value] of [['CORRAL_RUNTIME_SOCKET', env.socket], ['CORRAL_SESSION', env.session], ['CORRAL_BACKEND_SOCKET', env.backend], ['CORRAL_REGISTRY', env.registry]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  const runtime = await startRuntime({ userData: dir })
  cleanups.push(() => runtime.close())
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke })] })
  const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
  if (connectionId === undefined) throw new Error('기본 로컬 연결이 없다')
  // 능력 표(판 검사 켜짐)는 출처 답이 한 번 온 뒤에 설정 상태에 실린다 — 화면이 설정을 받기 전에 데운다(계약 묶음 선례).
  const warmed = await harness.service.request({ requestId: 'warm', connectionId, call: { op: 'listSpaces' } })
  if (!warmed.ok) throw new Error(`데우기 실패: ${warmed.error.message}`)
  const calls: WorkCall[] = []
  let seq = 0
  let gate: { match: (call: WorkCall) => boolean; pending: Promise<void> } | null = null
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: { space: { kind: 'space', connectionId, spaceKey }, view: 'board' } }),
    setUiPrefs: () => {},
    getWorkSettings: async () => harness.service.settings(),
    onWorkSettings: () => () => {},
    workRequest: async (request: WorkRequest) => {
      calls.push(request.call)
      if (gate !== null && gate.match(request.call)) await gate.pending
      return harness.service.request(request)
    },
    workActivity: async (query: unknown) => harness.service.activity(query),
  })
  const page = (focus: TasksFocus | null): React.ReactElement => createElement('div', null, createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {}, focus }), createElement(Toaster))
  act(() => root.render(page(null)))
  await settle(24)
  return {
    calls,
    connectionId,
    focus: (value) => { act(() => root.render(page(value))) },
    send: (call) => harness.service.request({ requestId: `outside-${++seq}`, connectionId, call }),
    hold: (match) => {
      let release: () => void = () => {}
      const pending = new Promise<void>((resolve) => { release = resolve })
      gate = { match, pending }
      return { release: async () => { gate = null; release(); await settle(24) } }
    },
  }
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
async function openCard(itemKey: string): Promise<void> {
  click(`[data-tasks-board] [data-issue-card="${itemKey}"]`)
  await settle(16)
  expect(q(`[data-issue-detail="${itemKey}"]`)).not.toBeNull()
}
const kindWrites = (calls: WorkCall[]): WorkCall[] => calls.filter((call) => call.op === 'changeKind')
const sideKind = (): string | null => q('[data-side-row="kind"] [data-issue-kind]')?.getAttribute('data-issue-kind') ?? null
const headKind = (): string | null => q('.issue-detail-head .issue-detail-kind')?.textContent ?? null
const options = (): { key: string; blocked: string | null; current: boolean }[] => [...document.querySelectorAll('[data-kind-option]')].map((row) => ({
  key: row.getAttribute('data-kind-option') ?? '',
  blocked: row.querySelector('[data-kind-blocked]')?.textContent ?? null,
  current: row.querySelector('[data-kind-current]') !== null,
}))
const cardKind = (itemKey: string): string | null => q(`[data-tasks-board] [data-issue-card="${itemKey}"] svg.tasks-kind`)?.getAttribute('aria-label') ?? null
const undoToast = (label: string): Element | null => [...document.querySelectorAll('[data-toast="moved"]')].find((entry) => entry.closest('[data-sonner-toast]')?.getAttribute('data-removed') !== 'true' && entry.textContent?.includes(label))?.querySelector('[data-toast-undo]') ?? null

describe('종류 칸 — 바꾸기 (C10)', () => {
  it('바꾸기 → 스페이스 종류 목록(지금 종류 표시) · 고르면 changeKind 1건(판 포함) · 머리·칸·「+ 자식 추가」 가 새 종류로 · 되돌리기는 원래 종류로 1건', async () => {
    const r = await localRig()
    await openCard('DEMO-4')
    expect(sideKind()).toBe('task')
    expect(q('[data-child-add]')).toBeNull()
    click('[data-kind-change]')
    expect(options()).toEqual([
      { key: 'epic', blocked: null, current: false },
      { key: 'checkpoint', blocked: null, current: false },
      { key: 'task', blocked: null, current: true },
      { key: 'bug', blocked: null, current: false },
    ])
    // 지금 종류를 다시 고르면 쓰기 0.
    click('[data-kind-option="task"]')
    await settle()
    expect(kindWrites(r.calls)).toEqual([])
    click('[data-kind-change]')
    click('[data-kind-option="checkpoint"]')
    await settle(16)
    const [sent] = kindWrites(r.calls)
    expect(sent).toMatchObject({ op: 'changeKind', kindKey: 'checkpoint', ifVersion: expect.any(String) })
    expect(kindWrites(r.calls)).toHaveLength(1)
    expect(sideKind()).toBe('checkpoint')
    expect(headKind()).toBe('체크포인트')
    expect(q('[data-child-add]')).not.toBeNull()
    const undo = undoToast('종류')
    if (undo === null) throw new Error('되돌리기 토스트 없음')
    press(undo)
    await settle(16)
    expect(kindWrites(r.calls).map((call) => (call.op === 'changeKind' ? call.kindKey : null))).toEqual(['checkpoint', 'task'])
    expect(sideKind()).toBe('task')
    expect(q('[data-child-add]')).toBeNull()
  }, 60_000)

  it('규칙에 걸리는 후보는 흐리고 이유(부모가 받지 않음 / 받을 수 없는 자식 키) · 눌러도 쓰기 0', async () => {
    const r = await localRig()
    await openCard('DEMO-2')
    click('[data-kind-change]')
    expect(options()).toEqual([
      { key: 'epic', blocked: '부모 DEMO-1(에픽) 아래에 둘 수 없음', current: false },
      { key: 'checkpoint', blocked: null, current: true },
      { key: 'task', blocked: '받을 수 없는 자식: DEMO-3', current: false },
      { key: 'bug', blocked: null, current: false },
    ])
    expect(el('[data-kind-option="task"]').getAttribute('aria-disabled')).toBe('true')
    click('[data-kind-option="task"]')
    click('[data-kind-option="epic"]')
    await settle()
    expect(kindWrites(r.calls)).toEqual([])
    expect(sideKind()).toBe('checkpoint')
  }, 60_000)

  it('출처 거절(보관된 자식) → 그 칸에 사유 · 낙관 값 되돌림 · 충돌 배너 없음', async () => {
    const r = await localRig()
    await openCard('DEMO-5')
    click('[data-kind-change]')
    // 보관된 자식은 받아 두지 않아 화면이 미리 흐리지 못한다 — 출처가 권위.
    expect(options().find((option) => option.key === 'task')?.blocked).toBeNull()
    click('[data-kind-option="task"]')
    await settle(16)
    expect(kindWrites(r.calls)).toHaveLength(1)
    expect(el('[data-kind-error]').textContent).toContain('DEMO-6')
    expect(sideKind()).toBe('checkpoint')
    expect(q('[data-issue-conflict]')).toBeNull()
  }, 60_000)

  it('충돌 → 기존 충돌 배너(종류 칸)', async () => {
    const r = await localRig()
    await openCard('DEMO-4')
    const moved = await r.send({ op: 'updateItem', itemId: (await r.send({ op: 'findByKey', key: 'DEMO-4' }).then((answer) => (answer.ok && answer.result.op === 'findByKey' ? answer.result.item?.id : undefined))) ?? '', fields: { title: '다른 곳에서 바꿈' }, ifVersion: null })
    expect(moved.ok).toBe(true)
    click('[data-kind-change]')
    click('[data-kind-option="bug"]')
    await settle(16)
    expect(kindWrites(r.calls)).toHaveLength(1)
    expect(q('[data-issue-conflict]')).not.toBeNull()
    expect(q('[data-kind-error]')).toBeNull()
  }, 60_000)

  it('앞 쓰기 확인 중이면 종류 칸은 대기로 줄에 서고, 앞 쓰기가 끝나면 새 판으로 보낸다', async () => {
    const r = await localRig()
    await openCard('DEMO-4')
    const held = r.hold((call) => call.op === 'updateItem')
    click('[data-field="priority"]')
    click('[data-priority-row="high"]')
    await settle()
    click('[data-kind-change]')
    click('[data-kind-option="bug"]')
    await settle()
    expect(q('[data-side-row="kind"] [data-slot-state]')?.getAttribute('data-slot-state')).toBe('waiting')
    expect(kindWrites(r.calls)).toEqual([])
    await held.release()
    expect(kindWrites(r.calls)).toHaveLength(1)
    expect(sideKind()).toBe('bug')
    expect(q('[data-issue-conflict]')).toBeNull()
  }, 60_000)
})

describe('목록을 받지 않은 상세 — 부모 종류는 부모 경로에서 (리뷰 r1 D)', () => {
  it('다른 스페이스를 연 채 사이드바 줄로 DEMO-2 를 열어도 부모(에픽)가 받지 않는 후보를 흐린다 · 부모 칸은 그대로', async () => {
    const r = await localRig({ openSpace: 'alt' })
    const found = await r.send({ op: 'findByKey', key: 'DEMO-2' })
    const itemId = found.ok && found.result.op === 'findByKey' ? found.result.item?.id ?? null : null
    if (itemId === null) throw new Error('DEMO-2')
    expect(q('[data-tasks-board] [data-issue-card="DEMO-2"]')).toBeNull()
    r.focus({ seq: 1, connectionId: r.connectionId, itemId, key: 'DEMO-2' })
    await settle(24)
    expect(q('[data-issue-detail="DEMO-2"]')).not.toBeNull()
    expect(el('[data-side-row="parent"] [data-parent-value]').getAttribute('data-parent-value')).toBe('DEMO-1')
    click('[data-kind-change]')
    expect(options()).toEqual([
      { key: 'epic', blocked: '부모 DEMO-1(에픽) 아래에 둘 수 없음', current: false },
      { key: 'checkpoint', blocked: null, current: true },
      { key: 'task', blocked: '받을 수 없는 자식: DEMO-3', current: false },
      { key: 'bug', blocked: null, current: false },
    ])
    click('[data-kind-option="epic"]')
    await settle()
    expect(kindWrites(r.calls)).toEqual([])
  }, 60_000)
})

describe('목록·보드 전파 (C12)', () => {
  it('상세에서 바꾸면 보드 카드 종류 아이콘이 새 종류 · 종류 필터가 걸려 있으면 새 종류로 걸러진다', async () => {
    await localRig()
    click('[data-filter="kind"]')
    const taskFilter = [...document.querySelectorAll('[data-tasks-menu="kind"] [role="menuitemcheckbox"]')].find((row) => row.textContent?.includes('작업'))
    if (taskFilter === undefined) throw new Error('종류 필터 「작업」 없음')
    press(taskFilter)
    click('[data-filter="kind"]')
    await settle()
    expect(cardKind('DEMO-4')).toBe('작업')
    await openCard('DEMO-4')
    click('[data-kind-change]')
    click('[data-kind-option="bug"]')
    await settle(16)
    expect(sideKind()).toBe('bug')
    expect(q('[data-tasks-board] [data-issue-card="DEMO-4"]')).toBeNull()
    // 필터를 풀면 카드는 새 종류 아이콘으로 보인다.
    click('[data-filter="kind"]')
    const again = [...document.querySelectorAll('[data-tasks-menu="kind"] [role="menuitemcheckbox"]')].find((row) => row.textContent?.includes('작업'))
    if (again === undefined) throw new Error('종류 필터 「작업」 없음')
    press(again)
    await settle()
    expect(cardKind('DEMO-4')).toBe('버그')
  }, 60_000)
})

describe('종류 칸 — 막힌 출처 (C11)', () => {
  async function mockRig(token: string): Promise<{ calls: WorkCall[] }> {
    const state = seedMockDemoState()
    let seq = 0
    const service = new WorkService({
      store: new MemoryStore(), vault: new CredentialVault(new FakeCipher()), sources: new WorkSourceRegistry([mockSourceEntry({ state })]), activity: new MemoryActivity(),
      repos: () => [], onChange: () => {}, now: () => Date.now(), newId: () => `id-${(seq += 1)}`,
    })
    const added = await service.addConnection({ sourceId: 'mock-jira', token, replaceId: null })
    if (!added.ok) throw new Error('연결 실패')
    const calls: WorkCall[] = []
    Reflect.set(window, 'corral', {
      getUiPrefs: async () => ({ tasksPage: undefined }),
      setUiPrefs: () => {},
      getWorkSettings: async () => service.settings(),
      onWorkSettings: () => () => {},
      workRequest: (request: WorkRequest) => { calls.push(request.call); return service.request(request) },
      workActivity: async (query: unknown) => service.activity(query),
    })
    act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} }), createElement(Toaster))))
    await settle()
    return { calls }
  }

  it('흐림 — 「바꾸기」 가 흐리고 이유를 보이며 눌러도 메뉴·쓰기 0', async () => {
    const r = await mockRig('mock_l602_fixture')
    await openCard('CORE-2')
    expect(sideKind()).not.toBeNull()
    expect(el('[data-kind-change]').getAttribute('aria-disabled')).toBe('true')
    expect(el('[data-kind-reason]').textContent).toBe('모의 출처에서는 종류를 바꾸지 않습니다.')
    click('[data-kind-change]')
    await settle()
    expect(q('[data-kind-menu]')).toBeNull()
    expect(kindWrites(r.calls)).toEqual([])
  })

  it('숨김 — 값만(단추·이유 없음) · 판 없는 출처 회귀 0(부모 칸은 그대로)', async () => {
    await mockRig('mock_l602_cap-kindChange-hide')
    await openCard('CORE-2')
    expect(sideKind()).not.toBeNull()
    expect(q('[data-kind-change]')).toBeNull()
    expect(q('[data-kind-reason]')).toBeNull()
    expect(q('[data-parent-change]')).not.toBeNull()
  })
})
