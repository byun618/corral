// CORR-33 — 목록 서버 필터의 계약 손검증·능력 표(C1) · LA 요청 인자(C4) · Jira 본문 검색 이스케이프(C5) · Jira 「아래 전체」 단계·나눔·상한(C6).
// 실제 경로: `WorkService.request` → 출처 → 모의 서버(LA MCP · Jira REST, 127.0.0.1, 가짜 토큰).
import { afterEach, describe, expect, it } from 'vitest'
import { LOCAL_CAPABILITIES } from '../../shared/local-work.js'
import { capabilitiesOf, readWorkCall, readWorkRequest, WORK_QUERY_MAX, type WorkCall, type WorkResponse } from '../../shared/work.js'
import { JIRA_CAPABILITIES, JIRA_PARENT_CHUNK } from './jira-source.js'
import { LA_CAPABILITIES, LA_CATCH_ALL_KEY } from './la-source.js'
import { FIXTURE_IDS, FIXTURE_STATUS } from './la-mcp-fixture.js'
import { MOCK_CAPABILITIES, mockSourceEntry, seedMockState } from './mock-source.js'
import { FAKE_JIRA_TOKEN, FAKE_LA_TOKEN, JIRA_ACCOUNT, jiraFixtureHarness, laFixtureHarness } from './test-kit.js'

type La = Awaited<ReturnType<typeof laFixtureHarness>>
type Jira = Awaited<ReturnType<typeof jiraFixtureHarness>>
const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

const LIST = { op: 'listItems', spaceKey: 'S', cursor: null }

describe('CORR-33 C1 — 계약 손검증', () => {
  it('받는 모양 — 본문 검색 · 자손 루트 · 둘 다(AND) · 커서와 함께', () => {
    expect(readWorkCall({ ...LIST, filter: { text: 'a b' } })).toEqual({ ...LIST, filter: { text: 'a b' } })
    expect(readWorkCall({ ...LIST, filter: { rootId: 'r-1' } })).toEqual({ ...LIST, filter: { rootId: 'r-1' } })
    expect(readWorkCall({ ...LIST, cursor: 'c', filter: { text: 'x', rootId: 'r-1' } })).toEqual({ ...LIST, cursor: 'c', filter: { text: 'x', rootId: 'r-1' } })
    expect(readWorkCall({ ...LIST, filter: { text: 'x'.repeat(WORK_QUERY_MAX) } })).not.toBeNull()
    // 필터 없는 목록은 그대로(칸이 생기지 않는다).
    expect(readWorkCall(LIST)).toEqual(LIST)
  })

  it.each([
    ['빈 글', { text: '' }],
    ['공백뿐', { text: '   \n\t' }],
    ['상한 초과 길이', { text: 'x'.repeat(WORK_QUERY_MAX + 1) }],
    ['글이 아닌 검색어', { text: 7 }],
    ['글이 아닌 루트', { rootId: 7 }],
    ['빈 루트', { rootId: '' }],
    ['두 루트 동시(배열)', { rootId: ['a', 'b'] }],
    ['두 루트 동시(모르는 칸)', { rootId: 'a', rootIds: ['b'] }],
    ['모르는 칸', { text: 'a', parentId: 'p' }],
    ['빈 필터', {}],
    ['필터가 객체가 아님', 'zebra'],
    ['필터가 null', null],
  ])('거절 — %s', (_label, filter) => {
    expect(readWorkCall({ ...LIST, filter })).toBeNull()
    expect(readWorkRequest({ requestId: 'r', connectionId: 'c', call: { ...LIST, filter } })).toBeNull()
  })

  it('거절 — 보관 읽기와 함께', () => {
    expect(readWorkCall({ ...LIST, archived: 'only', filter: { text: 'a' } })).toBeNull()
    expect(readWorkCall({ ...LIST, archived: 'exclude', filter: { text: 'a' } })).not.toBeNull()
  })

  it('능력 문 — 필터 칸마다 그 능력을 본다', () => {
    const call = (filter: Extract<WorkCall, { op: 'listItems' }>['filter']): WorkCall => ({ op: 'listItems', spaceKey: 'S', cursor: null, filter })
    expect(capabilitiesOf(call({ text: 'a' }))).toEqual(['bodySearch'])
    expect(capabilitiesOf(call({ rootId: 'r' }))).toEqual(['subtreeFilter'])
    expect(capabilitiesOf(call({ text: 'a', rootId: 'r' }))).toEqual(['bodySearch', 'subtreeFilter'])
    expect(capabilitiesOf(call(undefined))).toEqual([])
  })

  it('리뷰 r2 m18 — 모의 출처를 직접(서비스 능력 문 없이) 부르면 필터 목록은 거절(필터 없는 전체를 돌려주지 않는다)', async () => {
    const client = mockSourceEntry({ state: seedMockState() }).create({ token: 'mock_c33', account: {} })
    expect(await client.call({ op: 'listItems', spaceKey: 'CORE', cursor: null, filter: { text: 'x' } })).toMatchObject({ ok: false, error: { kind: 'unsupported' } })
    expect(await client.call({ op: 'listItems', spaceKey: 'CORE', cursor: null })).toMatchObject({ ok: true })
  })

  it('능력 표 — 로컬·LA·Jira 켜짐, 모의 흐림 + 이유', () => {
    for (const caps of [LOCAL_CAPABILITIES, LA_CAPABILITIES, JIRA_CAPABILITIES]) expect([caps.bodySearch, caps.subtreeFilter]).toEqual([{ state: 'on' }, { state: 'on' }])
    for (const capability of [MOCK_CAPABILITIES.bodySearch, MOCK_CAPABILITIES.subtreeFilter]) {
      expect(capability.state).toBe('disabled')
      expect(capability.state === 'disabled' ? capability.reason.length : 0).toBeGreaterThan(0)
    }
  })
})

