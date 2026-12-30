// CORR-72 폰 프로필·그룹 — 단위. C10②(프로필 칸 모양이 틀리면 그 칸만 버린다) · H7·S7(고르기 폴백, 장부 값은 둔다) · C4②③(접힘 기억·다시 읽기·기본 펼침) ·
// C6(「나를 기다리는 것」 을 고른 프로필로 거름·다른 프로필 수) · 프로필 칸이 없으면 base 보기와 같다(S1·S9).
import { describe, expect, it } from 'vitest'
import { parseListMessage, readProfiles, type ChannelList, type Profiles } from '../src/core/list'
import { buildListView, type ViewInput } from '../src/core/list-view'
import { GROUP_COLLAPSE_CAPACITY, pickProfile, ProfileMemory, readProfileData, waitingByProfile, type ProfileData } from '../src/core/profiles'
import { baseCopy } from './base-copy'

class MemoryFile {
  data: ProfileData | null = null
  saves = 0
  load(): ProfileData | null {
    return this.data === null ? null : readProfileData(JSON.parse(JSON.stringify(this.data)))
  }
  save(data: ProfileData): void {
    this.saves += 1
    this.data = JSON.parse(JSON.stringify(data))
  }
}

const channel = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  key: `k-${id}`,
  status: 'live',
  kind: 'claude',
  title: `t-${id}`,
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
  activityAt: null,
  outcome: null,
  ...extra,
})
const repo = (id: string, channels: ReturnType<typeof channel>[]) => ({ id, name: `repo-${id}`, tasks: [{ id: `task-${id}`, name: `task-${id}`, label: `task-${id}`, isDefault: true, groups: [], channels }] })

const RAW_LIST = {
  available: true,
  repos: [
    repo('a1', [channel('c-a1', { dot: 'waiting', dotUnseen: 'waiting', waiting: 'question', preview: { kind: 'question', text: '질문' } })]),
    repo('a2', [channel('c-a2')]),
    repo('b1', [channel('c-b1', { dot: 'waiting', dotUnseen: 'waiting', waiting: 'approval', preview: { kind: 'approval', text: null } })]),
    repo('b2', [channel('c-b2', { dot: 'working', dotUnseen: 'working' })]),
    repo('b3', [channel('c-b3')]),
  ],
  waiting: ['c-a1', 'c-b1'],
}
const RAW_PROFILES = {
  activeId: 'work',
  profiles: [
    { id: 'home', name: '개인', rows: [{ kind: 'group', id: 'ga', name: '묶음 A', repos: ['a2'] }, { kind: 'repo', repo: 'a1' }] },
    { id: 'work', name: '회사', rows: [{ kind: 'group', id: 'gb', name: '묶음 B', repos: ['b1', 'b2'] }, { kind: 'repo', repo: 'b3' }] },
  ],
}
/** `ABSENT` = 칸 자체가 없는 메시지(옛 맥). */
const ABSENT = Symbol('absent')
const message = (profiles: unknown = RAW_PROFILES) => ({ type: 'list', epoch: 'e', seq: 1, at: 1, changedAt: 1, list: RAW_LIST, ...(profiles === ABSENT ? {} : { profiles }) })

function parsed(profiles: unknown = RAW_PROFILES) {
  const out = parseListMessage(message(profiles))
  if (out === null || !out.list.available) throw new Error('parse')
  return { list: out.list, profiles: out.profiles }
}

function view(input: { profile?: ViewInput['profile']; list?: Extract<ChannelList, { available: true }> }) {
  return buildListView({ list: input.list ?? parsed().list, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true, profile: input.profile })
}

const layoutIds = (out: ReturnType<typeof view>) => out.layout.map((row) => (row.kind === 'repo' ? row.repo.id : `${row.id}{${row.collapsed ? '' : row.repos.map((r) => r.id).join(',')}}`))

