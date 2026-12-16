// 코멘트 수정·삭제 계약(C1) — 연산·능력 칸·손검증. 출처별 능력 선언(로컬 켜짐, LA·Jira·모의 흐림 + 사유)도 여기서 본다.
import { describe, expect, it } from 'vitest'
import { COMMENT_EDIT_OFF, WORK_COMMENT_MAX, capabilitiesOf, capabilityOf, readWorkCall, type WorkCall } from '../../shared/work.js'
import { LOCAL_CAPABILITIES, LOCAL_WORK_COMMAND } from '../../shared/local-work.js'
import { localWorkModule, readLocalRequest } from '../../runtime/local-work/index.js'
import { LA_CAPABILITIES } from './la-source.js'
import { JIRA_CAPABILITIES } from './jira-source.js'
import { MOCK_CAPABILITIES, mockBehaviorOf, mockSourceEntry, seedMockState } from './mock-source.js'
import { FAKE_MOCK_TOKEN, workHarness } from './test-kit.js'

describe('C1 계약 — 코멘트 수정·삭제', () => {
  it('두 연산은 능력 commentEdit 에 기댄다 — 남기기·목록(comments)과 다른 칸', () => {
    expect(capabilityOf({ op: 'updateComment', itemId: 'i', commentId: 'c', body: 'x' })).toBe('commentEdit')
    expect(capabilityOf({ op: 'deleteComment', itemId: 'i', commentId: 'c' })).toBe('commentEdit')
    expect(capabilitiesOf({ op: 'deleteComment', itemId: 'i', commentId: 'c' })).toEqual(['commentEdit'])
    expect(capabilityOf({ op: 'addComment', itemId: 'i', body: 'x' })).toBe('comments')
  })

  it('능력 선언 — 로컬 on, LA·Jira·모의 disabled + 사람이 읽는 사유(같은 글)', () => {
    expect(LOCAL_CAPABILITIES.commentEdit).toEqual({ state: 'on' })
    expect(COMMENT_EDIT_OFF).toBe('이 출처에서는 코멘트 수정·삭제를 지원하지 않습니다 — 로컬 작업에서만 됩니다.')
    for (const caps of [LA_CAPABILITIES, JIRA_CAPABILITIES, MOCK_CAPABILITIES]) expect(caps.commentEdit).toEqual({ state: 'disabled', reason: COMMENT_EDIT_OFF })
  })

  it('모의 출처 시험 토큰 — cap-commentEdit-off(흐림)·-hide(숨김)·-on(켬)', () => {
    expect(mockBehaviorOf('mock_x_cap-commentEdit-off').caps.commentEdit).toEqual({ state: 'disabled', reason: '모의 출처가 이 능력을 껐습니다 (cap-commentEdit-off).' })
    expect(mockBehaviorOf('mock_x_cap-commentEdit-hide').caps.commentEdit).toEqual({ state: 'hidden' })
    expect(mockBehaviorOf('mock_x_cap-commentEdit-on').caps.commentEdit).toEqual({ state: 'on' })
    expect(mockBehaviorOf('mock_x').caps.commentEdit).toBeUndefined()
  })

  it('readWorkCall — 맞는 모양은 그대로', () => {
    expect(readWorkCall({ op: 'updateComment', itemId: 'i-1', commentId: 'c-1', body: '본문' })).toEqual({ op: 'updateComment', itemId: 'i-1', commentId: 'c-1', body: '본문' })
    expect(readWorkCall({ op: 'deleteComment', itemId: 'i-1', commentId: 'c-1' })).toEqual({ op: 'deleteComment', itemId: 'i-1', commentId: 'c-1' })
    expect(readWorkCall({ op: 'updateComment', itemId: 'i', commentId: 'c', body: 'x'.repeat(WORK_COMMENT_MAX) })).not.toBeNull()
    expect(WORK_COMMENT_MAX).toBe(65_536)
    expect(readWorkCall({ op: 'updateComment', itemId: 'i'.repeat(512), commentId: 'c'.repeat(512), body: 'x' })).not.toBeNull()
  })

  it('readWorkCall — 빈 id·긴 id·빈 본문·65537자·모르는 칸·타입 어긋남은 null', () => {
    const bad: unknown[] = [
      { op: 'updateComment', itemId: '', commentId: 'c', body: 'x' },
      { op: 'updateComment', itemId: 'i', commentId: '', body: 'x' },
      { op: 'updateComment', itemId: 'i', commentId: 'c', body: '' },
      { op: 'updateComment', itemId: 'i', commentId: 'c', body: 'x'.repeat(65_537) },
      { op: 'updateComment', itemId: 'i', commentId: 'c'.repeat(513), body: 'x' },
      { op: 'updateComment', itemId: 'i', commentId: 'c', body: 'x', extra: 1 },
      { op: 'updateComment', itemId: 'i', commentId: 'c' },
      { op: 'updateComment', itemId: 'i', commentId: 7, body: 'x' },
      { op: 'deleteComment', itemId: '', commentId: 'c' },
      { op: 'deleteComment', itemId: 'i', commentId: '' },
      { op: 'deleteComment', itemId: 'i'.repeat(513), commentId: 'c' },
      { op: 'deleteComment', itemId: 'i', commentId: 'c', body: 'x' },
      { op: 'deleteComment', itemId: 'i' },
    ]
    for (const value of bad) expect(readWorkCall(value), JSON.stringify(value).slice(0, 120)).toBeNull()
  })
})

