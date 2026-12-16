// 코멘트 수정·삭제 CLI(C5 · 묶음 B6) — 실제 CLI 진입점(자식 프로세스)으로 격리 런타임(임시 userData)에 친다(archive-delete.test.ts 방식).
// 거절은 오류 코드와 사유 문구를 리터럴로 단언한다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { jsonOf, runCorral } from './spawn-cli.js'
import { WORK_SPECS, validateWork } from './index.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c20w-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

/** DEMO 에 DEMO-1·DEMO-2, DEMO-1 에 코멘트 둘, DEMO-2 에 하나. 런타임을 띄우기 전에 저장소로 심는다. */
function seed(data: string): { first: string; second: string; other: string } {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix: 'DEMO', name: 'DEMO space' })
    if (!made.ok) throw new Error(made.error.message)
    const ids = ['One', 'Two'].map((title) => {
      const created = store.answer({ call: { op: 'createItem', spaceKey: made.space.key, parentId: null, kindKey: 'task', title }, writeId: null })
      if (!created.ok || created.result.op !== 'createItem') throw new Error('seed')
      return created.result.item.id
    })
    const comment = (itemId: string, body: string): string => {
      const added = store.answer({ call: { op: 'addComment', itemId, body }, writeId: null })
      if (!added.ok || added.result.op !== 'addComment') throw new Error('seed comment')
      return added.result.comment.id
    }
    return { first: comment(ids[0] ?? '', 'first'), second: comment(ids[0] ?? '', 'second'), other: comment(ids[1] ?? '', 'other') }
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
const bodies = (result: unknown): string[] => {
  if (typeof result !== 'object' || result === null || !('comments' in result) || !Array.isArray(result.comments)) throw new Error('no comments')
  return result.comments.map((entry: { body?: unknown }) => String(entry.body))
}

