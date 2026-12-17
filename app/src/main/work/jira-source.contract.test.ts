// LIFE-605 C3 — Jira Cloud 출처가 같은 계약 묶음을 통과한다(공식 명세 모양 REST fixture 상대 — `jira-rest-fixture.ts`).
// 양성 대조: `L605_BREAK=<갈래>` 면 fixture 응답 모양 하나를 깨 묶음이 실패해야 한다(issue-no-status · transition-no-to · unknown-category · rank-207 · project-no-key · search-issues-object).
import { workContractSuite } from './contract-suite.js'
import { JIRA_FIXTURE_IDS, JIRA_FIXTURE_RETIRED, JIRA_FIXTURE_VISIBLE, type JiraCorrupt } from './jira-rest-fixture.js'
import { FAKE_JIRA_TOKEN, JIRA_ACCOUNT, jiraFixtureHarness } from './test-kit.js'

const BREAKS: JiraCorrupt[] = ['issue-no-status', 'transition-no-to', 'unknown-category', 'rank-207', 'project-no-key', 'search-issues-object']

workContractSuite({
  name: 'Jira Cloud (REST fixture)',
  setup: async () => {
    const harness = await jiraFixtureHarness()
    const added = await harness.service.addConnection({ sourceId: 'jira', token: FAKE_JIRA_TOKEN, account: JIRA_ACCOUNT, replaceId: null })
    if (!added.ok) throw new Error(`연결 실패: ${added.error.kind} ${added.error.message}`)
    // CORR-33 서버 필터 재료(본문 검색) — 따로 둔 프로젝트 LAB(다른 시험의 무대 CORE 를 바꾸지 않는다). 아래 전체도 LAB 안의 3단계 사슬.
    const zebra = (text: string): (typeof harness.fixture.issues)[number]['description'] => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const lab = { resolution: null, priorityId: '3', duedate: null, created: Date.parse('2026-10-01T00:00:00.000Z'), updated: Date.parse('2026-10-10T00:00:00.000Z'), categoryChanged: Date.parse('2026-10-01T00:00:00.000Z'), fieldValues: {}, typeId: '10004', statusId: '10010', parentId: null }
    harness.fixture.issues.push(
      { ...lab, id: '20401', key: 'LAB-1', projectKey: 'LAB', summary: 'Zebra 정리', description: null, rank: 1 },
      { ...lab, id: '20402', key: 'LAB-2', projectKey: 'LAB', summary: '검토', description: zebra('여기 zebra 노트'), rank: 2 },
      { ...lab, id: '20403', key: 'LAB-3', projectKey: 'LAB', summary: '마감', description: zebra('ZEBRA 끝'), rank: 3 },
      { ...lab, id: '20404', key: 'LAB-4', projectKey: 'LAB', summary: '떨어진 zebra', description: null, rank: 4 },
      { ...lab, id: '20102', key: 'WEB-2', projectKey: 'WEB', summary: 'zebra 바깥', description: null, rank: 2 },
      // 아래 전체 — 루트 LAB-10 → LAB-11 → LAB-12(손자), LAB-10 → LAB-13.
      { ...lab, id: '20410', key: 'LAB-10', projectKey: 'LAB', summary: '루트', description: null, rank: 10 },
      { ...lab, id: '20411', key: 'LAB-11', projectKey: 'LAB', summary: '자식', description: null, rank: 11, parentId: '20410' },
      { ...lab, id: '20412', key: 'LAB-12', projectKey: 'LAB', summary: '손자', description: null, rank: 12, parentId: '20411' },
      { ...lab, id: '20413', key: 'LAB-13', projectKey: 'LAB', summary: '둘째 자식', description: null, rank: 13, parentId: '20410' },
    )
    const broken = BREAKS.find((entry) => entry === process.env.L605_BREAK)
    if (broken !== undefined) harness.fixture.corrupt = broken
    return {
      service: harness.service,
      connectionId: added.connection.id,
      close: async () => {
        // 옛 경로를 한 번도 부르지 않았다(410 양성 대조 — 불렀으면 묶음 어딘가가 이미 깨졌다).
        if (harness.fixture.legacyCalls() !== 0) throw new Error(`옛 경로 호출 ${harness.fixture.legacyCalls()}건`)
        await harness.fixture.stop()
      },
      visibleItems: JIRA_FIXTURE_VISIBLE,
      retiredSpaceKeys: JIRA_FIXTURE_RETIRED,
      missingKey: 'CORE-999',
      crossSpace: { itemId: JIRA_FIXTURE_IDS.epic, otherKey: 'WEB-1', otherSpaceKey: 'WEB' },
      sourceRequests: () => harness.fixture.requests.length,
      bodyRoundTrip: 'canonical',
      // LIFE-635 — Jira 는 작업 링크를 남기지 않는다(능력 꺼짐 유지 · 요청 0).
      workLinkStore: 'off',
      spaceCreate: 'off',
      archiveDelete: 'off', kindChange: 'off',
      serverFilter: {
        declared: { bodySearch: 'on', subtreeFilter: 'on' },
        plan: {
          spaceKey: 'LAB', word: 'zebra', textKeys: ['LAB-1', 'LAB-2', 'LAB-3', 'LAB-4'], bodyOnlyKey: 'LAB-2', absentKeys: ['WEB-2'],
          titleWord: '정리', titleKey: 'LAB-1', keyQuery: 'lab-3', keyHit: 'LAB-3', rootId: '20410', rootKey: 'LAB-10', descendantKeys: ['LAB-11', 'LAB-12', 'LAB-13'],
        },
      },
      // CORR-20 — 코멘트 수정·삭제는 로컬만.
      commentEdit: 'off',
      declared: { cursorPaging: 'on', comments: 'on', history: 'on' },
      // LIFE-711 — 완료 이슈(CORE-6)는 statuscategorychangedate 로 doneAt 을 싣는다.
      doneItem: JIRA_FIXTURE_IDS.done,
      querySearch: { query: 'summary ~ "영수증"', expectKey: 'CORE-4', badQuery: '랜딩 ==', textHitKey: 'WEB-1' },
      // Jira 빈 본문 두 모양 — description null · 빈 ADF. 둘 다 단건에서 '' 로 읽힌다(F9).
      externalBody: ({ itemId, body }) => {
        const issue = harness.fixture.issues.find((entry) => entry.id === itemId)
        if (issue === undefined) throw new Error(`픽스처에 없음: ${itemId}`)
        const before = issue.description
        issue.description = body === null ? null : { type: 'doc', version: 1, content: body === '' ? [] : [{ type: 'paragraph', content: [{ type: 'text', text: body }] }] }
        return () => { issue.description = before }
      },
    }
  },
})
