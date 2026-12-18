// CORR-41 C4ⓒⓔ·C5ⓐ·C6ⓑⓒⓔ — 세션 기록 행의 마지막 턴·메시지 수·작업 폴더 열기 (main). 기록은 전부 손으로 만든 fixture 다.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FOLDER_MISSING, FOLDER_UNKNOWN, turnLine, type SessionHistoryListResult, type SessionHistoryRow } from '../shared/session-history.js'
import { SCAN_HEAD_BYTES, SCAN_TAIL_BYTES, SessionHistory, openSessionFolder, registerSessionRowIpc } from './session-history.js'

let base = ''
let claudeDir = ''
let codexDir = ''
let work = ''

const jsonl = (records: unknown[]): string => records.map((record) => JSON.stringify(record)).join('\n') + '\n'
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (n: number): string => new Date(Date.UTC(2026, 11, 18, 1, 0, n)).toISOString()
/** 128KB 를 넘겨 앞뒤 창만 읽히게 하는 채움(첫 사람 프롬프트 뒤 attachment 한 줄). */
const PAD = 200 * 1024

/** Claude 기록을 레코드로 쌓는다 — 말풍선 모양은 `chat-parse` 의 판독 규칙 그대로. */
class ClaudeLog {
  readonly records: unknown[] = []
  private parent: string | null = null
  private n = 0
  constructor(readonly id: string, readonly cwd: string) {
    this.records.push({ type: 'last-prompt', sessionId: id })
  }
  private next(): { uuid: string; parentUuid: string | null; timestamp: string } {
    this.n += 1
    const value = { uuid: `r${this.n}`, parentUuid: this.parent, timestamp: at(this.n) }
    this.parent = value.uuid
    return value
  }
  prompt(text: string): this {
    this.records.push({ type: 'user', sessionId: this.id, cwd: this.cwd, entrypoint: 'cli', ...this.next(), message: { role: 'user', content: text } })
    return this
  }
  reply(input: { text: string; messageId?: string }): this {
    this.records.push({ type: 'assistant', sessionId: this.id, cwd: this.cwd, ...this.next(), message: { id: input.messageId ?? `m${this.n}`, role: 'assistant', model: 'claude-fixture-1', content: [{ type: 'text', text: input.text }] } })
    return this
  }
  tool(callId: string): this {
    this.records.push({ type: 'assistant', sessionId: this.id, cwd: this.cwd, ...this.next(), message: { id: `t${this.n}`, role: 'assistant', model: 'claude-fixture-1', content: [{ type: 'tool_use', id: callId, name: 'Bash', input: { command: 'ls' } }] } })
    this.records.push({ type: 'user', sessionId: this.id, cwd: this.cwd, ...this.next(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId, content: 'ok' }] } })
    return this
  }
  compact(): this {
    this.records.push({ type: 'system', subtype: 'compact_boundary', sessionId: this.id, ...this.next() })
    return this
  }
  interrupt(): this {
    this.records.push({ type: 'user', sessionId: this.id, cwd: this.cwd, ...this.next(), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
    return this
  }
  pad(bytes: number): this {
    this.records.push({ type: 'attachment', sessionId: this.id, ...this.next(), attachment: 'x'.repeat(bytes) })
    return this
  }
  text(): string {
    return jsonl(this.records)
  }
}

class CodexLog {
  readonly records: unknown[]
  private n = 0
  constructor(readonly id: string, readonly cwd: string) {
    this.records = [{ timestamp: at(0), type: 'session_meta', payload: { id, cwd, originator: 'codex-tui' } }]
  }
  private ts(): string {
    this.n += 1
    return at(this.n)
  }
  prompt(text: string): this {
    const timestamp = this.ts()
    this.records.push({ timestamp, type: 'turn_context', payload: { cwd: this.cwd, model: 'gpt-fixture' } })
    this.records.push({ timestamp, type: 'event_msg', payload: { type: 'task_started' } })
    this.records.push({ timestamp, type: 'event_msg', payload: { type: 'user_message', message: text } })
    return this
  }
  reply(text: string): this {
    this.records.push({ timestamp: this.ts(), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } })
    return this
  }
  tool(callId: string): this {
    this.records.push({ timestamp: this.ts(), type: 'response_item', payload: { type: 'function_call', name: 'shell', call_id: callId, arguments: JSON.stringify({ command: ['ls'] }) } })
    this.records.push({ timestamp: this.ts(), type: 'response_item', payload: { type: 'function_call_output', call_id: callId, output: 'ok' } })
    return this
  }
  compact(): this {
    this.records.push({ timestamp: this.ts(), type: 'compacted', payload: { message: 'summary' } })
    return this
  }
  interrupt(): this {
    this.records.push({ timestamp: this.ts(), type: 'event_msg', payload: { type: 'turn_aborted', reason: 'interrupted' } })
    return this
  }
  pad(bytes: number): this {
    this.records.push({ timestamp: this.ts(), type: 'response_item', payload: { type: 'reasoning', summary: [], encrypted_content: 'x'.repeat(bytes) } })
    return this
  }
  text(): string {
    return jsonl(this.records)
  }
}

