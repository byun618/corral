// 종류 바꾸기 CLI (기준 C6) — 실제 CLI 진입점(자식 프로세스)으로 `corral work kind` 를 격리 런타임에 친다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { jsonOf, runCorral } from './spawn-cli.js'
import { workModule } from './index.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcw-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

/** DEMO-1 checkpoint ─ DEMO-2 task · DEMO-3 task(부모 없음). */
function seed(data: string): void {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix: 'DEMO', name: 'DEMO space' })
    if (!made.ok) throw new Error(made.error.message)
    const create = (kindKey: string, parentId: string | null): string => {
      const answer = store.answer({ call: { op: 'createItem', spaceKey: made.space.key, parentId, kindKey, title: kindKey }, writeId: null })
      if (!answer.ok || answer.result.op !== 'createItem') throw new Error('seed')
      return answer.result.item.id
    }
    const checkpoint = create('checkpoint', null)
    create('task', checkpoint)
    create('task', null)
  } finally {
    opened.db.close()
  }
}

async function runtimeOn(data: string): Promise<void> {
  const registry = process.env.CORRAL_REGISTRY
  process.env.CORRAL_REGISTRY = path.join(data, 'repos.json')
  cleanups.push(() => { if (registry === undefined) delete process.env.CORRAL_REGISTRY; else process.env.CORRAL_REGISTRY = registry })
  const runtime = await startRuntime({ userData: data })
  cleanups.push(() => runtime.close())
}

const corral = (data: string, ...args: string[]) => runCorral({ args, userData: data })

describe('corral work kind (C6)', () => {
  it('agent-context·--help 에 보이고 쓰기 명령으로 표시된다', async () => {
    const data = userData()
    const context = await corral(data, 'agent-context', '--json')
    expect(context.code).toBe(0)
    const schema: { commands: { command: string; usage: string; flags: string[]; notes: string[] }[] } = JSON.parse(context.stdout)
    const spec = schema.commands.find((entry) => entry.command === 'work kind')
    expect(spec).toMatchObject({ usage: expect.stringMatching(/^corral work kind <KEY\|ID> --to KIND \[--if-version VALUE\] \[--write-id VALUE\]/), flags: expect.arrayContaining(['to', 'if-version', 'write-id', 'json']) })
    expect(spec?.notes.join(' ')).toContain('child keys')
    const help = await corral(data, '--help')
    expect(help.stdout).toContain('corral work kind')
    const module = workModule({ answer: () => ({ ok: false, error: { kind: 'unsupported', message: 'x', status: null } }) })
    expect(module.isMutation?.({ command: 'work kind', flags: {}, args: [], cwd: '/' })).toBe(true)
  }, 60_000)

  it('ⓐ 성공 ⓑ 규칙 거절(사유) ⓒ 같은 종류(판 그대로) ⓓ --to 없음 → 연결 전 거절 · 낡은 판 → 충돌', async () => {
    const data = userData()
    seed(data)
    await runtimeOn(data)
    const get = async (key: string): Promise<{ version: string; kind: { key: string } }> => {
      const parsed: { result: { item: { version: string; kind: { key: string } } } } = JSON.parse((await corral(data, 'work', 'get', key, '--json')).stdout)
      return parsed.result.item
    }

    // ⓐ 성공 — item.kind.key 가 새 값, 판 +1, 변경 기록 kind 줄(writeId).
    const before = await get('DEMO-3')
    const done = await corral(data, 'work', 'kind', 'DEMO-3', '--to', 'checkpoint', '--if-version', before.version, '--write-id', 'cli-kind-1', '--json')
    expect(done.code, done.stdout + done.stderr).toBe(0)
    expect(jsonOf(done)).toMatchObject({ ok: true, result: { op: 'changeKind', item: { key: 'DEMO-3', kind: { key: 'checkpoint', label: '체크포인트' }, version: String(Number(before.version) + 1) } } })
    const history: { result: { entries: { field: string }[] } } = JSON.parse((await corral(data, 'work', 'history', 'DEMO-3', '--json')).stdout)
    expect(history.result.entries.filter((entry) => entry.field === 'kind')).toMatchObject([{ from: '작업', to: '체크포인트', writeId: 'cli-kind-1' }])

    // ⓑ 규칙 거절 — 자식이 있는 체크포인트 → 작업: 사유에 자식 키, 저장 0.
    const parent = await get('DEMO-1')
    const refused = await corral(data, 'work', 'kind', 'DEMO-1', '--to', 'task', '--json')
    expect(refused.code).toBe(1)
    expect(jsonOf(refused)).toMatchObject({ ok: false, error: { code: 'work_rejected', message: expect.stringContaining('DEMO-2') }, _meta: { outcome: 'not_started' } })
    expect(await get('DEMO-1')).toEqual(parent)

    // ⓒ 같은 종류 — 성공, 판 그대로.
    const same = await corral(data, 'work', 'kind', 'DEMO-1', '--to', 'checkpoint', '--json')
    expect(jsonOf(same)).toMatchObject({ ok: true, result: { item: { version: parent.version, kind: { key: 'checkpoint' } } } })

    // ⓓ --to 없음·빈 값 → 연결 전 invalid_argument.
    for (const args of [['work', 'kind', 'DEMO-1'], ['work', 'kind', 'DEMO-1', '--to', '']]) {
      const run = await corral(data, ...args, '--json')
      expect(run.code, args.join(' ')).not.toBe(0)
      expect(jsonOf(run), args.join(' ')).toMatchObject({ ok: false, error: { code: 'invalid_argument', message: expect.stringContaining('--to') }, _meta: { outcome: 'not_started' } })
    }
    expect(await get('DEMO-1')).toEqual(parent)

    // 낡은 판 → 충돌(지금 값 실음).
    const stale = await corral(data, 'work', 'kind', 'DEMO-3', '--to', 'epic', '--if-version', before.version, '--json')
    expect(jsonOf(stale)).toMatchObject({ ok: false, error: { code: 'work_conflict' } })
    expect((await get('DEMO-3')).kind.key).toBe('checkpoint')
  }, 60_000)
})
