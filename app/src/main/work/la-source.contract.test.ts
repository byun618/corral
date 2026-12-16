// C2 — LA 출처가 계약 묶음을 통과한다(모의 LA MCP HTTP 서버 상대). 양성 대조: `L600_BREAK=la-field` 면 서버 응답 한 칸을 깨 묶음이 실패해야 한다.
import { workContractSuite } from './contract-suite.js'
import { FIXTURE_IDS, FIXTURE_RETIRED_SPACE_KEYS, FIXTURE_STATUS, FIXTURE_VISIBLE_ITEMS } from './la-mcp-fixture.js'
import { FAKE_LA_TOKEN, laFixtureHarness } from './test-kit.js'

workContractSuite({
  name: 'LA (모의 MCP 서버)',
  setup: async () => {
    // LIFE-638 — 쪽 크기 3: 커서 시험의 첫 쪽이 스페이스 전체보다 작다(여러 쪽을 이어 붙이는 길을 묶음 전체가 탄다).
    const harness = await laFixtureHarness({ pageSize: 3 })
    // CORR-33 서버 필터 재료 — 따로 둔 프로젝트(스페이스) zoo: 체크포인트 X → 보관된 버그 → 작업(표시 부모 = X) · X → 작업 · 본문에만 있는 낱말 · 보관된 일치 · 다른 스페이스 일치.
    const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const base = { description: null, priority: 'medium', resolution: null, color: null, onBoard: true, dueAt: null, archivedAt: null, doneAt: null, updatedAt: '2026-10-13T00:00:00.000Z', version: 1, statusId: FIXTURE_STATUS.todo }
    harness.fixture.issues.push(
      { ...base, id: id(950), sequentialId: 950, kind: 'project', parentId: null, title: 'zoo', position: '50', onBoard: false },
      { ...base, id: id(951), sequentialId: 951, kind: 'checkpoint', parentId: id(950), title: 'Zebra 묶음', position: '51' },
      { ...base, id: id(952), sequentialId: 952, kind: 'bug', parentId: id(951), title: '보관된 중간', description: 'zebra', position: '52', archivedAt: '2026-10-02T00:00:00.000Z' },
      { ...base, id: id(953), sequentialId: 953, kind: 'task', parentId: id(952), title: '손자 작업', description: '끝에 ZEBRA', position: '53' },
      { ...base, id: id(954), sequentialId: 954, kind: 'task', parentId: id(951), title: '자식 작업', description: 'zebra 노트', position: '54' },
      { ...base, id: id(955), sequentialId: 955, kind: 'task', parentId: id(950), title: '직속 zebra', position: '55' },
      { ...base, id: id(956), sequentialId: 956, kind: 'task', parentId: id(950), title: 'zebra 보관', position: '56', archivedAt: '2026-10-02T00:00:00.000Z' },
      { ...base, id: id(957), sequentialId: 957, kind: 'task', parentId: FIXTURE_IDS.lifeAssistant, title: 'zebra 바깥', position: '57' },
    )
    const added = await harness.service.addConnection({ sourceId: 'la', token: FAKE_LA_TOKEN, replaceId: null })
    if (!added.ok) throw new Error(`연결 실패: ${added.error.kind} ${added.error.message}`)
    if (process.env.L600_BREAK === 'la-field') harness.fixture.corrupt = 'drop-statusLabel'
    // LIFE-601 — 새 칸(E1 막은 쪽 키 · E2 issue_by_seq id) 어긋남 양성 대조.
    if (process.env.L601_BREAK === 'blocker-key') harness.fixture.corrupt = 'blocker-no-displayId'
    if (process.env.L601_BREAK === 'byseq-id') harness.fixture.corrupt = 'byseq-bad-id'
    if (process.env.L601_BREAK === 'byseq-kind') harness.fixture.corrupt = 'byseq-unknown-kind'
    if (process.env.L601_BREAK === 'byseq-null') harness.fixture.corrupt = 'byseq-null-kind-data'
    // LIFE-602 — 새 칸(E5 resolution) 어긋남 양성 대조.
    if (process.env.L602_BREAK === 'resolution') harness.fixture.corrupt = 'resolution-unknown'
    // LIFE-602 수정 1 — 쓰기 응답 하나(E4 issue_update)만 어긋남: 읽기 단계는 통과하고 updateItem 을 쓰는 시험만 실패해야 한다.
    if (process.env.L602_BREAK === 'update-title') harness.fixture.corrupt = 'update-bad-title'
    // LIFE-604 C4 — 만들기 칸을 무시하는 모의(T3 까지의 모양) 양성 대조: 만들기 칸 시험이 실패해야 한다.
    if (process.env.L604_BREAK === 'create-fields') harness.fixture.corrupt = 'create-ignore-fields'
    // LIFE-635 C1 — 작업 링크 행 어긋남 양성 대조: 링크를 읽는 단건 시험이 실패해야 한다.
    if (process.env.L635_BREAK === 'worklink-kind') harness.fixture.corrupt = 'worklink-unknown-kind'
    return { service: harness.service, connectionId: added.connection.id, close: () => harness.fixture.stop(), visibleItems: FIXTURE_VISIBLE_ITEMS, retiredSpaceKeys: FIXTURE_RETIRED_SPACE_KEYS, missingKey: 'LIFE-99999', crossSpace: { itemId: FIXTURE_IDS.task600, otherKey: 'LIFE-20', otherSpaceKey: FIXTURE_IDS.lifeAssistant }, sourceRequests: () => harness.fixture.requests.length,
      externalBody: ({ itemId, body }) => {
        const issue = harness.fixture.issues.find((entry) => entry.id === itemId)
        if (issue === undefined) throw new Error(`픽스처에 없음: ${itemId}`)
        const before = issue.description
        issue.description = body
        return () => { issue.description = before }
      },
      // LIFE-635 — LA 웹·폰·다른 Mac 이 남긴 링크(같은 판별 규칙으로 fixture 에 직접).
      workLinkStore: 'on',
      spaceCreate: 'off',
      archiveDelete: 'off', kindChange: 'off',
      serverFilter: {
        declared: { bodySearch: 'on', subtreeFilter: 'on' },
        plan: {
          spaceKey: id(950), word: 'zebra', textKeys: ['LIFE-951', 'LIFE-953', 'LIFE-954', 'LIFE-955'], bodyOnlyKey: 'LIFE-954', absentKeys: ['LIFE-952', 'LIFE-956', 'LIFE-957'],
          titleWord: '묶음', titleKey: 'LIFE-951', keyQuery: 'life-953', keyHit: 'LIFE-953', rootId: id(951), rootKey: 'LIFE-951', descendantKeys: ['LIFE-953', 'LIFE-954'],
          visibleParent: { key: 'LIFE-953', parentId: id(951) },
        },
      },
      // CORR-20 — 코멘트 수정·삭제는 로컬만.
      commentEdit: 'off',
      declared: { cursorPaging: 'on', comments: 'on', history: 'on' },
      plantWorkLink: ({ itemId, link, machine, repo }) => harness.fixture.plantWorkLink({ issueId: itemId, link, machine, repo }),
    }
  },
})
