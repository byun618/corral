// 개인 에이전트 화면 동안의 앱 단축키 표 (CORR-47 C6) — 앱 단축키(`shared/keybindings.ts` ACTIONS) 전부를 두 갈래 중 하나로 정한다(R3-claude-5).
//
// 에이전트 화면은 「작업」 처럼 레포 화면을 덮는다(inert) — 덮인 레포 화면에 작용하는 키(새 탭·탭 닫기·나누기·탭 순환 …)를 그대로 두면
// 숨은 worktree 를 조용히 바꾼다. 그래서 키마다 고른다:
//   agent  = 그대로 돈다 — 에이전트 화면에 작용하거나 화면과 무관하게 전역으로 돈다(팔레트·설정·사이드바 접기, 포커스된 에이전트 터미널 찾기).
//            MRU(⌃Tab)·빠른 열기(⌘P)도 여기다 — 에이전트 화면 위에 열리고 **확정 시점**에 나간다(취소면 머문다 — R1-claude-5).
//            「작업」(⌘I)도 여기다 — 목적지 쪽 `openTasks` 가 스스로 나간다(문서 표 `shortcut-table.md` 는 「나가서 목적지로」 칸으로 따로 센다 — R2-claude-4)
//            탭 닫기(⌘W)도 여기다 — App 의 에이전트 화면 처리기가 **보는 대화**를 닫는다(CORR-50 C1② — 덮인 레포 탭이 아니다)
//   swallow = 삼킨다(키는 useKeybindings 가 이미 잡아 터미널로 새지 않는다) — 레포 화면·오른쪽 패널(영속 선호 — C5)에 작용하는 키
// `Record<ActionId, …>` 라 ACTIONS 에 키가 늘면 여기 칸을 채우기 전에는 타입 검사가 통과하지 않는다.

import type { ActionId } from '../../shared/keybindings.js'

export type AgentChatKeyRoute = 'agent' | 'swallow'

export const AGENT_CHAT_KEYS: Record<ActionId, AgentChatKeyRoute> = {
  'palette.open': 'agent',
  'palette.search': 'agent',
  'settings.open': 'agent',
  'sidebar.toggle': 'agent',
  'terminal.find': 'agent',
  'mru.open': 'agent',
  'quickOpen.open': 'agent',
  'tasks.toggle': 'agent',
  'terminal.close': 'agent',
  'terminal.new': 'swallow',
  'terminal.newAgent': 'swallow',
  'terminal.split': 'swallow',
  'group.split': 'swallow',
  'terminal.focus': 'swallow',
  'group.close': 'swallow',
  'terminal.zoom': 'swallow',
  'group.maximize': 'swallow',
  'group.even': 'swallow',
  'workspace.rename': 'swallow',
  'workspace.delete': 'swallow',
  'tab.reopenClosed': 'swallow',
  'tab.rename': 'swallow',
  'tab.cycle': 'swallow',
  'tab.selectByIndex': 'swallow',
  'focus.toggleTerminalEditor': 'swallow',
  'file.save': 'swallow',
  'markdown.togglePreview': 'swallow',
  'rightPanel.toggle': 'swallow',
  'explorer.show': 'swallow',
  'scm.show': 'swallow',
  'search.show': 'swallow',
  'explorer.filter': 'swallow',
  'explorer.delete': 'swallow',
  'explorer.undo': 'swallow',
  'explorer.redo': 'swallow',
  'dictation.toggle': 'swallow',
}

/** 팔레트에서 삼키는 키 항목에 다는 이유(흐림). */
export const AGENT_CHAT_PALETTE_DISABLED = '개인 에이전트 화면에서는 쓸 수 없습니다'

/** 에이전트 화면에서 보는 대화가 없을 때(빈 안내) 팔레트의 탭 닫기에 다는 이유 (CORR-50 C1②). */
export const AGENT_CHAT_CLOSE_NONE = '닫을 대화가 없습니다'