const claudeFile = (id: string): string => path.join(claudeDir, 'projects', '-w', `${id}.jsonl`)
const codexFile = (id: string): string => path.join(codexDir, 'sessions', '2026', '12', '18', `rollout-2026-12-18T01-00-00-${id}.jsonl`)
function put(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

const newHistory = (): SessionHistory => new SessionHistory({ roots: () => ({ claudeDir, codexDir }), codexResumesWithoutCwd: true })
const rowsOf = (result: SessionHistoryListResult): SessionHistoryRow[] => (result.kind === 'ok' ? result.rows : [])
const rowOf = (result: SessionHistoryListResult, id: string): SessionHistoryRow => {
  const row = rowsOf(result).find((entry) => entry.id === id)
  if (row === undefined) throw new Error(`fixture row ${id}`)
  return row
}
const context = (): { repos: never[]; home: string } => ({ repos: [], home: base })

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c41-')))
  claudeDir = path.join(base, 'claude')
  codexDir = path.join(base, 'codex')
  work = path.join(base, 'work')
  fs.mkdirSync(work, { recursive: true })
})
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true })
})

// --- C5ⓐ 마지막 턴 = 상세 마지막 턴 ---------------------------------------------------------------------

type Scene = { name: string; claude: (log: ClaudeLog) => ClaudeLog; codex: (log: CodexLog) => CodexLog; role: 'prompt' | 'reply' }
const SCENES: Scene[] = [
  { name: '사람이 마지막', claude: (log) => log.prompt('첫 지시').reply({ text: '첫 응답' }).prompt('마지막 지시\n  두 줄'), codex: (log) => log.prompt('첫 지시').reply('첫 응답').prompt('마지막 지시\n  두 줄'), role: 'prompt' },
  { name: '응답이 마지막', claude: (log) => log.prompt('지시').reply({ text: '응답 본문\n\n다음 문단' }), codex: (log) => log.prompt('지시').reply('응답 본문\n\n다음 문단'), role: 'reply' },
  { name: '도구 뒤 응답', claude: (log) => log.prompt('지시').reply({ text: '먼저 볼게요' }).tool('call-1').reply({ text: '도구 뒤 결론' }), codex: (log) => log.prompt('지시').reply('먼저 볼게요').tool('call-1').reply('도구 뒤 결론'), role: 'reply' },
  { name: '압축 뒤', claude: (log) => log.prompt('지시').reply({ text: '압축 전 응답' }).compact(), codex: (log) => log.prompt('지시').reply('압축 전 응답').compact(), role: 'reply' },
  { name: '중단 뒤', claude: (log) => log.prompt('지시').reply({ text: '중단 전 응답' }).interrupt(), codex: (log) => log.prompt('지시').reply('중단 전 응답').interrupt(), role: 'reply' },
]

/** 상세 마지막 턴을 행과 같은 접기로. */
async function detailLast(input: { history: SessionHistory; provider: 'claude' | 'codex'; id: string }): Promise<{ role: string; text: string } | null> {
  const detail = await input.history.detail({ provider: input.provider, id: input.id }, context())
  if (detail.kind !== 'ok') throw new Error(detail.message)
  const last = detail.detail.recent.at(-1)
  return last === undefined ? null : { role: last.role, text: turnLine(last.text) }
}

