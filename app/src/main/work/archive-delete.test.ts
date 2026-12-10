// LIFE-862 C2ⓓ·C8 — 계약 손검증(새 연산)과 main 의 옛 키·설정 찌꺼기. 길은 앱과 같다: WorkService → 로컬 클라이언트 → 런타임 로컬 모듈 → SQLite.
// 「CLI 경로」 는 main 을 거치지 않고 런타임 저장소를 바로 부르는 쓰기다(CLI·MCP 가 그 길로 간다 — main 은 지운 것을 모른다).
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveWorkLink } from '../../shared/work-link.js'
import { readWorkCall, type WorkActivityChange, type WorkCall, type WorkItem, type WorkResponse } from '../../shared/work.js'
import type { Invocation, RpcResponse } from '../../runtime/contracts.js'
import { localWorkModule, type LocalWorkModule } from '../../runtime/local-work/index.js'
import { laSourceEntry } from './la-source.js'
import { localSourceEntry } from './local-source.js'
import { FAKE_LA_TOKEN, workHarness } from './test-kit.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l862m-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function moduleInvoke(module: LocalWorkModule) {
  return async (invocation: Invocation): Promise<RpcResponse> => {
    try {
      const result = await module.execute(invocation, { runtimeId: 'rt', instanceId: 'in', userData: '', signal: new AbortController().signal, remote: false, deadlineAt: Date.now() + 10_000 })
      return { id: 'r', ok: true, result, _meta: { runtimeId: 'rt' } }
    } catch (error) {
      return { id: 'r', ok: false, error: { code: 'operation_failed', message: String(error) }, _meta: { runtimeId: 'rt' } }
    }
  }
}

function localSetup({ withLa = false }: { withLa?: boolean } = {}) {
  const dir = tempDir()
  const module = localWorkModule(dir)
  cleanups.push(() => module.close())
  const entries = [localSourceEntry({ invoke: () => moduleInvoke(module) }), ...(withLa ? [laSourceEntry({ url: 'http://127.0.0.1:9/mcp', clientVersion: 'test' })] : [])]
  const repos = [{ id: 'repo-a', root: '/tmp/l862-repo-a' }, { id: 'repo-b', root: '/tmp/l862-repo-b' }]
  const harness = workHarness({ entries, repos })
  if (withLa) harness.store.data.connections.push({ id: 'la-conn', sourceId: 'la', addedAt: 1, tokenTail: FAKE_LA_TOKEN.slice(-4), sealed: 'eA==', hiddenSpaceKeys: [], account: {} })
  const localId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id ?? ''
  let seq = 0
  const send = (call: WorkCall): Promise<WorkResponse> => harness.service.request({ requestId: `r-${++seq}`, connectionId: localId, call })
  const ok = async (call: WorkCall) => {
    const response = await send(call)
    if (!response.ok) throw new Error(`${call.op}: ${response.error.kind} ${response.error.message}`)
    return response.result
  }
  const spaceKey = async (prefix: string): Promise<string> => {
    const result = await ok({ op: 'createSpace', name: `${prefix} space`, prefix })
    if (result.op !== 'createSpace') throw new Error(result.op)
    return result.space.key
  }
  const create = async ({ space, title, parentId = null }: { space: string; title: string; parentId?: string | null }): Promise<WorkItem> => {
    const result = await ok({ op: 'createItem', spaceKey: space, parentId, kindKey: parentId === null ? 'epic' : 'task', title })
    if (result.op !== 'createItem') throw new Error(result.op)
    return result.item
  }
  /** CLI 경로 — main 을 거치지 않고 런타임 저장소에 바로(CLI·MCP 의 `work …` 가 부르는 그 저장소). */
  const direct = (call: WorkCall) => module.store().answer({ call, writeId: null })
  const resolve = (branch: string) => resolveWorkLink({ branch, explicit: null, suppressed: false, defaultConnectionId: null, connections: harness.service.linkConnections() })
  return { harness, localId, send, ok, spaceKey, create, direct, resolve }
}

const AUTO_LINK: WorkActivityChange = { field: 'run', event: 'auto_link', worktree: '/tmp/l862-wt', branch: 'DEMO-1-old' }

