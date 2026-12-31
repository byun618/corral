// CORR-73 맥 쪽 — 에이전트 칸(`agents.ts`)·프로필 칸 에이전트 귀속(`profiles.ts`)·폰 허브 채널 찾기(`phoneChannel`·`phoneChatChannel`).
//   C1  에이전트 칸 = 데스크톱 `chatRows` 행 중 보일 pane 이 claude 인 것만(S7) · 끝난 대화 없음(S8) · 칸 없음(S1)
//   C4  에이전트 채널 = 데스크톱 `agentTalkChannel` 과 deep-equal(목록 칸에 실린 것만 — S10), 레포 채널 = base 찾기 그대로
//   C6  `buildMobileList` 반환값 불변 · `waiting` 에 에이전트 없음(S9) · 에이전트가 없으면 프로필 칸이 CORR-72 출력 그대로
//   C10④ 직렬화한 `list` 메시지에 홈·집 경로 0
// 폰 코어로 읽은 배치 = 데스크톱 배치(C2)는 폰 통합 시험(`mobile/test/agents.integration.test.ts`)이 본다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { chatDot, chatRows, visiblePane } from '../../shared/agent-chats.js'
import { agentTalkChannel } from '../agent-talk.js'
import { phoneChannel, phoneChatChannel } from './agent-channel.js'
import { agentIdOf, buildMobileAgents } from './agents.js'
import { AGENT_ROOT, agentsPrefs, agentsState, fixtureAgents, homeOf } from './agents-fixture.js'
import { ListFeed, type ListMessage } from './feed.js'
import { listedChannel } from './input.js'
import { buildMobileList, chatChannel, type ListInput } from './list.js'
import { FIXTURE_NOW, liveLink } from './list-fixture.js'
import { buildMobileProfiles } from './profiles.js'
import { UiPrefsStore } from '../ui-prefs.js'
import type { UiPrefs } from '../../shared/types.js'
import { profilesPrefs, profilesState } from './profiles-fixture.js'

/** ui-prefs 는 실제 `UiPrefsStore` 로 디스크에 썼다 다시 읽은 값이다(에이전트 지정·소속 칸이 저장소를 지나도 남는다 — profiles.test 와 같은 방식). */
function prefsOf(patch: Partial<UiPrefs>): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c73p-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

const input = (over: Partial<ListInput> = {}): ListInput => ({ state: agentsState(), prefs: prefsOf(agentsPrefs({ active: 'home' })), now: FIXTURE_NOW, ...over })

