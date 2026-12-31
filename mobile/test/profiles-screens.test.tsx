// @vitest-environment happy-dom
// CORR-72 수정 r1(지적 2·4·5) — 프로필 칸이 있는 목록을 실제 홈 화면 코드로 그린다(list-screens 방식, RN 을 DOM 가짜로). 네이티브 실행이 아니다.
// 장부는 실제 `ProfileMemory`(메모리 파일) — 프로필 고르기·그룹 접기를 누르면 장부가 바뀌고 화면이 다시 그려지는지 본다.
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Home from '../app/home'
import type { ConnState } from '../src/core/connection'
import type { Channel, ChannelList, Profiles, Repo } from '../src/core/list'
import type { ListSnapshot } from '../src/core/list-store'
import type { ProfileMemory } from '../src/core/profiles'

const ctx = vi.hoisted(() => {
  const state: { conn: ConnState; list: ListSnapshot | null; memory: ProfileMemory | null; saved: number } = { conn: { kind: 'loading' }, list: null, memory: null, saved: 0 }
  return state
})

vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }))
vi.mock('../src/runtime/open', () => import('./open-off'))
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
// 장부 — 실제 `ProfileMemory` 를 메모리 파일에 붙인다(폰 문서 폴더 대신). 훅도 실제와 같은 구독.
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
vi.mock('react-native', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children, accessibilityLabel }: { children: ReactNode; accessibilityLabel?: string }) => <div aria-label={accessibilityLabel}>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress, accessibilityLabel }: { children: ReactNode; onPress?: () => void; accessibilityLabel?: string }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  RefreshControl: () => null,
  Platform: { select: (value: { android: string }) => value.android },
}))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('../src/ui/StatusGlyph', () => ({ Avatar: () => <i />, StatusGlyph: () => <i /> }))

const base: Channel = {
  id: 'x',
  key: 's:x',
  status: 'live',
  kind: 'claude',
  title: 'x',
  dot: 'idle',
  dotUnseen: 'idle',
  depth: 0,
  origin: null,
  spawnedBy: null,
  parent: null,
  preview: { kind: 'none' },
  waiting: null,
  model: 'opus',
  timeAt: null,
  activityAt: 1,
  outcome: null,
}
/** 레포 하나 = 작업 하나 = 채널 하나. 기다림이면 질문 대기. */
function repo(input: { key: string; waiting: boolean }): Repo {
  const channel: Channel = input.waiting ? { ...base, id: `c-${input.key}`, key: `s:${input.key}`, title: `CH-${input.key}`, dot: 'waiting', dotUnseen: 'waiting', waiting: 'question' } : { ...base, id: `c-${input.key}`, key: `s:${input.key}`, title: `CH-${input.key}` }
  return { id: input.key, name: `repo-${input.key}`, tasks: [{ id: `t-${input.key}`, name: 'main', isDefault: true, channels: [channel] }] }
}
// 개인 = [묶음 A {a1, a2}, a3(기다림)] · 회사 = [b1(기다림), b2(기다림)] · 빈 = 줄 없음(맥에 세션은 있다).
const repos: Repo[] = [repo({ key: 'a1', waiting: false }), repo({ key: 'a2', waiting: false }), repo({ key: 'a3', waiting: true }), repo({ key: 'b1', waiting: true }), repo({ key: 'b2', waiting: true })]
const list: ChannelList = { available: true, repos, waiting: ['c-a3', 'c-b1', 'c-b2'] }
const profiles: Profiles = {
  activeId: 'home',
  profiles: [
    { id: 'home', name: '개인', rows: [{ kind: 'group', id: 'ga', name: '묶음 A', repos: ['a1', 'a2'] }, { kind: 'repo', repo: 'a3' }] },
    { id: 'work', name: '회사', rows: [{ kind: 'repo', repo: 'b1' }, { kind: 'repo', repo: 'b2' }] },
    { id: 'idle', name: '빈', rows: [] },
  ],
}

function ready(input: { list: ChannelList; profiles?: Profiles }): ListSnapshot {
  const message = input.profiles === undefined ? { seq: 1, epoch: 'e', at: 1, changedAt: 1, list: input.list } : { seq: 1, epoch: 'e', at: 1, changedAt: 1, list: input.list, profiles: input.profiles }
  return { phase: { kind: 'ready', receivedAt: 1, message }, flashUntil: {}, ledgerVersion: 0, failure: null }
}

