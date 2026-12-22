// 세션 보기 (LIFE-808) — 오른쪽 패널 몸통. 디스크에 남은 Claude·Codex 대화 기록을 범위·검색·필터로 좁혀 고르고, 상세에서 재개·복사한다.
//
// · 머리: 「세션」 + 새로고침. 그 아래 범위 3단(현재 worktree · 프로젝트 · 머신 전체), 검색, 에이전트 표지, 빈 세션 숨기기.
// · 상태마다 다른 글(C10) — 불러오는 중 · 기록 0건 · 검색 결과 0건 · worktree 선택 없음 · 스캔 실패 · 에이전트 0개.
// · 행: 제목·시각(줄지 않는 칸) / 마지막 턴 2줄 / cwd·provider·「열림」 / 모델·메시지 수. 이미 열린 세션은 재개 대신 그 탭으로 이동(C8).
//   hover·행 안 포커스 때 꼬리에 ▶ 재개(열린 세션이면 탭으로 이동)·⋯ 메뉴, 우클릭 = 같은 메뉴(CORR-41). 행은 선택 단추와 동작 단추를 형제로 둔다(중첩 대화형 요소 없음).
// · 상세: 첫 프롬프트 전문 · 최근 턴 · 메시지 수 · 재개 명령 미리보기 · 재개 · 명령/ID/기록 경로 복사 · Finder 에서 보기(C6·C7·C9·C19).
// · 재개·복사·Finder 의 결과 글은 세션마다 하나 — 그 세션의 상세가 열려 있으면 상세에, 아니면 그 행 아래에 보인다(CORR-41 C3ⓑ).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentSessionRef } from '../../../shared/types.js'
import {
  HISTORY_PROVIDERS,
  HISTORY_SCOPES,
  enabledProviders,
  filterRows,
  openPaneOf,
  scopeRows,
  searchRows,
  type HistoryProvider,
  type PaneSession,
  type ScopeContext,
  type SessionHistoryDetail,
  type SessionHistoryRow,
  type SessionKey,
} from '../../../shared/session-history.js'
import { countKey, useMessageCounts, type MessageCount } from '../hooks/useMessageCounts.js'
import type { SessionHistoryApi } from '../hooks/useSessionHistory.js'
import { ContextMenu } from './ContextMenu.js'
import { Codicon } from './ExplorerIcons.js'
import { NO_WORKSPACE_NOTE, resumeBlockOf, rowMenuEntries, worktreeTargetOf, type RowAction } from './session-row-actions.js'
import './session-history.css'

const PROVIDER_LABEL: Record<HistoryProvider, string> = { claude: 'Claude', codex: 'Codex' }
const NO_REALPATHS: Readonly<Record<string, string>> = {}
/** 성공 결과 글(재개 시작·복사)이 행·상세에 머무는 시간(r1 리뷰 E — 한 번짜리, 폴링 아님). */
export const SUCCESS_NOTE_MS = 4000
export const ELSEWHERE_NOTE = '다른 worktree 의 세션입니다 — 현재 worktree 의 탭으로 열립니다'
/**
 * Codex 를 원래 폴더 없이(대체 cwd) 재개하면 Codex 가 「Working directory · resume」 를 묻고 기본이 지운 원래 폴더다 — 그대로면 훅 오류
 * (C12 ⓑ 실측 `raw/claude/c12f/c12-b2-codex-cwd-removed.txt`). argv 는 `codex resume <id>` 그대로(C7)라 화면이 안내한다.
 */
export const CODEX_FOLDER_NOTE = 'Codex 가 폴더를 물으면 「현재 폴더(Use current directory)」 를 고르세요 — 기본값은 지워진 원래 폴더입니다'

/** 목록 시각 — 오늘이면 시:분, 아니면 날짜. */
function timeLabel(at: number, now: number): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date(now)
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  return sameDay ? date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : date.toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit' })
}

export type HistoryBody = { kind: 'notice'; text: string } | { kind: 'rows'; rows: SessionHistoryRow[] }

/** 몸통 — 글 하나 또는 행 목록. 순수 함수(C10 시험 대상). 범위 → 에이전트·빈 세션 → 검색 순으로 겹쳐 건다. */
export function sessionHistoryBody({ api, context }: { api: Pick<SessionHistoryApi, 'list' | 'agents' | 'hideEmpty' | 'scope' | 'query'>; context: ScopeContext }): HistoryBody {
  if (enabledProviders(api.agents).length === 0) return { kind: 'notice', text: '에이전트를 하나 이상 고르세요 — Claude · Codex 표지를 켜면 기록을 훑습니다.' }
  if (api.scope !== 'machine' && context.worktree === null) return { kind: 'notice', text: 'worktree 선택 없음 — 사이드바에서 worktree 를 고르거나 「머신 전체」 로 보세요.' }
  if (api.list.kind === 'loading') return { kind: 'notice', text: '세션 기록을 불러오는 중…' }
  const result = api.list.result
  if (result.kind === 'error') return { kind: 'notice', text: `세션 기록을 읽지 못했습니다 — ${result.message}` }
  if (result.rows.length === 0) return { kind: 'notice', text: '세션 기록이 없습니다.' }
  const scoped = scopeRows({ rows: result.rows, scope: api.scope, context })
  if (scoped.kind === 'no-worktree') return { kind: 'notice', text: 'worktree 선택 없음 — 사이드바에서 worktree 를 고르거나 「머신 전체」 로 보세요.' }
  const rows = searchRows({ rows: filterRows({ rows: scoped.rows, agents: api.agents, hideEmpty: api.hideEmpty }), query: api.query })
  if (rows.length > 0) return { kind: 'rows', rows }
  if (api.query.trim().length > 0) return { kind: 'notice', text: '검색 결과가 없습니다.' }
  return { kind: 'notice', text: '이 범위에 표시할 세션이 없습니다.' }
}

