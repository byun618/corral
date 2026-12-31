// 새 세션 고르기 (CORR-74) — 있는 워크트리에 새 세션: 레포·워크트리 → 도구(Claude · Codex · Grok, 셸 없음) → 맥에 요청.
// 고를 목록은 맥이 정해 보낸 칸(`list.openable` — 데스크톱 사이드바가 그 레포 아래 그리는 워크트리 행 전부)이다. 프로필 칸을 쓰는 맥이면 홈에서 고른 프로필의 레포만(맥이 보낸 순서).
// 새 워크트리 만들기·모델 고르기는 없다(맥 몫). 결과가 왔을 때 이 화면에 머물러 있었으면 그 대화로 바꿔 간다(H7). 결과 전에는 버튼이 잠긴다(H8).
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { OPEN_TOOLS, openFailureText, pickerRepos, type OpenTool } from '../src/core/open'
import { pickProfile } from '../src/core/profiles'
import { useConnection } from '../src/runtime/connection'
import { useList } from '../src/runtime/list'
import { openStore, useOpen, useOpenScreen } from '../src/runtime/open'
import { profileMemory, useProfileVersion } from '../src/runtime/profiles'
import { Screen } from '../src/ui/Screen'
import { color, font } from '../src/ui/tokens'

const ORIGIN = 'open'
const TOOL_LABEL: Record<OpenTool, string> = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok' }

export default function OpenSession() {
  const router = useRouter()
  const list = useList()
  const { conn } = useConnection()
  useProfileVersion()
  useOpenScreen(ORIGIN)
  const opening = useOpen()
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null)
  const last = opening.last
  useEffect(() => {
    if (last === null || !last.navigate || last.origin !== ORIGIN || !last.outcome.ok) return
    openStore.consume(last.id)
    router.replace({ pathname: '/channel/[id]', params: { id: last.outcome.channel } })
  }, [last, router])
  const message = list.phase.kind === 'ready' && conn.kind !== 'mismatch' ? list.phase.message : null
  const openable = opening.supported ? (message?.openable ?? null) : null
  const profiles = message?.profiles
  const profileId = profiles === undefined ? null : pickProfile({ profiles, chosen: profileMemory.chosen() }).id
  const repos = openable === null ? [] : pickerRepos({ openable, profileId })
  const busy = opening.pending !== null
  const failure = last !== null && last.origin === ORIGIN && !last.outcome.ok ? openFailureText({ op: last.op, reason: last.outcome.reason }) : null
  const start = (tool: OpenTool): void => {
    if (picked === null) return
    openStore.request({ op: { kind: 'session.new', worktree: picked.id, tool }, origin: ORIGIN })
  }
  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 16, paddingVertical: 8 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="뒤로" onPress={() => router.back()} className="active:opacity-60" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 22, color: color.fg }}>←</Text>
        </Pressable>
        <Text style={{ fontSize: 17, fontFamily: font.semibold, color: color.fg }}>새 세션</Text>
      </View>
      {failure !== null ? (
        <View style={{ minHeight: 30, justifyContent: 'center', paddingHorizontal: 18, backgroundColor: color.errorTint12 }}>
          <Text style={{ fontSize: 12.5, color: color.error, fontFamily: font.medium }}>{failure}</Text>
        </View>
      ) : null}
      {openable === null || repos.length === 0 ? (
        <View className="flex-1 justify-center gap-2 px-padx" style={{ paddingBottom: 80 }}>
          <Text style={{ fontSize: 15, color: color.fgMuted, fontFamily: font.regular }}>{openable === null ? '이 맥에서는 폰으로 새 세션을 열 수 없습니다.' : '이 프로필에 세션을 열 워크트리가 없습니다.'}</Text>
        </View>
      ) : picked === null ? (
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          <Text style={{ fontSize: 13, color: color.fgMuted, fontFamily: font.regular, paddingHorizontal: 18, paddingVertical: 8 }}>세션을 열 워크트리를 고릅니다. 새 워크트리는 맥에서 만듭니다.</Text>
          {repos.map((repo) => (
            <View key={repo.id}>
              <View style={{ height: 34, justifyContent: 'center', paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: color.line }}>
                <Text numberOfLines={1} style={{ fontSize: 13, fontFamily: font.semibold, color: color.fgMuted }}>{repo.name}</Text>
              </View>
              {repo.worktrees.map((worktree) => (
                <Pressable key={worktree.id} accessibilityRole="button" accessibilityLabel={`${repo.name} › ${worktree.name}`} onPress={() => setPicked({ id: worktree.id, label: `${repo.name} › ${worktree.name}` })} className="active:opacity-70" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 30 }}>
                  <Text numberOfLines={1} style={{ fontSize: 14.5, color: color.fg, fontFamily: font.regular }}>{worktree.name}</Text>
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
      ) : (
        <View style={{ paddingHorizontal: 18, paddingTop: 12, gap: 10 }}>
          <Text numberOfLines={1} style={{ fontSize: 13, fontFamily: font.mono, color: color.fgDim }}>{picked.label}</Text>
          <Text style={{ fontSize: 15, fontFamily: font.semibold, color: color.fg }}>어느 도구로 열까요?</Text>
          {OPEN_TOOLS.map((tool) => (
            <Pressable key={tool} accessibilityRole="button" accessibilityLabel={TOOL_LABEL[tool]} disabled={busy} onPress={() => start(tool)} className="active:opacity-70" style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: color.line, opacity: busy ? 0.4 : 1 }}>
              <Text style={{ fontSize: 15, fontFamily: font.medium, color: color.fg }}>{TOOL_LABEL[tool]}</Text>
            </Pressable>
          ))}
          {busy ? <Text style={{ fontSize: 13, color: color.fgMuted, fontFamily: font.regular }}>맥에서 여는 중…</Text> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="다른 워크트리" disabled={busy} onPress={() => setPicked(null)} className="active:opacity-60" style={{ height: 44, justifyContent: 'center' }}>
            <Text style={{ fontSize: 13, color: color.fgMuted, fontFamily: font.regular }}>← 다른 워크트리</Text>
          </Pressable>
        </View>
      )}
    </Screen>
  )
}