describe('LIFE-862 C2ⓓ 계약 손검증 — 새 연산', () => {
  it('모르는 칸·빈 값·길이 초과·모르는 보관 선택은 readWorkCall 이 거절(null), 맞는 모양은 그대로', () => {
    const bad: unknown[] = [
      { op: 'archiveItem' },
      { op: 'archiveItem', itemId: '' },
      { op: 'archiveItem', itemId: 'i', extra: 1 },
      { op: 'unarchiveItem', itemId: 'x'.repeat(513) },
      { op: 'deleteItem', itemId: 'i' },
      { op: 'deleteItem', itemId: 'i', confirmKey: '' },
      { op: 'deleteItem', itemId: 'i', confirmKey: 'K'.repeat(65) },
      { op: 'deleteItem', itemId: 'i', confirmKey: 'DEMO-1', force: true },
      { op: 'updateSpace', spaceKey: 's' },
      { op: 'updateSpace', spaceKey: 's', name: 3 },
      { op: 'updateSpace', spaceKey: 's', name: 'x'.repeat(1001) },
      { op: 'updateSpace', spaceKey: 's', description: 'x'.repeat(4001) },
      { op: 'updateSpace', spaceKey: 's', name: 'ok', prefix: 'NEW' },
      { op: 'updateSpace', spaceKey: '', name: 'ok' },
      { op: 'archiveSpace', spaceKey: 's', name: 'x' },
      { op: 'unarchiveSpace' },
      { op: 'deleteSpace', spaceKey: 's' },
      { op: 'deleteSpace', spaceKey: 's', confirmPrefix: '' },
      { op: 'deleteSpace', spaceKey: 's', confirmPrefix: 'P'.repeat(65) },
      { op: 'listItems', spaceKey: 's', cursor: null, archived: 'archived' },
      { op: 'listSpaces', archived: true },
    ]
    for (const call of bad) expect(readWorkCall(call), JSON.stringify(call).slice(0, 80)).toBeNull()
    expect(readWorkCall({ op: 'archiveItem', itemId: 'i' })).toEqual({ op: 'archiveItem', itemId: 'i' })
    expect(readWorkCall({ op: 'deleteItem', itemId: 'i', confirmKey: 'DEMO-1' })).toEqual({ op: 'deleteItem', itemId: 'i', confirmKey: 'DEMO-1' })
    expect(readWorkCall({ op: 'updateSpace', spaceKey: 's', description: null })).toEqual({ op: 'updateSpace', spaceKey: 's', description: null })
    expect(readWorkCall({ op: 'deleteSpace', spaceKey: 's', confirmPrefix: 'demo' })).toEqual({ op: 'deleteSpace', spaceKey: 's', confirmPrefix: 'demo' })
    expect(readWorkCall({ op: 'listItems', spaceKey: 's', cursor: null, archived: 'only' })).toEqual({ op: 'listItems', spaceKey: 's', cursor: null, archived: 'only' })
    expect(readWorkCall({ op: 'listSpaces', archived: 'all' })).toEqual({ op: 'listSpaces', archived: 'all' })
    expect(readWorkCall({ op: 'listSpaces' })).toEqual({ op: 'listSpaces' })
  })

  it('렌더러 요청으로 와도 출처 전에 invalid_request', async () => {
    const { harness, localId } = localSetup()
    const response = await harness.service.request({ requestId: 'x', connectionId: localId, call: { op: 'deleteItem', itemId: 'i' } })
    expect(response).toMatchObject({ ok: false, error: { kind: 'invalid_request' } })
  })
})