/** 이 보기가 읽는 레포 모양 — `RepoRow` 의 부분(범위 재료·열린 세션). */
export type HistoryRepo = {
  root: string
  worktrees: readonly { path: string; workspace: { tabs: readonly { panes: readonly { paneId: string; agent: string | null; agentSession: AgentSessionRef | null }[] }[] } | null }[]
}

/** 범위 재료가 쓰는 레포 모양 — 경로만. */
type ScopeRepo = { root: string; worktrees: readonly { path: string }[] }

/** 레포 경로 열쇠(R3-5) — state push 마다 새 배열이 와도 경로가 같으면 범위 재료·몸통을 다시 계산하지 않는다. */
function scopeRepoKey(repos: readonly ScopeRepo[]): string {
  return repos.map((repo) => [repo.root, ...repo.worktrees.map((row) => row.path)].join('\u0000')).join('\u0001')
}
function scopeReposOf(key: string): ScopeRepo[] {
  return key.length === 0 ? [] : key.split('\u0001').map((part) => {
    const [root = '', ...paths] = part.split('\u0000')
    return { root, worktrees: paths.map((path) => ({ path })) }
  })
}

/**
 * 범위 재료(C4) — 활성 worktree 와 그것이 속한 등록 레포. 경로는 main 이 준 realpath 로 바꿔(R1-8) 행 `cwdKey`(realpath)와 같은 눈으로 비교한다.
 */
export function historyScopeContext({ repos, worktree, realpaths }: { repos: readonly ScopeRepo[]; worktree: string | null; realpaths: Readonly<Record<string, string>> }): ScopeContext {
  if (worktree === null) return { worktree: null, repo: null }
  const real = (dir: string): string => realpaths[dir] ?? dir
  const repo = repos.find((entry) => entry.root === worktree || entry.worktrees.some((row) => row.path === worktree)) ?? null
  return { worktree: real(worktree), repo: repo === null ? null : { root: real(repo.root), worktrees: repo.worktrees.map((row) => real(row.path)) } }
}

/** 지금 pane 들의 감지된 에이전트·세션 참조 (C8) — 열림 판정은 main 과 같은 `openPaneOf`. */
export function historyPanes(repos: readonly HistoryRepo[]): PaneSession[] {
  const out: PaneSession[] = []
  for (const repo of repos)
    for (const worktree of repo.worktrees)
      for (const tab of worktree.workspace?.tabs ?? [])
        for (const pane of tab.panes) out.push({ paneId: pane.paneId, agent: pane.agent, sessionId: pane.agentSession?.kind === 'id' ? pane.agentSession.id : null })
  return out
}

const sameRow = (row: SessionHistoryRow, key: { provider: HistoryProvider; id: string }): boolean => row.provider === key.provider && row.id === key.id

/** 재개 응답 `started` 의 새 탭 — 요청 순간 받은 함수에 넘긴다(R2-1). */
export type CreatedRow = { paneId: string | null; tabId: string | null; workspaceId: string }
/** 재개를 요청하는 순간 부른다 — 앱의 새 탭 장치(`useLifecycleActions.reserveCreatedRow`)가 그 순간의 포커스를 잡아 두고 돌려준 함수가 응답 때 채택한다. */
export type ReserveCreatedRow = () => (created: CreatedRow) => boolean

export type SessionHistoryViewProps = {
  api: SessionHistoryApi
  repos: readonly HistoryRepo[]
  /** 활성 worktree 경로 — 없으면 null. */
  worktree: string | null
  /** 새 탭을 만들 workspace — 활성 worktree 가 없으면 null(재개 비활성). */
  workspaceId: string | null
  /** 이미 있는 pane 으로 이동(열림·「탭으로 이동」). */
  onRevealPane: (paneId: string) => void
  onReserveCreatedRow: ReserveCreatedRow
  /** 「worktree 로 이동」(CORR-41 C4ⓓ) — 사이드바 카드·받은 함과 같은 길(`activateWorktreeCard`). */
  onActivateWorktree: (input: { repoRoot: string; worktreePath: string }) => void
}

