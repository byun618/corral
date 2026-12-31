// 대화방 목록 메시지 — 정본은 `app/src/main/mobile/SURFACE.md` §3 「대화방 목록」(서버 `list.ts`). 여기는 그 모양의 앱 쪽 사본과 읽기.
// 서버가 값·순서를 데스크톱 파생 함수로 다 정해서 보낸다 — 앱은 제목·상태 점·정렬·그룹 규칙을 갖지 않는다(J4·L2ⓑ).
// RN 을 모른다(단위 시험 대상).
import type { Openable, OpenableRepo } from './open'

/** 데스크톱 상태 점 9값(`shared/agent-dot.ts` `AgentDot`) — 앱은 값을 읽기만 한다. */
export const DOTS = ['waiting', 'blocked', 'working', 'monitoring', 'interrupted', 'failed', 'done', 'unverifiable', 'idle'] as const
export type Dot = (typeof DOTS)[number]

export type AgentKind = 'claude' | 'codex' | 'grok'
export type WaitKind = 'question' | 'approval' | 'login' | 'other'
export type Outcome = 'completed' | 'interrupted' | 'failed'

export type Preview =
  | { kind: 'question'; text: string | null }
  | { kind: 'approval'; text: string | null }
  | { kind: 'prompt'; text: string }
  /** 에이전트 마지막 답(LIFE-581 X8). */
  | { kind: 'reply'; text: string }
  | { kind: 'tool'; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'none' }

export type Channel = {
  id: string
  key: string
  status: 'live' | 'closed'
  kind: AgentKind | null
  title: string
  dot: Dot
  dotUnseen: Dot
  depth: 0 | 1
  origin: string | null
  /** 하위 워크트리 묶음 id(`Task.groups`, LIFE-588). 칸이 없으면(옛 서버) null·없음 — 평탄 목록 + `↳ 출신` 으로 그린다. */
  group?: string | null
  /** 목록 행 셋째 줄용 — 부모가 다른 작업·다른 하위 묶음에 있거나 모를 때만. */
  spawnedBy: { title: string | null } | null
  /** 대화 머리용 — 계보에 부모가 있으면 항상(579 Q3, R1 C2). 칸이 없으면(옛 서버) null. */
  parent: { title: string | null } | null
  preview: Preview
  waiting: WaitKind | null
  model: string | null
  timeAt: number | null
  activityAt: number | null
  outcome: Outcome | null
}

/** 하위 워크트리 묶음(LIFE-588 D1) — `name` = 한 줄 자리 꼴(위 섹션 crumb) · `label` = 머리 꼴(detached 라벨 포함, 서버가 만든 글). */
export type Group = { id: string; name: string; label: string }

/**
 * `name` = 한 줄 자리 꼴(대화 머리 `레포 › 작업`) · `label` = 작업 머리 꼴(LIFE-588). 옛 서버는 `label`·`groups` 가 없다 —
 * 파서는 `label` = `name`, 묶음 0 으로 채우고, 칸을 고르지 않은 값(시험 리터럴 등)은 `list-view` 가 같은 뜻으로 읽는다.
 */
export type Task = { id: string; name: string; label?: string; isDefault: boolean; groups?: Group[]; channels: Channel[] }
export type Repo = { id: string; name: string; tasks: Task[] }

export type ChannelList = { available: true; repos: Repo[]; waiting: string[] } | { available: false; reason: string }

/**
 * 프로필 칸(CORR-72) — 프로필마다 데스크톱 그 프로필 보기의 레포·그룹 배치. 맥이 정해 보낸다(앱은 소속·배치 규칙을 갖지 않는다 — 고르기·접기·표시만).
 * 레포는 `repos[].id` 로만 가리킨다. `activeId` = 맥의 활성 프로필(앱이 아직 고르지 않았을 때의 첫 값).
 */