describe('C10② 프로필 칸 읽기 — 틀리면 그 칸만 버린다', () => {
  it('맞는 칸은 그대로 읽는다', () => {
    expect(parsed().profiles).toEqual(RAW_PROFILES)
  })
  const broken: [string, unknown][] = [
    ['배열이 아님', []],
    ['activeId 없음', { profiles: RAW_PROFILES.profiles }],
    ['profiles 가 배열 아님', { activeId: 'x', profiles: {} }],
    ['빈 프로필 목록', { activeId: 'x', profiles: [] }],
    ['프로필 id 겹침', { activeId: 'x', profiles: [RAW_PROFILES.profiles[0], RAW_PROFILES.profiles[0]] }],
    ['이름 없음', { activeId: 'x', profiles: [{ id: 'p', rows: [] }] }],
    ['줄 종류 없음', { activeId: 'x', profiles: [{ id: 'p', name: 'n', rows: [{ id: 'z' }] }] }],
    ['그룹 멤버가 문자열 아님', { activeId: 'x', profiles: [{ id: 'p', name: 'n', rows: [{ kind: 'group', id: 'g', name: 'g', repos: [1] }] }] }],
    ['빈 그룹', { activeId: 'x', profiles: [{ id: 'p', name: 'n', rows: [{ kind: 'group', id: 'g', name: 'g', repos: [] }] }] }],
    ['레포 줄 id 없음', { activeId: 'x', profiles: [{ id: 'p', name: 'n', rows: [{ kind: 'repo' }] }] }],
  ]
  for (const [name, value] of broken) {
    it(`${name} — 목록은 살고 profiles 는 없음`, () => {
      expect(readProfiles(value)).toBeNull()
      const out = parseListMessage(message(value))
      expect(out).not.toBeNull()
      expect(out?.list).toEqual(parseListMessage(message(ABSENT))?.list)
      expect(out !== null && 'profiles' in out).toBe(false)
    })
  }
  it('모르는 줄 종류(새 맥)는 그 줄만 건너뛴다 · 아는 줄의 모르는 키는 무시', () => {
    const value = { activeId: 'p', profiles: [{ id: 'p', name: 'n', rows: [{ kind: 'agent', id: 'z' }, { kind: 'repo', repo: 'a1', extra: 1 }] }] }
    expect(readProfiles(value)).toEqual({ activeId: 'p', profiles: [{ id: 'p', name: 'n', rows: [{ kind: 'repo', repo: 'a1' }] }] })
  })
  it('칸이 없으면(옛 맥) profiles 키가 없다', () => {
    const out = parseListMessage(message(ABSENT))
    expect(out !== null && 'profiles' in out).toBe(false)
  })
})

describe('H7·S7 프로필 고르기', () => {
  const profiles = (): Profiles => {
    const value = parsed().profiles
    if (value === undefined) throw new Error('profiles')
    return value
  }
  it('고른 적 없음 → 맥 활성', () => {
    expect(pickProfile({ profiles: profiles(), chosen: null }).id).toBe('work')
  })
  it('고른 값이 있으면 그것', () => {
    expect(pickProfile({ profiles: profiles(), chosen: 'home' }).id).toBe('home')
  })
  it('고른 id 가 목록에 없음 → 맥 활성, 맥 활성도 없으면 첫 프로필', () => {
    expect(pickProfile({ profiles: profiles(), chosen: 'gone' }).id).toBe('work')
    expect(pickProfile({ profiles: { ...profiles(), activeId: 'gone' }, chosen: 'gone' }).id).toBe('home')
  })
  it('지웠다 되살림 — 장부 값은 그대로라 같은 id 가 돌아오면 되살아난다(요청 없이 목록이 오갔다)', () => {
    const file = new MemoryFile()
    const memory = new ProfileMemory({ store: file, now: () => 1 })
    memory.choose('home')
    const full = profiles()
    const [, work] = full.profiles
    if (work === undefined) throw new Error('work')
    const without: Profiles = { activeId: 'work', profiles: [work] }
    expect(pickProfile({ profiles: without, chosen: memory.chosen() }).id).toBe('work')
    expect(memory.chosen()).toBe('home')
    expect(pickProfile({ profiles: full, chosen: memory.chosen() }).id).toBe('home')
  })
})

describe('C4②③ 폰 장부 — 접힘·고른 프로필', () => {
  it('기본 펼침(H6) · 누르면 접힘 · 다시 누르면 펼침 · 다시 읽어도 남는다', () => {
    const file = new MemoryFile()
    const memory = new ProfileMemory({ store: file, now: () => 1 })
    expect(memory.isGroupCollapsed('gb')).toBe(false)
    memory.toggleGroup('gb')
    memory.choose('home')
    expect(memory.isGroupCollapsed('gb')).toBe(true)
    const reopened = new ProfileMemory({ store: file, now: () => 2 })
    expect(reopened.isGroupCollapsed('gb')).toBe(true)
    expect(reopened.chosen()).toBe('home')
    reopened.toggleGroup('gb')
    expect(new ProfileMemory({ store: file, now: () => 3 }).isGroupCollapsed('gb')).toBe(false)
  })
  it('같은 프로필을 다시 고르면 쓰지 않는다', () => {
    const file = new MemoryFile()
    const memory = new ProfileMemory({ store: file, now: () => 1 })
    memory.choose('home')
    memory.choose('home')
    expect(file.saves).toBe(1)
  })
  it('상한을 넘으면 오래된 접힘부터 버린다', () => {
    const file = new MemoryFile()
    let time = 0
    const memory = new ProfileMemory({ store: file, now: () => (time += 1) })
    for (let index = 0; index <= GROUP_COLLAPSE_CAPACITY; index += 1) memory.toggleGroup(`g${index}`)
    expect(Object.keys(file.data?.groups ?? {})).toHaveLength(GROUP_COLLAPSE_CAPACITY)
    expect(memory.isGroupCollapsed('g0')).toBe(false)
    expect(memory.isGroupCollapsed(`g${GROUP_COLLAPSE_CAPACITY}`)).toBe(true)
  })
  it('장부 파일이 깨졌으면 첫 설치처럼', () => {
    expect(readProfileData({ v: 2 })).toEqual({ v: 1, chosen: null, groups: {} })
    expect(readProfileData({ v: 1, chosen: 3, groups: { g: { collapsed: 'x', at: 1 } } })).toEqual({ v: 1, chosen: null, groups: {} })
  })
})