/** 세션 동작(재개·복사·Finder) — 행 ▶·메뉴·상세가 같은 함수를 부른다(C3 — 같은 IPC·같은 결과 글). */
type SessionActions = {
  resume: (row: SessionKey) => void
  copy: (input: { key: SessionKey; text: string; label: string }) => void
  copyFromDetail: (input: { key: SessionKey; pick: (detail: SessionHistoryDetail) => string | null; label: string; missing: string }) => void
  reveal: (key: SessionKey) => void
  openFolder: (key: SessionKey) => void
  resuming: (key: SessionKey) => boolean
}

/** 메뉴 닫힘 뒤 포커스 복귀(C8 상태 표) — 열 때의 자리(⋯ 단추·행 단추)가 문서에 붙어 있고 포커스가 body 이거나 그 자리일 때만. */
function restoreFocus(opener: HTMLElement | null): void {
  if (opener === null) return
  window.setTimeout(() => {
    const active = document.activeElement
    if (!opener.isConnected) return
    if (active === null || active === document.body || active === opener) opener.focus({ preventScroll: true })
  }, 0)
}

export function SessionHistoryView({ api, repos, worktree, workspaceId, onRevealPane, onReserveCreatedRow, onActivateWorktree }: SessionHistoryViewProps): React.JSX.Element {
  const realpaths = api.list.kind === 'ready' && api.list.result.kind === 'ok' ? api.list.result.realpaths : NO_REALPATHS
  const repoKey = scopeRepoKey(repos)
  const scopeRepos = useMemo(() => scopeReposOf(repoKey), [repoKey])
  const context = useMemo(() => historyScopeContext({ repos: scopeRepos, worktree, realpaths }), [scopeRepos, worktree, realpaths])
  const panes = useMemo(() => historyPanes(repos), [repos])
  // R3-5 — 몸통(범위·필터·검색을 행 전체에)은 그 입력이 바뀔 때만. App 의 state push 재렌더는 건너뛴다.
  const { list, agents, hideEmpty, scope, query } = api
  const body = useMemo(() => sessionHistoryBody({ api: { list, agents, hideEmpty, scope, query }, context }), [list, agents, hideEmpty, scope, query, context])
  // R1-4 — 선택 행이 보이는 목록(범위·검색·필터·빈 세션)에서 빠지면 선택·상세를 지운다. 새로고침 중에는 이전 목록이 보이므로 지우지 않는다.
  const selected = api.selected
  const selectedVisible = selected === null || (body.kind === 'rows' && body.rows.some((row) => sameRow(row, selected)))
  const select = api.select
  useEffect(() => {
    if (!selectedVisible) select(null)
  }, [selectedVisible, select])
  const busy = api.list.kind === 'loading' || (api.list.kind === 'ready' && api.list.refreshing)
  const unreadable = api.list.kind === 'ready' && api.list.result.kind === 'ok' ? api.list.result.unreadable : 0
  // R2-8 — 현재 worktree 범위 밖의 세션은 cwd 만 그 세션 것이고 탭은 활성 worktree 에 열린다.
  const elsewhereOf = (row: SessionHistoryRow | undefined): string | null => {
    if (row === undefined) return null
    const inWorktree = scopeRows({ rows: [row], scope: 'worktree', context })
    return inWorktree.kind === 'rows' && inWorktree.rows.length === 0 ? ELSEWHERE_NOTE : null
  }
  const selectedRow = selected === null || body.kind !== 'rows' ? undefined : body.rows.find((row) => sameRow(row, selected))
  const elsewhere = elsewhereOf(selectedRow)
  const now = Date.now()

  // --- 세션 동작 · 결과 글 (C3·C4·C8) ---
  const [messages, setMessages] = useState<Readonly<Record<string, string>>>({})
  /** 성공 글(재개 시작·복사)을 지우는 한 번짜리 타이머 — 세션별. 실패 글은 다음 동작까지 남는다(r1 리뷰 E). */
  const messageTimers = useRef(new Map<string, number>())
  /** 안내가 붙은 글(다른 worktree·Codex 폴더 — B5-1)의 세션 — 시간으로 지우지 않고 다른 행을 고르면 지운다(r3 I1). */
  const guidanceKeys = useRef(new Set<string>())
  /**
   * 결과 글 — `until` 은 언제 지우나: `next` = 그 세션의 다음 동작까지(실패 글 등) · `time` = 성공 글, `SUCCESS_NOTE_MS` 뒤(r1 E) ·
   * `selection` = 안내가 붙은 글, 다른 행을 고를 때(r2 K1·r3 I1). 어느 경우든 그 세션의 다음 글이 덮는다.
   */
  const setMessage = useCallback(({ key, text, until = 'next' }: { key: SessionKey; text: string | null; until?: 'next' | 'time' | 'selection' }) => {
    const id = countKey(key)
    if (until === 'selection' && text !== null) guidanceKeys.current.add(id)
    else guidanceKeys.current.delete(id)
    const drop = (): void => setMessages((current) => Object.fromEntries(Object.entries(current).filter(([entry]) => entry !== id)))
    const timer = messageTimers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      messageTimers.current.delete(id)
    }
    if (text === null) return drop()
    setMessages((current) => ({ ...current, [id]: text }))
    if (until === 'time')
      messageTimers.current.set(id, window.setTimeout(() => {
        messageTimers.current.delete(id)
        drop()
      }, SUCCESS_NOTE_MS))
  }, [])
  useEffect(() => {
    const timers = messageTimers.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
    }
  }, [])
  // 다른 행을 고르면(선택이 그 세션이 아닌 것으로 바뀌면) 안내 글을 지운다 — 고른 행 자신의 안내는 상세에서 이어 보인다.
  const selectedId = api.selected === null ? null : countKey(api.selected)
  useEffect(() => {
    const stale = [...guidanceKeys.current].filter((id) => id !== selectedId)
    if (stale.length === 0) return
    for (const id of stale) guidanceKeys.current.delete(id)
    setMessages((current) => Object.fromEntries(Object.entries(current).filter(([entry]) => !stale.includes(entry))))
  }, [selectedId])
  /** 재개 진행 중(R1-2) — 세션별. 동기 표지(ref)로 같은 렌더 안의 두 번째 누름도 막는다. main 도 같은 세션의 진행 중 재개를 막는다. */
  const resumingRef = useRef(new Set<string>())
  const [resumingKeys, setResumingKeys] = useState<ReadonlySet<string>>(new Set())
  const rowsRef = useRef<readonly SessionHistoryRow[]>([])
  rowsRef.current = body.kind === 'rows' ? body.rows : []
  const latestDetail = useRef(api.detail)
  latestDetail.current = api.detail
  const actions: SessionActions = {
    resuming: (key) => resumingKeys.has(countKey(key)),
    resume: (key) => {
      const flight = countKey(key)
      if (workspaceId === null || resumingRef.current.has(flight)) return
      resumingRef.current.add(flight)
      setResumingKeys(new Set(resumingRef.current))
      const note = elsewhereOf(rowsRef.current.find((row) => sameRow(row, key)))
      // R2-1 — 요청 순간의 포커스를 잡아 둔다. 응답 즉시 선택하지 않는다: 새 pane 이 상태에 도착한 뒤 앱의 새 탭 장치가 선택·탭 펴기를 한다.
      const adopt = onReserveCreatedRow()
      void Promise.resolve()
        .then(() => window.corral.sessionHistoryResume({ provider: key.provider, id: key.id, workspaceId }))
        .then((result) => {
          switch (result.kind) {
            case 'started': {
              adopt({ paneId: result.paneId, tabId: result.tabId, workspaceId: result.workspaceId })
              const folderNote = key.provider === 'codex' && result.fallback ? CODEX_FOLDER_NOTE : null
              // 안내(다른 worktree·Codex 폴더 선택)가 붙은 글은 시간으로 지우지 않는다(r2 K1 — 안내는 새 탭의 질문보다 늦게 쓰일 수 있다).
              return setMessage({ key, text: [note === null ? '새 탭에서 재개했습니다' : `새 탭에서 재개했습니다 — ${ELSEWHERE_NOTE}`, ...(folderNote === null ? [] : [folderNote])].join(' · '), until: note === null && folderNote === null ? 'time' : 'selection' })
            }
            case 'pending':
              return setMessage({ key, text: '이 세션의 재개가 이미 진행 중입니다' })
            case 'open':
              return onRevealPane(result.paneId)
            case 'rejected':
              return setMessage({ key, text: result.reason })
            case 'error':
              return setMessage({ key, text: `재개하지 못했습니다 — ${result.message}` })
          }
        })
        .catch((error: unknown) => setMessage({ key, text: `재개하지 못했습니다 — ${String(error).slice(0, 200)}` }))
        .finally(() => {
          resumingRef.current.delete(flight)
          setResumingKeys(new Set(resumingRef.current))
        })
    },
    copy: ({ key, text, label }) => {
      void Promise.resolve()
        .then(() => navigator.clipboard.writeText(text))
        .then(() => setMessage({ key, text: `${label} 복사했습니다`, until: 'time' }))
        .catch(() => setMessage({ key, text: `${label} 복사하지 못했습니다` }))
    },
    // 행 메뉴의 첫 프롬프트(전문)·재개 명령 — 상세와 같은 값. 그 세션의 상세가 이미 있으면 그것을, 없으면 그 세션만 묻는다(C8ⓔ — 요청한 세션의 값).
    copyFromDetail: ({ key, pick, label, missing }) => {
      const loaded = latestDetail.current
      void Promise.resolve()
        .then(async () => {
          if (loaded.kind === 'ready' && loaded.key.provider === key.provider && loaded.key.id === key.id && loaded.result.kind === 'ok') return loaded.result.detail
          const result = await window.corral.sessionHistoryDetail({ provider: key.provider, id: key.id })
          if (result.kind === 'error') throw new Error(result.message)
          return result.detail
        })
        .then(async (detail) => {
          const text = pick(detail)
          if (text === null) return setMessage({ key, text: missing })
          await navigator.clipboard.writeText(text)
          setMessage({ key, text: `${label} 복사했습니다`, until: 'time' })
        })
        .catch((error: unknown) => setMessage({ key, text: `${label} 복사하지 못했습니다 — ${error instanceof Error ? error.message : String(error).slice(0, 200)}` }))
    },
    reveal: (key) => {
      void Promise.resolve()
        .then(() => window.corral.sessionHistoryReveal({ provider: key.provider, id: key.id }))
        .then((result) => setMessage({ key, text: result.kind === 'ok' ? null : result.kind === 'rejected' ? result.reason : result.message }))
        .catch((error: unknown) => setMessage({ key, text: String(error).slice(0, 200) }))
    },
    openFolder: (key) => {
      void Promise.resolve()
        .then(() => window.corral.sessionHistoryOpenFolder({ provider: key.provider, id: key.id }))
        .then((result) => setMessage({ key, text: result.kind === 'ok' ? null : result.kind === 'rejected' ? result.reason : result.message }))
        .catch((error: unknown) => setMessage({ key, text: String(error).slice(0, 200) }))
    },
  }

  // --- 메시지 수 — 보이는 행만(C6ⓓ) ---
  const { counts, request, retryUnknown } = useMessageCounts()
  const listRef = useRef<HTMLDivElement | null>(null)
  /** 보이는 행 — 그 집합을 만든 옵저버의 행 목록(`rowKeys`)과 묶는다. 행 목록이 바뀌면 새 옵저버의 첫 판정 전까지 옛 집합을 쓰지 않는다(r1 리뷰 H). */
  const [visible, setVisible] = useState<{ rowKeys: string; keys: ReadonlySet<string> }>({ rowKeys: '', keys: new Set() })
  const rowKeys = body.kind === 'rows' ? body.rows.map(countKey).join('\n') : ''
  useEffect(() => {
    const root = listRef.current
    if (root === null || rowKeys.length === 0 || typeof IntersectionObserver === 'undefined') return
    const seen = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = entry.target instanceof HTMLElement ? entry.target.dataset['historyRowItem'] : undefined
          if (key === undefined) continue
          if (entry.isIntersecting) seen.add(key)
          else seen.delete(key)
        }
        setVisible({ rowKeys, keys: new Set(seen) })
      },
      { root },
    )
    for (const element of root.querySelectorAll('[data-history-row-item]')) observer.observe(element)
    return () => observer.disconnect()
  }, [rowKeys])
  // 목록이 새로 오면 모름(오류)이던 세션을 다시 센다(r1 리뷰 F) — 아래 요청 effect 보다 먼저 돈다.
  const listResult = api.list.kind === 'ready' ? api.list.result : null
  useEffect(() => {
    if (listResult !== null) retryUnknown()
  }, [listResult, retryUnknown])
  useEffect(() => {
    if (body.kind !== 'rows' || visible.rowKeys !== rowKeys) return
    for (const row of body.rows) if (visible.keys.has(countKey(row))) request(row)
  }, [body, visible, rowKeys, request])

  // --- 메뉴 ---
  const [menu, setMenu] = useState<{ key: SessionKey; x: number; y: number; opener: HTMLElement | null } | null>(null)
  const menuRow = menu === null || body.kind !== 'rows' ? undefined : body.rows.find((row) => sameRow(row, menu.key))
  const menuOpener = useRef<HTMLElement | null>(null)
  menuOpener.current = menu?.opener ?? null
  const closeMenu = useCallback(() => {
    restoreFocus(menuOpener.current)
    setMenu(null)
  }, [])
  /** ⋯ 로 연 같은 행의 메뉴를 ⋯ 로 다시 누르면 닫는다(토글 — r1 리뷰 B). 우클릭은 늘 그 자리에 연다. */
  const openMenu = (input: { key: SessionKey; x: number; y: number; opener: HTMLElement | null; toggle: boolean }): void => {
    if (input.toggle && menu !== null && menu.key.provider === input.key.provider && menu.key.id === input.key.id) return closeMenu()
    window.corral.activateWindow()
    setMenu({ key: input.key, x: input.x, y: input.y, opener: input.opener })
  }
  // 메뉴를 연 행이 목록에서 빠지면 메뉴를 닫는다(r1 리뷰 G) — 돌아와도 되살아나지 않는다.
  const menuGone = menu !== null && menuRow === undefined
  useEffect(() => {
    if (menuGone) closeMenu()
  }, [menuGone, closeMenu])
  const targetOf = (row: SessionHistoryRow) => worktreeTargetOf({ row, repos: scopeRepos, realpaths, activeWorktree: worktree })
  const runAction = (row: SessionHistoryRow, action: RowAction): void => {
    const key = { provider: row.provider, id: row.id }
    switch (action) {
      case 'resume':
        return actions.resume(key)
      case 'goto': {
        const paneId = openPaneOf({ panes, key })
        if (paneId !== null) onRevealPane(paneId)
        return
      }
      case 'worktree': {
        const target = targetOf(row)
        if (target.kind === 'ok') onActivateWorktree({ repoRoot: target.repoRoot, worktreePath: target.path })
        return
      }
      case 'copy-first':
        return actions.copyFromDetail({ key, pick: (detail) => detail.firstPrompt, label: '첫 프롬프트를', missing: '첫 프롬프트가 없습니다' })
      case 'copy-command':
        return actions.copyFromDetail({ key, pick: (detail) => detail.command, label: '재개 명령을', missing: '재개 명령을 만들지 못했습니다' })
      case 'copy-id':
        return actions.copy({ key, text: row.id, label: '세션 ID 를' })
      case 'copy-path':
        return actions.copy({ key, text: row.file, label: '기록 경로를' })
      case 'open-folder':
        return actions.openFolder(key)
      case 'reveal':
        return actions.reveal(key)
    }
  }
  const detailShown = api.selected !== null && selectedVisible

  return (
    <div className="history-view" data-history-view="" data-history-busy={busy ? '' : undefined}>
      <div className="explorer-section-head" data-history-head="">
        <span className="explorer-section-twistie" />
        <span className="explorer-section-title">세션</span>
        {busy ? (
          <span className="history-loading" data-history-loading="" role="status">
            불러오는 중…
          </span>
        ) : null}
        <div className="explorer-toolbar">
          <button type="button" className="explorer-tool" data-history-refresh="" title="새로고침" aria-label="새로고침" onClick={api.refresh}>
            <Codicon name="refresh" />
          </button>
        </div>
      </div>
      <div className="history-controls">
        <div className="history-scopes" role="radiogroup" aria-label="범위">
          {HISTORY_SCOPES.map((entry) => (
            <button key={entry.id} type="button" role="radio" aria-checked={api.scope === entry.id} className={`history-chip${api.scope === entry.id ? ' is-on' : ''}`} data-history-scope={entry.id} onClick={() => api.setScope(entry.id)}>
              {entry.title}
            </button>
          ))}
        </div>
        <input className="history-search" type="search" placeholder="제목·폴더·브랜치·모델·프롬프트 검색" aria-label="세션 검색" data-history-search="" value={api.query} onChange={(event) => api.setQuery(event.target.value)} />
        <div className="history-filters">
          {HISTORY_PROVIDERS.map((provider) => (
            <button key={provider} type="button" aria-pressed={api.agents[provider]} className={`history-chip${api.agents[provider] ? ' is-on' : ''}`} data-history-agent={provider} onClick={() => api.setAgent({ provider, on: !api.agents[provider] })}>
              {PROVIDER_LABEL[provider]}
            </button>
          ))}
          <label className="history-hide-empty">
            <input type="checkbox" data-history-hide-empty="" checked={api.hideEmpty} onChange={(event) => api.setHideEmpty(event.target.checked)} />
            빈 세션 숨기기
          </label>
        </div>
      </div>
      {unreadable > 0 ? (
        <div className="history-note is-warn" data-history-unreadable="">
          읽지 못한 기록 {unreadable}개
        </div>
      ) : null}
      <div ref={listRef} className="explorer-scroll history-list" data-history-list="">
        {body.kind === 'notice' ? (
          <div className="explorer-empty" data-history-empty="">
            {body.text}
          </div>
        ) : (
          body.rows.map((row) => {
            const key = countKey(row)
            const isSelected = api.selected !== null && sameRow(row, api.selected)
            const openPaneId = openPaneOf({ panes, key: row })
            const message = messages[key]
            return (
              <HistoryRowItem
                key={key}
                row={row}
                now={now}
                selected={isSelected}
                openPaneId={openPaneId}
                count={counts[key]}
                resumeBlock={resumeBlockOf({ workspaceId, resuming: actions.resuming(row) })}
                menuOpen={menu !== null && sameRow(row, menu.key)}
                message={message === undefined || (isSelected && detailShown) ? null : message}
                onSelect={() => api.select({ provider: row.provider, id: row.id })}
                onResume={() => actions.resume(row)}
                onGoto={() => {
                  if (openPaneId !== null) onRevealPane(openPaneId)
                }}
                onMenu={(input) => openMenu({ key: { provider: row.provider, id: row.id }, ...input })}
              />
            )
          })
        )}
      </div>
      {menu === null || menuRow === undefined ? null : (
        <ContextMenu<RowAction>
          x={menu.x}
          y={menu.y}
          entries={rowMenuEntries({ row: menuRow, open: openPaneOf({ panes, key: menuRow }) !== null, workspaceId, resuming: actions.resuming(menuRow), target: targetOf(menuRow) })}
          attrs={{ 'data-history-row-menu': countKey(menuRow) }}
          toggleSelector="[data-history-row-more]"
          onClose={closeMenu}
          onAction={(action) => runAction(menuRow, action)}
        />
      )}
      {!detailShown || api.selected === null ? null : (
        <HistoryDetailPane
          api={api}
          openPaneId={openPaneOf({ panes, key: api.selected })}
          workspaceId={workspaceId}
          elsewhere={elsewhere}
          onRevealPane={onRevealPane}
          actions={actions}
          message={messages[countKey(api.selected)] ?? null}
        />
      )}
    </div>
  )
}

