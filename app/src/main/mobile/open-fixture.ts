// 폰에서 열기 고정 상태 (CORR-74) — 맥 시험과 폰 통합 시험이 같이 쓴다. 경로·이름은 가짜다. 프로필은 「개인」·「회사」, 에이전트는 CORR-73 고정 상태(「비서」 등).
//
// 레포(수동 순서 그대로) — 개인 = r1, 회사 = r2·r3(그룹 「묶음 A」 = r3·r2):
//   r1 「repo-one」   주 체크아웃: claude 세션 `o1-c`(한가) · linked `feat`: workspace 있음, 셸만(세션 없음 — S5 「세션 없고 workspace 있음」)
//   r2 「repo-two」   AI 세션 0 인 레포 — 주 체크아웃 workspace 없음 · linked `side` workspace 없음(S5 「workspace 없음 주·linked」)
//   r3 「repo-three」 주 체크아웃: codex 세션 `o3-x`(작업 중) · linked `trust`: claude `o3-t` 신뢰 창(막힘·사유 trust·질문 없음 — S7) ·
//                     linked `trust/sub`(`trust` 의 하위 워크트리 — 데스크톱 중첩 카드 순서) workspace 없음
// 에이전트 집 = CORR-73 `fixtureAgents()` — 「비서」 대화 `ag-i`(한가)·`ag-q`(질문)·쪼갠 탭 `ag-sc`/`ag-ss`·감지 전 `ag-n`, 「정리」 `ag-t`(작업 중) 등.
import type { AgentHomeRow, RepoRow, UiPrefs } from '../../shared/types.js'
import { fixtureAgents, fixtureRetained } from './agents-fixture.js'
import { FIXTURE_NOW, fixturePane, fixtureWorktree, liveLink } from './list-fixture.js'
import type { ListInput, ListState } from './list.js'

const at = (secondsAgo: number): number => FIXTURE_NOW - secondsAgo * 1000

export const OPEN_REPOS = ['r1', 'r2', 'r3'] as const
export const openRoot = (key: string): string => `/fx/open/${key}`

function shell(id: string) {
  return fixturePane(id, null, { title: 'zsh', agentStatus: 'unknown' })
}

export function openRepos(): RepoRow[] {
  const r1 = openRoot('r1')
  const r2 = openRoot('r2')
  const r3 = openRoot('r3')
  return [
    {
      root: r1,
      name: 'repo-one',
      error: null,
      worktrees: [
        fixtureWorktree({ path: r1, branch: 'main', repoName: 'repo-one', isLinked: false, panes: [fixturePane('o1-c', 'claude', { agentStatus: 'idle', agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 'fx-o1' }, digest: { providerTitle: '하나 대화' } })] }),
        fixtureWorktree({ path: `${r1}/.wt/feat`, branch: 'feat', repoName: 'repo-one', panes: [shell('o1-s')] }),
      ],
    },
    {
      root: r2,
      name: 'repo-two',
      error: null,
      worktrees: [fixtureWorktree({ path: r2, branch: 'main', repoName: 'repo-two', isLinked: false, panes: null }), fixtureWorktree({ path: `${r2}/.wt/side`, branch: 'side', repoName: 'repo-two', panes: null })],
    },
    {
      root: r3,
      name: 'repo-three',
      error: null,
      worktrees: [
        fixtureWorktree({ path: r3, branch: 'main', repoName: 'repo-three', isLinked: false, panes: [fixturePane('o3-x', 'codex', { agentStatus: 'working', agentState: { observedAt: at(5) }, digest: { lastPrompt: '셋 작업' } })] }),
        fixtureWorktree({
          path: `${r3}/.wt/trust`,
          branch: 'trust',
          repoName: 'repo-three',
          panes: [fixturePane('o3-t', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'trust', observedAt: at(2) } })],
        }),
        fixtureWorktree({ path: `${r3}/.wt/trust-sub`, branch: 'trust-sub', repoName: 'repo-three', parentPath: `${r3}/.wt/trust`, panes: null }),
      ],
    },
  ]
}

export function openState(input: { agentHomes?: AgentHomeRow[]; repos?: RepoRow[] } = {}): ListState {
  return {
    repos: input.repos ?? openRepos(),
    retainedAgents: [fixtureRetained()],
    orchestrationLineage: { state: 'ready', entries: [] },
    integrations: [],
    home: '/fx-home',
    link: liveLink(),
    agentHomes: input.agentHomes ?? fixtureAgents(),
  }
}

/** 프로필 둘·그룹 하나. `active` = 맥 활성 프로필. */
export function openPrefs(input: { active: 'home' | 'work' } = { active: 'home' }): Partial<UiPrefs> {
  return {
    manualRepoOrder: OPEN_REPOS.map(openRoot),
    userProfiles: [
      { id: 'home', name: '개인' },
      { id: 'work', name: '회사' },
    ],
    activeUserProfileId: input.active,
    userProfileRepos: { [openRoot('r1')]: 'home', [openRoot('r2')]: 'work', [openRoot('r3')]: 'work' },
    repoGroupList: [{ id: 'ga', profileId: 'work', name: '묶음 A' }],
    repoGroupMembers: { [openRoot('r3')]: 'ga', [openRoot('r2')]: 'ga' },
  }
}

export function openInput(input: { prefs: UiPrefs | null; state?: ListState }): ListInput {
  return { state: input.state ?? openState(), prefs: input.prefs, now: FIXTURE_NOW }
}
