// @vitest-environment happy-dom
// CORR-73 C11·C9 — 개인 에이전트 자리를 실제 홈·대화 화면 코드로 그린다(profiles-screens·chat.c6 방식, RN·expo-router 를 DOM 가짜로). 네이티브 실행이 아니다.
//   C11 레포 세션 0 이어도 에이전트 자리(S11) · 대화 행을 누르면 그 채널 id 로 대화 화면 · 머리 `에이전트 이름 › 대화 제목` · 프로필 전환 시 에이전트 자리 바뀜 ·
//       그룹 접기가 그 그룹 에이전트도 접는다
//   C9  에이전트 대화 화면 = 기존 채팅 뷰(말풍선·입력창·멈추기) — 신뢰 카드·닫기·새 대화 버튼 없음 · 안 읽음 장부를 쓰지 않는다
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Channel from '../app/channel/[id]'
import Home from '../app/home'
import type { ConnState } from '../src/core/connection'
import type { Agent, Channel as ChannelValue, ChannelList, Profiles, Repo } from '../src/core/list'
import type { ListSnapshot } from '../src/core/list-store'
import type { ProfileMemory } from '../src/core/profiles'

const ctx = vi.hoisted(() => {
  const state: { conn: ConnState; list: ListSnapshot | null; memory: ProfileMemory | null; id: string } = { conn: { kind: 'loading' }, list: null, memory: null, id: '' }
  return state
})
const spies = vi.hoisted(() => ({ push: vi.fn(), markRead: vi.fn(), isUnread: vi.fn(() => true), open: vi.fn(), close: vi.fn() }))

vi.mock('expo-router', () => ({ useRouter: () => ({ push: spies.push, back: vi.fn() }), useLocalSearchParams: () => ({ id: ctx.id }) }))
vi.mock('../src/runtime/open', () => import('./open-off'))
vi.mock('../src/runtime/connection', () => ({
  useConnection: () => ({ conn: ctx.conn, info: { macName: '맥', serverVersion: '9.9.9' }, appVersion: '0.2.0' }),
  connection: { reconnectNow: vi.fn() },
}))
vi.mock('../src/runtime/list', () => ({
  useList: () => ctx.list,
  useCollapseVersion: () => 0,
  listStore: { isUnread: spies.isUnread, markRead: spies.markRead, refresh: vi.fn() },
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
  useChat: () => ({ channel: null, phase: { kind: 'ready' }, gen: 'g1', cursor: 1, items: [{ id: 1, kind: 'reply', at: null, body: { text: 'SYNTHETIC_REPLY', clipped: null } }], hasOlder: false, loadingOlder: false, receivedAt: null, stale: null, dropped: 0, tailRev: 1 }),
  chatStore: { open: spies.open, close: spies.close, loadOlder: vi.fn(), retry: vi.fn() },
}))
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }))
vi.mock('../src/runtime/input', () => ({ useInput: () => ({ entries: [] }), inputStore: { send: vi.fn(), stop: vi.fn(), answer: vi.fn(), cancel: vi.fn(), retry: vi.fn(), dismiss: vi.fn() } }))
vi.mock('react-native', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children, accessibilityLabel }: { children: ReactNode; accessibilityLabel?: string }) => <div aria-label={accessibilityLabel}>{children}</div>,
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress, accessibilityLabel }: { children: ReactNode; onPress?: () => void; accessibilityLabel?: string }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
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
// 「비서」(모든 프로필 — 섹션) · 「정리」(회사 그룹 「묶음 B」) · 「기록」(회사, 에이전트만 있는 그룹 「묶음 D」) · 「메모」(대화 0, 섹션).
const agents: Agent[] = [
  { id: 'A-def', name: '비서', chats: [chat('ag-i', '오늘 할 일'), chat('ag-q', '자리 고르기', { dot: 'waiting', dotUnseen: 'waiting', waiting: 'question' })] },
  { id: 'A-tidy', name: '정리', chats: [chat('ag-t', '목록 정리', { dot: 'working', dotUnseen: 'working' })] },
  { id: 'A-note', name: '기록', chats: [chat('ag-n', '기록 대화')] },
  { id: 'A-memo', name: '메모', chats: [] },
]
const repo: Repo = { id: 'b1', name: 'repo-b1', tasks: [{ id: 't-b1', name: 'main', isDefault: true, channels: [chat('c-b1', 'CH-b1')] }] }
const profiles: Profiles = {
  activeId: 'home',
  profiles: [
    { id: 'home', name: '개인', rows: [], agents: ['A-def', 'A-memo'] },
    {
      id: 'work',
      name: '회사',
      rows: [
        { kind: 'group', id: 'gb', name: '묶음 B', repos: ['b1'], agents: ['A-tidy'] },
        { kind: 'agent-group', id: 'gd', name: '묶음 D', repos: [], agents: ['A-note'] },
      ],
      agents: ['A-def'],
    },
  ],
}