/** 메시지 수 칸 — 아직 모르면 0 을 그리지 않는다(C6ⓕ). */
function countLabel(count: MessageCount | undefined): { text: string; state: string; title: string | undefined } {
  if (count === undefined) return { text: '메시지 …', state: 'none', title: '메시지 수를 세는 중입니다' }
  // 다시 세는 동안은 직전에 센 실제 값을 그대로 보인다(r2 K4) — 처음 세는 중이면 「…」.
  if (count.state === 'loading') return { text: count.previous === null ? '메시지 …' : `메시지 ${count.previous}개`, state: 'loading', title: '메시지 수를 세는 중입니다' }
  if (count.state === 'unknown') return { text: '메시지 ?', state: 'unknown', title: '메시지 수를 세지 못했습니다 — 새로고침하면 다시 셉니다' }
  return { text: `메시지 ${count.count}개`, state: 'ok', title: undefined }
}

type RowItemProps = {
  row: SessionHistoryRow
  now: number
  selected: boolean
  openPaneId: string | null
  count: MessageCount | undefined
  /** 재개를 막는 사유(활성 worktree 없음·진행 중) — 열린 세션이면 쓰지 않는다. */
  resumeBlock: string | null
  menuOpen: boolean
  message: string | null
  onSelect: () => void
  onResume: () => void
  onGoto: () => void
  onMenu: (input: { x: number; y: number; opener: HTMLElement | null; toggle: boolean }) => void
}