describe('C5ⓐ 행 마지막 턴 = 같은 기록 상세 recent 마지막 항목 (역할·접은 글)', () => {
  for (const padded of [false, true])
    for (const scene of SCENES)
      it(`${scene.name}${padded ? ' · 128KB 넘는 기록(뒤 창만)' : ' · 통째로 읽는 기록'} — Claude·Codex`, async () => {
        const claudeId = uuid(1)
        const codexId = uuid(2)
        const claude = new ClaudeLog(claudeId, work).prompt('시작')
        const codex = new CodexLog(codexId, work).prompt('시작')
        if (padded) {
          claude.pad(PAD)
          codex.pad(PAD)
        }
        put(claudeFile(claudeId), scene.claude(claude).text())
        put(codexFile(codexId), scene.codex(codex).text())
        const history = newHistory()
        const result = await history.list({ providers: ['claude', 'codex'] })
        for (const [provider, id] of [['claude', claudeId], ['codex', codexId]] as const) {
          const row = rowOf(result, id)
          const last = await detailLast({ history, provider, id })
          expect(row.lastTurn).toEqual({ role: scene.role, text: last?.text })
          expect(last?.role).toBe(scene.role)
        }
        if (padded) expect(fs.statSync(claudeFile(claudeId)).size).toBeGreaterThan(SCAN_HEAD_BYTES + SCAN_TAIL_BYTES)
      })

  it('접기 — 개행·연속 공백은 한 칸, 300 자 상한', async () => {
    const id = uuid(3)
    put(claudeFile(id), new ClaudeLog(id, work).prompt('지시').reply({ text: `  가\n\n나\t다 ${'z'.repeat(400)}` }).text())
    const history = newHistory()
    const row = rowOf(await history.list({ providers: ['claude'] }), id)
    expect(row.lastTurn?.text).toBe(`가 나 다 ${'z'.repeat(400)}`.slice(0, 300))
    expect(row.lastTurn?.text).toBe((await detailLast({ history, provider: 'claude', id }))?.text)
  })

  it('마지막 레코드가 뒤 창(64KB)보다 크면 지어내지 않는다 — 앞 창의 프롬프트로 물러서지 않고 비운다(r1 보강 B3)', async () => {
    const id = uuid(4)
    put(claudeFile(id), new ClaudeLog(id, work).prompt('앞 지시').pad(PAD).reply({ text: `큰 응답 ${'y'.repeat(SCAN_TAIL_BYTES + 1000)}` }).text())
    const history = newHistory()
    const row = rowOf(await history.list({ providers: ['claude'] }), id)
    expect(row.lastTurn).toBeNull()
    expect((await detailLast({ history, provider: 'claude', id }))?.role).toBe('reply')
  })

  it('같은 message.id 조각이 뒤 창 시작에 걸친 응답(창의 첫 말풍선) — 앞 조각을 놓쳤을 수 있어 비운다', async () => {
    const id = uuid(5)
    const log = new ClaudeLog(id, work).prompt('앞 지시').reply({ text: `앞 조각 ${'a'.repeat(SCAN_TAIL_BYTES)}`, messageId: 'same' }).reply({ text: '뒤 조각', messageId: 'same' })
    log.records.splice(2, 0, { type: 'attachment', sessionId: id, uuid: 'pad', parentUuid: null, attachment: 'x'.repeat(PAD) })
    put(claudeFile(id), log.text())
    const history = newHistory()
    const row = rowOf(await history.list({ providers: ['claude'] }), id)
    expect(row.lastTurn).toBeNull()
  })

  it('말풍선이 없는 기록 — null', async () => {
    const id = uuid(6)
    put(claudeFile(id), jsonl([{ type: 'last-prompt', sessionId: id }, { type: 'mode', sessionId: id, mode: 'normal' }]))
    expect(rowOf(await newHistory().list({ providers: ['claude'] }), id).lastTurn).toBeNull()
  })
})

// --- C6 메시지 수 ---------------------------------------------------------------------------------------

function seedCounts(): { claudeId: string; codexId: string } {
  const claudeId = uuid(11)
  const codexId = uuid(12)
  put(claudeFile(claudeId), new ClaudeLog(claudeId, work).prompt('a').reply({ text: 'b' }).tool('c1').reply({ text: 'c' }).pad(PAD).prompt('d').reply({ text: 'e1', messageId: 'k' }).reply({ text: 'e2', messageId: 'k' }).interrupt().text())
  put(codexFile(codexId), new CodexLog(codexId, work).prompt('a').reply('b').tool('c1').reply('c').compact().prompt('d').text())
  return { claudeId, codexId }
}

