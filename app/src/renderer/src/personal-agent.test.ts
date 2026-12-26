// CORR-47 — 개인 에이전트 순수 함수: 대화 행(C1)·점(C4)·끝난 대화 행(C9)·사유 문구(C1·C3) · 레포 쪽 그대로(C8①②).
import { describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../shared/agent-state.js'
import { buildAgentRows, livePaneIdsOf, retainedByWorktree } from '../../shared/sidebar-agents.js'
import { inboxRows } from '../../shared/inbox.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type AgentStatus, type AgentTransition, type AppState, type BlockedReason, type PaneRow, type RetainedAgentRow, type TabRow } from '../../shared/types.js'
import { paneFactsOf } from './notify-events.js'
import { ledgerInputOf, observationsOf } from './unread.js'
import { agentRetainedRows, agentToolNotice, chatDot, chatRows, insideHome, openRejectionNotice, quietChatPanes, visiblePane } from './personal-agent.js'
import { BLOCKED_GRACE_MS, inBlockedGrace } from './agent-talk.js'

const HOME = '/Users/Shared/c47t/agents/default'

function pane(input: { paneId: string; tabId: string; workspaceId?: string; status?: AgentStatus; reason?: BlockedReason | null; focused?: boolean; questions?: boolean; cwd?: string | null }): PaneRow {
  const state = emptyAgentState(1)
  return {
    paneId: input.paneId,
    tabId: input.tabId,
    workspaceId: input.workspaceId ?? 'wa',
    title: '',
    agent: 'claude',
    agentStatus: input.status ?? 'idle',
    agentState: { ...state, blockedReason: input.reason ?? null },
    cwd: input.cwd ?? HOME,
    stableCwd: input.cwd ?? HOME,
    focused: input.focused ?? false,
    agentSession: null,
    digest: { ...EMPTY_SESSION_DIGEST, pendingQuestions: input.questions === true ? [{ question: 'q?', header: null, options: [], multiSelect: false }] : null },
  }
}

function tab(input: { tabId: string; order: number; panes: PaneRow[]; workspaceId?: string }): TabRow {
  return { tabId: input.tabId, workspaceId: input.workspaceId ?? 'wa', label: '', number: input.order + 1, order: input.order, agentStatus: 'idle', focused: false, panes: input.panes, digest: EMPTY_SESSION_DIGEST }
}

function agent(tabs: TabRow[] | null, tool: AgentHomeRow['tool'] = { kind: 'ok', tool: 'claude' }): AgentHomeRow {
  return { agentId: 'default', name: null, home: HOME, tool, workspace: tabs === null ? null : { workspaceId: 'wa', label: 'default', number: 9, agentStatus: 'idle', focused: false, tabs } }
}

function retained(input: { paneId: string; workspaceId: string; cwd: string | null }): RetainedAgentRow {
  return { paneId: input.paneId, tabId: `t-${input.paneId}`, workspaceId: input.workspaceId, title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(1), cwd: input.cwd, retainedAt: 1 }
}

describe('C1 대화 행', () => {
  it('탭마다 1행, herdr 탭 순서(order) — 보일 pane 은 focused, 없으면 첫 pane', () => {
    const rows = chatRows(
      agent([
        tab({ tabId: 't2', order: 1, panes: [pane({ paneId: 'p2a', tabId: 't2' }), pane({ paneId: 'p2b', tabId: 't2', focused: true })] }),
        tab({ tabId: 't1', order: 0, panes: [pane({ paneId: 'p1a', tabId: 't1' }), pane({ paneId: 'p1b', tabId: 't1' })] }),
      ]).workspace,
    )
    expect(rows.map((row) => [row.tabId, row.paneId, row.title])).toEqual([
      ['t1', 'p1a', '대화 1'],
      ['t2', 'p2b', '대화 2'],
    ])
  })
  it('workspace 가 null 이거나 탭 0 이면 빈 목록(빈 상태)', () => {
    expect(chatRows(null)).toEqual([])
    expect(chatRows(agent([]).workspace)).toEqual([])
  })
  it('pane 0 탭은 보일 pane 없음', () => {
    expect(visiblePane(tab({ tabId: 't', order: 0, panes: [] }))).toBeNull()
  })
  it('실행 도구 사유 — unsupported·broken 만', () => {
    expect(agentToolNotice(agent(null))).toBeNull()
    expect(agentToolNotice(agent(null, { kind: 'missing' }))).toBeNull()
    expect(agentToolNotice(agent(null, { kind: 'unsupported', value: 'codex' }))).toContain('codex')
    expect(agentToolNotice(agent(null, { kind: 'broken', reason: 'JSON 아님' }))).toContain('JSON 아님')
  })
})

describe('C4 행 상태 점 — herdr 값 그대로(안 읽음 장부 없음)', () => {
  const dotOf = (input: Parameters<typeof pane>[0]) => chatDot(pane(input))
  it('working → 작업중 · done → 완료 · blocked+질문 → 입력 대기 · blocked(unknown) → 막힘 · unknown → 상태 모름', () => {
    expect(dotOf({ paneId: 'a', tabId: 't', status: 'working' })).toBe('working')
    expect(dotOf({ paneId: 'a', tabId: 't', status: 'done' })).toBe('done')
    expect(dotOf({ paneId: 'a', tabId: 't', status: 'blocked', reason: 'question' })).toBe('waiting')
    expect(dotOf({ paneId: 'a', tabId: 't', status: 'blocked', reason: 'unknown', questions: true })).toBe('waiting')
    expect(dotOf({ paneId: 'a', tabId: 't', status: 'blocked', reason: 'unknown' })).toBe('blocked')
    expect(dotOf({ paneId: 'a', tabId: 't', status: 'unknown' })).toBe('unverifiable')
  })
})

describe('C9 끝난 대화 행', () => {
  const rows = [
    retained({ paneId: 'r-ws', workspaceId: 'wa', cwd: '/tmp/elsewhere' }),
    retained({ paneId: 'r-home', workspaceId: 'w-old', cwd: HOME }),
    retained({ paneId: 'r-sub', workspaceId: 'w-old', cwd: `${HOME}/memory` }),
    retained({ paneId: 'r-private', workspaceId: 'w-old', cwd: '/private/tmp/c47t/agents/default' }),
    retained({ paneId: 'r-repo', workspaceId: 'w1', cwd: '/Users/Shared/c47t/repo' }),
    retained({ paneId: 'r-sibling', workspaceId: 'w1', cwd: `${HOME}-other` }),
    retained({ paneId: 'r-null', workspaceId: 'w1', cwd: null }),
  ]
  it('지금 에이전트 workspace 이거나 cwd 가 집 안인 행만 — 그 밖 0행', () => {
    expect(agentRetainedRows({ agent: agent([]), retained: rows }).map((row) => row.paneId)).toEqual(['r-ws', 'r-home', 'r-sub'])
  })
  it('workspace 가 없으면 cwd 만으로 가른다 · 에이전트가 없으면 0행', () => {
    expect(agentRetainedRows({ agent: agent(null), retained: rows }).map((row) => row.paneId)).toEqual(['r-home', 'r-sub'])
    expect(agentRetainedRows({ agent: null, retained: rows })).toEqual([])
  })
  it('/private 실경로 표기를 같은 경로로 본다', () => {
    expect(insideHome({ cwd: '/private/tmp/x/agents/default', home: '/tmp/x/agents/default' })).toBe(true)
    expect(insideHome({ cwd: '/tmp/x/agents/default-2', home: '/tmp/x/agents/default' })).toBe(false)
  })
})

describe('C3 거절 안내', () => {
  it('not_ready 는 「잠시 뒤 다시」 뜻', () => {
    expect(openRejectionNotice({ reason: 'not_ready', message: '' })).toContain('잠시 뒤 다시')
  })
  it('사유마다 문구가 있다', () => {
    for (const reason of ['no_session', 'unsupported_tool', 'broken_agent_json', 'home_failed', 'launch_failed', 'not_allowed'] as const) expect(openRejectionNotice({ reason, message: 'm' }).length).toBeGreaterThan(0)
  })
})

describe('C8 레포 쪽 그대로', () => {
  const repoPane = pane({ paneId: 'p1', tabId: 't1', workspaceId: 'w1', status: 'done', cwd: '/Users/Shared/c47t/repo' })
  const repos: AppState['repos'] = [
    {
      root: '/Users/Shared/c47t/repo',
      name: 'repo',
      error: null,
      worktrees: [
        {
          path: '/Users/Shared/c47t/repo', parentPath: null, branch: 'main', isLinked: false, head: null, repoName: 'repo', openWorkspaceId: 'w1', displayName: null, comment: null,
          gitStatus: { branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null },
          workspace: { workspaceId: 'w1', label: 'main', number: 1, agentStatus: 'done', focused: true, tabs: [tab({ tabId: 't1', order: 0, panes: [repoPane], workspaceId: 'w1' })] },
        },
      ],
    },
  ]
  const agentHomes = [agent([tab({ tabId: 'ta', order: 0, panes: [pane({ paneId: 'pa-done', tabId: 'ta', status: 'done' })] }), tab({ tabId: 'tb', order: 1, panes: [pane({ paneId: 'pa-blocked', tabId: 'tb', status: 'blocked', reason: 'question' })] })])]
  const AGENT_PANES = ['pa-done', 'pa-blocked']
  const state = { repos, agentHomes, retainedAgents: [], integrations: [], orchestrationLineage: { state: 'ready' as const, entries: [] }, home: '/Users/Shared/c47t' }

  it('① 안 읽음 장부 입력·알림 사실·받은 함 행에 에이전트 pane 0', () => {
    const ledger = ledgerInputOf(state)
    expect(ledger.panes.map((row) => row.paneId)).toEqual(['p1'])
    expect(observationsOf(state).some((row) => AGENT_PANES.includes(row.paneId))).toBe(false)
    expect([...paneFactsOf(state).keys()].some((id) => AGENT_PANES.includes(id))).toBe(false)
    const inbox = inboxRows({ state, unread: new Map(AGENT_PANES.map((id) => [id, { at: 1 }])) })
    expect(inbox.some((row) => AGENT_PANES.includes(row.paneId))).toBe(false)
  })
  it('② 레포 섹션 행(buildAgentRows)은 agentHomes 유무와 무관하게 같다', () => {
    const rowsOf = (input: { repos: AppState['repos']; retainedAgents: RetainedAgentRow[] }) =>
      input.repos.flatMap((repo) =>
        repo.worktrees.map((worktree) =>
          buildAgentRows({
            tabs: worktree.workspace?.tabs ?? [],
            retained: retainedByWorktree({ repos: input.repos, retained: input.retainedAgents }).get(worktree.path) ?? [],
            lineage: { state: 'ready', entries: [] },
            livePaneIds: livePaneIdsOf(input.repos),
            integrations: [],
            home: '/Users/Shared/c47t',
            unreadPanes: new Set(),
          }),
        ),
      )
    const retainedAgents = [retained({ paneId: 'r-home', workspaceId: 'wa', cwd: HOME })]
    const without = rowsOf({ repos, retainedAgents })
    const withAgents = rowsOf({ ...{ ...state, agentHomes }, repos, retainedAgents })
    expect(JSON.stringify(withAgents)).toBe(JSON.stringify(without))
    expect(JSON.stringify(without)).not.toContain('pa-done')
    expect(JSON.stringify(without)).not.toContain('r-home')
  })
})

// CORR-52 — 대화 닫기에서 묻지 않을 pane(T1) · 행 점 막힘 유예 재료(T3).
describe('CORR-52 T1 quietChatPanes — 누른 순간의 발행으로 고른다', () => {
  it('idle·done·unknown 은 묻지 않음, working·blocked(사유 무관)은 묻는다, 에이전트 없는 pane 은 묻는 쪽', () => {
    const at = (status: AgentStatus, reason: BlockedReason | null = null) => tab({ tabId: 't', order: 0, panes: [pane({ paneId: 'p', tabId: 't', status, reason })] })
    const quiet: AgentStatus[] = ['idle', 'done', 'unknown']
    for (const status of quiet) expect(quietChatPanes(at(status))).toEqual(['p'])
    expect(quietChatPanes(at('working'))).toEqual([])
    const reasons: (BlockedReason | null)[] = ['question', 'permission', 'trust', 'unknown', null]
    for (const reason of reasons) expect(quietChatPanes(at('blocked', reason))).toEqual([])
    const shell = { ...pane({ paneId: 's', tabId: 't', status: 'unknown' }), agent: null }
    expect(quietChatPanes(tab({ tabId: 't', order: 0, panes: [pane({ paneId: 'p', tabId: 't', status: 'idle' }), shell] }))).toEqual(['p'])
  })
  it('r1 R1-08·r2 R2-03 대화가 막 띄운 claude(단독 pane·unknown·이력 빔)는 agent 가 아직 null 이어도 묻지 않음', () => {
    const booting = { ...pane({ paneId: 'p', tabId: 't', status: 'unknown' }), agent: null }
    expect(quietChatPanes(tab({ tabId: 't', order: 0, panes: [booting] }))).toEqual(['p'])
    expect(quietChatPanes(tab({ tabId: 't', order: 0, panes: [{ ...booting, agentStatus: 'working' }] }))).toEqual([])
  })
  it('r2 R2-03 반대 — 셸이 첫 pane 인 쪼갠 탭 · claude 가 끝나 셸로 남은 단독 pane(이력 있음)은 묻는 쪽', () => {
    const shell = { ...pane({ paneId: 's', tabId: 't', status: 'unknown' }), agent: null }
    expect(quietChatPanes(tab({ tabId: 't', order: 0, panes: [shell, pane({ paneId: 'p', tabId: 't', status: 'idle' })] }))).toEqual(['p'])
    const history: AgentTransition[] = [{ status: 'idle', observedAt: 1, observedVia: 'snapshot' }]
    const exited = { ...shell, agentState: { ...shell.agentState, history } }
    expect(quietChatPanes(tab({ tabId: 't', order: 0, panes: [exited] }))).toEqual([])
  })
})

describe('CORR-52 T3 chatRows grace — 공유 판정은 그대로, 막힘일 때만 유예 재료', () => {
  const blocked = (input: { observedAt: number; before: AgentStatus | null; reason?: BlockedReason | null }): PaneRow => {
    const base = pane({ paneId: 'p', tabId: 't', status: 'blocked', reason: input.reason ?? 'unknown' })
    return { ...base, agentState: { ...base.agentState, observedAt: input.observedAt, history: input.before === null ? [] : [{ status: input.before, observedAt: input.observedAt - 5000, observedVia: 'snapshot' }] } }
  }
  const rowOf = (paneRow: PaneRow) => chatRows(agent([tab({ tabId: 't', order: 0, panes: [paneRow] })]).workspace)[0]
  it('막힘(사유 없음) — dot 은 공유 판정 그대로 「막힘」, grace = 그 발행 시각 + 유예 · 막히기 전 점', () => {
    expect(rowOf(blocked({ observedAt: 5000, before: 'working' }))).toMatchObject({ dot: 'blocked', grace: { until: 5000 + BLOCKED_GRACE_MS, dot: 'working' } })
    expect(rowOf(blocked({ observedAt: 5000, before: 'idle' }))?.grace?.dot).toBe('idle')
  })
  it('r1 R1-03 이력이 빈 pane(처음 본 pane·앱 재기동 뒤)은 숨길 그 전 점이 없다 — 유예 재료 없음(지금 점 「막힘」)', () => {
    expect(rowOf(blocked({ observedAt: 5000, before: null }))).toMatchObject({ dot: 'blocked', grace: null })
  })
  it('r1 R1-04 유예 상한 — 남은 시간이 유예 값보다 길면(발행 시각이 미래·시계가 뒤로) 유예가 아니다', () => {
    const end = 10_000 + BLOCKED_GRACE_MS
    expect(inBlockedGrace({ end, now: 10_000 })).toBe(true)
    expect(inBlockedGrace({ end, now: end - 1 })).toBe(true)
    expect(inBlockedGrace({ end, now: end })).toBe(false)
    expect(inBlockedGrace({ end, now: 10_000 - 1 })).toBe(false)
    expect(inBlockedGrace({ end: null, now: 10_000 })).toBe(false)
  })
  it('사유(질문·권한)가 오면 「입력 대기」 — 유예 재료 없음 · 막힘이 아니면 없음', () => {
    expect(rowOf(blocked({ observedAt: 5000, before: 'working', reason: 'question' }))).toMatchObject({ dot: 'waiting', grace: null })
    expect(rowOf(pane({ paneId: 'p', tabId: 't', status: 'working' }))?.grace).toBeNull()
  })
})
