// 대화방 목록 B1–B9 (LIFE-580) — 앱 바(`맥 이름 · 연결됨`) + 연결 띠(578 재사용, B6–B8) + 「개인 에이전트」 자리(CORR-73) + 「나를 기다리는 것」 + 레포 › 작업 › 채널.
// 값·순서는 서버(데스크톱 파생 함수)가 정한다 — 이 화면은 `core/list-view.ts` 가 만든 줄을 그리기만 한다.
// 버전 불일치면 목록을 숨긴다(B8). 끊김이면 마지막 목록을 흐리게(B7, 띠에 기준 시각). 목록을 아직 못 받았으면 「세션 0」(B9)이 아니라 받는 중으로 그린다(L5ⓗ).
// 당겨서 새로고침 = 즉시 재확인(578 P5ⓑ) + 목록 구독을 다시 보내 전체를 새로 받는다.
// 목록 실패(R1-A4 — 읽지 못함·구독 거부·응답 없음)는 「받는 중」·「세션 0」 으로 그리지 않는다: 받은 목록이 없으면 실패 안내만,
// 있으면 「오래된 값」 띠(기준 시각 + 안내)를 위에 두고 목록을 흐리게.
// 폰에서 열기(CORR-74) — 맥이 `open` 을 받을 때만: 에이전트 머리 「새 대화」, 앱 바 「새 세션」(열 수 있는 워크트리 칸이 있을 때 — 고르기 화면).
// 결과가 왔을 때 이 화면에 머물러 있었으면 그 대화로 간다(H7 — `core/open.ts`). 실패는 위 한 줄.
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { statusLine } from '../src/core/band'
import { agentSection, buildListView, failureText, homeEmpty, type AgentView, type RepoView } from '../src/core/list-view'
import { pickProfile, waitingByProfile } from '../src/core/profiles'
import { openFailureText } from '../src/core/open'
import { connection, useConnection } from '../src/runtime/connection'
import { collapse, listStore, useCollapseVersion, useList } from '../src/runtime/list'
import { openStore, useOpen, useOpenScreen } from '../src/runtime/open'
import { profileMemory, useProfileVersion } from '../src/runtime/profiles'
import { AgentBlock, AgentSectionHeader } from '../src/ui/AgentList'
import { ChannelRow, GhostRow, GroupHeader, ProfileSwitch, RepoDivider, RepoGroupHeader, TaskHeader, WaitingHeader } from '../src/ui/ChannelList'
import { ConnectionBand, useNow } from '../src/ui/ConnectionBand'
import { StaleBand } from '../src/ui/StaleBand'
import { Screen } from '../src/ui/Screen'
import { color, font } from '../src/ui/tokens'
import { VersionMismatch } from '../src/ui/VersionMismatch'

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <View className="flex-1 justify-center gap-2 px-padx" style={{ paddingBottom: 80 }}>
      <Text style={{ fontSize: 17, fontFamily: font.semibold, color: color.fg }}>{title}</Text>
      <Text style={{ fontSize: 14, lineHeight: 22, color: color.fgMuted, fontFamily: font.regular }}>{body}</Text>
    </View>
  )
}

