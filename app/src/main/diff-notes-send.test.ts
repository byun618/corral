// diff 메모 보내기 main 쪽 (LIFE-832 L4ⓖ·L5·L6·L8·L10ⓐⓑ) — 데스크톱 전용 InputHub 인스턴스 + 가짜 백엔드 + 실제 기록 대조(`countSubmissions`).
// 가짜 백엔드의 넣기는 Claude 기록에 사람 발화 한 줄을 붙인다 — 「들어감」 은 그 줄을 커서 뒤에서 정확히 1건 찾았을 때만(폰 경로 시험과 같은 장치).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TerminalIdentity } from './adapter/index.js'
import { DiffNotesSender } from './diff-notes-send.js'
import { InputHub, observedSessionKey, type InputBackend, type InputWire, type KeyResult, type PaneObservation, type ScreenRead, type SendResult } from './mobile/input.js'
import { CHAT_SESSIONS } from './mobile/chat-fixture.js'
import { fixturePane, fixtureWorktree, liveLink } from './mobile/list-fixture.js'
import type { ListState } from './mobile/list.js'
import { DIFF_NOTES_LEAD, formatNotesBody, PR_COMMENTS_LEAD, reasonText, type DiffNotesState } from '../shared/diff-notes.js'
import { formatPrCommentsBody } from '../shared/pr-comments-send.js'
import { countSubmissions, bodyIdentity } from '../runtime/terminal/agent.js'
import { MAX_INPUT_BYTES } from '../shared/input-body.js'
import type { AgentSessionRef, RepoRow } from '../shared/types.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

const RULE = '─'.repeat(40)
const EMPTY = ['', RULE, '❯ ', RULE].join('\r\n')
const DRAFT = ['', RULE, '❯ 쓰던 글', RULE].join('\r\n')
const MAIN = '/Users/fx/repos/demo'
const LINKED = '/Users/fx/repos/demo/.claude/worktrees/feat'

let uuid = 0
function userLine(text: string): string {
  uuid += 1
  return JSON.stringify({ type: 'user', isSidechain: false, origin: { kind: 'human' }, message: { role: 'user', content: text }, uuid: `u-${uuid}`, parentUuid: null, timestamp: new Date().toISOString(), sessionId: CHAT_SESSIONS.claude.id })
}

/**
 * 기록 모양(리뷰 r1 A1) — claude 는 타이핑한 리드 아래 붙여 넣은 블록을 `<pasted_content>` 로 싼다(`agent.ts` `unwrapPasted` 주석의 실측 모양).
 * `lead-wrapper`(실물) · `bare-wrapper`(리드 없이 블록만) · `other-lead`(다른 리드) · `two-blocks`(블록 둘) · `inline`(리드 바로 뒤 본문 — 블록 없이 싣는 provider).
 */
type RecordShape = 'lead-wrapper' | 'bare-wrapper' | 'other-lead' | 'two-blocks' | 'inline'
const wrap = (body: string, id = 'ab12'): string => `<pasted_content id="${id}">\n${body}\n</pasted_content id="${id}">\n`

class FakeBackend implements InputBackend {
  status = 'idle'
  shape: RecordShape = 'lead-wrapper'
  /** 지금 입력창에 친(아직 제출 안 한) 글 — 리드. */
  typed = ''
  /** 리드를 친 직후 부른다(리드와 본문 사이 사건 시험). */
  onLead: (() => void) | null = null
  sendResult: 'sent' | 'refused' | 'unknown' = 'sent'
  promptRefused = false
  readonly leads: string[] = []
  seq = 1
  quiet = true
  screenText = EMPTY
  paneMissing = false
  input: PaneObservation['input'] = { revision: 1, idleMs: 10_000 }
  observedSession: (paneId: string) => string | null = () => null
  readonly prompts: { paneId: string; text: string }[] = []
  readonly file: string

  constructor(file: string) {
    this.file = file
  }

  async locate(paneId: string): Promise<TerminalIdentity | null> {
    if (this.paneMissing) return null
    return { epoch: 'e', ptyId: 't', paneId, tabId: 'tab', workspaceId: 'ws', path: LINKED, repo: MAIN, title: 'x' }
  }

  async observe(pane: TerminalIdentity): Promise<PaneObservation> {
    return { status: this.status, seq: this.seq, quiet: this.quiet, unmanaged: false, input: this.input, anyInput: null, session: this.observedSession(pane.paneId) }
  }

  unmanagedPrompt(): boolean {
    return true
  }

  async manifestVerified(): Promise<boolean> {
    return true
  }

