/**
 * CORR-21 — `orchestration check` with an unacknowledged batch that holds nothing the caller's `--types` asks for.
 *
 * Every case goes through the module entry (`orchestrationModule(dir).execute`) over a temporary profile, so the
 * `--block` poll, the `--peek` branch and the write decision are the ones the runtime runs — not `openDelivery`
 * alone. Messages are stored with the product's own `appendMessage`/`openDelivery`; nothing is hand-edited.
 * Scene ids S0~S7 are 01-criteria's table; C1~C9 are its items.
 */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RuntimeError } from '../contracts.js'
import { isRecord } from '../../shared/json.js'
import { OrchestrationStore, isOrchestrationState } from './store.js'
import { createRun, emptyState, type OrchestrationState } from './model.js'
import { appendMessage, openDelivery, outstandingDelivery, type MessageOrigin, type WorkerMessageType } from './messages.js'
import { orchestrationModule } from './index.js'

const cleanups: (() => void)[] = []
afterEach(() => { for (const fn of cleanups.splice(0).reverse()) fn() })

const AT = '2026-12-28T00:00:00.000Z'
const coordinator: MessageOrigin = { kind: 'coordinator', dispatchId: null, paneId: null }
const WAIT = 'worker_done,escalation,question'
type Result = Record<string, unknown>

function profile(): { dir: string; store: OrchestrationStore; runId: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c21-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = new OrchestrationStore(dir)
  const run = createRun(emptyState(), 'CORR-21', AT)
  store.write(run.state)
  return { dir, store, runId: run.run.id }
}
function add(state: OrchestrationState, runId: string, type: WorkerMessageType, subject: string): OrchestrationState {
  const variant = type === 'worker_done' ? { type, outcome: 'succeeded' as const } : { type }
  return appendMessage(state, { runId, taskId: null, dispatchId: null, subject, body: '', payload: null, from: coordinator, at: AT }, variant).state
}
/** Store `types` as messages, then open one batch over them with no filter — the shape a `--types`-less check leaves. */
function withOutstanding(p: ReturnType<typeof profile>, types: WorkerMessageType[], pending: WorkerMessageType[] = []): string {
  let state = p.store.read()
  types.forEach((type, index) => { state = add(state, p.runId, type, `out${index}`) })
  const opened = openDelivery(state, p.runId, ['worker_done', 'heartbeat', 'escalation', 'status', 'question'], AT)
  state = opened.state
  pending.forEach((type, index) => { state = add(state, p.runId, type, `new${index}`) })
  p.store.write(state)
  return opened.plan.delivery!.id
}
function invoke(dir: string, flags: Record<string, string | boolean>, ms: number, signal: AbortSignal): Promise<unknown> {
  const mod = orchestrationModule(dir)
  const ctx = { runtimeId: 'runtime', instanceId: 'instance', userData: dir, signal, deadlineAt: Date.now() + ms, remote: false }
  return mod.execute({ command: 'orchestration check', flags, args: [], cwd: dir, caller: { paneId: null, session: null } }, ctx)
}
/** A check expected to answer. A refusal fails the test with its code, message and resources rather than a missing field. */
async function check(dir: string, flags: Record<string, string | boolean>, ms = 2000, signal = new AbortController().signal): Promise<Result> {
  const started = Date.now()
  try {
    const result = await invoke(dir, flags, ms, signal)
    if (!isRecord(result)) throw Error(`check answered a non-record: ${JSON.stringify(result)}`)
    return result
  } catch (error) {
    if (error instanceof RuntimeError)
      throw Error(`check ${JSON.stringify(flags)} refused after ${Date.now() - started} ms of ${ms}: ${error.code} — ${error.message} ${JSON.stringify(error.resources)}`)
    throw error
  }
}
/** A check expected to be refused: its RuntimeError code and resources. An answer fails the test. */
async function refused(dir: string, flags: Record<string, string | boolean>, ms = 2000, signal = new AbortController().signal): Promise<{ code: string; resources: unknown }> {
  try {
    const result = await invoke(dir, flags, ms, signal)
    throw Error(`check ${JSON.stringify(flags)} answered instead of being refused: ${JSON.stringify(result)}`)
  } catch (error) {
    if (error instanceof RuntimeError) return { code: error.code, resources: error.resources }
    throw error
  }
}
const ids = (result: Result): string[] => Array.isArray(result.messages) ? result.messages.map(entry => isRecord(entry) ? String(entry.id) : '') : []
const subjects = (result: Result): string[] => Array.isArray(result.messages) ? result.messages.map(entry => isRecord(entry) ? String(entry.subject) : '') : []
/** What "nothing was written" is measured by: the bytes and the mtime. A rewrite of identical bytes still moves the mtime. */
const snap = (p: { store: OrchestrationStore }) => ({ bytes: fs.readFileSync(p.store.file), mtimeMs: fs.statSync(p.store.file).mtimeMs })
function unwritten(p: { store: OrchestrationStore }, before: ReturnType<typeof snap>, label = 'document') {
  const now = snap(p)
  expect(now.bytes.equals(before.bytes), `${label}: bytes changed`).toBe(true)
  expect(now.mtimeMs, `${label}: rewritten (mtime moved)`).toBe(before.mtimeMs)
}
/** C6: the stored document passes the store guard and holds at most one outstanding batch per Run. */
function consistent(p: { store: OrchestrationStore }) {
  const doc: unknown = JSON.parse(fs.readFileSync(p.store.file, 'utf8'))
  expect(isOrchestrationState(doc)).toBe(true)
  const state = p.store.read()
  for (const run of state.runs) expect(state.deliveries.filter(entry => entry.runId === run.id && entry.acknowledgedAt === null).length).toBeLessThanOrEqual(1)
}

