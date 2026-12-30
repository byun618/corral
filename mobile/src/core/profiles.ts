// 폰 프로필·레포 그룹 (CORR-72) — 고른 프로필과 그룹 접힘을 폰에만 기억한다. RN 을 모른다(저장 주입).
//
// 소속·배치는 맥이 정해 보낸다(`list` 메시지 `profiles` — 데스크톱 그 프로필 보기와 같은 조합 함수). 앱은 고르기·접기·표시만 한다.
// **맥에 아무것도 보내지 않는다** — 맥의 활성 프로필·그룹 접힘(ui-prefs)은 읽기만(그것도 첫 값으로만), 폰 → 맥 메시지는 없다.
//
// 상태 표(01-criteria):
//   · 고른 프로필 — 세우는 것: 장부 값이 없거나 그 id 가 지금 목록에 없으면 맥 `activeId` → 그것도 없으면 첫 프로필(H7).
//     바꾸는 것: 폰 사용자가 고름. 목록에서 사라져도 장부 값은 다음에 고를 때까지 둔다 — 같은 id 가 돌아오면 되살아난다.
//     폴백은 저장하지 않고 목록이 올 때마다 다시 본다(`pickProfile` — 순수 판정, 캐시 없음).
//   · 그룹 접힘 — 기본 펼침(H6). 폰 사용자가 그룹 머리를 누른 값만 기억, 상한을 넘으면 오래된 것부터(작업 접힘 장부와 같은 방식).
import type { ChannelList, Profile, Profiles } from './list'

export const GROUP_COLLAPSE_CAPACITY = 300

export type ProfileData = { v: 1; chosen: string | null; groups: Record<string, { collapsed: boolean; at: number }> }
export type ProfileFile = { load(): ProfileData | null; save(data: ProfileData): void }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readProfileData(value: unknown): ProfileData {
  if (!isRecord(value) || value.v !== 1) return { v: 1, chosen: null, groups: {} }
  const chosen = typeof value.chosen === 'string' && value.chosen.length > 0 ? value.chosen : null
  const groups: ProfileData['groups'] = {}
  if (isRecord(value.groups)) {
    for (const [id, entry] of Object.entries(value.groups)) {
      if (isRecord(entry) && typeof entry.collapsed === 'boolean' && typeof entry.at === 'number') groups[id] = { collapsed: entry.collapsed, at: entry.at }
    }
  }
  return { v: 1, chosen, groups }
}

/** 지금 보일 프로필 — 고른 값이 목록에 있으면 그것, 아니면 맥 활성, 아니면 첫 프로필(H7). 저장하지 않는다. */
export function pickProfile(input: { profiles: Profiles; chosen: string | null }): Profile {
  const { profiles } = input.profiles
  const byId = (id: string | null): Profile | undefined => (id === null ? undefined : profiles.find((profile) => profile.id === id))
  return byId(input.chosen) ?? byId(input.profiles.activeId) ?? profiles[0]
}

/** 프로필이 가진 레포 id(배치에 실린 것 — 그룹 멤버 포함). */
export function profileRepoIds(profile: Profile): Set<string> {
  return new Set(profile.rows.flatMap((row) => (row.kind === 'repo' ? [row.repo] : row.repos)))
}

/** 프로필마다 「나를 기다리는 것」 줄 수 — 서버 `waiting` 중 그 프로필 레포의 채널(H5). 프로필 버튼 배지(다른 프로필 합)·목록에 쓴다. */
export function waitingByProfile(input: { list: Extract<ChannelList, { available: true }>; profiles: Profiles }): Record<string, number> {
  const repoOf = new Map<string, string>()
  for (const repo of input.list.repos) for (const task of repo.tasks) for (const channel of task.channels) repoOf.set(channel.id, repo.id)
  const out: Record<string, number> = {}
  for (const profile of input.profiles.profiles) {
    const repos = profileRepoIds(profile)
    out[profile.id] = input.list.waiting.filter((id) => repos.has(repoOf.get(id) ?? '')).length
  }
  return out
}

export class ProfileMemory {
  private data: ProfileData
  private readonly store: ProfileFile
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()
  private version = 0

  constructor(input: { store: ProfileFile; now: () => number }) {
    this.store = input.store
    this.now = input.now
    this.data = input.store.load() ?? { v: 1, chosen: null, groups: {} }
  }

  chosen(): string | null {
    return this.data.chosen
  }

  /** 고르기 — 폰 장부에만 쓴다. */
  choose(id: string): void {
    if (this.data.chosen === id) return
    this.data.chosen = id
    this.commit()
  }

  isGroupCollapsed(id: string): boolean {
    return this.data.groups[id]?.collapsed ?? false
  }

  /** 그룹 머리 누름 — 지금 보이는 값의 반대를 기억한다. */
  toggleGroup(id: string): void {
    this.data.groups[id] = { collapsed: !this.isGroupCollapsed(id), at: this.now() }
    const ids = Object.keys(this.data.groups)
    if (ids.length > GROUP_COLLAPSE_CAPACITY) {
      const drop = ids.sort((a, b) => (this.data.groups[a]?.at ?? 0) - (this.data.groups[b]?.at ?? 0)).slice(0, ids.length - GROUP_COLLAPSE_CAPACITY)
      for (const old of drop) delete this.data.groups[old]
    }
    this.commit()
  }

  private commit(): void {
    this.store.save(this.data)
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion = (): number => this.version
}
