// @vitest-environment happy-dom
// CORR-74 K8 — 폰에서 열기를 실제 홈·고르기·대화 화면 코드로 그린다(agents-screens 방식, RN·expo-router 를 DOM 가짜로). 네이티브 실행이 아니다.
//   열기 저장소는 실제 `OpenStore`, 연결만 가짜(보낸 메시지 기록·결과를 시험이 낸다). 화면 포커스(「머묾」)는 시험이 화면을 그리고 지우는 것으로 낸다.
//   ① S1 버튼 없음 ② 새 대화·닫기(에이전트 대화만)·새 세션 고르기(셸 없음) ③ 닫기 확인 창 ④ 신뢰 카드 — 수락 1건·결과 대기 잠김
//   ⑤ S9 다섯 경우 이동/머묾 ⑥ 결과 전 두 번째 누름 → 송신 1건(H8) ⑦ 빈 화면 문구
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Channel from '../app/channel/[id]'
import Home from '../app/home'
import OpenSession from '../app/open'
import type { ConnState, SessionEvent } from '../src/core/connection'
import type { Agent, Channel as ChannelValue, ChannelList, Repo } from '../src/core/list'
import type { ListSnapshot } from '../src/core/list-store'
import type { Openable } from '../src/core/open'
import type { ProfileMemory } from '../src/core/profiles'
import { parseServerMessage } from '../src/core/protocol'

const ctx = vi.hoisted(() => {
  const state: { conn: ConnState; list: ListSnapshot | null; memory: ProfileMemory | null; id: string } = { conn: { kind: 'loading' }, list: null, memory: null, id: '' }
  return state
})
const spies = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
/** 가짜 연결 — 보낸 메시지·세션 사건. */
const wire = vi.hoisted(() => {
  const listeners = new Set<(event: SessionEvent) => void>()
  const sent: Record<string, unknown>[] = []
  return {
    sent,
    supports: true,
    attempt: 1,
    listeners,
    emit(event: SessionEvent) {
      for (const listener of [...listeners]) listener(event)
    },
  }
})

vi.mock('expo-router', () => ({ useRouter: () => ({ push: spies.push, back: spies.back, replace: spies.replace }), useLocalSearchParams: () => ({ id: ctx.id }) }))
vi.mock('../src/runtime/open', async () => {
  const { useEffect, useSyncExternalStore } = await import('react')
  const { OpenStore } = await import('../src/core/open')
  const { FakeClock } = await import('./fakes')
  const clock = new FakeClock()
  const openStore = new OpenStore({
    connection: {
      onSession: (listener) => {
        wire.listeners.add(listener)
        return () => wire.listeners.delete(listener)
      },
      send: (message) => {
        wire.sent.push(message)
        return true
      },
      serverSupports: (feature) => wire.supports && feature === 'open',
      liveAttempt: () => wire.attempt,
    },
    now: () => clock.now(),
    timer: clock,
  })
  return {
    openStore,
    clock,
    useOpen: () => useSyncExternalStore(openStore.subscribe, openStore.getSnapshot),
    // 화면이 그려져 있는 동안 = 포커스(머묾). 지우면 떠남.
    useOpenScreen: (origin: string) =>
      useEffect(() => {
        openStore.enter(origin)
        return () => openStore.leave(origin)
      }, [origin]),
  }
})
vi.mock('../src/runtime/connection', () => ({
  useConnection: () => ({ conn: ctx.conn, info: { macName: '맥', serverVersion: '9.9.9' }, appVersion: '0.2.0' }),
  connection: { reconnectNow: vi.fn() },
}))
vi.mock('../src/runtime/list', () => ({
  useList: () => ctx.list,
  useCollapseVersion: () => 0,
  listStore: { isUnread: () => false, markRead: vi.fn(), refresh: vi.fn() },
  collapse: { isCollapsed: () => false, toggle: vi.fn() },
}))
vi.mock('../src/runtime/profiles', async () => {
  const { useSyncExternalStore } = await import('react')
  const memory = (): ProfileMemory => {
    if (ctx.memory === null) throw new Error('memory')
    return ctx.memory
  }
  return {
    profileMemory: {
      chosen: () => memory().chosen(),
      choose: (id: string) => memory().choose(id),
      isGroupCollapsed: (id: string) => memory().isGroupCollapsed(id),
      toggleGroup: (id: string) => memory().toggleGroup(id),
    },
    useProfileVersion: () => useSyncExternalStore(memory().subscribe, memory().getVersion),
  }
})
vi.mock('../src/runtime/chat', () => ({
  useChat: () => ({ channel: null, phase: { kind: 'ready' }, gen: 'g1', cursor: 1, items: [], hasOlder: false, loadingOlder: false, receivedAt: null, stale: null, dropped: 0, tailRev: 1 }),
  chatStore: { open: vi.fn(), close: vi.fn(), loadOlder: vi.fn(), retry: vi.fn() },
}))
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }))
vi.mock('../src/runtime/input', () => ({ useInput: () => ({ entries: [] }), inputStore: { send: vi.fn(), stop: vi.fn(), answer: vi.fn(), cancel: vi.fn(), retry: vi.fn(), dismiss: vi.fn() } }))
vi.mock('react-native', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children, accessibilityLabel }: { children: ReactNode; accessibilityLabel?: string }) => <div aria-label={accessibilityLabel}>{children}</div>,
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress, accessibilityLabel, disabled }: { children: ReactNode; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  TextInput: () => <textarea />,
  RefreshControl: () => null,
  ActivityIndicator: () => null,
  FlatList: (p: { data: { id: number }[]; renderItem: (input: { item: { id: number }; index: number }) => ReactNode; ListHeaderComponent: ReactNode; ListFooterComponent: ReactNode }) => (
    <div>
      {p.ListHeaderComponent}
      {p.data.map((item, index) => (
        <div key={item.id}>{p.renderItem({ item, index })}</div>
      ))}
      {p.ListFooterComponent}
    </div>
  ),
  Platform: { select: (value: { android: string }) => value.android },
}))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('../src/ui/StatusGlyph', () => ({ Avatar: () => <i />, StatusGlyph: ({ dot }: { dot: string }) => <i data-status-dot={dot} /> }))

