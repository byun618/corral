// 개인 에이전트 자리 (CORR-73) — 데스크톱 사이드바 「개인 에이전트」 섹션의 폰 자리: 섹션 머리 + 에이전트 머리(이름) + 대화 행(점·제목·상태 글).
// 그리기만 한다 — 값·순서는 `core/list-view.ts`(`agentSection`·그룹 줄 `agents`). 대화 행을 누르면 기존 대화 화면(채팅 뷰)으로 간다.
// 끝난 대화·편집 버튼은 없다(폰은 채팅 뷰만 — 맥 편집 몫). 「새 대화」 는 맥이 열기를 받을 때만(CORR-74 — `onNew`), 닫기는 대화 화면에.
import { Pressable, Text, View } from 'react-native'
import type { AgentChatView, AgentView } from '../core/list-view'
import { toneColor } from './ChannelList'
import { StatusGlyph } from './StatusGlyph'
import { color, font } from './tokens'

export function AgentSectionHeader() {
  return (
    <View accessibilityRole="header" style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: color.line }}>
      <Text style={{ fontSize: 13, fontFamily: font.semibold, color: color.fgMuted }}>개인 에이전트</Text>
    </View>
  )
}

export function AgentChatRow({ row, onPress }: { row: AgentChatView; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.channel.title} · ${row.label}`}
      onPress={onPress}
      className="active:opacity-70"
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 30, paddingRight: 16 }}
    >
      <StatusGlyph dot={row.dot} />
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 14.5, color: color.fg, fontFamily: font.regular }}>
        {row.channel.title}
      </Text>
      <Text style={{ fontSize: 12, fontFamily: font.medium, color: toneColor(row.tone) }}>{row.label}</Text>
    </Pressable>
  )
}

/**
 * 에이전트 하나 — 머리(이름) + 대화 행. 대화가 0 이면 머리만(데스크톱 빈 상태와 같다).
 * `onNew` = 「새 대화」(CORR-74 — 맥이 열기를 받을 때만 준다). `busy` = 결과를 기다리는 요청이 있다(버튼 잠김 — H8).
 */
export function AgentBlock({ agent, onOpen, onNew, busy = false }: { agent: AgentView; onOpen: (channelId: string) => void; onNew?: () => void; busy?: boolean }) {
  return (
    <View>
      <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18 }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, fontFamily: font.semibold, color: color.fg }}>
          {agent.name}
        </Text>
        <Text style={{ fontSize: 11.5, fontFamily: font.mono, color: color.fgDim }}>{agent.chats.length}</Text>
        {onNew === undefined ? null : (
          <Pressable accessibilityRole="button" accessibilityLabel={`${agent.name} 새 대화`} disabled={busy} onPress={onNew} className="active:opacity-60" hitSlop={8} style={{ marginLeft: 'auto', opacity: busy ? 0.4 : 1 }}>
            <Text style={{ fontSize: 13, fontFamily: font.medium, color: color.fgMuted }}>{busy ? '여는 중…' : '＋ 새 대화'}</Text>
          </Pressable>
        )}
      </View>
      {agent.chats.map((row) => (
        <AgentChatRow key={row.channel.id} row={row} onPress={() => onOpen(row.channel.id)} />
      ))}
    </View>
  )
}
