// C2 — 모의 Jira 형 출처가 같은 계약 묶음을 통과한다. 양성 대조: `L600_BREAK=mock-transition` 이면 상태 변경을 무시하는 결함을 넣어 묶음이 실패해야 한다.
import { workContractSuite } from './contract-suite.js'
import { mockSourceEntry, seedMockState } from './mock-source.js'
import { FAKE_MOCK_TOKEN, workHarness } from './test-kit.js'

workContractSuite({
  name: '모의 Jira 형',
  setup: async () => {
    const state = seedMockState()
    // 출처 클라이언트 호출 수(LIFE-860 C1ⓒ) — 꺼진 능력(스페이스 만들기)의 연산이 클라이언트에 닿지 않았음을 센다.
    let calls = 0
    const entry = mockSourceEntry({ state, defect: process.env.L600_BREAK === 'mock-transition' ? 'transition-ignored' : 'none' })
    const counted = { ...entry, create: (credentials: Parameters<typeof entry.create>[0]) => {
      const client = entry.create(credentials)
      return { capabilities: () => client.capabilities(), close: () => client.close(), call: (...args: Parameters<typeof client.call>) => { calls += 1; return client.call(...args) } }
    } }
    const harness = workHarness({ entries: [counted] })
    const added = await harness.service.addConnection({ sourceId: 'mock-jira', token: FAKE_MOCK_TOKEN, replaceId: null })
    if (!added.ok) throw new Error(`연결 실패: ${added.error.kind} ${added.error.message}`)
    return {
      service: harness.service, connectionId: added.connection.id, close: async () => {}, visibleItems: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'], retiredSpaceKeys: [], missingKey: 'CORE-999', crossSpace: { itemId: 'm-1', otherKey: 'WEB-1', otherSpaceKey: 'WEB' },
      externalBody: ({ itemId, body }) => {
        const item = state.items.find((entry) => entry.id === itemId)
        if (item === undefined) throw new Error(`픽스처에 없음: ${itemId}`)
        const before = item.body
        item.body = body
        return () => { item.body = before }
      },
      workLinkStore: 'on',
      spaceCreate: 'off',
      archiveDelete: 'off', kindChange: 'off',
      // CORR-33 — 모의 출처는 서버 필터가 막힘(흐림 + 이유).
      serverFilter: { declared: { bodySearch: 'off', subtreeFilter: 'off' } },
      // CORR-20 — 코멘트 수정·삭제는 로컬만.
      commentEdit: 'off',
      sourceRequests: () => calls,
      declared: { cursorPaging: 'on', comments: 'on', history: 'on' },
      // LIFE-635 — 다른 machine 의 링크를 상태에 직접(모의 출처의 판별 규칙 = LA 와 같은 축).
      plantWorkLink: ({ itemId, link, machine, repo }) => {
        const item = state.items.find((entry) => entry.id === itemId)
        if (item === undefined) throw new Error(`픽스처에 없음: ${itemId}`)
        item.workLinks = [...item.workLinks, { link, machine, repo, createdAt: '2026-10-18T00:00:00.000Z' }]
      },
    }
  },
})