const runtime = await import('../src/runtime/open')

const base: ChannelValue = {
  id: 'x',
  key: 's:x',
  status: 'live',
  kind: 'claude',
  title: 'x',
  dot: 'idle',
  dotUnseen: 'idle',
  depth: 0,
  origin: null,
  group: null,
  spawnedBy: null,
  parent: null,
  preview: { kind: 'none' },
  waiting: null,
  model: null,
  timeAt: null,
  activityAt: 1,
  outcome: null,
}
const chat = (id: string, title: string, over: Partial<ChannelValue> = {}): ChannelValue => ({ ...base, id, key: `s:${id}`, title, ...over })
const agents: Agent[] = [
  { id: 'A-def', name: '비서', chats: [chat('ag-i', '오늘 할 일'), chat('ag-t', '신뢰 대기 대화', { dot: 'waiting', dotUnseen: 'waiting', waiting: 'other' })] },
  { id: 'A-memo', name: '메모', chats: [] },
]
const repo: Repo = { id: 'b1', name: 'repo-b1', tasks: [{ id: 't-b1', name: 'main', isDefault: true, channels: [chat('c-b1', 'CH-b1')] }] }
const openable: Openable = {
  repos: [
    { id: 'r1', name: 'repo-one', worktrees: [{ id: 'w1', name: 'main' }, { id: 'w1f', name: 'feat' }] },
    { id: 'r2', name: 'repo-two', worktrees: [{ id: 'w2', name: 'main' }] },
  ],
}

function ready(input: { list: ChannelList; agents?: Agent[]; openable?: Openable; trust?: string[] }): ListSnapshot {
  const message = {
    seq: 1,
    epoch: 'e',
    at: 1,
    changedAt: 1,
    list: input.list,
    ...(input.agents === undefined ? {} : { agents: input.agents }),
    ...(input.openable === undefined ? {} : { openable: input.openable }),
    ...(input.trust === undefined ? {} : { trust: input.trust }),
  }
  return { phase: { kind: 'ready', receivedAt: 1, message }, flashUntil: {}, ledgerVersion: 0, failure: null }
}
const empty: ChannelList = { available: true, repos: [], waiting: [] }
const withRepo: ChannelList = { available: true, repos: [repo], waiting: [] }