describe('CORR-21 check — the outstanding batch and --types (01-criteria S0~S7)', () => {
  it('S0 — no outstanding batch: a new batch of the matching pending messages', async () => {
    const p = profile()
    let state = p.store.read()
    state = add(add(state, p.runId, 'heartbeat', 'h'), p.runId, 'worker_done', 'done')
    p.store.write(state)
    const result = await check(p.dir, { types: WAIT })
    expect(subjects(result)).toEqual(['done'])
    expect(result.deliveryReplayed).toBe(false)
    expect(typeof result.deliveryId).toBe('string')
    consistent(p)
  })

  it('S1 — every message matches: the same batch, same id, replayed — twice without an ACK (C3, reconnect loop)', async () => {
    const p = profile()
    const old = withOutstanding(p, ['worker_done', 'escalation'], ['worker_done'])
    for (const round of ['first', 'second (reconnect)']) {
      const result = await check(p.dir, { types: WAIT })
      expect(result.deliveryId, round).toBe(old)
      expect(result.deliveryReplayed).toBe(true)
      expect(subjects(result)).toEqual(['out0', 'out1'])
    }
    consistent(p)
  })

  it('S2 — a mixed batch is replayed whole under the same id, never the matching part (C3)', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat', 'escalation', 'status'], ['worker_done'])
    for (const round of ['first', 'second (reconnect)']) {
      const result = await check(p.dir, { types: WAIT })
      expect(result.deliveryId, round).toBe(old)
      expect(result.deliveryReplayed).toBe(true)
      expect(subjects(result)).toEqual(['out0', 'out1', 'out2'])
    }
    consistent(p)
  })

  it('S3 — nothing matches and a match is pending: the batch is retracted and a new one opens (C4, C5, C6)', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat', 'heartbeat', 'status'], ['worker_done'])
    const heldIds = p.store.read().deliveries.find(entry => entry.id === old)!.messageIds
    const before = await check(p.dir, { types: WAIT, peek: true })
    const result = await check(p.dir, { types: WAIT })
    expect(result.deliveryReplayed).toBe(false)
    expect(result.deliveryId).not.toBe(old)
    expect(subjects(result)).toEqual(['new0'])
    expect(ids(before)).toEqual(ids(result))
    consistent(p)
    // C4: the retracted messages are undelivered and unacknowledged again, and none was dropped.
    const state = p.store.read()
    for (const id of heldIds) {
      const message = state.messages.find(entry => entry.id === id)!
      expect(message.deliveredIn).toBe(null)
      expect(message.acknowledgedAt).toBe(null)
    }
    expect(state.messages).toHaveLength(4)
    expect(outstandingDelivery(state, p.runId)?.id).toBe(result.deliveryId)
    // C5: the retracted id is stale, the refusal changes nothing and names the batch to acknowledge now.
    const snapshot = snap(p)
    const stale = await refused(p.dir, { ack: old, types: WAIT })
    expect(stale.code).toBe('delivery_stale')
    expect(isRecord(stale.resources) && stale.resources.outstandingDeliveryId).toBe(result.deliveryId)
    unwritten(p, snapshot)
    // C4: after the new batch is acknowledged a check with no --types hands every retracted message out again.
    const acked = await check(p.dir, { ack: String(result.deliveryId) })
    expect(acked.acknowledged).toBe(result.deliveryId)
    expect(ids(acked)).toEqual(heldIds)
    expect(acked.deliveryReplayed).toBe(false)
    consistent(p)
  })

  it('S4 — nothing matches and nothing is pending: count 0, no delivery id, and no write', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat', 'heartbeat'])
    const snapshot = snap(p)
    const result = await check(p.dir, { types: WAIT })
    expect(result.count).toBe(0)
    expect(result.deliveryId).toBe(null)
    expect(result.deliveryReplayed).toBe(false)
    unwritten(p, snapshot)
    expect(outstandingDelivery(p.store.read(), p.runId)?.id).toBe(old)
  })

  it('S4 / C1 — a --block wait is not woken by the batch and ends at its deadline, without writing', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat', 'heartbeat', 'heartbeat'])
    const snapshot = snap(p)
    const started = Date.now(), ms = 1500
    const result = await check(p.dir, { types: WAIT, block: true }, ms)
    const elapsed = Date.now() - started
    expect(result.timedOut).toBe(true)
    expect(result.count).toBe(0)
    expect(result.deliveryId).toBe(null)
    // waitDeadline is the request deadline less 250 ms of travel room.
    expect(elapsed).toBeGreaterThanOrEqual(ms - 300)
    unwritten(p, snapshot)
    expect(outstandingDelivery(p.store.read(), p.runId)?.id).toBe(old)
  })

  it('S4 → S3 / C2 — a worker_done arriving during the wait ends it early with a new batch holding it', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat', 'heartbeat'])
    const ms = 4000, started = Date.now()
    const arrive = setTimeout(() => p.store.write(add(p.store.read(), p.runId, 'worker_done', 'done')), 400)
    cleanups.push(() => clearTimeout(arrive))
    const result = await check(p.dir, { types: WAIT, block: true }, ms)
    expect(Date.now() - started).toBeLessThan(ms - 300)
    expect(result.timedOut).toBe(false)
    expect(subjects(result)).toEqual(['done'])
    expect(result.deliveryReplayed).toBe(false)
    expect(result.deliveryId).not.toBe(old)
    consistent(p)
  })

  it('S5 — --ack of the outstanding id applies once, then the check opens from the pending messages', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat'], ['worker_done'])
    const result = await check(p.dir, { ack: old, types: WAIT, block: true }, 1500)
    expect(result.acknowledged).toBe(old)
    expect(subjects(result)).toEqual(['new0'])
    expect(result.deliveryReplayed).toBe(false)
    const state = p.store.read()
    expect(state.deliveries.find(entry => entry.id === old)?.acknowledgedAt).not.toBe(null)
    consistent(p)
  })

  it('S6 — --peek writes nothing in any scene and reports the set the next non-peek check delivers', async () => {
    /** S2 with a `question` in the batch — the runtime mints that type, so it goes in through the question variant. */
    const mixedWithQuestion = (p: ReturnType<typeof profile>) => {
      let state = add(p.store.read(), p.runId, 'heartbeat', 'out0')
      state = appendMessage(state, { runId: p.runId, taskId: null, dispatchId: null, subject: 'out1', body: '', payload: null, from: coordinator, at: AT }, { type: 'question', options: [] }).state
      state = openDelivery(state, p.runId, ['heartbeat', 'question'], AT).state
      p.store.write(add(state, p.runId, 'worker_done', 'new0'))
    }
    const scenes: { name: string; build: (p: ReturnType<typeof profile>) => void }[] = [
      { name: 'S1', build: p => { withOutstanding(p, ['worker_done']) } },
      { name: 'S2', build: mixedWithQuestion },
      { name: 'S3', build: p => { withOutstanding(p, ['heartbeat'], ['worker_done']) } },
      { name: 'S4', build: p => { withOutstanding(p, ['heartbeat']) } },
    ]
    for (const scene of scenes) {
      const p = profile()
      scene.build(p)
      const snapshot = snap(p)
      const peeked = await check(p.dir, { types: WAIT, peek: true })
      const blocked = await check(p.dir, { types: WAIT, peek: true, block: true }, 800)
      unwritten(p, snapshot, scene.name)
      expect(peeked.peeked, scene.name).toBe(true)
      expect(ids(blocked), scene.name).toEqual(ids(peeked))
      const delivered = await check(p.dir, { types: WAIT })
      expect(ids(peeked), scene.name).toEqual(ids(delivered))
    }
  })

  it('S7 — with no --types every batch matches, so a heartbeat batch is replayed as before', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat', 'heartbeat'], ['worker_done'])
    const result = await check(p.dir, {})
    expect(result.deliveryId).toBe(old)
    expect(result.deliveryReplayed).toBe(true)
    expect(subjects(result)).toEqual(['out0', 'out1'])
  })

  it('S7 × S6 — with no --types, --peek shows the outstanding heartbeat batch and writes nothing', async () => {
    const p = profile()
    withOutstanding(p, ['heartbeat', 'heartbeat'], ['worker_done'])
    const snapshot = snap(p)
    const peeked = await check(p.dir, { peek: true })
    unwritten(p, snapshot)
    expect(subjects(peeked)).toEqual(['out0', 'out1'])
    expect(peeked.deliveryId).toBe(null)
    expect(ids(peeked)).toEqual(ids(await check(p.dir, {})))
  })
})