let host: HTMLDivElement
let root: Root
beforeEach(async () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  const { ProfileMemory } = await import('../src/core/profiles')
  ctx.saved = 0
  ctx.memory = new ProfileMemory({ store: { load: () => null, save: () => (ctx.saved += 1) }, now: () => 1 })
  ctx.conn = { kind: 'connected', since: 1, lastAliveAt: 1 }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(): Promise<string> {
  await act(async () => root.render(<Home />))
  return text()
}
/** 레포 구분 줄(`RepoDivider` 는 이름을 대문자로) — 기다림 줄의 `repo-a3 › main` 와 가른다. */
const divider = (key: string): string => `REPO-${key.toUpperCase()}`
const text = (): string => host.textContent ?? ''
const buttons = (): HTMLButtonElement[] => Array.from(host.querySelectorAll('button'))
function button(match: (button: HTMLButtonElement) => boolean): HTMLButtonElement {
  const found = buttons().find(match)
  if (found === undefined) throw new Error(`button: ${buttons().map((each) => each.textContent).join(' | ')}`)
  return found
}
const switchButton = () => button((each) => (each.getAttribute('aria-label') ?? '').startsWith('프로필 '))
/** 펼친 프로필 목록의 항목 — 글 = (✓)이름(기다림 수). */
const profileItem = (name: string) => button((each) => each.getAttribute('aria-label') === null && (each.textContent ?? '').replace(/^✓/, '').replace(/\d+$/, '') === name)
const groupHeader = (name: string) => button((each) => (each.textContent ?? '').replace(/^[▾▸]/, '').replace(/\d+$/, '') === name)
async function press(target: HTMLButtonElement): Promise<string> {
  await act(async () => target.click())
  return text()
}

describe('프로필 UI 는 맥이 프로필 칸을 보냈을 때만', () => {
  it('칸 없음 — 프로필 줄·그룹 머리 없음, 레포 전부 평탄(지금 화면)', async () => {
    ctx.list = ready({ list })
    const shown = await render()
    expect(buttons().some((each) => (each.getAttribute('aria-label') ?? '').startsWith('프로필 '))).toBe(false)
    expect(shown).not.toContain('묶음 A')
    for (const key of ['a1', 'a2', 'a3', 'b1', 'b2']) expect(shown).toContain(divider(key))
  })

  it('칸 있음 — 맥 활성(개인) 프로필 줄 · 그 프로필 레포만 · 그룹 머리 아래 멤버', async () => {
    ctx.list = ready({ list, profiles })
    const shown = await render()
    expect(switchButton().textContent).toContain('개인')
    expect(shown).toContain('묶음 A')
    for (const key of ['a1', 'a2', 'a3']) expect(shown).toContain(divider(key))
    for (const key of ['b1', 'b2']) expect(shown).not.toContain(divider(key))
    // 그룹 머리가 멤버 앞, a3 는 그룹 밖 뒤.
    expect(shown.indexOf('묶음 A')).toBeLessThan(shown.indexOf(divider('a1')))
    expect(shown.indexOf(divider('a2'))).toBeLessThan(shown.indexOf(divider('a3')))
  })
})

describe('프로필 고르기 — 누르면 장부 choose · 그 프로필로 바뀐다', () => {
  it('회사를 고르면 장부가 work · 화면이 회사 레포로', async () => {
    ctx.list = ready({ list, profiles })
    await render()
    await press(switchButton())
    const shown = await press(profileItem('회사'))
    expect(ctx.memory?.chosen()).toBe('work')
    expect(switchButton().textContent).toContain('회사')
    for (const key of ['b1', 'b2']) expect(shown).toContain(divider(key))
    for (const key of ['a1', 'a2', 'a3']) expect(shown).not.toContain(divider(key))
    expect(shown).not.toContain('묶음 A')
  })
})

describe('레포 그룹 접기 — 머리를 누르면 장부 toggleGroup · 멤버 행이 숨고 펴면 돌아온다', () => {
  it('접기 → 펴기', async () => {
    ctx.list = ready({ list, profiles })
    await render()
    const folded = await press(groupHeader('묶음 A'))
    expect(ctx.memory?.isGroupCollapsed('ga')).toBe(true)
    expect(folded).toContain('묶음 A')
    for (const key of ['a1', 'a2']) expect(folded).not.toContain(divider(key))
    expect(folded).toContain(divider('a3'))
    const opened = await press(groupHeader('묶음 A'))
    expect(ctx.memory?.isGroupCollapsed('ga')).toBe(false)
    for (const key of ['a1', 'a2']) expect(opened).toContain(divider(key))
    expect(ctx.saved).toBe(2)
  })
})

describe('프로필 줄 배지 — 다른 프로필의 기다림 합(활성 제외)', () => {
  it('개인 활성: 회사 2 + 빈 0 = 2 (개인의 a3 1 은 빼고)', async () => {
    ctx.list = ready({ list, profiles })
    await render()
    expect(switchButton().getAttribute('aria-label')).toBe('프로필 개인 · 다른 프로필 기다림 2')
    expect(host.querySelector('[aria-label="다른 프로필 기다림 2"]')).not.toBeNull()
  })

  it('회사 활성: 개인 1', async () => {
    ctx.list = ready({ list, profiles: { ...profiles, activeId: 'work' } })
    await render()
    expect(switchButton().getAttribute('aria-label')).toBe('프로필 회사 · 다른 프로필 기다림 1')
  })
})

describe('빈 화면 문구 — 고른 프로필에만 세션이 없을 때(지적 5)', () => {
  it('빈 프로필을 고름 + 맥에 세션 있음 → 「이 프로필」 문구 · 프로필 줄은 남는다', async () => {
    ctx.list = ready({ list, profiles })
    await render()
    await press(switchButton())
    const shown = await press(profileItem('빈'))
    expect(shown).toContain('이 프로필에 열린 AI 세션이 없습니다')
    expect(shown).not.toContain('맥에서 Claude Code')
    expect(switchButton().textContent).toContain('빈')
  })

  it('맥 전체에 세션 없음 → 지금 문구 그대로', async () => {
    ctx.list = ready({ list: { available: true, repos: [], waiting: [] }, profiles })
    const shown = await render()
    expect(shown).toContain('열린 AI 세션이 없습니다')
    expect(shown).toContain('맥에서 Claude Code')
    expect(shown).not.toContain('이 프로필')
  })
})

describe('프로필 1개(맥이 만든 「기본」, 그룹 0) — 지적 4', () => {
  it('프로필 줄은 그대로 그린다 · 레포는 맥 배치 순서 그대로 전부 · 배지 없음', async () => {
    const order = ['b2', 'a1', 'a3', 'b1', 'a2']
    ctx.list = ready({ list, profiles: { activeId: 'default', profiles: [{ id: 'default', name: '기본', rows: order.map((key) => ({ kind: 'repo', repo: key })) }] } })
    const shown = await render()
    expect(switchButton().getAttribute('aria-label')).toBe('프로필 기본')
    const at = order.map((key) => shown.indexOf(divider(key)))
    expect(at.every((value) => value >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
})