describe('C6ⓑ 메시지 수 = 상세 messageCount (같은 함수·같은 값)', () => {
  it('Claude·Codex fixture — count 값 = detail messageCount', async () => {
    const { claudeId, codexId } = seedCounts()
    const history = newHistory()
    const result = await history.list({ providers: ['claude', 'codex'] })
    for (const [provider, id] of [['claude', claudeId], ['codex', codexId]] as const) {
      const row = rowOf(result, id)
      const counted = await history.count({ provider, id })
      const detail = await newHistoryDetail({ provider, id })
      expect(counted).toEqual({ kind: 'ok', count: detail, stamp: row.stamp })
    }
    // 손으로 센 값 — Claude: a·b·c·d·e(조각 둘 = 하나) = 5 · Codex: a·b·c·d = 4
    expect(await newHistoryDetail({ provider: 'claude', id: claudeId })).toBe(5)
    expect(await newHistoryDetail({ provider: 'codex', id: codexId })).toBe(4)
  })
})

/** 캐시가 없는 새 인스턴스의 상세 messageCount. */
async function newHistoryDetail(input: { provider: 'claude' | 'codex'; id: string }): Promise<number> {
  const history = newHistory()
  await history.list({ providers: [input.provider] })
  const detail = await history.detail(input, context())
  if (detail.kind !== 'ok') throw new Error(detail.message)
  return detail.detail.messageCount
}

describe('C6ⓒ 목록 비용 불변 — 스캔 읽기 바이트는 파일당 앞뒤 창(≤128KB) 그대로', () => {
  it('scanBytes = Σ min(크기, 128KB) · 메시지 수·마지막 턴을 위해 더 읽지 않는다', async () => {
    seedCounts()
    const history = newHistory()
    await history.list({ providers: ['claude', 'codex'] })
    const files = [...fs.readdirSync(path.join(claudeDir, 'projects', '-w')).map((name) => path.join(claudeDir, 'projects', '-w', name)), ...fs.readdirSync(path.dirname(codexFile('x'))).map((name) => path.join(path.dirname(codexFile('x')), name))]
    const expected = files.reduce((sum, file) => sum + Math.min(fs.statSync(file).size, SCAN_HEAD_BYTES + SCAN_TAIL_BYTES), 0)
    expect(history.stats.scanBytes).toBe(expected)
    expect([history.stats.countFiles, history.stats.countBytes, history.stats.detailBytes]).toEqual([0, 0, 0])
  })
})