/**
 * 그룹 줄의 `agents` = 그 그룹에 그려지는 에이전트 id(`Agent.id`, CORR-73 — 없으면 0). `agent-group` = 폰 목록에 레포 멤버가 없고 에이전트만 남은 그룹(CORR-73) —
 * `repos` 는 늘 빈 배열이다(맥 모양 그대로 — 그룹 줄의 레포를 읽는 쪽이 갈래 없이 읽게).
 */
export type ProfileRow = { kind: 'repo'; repo: string } | { kind: 'group'; id: string; name: string; repos: string[]; agents?: string[] } | { kind: 'agent-group'; id: string; name: string; repos: string[]; agents: string[] }
/** `agents` = 그 프로필의 「개인 에이전트」 섹션(그룹 밖 보이는 에이전트, 맥이 정한 순서 — CORR-73). 맥이 에이전트 칸을 보낼 때만 있다. */
export type Profile = { id: string; name: string; rows: ProfileRow[]; agents?: string[] }
/** 프로필은 하나 이상(빈 칸은 읽을 때 버린다). */
export type Profiles = { activeId: string; profiles: [Profile, ...Profile[]] }

/**
 * 개인 에이전트(CORR-73) — 맥이 데스크톱 에이전트 섹션의 대화 행 중 채팅 뷰로 열 수 있는 것만(Claude) 보낸다. 대화는 레포 채널과 같은 모양이다(`Channel`).
 * 앱은 보임·소속·배치를 정하지 않는다 — 프로필 칸의 `agents`(섹션)·그룹 줄의 `agents` 를 그대로 그린다.
 */
export type Agent = { id: string; name: string; chats: Channel[] }

/**
 * `profiles` = 칸이 없거나(옛 맥·맥이 프로필을 안 씀) 모양이 틀리면 없음 — 그때는 프로필·그룹 없는 목록(지금 화면).
 * `agents` = 칸이 없거나(옛 맥·에이전트 0) 모양이 틀리면 없음 — 그때는 에이전트 자리 없는 지금 화면(CORR-73).
 */
export type ListMessage = {
  epoch: string
  seq: number
  at: number
  changedAt: number
  list: ChannelList
  profiles?: Profiles
  agents?: Agent[]
  /** CORR-74 — 열 수 있는 워크트리(맥이 정한 목록). 칸이 없거나(옛 맥·열기 꺼짐) 모양이 틀리면 없음 — 「새 세션」 을 그리지 않는다. */
  openable?: Openable
  /** CORR-74 — 신뢰 대기 채널 id(맥이 화면을 읽어 정함). 칸이 없거나 틀리면 없음. */
  trust?: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function pick<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  for (const item of allowed) if (item === value) return item
  return null
}

function readPreview(value: unknown): Preview | null {
  if (!isRecord(value)) return null
  const text = str(value.text)
  switch (value.kind) {
    case 'question':
      return { kind: 'question', text }
    case 'approval':
      return { kind: 'approval', text }
    case 'prompt':
      return text === null ? null : { kind: 'prompt', text }
    case 'reply':
      return text === null ? null : { kind: 'reply', text }
    case 'tool':
      return text === null ? null : { kind: 'tool', text }
    case 'error':
      return text === null ? null : { kind: 'error', text }
    case 'none':
      return { kind: 'none' }
    default:
      return null
  }
}