function ready(input: { list: ChannelList; profiles?: Profiles; agents?: Agent[] }): ListSnapshot {
  const message = { seq: 1, epoch: 'e', at: 1, changedAt: 1, list: input.list, ...(input.profiles === undefined ? {} : { profiles: input.profiles }), ...(input.agents === undefined ? {} : { agents: input.agents }) }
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
  spies.markRead.mockClear()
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
function button(match: (button: HTMLButtonElement) => boolean): HTMLButtonElement {
  const found = buttons().find(match)
  if (found === undefined) throw new Error(`button: ${buttons().map((each) => each.getAttribute('aria-label') ?? each.textContent).join(' | ')}`)
  return found
}
const chatRow = (title: string) => button((each) => (each.getAttribute('aria-label') ?? '').startsWith(`${title} · `))
const groupHeader = (name: string) => button((each) => (each.textContent ?? '').replace(/^[▾▸]/, '').replace(/\d+$/, '') === name)
async function press(target: HTMLButtonElement): Promise<string> {
  await act(async () => target.click())
  return text()
}
async function home(snapshot: ListSnapshot): Promise<string> {
  ctx.list = snapshot
  await act(async () => root.render(<Home />))
  return text()
}

describe('C11 홈 — 개인 에이전트 자리', () => {
  it('S11 — 레포 세션 0 이어도 빈 화면 문구가 아니라 에이전트 자리(프로필 칸 없음 = 모든 에이전트, 맥 순서)', async () => {
    const shown = await home(ready({ list: empty, agents }))
    expect(shown).not.toContain('열린 AI 세션이 없습니다')
    expect(shown).toContain('개인 에이전트')
    const order = ['비서', '정리', '기록', '메모'].map((name) => shown.indexOf(name))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // 대화 행은 탭 순서 그대로, 점은 맥 값.
    expect(shown.indexOf('오늘 할 일')).toBeLessThan(shown.indexOf('자리 고르기'))
    expect(host.querySelector('[data-status-dot="waiting"]')).not.toBeNull()
  })
  it('에이전트 칸이 없으면 지금 화면 — 빈 화면 문구, 에이전트 자리 없음(S1·S13)', async () => {
    const shown = await home(ready({ list: empty }))
    expect(shown).toContain('열린 AI 세션이 없습니다')
    expect(shown).not.toContain('개인 에이전트')
  })
  it('에이전트 자리는 레포 위(데스크톱 순서) · 대화 행을 누르면 그 채널 id 로 대화 화면', async () => {
    const shown = await home(ready({ list: withRepo, agents }))
    expect(shown.indexOf('개인 에이전트')).toBeLessThan(shown.indexOf('REPO-B1'))
    await press(chatRow('자리 고르기'))
    expect(spies.push).toHaveBeenCalledWith({ pathname: '/channel/[id]', params: { id: 'ag-q' } })
  })
  it('프로필 전환 — 개인: 섹션 「비서」·「메모」 / 회사: 섹션 「비서」, 그룹 「묶음 B」 아래 「정리」, 에이전트만 있는 「묶음 D」 아래 「기록」', async () => {
    const homeView = await home(ready({ list: withRepo, profiles, agents }))
    expect(homeView).toContain('비서')
    expect(homeView).toContain('메모')
    for (const name of ['정리', '기록', '묶음 B', '묶음 D']) expect(homeView).not.toContain(name)
    await press(button((each) => (each.getAttribute('aria-label') ?? '').startsWith('프로필 ')))
    const work = await press(button((each) => each.getAttribute('aria-label') === null && (each.textContent ?? '').replace(/^✓/, '').replace(/\d+$/, '') === '회사'))
    expect(ctx.memory?.chosen()).toBe('work')
    expect(work).not.toContain('메모')
    expect(work.indexOf('비서')).toBeLessThan(work.indexOf('묶음 B'))
    // 그룹 머리 → 멤버 레포 → 그 그룹 에이전트(데스크톱처럼 레포 뒤).
    expect(work.indexOf('묶음 B')).toBeLessThan(work.indexOf('REPO-B1'))
    expect(work.indexOf('REPO-B1')).toBeLessThan(work.indexOf('정리'))
    expect(work.indexOf('묶음 D')).toBeLessThan(work.indexOf('기록'))
  })
  it('그룹 접기가 그 그룹 에이전트도 접는다 · 접힌 머리 수 = 레포 + 에이전트', async () => {
    ctx.memory?.choose('work')
    await home(ready({ list: withRepo, profiles, agents }))
    const folded = await press(groupHeader('묶음 B'))
    expect(folded).not.toContain('목록 정리')
    expect(folded).not.toContain('REPO-B1')
    expect(groupHeader('묶음 B').textContent).toMatch(/2$/)
    const foldedD = await press(groupHeader('묶음 D'))
    expect(foldedD).not.toContain('기록 대화')
    expect(foldedD).toContain('묶음 D')
    const opened = await press(groupHeader('묶음 B'))
    expect(opened).toContain('목록 정리')
  })
})

describe('C11·C9 대화 화면 — 에이전트 채널', () => {
  async function open(id: string, snapshot: ListSnapshot): Promise<string> {
    ctx.id = id
    ctx.list = snapshot
    await act(async () => root.render(<Channel />))
    return text()
  }
  it('에이전트 채널을 찾아 기존 채팅 뷰로 — 머리 `에이전트 이름 › 대화 제목` · 구독 열기 · 안 읽음 장부 안 씀', async () => {
    const shown = await open('ag-q', ready({ list: withRepo, agents }))
    expect(shown).toContain('비서 › 자리 고르기')
    expect(shown).toContain('질문 대기')
    expect(shown).toContain('SYNTHETIC_REPLY')
    expect(shown).not.toContain('이 세션은 지금 목록에 없습니다')
    expect(spies.open).toHaveBeenCalledWith('ag-q')
    expect(spies.markRead).not.toHaveBeenCalled()
  })
  it('C9 — 신뢰 카드·닫기·새 대화 버튼·터미널 원본 화면이 없다', async () => {
    const shown = await open('ag-i', ready({ list: withRepo, agents }))
    for (const word of ['신뢰', '새 대화', '대화 닫기', '터미널']) expect(shown).not.toContain(word)
  })
  it('레포 채널 머리는 그대로 `레포 › 작업` · 에이전트 칸 없는 맥에서 에이전트 id 는 「목록에 없습니다」', async () => {
    expect(await open('c-b1', ready({ list: withRepo, agents }))).toContain('repo-b1 › main')
    expect(await open('ag-q', ready({ list: withRepo }))).toContain('이 세션은 지금 목록에 없습니다')
  })
})