function ChannelListBody() {
  const router = useRouter()
  const list = useList()
  useCollapseVersion()
  useProfileVersion()
  const [waitingExpanded, setWaitingExpanded] = useState(false)
  const [profilesOpen, setProfilesOpen] = useState(false)
  const flashing = Object.values(list.flashUntil).some((until) => until > Date.now())
  const now = useNow(flashing)
  const { conn } = useConnection()
  const opening = useOpen()
  const phase = list.phase
  const failure = list.failure
  if (phase.kind === 'waiting' && failure !== null) {
    const text = failureText(failure)
    return <Notice title={text.title} body={text.body} />
  }
  if (phase.kind === 'waiting') {
    return conn.kind === 'connected' || conn.kind === 'checking' ? (
      <Notice title="목록을 받는 중" body="맥에서 대화방 목록을 받고 있습니다." />
    ) : (
      <Notice title="아직 목록이 없습니다" body="맥에 연결되면 대화방 목록을 받습니다." />
    )
  }
  const message = phase.message
  // 받은 목록이 있는데 그 뒤 실패 — 오래된 값임을 기준 시각과 함께 알린다.
  const stale = failure === null ? null : <StaleBand failure={failure} receivedAt={phase.receivedAt} />
  if (!message.list.available) {
    return (
      <View className="flex-1">
        {stale}
        <Notice title="맥이 세션 상태를 읽는 중입니다" body="맥의 corral 이 세션 상태를 아직 읽지 못했습니다. 잠시 뒤 저절로 채워집니다." />
      </View>
    )
  }
  // CORR-72 — 맥이 프로필 칸을 보냈을 때만 프로필 전환·레포 그룹(옛 맥·프로필을 안 쓰는 맥은 지금 화면 그대로). 고르기·접기는 폰 장부에만.
  const profiles = message.profiles
  const picked = profiles === undefined ? null : pickProfile({ profiles, chosen: profileMemory.chosen() })
  const view = buildListView({
    list: message.list,
    isUnread: (channel) => listStore.isUnread(channel),
    isCollapsed: (taskId, dots) => collapse.isCollapsed(taskId, dots),
    flashUntil: list.flashUntil,
    now,
    waitingExpanded,
    profile: picked === null ? undefined : { rows: picked.rows, isGroupCollapsed: (id) => profileMemory.isGroupCollapsed(id) },
    agents: message.agents,
  })
  // CORR-73 — 개인 에이전트 섹션(맥이 정한 그 프로필의 섹션, 프로필 칸이 없으면 모든 에이전트). 에이전트 칸이 없는 맥이면 비어 지금 화면 그대로.
  const section = agentSection({ agents: message.agents, profile: picked })
  const profileSwitch =
    profiles === undefined || picked === null ? null : (
      <ProfileSwitch
        profiles={profiles.profiles}
        activeId={picked.id}
        waitingOf={waitingByProfile({ list: message.list, profiles })}
        open={profilesOpen}
        onToggle={() => setProfilesOpen((value) => !value)}
        onChoose={(id) => {
          profileMemory.choose(id)
          setProfilesOpen(false)
        }}
      />
    )
  // 레포 세션이 0 이어도 에이전트가 있으면 빈 화면 문구 대신 목록(S11).
  if (homeEmpty({ view, section })) {
    // 고른 프로필에만 세션이 없고 맥에는 있다(다른 프로필) — 맥 전체에 없는 것처럼 읽히지 않게 「이 프로필」 기준 문구.
    const elsewhere = picked !== null && message.list.repos.some((repo) => repo.tasks.length > 0)
    return (
      <View className="flex-1">
        {stale}
        {profileSwitch}
        {elsewhere ? (
          <Notice title="이 프로필에 열린 AI 세션이 없습니다" body="다른 프로필에 열린 세션이 있습니다. 위에서 프로필을 바꾸면 보입니다." />
        ) : opening.supported && message.openable !== undefined ? (
          <Notice title="열린 AI 세션이 없습니다" body="위의 「새 세션」 으로 맥의 워크트리에 Claude Code · Codex · Grok 세션을 열 수 있습니다. 맥에서 연 세션도 여기에 대화방으로 나타납니다." />
        ) : (
          <Notice title="열린 AI 세션이 없습니다" body="맥에서 Claude Code · Codex · Grok 세션을 열면 여기에 대화방으로 나타납니다. 폰에서는 새 세션을 시작할 수 없습니다." />
        )}
      </View>
    )
  }
  const open = (id: string) => router.push({ pathname: '/channel/[id]', params: { id } })
  // 「새 대화」 — 맥이 열기를 받을 때만. 결과 전에는 잠근다(한 기기 동시 1건 — H8).
  const newChat = (agentId: string): (() => void) | undefined => (opening.supported ? () => void openStore.request({ op: { kind: 'agentchat.new', agent: agentId }, origin: HOME_ORIGIN }) : undefined)
  const agentBlocks = (agents: readonly AgentView[]) => agents.map((agent) => <AgentBlock key={`a:${agent.id}`} agent={agent} onOpen={open} onNew={newChat(agent.id)} busy={opening.pending !== null} />)
  const repoBlock = (repo: RepoView) => (
    <View key={repo.id}>
      <RepoDivider name={repo.name} />
      {repo.tasks.map((task) => (
        <View key={task.id}>
          <TaskHeader task={task} onToggle={() => collapse.toggle(task.id, task.liveDots)} />
          {task.collapsed
            ? null
            : task.rows.map((row) => {
                switch (row.kind) {
                  case 'group':
                    return <GroupHeader key={`h:${row.id}`} row={row} />
                  case 'ghost':
                    return <GhostRow key={`g:${row.channel.id}`} row={row} onPress={() => open(row.channel.id)} />
                  case 'channel':
                    return <ChannelRow key={row.channel.id} row={row} onPress={() => open(row.channel.id)} />
                }
              })}
        </View>
      ))}
    </View>
  )
  return (
    <View>
      {stale}
      <View style={{ opacity: failure === null ? 1 : 0.45 }}>
        {profileSwitch}
        {/* 「개인 에이전트」 자리(디자인 §1 「비서」 자리 · 데스크톱 순서 — 프로필 줄 아래·레포 위, CORR-73). 섹션이 비면 그리지 않는다. */}
        {section.length > 0 ? (
          <View>
            <AgentSectionHeader />
            {agentBlocks(section)}
          </View>
        ) : null}
        {view.waitingTotal > 0 ? (
          <View>
            <WaitingHeader count={view.waitingTotal} />
            {view.waiting.map((row) => (
              <ChannelRow key={`w:${row.channel.id}`} row={row} onPress={() => open(row.channel.id)} />
            ))}
            {view.waitingMore > 0 ? (
              <Pressable accessibilityRole="button" onPress={() => setWaitingExpanded(true)} className="active:opacity-70" style={{ height: 44, justifyContent: 'center', paddingHorizontal: 18 }}>
                <Text style={{ fontSize: 13, color: color.fgMuted, fontFamily: font.medium }}>{`${view.waitingMore}개 더 보기 ▾`}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : view.noWaitingSummary !== null ? (
          <View style={{ height: 40, justifyContent: 'center', paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: color.line }}>
            <Text style={{ fontSize: 13, color: color.fgDim, fontFamily: font.regular }}>{view.noWaitingSummary}</Text>
          </View>
        ) : null}
        {view.layout.map((row) => {
          switch (row.kind) {
            case 'repo':
              return repoBlock(row.repo)
            case 'repo-group':
              return (
                <View key={`rg:${row.id}`}>
                  <RepoGroupHeader group={row} onToggle={() => profileMemory.toggleGroup(row.id)} />
                  {row.collapsed ? null : row.repos.map(repoBlock)}
                  {/* 그 그룹의 에이전트 — 데스크톱처럼 멤버 레포 뒤, 그룹을 접으면 같이 접힌다(CORR-73). */}
                  {row.collapsed ? null : agentBlocks(row.agents)}
                </View>
              )
          }
        })}
      </View>
    </View>
  )
}

/** 열기 요청 출처 이름(H7) — 이 화면이 포커스를 가진 동안 「머묾」. */
const HOME_ORIGIN = 'home'

/** 열기 실패 한 줄(CORR-74) — 이 화면에서 낸 요청만. × 로 닫는다. */
function OpenFailure() {
  const { last } = useOpen()
  if (last === null || last.origin !== HOME_ORIGIN || last.outcome.ok) return null
  const id = last.id
  return (
    <View style={{ minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, backgroundColor: color.errorTint12 }}>
      <Text style={{ flex: 1, fontSize: 12.5, color: color.error, fontFamily: font.medium }}>{openFailureText({ op: last.op, reason: last.outcome.reason })}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={() => openStore.dismiss(id)} className="active:opacity-60" hitSlop={8}>
        <Text style={{ fontSize: 14, color: color.fgMuted }}>×</Text>
      </Pressable>
    </View>
  )
}

/** 당겨서 새로고침 — 연결 재확인(578) + 목록 전체 다시 받기. */
function refresh(): void {
  listStore.refresh()
  connection.reconnectNow()
}

export default function Home() {
  const router = useRouter()
  const { conn, info, appVersion } = useConnection()
  const macName = info?.macName ?? '맥'
  const status = statusLine(conn, macName)
  const offline = conn.kind === 'reconnecting' && conn.offline
  // 폰에서 열기(CORR-74) — 이 화면의 머묾 신호와 결과 이동. 결과가 도착한 순간 여기 머물렀으면(`navigate`) 그 대화로.
  useOpenScreen(HOME_ORIGIN)
  const opening = useOpen()
  const list = useList()
  const last = opening.last
  useEffect(() => {
    if (last === null || !last.navigate || last.origin !== HOME_ORIGIN || !last.outcome.ok) return
    openStore.consume(last.id)
    router.push({ pathname: '/channel/[id]', params: { id: last.outcome.channel } })
  }, [last, router])
  const canNewSession = opening.supported && conn.kind !== 'mismatch' && list.phase.kind === 'ready' && list.phase.message.openable !== undefined
  return (
    <Screen>
      <View className="h-16 flex-row items-center justify-between px-padx">
        <View className="flex-1 gap-0.5">
          <Text className="text-[20px] font-semibold text-fg">대화방</Text>
          <View className="flex-row items-center gap-1.5">
            {status.tone === 'ok' ? <View className="h-[7px] w-[7px] rounded-full bg-st-ok" /> : null}
            <Text className={`text-preview ${status.tone === 'error' ? 'text-error' : status.tone === 'ok' ? 'text-fg-muted' : 'text-fg-dim'}`} numberOfLines={1}>
              {status.text}
            </Text>
          </View>
        </View>
        {canNewSession ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/open')} className="h-11 justify-center px-2 active:opacity-60">
            <Text className="text-body text-fg-muted">＋ 새 세션</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={() => router.push('/settings')} className="h-11 justify-center px-2 active:opacity-60">
          <Text className="text-body text-fg-muted">설정</Text>
        </Pressable>
      </View>
      <ConnectionBand conn={conn} onReconnect={() => connection.reconnectNow()} />
      <OpenFailure />
      {conn.kind === 'mismatch' ? (
        <VersionMismatch appVersion={appVersion} serverVersion={info?.serverVersion ?? null} supported={conn.supported} />
      ) : (
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} tintColor={color.fgMuted} colors={[color.fg]} progressBackgroundColor={color.window} />}
        >
          <View className="flex-1" style={{ opacity: offline ? 0.45 : 1 }}>
            <ChannelListBody />
          </View>
        </ScrollView>
      )}
    </Screen>
  )
}