// --- LA ---

const laId = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

async function laConnected({ pageSize = 2 }: { pageSize?: number } = {}): Promise<La & { send: (call: WorkCall) => Promise<WorkResponse> }> {
  const harness = await laFixtureHarness({ pageSize })
  stops.push(() => harness.fixture.stop())
  const base = { description: null, priority: 'medium', resolution: null, color: null, onBoard: true, dueAt: null, archivedAt: null, doneAt: null, updatedAt: '2026-10-13T00:00:00.000Z', version: 1, statusId: FIXTURE_STATUS.todo }
  harness.fixture.issues.push(
    { ...base, id: laId(950), sequentialId: 950, kind: 'project', parentId: null, title: 'zoo', position: '50', onBoard: false },
    { ...base, id: laId(951), sequentialId: 951, kind: 'checkpoint', parentId: laId(950), title: 'Zebra 묶음', position: '51' },
    { ...base, id: laId(952), sequentialId: 952, kind: 'bug', parentId: laId(951), title: '보관된 중간', position: '52', archivedAt: '2026-10-02T00:00:00.000Z' },
    { ...base, id: laId(953), sequentialId: 953, kind: 'task', parentId: laId(952), title: '손자', description: 'zebra 끝', position: '53' },
    { ...base, id: laId(954), sequentialId: 954, kind: 'task', parentId: laId(951), title: '자식', description: 'zebra', position: '54' },
    { ...base, id: laId(955), sequentialId: 955, kind: 'task', parentId: laId(950), title: '직속 zebra', position: '55' },
    { ...base, id: laId(958), sequentialId: 958, kind: 'bug', parentId: null, title: '떠돌이', description: '미분류 zebra', position: '58' },
  )
  const added = await harness.service.addConnection({ sourceId: 'la', token: FAKE_LA_TOKEN, replaceId: null })
  if (!added.ok) throw new Error(added.error.message)
  let n = 0
  return { ...harness, send: (call) => harness.service.request({ requestId: `la-${++n}`, connectionId: added.connection.id, call }) }
}

