// 개인 에이전트 고정 상태 (CORR-73) — 맥 시험과 폰 통합 시험이 같이 쓴다. CORR-72 프로필 고정 상태(`profiles-fixture.ts`) 위에 에이전트 집을 얹는다.
// 경로·이름은 가짜다. 에이전트 이름은 일반어 「비서」·「메모」·「정리」·「기록」·「여분」, 프로필은 「개인」·「회사」·「여분」.
//
// 에이전트(목록 순서 그대로):
//   default 「비서」 — 프로필 지정 없음(모든 프로필). 대화 탭 넷 + 끝난 대화 1:
//       탭 order 1 = `ag-q`(질문 대기 — S9) · order 0 = `ag-i`(한가, 제목에 집·홈 경로 — 가림) · order 2 = 쪼갠 탭(보일 pane 이 셸 `ag-ss`, 안 보이는 claude `ag-sc`) ·
//       order 3 = 막 연 대화(`ag-n` — 감지 전, agent null). 보존 행 `ag-gone`(집 안 cwd — S8).
//   memo 「메모」 — 「회사」 지정, 그룹 「묶음 C」(멤버 b4 가 폰 목록에 없다 — S5). workspace 없음(대화 0 — S7).
//   tidy 「정리」 — 「회사」 지정, 그룹 「묶음 B」(멤버가 폰 목록에 있다 — S4). 대화 1(작업 중, 세션 없음).
//   note 「기록」 — 「회사」 지정, 그룹 「묶음 D」(레포 멤버 없음 — 에이전트만 있는 그룹, S5). workspace 없음.
//   side 「여분」 — 「여분」 지정, 그룹 「묶음 E」 — 「여분」 에는 보이는 레포가 0 이다(S6 — 그룹 줄 없이 섹션). 대화 1(한가).
import { emptyAgentState } from '../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type AgentSessionRef, type PaneRow, type RetainedAgentRow, type TabRow, type UiPrefs, type WorkspaceRow } from '../../shared/types.js'
import { FIXTURE_NOW, fixturePane } from './list-fixture.js'
import type { ListState } from './list.js'
import { profilesPrefs, profilesState } from './profiles-fixture.js'

export const AGENT_ROOT = '/fx-home/agents'
export const homeOf = (agentId: string): string => `${AGENT_ROOT}/${agentId}`

const at = (secondsAgo: number): number => FIXTURE_NOW - secondsAgo * 1000

export const sessionOf = (id: string): AgentSessionRef => ({ kind: 'id', agent: 'claude', source: 'herdr', id: `fx-${id}` })

function tab(input: { workspaceId: string; tabId: string; order: number; panes: PaneRow[] }): TabRow {
  return {
    tabId: input.tabId,
    workspaceId: input.workspaceId,
    label: '',
    number: input.order + 1,
    order: input.order,
    agentStatus: input.panes[0]?.agentStatus ?? 'unknown',
    focused: false,
    panes: input.panes.map((pane) => ({ ...pane, tabId: input.tabId, workspaceId: input.workspaceId })),
    digest: EMPTY_SESSION_DIGEST,
  }
}

function workspace(input: { workspaceId: string; tabs: { order: number; panes: PaneRow[] }[] }): WorkspaceRow {
  return {
    workspaceId: input.workspaceId,
    label: 'agent',
    number: 1,
    agentStatus: 'idle',
    focused: false,
    tabs: input.tabs.map((entry, index) => tab({ workspaceId: input.workspaceId, tabId: `${input.workspaceId}-t${index}`, ...entry })),
  }
}

function agent(input: { agentId: string; name: string; workspace: WorkspaceRow | null }): AgentHomeRow {
  return { agentId: input.agentId, name: input.name, home: homeOf(input.agentId), tool: { kind: 'ok', tool: 'claude' }, workspace: input.workspace }
}