function readChannel(value: unknown): Channel | null {
  if (!isRecord(value)) return null
  const id = str(value.id)
  const key = str(value.key)
  const status = pick(value.status, ['live', 'closed'] as const)
  const title = str(value.title)
  const dot = pick(value.dot, DOTS)
  const dotUnseen = pick(value.dotUnseen, DOTS)
  const depth = value.depth === 1 ? 1 : value.depth === 0 ? 0 : null
  const preview = readPreview(value.preview)
  if (id === null || key === null || status === null || title === null || dot === null || dotUnseen === null || depth === null || preview === null) return null
  const spawned = value.spawnedBy
  const parent = value.parent
  return {
    id,
    key,
    status,
    kind: pick(value.kind, ['claude', 'codex', 'grok'] as const),
    title,
    dot,
    dotUnseen,
    depth,
    origin: str(value.origin),
    group: str(value.group),
    spawnedBy: isRecord(spawned) ? { title: str(spawned.title) } : null,
    parent: isRecord(parent) ? { title: str(parent.title) } : null,
    preview,
    waiting: pick(value.waiting, ['question', 'approval', 'login', 'other'] as const),
    model: str(value.model),
    timeAt: num(value.timeAt),
    activityAt: num(value.activityAt),
    outcome: pick(value.outcome, ['completed', 'interrupted', 'failed'] as const),
  }
}

/**
 * 하위 묶음(LIFE-588) — 표시를 더하는 칸이라 모양이 틀리면 그 묶음만 버린다(목록 전체를 거절하지 않는다).
 * 버린 묶음을 가리키는 채널은 `list-view` 가 평탄 행 + `↳ 출신` 으로 그린다.
 */
function readGroups(value: unknown): Group[] {
  if (!Array.isArray(value)) return []
  const groups: Group[] = []
  for (const raw of value) {
    if (!isRecord(raw)) continue
    const id = str(raw.id)
    const name = str(raw.name)
    if (id === null || name === null) continue
    groups.push({ id, name, label: str(raw.label) ?? name })
  }
  return groups
}

/** 모양이 틀린 칸이 하나라도 있으면 그 목록 전체를 버린다 — 반쪽 목록을 그리지 않는다. */
function readList(value: unknown): ChannelList | null {
  if (!isRecord(value)) return null
  if (value.available === false) return { available: false, reason: str(value.reason) ?? 'unknown' }
  if (value.available !== true || !Array.isArray(value.repos) || !Array.isArray(value.waiting)) return null
  const repos: Repo[] = []
  for (const rawRepo of value.repos) {
    if (!isRecord(rawRepo) || !Array.isArray(rawRepo.tasks)) return null
    const repoId = str(rawRepo.id)
    const repoName = str(rawRepo.name)
    if (repoId === null || repoName === null) return null
    const tasks: Task[] = []
    for (const rawTask of rawRepo.tasks) {
      if (!isRecord(rawTask) || !Array.isArray(rawTask.channels)) return null
      const taskId = str(rawTask.id)
      const taskName = str(rawTask.name)
      if (taskId === null || taskName === null) return null
      const channels: Channel[] = []
      for (const rawChannel of rawTask.channels) {
        const channel = readChannel(rawChannel)
        if (channel === null) return null
        channels.push(channel)
      }
      tasks.push({ id: taskId, name: taskName, label: str(rawTask.label) ?? taskName, isDefault: rawTask.isDefault === true, groups: readGroups(rawTask.groups), channels })
    }
    repos.push({ id: repoId, name: repoName, tasks })
  }
  const waiting = value.waiting.filter((item): item is string => typeof item === 'string')
  return { available: true, repos, waiting }
}

function strings(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') return null
    out.push(item)
  }
  return out
}

/** 줄 하나 — 모르는 `kind`(새 맥이 더한 줄 종류)는 `'skip'`(그 줄만 건너뛴다), 아는 종류의 모양이 틀리면 null. */
function readProfileRow(value: unknown): ProfileRow | 'skip' | null {
  if (!isRecord(value) || typeof value.kind !== 'string') return null
  switch (value.kind) {
    case 'repo': {
      const repo = str(value.repo)
      return repo === null ? null : { kind: 'repo', repo }
    }
    case 'group': {
      const id = str(value.id)
      const name = str(value.name)
      const repos = strings(value.repos)
      if (id === null || name === null || repos === null || repos.length === 0) return null
      // CORR-73 여분 칸 — 없거나 모양이 틀리면 에이전트 0 으로 읽는다(그 하위 칸만 비운다 — 그룹 줄·CORR-72 프로필 기능은 산다, r1 R1-04).
      const agents = strings(value.agents) ?? []
      return agents.length === 0 ? { kind: 'group', id, name, repos } : { kind: 'group', id, name, repos, agents }
    }
    case 'agent-group': {
      const id = str(value.id)
      const name = str(value.name)
      if (id === null || name === null) return null
      // 에이전트 칸이 틀리거나 비면 그릴 것이 없는 줄 — 그 줄만 건너뛴다(r1 R1-04).
      const agents = strings(value.agents) ?? []
      return agents.length === 0 ? 'skip' : { kind: 'agent-group', id, name, repos: [], agents }
    }
    default:
      return 'skip'
  }
}

