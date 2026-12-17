// @vitest-environment happy-dom
// CORR-33 C7 — LA 모양 연결의 화면 본문 검색: 화면 → `WorkService` → `LaSource`(능력 bodySearch on) → `LaMcpFixture`(가짜 fetch · 가짜 토큰).
// 쪽 크기 2 로 corral 스페이스의 첫 쪽에 LIFE-600 이 없게 하고, 그 본문에만 있는 낱말로 찾는다. 배선은 `TasksPage.la-bug.test.tsx` 의 laRig 와 같다.
// 렌더러와 main 을 함께 import 하므로 mixed 검사(tsconfig.mixed.json)에 둔다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { WorkRequest } from '../../../shared/work.js'
import { FIXTURE_IDS, LaMcpFixture } from '../../../main/work/la-mcp-fixture.js'
import { laSourceEntry } from '../../../main/work/la-source.js'
import { FAKE_LA_TOKEN, workHarness } from '../../../main/work/test-kit.js'
import { SEARCH_DEBOUNCE_MS } from '../hooks/useTasksPage.js'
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
})

const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const searched = async (): Promise<void> => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, SEARCH_DEBOUNCE_MS + 30)) })
  await settle(30)
}

async function laRig({ pageSize = 2, all = false }: { pageSize?: number; all?: boolean } = {}) {
  const fixture = new LaMcpFixture()
  const task600 = fixture.issues.find((issue) => issue.id === FIXTURE_IDS.task600)
  if (task600 === undefined) throw new Error('LIFE-600 없음')
  task600.description = '본문에만 zebrala 낱말'
  /** LA 가 받은 `issue_list` 인자. */
  const lists: Record<string, unknown>[] = []
  const fetchImpl = async (_url: unknown, options?: RequestInit): Promise<Response> => {
    const body: { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } } = JSON.parse(String(options?.body))
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (body.params?.name === 'issue_list') lists.push(body.params.arguments ?? {})
    const reply: { isError: boolean; text: string } | null = body.method === 'initialize' ? null : Reflect.get(fixture, 'tool').call(fixture, { tool: body.params?.name, args: body.params?.arguments ?? {} })
    const result = reply === null ? { protocolVersion: '2025-06-18' } : { content: [{ type: 'text', text: reply.text }], ...(reply.isError ? { isError: true } : {}) }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { headers: { 'content-type': 'application/json' } })
  }
  const harness = workHarness({ entries: [laSourceEntry({ url: 'http://127.0.0.1:9/not-networked', clientVersion: 'test', fetchImpl, pageSize })] })
  const added = await harness.service.addConnection({ sourceId: 'la', token: FAKE_LA_TOKEN, replaceId: null })
  if (!added.ok) throw new Error('LA 모의 연결 실패')
  const connectionId = added.connection.id
  const requests: WorkRequest[] = []
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: { space: all ? { kind: 'all' } : { kind: 'space', connectionId, spaceKey: FIXTURE_IDS.corral }, view: 'board' } }),
    setUiPrefs: () => {}, getWorkSettings: async () => harness.service.settings(),
    onWorkSettings: () => () => {},
    workRequest: (request: WorkRequest) => { requests.push(request); return harness.service.request(request) },
    workActivity: async (query: unknown) => harness.service.activity(query),
  })
  act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} }), createElement(Toaster))))
  await settle(30)
  return { fixture, lists, requests, connectionId }
}

const cards = (): string[] => [...document.querySelectorAll('[data-tasks-board] [data-issue-card]')].map((entry) => entry.getAttribute('data-issue-card') ?? '').sort()
function search(value: string): void {
  const input = document.querySelector('[data-tasks-search]')
  if (!(input instanceof HTMLInputElement)) throw new Error('검색 칸')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('LA — 받아 둔 쪽 밖의 본문 일치(LIFE-600)가 검색 뒤 나온다 · issue_list 에 q + 스페이스 rootId · 지우면 요청 없이 받아 둔 목록', async () => {
  const { lists, requests } = await laRig()
  const received = cards()
  expect(received.length).toBeGreaterThan(0)
  expect(received).not.toContain('LIFE-600')
  expect(document.querySelector('[data-tasks-more]')).not.toBeNull()
  search('zebrala')
  await searched()
  expect(lists.filter((args) => args.q === 'zebrala')).toEqual([expect.objectContaining({ q: 'zebrala', rootId: FIXTURE_IDS.corral })])
  expect(cards()).toEqual(['LIFE-600'])
  expect(document.querySelector('[data-server-searching]')).toBeNull()
  const sent = requests.length
  search('')
  await searched()
  expect(requests.length).toBe(sent)
  expect(cards()).toEqual(received)
  expect(document.querySelector('[data-tasks-more]')).not.toBeNull()
})

it('리뷰 r1 SC1 — 「전체」 보기 + LA 스페이스 둘 + 「LIFE-372 아래 전체」 → 각 작업 한 번 · 제 스페이스 소속 · 다른 스페이스로는 쪽 요청 0', async () => {
  const { lists } = await laRig({ pageSize: 200, all: true })
  const parentButton = document.querySelector('[data-filter="parent"]')
  if (!(parentButton instanceof HTMLElement)) throw new Error('부모 필터')
  act(() => { parentButton.click() })
  const row = [...document.querySelectorAll('[data-tasks-menu="parent"] [role="menuitemcheckbox"]')].find((entry) => entry.textContent?.includes('LIFE-372') === true)
  if (!(row instanceof HTMLElement)) throw new Error('LIFE-372 선택지')
  act(() => { row.click() })
  await settle()
  const subtree = document.querySelector('[data-scope="subtree"]')
  if (!(subtree instanceof HTMLElement)) throw new Error('갈래 칩')
  act(() => { subtree.click() })
  await searched()
  const shown = [...document.querySelectorAll('[data-tasks-board] [data-issue-card]')].map((entry) => entry.getAttribute('data-issue-card') ?? '')
  expect(shown.length).toBeGreaterThan(0)
  // 같은 작업이 두 스페이스 결과에 겹쳐 나오지 않는다.
  expect(new Set(shown).size).toBe(shown.length)
  // LIFE-372 의 미보관 자손만(보드에 오르는 것) — 다른 스페이스(life-assistant) 소속으로 붙은 것 없음.
  for (const key of shown) expect(['LIFE-600', 'LIFE-601', 'LIFE-387', 'LIFE-603']).toContain(key)
  expect(shown).toContain('LIFE-600')
  // 루트가 corral 소속 — 그 스페이스만 쪽을 묻는다(life-assistant 는 구조만 보고 빈 결과).
  const rooted = lists.filter((args) => args.rootId === FIXTURE_IDS.checkpoint)
  expect(rooted).toHaveLength(1)
})