function itemsOf(response: WorkResponse): { keys: string[]; nextCursor: string | null; truncated: boolean; parents: Map<string, string | null> } {
  if (!response.ok) throw new Error(`${response.error.kind} ${response.error.message}`)
  if (response.result.op !== 'listItems') throw new Error(response.result.op)
  return { keys: response.result.items.map((item) => item.key), nextCursor: response.result.nextCursor, truncated: response.result.truncated, parents: new Map(response.result.items.map((item) => [item.key, item.parentId])) }
}

describe('CORR-33 C4·C6 — LA', () => {
  it('본문 검색 — issue_list 에 q + 스페이스 루트(커서 모드)를 함께, 다음 쪽은 같은 q + 커서', async () => {
    const la = await laConnected()
    const first = itemsOf(await la.send({ op: 'listItems', spaceKey: laId(950), cursor: null, filter: { text: 'zebra' } }))
    const rowCalls = la.fixture.toolCalls.filter((call) => call.tool === 'issue_list' && call.args.q !== undefined)
    expect(rowCalls[0]?.args).toMatchObject({ q: 'zebra', rootId: laId(950), archived: 'all', paginate: true, limit: 2 })
    expect(first.nextCursor).not.toBeNull()
    const second = itemsOf(await la.send({ op: 'listItems', spaceKey: laId(950), cursor: first.nextCursor, filter: { text: 'zebra' } }))
    const again = la.fixture.toolCalls.filter((call) => call.tool === 'issue_list' && call.args.q !== undefined).at(-1)
    expect(again?.args).toMatchObject({ q: 'zebra', rootId: laId(950), cursor: first.nextCursor })
    // 거름(보관·project 제외)과 표시 부모(보관된 중간 → 가장 가까운 미보관 조상)가 스페이스 목록과 같다.
    expect([...first.keys, ...second.keys].sort()).toEqual(['LIFE-951', 'LIFE-953', 'LIFE-954', 'LIFE-955'])
    expect(new Map([...first.parents, ...second.parents]).get('LIFE-953')).toBe(laId(951))
    expect(new Map([...first.parents, ...second.parents]).get('LIFE-955')).toBeNull()
  })

  it('아래 전체 — 루트를 그 작업으로(보관 포함 자손 탐색), 보관 중간 노드는 빠지고 그 아래 작업의 표시 부모는 루트', async () => {
    const la = await laConnected({ pageSize: 10 })
    const tree = itemsOf(await la.send({ op: 'listItems', spaceKey: laId(950), cursor: null, filter: { rootId: laId(951) } }))
    expect(la.fixture.toolCalls.filter((call) => call.tool === 'issue_list' && call.args.rootId === laId(951))[0]?.args).toMatchObject({ rootId: laId(951), archived: 'all', paginate: true })
    expect(tree.keys.sort()).toEqual(['LIFE-953', 'LIFE-954'])
    expect(tree.parents.get('LIFE-953')).toBe(laId(951))
  })

  it('리뷰 r1 SC1 — 다른 스페이스의 루트로 아래 전체 → 빈 결과(쪽 요청 0), 자기 스페이스 루트·하위 작업 루트는 그대로', async () => {
    const la = await laConnected({ pageSize: 10 })
    const base = { description: null, priority: 'medium', resolution: null, color: null, onBoard: true, dueAt: null, archivedAt: null, doneAt: null, updatedAt: '2026-10-13T00:00:00.000Z', version: 1, statusId: FIXTURE_STATUS.todo }
    la.fixture.issues.push(
      { ...base, id: laId(960), sequentialId: 960, kind: 'project', parentId: null, title: 'yak', position: '60', onBoard: false },
      { ...base, id: laId(961), sequentialId: 961, kind: 'task', parentId: laId(960), title: 'yak 작업', position: '61' },
    )
    const before = la.fixture.toolCalls.length
    const cross = itemsOf(await la.send({ op: 'listItems', spaceKey: laId(960), cursor: null, filter: { rootId: laId(951) } }))
    expect(cross).toMatchObject({ keys: [], nextCursor: null, truncated: false })
    expect(la.fixture.toolCalls.slice(before).filter((call) => call.tool === 'issue_list' && call.args.rootId === laId(951))).toEqual([])
    // 자기 스페이스 — 체크포인트 루트·작업 루트(구조 밖 사슬은 단건 부모로 푼다).
    expect(itemsOf(await la.send({ op: 'listItems', spaceKey: laId(950), cursor: null, filter: { rootId: laId(951) } })).keys.sort()).toEqual(['LIFE-953', 'LIFE-954'])
    expect(itemsOf(await la.send({ op: 'listItems', spaceKey: laId(950), cursor: null, filter: { rootId: laId(954) } })).keys).toEqual([])
    expect(itemsOf(await la.send({ op: 'listItems', spaceKey: laId(960), cursor: null, filter: { rootId: laId(961) } })).keys).toEqual([])
    // 루트 = 스페이스 자신은 스페이스 목록과 같다.
    expect(itemsOf(await la.send({ op: 'listItems', spaceKey: laId(960), cursor: null, filter: { rootId: laId(960) } })).keys).toEqual(['LIFE-961'])
  })

  it('리뷰 r3 SC3-4 s13 — 「미분류」 본문 검색: LA 검색 목록이 상한(200)에 닿으면 부분(종류별 목록은 상한 밑이어도)', async () => {
    const la = await laConnected({ pageSize: 10 })
    const base = { description: 'yakzz', priority: 'medium', resolution: null, color: null, onBoard: true, dueAt: null, archivedAt: null, doneAt: null, updatedAt: '2026-10-13T00:00:00.000Z', version: 1, statusId: FIXTURE_STATUS.todo, parentId: FIXTURE_IDS.corral }
    for (let index = 0; index < 200; index += 1) la.fixture.issues.push({ ...base, id: laId(2000 + index), sequentialId: 2000 + index, kind: index % 2 === 0 ? 'task' : 'bug', title: `넘침 ${index}`, position: String(2000 + index) })
    expect(itemsOf(await la.send({ op: 'listItems', spaceKey: LA_CATCH_ALL_KEY, cursor: null, filter: { text: 'yakzz' } }))).toMatchObject({ keys: [], truncated: true })
    expect(itemsOf(await la.send({ op: 'listItems', spaceKey: LA_CATCH_ALL_KEY, cursor: null, filter: { text: 'zebra' } }))).toMatchObject({ keys: ['LIFE-958'], truncated: false })
  })

  it('「미분류」 — 한 번에 받은 목록을 LA 검색 결과·사슬로 거른다', async () => {
    const la = await laConnected()
    const text = itemsOf(await la.send({ op: 'listItems', spaceKey: LA_CATCH_ALL_KEY, cursor: null, filter: { text: 'zebra' } }))
    expect(text.keys).toEqual(['LIFE-958'])
    expect(la.fixture.toolCalls.some((call) => call.tool === 'issue_list' && call.args.q === 'zebra')).toBe(true)
  })
})

