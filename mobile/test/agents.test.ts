// CORR-73 폰 코어 — 에이전트 칸·프로필 칸 새 줄의 파서와 보기 함수(RN 없음).
//   C10③ 새 칸 모양이 틀리면 그 칸만 버리고 목록은 산다 · 프로필 칸에 더한 하위 칸이 틀리면 그 하위 칸만 비운다(r1 R1-04) — 아는 기존 줄이 틀리면 프로필 칸 전체(CORR-72 규칙)
//   C11  섹션·그룹 에이전트는 맥이 보낸 그대로(앱은 판정하지 않는다) · 빈 화면은 에이전트도 없을 때만 · 대화 화면 머리
import { describe, expect, it } from 'vitest'
import { findChannel, parseListMessage, readAgents, type Agent, type Channel, type ChannelList, type Profile } from '../src/core/list'
import { agentSection, buildListView, homeEmpty } from '../src/core/list-view'
import { reasonText, sentLine, type SentEntry } from '../src/core/input'

const chat = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  key: `s:${id}`,
  status: 'live',
  kind: 'claude',
  title: `대화 ${id}`,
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
  ...over,
})
const repoChannel = chat('c-r1')
const list = { available: true, repos: [{ id: 'r1', name: 'repo-r1', tasks: [{ id: 't1', name: 'main', isDefault: true, channels: [repoChannel] }] }], waiting: [] }
const agentsWire = [
  { id: 'A1', name: '비서', chats: [chat('ag-1'), chat('ag-2', { dot: 'waiting', dotUnseen: 'waiting', waiting: 'question' })] },
  { id: 'A2', name: '메모', chats: [] },
]
const profilesWire = {
  activeId: 'home',
  profiles: [
    { id: 'home', name: '개인', rows: [{ kind: 'group', id: 'g1', name: '묶음', repos: ['r1'], agents: ['A2'] }], agents: ['A1'] },
    { id: 'work', name: '회사', rows: [{ kind: 'agent-group', id: 'g2', name: '에이전트 묶음', repos: [], agents: ['A1', 'A2'] }], agents: [] },
  ],
}
const message = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'list', epoch: 'e', seq: 1, at: 1, changedAt: 1, list, profiles: profilesWire, agents: agentsWire, ...over })