describe('C1 에이전트 칸 — 데스크톱 대화 행에서', () => {
  it('에이전트 순서·id·이름 = 집 목록 순서·`agentIdOf`·화면 이름', () => {
    const agents = buildMobileAgents(input())
    expect(agents?.map((agent) => agent.name)).toEqual(['비서', '메모', '정리', '기록', '여분'])
    expect(agents?.map((agent) => agent.id)).toEqual(['default', 'memo', 'tidy', 'note', 'side'].map(agentIdOf))
    // id 는 에이전트 id 원문이 아니다.
    expect(agents?.some((agent) => ['default', 'memo', 'tidy', 'note', 'side'].includes(agent.id))).toBe(false)
  })
  it('S7 — 대화 행 = `chatRows`(탭 순서) 중 보일 pane 이 claude 인 것만: 쪼갠 탭(보일 pane 셸)·감지 전 대화 없음, workspace 없으면 0', () => {
    const agents = buildMobileAgents(input())
    const byName = new Map(agents?.map((agent) => [agent.name, agent]))
    expect(byName.get('비서')?.chats.map((chat) => chat.id)).toEqual(['ag-i', 'ag-q'])
    expect(byName.get('메모')?.chats).toEqual([])
    expect(byName.get('정리')?.chats.map((chat) => chat.id)).toEqual(['ag-t'])
    // 기준: 데스크톱 행 함수 그대로 — 셸·감지 전 행을 뺀 것과 순서·점·제목(가림 전)이 같다.
    for (const home of fixtureAgents()) {
      const agent = agents?.find((one) => one.id === agentIdOf(home.agentId))
      const panes = new Map((home.workspace?.tabs ?? []).flatMap((tab) => tab.panes).map((pane) => [pane.paneId, pane]))
      const expected = chatRows(home.workspace).filter((row) => row.paneId !== null && panes.get(row.paneId)?.agent === 'claude')
      expect(agent?.chats.map((chat) => chat.id)).toEqual(expected.map((row) => row.paneId))
      expect(agent?.chats.map((chat) => chat.dot)).toEqual(expected.map((row) => row.dot))
      expect(agent?.chats.map((chat) => chat.dotUnseen)).toEqual(expected.map((row) => row.dot))
    }
    // 쪼갠 탭의 보일 pane 은 셸이다(focused) — 그 탭의 claude pane 도 싣지 않는다.
    const split = fixtureAgents()[0]?.workspace?.tabs.find((tab) => tab.order === 2)
    expect(split === undefined ? null : visiblePane(split)?.paneId).toBe('ag-ss')
  })
  it('S8 — 끝난 대화(집 안 보존 행)는 없다 · 채널 상태는 모두 live·claude', () => {
    const chats = buildMobileAgents(input())?.flatMap((agent) => agent.chats) ?? []
    expect(chats.map((chat) => chat.id)).not.toContain('retained:ag-gone')
    expect(chats.map((chat) => chat.id)).not.toContain('ag-gone')
    expect(new Set(chats.map((chat) => `${chat.status}/${chat.kind}`))).toEqual(new Set(['live/claude']))
  })
  it('S9 — 질문 대기 대화의 점 = 데스크톱 `chatDot`, 채널 대기 종류 question', () => {
    const chat = buildMobileAgents(input())?.[0]?.chats.find((one) => one.id === 'ag-q')
    const pane = fixtureAgents()[0]?.workspace?.tabs.flatMap((tab) => tab.panes).find((one) => one.paneId === 'ag-q')
    expect(pane === undefined ? null : chatDot(pane)).toBe('waiting')
    expect(chat).toMatchObject({ dot: 'waiting', dotUnseen: 'waiting', waiting: 'question', preview: { kind: 'question', text: '어느 자리에 앉을까요?' } })
  })
  it('제목·미리보기 경로 가림 — 집 안은 집 상대, 그 밖의 홈 아래는 ~', () => {
    const chat = buildMobileAgents(input())?.[0]?.chats.find((one) => one.id === 'ag-i')
    expect(chat?.title).toBe('notes/today.md 와 ~/other/plan.md 정리해 줘')
    expect(chat?.preview).toEqual({ kind: 'prompt', text: 'notes/today.md 정리' })
  })
  it('S1 — 에이전트 0·`agentHomes` 칸 없음·목록 아직이면 칸 없음(null)', () => {
    expect(buildMobileAgents(input({ state: agentsState({ agentHomes: [] }) }))).toBeNull()
    expect(buildMobileAgents(input({ state: profilesState() }))).toBeNull()
    const offline = { ...agentsState(), link: { ...liveLink(), phase: 'connecting' as const } }
    expect(buildMobileAgents(input({ state: offline }))).toBeNull()
  })
})