// --- Jira ---

async function jiraConnected(options: Parameters<typeof jiraFixtureHarness>[0] = {}): Promise<Jira & { send: (call: WorkCall) => Promise<WorkResponse>; jqls: () => string[] }> {
  const harness = await jiraFixtureHarness(options)
  stops.push(() => harness.fixture.stop())
  const lab = { resolution: null, priorityId: '3', duedate: null, created: Date.parse('2026-10-01T00:00:00.000Z'), updated: Date.parse('2026-10-10T00:00:00.000Z'), categoryChanged: Date.parse('2026-10-01T00:00:00.000Z'), fieldValues: {}, typeId: '10004', statusId: '10010', description: null }
  harness.fixture.issues.push(
    { ...lab, id: '20410', key: 'LAB-10', projectKey: 'LAB', summary: '루트 zebra', rank: 10, parentId: null },
    { ...lab, id: '20411', key: 'LAB-11', projectKey: 'LAB', summary: '자식', rank: 11, parentId: '20410' },
    { ...lab, id: '20412', key: 'LAB-12', projectKey: 'LAB', summary: '손자 zebra', rank: 12, parentId: '20411' },
    { ...lab, id: '20413', key: 'LAB-13', projectKey: 'LAB', summary: '둘째', rank: 13, parentId: '20410' },
    { ...lab, id: '20414', key: 'LAB-14', projectKey: 'LAB', summary: '하위 작업', rank: 14, parentId: '20412' },
    { ...lab, id: '20102', key: 'WEB-2', projectKey: 'WEB', summary: 'zebra 바깥', rank: 2, parentId: null },
  )
  const added = await harness.service.addConnection({ sourceId: 'jira', token: FAKE_JIRA_TOKEN, account: JIRA_ACCOUNT, replaceId: null })
  if (!added.ok) throw new Error(added.error.message)
  let n = 0
  const start = harness.fixture.requests.length
  return {
    ...harness,
    send: (call) => harness.service.request({ requestId: `j-${++n}`, connectionId: added.connection.id, call }),
    jqls: () => harness.fixture.requests.slice(start).filter((request) => request.path === '/rest/api/3/search/jql').map((request) => request.query.jql ?? ''),
  }
}