/**
 * 한 행 — 선택 단추(`data-history-row`)와 동작 단추(▶·⋯)는 형제다(C2ⓒ). 동작 단추는 hover·행 안 포커스·그 행 메뉴가 열린 동안만
 * 그린다 — 숨은 동안은 Tab 순서·클릭 대상에서도 빠지고(C2ⓐ), 키보드로 행 단추에 오면 나타나 다음 Tab 이 ▶ 로 간다.
 */
function HistoryRowItem({ row, now, selected, openPaneId, count, resumeBlock, menuOpen, message, onSelect, onResume, onGoto, onMenu }: RowItemProps): React.JSX.Element {
  const [pointer, setPointer] = useState(false)
  const [focusWithin, setFocusWithin] = useState(false)
  const hot = pointer || focusWithin || menuOpen
  const key = countKey(row)
  const counted = countLabel(count)
  const open = openPaneId !== null
  return (
    <div
      className={`history-row-item${selected ? ' is-selected' : ''}${hot ? ' is-hot' : ''}`}
      data-history-row-item={key}
      data-history-row-hot={hot ? '' : undefined}
      onMouseEnter={() => setPointer(true)}
      onMouseLeave={() => setPointer(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setFocusWithin(false)
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        const opener = event.currentTarget.querySelector<HTMLElement>('[data-history-row]')
        onMenu({ x: event.clientX, y: event.clientY, opener, toggle: false })
      }}
    >
      <button type="button" className={`history-row${selected ? ' is-selected' : ''}`} data-history-row={key} aria-pressed={selected} onClick={onSelect}>
        <span className="history-row-line">
          <span className="history-row-title">{row.title ?? '(제목 없음)'}</span>
          <span className="history-row-time">{timeLabel(row.lastActivityAt, now)}</span>
        </span>
        {row.lastTurn === null ? null : (
          <span className="history-row-turn" data-history-row-turn={row.lastTurn.role}>
            <span className="history-row-turn-role">{row.lastTurn.role === 'prompt' ? '사람' : '응답'}</span> {row.lastTurn.text}
          </span>
        )}
        <span className="history-row-line is-second">
          <span className={`history-row-cwd${row.cwdExists ? '' : ' is-missing'}`} title={row.cwd ?? undefined}>
            {row.cwd ?? '(폴더 모름)'}
          </span>
          {open ? (
            <span className="history-badge is-open" data-history-open="">
              열림
            </span>
          ) : null}
          <span className="history-badge">{PROVIDER_LABEL[row.provider]}</span>
        </span>
        <span className="history-row-line is-meta">
          {row.model === null ? null : (
            <span className="history-row-model" data-history-row-model="" title={row.model}>
              {row.model}
            </span>
          )}
          <span className="history-row-count" data-history-row-count={counted.state} title={counted.title}>
            {counted.text}
          </span>
        </span>
      </button>
      <div className="history-row-actions" data-history-row-actions="" hidden={!hot}>
        {open ? (
          <button type="button" className="history-row-act" data-history-row-goto="" title="탭으로 이동" aria-label="탭으로 이동" onClick={onGoto}>
            <Codicon name="go-to-file" />
          </button>
        ) : (
          <button type="button" className="history-row-act" data-history-row-resume="" title={resumeBlock ?? '재개'} aria-label="재개" disabled={resumeBlock !== null} onClick={onResume}>
            <Codicon name="play" />
          </button>
        )}
        <button
          type="button"
          className="history-row-act"
          data-history-row-more=""
          title="더보기"
          aria-label="세션 동작 더보기"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            onMenu({ x: rect.left, y: rect.bottom, opener: event.currentTarget, toggle: true })
          }}
        >
          <Codicon name="ellipsis" />
        </button>
      </div>
      {message === null ? null : (
        <div className="history-note history-row-message" data-history-row-message="">
          {message}
        </div>
      )}
    </div>
  )
}