describe('C10③ 파서 — 새 칸 모양이 틀리면 그 칸만 버린다', () => {
  it('맞는 모양 — 에이전트·대화·프로필 섹션·그룹 여분 칸·에이전트만 있는 그룹', () => {
    const got = parseListMessage(message())
    expect(got?.agents?.map((agent) => [agent.id, agent.name, agent.chats.map((one) => one.id)])).toEqual([
      ['A1', '비서', ['ag-1', 'ag-2']],
      ['A2', '메모', []],
    ])
    expect(got?.profiles?.profiles[0]).toEqual({ id: 'home', name: '개인', rows: [{ kind: 'group', id: 'g1', name: '묶음', repos: ['r1'], agents: ['A2'] }], agents: ['A1'] })
    expect(got?.profiles?.profiles[1]?.rows).toEqual([{ kind: 'agent-group', id: 'g2', name: '에이전트 묶음', repos: [], agents: ['A1', 'A2'] }])
  })
  const broken: [string, unknown][] = [
    ['에이전트 칸이 배열 아님', { A1: 1 }],
    ['이름 없음', [{ id: 'A1', chats: [] }]],
    ['대화 칸 없음', [{ id: 'A1', name: '비서' }]],
    ['대화 하나의 모양이 틀림(점 enum 밖)', [{ id: 'A1', name: '비서', chats: [chat('ag-1', { dot: 'sparkle' })] }]],
    ['닫힌 대화(채팅 뷰로 열 수 없는 것)', [{ id: 'A1', name: '비서', chats: [chat('ag-1', { status: 'closed' })] }]],
    ['같은 id 둘', [{ id: 'A1', name: '비서', chats: [] }, { id: 'A1', name: '메모', chats: [] }]],
    ['빈 배열(칸 없음과 같다)', []],
  ]
  for (const [label, agents] of broken) {
    it(`에이전트 칸 — ${label} → 에이전트 칸만 없음, 목록·프로필은 산다`, () => {
      const got = parseListMessage(message({ agents }))
      expect(got).not.toBeNull()
      expect(got?.agents).toBeUndefined()
      expect(got?.list).toEqual(parseListMessage(message())?.list)
      expect(got?.profiles?.profiles.length).toBe(2)
    })
  }
  it('목록이 아직(`available:false`)이면 에이전트 칸이 와도 읽지 않는다', () => {
    expect(parseListMessage(message({ list: { available: false, reason: 'connecting' } }))?.agents).toBeUndefined()
  })
  // r1 R1-04 — CORR-73 이 더한 하위 칸(그룹 줄 `agents`·`agent-group` 의 `agents`·프로필 `agents`)이 틀리면 그 하위 칸만 비운다. 프로필 칸·그룹 줄은 산다.
  const brokenSub: [string, unknown, (got: Profile[] | undefined) => void][] = [
    ['그룹 줄 여분 칸이 문자열 배열 아님 → 그 그룹 줄은 레포만', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], rows: [{ kind: 'group', id: 'g1', name: '묶음', repos: ['r1'], agents: [1] }] }] }, (got) => expect(got?.[0]?.rows).toEqual([{ kind: 'group', id: 'g1', name: '묶음', repos: ['r1'] }])],
    ['에이전트만 있는 그룹의 에이전트 0 → 그 줄만 건너뜀', { ...profilesWire, profiles: [{ ...profilesWire.profiles[1], rows: [{ kind: 'agent-group', id: 'g2', name: 'x', repos: [], agents: [] }] }] }, (got) => expect(got?.[0]?.rows).toEqual([])],
    ['에이전트만 있는 그룹의 에이전트 칸이 배열 아님 → 그 줄만 건너뜀', { ...profilesWire, profiles: [{ ...profilesWire.profiles[1], rows: [{ kind: 'agent-group', id: 'g2', name: 'x', repos: [], agents: 'A1' }] }] }, (got) => expect(got?.[0]?.rows).toEqual([])],
    ['프로필 섹션이 배열 아님 → 섹션 칸 없음(섹션 0)', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], agents: 'A1' }] }, (got) => {
      expect(got?.[0]).toEqual({ id: 'home', name: '개인', rows: [{ kind: 'group', id: 'g1', name: '묶음', repos: ['r1'], agents: ['A2'] }] })
      expect(agentSection({ agents: parseListMessage(message())?.agents, profile: got?.[0] ?? null })).toEqual([])
    }],
  ]
  for (const [label, profiles, check] of brokenSub) {
    it(`프로필 칸 하위 칸 — ${label}, 프로필 칸·목록·에이전트는 산다`, () => {
      const got = parseListMessage(message({ profiles }))
      expect(got?.profiles?.activeId).toBe('home')
      check(got?.profiles?.profiles)
      expect(got?.list).toEqual(parseListMessage(message())?.list)
      expect(got?.agents?.length).toBe(2)
    })
  }
  // CORR-72 동작 그대로 — 아는 기존 줄(`repo`·`group` 의 id·name·repos)이 틀리면 프로필 칸 전체를 버린다(반쪽 배치를 그리지 않는다).
  const brokenKnown: [string, unknown][] = [
    ['repo 줄의 repo 없음', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], rows: [{ kind: 'repo' }] }] }],
    ['group 줄의 id 없음', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], rows: [{ kind: 'group', name: '묶음', repos: ['r1'], agents: ['A2'] }] }] }],
    ['group 줄의 name 숫자', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], rows: [{ kind: 'group', id: 'g1', name: 3, repos: ['r1'] }] }] }],
    ['group 줄의 repos 빔', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], rows: [{ kind: 'group', id: 'g1', name: '묶음', repos: [], agents: ['A2'] }] }] }],
    ['group 줄의 repos 배열 아님', { ...profilesWire, profiles: [{ ...profilesWire.profiles[0], rows: [{ kind: 'group', id: 'g1', name: '묶음', repos: 'r1' }] }] }],
  ]
  for (const [label, profiles] of brokenKnown) {
    it(`프로필 칸 — ${label} → 프로필 칸만 없음(CORR-72 그대로), 목록·에이전트는 산다`, () => {
      const got = parseListMessage(message({ profiles }))
      expect(got?.profiles).toBeUndefined()
      expect(got?.list).toEqual(parseListMessage(message())?.list)
      expect(got?.agents?.length).toBe(2)
    })
  }
  it('`readAgents` 는 칸이 없으면 null', () => {
    expect(readAgents(undefined)).toBeNull()
  })
})