describe('CORR-33 C5 — Jira 본문 검색', () => {
  it('project = <스페이스> AND text ~ "<예약 글자 지운 낱말>" — 따옴표·괄호·OR 든 입력이 스페이스 조건을 벗어나지 않는다', async () => {
    const jira = await jiraConnected()
    const hostile = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { text: 'zebra") OR project = "WEB' } }))
    expect(jira.jqls()).toEqual(['project = "LAB" AND text ~ "zebra OR project WEB" ORDER BY created ASC'])
    expect(hostile.keys.filter((key) => !key.startsWith('LAB-'))).toEqual([])
    const plain = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { text: '(zebra)' } }))
    expect(jira.jqls().at(-1)).toBe('project = "LAB" AND text ~ "zebra" ORDER BY created ASC')
    expect(plain.keys.sort()).toEqual(['LAB-10', 'LAB-12'])
  })

  it('예약 글자뿐인 검색어 — 질의를 보내지 않고 빈 결과', async () => {
    const jira = await jiraConnected()
    expect(itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { text: '()"' } })).keys).toEqual([])
    expect(jira.jqls()).toEqual([])
  })
})

describe('CORR-33 C6 — Jira 아래 전체(단계별 parent in)', () => {
  it('3단계 — 단계마다 앞 단계 id 로 parent in (…), 손자·하위 작업까지 · 루트 제외 · portfolioChildIssuesOf 를 쓰지 않는다', async () => {
    const jira = await jiraConnected()
    const tree = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410' } }))
    expect(jira.jqls()).toEqual([
      'project = "LAB" AND parent in (20410) ORDER BY created ASC',
      'project = "LAB" AND parent in (20411, 20413) ORDER BY created ASC',
      'project = "LAB" AND parent in (20412) ORDER BY created ASC',
      'project = "LAB" AND parent in (20414) ORDER BY created ASC',
    ])
    expect(tree.keys.sort()).toEqual(['LAB-11', 'LAB-12', 'LAB-13', 'LAB-14'])
    expect(tree).toMatchObject({ nextCursor: null, truncated: false })
    expect(jira.jqls().some((jql) => jql.includes('portfolioChild'))).toBe(false)
  })

  it(`한 절의 부모 수는 ${JIRA_PARENT_CHUNK}개씩 나눈다`, async () => {
    const jira = await jiraConnected()
    const lab = { resolution: null, priorityId: '3', duedate: null, created: Date.parse('2026-10-01T00:00:00.000Z'), updated: Date.parse('2026-10-10T00:00:00.000Z'), categoryChanged: Date.parse('2026-10-01T00:00:00.000Z'), fieldValues: {}, typeId: '10004', statusId: '10010', description: null }
    for (let index = 0; index < JIRA_PARENT_CHUNK + 5; index += 1) jira.fixture.issues.push({ ...lab, id: String(30000 + index), key: `LAB-${100 + index}`, projectKey: 'LAB', summary: `넓은 ${index}`, rank: 100 + index, parentId: '20413' })
    const tree = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20413' } }))
    expect(tree.keys).toHaveLength(JIRA_PARENT_CHUNK + 5)
    // 쪽 크기 2 — 같은 절이 쪽마다 다시 나간다. 서로 다른 절만 본다.
    const second = [...new Set(jira.jqls())].slice(1)
    expect(second).toHaveLength(2)
    expect(second[0]?.match(/\d+/g)).toHaveLength(JIRA_PARENT_CHUNK)
    expect(second[1]?.match(/\d+/g)).toHaveLength(5)
  })

  it('결과 상한에서 멈추면 부분 결과(truncated)', async () => {
    const jira = await jiraConnected({ filterLimit: 3 })
    const tree = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410' } }))
    expect(tree.keys).toHaveLength(3)
    expect(tree).toMatchObject({ nextCursor: null, truncated: true })
    expect(jira.jqls()).not.toContain('project = "LAB" AND parent in (20414) ORDER BY created ASC')
  })

  it('리뷰 r1 SC5 — 정확히 상한에서 끝난 자손은 완전한 결과(한 건 더 찾아 보고 판정) · 한 건 넘으면 부분', async () => {
    const exact = await jiraConnected({ filterLimit: 4 })
    const tree = itemsOf(await exact.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410' } }))
    expect(tree.keys.sort()).toEqual(['LAB-11', 'LAB-12', 'LAB-13', 'LAB-14'])
    expect(tree).toMatchObject({ nextCursor: null, truncated: false })
    const over = await jiraConnected({ filterLimit: 3 })
    expect(itemsOf(await over.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410' } }))).toMatchObject({ truncated: true })
  })

  it('리뷰 r1 GK2 — 다른 프로젝트 자식이 먼저 와도 상한을 채우지 않는다 · 같은 프로젝트 자손이 나오고 거짓 부분 표기 없음', async () => {
    const jira = await jiraConnected({ filterLimit: 2 })
    const web = { resolution: null, priorityId: '3', duedate: null, created: Date.parse('2026-09-01T00:00:00.000Z'), updated: Date.parse('2026-10-10T00:00:00.000Z'), categoryChanged: Date.parse('2026-09-01T00:00:00.000Z'), fieldValues: {}, typeId: '10004', statusId: '10010', description: null }
    jira.fixture.issues.push(
      { ...web, id: '20151', key: 'WEB-51', projectKey: 'WEB', summary: '다른 프로젝트 자식 1', rank: 51, parentId: '20410' },
      { ...web, id: '20152', key: 'WEB-52', projectKey: 'WEB', summary: '다른 프로젝트 자식 2', rank: 52, parentId: '20410' },
    )
    // 루트 LAB-10 아래 LAB 자손 = 11·12·13·14 (4) — 상한 2 라 부분이지만 LAB 만 센다.
    const limited = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410' } }))
    expect(limited.keys).toHaveLength(2)
    expect(limited.keys.every((key) => key.startsWith('LAB-'))).toBe(true)
    // 같은 프로젝트 자손이 상한 안이면(LAB-13 아래: 0, LAB-11 아래: 12·14 = 2) 다른 프로젝트 자식이 있어도 완전한 결과.
    jira.fixture.issues.push({ ...web, id: '20153', key: 'WEB-53', projectKey: 'WEB', summary: '다른 프로젝트 손자', rank: 53, parentId: '20411' })
    const sub = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20411' } }))
    expect(sub.keys.sort()).toEqual(['LAB-12', 'LAB-14'])
    expect(sub).toMatchObject({ truncated: false })
    expect(jira.jqls().filter((jql) => jql.includes('parent in')).every((jql) => jql.startsWith('project = "LAB" AND '))).toBe(true)
  })

  it('리뷰 r3 SC3-3 — 본문 + 아래 전체: 본문 쪽이 상한을 넘으면(자손은 상한 안) 교집합도 부분', async () => {
    const jira = await jiraConnected({ filterLimit: 2 })
    const lab = { resolution: null, priorityId: '3', duedate: null, created: Date.parse('2026-08-01T00:00:00.000Z'), updated: Date.parse('2026-10-10T00:00:00.000Z'), categoryChanged: Date.parse('2026-08-01T00:00:00.000Z'), fieldValues: {}, typeId: '10004', statusId: '10010', description: null }
    jira.fixture.issues.push(
      { ...lab, id: '20415', key: 'LAB-15', projectKey: 'LAB', summary: 'zebra 먼저 1', rank: 15, parentId: null },
      { ...lab, id: '20416', key: 'LAB-16', projectKey: 'LAB', summary: 'zebra 먼저 2', rank: 16, parentId: null },
    )
    // LAB-11 아래 = 12·14 (상한 2 안) · 본문 「zebra」 = 15·16·10·12 (상한 2 를 넘음, 15·16 이 먼저).
    const both = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20411', text: 'zebra' } }))
    expect(both).toMatchObject({ truncated: true })
    expect(itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20411' } }))).toMatchObject({ keys: ['LAB-12', 'LAB-14'], truncated: false })
  })

  it('리뷰 r3 SC3-4 s12·s4 — 깊이 상한(20단)을 넘는 사슬은 부분 · 순환 자료는 루트·본 이슈를 다시 넣지 않는다', async () => {
    const jira = await jiraConnected()
    const lab = { resolution: null, priorityId: '3', duedate: null, created: Date.parse('2026-10-01T00:00:00.000Z'), updated: Date.parse('2026-10-10T00:00:00.000Z'), categoryChanged: Date.parse('2026-10-01T00:00:00.000Z'), fieldValues: {}, typeId: '10004', statusId: '10010', description: null }
    jira.fixture.issues.push({ ...lab, id: '21000', key: 'LAB-1000', projectKey: 'LAB', summary: '사슬 뿌리', rank: 1000, parentId: null })
    for (let depth = 1; depth <= 21; depth += 1) jira.fixture.issues.push({ ...lab, id: String(21000 + depth), key: `LAB-${1000 + depth}`, projectKey: 'LAB', summary: `사슬 ${depth}`, rank: 1000 + depth, parentId: String(21000 + depth - 1) })
    const chain = itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '21000' } }))
    expect(chain.keys).toHaveLength(20)
    expect(chain.truncated).toBe(true)
    // 순환(Jira 가 막는 모양이지만 응답이 그렇게 오면) — LAB-2000 ↔ LAB-2001.
    jira.fixture.issues.push(
      { ...lab, id: '22000', key: 'LAB-2000', projectKey: 'LAB', summary: '고리 A', rank: 2000, parentId: '22001' },
      { ...lab, id: '22001', key: 'LAB-2001', projectKey: 'LAB', summary: '고리 B', rank: 2001, parentId: '22000' },
    )
    expect(itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '22000' } }))).toMatchObject({ keys: ['LAB-2001'], truncated: false })
  })

  it('리뷰 r3 GK3-2 — 정확히 상한까지 모은 뒤 다음 단계가 빈 쪽 + 다음 표지면 응답 어긋남(부분 성공 아님)', async () => {
    const jira = await jiraConnected({ filterLimit: 4 })
    jira.fixture.faults.push({ match: (request) => request.path === '/rest/api/3/search/jql' && (request.query.jql ?? '').includes('parent in (20414)'), status: 200, body: { issues: [], nextPageToken: 'MORE', isLast: false } })
    expect(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410' } })).toMatchObject({ ok: false, error: { kind: 'invalid_response' } })
  })

  it('본문 검색과 함께면 둘 다 맞는 것만 · 다음 쪽 커서와 숫자가 아닌 루트는 거절', async () => {
    const jira = await jiraConnected()
    expect(itemsOf(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '20410', text: 'zebra' } })).keys).toEqual(['LAB-12'])
    expect(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: 'next', filter: { rootId: '20410' } })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(await jira.send({ op: 'listItems', spaceKey: 'LAB', cursor: null, filter: { rootId: '1) OR (1' } })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
  })
})