  async screen(): Promise<ScreenRead> {
    return { text: this.screenText, input: this.input, anyInput: null, seq: this.seq }
  }

  async prompt(pane: TerminalIdentity, input: { text: string; seq: number; inputRevision: number; minIdleMs: number }): Promise<SendResult> {
    // guard 처럼 — 울타리 revision 이 지금 값과 다르면 쓰지 않는다. 들어가면 같은 턴에서 revision 을 1 올린다.
    if (this.promptRefused) return 'refused'
    if (this.input !== null && input.inputRevision !== this.input.revision) return 'refused'
    if (this.input !== null) this.input = { ...this.input, revision: this.input.revision + 1 }
    this.prompts.push({ paneId: pane.paneId, text: input.text })
    const lead = this.typed
    this.typed = ''
    // 리드 없이 들어온 제출(폰 허브)은 본문 그대로 기록된다 — 기록 모양은 리드를 친 제출에만 적용한다.
    const content = lead === '' ? input.text : {
      'lead-wrapper': `${lead}\n\n${wrap(input.text)}`,
      'bare-wrapper': wrap(input.text),
      'other-lead': `The block pasted below is something else:\n\n${wrap(input.text)}`,
      'two-blocks': `${lead}\n\n${wrap('다른 블록', 'cd34')}${wrap(input.text)}`,
      inline: `${lead}${input.text}`,
    }[this.shape]
    fs.appendFileSync(this.file, `${userLine(content)}\n`)
    return 'sent'
  }

  /** guard `pane.send_text` 처럼 — 울타리 revision 비교, 쓰면 revision +1 을 돌려준다. 이 시험에서는 리드만 이 길로 온다. */
  async send(_pane: TerminalIdentity, input: { text: string; seq: number; inputRevision: number | null }): Promise<KeyResult> {
    if (this.sendResult !== 'sent') return { kind: this.sendResult }
    if (input.inputRevision !== null && this.input !== null && input.inputRevision !== this.input.revision) return { kind: 'refused' }
    if (this.input !== null) this.input = { ...this.input, revision: this.input.revision + 1 }
    this.typed += input.text
    this.leads.push(input.text)
    // guard 가 돌려주는 것은 이 쓰기 직후 revision — 그 뒤 사건(onLead 가 흉내)은 본문 울타리에 걸린다.
    const after = this.input?.revision ?? null
    this.onLead?.()
    return { kind: 'sent', revision: after, anyRevision: null }
  }
}

/** main checkout(main workspace 에 claude `m1`) + linked worktree(claude `c1` · codex `c2` · grok `c3` · 세션 없는 claude `c4` · 셸 `s1`). */
function listState(): ListState {
  const session = (ref: AgentSessionRef) => ({ agentSession: ref, cwd: LINKED })
  const linked = [fixturePane('c1', 'claude', session(CHAT_SESSIONS.claude)), fixturePane('c2', 'codex', session(CHAT_SESSIONS.codex)), fixturePane('c3', 'grok', session(CHAT_SESSIONS.grok)), fixturePane('c4', 'claude', { agentSession: null, cwd: LINKED }), fixturePane('s1', null, { cwd: LINKED })]
  const main = [fixturePane('m1', 'claude', { agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 'main-session' }, cwd: MAIN })]
  const repo: RepoRow = {
    root: MAIN,
    name: 'demo',
    error: null,
    worktrees: [fixtureWorktree({ path: MAIN, branch: 'main', repoName: 'demo', isLinked: false, panes: main }), fixtureWorktree({ path: LINKED, branch: 'feat', repoName: 'demo', parentPath: MAIN, panes: linked })],
  }
  return { repos: [repo], retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: '/Users/fx', link: liveLink() }
}