describe('C11 보기 — 맥이 보낸 배치 그대로', () => {
  const parsed = parseListMessage(message())
  if (parsed === null || !parsed.list.available) throw new Error('parse')
  const agents: Agent[] = parsed.agents ?? []
  const listValue: Extract<ChannelList, { available: true }> = parsed.list
  const [home, work] = parsed.profiles?.profiles ?? []
  const view = (profile: Profile | undefined, collapsed: (id: string) => boolean = () => false) =>
    buildListView({ list: listValue, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true, profile: profile === undefined ? undefined : { rows: profile.rows, isGroupCollapsed: collapsed }, agents })
  it('섹션 — 프로필 칸 없음이면 모든 에이전트(맥 순서), 프로필이면 그 프로필의 `agents` 순서, 없는 id 는 건너뛴다', () => {
    expect(agentSection({ agents, profile: null }).map((agent) => agent.name)).toEqual(['비서', '메모'])
    expect(agentSection({ agents, profile: home ?? null }).map((agent) => agent.name)).toEqual(['비서'])
    expect(agentSection({ agents, profile: { agents: ['A2', 'gone', 'A1'] } }).map((agent) => agent.name)).toEqual(['메모', '비서'])
    expect(agentSection({ agents: undefined, profile: null })).toEqual([])
    // 대화 행 점·상태 글은 맥 값에서 — 안 읽음 장부를 거치지 않는다.
    expect(agentSection({ agents, profile: null })[0]?.chats.map((row) => [row.dot, row.label])).toEqual([
      ['idle', '한가'],
      ['waiting', '질문 대기'],
    ])
  })
  it('그룹 — 레포 그룹 줄의 에이전트는 멤버 뒤, 에이전트만 있는 그룹도 그린다 · 에이전트 칸이 없으면 그룹 에이전트 0(에이전트만 있는 그룹은 안 그린다)', () => {
    const homeView = view(home)
    expect(homeView.layout.map((row) => (row.kind === 'repo-group' ? [row.name, row.repos.map((repo) => repo.id), row.agents.map((agent) => agent.name)] : row.kind))).toEqual([['묶음', ['r1'], ['메모']]])
    const workView = view(work)
    expect(workView.layout.map((row) => (row.kind === 'repo-group' ? [row.name, row.repos.length, row.agents.map((agent) => agent.name)] : row.kind))).toEqual([['에이전트 묶음', 0, ['비서', '메모']]])
    const noAgents = buildListView({ list: listValue, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true, profile: work === undefined ? undefined : { rows: work.rows, isGroupCollapsed: () => false } })
    expect(noAgents.layout).toEqual([])
  })
  it('접힘 — 그룹을 접어도 원천(`agents`)은 남는다(머리 수), 그리기는 홈이 접는다', () => {
    const folded = view(home, () => true)
    expect(folded.layout[0]).toMatchObject({ kind: 'repo-group', collapsed: true, agents: [expect.objectContaining({ name: '메모' })] })
  })
  it('빈 화면 — 레포 세션 0 이어도 섹션이나 그룹에 에이전트가 있으면 아니다(S11)', () => {
    const emptyList: Extract<ChannelList, { available: true }> = { available: true, repos: [], waiting: [] }
    const base = buildListView({ list: emptyList, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true })
    expect(base.empty).toBe(true)
    expect(homeEmpty({ view: base, section: [] })).toBe(true)
    expect(homeEmpty({ view: base, section: agentSection({ agents, profile: null }) })).toBe(false)
    const grouped = buildListView({ list: emptyList, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true, profile: { rows: work?.rows ?? [], isGroupCollapsed: () => false }, agents })
    expect(homeEmpty({ view: grouped, section: [] })).toBe(false)
  })
  it('대화 화면 머리 — 레포 채널 `레포 › 작업`, 에이전트 대화 `에이전트 이름 › 대화 제목`, 없으면 null', () => {
    expect(findChannel(parsed, 'c-r1')).toMatchObject({ crumb: 'repo-r1 › main', agent: false })
    const found = findChannel(parsed, 'ag-2')
    expect(found).toMatchObject({ crumb: '비서 › 대화 ag-2', agent: true })
    const channel: Channel | undefined = found?.channel
    expect(channel?.waiting).toBe('question')
    expect(findChannel(parsed, 'nope')).toBeNull()
    expect(findChannel({ list: parsed.list }, 'ag-2')).toBeNull()
  })
})

describe('r1 R1-01 에이전트 대화 슬래시 거절 — 폰 표시', () => {
  it('맥 결과 `failed/slash` → 「보내지 못했습니다 · 슬래시 명령은 맥 터미널에서 보내 주세요」 · 다시 보내기', () => {
    expect(reasonText('slash')).toBe('슬래시 명령은 맥 터미널에서 보내 주세요')
    const entry: SentEntry = { id: 'm1', channel: 'ag-1', op: 'send', text: '/clear', state: 'failed', wait: null, reason: 'slash', acked: true, sentAt: 1, at: 1, tailId: null, provisional: false }
    expect(sentLine({ entry, hhmm: () => '00:00' })).toMatchObject({ tone: 'error', text: '보내지 못했습니다 · 슬래시 명령은 맥 터미널에서 보내 주세요', action: 'retry' })
  })
})