describe('LIFE-862 C8ⓐ 지운 일감의 활동 기록이 같은 키 새 일감에 붙지 않는다', () => {
  it('앱 경로 — 일감·스페이스 삭제가 그 일감의 활동 기록(작업 id·키)을 지우고, 같은 접두사로 다시 만든 DEMO-1 의 이력·활동에 옛 기록이 없다', async () => {
    const { harness, localId, ok, spaceKey, create } = localSetup()
    const demo = await spaceKey('DEMO')
    const old = await create({ space: demo, title: '옛 일감' })
    await ok({ op: 'updateItem', itemId: old.id, fields: { title: '옛 일감 고침' }, ifVersion: null })
    harness.service.recordEvent({ connectionId: localId, itemId: null, itemKey: 'DEMO-1', eventKey: 'ev-old', change: AUTO_LINK, at: Date.parse('2026-01-01T00:00:00Z') })
    expect(harness.activity.records.filter((record) => record.itemId === old.id || record.itemKey === 'DEMO-1').length).toBe(3)
    await ok({ op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'DEMO' })
    expect(harness.activity.records.filter((record) => record.itemId === old.id || record.itemKey === 'DEMO-1')).toEqual([])
    const again = await spaceKey('DEMO')
    const fresh = await create({ space: again, title: '새 일감' })
    expect(fresh.key).toBe('DEMO-1')
    const activity = harness.service.activity({ connectionId: localId, itemId: fresh.id, itemKey: 'DEMO-1' })
    expect(activity.ok ? activity.records.map((record) => record.change.field) : null).toEqual(['created'])
    const history = await ok({ op: 'listHistory', itemId: fresh.id })
    expect(history).toEqual({ op: 'listHistory', entries: [] })
  })

  it('앱 경로 — 일감 삭제도 그 일감의 활동 기록(작업 id·키)을 지운다', async () => {
    const { harness, localId, ok, spaceKey, create } = localSetup()
    const demo = await spaceKey('DEMO')
    const gone = await create({ space: demo, title: '지울 일감' })
    const kept = await create({ space: demo, title: '남길 일감' })
    harness.service.recordEvent({ connectionId: localId, itemId: null, itemKey: 'DEMO-1', eventKey: 'ev-1', change: AUTO_LINK })
    harness.service.recordEvent({ connectionId: localId, itemId: null, itemKey: 'DEMO-2', eventKey: 'ev-2', change: { ...AUTO_LINK, branch: 'DEMO-2-x' } })
    await ok({ op: 'deleteItem', itemId: gone.id, confirmKey: 'DEMO-1' })
    expect(harness.activity.records.filter((record) => record.itemId === gone.id || record.itemKey === 'DEMO-1')).toEqual([])
    expect(harness.activity.records.filter((record) => record.itemId === kept.id || record.itemKey === 'DEMO-2').map((record) => record.change.field).sort()).toEqual(['created', 'run'])
  })

  it('CLI 경로 — main 이 모르는 삭제여도, 키로 남긴 옛 기록은 새 일감이 만들어진 시각보다 앞서 거른다(시각을 안 주면 붙는다 — 양성 대조)', async () => {
    const { harness, localId, ok, spaceKey, create, direct } = localSetup()
    const demo = await spaceKey('DEMO')
    const old = await create({ space: demo, title: '옛 일감' })
    harness.service.recordEvent({ connectionId: localId, itemId: null, itemKey: 'DEMO-1', eventKey: 'ev-old', change: AUTO_LINK, at: Date.parse('2026-01-01T00:00:00Z') })
    expect(direct({ op: 'deleteItem', itemId: old.id, confirmKey: 'DEMO-1' })).toMatchObject({ ok: true })
    expect(direct({ op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'DEMO' })).toMatchObject({ ok: true })
    // main 은 모른다 — 기록이 남아 있다.
    expect(harness.activity.records.filter((record) => record.itemKey === 'DEMO-1').length).toBe(1)
    const again = await spaceKey('DEMO')
    const fresh = await create({ space: again, title: '새 일감' })
    expect(fresh.key).toBe('DEMO-1')
    expect(typeof fresh.createdAt).toBe('string')
    harness.service.recordEvent({ connectionId: localId, itemId: null, itemKey: 'DEMO-1', eventKey: 'ev-new', change: { ...AUTO_LINK, branch: 'DEMO-1-new' }, at: Date.parse(fresh.createdAt ?? '') + 1000 })
    const filtered = harness.service.activity({ connectionId: localId, itemId: fresh.id, itemKey: 'DEMO-1', itemCreatedAt: fresh.createdAt })
    expect(filtered.ok ? filtered.records.map((record) => record.eventKey ?? record.change.field) : null).toEqual(['created', 'ev-new'])
    const unfiltered = harness.service.activity({ connectionId: localId, itemId: fresh.id, itemKey: 'DEMO-1' })
    expect(unfiltered.ok ? unfiltered.records.map((record) => record.eventKey ?? record.change.field) : null).toEqual(['ev-old', 'created', 'ev-new'])
    expect(await ok({ op: 'listHistory', itemId: fresh.id })).toEqual({ op: 'listHistory', entries: [] })
  })

  it('활동 질의의 itemCreatedAt 손검증 — 시각이 아니면 거절', () => {
    const { harness, localId } = localSetup()
    expect(harness.service.activity({ connectionId: localId, itemId: 'i', itemKey: 'DEMO-1', itemCreatedAt: 'yesterday' })).toMatchObject({ ok: false, error: { kind: 'invalid_request' } })
  })
})

