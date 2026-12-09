// LIFE-862 C9 — 실제 CLI 진입점(자식 프로세스)으로 보관·꺼내기·삭제·스페이스 수정 명령을 격리 런타임에 친다(work.test.ts 방식).
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { jsonOf, runCorral } from './spawn-cli.js'
import { workModule } from './index.js'
import { LOCAL_WORK_COMMAND } from '../../shared/local-work.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l862w-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

/** DEMO·ALT 두 스페이스 — DEMO 에 에픽 DEMO-1 아래 작업 DEMO-2, 작업 DEMO-3. ALT 에 ALT-1. 런타임을 띄우기 전에 저장소로 심는다. */
function seed(data: string): { demo: string; alt: string } {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const space = (prefix: string): string => {
      const made = store.insertSpace({ prefix, name: `${prefix} space` })
      if (!made.ok) throw new Error(made.error.message)
      return made.space.key
    }
    const demo = space('DEMO')
    const alt = space('ALT')
    const epic = store.answer({ call: { op: 'createItem', spaceKey: demo, parentId: null, kindKey: 'epic', title: 'Parent' }, writeId: null })
    if (!epic.ok || epic.result.op !== 'createItem') throw new Error('seed epic')
    store.answer({ call: { op: 'createItem', spaceKey: demo, parentId: epic.result.item.id, kindKey: 'task', title: 'Child' }, writeId: null })
    store.answer({ call: { op: 'createItem', spaceKey: demo, parentId: null, kindKey: 'task', title: 'Loose' }, writeId: null })
    store.answer({ call: { op: 'createItem', spaceKey: alt, parentId: null, kindKey: 'task', title: 'Other' }, writeId: null })
    return { demo, alt }
  } finally {
    opened.db.close()
  }
}

async function runtimeOn(data: string) {
  const registry = process.env.CORRAL_REGISTRY
  process.env.CORRAL_REGISTRY = path.join(data, 'repos.json')
  cleanups.push(() => { if (registry === undefined) delete process.env.CORRAL_REGISTRY; else process.env.CORRAL_REGISTRY = registry })
  const runtime = await startRuntime({ userData: data })
  cleanups.push(() => runtime.close())
  return runtime
}

const corral = (data: string, ...args: string[]) => runCorral({ args, userData: data })
const ok = async (data: string, ...args: string[]) => {
  const run = await corral(data, ...args, '--json')
  expect(run.code, run.stdout + run.stderr).toBe(0)
  const body = jsonOf(run)
  expect(body.ok).toBe(true)
  return body.result
}
const refused = async ({ data, args, code, message }: { data: string; args: string[]; code: string; message?: string }) => {
  const run = await corral(data, ...args, '--json')
  expect(run.code, args.join(' ')).toBe(1)
  expect(jsonOf(run), args.join(' ')).toMatchObject({ ok: false, error: message === undefined ? { code } : { code, message }, _meta: { outcome: 'not_started' } })
}
const keys = (result: unknown): string[] => {
  if (typeof result !== 'object' || result === null || !('items' in result) || !Array.isArray(result.items)) throw new Error('no items')
  return result.items.map((entry: { key?: unknown }) => String(entry.key))
}
const prefixes = (result: unknown): string[] => {
  if (typeof result !== 'object' || result === null || !('spaces' in result) || !Array.isArray(result.spaces)) throw new Error('no spaces')
  return result.spaces.map((entry: { keyPrefix?: unknown }) => String(entry.keyPrefix))
}