/**
 * 프로필 칸 읽기 — 표시를 더하는 칸이라 모양이 틀리면 **이 칸만** 버린다(목록은 산다 — 하위 묶음 `readGroups` 와 같은 결).
 * 반쪽 배치를 그리지 않는다: 아는 줄 하나라도 틀리면 칸 전체를 버리고 프로필 없는 목록으로 그린다(레포가 어느 프로필에서도 안 보이는 일이 없게).
 * 모르는 줄 종류(새 맥이 더한 것)는 그 줄만 건너뛴다 — 이 앱이 그릴 수 없는 줄이라 잃는 것이 없다.
 */
export function readProfiles(value: unknown): Profiles | null {
  if (!isRecord(value) || !Array.isArray(value.profiles)) return null
  const activeId = str(value.activeId)
  if (activeId === null) return null
  const profiles: Profile[] = []
  const seen = new Set<string>()
  for (const raw of value.profiles) {
    if (!isRecord(raw) || !Array.isArray(raw.rows)) return null
    const id = str(raw.id)
    const name = str(raw.name)
    if (id === null || name === null || seen.has(id)) return null
    seen.add(id)
    const rows: ProfileRow[] = []
    for (const rawRow of raw.rows) {
      const row = readProfileRow(rawRow)
      if (row === null) return null
      if (row !== 'skip') rows.push(row)
    }
    // CORR-73 섹션 칸 — 없거나 모양이 틀리면 그 칸만 없는 프로필(섹션 0 — r1 R1-04). 프로필·줄은 산다.
    const agents = raw.agents === undefined ? null : strings(raw.agents)
    profiles.push(agents === null ? { id, name, rows } : { id, name, rows, agents })
  }
  const [first, ...rest] = profiles
  return first === undefined ? null : { activeId, profiles: [first, ...rest] }
}

/**
 * 에이전트 칸 읽기(CORR-73) — 프로필 칸과 같은 결: 모양이 틀리면 **이 칸만** 버린다(목록은 산다). 반쪽 자리를 그리지 않게 에이전트·대화 하나라도 틀리면 칸 전체를 버린다.
 * 대화는 레포 채널과 같은 읽기(`readChannel`)에, 채팅 뷰로 열 수 있는 것(live)만 받는다. 빈 배열은 칸 없음과 같다.
 */
export function readAgents(value: unknown): Agent[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const agents: Agent[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!isRecord(raw) || !Array.isArray(raw.chats)) return null
    const id = str(raw.id)
    const name = str(raw.name)
    if (id === null || name === null || seen.has(id)) return null
    seen.add(id)
    const chats: Channel[] = []
    for (const rawChat of raw.chats) {
      const chat = readChannel(rawChat)
      if (chat === null || chat.status !== 'live') return null
      chats.push(chat)
    }
    agents.push({ id, name, chats })
  }
  return agents
}