describe('CORR-21 check — the harness wait loop and other Runs (C6, C7, C8)', () => {
  it('C7 — the mapping wait, then its ACK-only short wait, behave as before', async () => {
    const p = profile()
    p.store.write(add(p.store.read(), p.runId, 'worker_done', 'done'))
    const first = await check(p.dir, { types: WAIT, block: true }, 1500)
    expect(subjects(first)).toEqual(['done'])
    const id = String(first.deliveryId)
    // A reconnect re-issues the same wait without the ACK: the same batch.
    const again = await check(p.dir, { types: WAIT, block: true }, 1500)
    expect(again.deliveryId).toBe(id)
    expect(again.deliveryReplayed).toBe(true)
    const acked = await check(p.dir, { ack: id, types: WAIT, block: true }, 3000)
    expect(acked.acknowledged).toBe(id)
    expect(acked.count).toBe(0)
    expect(acked.timedOut).toBe(true)
    consistent(p)
  })

  it('C7 — a cancelled --ack --block wait keeps its ACK, and the re-issued wait without --ack runs on', async () => {
    const p = profile()
    p.store.write(add(p.store.read(), p.runId, 'worker_done', 'done'))
    const first = await check(p.dir, { types: WAIT })
    const id = String(first.deliveryId)
    const abort = new AbortController()
    setTimeout(() => abort.abort(), 300)
    // The caller sees the cancelled wait as outcome_unknown; the ACK it carried was applied by the first poll.
    expect((await refused(p.dir, { ack: id, types: WAIT, block: true }, 3000, abort.signal)).code).toBe('outcome_unknown')
    expect(p.store.read().deliveries.find(entry => entry.id === id)?.acknowledgedAt).not.toBe(null)
    const resumed = await check(p.dir, { types: WAIT, block: true }, 800)
    expect(resumed.timedOut).toBe(true)
    expect(resumed.count).toBe(0)
  })

  it('C8 — retracting Run A\'s batch leaves Run B\'s outstanding batch and messages untouched', async () => {
    const p = profile()
    const oldA = withOutstanding(p, ['heartbeat'], ['worker_done'])
    let state = p.store.read()
    const runB = createRun(state, 'CORR-21 B', AT)
    state = add(runB.state, runB.run.id, 'heartbeat', 'b0')
    const openedB = openDelivery(state, runB.run.id, ['heartbeat'], AT)
    p.store.write(openedB.state)
    const beforeB = JSON.stringify({ messages: openedB.state.messages.filter(entry => entry.runId === runB.run.id), deliveries: openedB.state.deliveries.filter(entry => entry.runId === runB.run.id) })
    const result = await check(p.dir, { run: p.runId, types: WAIT })
    expect(result.deliveryId).not.toBe(oldA)
    const after = p.store.read()
    expect(JSON.stringify({ messages: after.messages.filter(entry => entry.runId === runB.run.id), deliveries: after.deliveries.filter(entry => entry.runId === runB.run.id) })).toBe(beforeB)
    consistent(p)
  })

  it('C6 — a retraction adds no field: the stored document passes the unchanged store guard before and after it', async () => {
    const p = profile()
    const old = withOutstanding(p, ['heartbeat'], ['worker_done'])
    consistent(p)
    const keys = (state: OrchestrationState) => [...new Set(state.deliveries.flatMap(entry => Object.keys(entry)))].sort()
    const before = keys(p.store.read())
    const result = await check(p.dir, { types: WAIT })
    expect(subjects(result)).toEqual(['new0'])
    consistent(p)
    const after = p.store.read()
    // The retracted record is gone rather than marked, so every Delivery still carries exactly the keys it had.
    expect(after.deliveries.some(entry => entry.id === old)).toBe(false)
    expect(keys(after)).toEqual(before)
  })

  it('S3 / M1 — a check with other --types while a batch is being handled retracts it: old id stale, same message ids come again', async () => {
    const p = profile()
    p.store.write(add(p.store.read(), p.runId, 'worker_done', 'done'))
    // A takes the worker_done batch and is still handling it (no ACK).
    const taken = await check(p.dir, { types: WAIT })
    const old = String(taken.deliveryId), heldIds = ids(taken)
    p.store.write(add(p.store.read(), p.runId, 'heartbeat', 'h'))
    // B checks the same Run with --types heartbeat: A's batch matches none of it and a heartbeat is pending.
    const other = await check(p.dir, { types: 'heartbeat' })
    expect(subjects(other)).toEqual(['h'])
    expect(other.deliveryReplayed).toBe(false)
    expect(outstandingDelivery(p.store.read(), p.runId)?.id).toBe(other.deliveryId)
    // A's ACK of the id it holds is now stale.
    expect((await refused(p.dir, { ack: old, types: WAIT })).code).toBe('delivery_stale')
    // Once B's batch is acknowledged, A's wait gets the same messages again under a new id.
    const again = await check(p.dir, { ack: String(other.deliveryId), types: WAIT })
    expect(ids(again)).toEqual(heldIds)
    expect(again.deliveryId).not.toBe(old)
    expect(again.deliveryReplayed).toBe(false)
    consistent(p)
  })
})
