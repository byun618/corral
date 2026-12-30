// 프로필·그룹 고정 상태 (CORR-72) — 맥 시험과 폰 통합 시험이 같이 쓴다. 경로·이름은 가짜다. 프로필 이름은 일반어 「개인」·「회사」.
//
// 레포(수동 순서 그대로): a3(세션 없음) · a1 · a2 · b1 · b2 · b3 · b4(세션 없음) · u1(기록 없음) · d1(지운 프로필 기록)
//   개인(home) = a1·a2·a3 — 그룹 「묶음 A」 = a3·a2(첫 멤버 a3 이 폰에 없다 — S5)
//   회사(work) = b1·b2·b3·b4 — 그룹 「묶음 B」 = b1·b2, 「묶음 C」 = b4(멤버가 폰에 하나도 없다 — S6)
//   u1 = 귀속 기록 없음, d1 = 없는 프로필(gone) 기록 → 둘 다 맥 활성 프로필 소속(H3), 그룹 멤버 아님(S4)
// 기다림: a1(질문) · b1(권한). 작업 중: b2.
// 정렬 입력 장면(리뷰 r2 지적 1 — `orderedPrefs`): 수동 순서를 등록 순서와 다르게 섞고, 프로젝트 순서를 수동·최근 활동 두 가지로.
// 오염된 장부 장면(r2 지적 2 — `dirtyPrefs`): S4 위에 같은 프로필 안 이름이 겹치는 뒤쪽 그룹 · 활성 id 가 지운 프로필.
import type { RepoRow, UiPrefs } from '../../shared/types.js'
import { FIXTURE_NOW, fixturePane, fixtureWorktree, liveLink } from './list-fixture.js'
import type { ListState } from './list.js'

const at = (secondsAgo: number): number => FIXTURE_NOW - secondsAgo * 1000

type Kind = 'question' | 'approval' | 'working' | 'idle' | 'none'

function repo(input: { key: string; kind: Kind }): RepoRow {
  const root = `/fx/${input.key}`
  const name = `repo-${input.key}`
  const pane = (() => {
    switch (input.kind) {
      case 'question':
        return fixturePane(`${input.key}-p`, 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question', observedAt: at(30) }, digest: { providerTitle: `${input.key} 질문`, pendingQuestions: [{ question: '어느 쪽으로 갈까요?', header: '선택', options: [], multiSelect: false }] } })
      case 'approval':
        return fixturePane(`${input.key}-p`, 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'permission', observedAt: at(40) }, digest: { providerTitle: `${input.key} 권한`, tool: { name: 'Bash', input: 'npm test' } } })
      case 'working':
        return fixturePane(`${input.key}-p`, 'codex', { agentStatus: 'working', agentState: { observedAt: at(5) }, digest: { lastPrompt: `${input.key} 작업` } })
      case 'idle':
        return fixturePane(`${input.key}-p`, 'claude', { agentStatus: 'idle', digest: { providerTitle: `${input.key} 한가`, lastActivityAt: at(600) } })
      case 'none':
        return null
    }
  })()
  return {
    root,
    name,
    error: null,
    worktrees: [fixtureWorktree({ path: root, branch: 'main', repoName: name, isLinked: false, panes: pane === null ? [fixturePane(`${input.key}-s`, null, { title: 'zsh', agentStatus: 'unknown' })] : [pane] })],
  }
}

export const PROFILE_REPOS = ['a3', 'a1', 'a2', 'b1', 'b2', 'b3', 'b4', 'u1', 'd1'] as const
const KINDS: Record<(typeof PROFILE_REPOS)[number], Kind> = { a3: 'none', a1: 'question', a2: 'idle', b1: 'approval', b2: 'working', b3: 'idle', b4: 'none', u1: 'idle', d1: 'idle' }

export const rootOf = (key: string): string => `/fx/${key}`

export function profilesState(): ListState {
  return { repos: PROFILE_REPOS.map((key) => repo({ key, kind: KINDS[key] })), retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: '/fx-home', link: liveLink() }
}

/** 프로필·그룹 칸이 있는 ui-prefs. `active` = 맥 활성 프로필. */
export function profilesPrefs(input: { active: 'home' | 'work' }): Partial<UiPrefs> {
  return {
    manualRepoOrder: PROFILE_REPOS.map(rootOf),
    userProfiles: [
      { id: 'home', name: '개인' },
      { id: 'work', name: '회사' },
    ],
    activeUserProfileId: input.active,
    userProfileRepos: {
      [rootOf('a1')]: 'home',
      [rootOf('a2')]: 'home',
      [rootOf('a3')]: 'home',
      [rootOf('b1')]: 'work',
      [rootOf('b2')]: 'work',
      [rootOf('b3')]: 'work',
      [rootOf('b4')]: 'work',
      [rootOf('d1')]: 'gone',
    },
    repoGroupList: [
      { id: 'ga', profileId: 'home', name: '묶음 A' },
      { id: 'gb', profileId: 'work', name: '묶음 B' },
      { id: 'gc', profileId: 'work', name: '묶음 C' },
    ],
    repoGroupMembers: { [rootOf('a3')]: 'ga', [rootOf('a2')]: 'ga', [rootOf('b1')]: 'gb', [rootOf('b2')]: 'gb', [rootOf('b4')]: 'gc' },
    collapsedRepoGroups: ['gb'],
  }
}

/** 등록 순서(`PROFILE_REPOS`)와 다른 수동 순서 — 프로필마다 그룹 첫 멤버·그룹 밖 레포의 자리가 등록 순서일 때와 달라진다. */
export const SHUFFLED_REPOS = ['b3', 'u1', 'a2', 'b2', 'd1', 'a1', 'b1', 'a3', 'b4'] as const

/** 정렬 입력이 결과를 가르는 장면 — 수동 순서 ≠ 등록 순서, 프로젝트 순서 `manual`(수동 순서 그대로) 또는 `recent`(최근 활동 순). */
export function orderedPrefs(input: { active: 'home' | 'work'; projectOrder: 'manual' | 'recent' }): Partial<UiPrefs> {
  return { ...profilesPrefs({ active: input.active }), manualRepoOrder: SHUFFLED_REPOS.map(rootOf), sidebarProjectOrderBy: input.projectOrder }
}

/** 오염된 장부 — 개인 안에 「묶음 A」 이름이 겹치는 뒤쪽 그룹 ga2(멤버 a1 — 데스크톱 정리가 버려 a1 은 그룹 밖) · 활성 id 가 지운 프로필(gone → 첫 프로필). */
export function dirtyPrefs(): Partial<UiPrefs> {
  const base = profilesPrefs({ active: 'home' })
  return {
    ...base,
    activeUserProfileId: 'gone',
    repoGroupList: [...(base.repoGroupList ?? []), { id: 'ga2', profileId: 'home', name: '묶음 A' }],
    repoGroupMembers: { ...base.repoGroupMembers, [rootOf('a1')]: 'ga2' },
  }
}

export { FIXTURE_NOW }