const TIMING = { pollMs: 5, gateMs: 5, quietMs: 500, confirmMs: 400, recordPollMs: 10, stepGapMs: 1, answerConfirmMs: 300, stopConfirmMs: 200 }

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l832s-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'claude.jsonl')
  fs.writeFileSync(file, `${userLine('이전 지시')}\n`)
  const backend = new FakeBackend(file)
  const state = listState()
  backend.observedSession = (paneId) => {
    const pane = state.repos.flatMap((repo) => repo.worktrees).flatMap((worktree) => worktree.workspace?.tabs ?? []).flatMap((tab) => tab.panes).find((row) => row.paneId === paneId)
    const ref = pane?.agentSession ?? null
    return ref === null ? null : observedSessionKey({ source: ref.source, kind: ref.kind, value: ref.kind === 'id' ? ref.id : ref.path })
  }
  const pushes: DiffNotesState[] = []
  const logs: string[] = []
  const sender = new DiffNotesSender({
    read: () => ({ state, prefs: null }),
    backend: () => backend,
    push: (pushed) => pushes.push(pushed),
    log: (tag) => logs.push(tag),
    hub: { resolveFile: () => ({ kind: 'found', file }), timing: TIMING },
  })
  const last = (id: string): DiffNotesState | undefined => pushes.filter((pushed) => pushed.requestId === id).at(-1)
  const settled = async (id: string, timeoutMs = 2_000): Promise<DiffNotesState> => {
    const started = Date.now()
    for (;;) {
      const pushed = last(id)
      if (pushed !== undefined && !['queued', 'sending'].includes(pushed.state)) return pushed
      if (Date.now() - started > timeoutMs) throw new Error(`settle timeout ${id}: ${JSON.stringify(pushed)}`)
      await new Promise((done) => setTimeout(done, 5))
    }
  }
  const records = (text: string): number =>
    fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.includes('"content"') && line.includes(JSON.stringify(text).slice(1, -1))).length
  return { sender, backend, state, file, pushes, logs, last, settled, records }
}

const BODY = formatNotesBody({
  notes: [
    { rel: 'src/b.ts', line: 3, lineText: 'const b = 2', body: '둘째 파일\n두 줄' },
    { rel: 'src/a.ts', line: 10, lineText: 'const a = 1', body: '첫째 "따옴표" \\ 백슬래시' },
    { rel: 'src/a.ts', line: 2, lineText: 'import x', body: '이모지 🙂 · 탭\t끝' },
  ],
  against: ['base main(abc1234)'],
})