describe('보기 — 프로필 배치·접기·기다림 거르기', () => {
  const pick = (id: string, collapsed: readonly string[] = []) => {
    const profiles = parsed().profiles
    const profile = profiles?.profiles.find((item) => item.id === id)
    if (profile === undefined) throw new Error('profile')
    return { rows: profile.rows, isGroupCollapsed: (group: string) => collapsed.includes(group) }
  }
  it('배치 순서 그대로 · 다른 프로필 레포 0', () => {
    expect(layoutIds(view({ profile: pick('work') }))).toEqual(['gb{b1,b2}', 'b3'])
    expect(view({ profile: pick('work') }).repos.map((r) => r.id)).toEqual(['b1', 'b2', 'b3'])
    expect(layoutIds(view({ profile: pick('home') }))).toEqual(['ga{a2}', 'a1'])
  })
  it('C4② 접은 그룹은 멤버 행을 그리지 않고(머리만) 펴면 돌아온다', () => {
    const collapsed = view({ profile: pick('work', ['gb']) })
    expect(layoutIds(collapsed)).toEqual(['gb{}', 'b3'])
    const group = collapsed.layout[0]
    expect(group?.kind === 'repo-group' && group.collapsed).toBe(true)
    expect(layoutIds(view({ profile: pick('work') }))).toEqual(['gb{b1,b2}', 'b3'])
  })
  it('C6 기다림 — 고른 프로필 레포의 채널만 · 다른 프로필 수', () => {
    expect(view({ profile: pick('work') }).waiting.map((row) => row.channel.id)).toEqual(['c-b1'])
    expect(view({ profile: pick('home') }).waiting.map((row) => row.channel.id)).toEqual(['c-a1'])
    const profiles = parsed().profiles
    if (profiles === undefined) throw new Error('profiles')
    expect(waitingByProfile({ list: parsed().list, profiles })).toEqual({ home: 1, work: 1 })
    // 개인에는 기다림이 없고 작업 중도 없다 → 「기다리는 세션 없음」 요약은 회사의 작업 중을 세지 않는다.
    const noWait = { ...parsed().list, waiting: [] }
    expect(view({ list: noWait, profile: pick('home') }).noWaitingSummary).toBe('기다리는 세션 없음')
    expect(view({ list: noWait, profile: pick('work') }).noWaitingSummary).toBe('기다리는 세션 없음 · 작업 중 1')
  })
  it('목록에 없는 레포를 가리키는 줄은 건너뛰고 멤버가 0 인 그룹은 그리지 않는다', () => {
    const out = view({ profile: { rows: [{ kind: 'group', id: 'gx', name: 'x', repos: ['zz'] }, { kind: 'repo', repo: 'yy' }, { kind: 'repo', repo: 'b3' }], isGroupCollapsed: () => false } })
    expect(layoutIds(out)).toEqual(['b3'])
  })
  it('S1·S9 프로필 칸이 없으면 base(5170b9f5 — git 에서 꺼낸 사본) 보기와 같다(전체·기다림 전체)', async () => {
    const base: { buildListView: (input: ViewInput) => unknown } = await import(`${baseCopy()}/mobile/src/core/list-view.ts`)
    const list = parsed(ABSENT).list
    const input = { list, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true }
    const got = buildListView(input)
    const expected = base.buildListView(input)
    const { layout, ...rest } = got
    expect(rest).toEqual(expected)
    expect(layout.map((row) => (row.kind === 'repo' ? row.repo.id : row.id))).toEqual(list.repos.map((r) => r.id))
  })
})