describe('LIFE-862 C9 CLI — 실제 CLI · 격리 런타임', () => {
  it('ⓐⓒ 일감 보관·꺼내기·삭제 — 성공·거절(겹친 보관·확인 키 불일치·자식 있음) · 목록 --archived · 결과는 계약 결과 그대로', async () => {
    const data = userData()
    const { demo } = seed(data)
    await runtimeOn(data)
    expect(await ok(data, 'work', 'archive', 'DEMO-3', '--write-id', 'cli-archive')).toMatchObject({ op: 'archiveItem', item: { key: 'DEMO-3', archived: true } })
    expect(keys(await ok(data, 'work', 'list', '--space', 'DEMO'))).toEqual(['DEMO-1', 'DEMO-2'])
    expect(keys(await ok(data, 'work', 'list', '--space', demo, '--archived', 'only'))).toEqual(['DEMO-3'])
    expect(keys(await ok(data, 'work', 'list', '--space', demo, '--archived', 'all'))).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect(keys(await ok(data, 'work', 'list', '--space', demo, '--query', 'Loose', '--archived', 'only'))).toEqual(['DEMO-3'])
    expect(keys(await ok(data, 'work', 'list', '--space', demo, '--query', 'Loose'))).toEqual([])
    expect(await ok(data, 'work', 'get', 'DEMO-3')).toMatchObject({ op: 'getItem', item: { key: 'DEMO-3', archived: true } })
    await refused({ data, args: ['work', 'archive', 'DEMO-3'], code: 'work_rejected', message: 'DEMO-3 은(는) 이미 보관된 작업입니다.' })
    expect(await ok(data, 'work', 'unarchive', 'demo-3')).toMatchObject({ op: 'unarchiveItem', item: { key: 'DEMO-3' } })
    await refused({ data, args: ['work', 'unarchive', 'DEMO-3'], code: 'work_rejected', message: 'DEMO-3 은(는) 보관된 작업이 아닙니다.' })
    const history = await ok(data, 'work', 'history', 'DEMO-3')
    expect(history).toMatchObject({ op: 'listHistory', entries: [{ field: 'archive', from: null, to: '보관함', writeId: 'cli-archive' }, { field: 'archive', from: '보관함', to: null }] })

    await refused({ data, args: ['work', 'delete', 'DEMO-3', '--confirm', 'DEMO-2'], code: 'work_rejected', message: '확인 키가 지울 작업의 키(DEMO-3)와 다릅니다 — 아무것도 지우지 않았습니다.' })
    await refused({ data, args: ['work', 'delete', 'DEMO-3'], code: 'invalid_argument' })
    await refused({ data, args: ['work', 'delete', 'DEMO-1', '--confirm', 'DEMO-1'], code: 'work_rejected', message: '하위 작업 1개를 먼저 옮기거나 지우세요 — DEMO-1 을(를) 지우지 않았습니다.' })
    expect(keys(await ok(data, 'work', 'list', '--space', demo))).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    const deleted = await ok(data, 'work', 'delete', 'DEMO-3', '--confirm', 'demo-3')
    expect(deleted).toMatchObject({ op: 'deleteItem', key: 'DEMO-3' })
    expect(Object.keys(deleted ?? {}).sort()).toEqual(['itemId', 'key', 'op'])
    await refused({ data, args: ['work', 'get', 'DEMO-3'], code: 'not_found' })
    expect(await ok(data, 'work', 'create', '--space', demo, '--title', 'After')).toMatchObject({ op: 'createItem', item: { key: 'DEMO-4' } })
  }, 60_000)

  it('ⓐ 스페이스 수정·보관·꺼내기·삭제 — 성공·거절(접두사 칸 없음·보관 스페이스 만들기·확인 접두사 불일치) · spaces --archived', async () => {
    const data = userData()
    const { demo, alt } = seed(data)
    await runtimeOn(data)
    expect(await ok(data, 'work', 'space-update', '--space', 'DEMO', '--name', 'Demo renamed', '--description', 'notes')).toMatchObject({ op: 'updateSpace', space: { key: demo, name: 'Demo renamed', description: 'notes', keyPrefix: 'DEMO' } })
    expect(await ok(data, 'work', 'space-update', '--space', demo, '--description', 'none')).toMatchObject({ op: 'updateSpace', space: { description: null } })
    await refused({ data, args: ['work', 'space-update', '--space', demo], code: 'invalid_argument' })
    await refused({ data, args: ['work', 'space-update', '--space', demo, '--name', '   '], code: 'work_rejected', message: '스페이스 이름을 1~200자로 쓰세요.' })
    const unknownFlag = await corral(data, 'work', 'space-update', '--space', demo, '--prefix', 'NEW', '--json')
    expect(unknownFlag.code).toBe(1)
    expect(jsonOf(unknownFlag)).toMatchObject({ ok: false })

    expect(await ok(data, 'work', 'space-archive', '--space', 'ALT')).toMatchObject({ op: 'archiveSpace', space: { key: alt, archived: true } })
    expect(prefixes(await ok(data, 'work', 'spaces'))).toEqual(['DEMO'])
    expect(prefixes(await ok(data, 'work', 'spaces', '--archived', 'only'))).toEqual(['ALT'])
    expect(prefixes(await ok(data, 'work', 'spaces', '--archived', 'all'))).toEqual(['DEMO', 'ALT'])
    await refused({ data, args: ['work', 'create', '--space', 'ALT', '--title', 'No'], code: 'work_rejected', message: '보관된 스페이스에는 작업을 만들 수 없습니다 — 먼저 스페이스를 꺼내세요.' })
    expect(keys(await ok(data, 'work', 'list', '--space', 'ALT'))).toEqual(['ALT-1'])
    await refused({ data, args: ['work', 'space-archive', '--space', 'ALT'], code: 'work_rejected', message: 'ALT 스페이스는 이미 보관됐습니다.' })
    expect(await ok(data, 'work', 'space-unarchive', '--space', 'alt')).toMatchObject({ op: 'unarchiveSpace', space: { key: alt } })
    await refused({ data, args: ['work', 'spaces', '--archived', 'yes'], code: 'invalid_argument' })

    await refused({ data, args: ['work', 'space-delete', '--space', 'DEMO', '--confirm', 'ALT'], code: 'work_rejected', message: '확인 접두사가 지울 스페이스의 접두사(DEMO)와 다릅니다 — 아무것도 지우지 않았습니다.' })
    await refused({ data, args: ['work', 'space-delete', '--space', 'DEMO'], code: 'invalid_argument' })
    expect(prefixes(await ok(data, 'work', 'spaces'))).toEqual(['DEMO', 'ALT'])
    const removed = await ok(data, 'work', 'space-delete', '--space', 'DEMO', '--confirm', 'demo')
    expect(removed).toMatchObject({ op: 'deleteSpace', spaceKey: demo })
    expect(prefixes(await ok(data, 'work', 'spaces', '--archived', 'all'))).toEqual(['ALT'])
    await refused({ data, args: ['work', 'get', 'DEMO-1'], code: 'not_found' })
    await ok(data, 'work', 'space-delete', '--space', 'ALT', '--confirm', 'ALT')
    expect(prefixes(await ok(data, 'work', 'spaces', '--archived', 'all'))).toEqual([])
  }, 60_000)

  it('ⓑ agent-context 등록 · 새 쓰기 명령은 isMutation true · 같은 lane(local-work)', async () => {
    const data = userData()
    const run = await corral(data, 'agent-context', '--json')
    expect(run.code).toBe(0)
    const schema: { commands: { command: string; usage: string; notes: string[] }[] } = JSON.parse(run.stdout)
    const added = ['work archive', 'work unarchive', 'work delete', 'work space-update', 'work space-archive', 'work space-unarchive', 'work space-delete']
    for (const name of added) {
      const spec = schema.commands.find((entry) => entry.command === name)
      expect(spec, name).toBeDefined()
      expect(spec?.usage).toMatch(/^corral work /)
    }
    for (const name of ['work delete', 'work space-delete']) expect(schema.commands.find((entry) => entry.command === name)?.notes.join(' ')).toContain('cannot be undone')
    for (const name of ['work list', 'work spaces']) expect(schema.commands.find((entry) => entry.command === name)?.usage).toContain('--archived exclude|only|all')
    const module = workModule({ answer: () => ({ ok: false, error: { kind: 'unsupported', message: 'x', status: null } }) })
    for (const command of added) {
      const invocation = { command, flags: {}, args: [], cwd: '/' }
      expect(module.isMutation?.(invocation), command).toBe(true)
      expect(module.serialKey?.(invocation), command).toBe('local-work')
    }
    expect(module.isMutation?.({ command: 'work spaces', flags: { archived: 'all' }, args: [], cwd: '/' })).toBe(false)
  })
})

describe('LIFE-862 C9 — 같은 접두사로 다시 만든 스페이스는 1번부터(CLI 로 지운 뒤)', () => {
  it('CLI space-delete 뒤 같은 접두사 스페이스를 넣고 CLI create → DEMO-1', async () => {
    const data = userData()
    const { demo } = seed(data)
    const runtime = await runtimeOn(data)
    await ok(data, 'work', 'space-delete', '--space', demo, '--confirm', 'DEMO')
    // 앱이 쓰는 길(런타임 `work local` — createSpace)로 같은 접두사 스페이스를 다시 만든다.
    const made = await runtime.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: '/', stdin: JSON.stringify({ call: { op: 'createSpace', name: 'Again', prefix: 'DEMO' }, writeId: null }) })
    expect(made).toMatchObject({ ok: true, result: { outcome: { ok: true, result: { op: 'createSpace', space: { keyPrefix: 'DEMO' } } } } })
    expect(await ok(data, 'work', 'create', '--space', 'DEMO', '--title', 'First again')).toMatchObject({ op: 'createItem', item: { key: 'DEMO-1' } })
  }, 60_000)
})