describe('diff 메모 보내기 — 들어감 (L5·L3)', () => {
  it('두 파일 메모 3개 본문(여러 줄) → 대상 pane 기록에 정확히 1건 · delivered · 넣은 글 = 보낸 글', async () => {
    const t = setup()
    expect(t.sender.send({ requestId: 'r-0001', worktree: LINKED, paneId: 'c1', text: BODY })).toEqual({ ok: true })
    expect(await t.settled('r-0001')).toMatchObject({ state: 'delivered', reason: null })
    expect(t.backend.prompts).toEqual([{ paneId: 'c1', text: BODY }])
    // 리드 한 줄을 먼저 쳤다(리뷰 r1 A1) — 그 쓰기도 허브 자기 쓰기 사슬 위라 본문 울타리가 맞았다.
    expect(t.backend.leads).toEqual([DIFF_NOTES_LEAD])
    expect(BODY.split('\n').length).toBeGreaterThan(5)
    expect(t.records(BODY)).toBe(1)
    // 허브 로그는 데스크톱 이름으로 갈린다 — 폰 로그(`mobile.*`)와 섞이지 않는다.
    expect(t.logs).toContain('diff_notes.input_delivered')
    expect(t.logs.some((tag) => tag.startsWith('mobile.'))).toBe(false)
  })
  it('같은 요청 id 연타 3회 → 넣기 1회(L8)', async () => {
    const t = setup()
    for (let index = 0; index < 3; index += 1) t.sender.send({ requestId: 'r-mash', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled('r-mash')).toMatchObject({ state: 'delivered' })
    t.sender.send({ requestId: 'r-mash', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    expect(t.backend.prompts).toHaveLength(1)
  })
})

describe('리드 + 본문 기록 대조 (리뷰 r1 A1 — 정정 r1 1)', () => {
  const shapes: [RecordShape, DiffNotesState['state'], string | null][] = [
    ['lead-wrapper', 'delivered', null],
    ['inline', 'delivered', null],
    ['bare-wrapper', 'unconfirmed', 'record_missing'],
    ['other-lead', 'unconfirmed', 'record_missing'],
    ['two-blocks', 'unconfirmed', 'record_missing'],
  ]
  it.each(shapes)('기록 모양 %s → %s', async (shape, state, reason) => {
    const t = setup()
    t.backend.shape = shape
    t.sender.send({ requestId: `r-${shape}`, worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled(`r-${shape}`)).toMatchObject({ state, reason })
    expect(t.backend.prompts).toHaveLength(1)
  })
  it('리드 뒤 본문 전에 사람 입력 → 본문 넣지 않음 · failed/lead_input(리드가 남았을 수 있음 — 리뷰 r2 B4)', async () => {
    const t = setup()
    t.backend.onLead = () => {
      if (t.backend.input !== null) t.backend.input = { ...t.backend.input, revision: t.backend.input.revision + 1 }
    }
    t.sender.send({ requestId: 'r-between', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled('r-between')).toMatchObject({ state: 'failed', reason: 'lead_input' })
    expect(t.backend.prompts).toHaveLength(0)
    expect(t.backend.leads).toHaveLength(1)
  })
  it('리드 뒤 본문이 사람 입력 없이 거절 → failed/lead_stranded(다시 넣지 않음)', async () => {
    const t = setup()
    t.backend.promptRefused = true
    t.sender.send({ requestId: 'r-strand', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled('r-strand')).toMatchObject({ state: 'failed', reason: 'lead_stranded' })
    await new Promise((done) => setTimeout(done, 30))
    expect(t.backend.leads).toHaveLength(1)
  })
  it('리드 뒤 pane 이 없어짐 → failed/lead_pane_gone(리뷰 r2 B4)', async () => {
    const t = setup()
    t.backend.onLead = () => {
      t.backend.status = 'none'
      t.backend.promptRefused = true
    }
    t.sender.send({ requestId: 'r-pg', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled('r-pg')).toMatchObject({ state: 'failed', reason: 'lead_pane_gone' })
    expect(t.backend.prompts).toHaveLength(0)
  })
  it('사유 문구 — 리드 뒤 실패는 「리드 한 줄이 남았을 수 있음」, pane 없어짐은 그 사실, 폰 경로 mac_input 문구는 그대로', () => {
    for (const reason of ['lead_input', 'lead_stranded', 'lead_unknown']) expect(reasonText(reason)).toContain('리드 한 줄이 남았을 수 있습니다')
    expect(reasonText('lead_pane_gone')).toContain('pane 이 없어져')
    expect(reasonText('mac_input')).not.toContain('리드')
  })
  it('리드 결과를 모름 → failed/lead_unknown, 본문 0 · 리드 거절(아무것도 안 씀) → 다음 관문을 기다림', async () => {
    const unknown = setup()
    unknown.backend.sendResult = 'unknown'
    unknown.sender.send({ requestId: 'r-lu', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await unknown.settled('r-lu')).toMatchObject({ state: 'failed', reason: 'lead_unknown' })
    expect(unknown.backend.prompts).toHaveLength(0)
    const refused = setup()
    refused.backend.sendResult = 'refused'
    refused.sender.send({ requestId: 'r-lr', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 40))
    expect(refused.last('r-lr')?.state).toBe('queued')
    refused.backend.sendResult = 'sent'
    expect(await refused.settled('r-lr')).toMatchObject({ state: 'delivered' })
  })
})

describe('렌더러 수명 (리뷰 r1 A3 — 정정 r1 2)', () => {
  it('렌더러가 바뀌면 대기 요청은 취소되고(넣기 0) 그 뒤 결과는 새 렌더러에 가지 않는다', async () => {
    const t = setup()
    t.backend.quiet = false
    t.sender.send({ requestId: 'r-gone', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    const before = t.pushes.length
    t.sender.rendererGone('reload')
    t.backend.quiet = true
    await new Promise((done) => setTimeout(done, 80))
    expect(t.backend.prompts).toHaveLength(0)
    expect(t.backend.leads).toHaveLength(0)
    // 끝 상태 하나(cancelled)는 보낸다 — 오발동이면 살아 있는 렌더러가 「보내는 중」 을 푼다(리뷰 r2 B5). 그 뒤는 0.
    expect(t.pushes.slice(before).map((pushed) => [pushed.requestId, pushed.state])).toEqual([['r-gone', 'cancelled']])
    expect(t.logs).toContain('diff_notes.renderer_gone')
  })
  it('넣는 중인 요청은 결과를 버리고 unknown/renderer_gone 하나로 닫는다 — 이미 시작한 넣기의 delivered 는 보내지 않는다(B5)', async () => {
    const t = setup()
    t.backend.onLead = () => t.sender.rendererGone('render_process_gone')
    t.sender.send({ requestId: 'r-mid', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 80))
    expect(t.backend.prompts).toHaveLength(1)
    const states = t.pushes.filter((pushed) => pushed.requestId === 'r-mid')
    expect(states.at(-1)).toMatchObject({ state: 'unknown', reason: 'renderer_gone' })
    expect(states.map((pushed) => pushed.state)).not.toContain('delivered')
  })
})

describe('접수 거절 — 쓰기 0 (L4ⓖ·L9·L10ⓐ)', () => {
  const cases: [string, unknown, string][] = [
    ['입력이 객체가 아님', 'x', 'bad_input'],
    ['요청 id 모양 틀림', { requestId: 'a b', worktree: LINKED, paneId: 'c1', text: 'x' }, 'bad_input'],
    ['본문이 문자열 아님', { requestId: 'r1', worktree: LINKED, paneId: 'c1', text: 3 }, 'bad_input'],
    ['상한 초과', { requestId: 'r1', worktree: LINKED, paneId: 'c1', text: 'a'.repeat(MAX_INPUT_BYTES + 1) }, 'too_large'],
    ['정리 안 된 본문(ESC)', { requestId: 'r1', worktree: LINKED, paneId: 'c1', text: 'a\x1b[201~b' }, 'not_clean'],
    ['짝 없는 서로게이트', { requestId: 'r1', worktree: LINKED, paneId: 'c1', text: 'a\uD83Db' }, 'ill_formed'],
    ['빈 본문', { requestId: 'r1', worktree: LINKED, paneId: 'c1', text: '  \n ' }, 'empty'],
    ['없는 worktree', { requestId: 'r1', worktree: '/nope', paneId: 'c1', text: 'x' }, 'not_worktree'],
    ['main workspace 의 에이전트 pane', { requestId: 'r1', worktree: LINKED, paneId: 'm1', text: 'x' }, 'not_target'],
    ['셸 pane', { requestId: 'r1', worktree: LINKED, paneId: 's1', text: 'x' }, 'not_target'],
    ['없는 pane', { requestId: 'r1', worktree: LINKED, paneId: 'zz', text: 'x' }, 'not_target'],
    ['세션 참조 없는 에이전트 pane', { requestId: 'r1', worktree: LINKED, paneId: 'c4', text: 'x' }, 'no_session'],
  ]
  it.each(cases)('%s → %s', async (_name, input, reason) => {
    const t = setup()
    expect(t.sender.send(input)).toEqual({ ok: false, reason })
    await new Promise((done) => setTimeout(done, 20))
    expect(t.backend.prompts).toHaveLength(0)
    expect(t.pushes).toHaveLength(0)
  })
  it('상한 딱 맞는 본문(65536 바이트)은 받는다', () => {
    const t = setup()
    expect(t.sender.send({ requestId: 'r-max', worktree: LINKED, paneId: 'c1', text: 'a'.repeat(MAX_INPUT_BYTES) })).toEqual({ ok: true })
  })
})

describe('끼어들지 않기 (L6) — 폰 허브와 같은 보장', () => {
  it('ⓐ 작업 중이면 대기(turn) → 턴이 끝난 뒤 들어간다, 작업 중 넣기 0', async () => {
    const t = setup()
    t.backend.quiet = false
    t.backend.status = 'working'
    t.sender.send({ requestId: 'r-wait', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 40))
    expect(t.last('r-wait')).toMatchObject({ state: 'queued', wait: 'turn' })
    expect(t.backend.prompts).toHaveLength(0)
    t.backend.quiet = true
    t.backend.status = 'idle'
    expect(await t.settled('r-wait')).toMatchObject({ state: 'delivered' })
    expect(t.backend.prompts).toHaveLength(1)
  })
  it('ⓑ 대기 중 취소 → cancelled, 넣기 0', async () => {
    const t = setup()
    t.backend.quiet = false
    t.sender.send({ requestId: 'r-cancel', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    t.sender.cancel({ requestId: 'r-cancel' })
    expect(await t.settled('r-cancel')).toMatchObject({ state: 'cancelled' })
    t.backend.quiet = true
    await new Promise((done) => setTimeout(done, 40))
    expect(t.backend.prompts).toHaveLength(0)
  })
  it('ⓒ 접수 뒤 그 pane 에 키 입력 → failed/mac_input, 넣기 0', async () => {
    const t = setup()
    t.backend.quiet = false
    t.sender.send({ requestId: 'r-key', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    if (t.backend.input !== null) t.backend.input = { ...t.backend.input, revision: t.backend.input.revision + 1 }
    t.backend.quiet = true
    expect(await t.settled('r-key')).toMatchObject({ state: 'failed', reason: 'mac_input' })
    expect(t.backend.prompts).toHaveLength(0)
  })
  it('ⓓ 입력창에 초안 → failed/mac_draft, 넣기 0', async () => {
    const t = setup()
    t.backend.screenText = DRAFT
    t.sender.send({ requestId: 'r-draft', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled('r-draft')).toMatchObject({ state: 'failed', reason: 'mac_draft' })
    expect(t.backend.prompts).toHaveLength(0)
  })
  it('ⓔ Claude agent view 화면 → failed/agent_view, 넣기 0', async () => {
    const t = setup()
    t.backend.screenText = fs.readFileSync(path.join(__dirname, 'fixtures', 'agent-view', 'view-default.ansi'), 'utf8')
    t.sender.send({ requestId: 'r-view', worktree: LINKED, paneId: 'c1', text: BODY })
    expect(await t.settled('r-view')).toMatchObject({ state: 'failed', reason: 'agent_view' })
    expect(t.backend.prompts).toHaveLength(0)
  })
  it('ⓕ 접수 뒤 pane 이 닫힘 → failed/closed · 세션 바뀜 → failed/target_changed', async () => {
    const closed = setup()
    closed.backend.quiet = false
    closed.sender.send({ requestId: 'r-closed', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    closed.backend.paneMissing = true
    expect(await closed.settled('r-closed')).toMatchObject({ state: 'failed', reason: 'closed' })
    const moved = setup()
    moved.backend.quiet = false
    moved.sender.send({ requestId: 'r-moved', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    moved.backend.observedSession = () => 'other-session'
    moved.backend.quiet = true
    expect(await moved.settled('r-moved')).toMatchObject({ state: 'failed', reason: 'target_changed' })
    expect([...closed.backend.prompts, ...moved.backend.prompts]).toHaveLength(0)
  })
  // 보내는 순서 둘 다 — 어느 쪽이 먼저 넣든 한 쪽만 들어간다(리뷰 r1: 폰이 이긴 회차는 리드 없는 기록이다).
  it.each(['desktop-first', 'phone-first'])('ⓖ 같은 pane 에 폰 지시와 거의 동시(%s) — 자기 쓰기 사슬이 인스턴스별이라 뒤 것은 쓰지 않고 실패(mac_input)', async (order) => {
    const t = setup()
    const phoneWires: InputWire[] = []
    const phone = new InputHub({ read: () => ({ state: t.state, prefs: null }), backend: () => t.backend, resolveFile: () => ({ kind: 'found', file: t.file }), questionItems: () => null, log: () => {}, timing: TIMING })
    cleanups.push(() => phone.stop())
    phone.attach({ device: 'phone', sink: (text) => phoneWires.push(JSON.parse(text)) })
    t.backend.quiet = false
    if (order === 'phone-first') phone.send({ device: 'phone', id: 'p-race', channel: 'c1', text: '폰 지시' })
    t.sender.send({ requestId: 'r-race', worktree: LINKED, paneId: 'c1', text: BODY })
    if (order === 'desktop-first') phone.send({ device: 'phone', id: 'p-race', channel: 'c1', text: '폰 지시' })
    await new Promise((done) => setTimeout(done, 30))
    t.backend.quiet = true
    const desktop = await t.settled('r-race')
    const started = Date.now()
    while (!phoneWires.some((wire) => wire.id === 'p-race' && !['queued', 'sending'].includes(wire.state)) && Date.now() - started < 2_000) await new Promise((done) => setTimeout(done, 5))
    const phoneState = phoneWires.filter((wire) => wire.id === 'p-race').at(-1)
    const states = [desktop.state, phoneState?.state].sort()
    expect(states).toEqual(['delivered', 'failed'])
    expect([desktop.reason, phoneState?.reason]).toContain('mac_input')
    expect(t.backend.prompts).toHaveLength(1)
  })
})

describe('모바일 수명과 분리 (L10ⓑ)', () => {
  it('폰 허브를 끄거나(stop) 기기를 해지해도 데스크톱 인스턴스의 대기 요청은 남아 들어간다', async () => {
    const t = setup()
    const phone = new InputHub({ read: () => ({ state: t.state, prefs: null }), backend: () => t.backend, resolveFile: () => ({ kind: 'found', file: t.file }), questionItems: () => null, deviceValid: () => false, log: () => {}, timing: TIMING })
    t.backend.quiet = false
    t.sender.send({ requestId: 'r-off', worktree: LINKED, paneId: 'c1', text: BODY })
    await new Promise((done) => setTimeout(done, 30))
    phone.stop()
    phone.revoke('desktop')
    t.backend.quiet = true
    expect(await t.settled('r-off')).toMatchObject({ state: 'delivered' })
  })
})

// --- CORR-40 C6·C8 — PR 리뷰 코멘트 보내기는 같은 인스턴스·같은 접수 재검사, 리드만 main 이 고정 목록에서 고른다 ---

const PR_BODY = formatPrCommentsBody({
  pr: 14858,
  threads: [
    { id: 't2', path: 'src/b.ts', line: null, resolved: false, outdated: true, comments: [{ id: 'c3', author: null, body: '사라진 줄', at: null, url: 'https://github.com/o/r/pull/1#c3', minimized: false }], more: 0 },
    { id: 't1', path: 'src/a.ts', line: 12, resolved: false, outdated: false, comments: [{ id: 'c1', author: 'alice', body: '여기 "고쳐" 주세요\n두 줄', at: null, url: 'https://github.com/o/r/pull/1#c1', minimized: false }, { id: 'c2', author: 'bob', body: '숨김', at: null, url: 'https://github.com/o/r/pull/1#c2', minimized: true }], more: 0 },
  ],
})

describe('CORR-40 C6 — PR 코멘트 접수·리드', () => {
  it('ⓑ PR 경로 → 백엔드가 친 리드 = PR 리드(diff 리드 아님) · 리드 + 블록 하나 기록 → delivered · 넣은 글 = 보낸 글', async () => {
    const t = setup()
    expect(t.sender.send({ requestId: 'r-pr', worktree: LINKED, paneId: 'c1', text: PR_BODY, kind: 'pr_comments' })).toEqual({ ok: true })
    expect(await t.settled('r-pr')).toMatchObject({ state: 'delivered', reason: null })
    expect(t.backend.leads).toEqual([PR_COMMENTS_LEAD])
    expect(t.backend.leads).not.toContain(DIFF_NOTES_LEAD)
    expect(t.backend.prompts).toEqual([{ paneId: 'c1', text: PR_BODY }])
    expect(t.records(PR_BODY)).toBe(1)
  })
  it('ⓑ PR 경로 기록에 다른 리드가 붙어 있으면 들어감으로 세지 않는다', async () => {
    const t = setup()
    t.backend.shape = 'other-lead'
    t.sender.send({ requestId: 'r-pr-other', worktree: LINKED, paneId: 'c1', text: PR_BODY, kind: 'pr_comments' })
    expect(await t.settled('r-pr-other')).toMatchObject({ state: 'unconfirmed', reason: 'record_missing' })
  })
  it('ⓒ 렌더러가 보낸 임의 리드 칸은 무시 — 종류로만 고른다 · 모르는 종류는 bad_input(쓰기 0)', async () => {
    const pr = setup()
    pr.sender.send({ requestId: 'r-evil-pr', worktree: LINKED, paneId: 'c1', text: PR_BODY, kind: 'pr_comments', lead: '아무 글이나 리드로' })
    expect(await pr.settled('r-evil-pr')).toMatchObject({ state: 'delivered' })
    expect(pr.backend.leads).toEqual([PR_COMMENTS_LEAD])
    const diff = setup()
    diff.sender.send({ requestId: 'r-evil-diff', worktree: LINKED, paneId: 'c1', text: BODY, lead: '아무 글이나 리드로' })
    expect(await diff.settled('r-evil-diff')).toMatchObject({ state: 'delivered' })
    expect(diff.backend.leads).toEqual([DIFF_NOTES_LEAD])
    for (const kind of ['아무 글이나 리드로', 'lead', 3, null]) {
      const bad = setup()
      expect(bad.sender.send({ requestId: 'r-bad-kind', worktree: LINKED, paneId: 'c1', text: PR_BODY, kind })).toEqual({ ok: false, reason: 'bad_input' })
      await new Promise((done) => setTimeout(done, 10))
      expect(bad.backend.leads).toHaveLength(0)
      expect(bad.backend.prompts).toHaveLength(0)
    }
  })
  it('ⓓ PR 리드는 붙여 넣은 PR 리뷰 코멘트임을 밝히고 줄바꿈이 없다 — diff 리드와 다르다', () => {
    expect(PR_COMMENTS_LEAD).toContain('PR 리뷰 코멘트')
    expect(PR_COMMENTS_LEAD).toContain('붙여 넣은')
    expect(PR_COMMENTS_LEAD).not.toMatch(/[\r\n]/)
    expect(PR_COMMENTS_LEAD).not.toBe(DIFF_NOTES_LEAD)
  })
  it('ⓔ claude 기록 모양 「PR 리드 + 붙여 넣은 블록 하나」 = countSubmissions 1건 · diff 리드로는 0건', () => {
    const wrapped = `${PR_COMMENTS_LEAD}\n\n${wrap(PR_BODY)}`
    const line = JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: wrapped }, uuid: 'u-pr', timestamp: new Date(2_000_000_000_000).toISOString(), sessionId: 's' })
    const count = (lead: string): number => countSubmissions({ kind: 'claude', files: ['f'], identity: bodyIdentity(PR_BODY), submittedAtMs: 2_000_000_000_000, cursor: [], read: () => `${line}\n`, lead }).matchCount
    expect(count(PR_COMMENTS_LEAD)).toBe(1)
    expect(count(DIFF_NOTES_LEAD)).toBe(0)
  })
})

describe('CORR-40 C6ⓐ — PR 경로도 같은 접수 재검사(거절이면 쓰기 0)', () => {
  const pr = (patch: Record<string, unknown>): Record<string, unknown> => ({ requestId: 'r1', worktree: LINKED, paneId: 'c1', text: 'x', kind: 'pr_comments', ...patch })
  const cases: [string, unknown, string][] = [
    ['요청 id 모양 틀림', pr({ requestId: 'a b' }), 'bad_input'],
    ['상한 초과', pr({ text: 'a'.repeat(MAX_INPUT_BYTES + 1) }), 'too_large'],
    ['정리 안 된 본문(ESC)', pr({ text: 'a\x1b[201~b' }), 'not_clean'],
    ['짝 없는 서로게이트', pr({ text: 'a\uD83Db' }), 'ill_formed'],
    ['빈 본문', pr({ text: '  \n ' }), 'empty'],
    ['없는 worktree', pr({ worktree: '/nope' }), 'not_worktree'],
    ['main workspace 의 에이전트 pane', pr({ paneId: 'm1' }), 'not_target'],
    ['세션 참조 없는 에이전트 pane', pr({ paneId: 'c4' }), 'no_session'],
  ]
  it.each(cases)('%s → %s', async (_name, input, reason) => {
    const t = setup()
    expect(t.sender.send(input)).toEqual({ ok: false, reason })
    await new Promise((done) => setTimeout(done, 20))
    expect(t.backend.prompts).toHaveLength(0)
    expect(t.backend.leads).toHaveLength(0)
    expect(t.pushes).toHaveLength(0)
  })
  it('목록 재료가 아직 없음 → not_ready', () => {
    const t = setup()
    const sender = new DiffNotesSender({ read: () => null, backend: () => t.backend, push: (pushed) => t.pushes.push(pushed), log: () => {} })
    expect(sender.send(pr({}))).toEqual({ ok: false, reason: 'not_ready' })
    expect(t.backend.prompts).toHaveLength(0)
    expect(t.pushes).toHaveLength(0)
  })
})

describe('CORR-40 C8 — diff 메모·폰 경로 리드 그대로', () => {
  it('ⓐ diff 경로(종류 없음·diff_notes) 리드 = DIFF_NOTES_LEAD', async () => {
    for (const kind of [undefined, 'diff_notes']) {
      const t = setup()
      t.sender.send({ requestId: 'r-diff', worktree: LINKED, paneId: 'c1', text: BODY, ...(kind === undefined ? {} : { kind }) })
      expect(await t.settled('r-diff')).toMatchObject({ state: 'delivered' })
      expect(t.backend.leads).toEqual([DIFF_NOTES_LEAD])
    }
  })
  it('ⓑ 폰 허브(리드 없음) — 리드를 치지 않고 본문만 넣어 들어간다', async () => {
    const t = setup()
    const wires: InputWire[] = []
    const phone = new InputHub({ read: () => ({ state: t.state, prefs: null }), backend: () => t.backend, resolveFile: () => ({ kind: 'found', file: t.file }), questionItems: () => null, log: () => {}, timing: TIMING })
    cleanups.push(() => phone.stop())
    phone.attach({ device: 'phone', sink: (text) => wires.push(JSON.parse(text)) })
    phone.send({ device: 'phone', id: 'p-only', channel: 'c1', text: '폰 지시' })
    const started = Date.now()
    while (!wires.some((wire) => wire.id === 'p-only' && !['queued', 'sending'].includes(wire.state)) && Date.now() - started < 2_000) await new Promise((done) => setTimeout(done, 5))
    expect(wires.filter((wire) => wire.id === 'p-only').at(-1)?.state).toBe('delivered')
    expect(t.backend.leads).toHaveLength(0)
    expect(t.backend.prompts).toEqual([{ paneId: 'c1', text: '폰 지시' }])
  })
  it('같은 pane 에 diff 메모 → PR 코멘트를 이어 보내면 한 큐라 둘 다 들어간다(인스턴스 하나 — mac_input 충돌 없음)', async () => {
    const t = setup()
    t.backend.quiet = false
    t.sender.send({ requestId: 'r-q1', worktree: LINKED, paneId: 'c1', text: BODY })
    t.sender.send({ requestId: 'r-q2', worktree: LINKED, paneId: 'c1', text: PR_BODY, kind: 'pr_comments' })
    await new Promise((done) => setTimeout(done, 30))
    t.backend.quiet = true
    expect(await t.settled('r-q1')).toMatchObject({ state: 'delivered' })
    expect(await t.settled('r-q2')).toMatchObject({ state: 'delivered' })
    expect(t.backend.leads).toEqual([DIFF_NOTES_LEAD, PR_COMMENTS_LEAD])
  })
})