describe('C5 CLI — 코멘트 수정·삭제', () => {
  it('명령 표(--help 시그니처) — comment-update · comment-delete 의 usage·flags·notes, 둘 다 쓰기', () => {
    const update = WORK_SPECS.find((spec) => spec.command === 'work comment-update')
    const remove = WORK_SPECS.find((spec) => spec.command === 'work comment-delete')
    expect(update?.usage).toBe('corral work comment-update <KEY|ID> --comment ID (--body VALUE | --stdin) [--json] [--timeout-ms VALUE] [--socket VALUE] [--instance VALUE]')
    expect(remove?.usage).toBe('corral work comment-delete <KEY|ID> --comment ID [--json] [--timeout-ms VALUE] [--socket VALUE] [--instance VALUE]')
    expect(update?.flags).toEqual(expect.arrayContaining(['comment', 'body', 'stdin']))
    expect(remove?.flags).toEqual(expect.arrayContaining(['comment']))
    expect(remove?.flags).not.toContain('body')
    expect(remove?.notes.join(' ')).toContain('cannot be undone')
    expect(update?.notes.join(' ')).toMatch(/not idempotent.*do not resend/)
  })

  it('연결 전 손검증 — --comment 없음·빈 값, --body 없음·공백뿐 · body 와 stdin 둘 다 → invalid_argument', () => {
    const inv = (command: string, flags: Record<string, string | boolean>) => ({ command, flags, args: ['DEMO-1'], cwd: '/' })
    const cases: [string, Record<string, string | boolean>, string][] = [
      ['work comment-update', { body: 'x' }, 'work comment-update needs --comment ID (comments[].id of corral work comments)'],
      ['work comment-update', { comment: '  ', body: 'x' }, 'work comment-update needs --comment ID (comments[].id of corral work comments)'],
      ['work comment-update', { comment: 'c' }, 'work comment-update needs exactly one of --body, --stdin'],
      ['work comment-update', { comment: 'c', body: ' \t ' }, 'work comment-update --body must not be empty or only whitespace'],
      ['work comment-delete', {}, 'work comment-delete needs --comment ID (comments[].id of corral work comments)'],
    ]
    for (const [command, flags, message] of cases) expect(() => validateWork(inv(command, flags)), `${command} ${JSON.stringify(flags)}`).toThrow(message)
    expect(() => validateWork(inv('work comment-update', { comment: 'c', body: 'x' }))).not.toThrow()
    expect(() => validateWork(inv('work comment-delete', { comment: 'c' }))).not.toThrow()
  })

  it('실제 CLI — 수정 → 저장소 본문, 삭제 → 목록에서 빠짐 · 거절(공백 본문·stdin 공백·없는 코멘트·다른 일감의 코멘트·다시 삭제·없는 일감)', async () => {
    const data = userData()
    const { first, second, other } = seed(data)
    await runtimeOn(data)
    expect(await ok(data, 'work', 'comment-update', 'DEMO-1', '--comment', first, '--body', 'first — edited')).toMatchObject({ op: 'updateComment', comment: { id: first, body: 'first — edited', author: null } })
    expect(bodies(await ok(data, 'work', 'comments', 'DEMO-1'))).toEqual(['first — edited', 'second'])
    const piped = await runCorral({ args: ['work', 'comment-update', 'demo-1', '--comment', second, '--stdin', '--json'], userData: data, input: 'from stdin\n' })
    expect(piped.code, piped.stdout + piped.stderr).toBe(0)
    expect(bodies(await ok(data, 'work', 'comments', 'DEMO-1'))).toEqual(['first — edited', 'from stdin\n'])

    await refused({ data, args: ['work', 'comment-update', 'DEMO-1', '--comment', first, '--body', '   '], code: 'invalid_argument', message: 'work comment-update --body must not be empty or only whitespace' })
    const blank = await runCorral({ args: ['work', 'comment-update', 'DEMO-1', '--comment', first, '--stdin', '--json'], userData: data, input: ' \n\t' })
    expect(blank.code).toBe(1)
    expect(jsonOf(blank)).toMatchObject({ ok: false, error: { code: 'invalid_argument', message: 'Comment body must not be empty or only whitespace' }, _meta: { outcome: 'not_started' } })
    await refused({ data, args: ['work', 'comment-update', 'DEMO-1', '--body', 'x'], code: 'invalid_argument' })
    await refused({ data, args: ['work', 'comment-update', 'DEMO-1', '--comment', 'no-such', '--body', 'x'], code: 'work_rejected', message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' })
    await refused({ data, args: ['work', 'comment-update', 'DEMO-1', '--comment', other, '--body', 'x'], code: 'work_rejected', message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' })
    await refused({ data, args: ['work', 'comment-update', 'DEMO-9', '--comment', first, '--body', 'x'], code: 'not_found' })
    expect(bodies(await ok(data, 'work', 'comments', 'DEMO-2'))).toEqual(['other'])

    expect(await ok(data, 'work', 'comment-delete', 'DEMO-1', '--comment', second)).toEqual({ op: 'deleteComment', itemId: expect.any(String), commentId: second })
    expect(bodies(await ok(data, 'work', 'comments', 'DEMO-1'))).toEqual(['first — edited'])
    await refused({ data, args: ['work', 'comment-delete', 'DEMO-1', '--comment', second], code: 'work_rejected', message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' })
    await refused({ data, args: ['work', 'comment-delete', 'DEMO-1', '--comment', other], code: 'work_rejected', message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' })
    await refused({ data, args: ['work', 'comment-delete', 'DEMO-1'], code: 'invalid_argument' })
    expect(bodies(await ok(data, 'work', 'comments', 'DEMO-2'))).toEqual(['other'])
    // 이력 줄을 남기지 않는다(D7).
    expect(await ok(data, 'work', 'history', 'DEMO-1')).toEqual({ op: 'listHistory', entries: [] })
  }, 60_000)
})