let host: HTMLDivElement
let root: Root
beforeEach(async () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  const { ProfileMemory } = await import('../src/core/profiles')
  ctx.memory = new ProfileMemory({ store: { load: () => null, save: () => {} }, now: () => 1 })
  ctx.conn = { kind: 'connected', since: 1, lastAliveAt: 1 }
  spies.push.mockClear()
  spies.back.mockClear()
  spies.replace.mockClear()
  wire.sent.length = 0
  wire.supports = true
  wire.attempt = 1
  // 앞 시험의 대기·결과를 닫는다(같은 저장소를 쓴다).
  await act(async () => wire.emit({ kind: 'live', attempt: 1000 + Math.random(), reason: 'connect' }))
  await act(async () => wire.emit({ kind: 'live', attempt: 1, reason: 'connect' }))
  const last = runtime.openStore.getSnapshot().last
  if (last !== null) runtime.openStore.dismiss(last.id)
  runtime.openStore.setActive(true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const text = (): string => host.textContent ?? ''
const buttons = (): HTMLButtonElement[] => Array.from(host.querySelectorAll('button'))
const label = (each: HTMLButtonElement): string => each.getAttribute('aria-label') ?? each.textContent ?? ''
function button(name: string): HTMLButtonElement {
  const found = buttons().find((each) => label(each) === name || each.textContent === name)
  if (found === undefined) throw new Error(`button ${name}: ${buttons().map(label).join(' | ')}`)
  return found
}
const has = (name: string): boolean => buttons().some((each) => label(each) === name || each.textContent === name)
async function press(name: string): Promise<void> {
  await act(async () => button(name).click())
}
async function render(node: ReactNode, snapshot: ListSnapshot, id = ''): Promise<void> {
  ctx.list = snapshot
  ctx.id = id
  await act(async () => root.render(node))
}
const sentTypes = (): unknown[] => wire.sent.map((message) => message.type)
/** 맥 결과 — 마지막으로 보낸 요청에. */
async function result(input: { channel?: string; reason?: string }): Promise<void> {
  const id = wire.sent.at(-1)?.id
  const value = input.channel === undefined ? { type: 'open.result', id, ok: false, reason: input.reason ?? 'failed' } : { type: 'open.result', id, ok: true, channel: input.channel }
  const parsed = parseServerMessage(JSON.stringify(value))
  if (parsed.type !== 'open') throw new Error('parse')
  await act(async () => wire.emit({ kind: 'open', attempt: wire.attempt, message: parsed.message }))
}

describe('① S1 — 열기를 받지 않는 맥이면 버튼이 없다', () => {
  it('홈: 새 대화·새 세션 없음 / 대화 화면: 닫기·신뢰 카드 없음', async () => {
    wire.supports = false
    await act(async () => wire.emit({ kind: 'live', attempt: 1, reason: 'connect' }))
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    expect(has('비서 새 대화')).toBe(false)
    expect(has('＋ 새 세션')).toBe(false)
    await act(async () => root.render(<></>))
    await render(<Channel />, ready({ list: withRepo, agents, trust: ['ag-t'] }), 'ag-t')
    expect(has('대화 닫기')).toBe(false)
    expect(text()).not.toContain('이 폴더를 신뢰할까요?')
    expect(has('신뢰하고 시작')).toBe(false)
    expect(wire.sent).toEqual([])
  })
})

describe('② 버튼 자리', () => {
  it('홈 — 에이전트 머리마다 「새 대화」(대화 0 인 에이전트도) · 앱 바 「새 세션」', async () => {
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    expect(has('비서 새 대화')).toBe(true)
    expect(has('메모 새 대화')).toBe(true)
    expect(has('＋ 새 세션')).toBe(true)
    await press('비서 새 대화')
    expect(wire.sent).toEqual([{ type: 'agentchat.new', id: expect.any(String), agent: 'A-def' }])
    await press('＋ 새 세션')
    expect(spies.push).toHaveBeenCalledWith('/open')
  })
  it('홈 — 열 수 있는 워크트리 칸이 없으면 「새 세션」 없음', async () => {
    await render(<Home />, ready({ list: withRepo, agents }))
    expect(has('＋ 새 세션')).toBe(false)
    expect(has('비서 새 대화')).toBe(true)
  })
  it('대화 화면 「닫기」 — 에이전트 대화만(레포 채널에는 없다)', async () => {
    await render(<Channel />, ready({ list: withRepo, agents }), 'ag-i')
    expect(has('대화 닫기')).toBe(true)
    await act(async () => root.render(<></>))
    await render(<Channel />, ready({ list: withRepo, agents }), 'c-b1')
    expect(has('대화 닫기')).toBe(false)
  })
  it('새 세션 고르기 — 레포·워크트리 → 도구 셋(셸 없음) → session.new 1건', async () => {
    await render(<OpenSession />, ready({ list: withRepo, agents, openable }))
    expect(text()).toContain('repo-one')
    expect(text()).toContain('repo-two')
    await press('repo-one › feat')
    for (const tool of ['Claude Code', 'Codex', 'Grok']) expect(has(tool)).toBe(true)
    expect(text().toLowerCase()).not.toMatch(/shell|셸|터미널/)
    // 도구 버튼은 정확히 셋 — 이름표 없는 버튼(도구 목록에 shell 만 더함)도 잡는다(K15-06b). 버튼 = 「뒤로」 + 도구 셋 + 「다른 워크트리」.
    expect(buttons().map(label)).toEqual(['뒤로', 'Claude Code', 'Codex', 'Grok', '다른 워크트리'])
    await press('Codex')
    expect(wire.sent).toEqual([{ type: 'session.new', id: expect.any(String), worktree: 'w1f', tool: 'codex' }])
  })
})

describe('③ 닫기 확인 창', () => {
  it('「닫기」 → 확인 창(문구) → 취소면 0건 · 확인이면 agentchat.close 1건', async () => {
    await render(<Channel />, ready({ list: withRepo, agents }), 'ag-i')
    await press('대화 닫기')
    expect(text()).toContain('대화를 닫을까요?')
    expect(text()).toContain('진행 중인 작업이 멈춥니다')
    expect(wire.sent).toEqual([])
    await press('취소')
    expect(text()).not.toContain('대화를 닫을까요?')
    expect(wire.sent).toEqual([])
    await press('대화 닫기')
    await press('닫기 확인')
    expect(wire.sent).toEqual([{ type: 'agentchat.close', id: expect.any(String), channel: 'ag-i' }])
  })
  it('닫힘 결과가 왔을 때 그 화면에 있으면 목록으로 돌아간다 · 실패면 머물고 한 줄', async () => {
    await render(<Channel />, ready({ list: withRepo, agents }), 'ag-i')
    await press('대화 닫기')
    await press('닫기 확인')
    await result({ channel: 'ag-i' })
    expect(spies.back).toHaveBeenCalledTimes(1)
    await press('대화 닫기')
    await press('닫기 확인')
    await result({ reason: 'busy' })
    expect(spies.back).toHaveBeenCalledTimes(1)
    expect(text()).toContain('대화를 닫지 못했습니다')
  })
})

describe('④ 신뢰 카드', () => {
  it('맥이 신뢰 대기로 알린 대화에만 카드 · 누르면 trust.accept 1건 · 결과 전 잠김', async () => {
    await render(<Channel />, ready({ list: withRepo, agents, trust: ['ag-t'] }), 'ag-t')
    expect(text()).toContain('이 폴더를 신뢰할까요?')
    // 거절 버튼은 없다(맥 터미널 몫).
    expect(buttons().some((each) => /거절|No, exit|신뢰하지 않/.test(label(each)))).toBe(false)
    await press('신뢰하고 시작')
    expect(wire.sent).toEqual([{ type: 'trust.accept', id: expect.any(String), channel: 'ag-t' }])
    expect(button('신뢰하고 시작').disabled).toBe(true)
    expect(button('대화 닫기').disabled).toBe(true)
    await press('신뢰하고 시작')
    expect(wire.sent).toHaveLength(1)
    await result({ channel: 'ag-t' })
    expect(button('신뢰하고 시작').disabled).toBe(false)
  })
  it('신뢰 대기가 아닌 대화엔 카드 없음 · 목록에 아직 없는 대화라도 신뢰 대기면 카드', async () => {
    await render(<Channel />, ready({ list: withRepo, agents, trust: ['ag-t'] }), 'ag-i')
    expect(text()).not.toContain('이 폴더를 신뢰할까요?')
    await act(async () => root.render(<></>))
    await render(<Channel />, ready({ list: withRepo, agents, trust: ['p-unlisted'] }), 'p-unlisted')
    expect(text()).toContain('이 폴더를 신뢰할까요?')
    expect(text()).not.toContain('이 세션은 지금 목록에 없습니다')
  })
})

describe('⑤ S9 결과 뒤 이동', () => {
  it('① 홈에 머묾 → 새 대화로 이동(한 번)', async () => {
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    await press('비서 새 대화')
    await result({ channel: 'p-new' })
    expect(spies.push).toHaveBeenCalledWith({ pathname: '/channel/[id]', params: { id: 'p-new' } })
    expect(spies.push).toHaveBeenCalledTimes(1)
  })
  it('② 결과 전에 홈을 떠남(다른 대화 화면) → 이동 없음', async () => {
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    await press('비서 새 대화')
    await act(async () => root.render(<></>))
    await render(<Channel />, ready({ list: withRepo, agents }), 'c-b1')
    await result({ channel: 'p-new' })
    expect(spies.push).not.toHaveBeenCalled()
    expect(spies.replace).not.toHaveBeenCalled()
  })
  it('③ 고르기 화면에 머묾 → 그 대화로 바꿔 간다 · 새로 연 대화가 목록에 없으면 「준비 중」', async () => {
    await render(<OpenSession />, ready({ list: withRepo, agents, openable }))
    await press('repo-two › main')
    await press('Claude Code')
    expect(button('Codex').disabled).toBe(true)
    await result({ channel: 'p-fresh' })
    expect(spies.replace).toHaveBeenCalledWith({ pathname: '/channel/[id]', params: { id: 'p-fresh' } })
    await act(async () => root.render(<></>))
    await render(<Channel />, ready({ list: withRepo, agents }), 'p-fresh')
    expect(text()).toContain('대화를 준비하는 중입니다')
  })
  it('④ 앱이 배경 → 이동 없음', async () => {
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    await press('비서 새 대화')
    runtime.openStore.setActive(false)
    await result({ channel: 'p-new' })
    expect(spies.push).not.toHaveBeenCalled()
  })
  it('⑤ 결과 전 재연결 → 「확인하지 못했습니다」 한 줄 · 이동·재송신 없음', async () => {
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    await press('비서 새 대화')
    wire.attempt = 2
    await act(async () => wire.emit({ kind: 'live', attempt: 2, reason: 'connect' }))
    expect(text()).toContain('확인하지 못했습니다')
    expect(spies.push).not.toHaveBeenCalled()
    expect(sentTypes()).toEqual(['agentchat.new'])
  })
})

describe('⑥ H8 — 결과 전 같은 버튼 두 번째 누름', () => {
  it('새 대화 두 번 → 송신 1건 · 버튼 잠김 표시', async () => {
    await render(<Home />, ready({ list: withRepo, agents, openable }))
    await press('비서 새 대화')
    await press('비서 새 대화')
    await press('메모 새 대화')
    expect(sentTypes()).toEqual(['agentchat.new'])
    expect(button('비서 새 대화').disabled).toBe(true)
    expect(text()).toContain('여는 중…')
  })
})

describe('⑦ 빈 화면 문구', () => {
  it('열기를 받는 맥(워크트리 칸 있음)이면 「새 세션」 안내, 아니면 지금 문구', async () => {
    await render(<Home />, ready({ list: empty, openable }))
    expect(text()).toContain('열린 AI 세션이 없습니다')
    expect(text()).toContain('「새 세션」')
    expect(text()).not.toContain('폰에서는 새 세션을 시작할 수 없습니다')
    await act(async () => root.render(<></>))
    wire.supports = false
    await act(async () => wire.emit({ kind: 'live', attempt: 1, reason: 'connect' }))
    await render(<Home />, ready({ list: empty, openable }))
    expect(text()).toContain('폰에서는 새 세션을 시작할 수 없습니다')
  })
})