describe('C6 기존 칸 불변 — `list`·`waiting`', () => {
  it('에이전트가 있어도 `buildMobileList` 결과가 에이전트 없는 상태와 같다 · `waiting` 에 에이전트 대화 없음(S9)', () => {
    const withAgents = buildMobileList(input())
    const without = buildMobileList(input({ state: { ...agentsState(), agentHomes: undefined } }))
    expect(withAgents).toEqual(without)
    if (!withAgents.available) throw new Error('available')
    const agentIds = new Set(buildMobileAgents(input())?.flatMap((agent) => agent.chats.map((chat) => chat.id)))
    expect(withAgents.waiting.filter((id) => agentIds.has(id))).toEqual([])
    expect(withAgents.repos.flatMap((repo) => repo.tasks.flatMap((task) => task.channels)).filter((channel) => agentIds.has(channel.id))).toEqual([])
  })
  it('에이전트가 없으면 프로필 칸이 CORR-72 출력 그대로(여분 칸·새 줄 종류 0)', () => {
    const prefs = prefsOf(profilesPrefs({ active: 'work' }))
    const listed = (state: ListInput['state']) => new Set((({ repos }) => repos.map((repo) => repo.id))(buildMobileList({ state, prefs, now: FIXTURE_NOW })))
    const plain = buildMobileProfiles({ list: { state: profilesState(), prefs, now: FIXTURE_NOW }, listed: listed(profilesState()) })
    const empty = agentsState({ agentHomes: [] })
    expect(buildMobileProfiles({ list: { state: empty, prefs, now: FIXTURE_NOW }, listed: listed(empty) })).toEqual(plain)
    expect(JSON.stringify(plain)).not.toContain('agents')
    expect(JSON.stringify(plain)).not.toContain('agent-group')
  })
})

describe('C2 맥 — 프로필 칸 에이전트 귀속(데스크톱 분기)', () => {
  const profiles = () => {
    const list = input()
    const built = buildMobileList(list)
    const got = buildMobileProfiles({ list, listed: new Set(built.repos.map((repo) => repo.id)) })
    if (got === null) throw new Error('profiles')
    return new Map(got.profiles.map((profile) => [profile.id, profile]))
  }
  const id = agentIdOf
  it('「개인」 — 지정 없는 「비서」 만 섹션, 레포 줄은 CORR-72 그대로(S3)', () => {
    const home = profiles().get('home')
    expect(home?.agents).toEqual([id('default')])
    const prefs = prefsOf(agentsPrefs({ active: 'home' }))
    const plainList = { state: profilesState(), prefs, now: FIXTURE_NOW }
    const plain = buildMobileProfiles({ list: plainList, listed: new Set(buildMobileList(plainList).repos.map((repo) => repo.id)) })
    expect(home?.rows).toEqual(plain?.profiles.find((profile) => profile.id === 'home')?.rows)
  })
  it('「회사」 — 그룹 B 줄에 「정리」(여분 칸) · 멤버가 폰에 없는 그룹 C·레포 없는 그룹 D 는 `agent-group` · 섹션 「비서」(S3·S4·S5)', () => {
    const work = profiles().get('work')
    expect(work?.agents).toEqual([id('default')])
    expect(work?.rows.filter((row) => row.kind !== 'repo')).toEqual([
      { kind: 'group', id: 'gb', name: '묶음 B', repos: expect.any(Array), agents: [id('tidy')] },
      { kind: 'agent-group', id: 'gc', name: '묶음 C', repos: [], agents: [id('memo')] },
      { kind: 'agent-group', id: 'gd', name: '묶음 D', repos: [], agents: [id('note')] },
    ])
    // 레포가 있는 그룹 줄의 `repos` 는 비지 않는다(B7 — CORR-72 폰이 칸을 버리지 않게).
    expect(work?.rows.every((row) => row.kind !== 'group' || row.repos.length > 0)).toBe(true)
  })
  it('「여분」 — 보이는 레포 0 이면 그룹 줄 없이 보이는 에이전트 전부가 섹션(S6)', () => {
    const side = profiles().get('side')
    expect(side?.rows).toEqual([])
    expect(side?.agents).toEqual([id('default'), id('side')])
  })
})