describe('LIFE-862 C8ⓑ 스페이스 삭제가 main 설정의 그 스페이스 키를 지운다', () => {
  it('hiddenSpaceKeys·레포 기본 스페이스에서 그 키만 빠지고 다른 스페이스 값은 그대로 · 설정 요약에서도 빠진다', async () => {
    const { harness, localId, ok, spaceKey } = localSetup()
    const demo = await spaceKey('DEMO')
    const alt = await spaceKey('ALT')
    const third = await spaceKey('THIRD')
    await ok({ op: 'listSpaces' })
    expect(harness.service.setSpaceHidden({ connectionId: localId, spaceKey: demo, hidden: true })).toEqual({ ok: true })
    expect(harness.service.setSpaceHidden({ connectionId: localId, spaceKey: third, hidden: true })).toEqual({ ok: true })
    expect(harness.service.setRepoDefault({ repoRoot: '/tmp/l862-repo-a', target: { connectionId: localId, spaceKey: demo } })).toEqual({ ok: true })
    expect(harness.service.setRepoDefault({ repoRoot: '/tmp/l862-repo-b', target: { connectionId: localId, spaceKey: alt } })).toEqual({ ok: true })
    await ok({ op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'DEMO' })
    const stored = harness.store.data.connections.find((row) => row.id === localId)
    expect(stored?.hiddenSpaceKeys).toEqual([third])
    expect(harness.store.data.repoDefaults).toEqual({ 'repo-b': { connectionId: localId, spaceKey: alt } })
    const summary = harness.service.settings().connections.find((connection) => connection.id === localId)
    expect(summary?.spaces?.map((space) => space.keyPrefix)).toEqual(['ALT', 'THIRD'])
    expect(harness.service.settings().repoDefaults).toEqual([{ repoRoot: '/tmp/l862-repo-b', connectionId: localId, spaceKey: alt }])
  })

  it('거절된 삭제(확인 접두사 다름)는 설정을 건드리지 않는다', async () => {
    const { harness, localId, ok, send, spaceKey } = localSetup()
    const demo = await spaceKey('DEMO')
    await spaceKey('ALT')
    await ok({ op: 'listSpaces' })
    harness.service.setSpaceHidden({ connectionId: localId, spaceKey: demo, hidden: true })
    harness.service.setRepoDefault({ repoRoot: '/tmp/l862-repo-a', target: { connectionId: localId, spaceKey: demo } })
    expect(await send({ op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'ALT' })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(harness.store.data.connections.find((row) => row.id === localId)?.hiddenSpaceKeys).toEqual([demo])
    expect(harness.store.data.repoDefaults).toEqual({ 'repo-a': { connectionId: localId, spaceKey: demo } })
  })
})

describe('LIFE-862 C8ⓒ 브랜치 자동 연결 — 지운 키는 일감을 찾지 못해 연결하지 않는다', () => {
  it('일감 삭제 뒤 DEMO-1 브랜치: 키 모양은 맞지만 출처에 없어 저장 실패(없는 키와 같음) · 스페이스 삭제 뒤: 키 모양에서 빠져 null · LA 키는 그대로 LA', async () => {
    const { harness, localId, ok, spaceKey, create, resolve } = localSetup({ withLa: true })
    const demo = await spaceKey('DEMO')
    const gone = await create({ space: demo, title: '지울 일감' })
    expect(resolve('DEMO-1-feature')).toMatchObject({ mode: 'auto', connectionId: localId, key: 'DEMO-1' })
    await ok({ op: 'deleteItem', itemId: gone.id, confirmKey: 'DEMO-1' })
    const link = { kind: 'worktree' as const, path: '/tmp/l862-wt', repoRoot: '/tmp/l862-repo-a' }
    // base 의 「없는 키」(DEMO-99)와 같은 결과.
    const missing = await harness.service.storeAutoLink({ connectionId: localId, key: 'DEMO-99', link })
    const deleted = await harness.service.storeAutoLink({ connectionId: localId, key: 'DEMO-1', link })
    expect(missing).toEqual({ state: 'failed', message: '출처에서 DEMO-99 를 찾지 못했습니다.' })
    expect(deleted).toEqual({ state: 'failed', message: '출처에서 DEMO-1 를 찾지 못했습니다.' })
    await ok({ op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'DEMO' })
    expect(resolve('DEMO-1-feature')).toBeNull()
    expect(harness.service.settings().sources.find((source) => source.id === 'local')?.keyPattern).toBeNull()
    expect(resolve('LIFE-4242-demo-branch')).toMatchObject({ connectionId: 'la-conn', key: 'LIFE-4242' })
    // 같은 접두사로 다시 만들면 새 일감에 붙는다(키 모양이 돌아온다).
    const again = await spaceKey('DEMO')
    const fresh = await create({ space: again, title: '새 일감' })
    expect(resolve('DEMO-1-feature')).toMatchObject({ connectionId: localId, key: 'DEMO-1' })
    expect(await harness.service.storeAutoLink({ connectionId: localId, key: 'DEMO-1', link })).toEqual({ state: 'saved', message: null })
    const after = await ok({ op: 'getItem', itemId: fresh.id })
    expect(after.op === 'getItem' ? after.item.workLinks.map((record) => record.link) : null).toEqual([link])
  })
})