describe('C6ⓔ 캐시 — 같은 크기·mtime 은 다시 읽지 않는다, 바뀐 파일은 다시 센다', () => {
  it('두 번째 count·새로고침 뒤 count 는 읽기 0 · 상세가 채운 값도 쓴다 · 스캔 뒤 자란 파일은 새로고침 없이 지금 값을 새 정체로 준다(B4 ⓕ)', async () => {
    const { claudeId, codexId } = seedCounts()
    const history = newHistory()
    let result = await history.list({ providers: ['claude', 'codex'] })
    const stamp = rowOf(result, claudeId).stamp
    expect(stamp).toBe(`${fs.statSync(claudeFile(claudeId)).size}:${fs.statSync(claudeFile(claudeId)).mtimeMs}`)
    await history.count({ provider: 'claude', id: claudeId })
    const first = { ...history.stats }
    expect(first.countFiles).toBe(1)
    expect(first.countBytes).toBe(fs.statSync(claudeFile(claudeId)).size)
    await history.count({ provider: 'claude', id: claudeId })
    result = await history.list({ providers: ['claude', 'codex'] })
    expect(await history.count({ provider: 'claude', id: claudeId })).toEqual({ kind: 'ok', count: 5, stamp })
    expect([history.stats.countFiles, history.stats.countBytes]).toEqual([first.countFiles, first.countBytes])
    // 상세가 채운 값 — Codex 상세를 연 뒤 count 는 읽지 않는다
    await history.detail({ provider: 'codex', id: codexId }, context())
    expect(await history.count({ provider: 'codex', id: codexId })).toMatchObject({ kind: 'ok', count: 4, stamp: rowOf(result, codexId).stamp })
    expect(history.stats.countFiles).toBe(first.countFiles)
    // 파일이 바뀜(r1 보강 B4 ⓕ) — 새로고침 없이 지금 파일을 세어 새 정체와 함께 준다. 값 = 그 시점 상세 messageCount. 같은 정체는 다시 읽지 않는다
    fs.appendFileSync(claudeFile(claudeId), JSON.stringify({ type: 'user', sessionId: claudeId, uuid: 'late', parentUuid: 'x', timestamp: at(99), message: { role: 'user', content: '늦은 지시' } }) + '\n')
    const grown = `${fs.statSync(claudeFile(claudeId)).size}:${fs.statSync(claudeFile(claudeId)).mtimeMs}`
    expect(grown).not.toBe(stamp)
    expect(await history.count({ provider: 'claude', id: claudeId })).toEqual({ kind: 'ok', count: 6, stamp: grown })
    expect(history.stats.countFiles).toBe(first.countFiles + 1)
    expect(await newHistoryDetail({ provider: 'claude', id: claudeId })).toBe(6)
    await history.count({ provider: 'claude', id: claudeId })
    expect(history.stats.countFiles).toBe(first.countFiles + 1)
  })
  it('같은 파일·stamp 의 동시 요청은 한 번 읽는다 · 동시에 끝까지 읽는 파일 수 ≤ 2', async () => {
    const ids = [21, 22, 23, 24, 25].map(uuid)
    for (const id of ids) put(claudeFile(id), new ClaudeLog(id, work).prompt('p').reply({ text: 'r' }).text())
    const history = newHistory()
    const result = await history.list({ providers: ['claude'] })
    let open = 0
    let peak = 0
    const real = fs.createReadStream
    const spy = (...args: Parameters<typeof fs.createReadStream>): ReturnType<typeof fs.createReadStream> => {
      open += 1
      peak = Math.max(peak, open)
      const stream = real(...args)
      stream.on('close', () => { open -= 1 })
      return stream
    }
    Reflect.set(fs, 'createReadStream', spy)
    try {
      expect(rowsOf(result)).toHaveLength(ids.length)
      const calls = ids.flatMap((id) => [history.count({ provider: 'claude', id }), history.count({ provider: 'claude', id })])
      const answers = await Promise.all(calls)
      expect(answers.every((answer) => answer.kind === 'ok' && answer.count === 2)).toBe(true)
    } finally {
      Reflect.set(fs, 'createReadStream', real)
    }
    expect(history.stats.countFiles).toBe(ids.length)
    expect(peak).toBeLessThanOrEqual(2)
  })
  it('잘못된 입력·목록에 없는 세션·사라진 파일 — 오류, 읽지 않는다', async () => {
    const { claudeId } = seedCounts()
    const history = newHistory()
    const result = await history.list({ providers: ['claude'] })
    expect(rowOf(result, claudeId).stamp.length).toBeGreaterThan(0)
    expect(await history.count({ provider: 'grok', id: claudeId })).toEqual({ kind: 'error', message: '잘못된 세션 식별자' })
    expect(await history.count({ provider: 'claude', id: '../x' })).toEqual({ kind: 'error', message: '잘못된 세션 식별자' })
    expect(await history.count({ provider: 'claude', id: uuid(999) })).toEqual({ kind: 'error', message: '목록에 없는 세션입니다 — 새로고침하세요' })
    fs.rmSync(claudeFile(claudeId))
    expect(await history.count({ provider: 'claude', id: claudeId })).toEqual({ kind: 'error', message: '기록 파일이 사라졌습니다' })
    expect(history.stats.countFiles).toBe(0)
  })
})

// --- C4ⓒ 작업 폴더 열기 · C4ⓔ 읽기 전용 -----------------------------------------------------------------

describe('C4ⓒ 작업 폴더 열기 — main 이 마지막 스캔 행에서 cwd 를 찾는다', () => {
  it('있는 폴더 → 그 cwd 로 1회 · 입력의 경로 칸은 무시 · 목록에 없는 키·cwd 없음·폴더 사라짐 → rejected · 여는 함수 실패 → error', async () => {
    const ok = uuid(31)
    const gone = uuid(32)
    const noCwd = uuid(33)
    const goneDir = path.join(work, 'gone')
    fs.mkdirSync(goneDir)
    put(claudeFile(ok), new ClaudeLog(ok, work).prompt('p').text())
    put(claudeFile(gone), new ClaudeLog(gone, goneDir).prompt('p').text())
    put(claudeFile(noCwd), jsonl([{ type: 'user', sessionId: noCwd, uuid: 'u', parentUuid: null, entrypoint: 'cli', timestamp: at(1), message: { role: 'user', content: 'p' } }]))
    const history = newHistory()
    await history.list({ providers: ['claude'] })
    fs.rmSync(goneDir, { recursive: true })
    const opened: string[] = []
    const deps = { history, open: async (dir: string) => { opened.push(dir); return '' } }
    expect(await openSessionFolder({ provider: 'claude', id: ok, cwd: '/etc', path: '/etc', file: '/etc/passwd' }, deps)).toEqual({ kind: 'ok' })
    expect(await openSessionFolder({ provider: 'claude', id: uuid(999) }, deps)).toEqual({ kind: 'rejected', reason: '목록에 없는 세션입니다' })
    expect(await openSessionFolder({ provider: 'claude', id: noCwd }, deps)).toEqual({ kind: 'rejected', reason: FOLDER_UNKNOWN })
    expect(await openSessionFolder({ provider: 'claude', id: gone }, deps)).toEqual({ kind: 'rejected', reason: FOLDER_MISSING })
    expect(await openSessionFolder({ provider: 'grok', id: ok }, deps)).toEqual({ kind: 'rejected', reason: '잘못된 세션 식별자' })
    expect(await openSessionFolder({ provider: 'claude', id: ok }, { history, open: async () => 'Failed to open' })).toEqual({ kind: 'error', message: 'Failed to open' })
    expect(opened).toEqual([work])
  })
})