describe('C4 런타임·main 배선', () => {
  it('로컬 모듈 — readLocalRequest 가 두 연산을 받고, 둘 다 쓰기(직렬 lane 의 변경)로 센다', () => {
    const update = { call: { op: 'updateComment', itemId: 'i', commentId: 'c', body: 'x' }, writeId: 'w-1' }
    const remove = { call: { op: 'deleteComment', itemId: 'i', commentId: 'c' }, writeId: null }
    expect(readLocalRequest(JSON.stringify(update))).toEqual(update)
    expect(readLocalRequest(JSON.stringify(remove))).toEqual(remove)
    const module = localWorkModule('/nonexistent-c20')
    const invocation = (stdin: string) => ({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: '/', stdin })
    expect(module.isMutation?.(invocation(JSON.stringify(update)))).toBe(true)
    expect(module.isMutation?.(invocation(JSON.stringify(remove)))).toBe(true)
    expect(module.isMutation?.(invocation(JSON.stringify({ call: { op: 'listComments', itemId: 'i' }, writeId: null })))).toBe(false)
  })

  it('main — 두 연산은 쓰기 id 를 싣고 출처에 가며, 성공해도 활동 기록을 남기지 않는다(D7)', async () => {
    const state = seedMockState()
    state.comments['m-1'] = [{ id: 'c-a', author: 'x', body: 'a', createdAt: '2026-10-13T00:00:00.000Z' }, { id: 'c-b', author: 'x', body: 'b', createdAt: '2026-10-13T00:00:01.000Z' }]
    const metas: { op: string; writeId: string | null }[] = []
    const entry = mockSourceEntry({ state })
    const counted = { ...entry, create: (credentials: Parameters<typeof entry.create>[0]) => {
      const client = entry.create(credentials)
      return { capabilities: () => client.capabilities(), close: () => client.close(), call: (...args: Parameters<typeof client.call>) => { metas.push({ op: args[0].op, writeId: args[1]?.writeId ?? null }); return client.call(...args) } }
    } }
    const harness = workHarness({ entries: [counted] })
    const added = await harness.service.addConnection({ sourceId: 'mock-jira', token: `${FAKE_MOCK_TOKEN}_cap-commentEdit-on`, replaceId: null })
    if (!added.ok) throw new Error(added.error.message)
    const send = (call: WorkCall) => harness.service.request({ requestId: `r-${call.op}`, connectionId: added.connection.id, call })
    expect(await send({ op: 'updateComment', itemId: 'm-1', commentId: 'c-a', body: 'a2' })).toMatchObject({ ok: true, result: { op: 'updateComment', comment: { id: 'c-a', body: 'a2' } } })
    expect(await send({ op: 'deleteComment', itemId: 'm-1', commentId: 'c-b' })).toMatchObject({ ok: true, result: { op: 'deleteComment', itemId: 'm-1', commentId: 'c-b' } })
    const edits = metas.filter((meta) => meta.op === 'updateComment' || meta.op === 'deleteComment')
    expect(edits.map((meta) => meta.op)).toEqual(['updateComment', 'deleteComment'])
    for (const meta of edits) expect(meta.writeId).toEqual(expect.any(String))
    expect(harness.activity.records).toEqual([])
  })
})

describe('G5 main — 능력이 꺼진 출처는 출처에 닿기 전에 거절', () => {
  it('모의 기본(흐림) → unsupported + 사유, 숨김 토큰 → unsupported 「이 출처에는 commentEdit 능력이 없습니다.」 · 출처 요청 0', async () => {
    for (const [suffix, message] of [['', COMMENT_EDIT_OFF], ['_cap-commentEdit-hide', '이 출처에는 commentEdit 능력이 없습니다.']] as const) {
      let calls = 0
      const entry = mockSourceEntry({ state: seedMockState() })
      const counted = { ...entry, create: (credentials: Parameters<typeof entry.create>[0]) => {
        const client = entry.create(credentials)
        return { capabilities: () => client.capabilities(), close: () => client.close(), call: (...args: Parameters<typeof client.call>) => { calls += 1; return client.call(...args) } }
      } }
      const harness = workHarness({ entries: [counted] })
      const added = await harness.service.addConnection({ sourceId: 'mock-jira', token: `${FAKE_MOCK_TOKEN}${suffix}`, replaceId: null })
      if (!added.ok) throw new Error(added.error.message)
      const before = calls
      for (const call of [{ op: 'updateComment', itemId: 'm-1', commentId: 'c-demo-1', body: 'x' }, { op: 'deleteComment', itemId: 'm-1', commentId: 'c-demo-1' }] satisfies WorkCall[]) {
        expect(await harness.service.request({ requestId: `r-${call.op}`, connectionId: added.connection.id, call }), `${suffix} ${call.op}`).toMatchObject({ ok: false, error: { kind: 'unsupported', message } })
      }
      expect(calls).toBe(before)
    }
  })
})