describe('C4 폰 채널 찾기 = 데스크톱 채널 찾기', () => {
  const talkOf = (list: ListInput) => ({ agentHomes: list.state.agentHomes ?? [], home: list.state.home })
  it('목록 칸의 에이전트 채널 → `agentTalkChannel` 과 deep-equal(세션·가림 기준·종류·대기, no_session 포함)', () => {
    const list = input()
    const ids = buildMobileAgents(list)?.flatMap((agent) => agent.chats.map((chat) => chat.id)) ?? []
    expect(ids).toEqual(['ag-i', 'ag-q', 'ag-t', 'ag-e'])
    for (const channelId of ids) {
      const desktop = agentTalkChannel({ state: talkOf(list), channelId })
      expect(phoneChannel({ list, channelId })).toEqual(desktop)
      expect(phoneChatChannel({ list, channelId })).toEqual(desktop.ok ? { ok: true, channel: desktop.channel } : desktop)
    }
    expect(phoneChannel({ list, channelId: 'ag-t' })).toEqual({ ok: false, reason: 'no_session' })
    expect(phoneChannel({ list, channelId: 'ag-q' })).toMatchObject({ ok: true, kind: 'claude', waiting: 'question', channel: { place: { worktree: homeOf('default'), home: '/fx-home' } } })
  })
  it('S10 — 목록 밖(쪼갠 탭의 안 보이는 claude·셸·감지 전·끝난 대화·없는 id)은 not_listed — 데스크톱이 찾는 pane 이어도', () => {
    const list = input()
    expect(agentTalkChannel({ state: talkOf(list), channelId: 'ag-sc' })).toMatchObject({ ok: true })
    for (const channelId of ['ag-sc', 'ag-ss', 'ag-n', 'retained:ag-gone', 'ag-gone', 'nope']) {
      expect(phoneChannel({ list, channelId })).toEqual({ ok: false, reason: 'not_listed' })
      expect(phoneChatChannel({ list, channelId })).toEqual({ ok: false, reason: 'not_listed' })
    }
  })
  it('레포 채널(live·닫힌 것)은 base 찾기와 같다 · 목록 아직이면 not_ready', () => {
    const list = input()
    const built = buildMobileList(list)
    const repoIds = built.repos.flatMap((repo) => repo.tasks.flatMap((task) => task.channels.map((channel) => channel.id)))
    expect(repoIds.length).toBeGreaterThan(0)
    for (const channelId of repoIds) {
      expect(phoneChannel({ list, channelId })).toEqual(listedChannel({ list, channelId }))
      expect(phoneChatChannel({ list, channelId })).toEqual(chatChannel({ list, channelId }))
    }
    const offline = { ...list, state: { ...list.state, link: { ...liveLink(), phase: 'connecting' as const } } }
    expect(phoneChannel({ list: offline, channelId: 'ag-i' })).toEqual({ ok: false, reason: 'not_ready' })
    expect(phoneChatChannel({ list: offline, channelId: 'ag-i' })).toEqual({ ok: false, reason: 'not_ready' })
  })
})

describe('C10④ 직렬화한 list 메시지에 경로 0', () => {
  it('홈·에이전트 집 경로 문자열이 없다 · 칸 `agents`·`profiles` 가 실린다', () => {
    const texts: string[] = []
    const feed = new ListFeed({ read: () => input(), log: () => {}, now: () => FIXTURE_NOW })
    const stop = feed.subscribe((text) => texts.push(text))
    stop()
    feed.stop()
    const text = texts[0] ?? ''
    const message: ListMessage = JSON.parse(text)
    expect(message.agents?.length).toBe(5)
    expect(message.profiles?.profiles.length).toBe(3)
    expect(text).not.toContain('/fx-home')
    expect(text).not.toContain(AGENT_ROOT)
    expect(text).not.toContain('agents/default')
  })
  it('S1 — 에이전트가 없으면 메시지에 `agents` 키가 없다', () => {
    const texts: string[] = []
    const feed = new ListFeed({ read: () => input({ state: agentsState({ agentHomes: [] }) }), log: () => {}, now: () => FIXTURE_NOW })
    feed.subscribe((text) => texts.push(text))()
    feed.stop()
    expect(Object.keys(JSON.parse(texts[0] ?? '{}'))).not.toContain('agents')
  })
})