type DetailActions = { openPaneId: string | null; workspaceId: string | null; elsewhere: string | null; onRevealPane: (paneId: string) => void; actions: SessionActions; message: string | null }

function HistoryDetailPane({ api, ...actions }: { api: SessionHistoryApi } & DetailActions): React.JSX.Element {
  const state = api.detail
  return (
    <div className="history-detail" data-history-detail="">
      {state.kind === 'none' ? null : state.kind === 'loading' ? (
        <div className="explorer-empty" data-history-detail-empty="">
          세션 상세를 불러오는 중…
        </div>
      ) : state.result.kind === 'error' ? (
        <div className="explorer-empty" data-history-detail-empty="">
          {state.result.message}
        </div>
      ) : (
        <DetailBody key={`${state.key.provider}:${state.key.id}`} detail={state.result.detail} {...actions} />
      )}
    </div>
  )
}

function DetailBody({ detail, openPaneId, workspaceId, elsewhere, onRevealPane, actions, message }: { detail: SessionHistoryDetail } & DetailActions): React.JSX.Element {
  const key = { provider: detail.provider, id: detail.id }
  const resuming = actions.resuming(key)
  const resumeBlocked = detail.resume.disabled ?? (workspaceId === null ? NO_WORKSPACE_NOTE : null)
  const folderNote = detail.provider === 'codex' && detail.resume.fallback && resumeBlocked === null ? CODEX_FOLDER_NOTE : null
  const resume = (): void => {
    if (resumeBlocked !== null) return
    actions.resume(key)
  }
  return (
    <div className="history-detail-body">
      <div className="history-detail-meta">
        <span data-history-detail-id="">
          {PROVIDER_LABEL[detail.provider]} · {detail.id}
        </span>
        <span data-history-count="">메시지 {detail.messageCount}개</span>
      </div>
      <div className="history-detail-cwd" data-history-cwd="">
        {detail.resume.fallback ? `원래 폴더 없음 — ${detail.resume.cwd} 에서 재개` : detail.cwd}
      </div>
      <code className="history-command" data-history-command="">
        {detail.command}
      </code>
      <div className="history-actions">
        {openPaneId !== null ? (
          <button type="button" className="history-action is-primary" data-history-goto="" onClick={() => onRevealPane(openPaneId)}>
            탭으로 이동
          </button>
        ) : (
          <button type="button" className="history-action is-primary" data-history-resume="" disabled={resumeBlocked !== null || resuming} onClick={resume}>
            재개
          </button>
        )}
        <button type="button" className="history-action" data-history-copy-command="" onClick={() => actions.copy({ key, text: detail.command, label: '재개 명령을' })}>
          명령 복사
        </button>
        <button type="button" className="history-action" data-history-copy-id="" onClick={() => actions.copy({ key, text: detail.id, label: '세션 ID 를' })}>
          ID 복사
        </button>
        <button type="button" className="history-action" data-history-copy-path="" onClick={() => actions.copy({ key, text: detail.file, label: '기록 경로를' })}>
          기록 경로 복사
        </button>
        <button type="button" className="history-action" data-history-reveal="" onClick={() => actions.reveal(key)}>
          Finder 에서 보기
        </button>
      </div>
      {resumeBlocked !== null && openPaneId === null ? (
        <div className="history-note" data-history-blocked="">
          {resumeBlocked}
        </div>
      ) : null}
      {folderNote !== null && openPaneId === null ? (
        <div className="history-note" data-history-codex-folder="">
          {folderNote}
        </div>
      ) : null}
      {elsewhere !== null && openPaneId === null && resumeBlocked === null ? (
        <div className="history-note" data-history-elsewhere="">
          {elsewhere}
        </div>
      ) : null}
      {message !== null ? (
        <div className="history-note" data-history-message="">
          {message}
        </div>
      ) : null}
      <div className="history-detail-label">첫 프롬프트</div>
      <pre className="history-first" data-history-first="">
        {detail.firstPrompt ?? '(사람 프롬프트 없음)'}
      </pre>
      <div className="history-detail-label">최근 턴</div>
      <ol className="history-turns" data-history-turns="">
        {detail.recent.map((turn, index) => (
          <li key={index} className={`history-turn is-${turn.role}`} data-history-turn={turn.role}>
            <span className="history-turn-role">{turn.role === 'prompt' ? '사람' : '응답'}</span>
            <span className="history-turn-text">{turn.text}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