function snapshot(dir: string): string[] {
  const out: string[] = []
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else {
        const stat = fs.statSync(full)
        out.push(`${full}|${stat.size}|${stat.mtimeMs}|${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`)
      }
    }
  }
  walk(dir)
  return out.sort()
}

describe('C4ⓔ 읽기 전용 — 메시지 수·작업 폴더 열기·마지막 턴 스캔 전후 기록 디렉터리가 같다', () => {
  it('(경로·크기·mtime·sha256) 목록 불변', async () => {
    const { claudeId, codexId } = seedCounts()
    const before = { claude: snapshot(claudeDir), codex: snapshot(codexDir) }
    const history = newHistory()
    const result = await history.list({ providers: ['claude', 'codex'] })
    for (const [provider, id] of [['claude', claudeId], ['codex', codexId]] as const) {
      expect(rowOf(result, id).id).toBe(id)
      await history.count({ provider, id })
      await openSessionFolder({ provider, id }, { history, open: async () => '' })
    }
    await history.list({ providers: ['claude', 'codex'] })
    expect({ claude: snapshot(claudeDir), codex: snapshot(codexDir) }).toEqual(before)
  })
})

describe('C4ⓒ·B2 새 IPC 두 개 — 다른 창 발신은 거절한다', () => {
  it('fromOurWindow 거짓이면 작업 폴더 열기 rejected·메시지 수 error, 여는 함수·읽기 0 · 참이면 처리', async () => {
    const { claudeId } = seedCounts()
    const history = newHistory()
    await history.list({ providers: ['claude'] })
    const handlers = new Map<string, (event: string, payload: unknown) => Promise<unknown>>()
    const opened: string[] = []
    registerSessionRowIpc<string>({ ipc: { handle: (channel, listener) => { handlers.set(channel, listener) } }, fromOurWindow: (event) => event === 'ours', history, openPath: async (dir) => { opened.push(dir); return '' } })
    expect([...handlers.keys()].sort()).toEqual(['corral:sessionHistoryCount', 'corral:sessionHistoryOpenFolder'])
    const call = (channel: string, event: string): Promise<unknown> => {
      const handler = handlers.get(channel)
      if (handler === undefined) throw new Error(channel)
      return handler(event, { provider: 'claude', id: claudeId })
    }
    expect(await call('corral:sessionHistoryOpenFolder', 'other')).toEqual({ kind: 'rejected', reason: '허용되지 않은 발신자' })
    expect(await call('corral:sessionHistoryCount', 'other')).toEqual({ kind: 'error', message: '허용되지 않은 발신자' })
    expect([opened, history.stats.countFiles]).toEqual([[], 0])
    expect(await call('corral:sessionHistoryOpenFolder', 'ours')).toEqual({ kind: 'ok' })
    expect(await call('corral:sessionHistoryCount', 'ours')).toMatchObject({ kind: 'ok', count: 5 })
    expect([opened, history.stats.countFiles]).toEqual([[work], 1])
  })
  it('main/index.ts 가 그 등록 함수를 우리 창 판정(fromOurWindow)과 함께 부른다(소스 대조)', () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, 'index.ts'), 'utf8')
    expect(source).toMatch(/registerSessionRowIpc\(\{ ipc: \{ handle: \(channel, listener\) => ipcMain\.handle\(channel, listener\) \}, fromOurWindow, history: sessionHistory, openPath: \(dir\) => shell\.openPath\(dir\) \}\)/)
    expect(source).not.toMatch(/ipcMain\.handle\('corral:sessionHistory(OpenFolder|Count)'/)
  })
})
