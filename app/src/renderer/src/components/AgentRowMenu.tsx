// 에이전트 행 ⋯ 메뉴 (CORR-60 D7) — 프로필 지정(「모든 프로필」·프로필마다, 지금 값 표시)과 레포 그룹 옮기기·빼기(D6).
// 부품은 카드 우클릭 메뉴와 같은 `ContextMenu`(↑↓·Home/End·Enter/Space·Esc·Tab·바깥 누름·메뉴 하나 규칙). 그 부품이 받지 않는 키는 메뉴가 열린 동안
// 여기서 삼킨다 — 아래 사이드바 목록·터미널·앱 단축키로 새지 않게(키 표 corral-specs `CORR-60-agent-profile/raw/claude/menu-keys.md`).
import { useEffect } from 'react'
import { AGENT_NOT_ASSIGNED_REASON, type RepoGroupAgents, type RepoGroupStore } from '../../../shared/repo-groups.js'
import { ContextMenu, type MenuEntry } from './ContextMenu.js'

export type AgentRowMenuModel = {
  /** 프로필 목록(만든 순서). */
  profiles: readonly { id: string; name: string }[]
  /** 지금 지정 — null = 「모든 프로필」(없는 프로필 지정 포함 — D10). */
  ownerId: string | null
  /** 레포 그룹 항목 — 그룹을 아직 못 읽었으면 null(항목 없음). `current` = 지금 그룹, `targets` = 지정 프로필의 다른 그룹(만든 순서). */
  groups: { current: { id: string; name: string } | null; targets: readonly { id: string; name: string }[] } | null
  onAssign: (to: string | null) => void
  onMoveToGroup: (groupId: string) => void
  onRemoveFromGroup: () => void
}

/**
 * 메뉴의 그룹 항목 재료 — 그룹을 못 읽었으면 null. 지정 프로필(`ownerId`)의 그룹만(보이는 지정 에이전트는 지정 프로필 = 활성 프로필).
 * 「모든 프로필」(ownerId null)이면 지금 그룹·대상 없음(메뉴는 이유 한 줄).
 */
export function agentMenuGroups(input: { store: RepoGroupStore | null; agentMembers: RepoGroupAgents; agentId: string; ownerId: string | null }): AgentRowMenuModel['groups'] {
  if (input.store === null) return null
  const own = input.ownerId === null ? [] : input.store.groups.filter((group) => group.profileId === input.ownerId)
  const current = own.find((group) => group.id === input.agentMembers[input.agentId]) ?? null
  return { current, targets: own.filter((group) => group.id !== current?.id) }
}

type AgentMenuAction = 'profile-all' | `profile:${string}` | `group:${string}` | 'group-leave'

/** ContextMenu 가 처리하는 키 — 나머지는 이 메뉴가 열린 동안 삼킨다. */
const MENU_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'Escape', 'Tab'])

export function agentMenuEntries(model: AgentRowMenuModel): MenuEntry<AgentMenuAction>[] {
  const mark = (on: boolean): string => (on ? '✓' : '')
  const entries: MenuEntry<AgentMenuAction>[] = [
    { kind: 'label', key: 'profile-label', label: '프로필' },
    { kind: 'item', action: 'profile-all', label: '모든 프로필', icon: mark(model.ownerId === null), ariaLabel: model.ownerId === null ? '모든 프로필 (지금)' : undefined },
    ...model.profiles.map((profile): MenuEntry<AgentMenuAction> => ({
      kind: 'item',
      action: `profile:${profile.id}`,
      label: profile.name,
      icon: mark(model.ownerId === profile.id),
      ariaLabel: model.ownerId === profile.id ? `${profile.name} (지금)` : undefined,
    })),
  ]
  const groups = model.groups
  if (groups === null) return entries
  // 「모든 프로필」 에이전트는 그룹에 못 넣는다 — 그룹 항목 대신 이유 한 줄(A4③).
  if (model.ownerId === null) return [...entries, { kind: 'sep', key: 'group-sep' }, { kind: 'label', key: 'group-reason', label: AGENT_NOT_ASSIGNED_REASON }]
  const groupEntries: MenuEntry<AgentMenuAction>[] = []
  if (groups.targets.length > 0) {
    groupEntries.push({ kind: 'label', key: 'group-move-label', label: '그룹으로 옮기기' })
    for (const target of groups.targets) groupEntries.push({ kind: 'item', action: `group:${target.id}`, label: target.name })
  }
  if (groups.current !== null) groupEntries.push({ kind: 'item', action: 'group-leave', label: '그룹에서 빼기' })
  return groupEntries.length === 0 ? entries : [...entries, { kind: 'sep', key: 'group-sep' }, ...groupEntries]
}

export function AgentRowMenu({ agentId, x, y, model, onClose }: { agentId: string; x: number; y: number; model: AgentRowMenuModel; onClose: () => void }): React.JSX.Element {
  // 열린 동안 메뉴가 받지 않는 키를 삼킨다 — window 캡처(문서 캡처의 앱 단축키·터미널·목록 처리기보다 먼저). IME 조합은 건드리지 않는다.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.isComposing || MENU_KEYS.has(event.key)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const run = (action: AgentMenuAction): void => {
    if (action === 'profile-all') model.onAssign(null)
    else if (action === 'group-leave') model.onRemoveFromGroup()
    else if (action.startsWith('profile:')) model.onAssign(action.slice('profile:'.length))
    else model.onMoveToGroup(action.slice('group:'.length))
  }
  return (
    <ContextMenu
      x={x}
      y={y}
      entries={agentMenuEntries(model)}
      onAction={run}
      onClose={onClose}
      attrs={{ 'data-agent-menu': agentId }}
      toggleSelector={`[data-agent-menu-toggle="${CSS.escape(agentId)}"]`}
    />
  )
}
