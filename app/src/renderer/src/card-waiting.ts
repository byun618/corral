// 기다리는 카드 (LIFE-868 — LIFE-514 D) — 받은 함 「나를 기다림」 줄을 worktree 로 모으고, 접힌 상위가 가린 후손 중 기다리는 카드를 센다. 순수 함수.
//
// 카드 쪽에 판정을 다시 짜지 않는다(묶음 기준 K1 · 01-criteria C1ⓑ) — 「기다림」 은 `inboxRows` 의 `kind: 'waiting'` 줄 그대로다.
// 그래서 서브에이전트·보존 행·코디가 띄운 워커·`shell` 종류 pane 을 빼는 규칙도 받은 함과 같다.
// 상태가 올 때마다 사이드바가 다시 부른다 — 질문이 생기거나 풀리면 그 갱신에서 표시가 서고 사라진다(C4).
import { inboxRows, type InboxInput } from '../../shared/inbox.js'
import type { LineageGraph, SortItem } from './sidebar-sections.js'

/**
 * 기다리는 카드의 worktree 경로.
 *
 * `unread` 에는 사이드바 행과 같은 안 읽음 pane 집합을 넘긴다 — 행 나무(`buildAgentRows`)가 사이드바 행 점과 같은 입력으로 서게.
 * 「나를 기다림」 줄은 장부 시각을 쓰지 않으므로(`at` 은 그 대기의 관측 시각) 시각은 0 으로 채운다.
 */
export function waitingWorktrees(input: { state: InboxInput['state']; unreadPanes: ReadonlySet<string> }): ReadonlySet<string> {
  const unread = new Map([...input.unreadPanes].map((paneId) => [paneId, { at: 0 }]))
  return new Set(inboxRows({ state: input.state, unread }).flatMap((row) => (row.kind === 'waiting' ? [row.worktreePath] : [])))
}

/**
 * 접힌 상위 카드가 가린 후손 가운데 기다리는 카드 수 (C3 · Q5 (a)) — 경로 → 수, 0 이면 항목이 없다.
 *
 * 중첩은 `nestSectionItems` 와 같은 규칙이다 — 부모가 **같은 구획에 있을 때만**(필터로 숨은 카드는 구획에 없다) 유효 간선을 따라 올라간다.
 * 기다리는 카드마다 조상 사슬에서 가장 위의 접힌 조상을 찾아 그 조상에 1 을 더한다 — 그 조상이 화면에 보이는 접힌 카드이고,
 * 그 아래 접힌 중간 후손은 그 자신도 가려져 있다. 접힌 상위 자신의 기다림은 세지 않는다(자기 테두리·칠로 보인다).
 */
export function hiddenWaitingCounts(input: { items: readonly SortItem[]; graph: LineageGraph; collapsed: ReadonlySet<string>; waiting: ReadonlySet<string> }): ReadonlyMap<string, number> {
  const inSection = new Set(input.items.map((item) => item.worktree.path))
  const counts = new Map<string, number>()
  for (const path of inSection) {
    if (!input.waiting.has(path)) continue
    let holder: string | null = null
    const seen = new Set([path])
    let cursor = input.graph.parentOf.get(path)
    while (cursor !== undefined && inSection.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor)
      if (input.collapsed.has(cursor)) holder = cursor
      cursor = input.graph.parentOf.get(cursor)
    }
    if (holder !== null) counts.set(holder, (counts.get(holder) ?? 0) + 1)
  }
  return counts
}