/** 열 수 있는 워크트리 칸(CORR-74) — 모양이 틀리면 **이 칸만** 버린다(목록은 산다). 워크트리 0 인 레포는 건너뛰고, 레포가 0 이면 칸 없음. */
export function readOpenable(value: unknown): Openable | null {
  if (!isRecord(value) || !Array.isArray(value.repos)) return null
  const repos: OpenableRepo[] = []
  for (const raw of value.repos) {
    if (!isRecord(raw) || !Array.isArray(raw.worktrees)) return null
    const id = str(raw.id)
    const name = str(raw.name)
    if (id === null || name === null) return null
    const worktrees: OpenableRepo['worktrees'] = []
    for (const row of raw.worktrees) {
      const rowId = isRecord(row) ? str(row.id) : null
      const rowName = isRecord(row) ? str(row.name) : null
      if (rowId === null || rowName === null) return null
      worktrees.push({ id: rowId, name: rowName })
    }
    if (worktrees.length > 0) repos.push({ id, name, worktrees })
  }
  if (repos.length === 0) return null
  if (value.profiles === undefined) return { repos }
  if (!Array.isArray(value.profiles)) return null
  const profiles: { id: string; repos: string[] }[] = []
  for (const raw of value.profiles) {
    const id = isRecord(raw) ? str(raw.id) : null
    const order = isRecord(raw) ? strings(raw.repos) : null
    if (id === null || order === null) return null
    profiles.push({ id, repos: order })
  }
  return { repos, profiles }
}

/** 서버 `list` 메시지(이미 JSON 으로 읽은 값) → 목록. 모양이 틀리면 null. 프로필·에이전트 칸만 틀리면 목록은 살리고 그 칸만 없음. */
export function parseListMessage(value: Record<string, unknown>): ListMessage | null {
  const epoch = str(value.epoch)
  const seq = num(value.seq)
  const at = num(value.at)
  const changedAt = num(value.changedAt)
  const list = readList(value.list)
  if (epoch === null || seq === null || at === null || list === null) return null
  const profiles = readProfiles(value.profiles)
  // 목록이 아직이면(`available:false`) 맥은 에이전트 칸을 싣지 않는다 — 실려 와도 그리지 않는다.
  const agents = list.available ? readAgents(value.agents) : null
  const openable = list.available ? readOpenable(value.openable) : null
  const trust = list.available ? strings(value.trust) : null
  return {
    epoch,
    seq,
    at,
    changedAt: changedAt ?? at,
    list,
    ...(profiles === null ? {} : { profiles }),
    ...(agents === null ? {} : { agents }),
    ...(openable === null ? {} : { openable }),
    ...(trust === null || trust.length === 0 ? {} : { trust }),
  }
}

export function allChannels(list: ChannelList): Channel[] {
  return list.available ? list.repos.flatMap((repo) => repo.tasks.flatMap((task) => task.channels)) : []
}

/** 채널과 그 소속(대화 자리 화면 머리 `레포 › 작업`). 없으면 null — 목록에서 사라졌다. */
export function locateChannel(list: ChannelList, id: string): { channel: Channel; repo: Repo; task: Task } | null {
  if (!list.available) return null
  for (const repo of list.repos) for (const task of repo.tasks) for (const channel of task.channels) if (channel.id === id) return { channel, repo, task }
  return null
}

/**
 * 대화 화면이 여는 채널 — 레포 채널(머리 `레포 › 작업`) 또는 에이전트 대화(머리 `에이전트 이름 › 대화 제목` — CORR-73). 없으면 null — 목록에서 사라졌다.
 * `agent` = 에이전트 대화(안 읽음 장부를 쓰지 않는다 — 데스크톱 에이전트 행과 같다).
 */
export function findChannel(message: Pick<ListMessage, 'list' | 'agents'>, id: string): { channel: Channel; crumb: string; agent: boolean } | null {
  const repo = locateChannel(message.list, id)
  if (repo !== null) return { channel: repo.channel, crumb: `${repo.repo.name} › ${repo.task.name}`, agent: false }
  if (!message.list.available) return null
  for (const agent of message.agents ?? []) for (const chat of agent.chats) if (chat.id === id) return { channel: chat, crumb: `${agent.name} › ${chat.title}`, agent: true }
  return null
}