/** 에이전트 집 행 — 위 머리 주석의 다섯. */
export function fixtureAgents(): AgentHomeRow[] {
  const home = homeOf('default')
  const question = fixturePane('ag-q', 'claude', {
    agentSession: sessionOf('q'),
    cwd: home,
    agentStatus: 'blocked',
    agentState: { blockedReason: 'question', observedAt: at(20) },
    digest: { providerTitle: '자리 고르기', pendingQuestions: [{ question: '어느 자리에 앉을까요?', header: '자리', options: [], multiSelect: false }], pendingQuestionsAt: at(20) },
  })
  const idle = fixturePane('ag-i', 'claude', {
    agentSession: sessionOf('i'),
    cwd: home,
    agentStatus: 'idle',
    digest: { firstPrompt: `${home}/notes/today.md 와 /fx-home/other/plan.md 정리해 줘`, lastPrompt: `${home}/notes/today.md 정리`, lastActivityAt: at(300) },
  })
  const splitShell = fixturePane('ag-ss', null, { cwd: home, agentStatus: 'unknown', title: 'zsh', focused: true })
  const splitClaude = fixturePane('ag-sc', 'claude', { agentSession: sessionOf('sc'), cwd: home, agentStatus: 'idle', digest: { providerTitle: '쪼갠 탭 claude' } })
  const fresh = fixturePane('ag-n', null, { cwd: home, agentStatus: 'unknown' })
  const tidy = fixturePane('ag-t', 'claude', { agentSession: null, cwd: homeOf('tidy'), agentStatus: 'working', agentState: { observedAt: at(3) }, digest: { lastPrompt: '목록 정리' } })
  const side = fixturePane('ag-e', 'claude', { agentSession: sessionOf('e'), cwd: homeOf('side'), agentStatus: 'idle', digest: { providerTitle: '여분 대화' } })
  return [
    agent({
      agentId: 'default',
      name: '비서',
      workspace: workspace({
        workspaceId: 'ws-default',
        tabs: [
          { order: 1, panes: [question] },
          { order: 0, panes: [idle] },
          { order: 2, panes: [splitClaude, splitShell] },
          { order: 3, panes: [fresh] },
        ],
      }),
    }),
    agent({ agentId: 'memo', name: '메모', workspace: null }),
    agent({ agentId: 'tidy', name: '정리', workspace: workspace({ workspaceId: 'ws-tidy', tabs: [{ order: 0, panes: [tidy] }] }) }),
    agent({ agentId: 'note', name: '기록', workspace: null }),
    agent({ agentId: 'side', name: '여분', workspace: workspace({ workspaceId: 'ws-side', tabs: [{ order: 0, panes: [side] }] }) }),
  ]
}

/** 「비서」 의 끝난 대화 — 집 안 cwd(데스크톱 에이전트 섹션의 「끝난 대화」 행). */
export function fixtureRetained(): RetainedAgentRow {
  const home = homeOf('default')
  return { paneId: 'ag-gone', tabId: 't-ag-gone', workspaceId: 'ws-gone', title: '끝난 대화', agent: 'claude', agentStatus: 'done', agentState: { ...emptyAgentState(at(900)), enteredDoneAt: at(900) }, cwd: home, retainedAt: at(900), agentSession: sessionOf('gone') }
}

/** CORR-72 프로필 상태 + 에이전트 집 + 끝난 대화. `agentHomes` 를 바꾸려면 덮어 쓴다. */
export function agentsState(input: { agentHomes?: AgentHomeRow[] } = {}): ListState {
  const base = profilesState()
  return { ...base, retainedAgents: [...base.retainedAgents, fixtureRetained()], agentHomes: input.agentHomes ?? fixtureAgents() }
}

/** CORR-72 프로필 칸 + 「여분」 프로필 + 에이전트 지정·그룹 소속. `active` = 맥 활성 프로필. */
export function agentsPrefs(input: { active: 'home' | 'work' }): Partial<UiPrefs> {
  const base = profilesPrefs(input)
  return {
    ...base,
    userProfiles: [...(base.userProfiles ?? []), { id: 'side', name: '여분' }],
    repoGroupList: [...(base.repoGroupList ?? []), { id: 'gd', profileId: 'work', name: '묶음 D' }, { id: 'ge', profileId: 'side', name: '묶음 E' }],
    userProfileAgents: { memo: 'work', tidy: 'work', note: 'work', side: 'side' },
    repoGroupAgents: { memo: 'gc', tidy: 'gb', note: 'gd', side: 'ge' },
  }
}
