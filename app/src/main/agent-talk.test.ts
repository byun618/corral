// 개인 에이전트 대화 main 쪽 (CORR-51 C1·C2·C3·C4·C5·C6·C10·C11) — 폰 대화·지시 허브의 데스크톱 인스턴스 + 가짜 백엔드 + 실제 기록 파일.
// 기록 줄은 2.1.296 실측(`raw/coord/probe/q-records-after.txt`)의 **모양**만 따르고 글은 지어낸 것이다. 신뢰 창 화면도 실측 모양(`trust-screen-1.txt`)에 지어낸 경로.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TerminalIdentity } from './adapter/index.js'
import { AgentTalk, agentTalkChannel, readTrustScreen, TALK_DEVICE, type TalkState } from './agent-talk.js'
import { observedSessionKey, type InputBackend, type KeyResult, type PaneObservation, type ScreenRead, type SendResult } from './mobile/input.js'
import { fixturePane, fixtureWorktree, liveLink } from './mobile/list-fixture.js'
import { buildMobileList, type ListState } from './mobile/list.js'
import { KEY } from './mobile/keys.js'
import type { TalkEvent, TalkInputState, TalkItem } from '../shared/agent-talk.js'
import type { AgentHomeRow, AgentSessionRef, PaneRow } from '../shared/types.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

const USER_HOME = '/Users/Shared/c51-home'
const AGENT_HOME = '/Users/Shared/c51-home/agents/default'
const REPO = '/Users/Shared/c51-home/repos/demo'
const SESSION = 'talk-fx-0001'
const SESSION_REF: AgentSessionRef = { kind: 'id', agent: 'claude', source: 'herdr', id: SESSION }
const RULE = '─'.repeat(40)
const EMPTY = ['', RULE, '❯ ', RULE].join('\r\n')
const QUESTION = { question: '어느 자리에 앉을까요?', header: '자리', multiSelect: false, options: [{ label: '창가', description: '밝은 쪽' }, { label: '통로', description: '드나들기 쉬움' }] }
const QUESTION_SCREEN = ['', RULE, ' ☐ 자리', '어느 자리에 앉을까요?', '❯ 1. 창가', '     밝은 쪽', '  2. 통로', '     드나들기 쉬움', '  3. Type something.', RULE, '  4. Chat about this', 'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\r\n')
/** 2.1.296 신뢰 창 모양 — 지어낸 경로. 기본 선택 = `No, exit`(F4). */
const trustScreen = (selected: 'exit' | 'trust'): string =>
  [
    RULE,
    ' Accessing workspace:',
    '',
    ' /Users/Shared/c51-fixture',
    '',
    ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not,',
    " take a moment to review what's in this folder first.",
    '',
    " Claude Code'll be able to read, edit, and execute files here.",
    '',
    ' Security guide',
    '',
    selected === 'exit' ? ' ❯ No, exit' : '   No, exit',
    selected === 'trust' ? ' ❯ Yes, I trust this folder' : '   Yes, I trust this folder',
    '',
    ' Enter to confirm · Esc to cancel',
    '',
    '',
  ].join('\r\n')

const row = (value: unknown): string => `${JSON.stringify(value)}\n`
let seq = 0
/** 기록 줄은 앞 줄에 이어 단다(parentUuid) — 뿌리가 둘이면 Claude 되감기 가지로 읽힌다. */
let parent: string | null = null
const link = (uuid: string): { uuid: string; parentUuid: string | null } => {
  const linked = { uuid, parentUuid: parent }
  parent = uuid
  return linked
}
const stamp = (offsetMs = 0): string => new Date(Date.parse('2026-12-01T01:00:00.000Z') + offsetMs).toISOString()
const human = (text: string, at = stamp()): string => {
  seq += 1
  return row({ type: 'user', sessionId: SESSION, origin: { kind: 'human' }, ...link(`u-${seq}`), timestamp: at, message: { role: 'user', content: text } })
}
const reply = (text: string, at = stamp(1000)): string => {
  seq += 1
  return row({ type: 'assistant', sessionId: SESSION, ...link(`a-${seq}`), timestamp: at, message: { id: `m-${seq}`, role: 'assistant', model: 'claude-fx', content: [{ type: 'text', text }] } })
}
const asked = (): string => row({ type: 'assistant', sessionId: SESSION, ...link('a-q'), timestamp: stamp(2000), message: { id: 'm-q', role: 'assistant', model: 'claude-fx', content: [{ type: 'tool_use', id: 'call-seat', name: 'AskUserQuestion', input: { questions: [QUESTION] } }] } })
const answered = (choice: string): string =>
  row({ type: 'user', sessionId: SESSION, ...link('r-q'), timestamp: stamp(3000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-seat', content: `Your questions have been answered: "${QUESTION.question}"="${choice}". You can now continue with these answers in mind.` }] }, toolUseResult: { questions: [QUESTION], answers: { [QUESTION.question]: choice } } })

class FakeBackend implements InputBackend {
  status = 'idle'
  /** 에이전트 상태 seq — guard 처럼 `send` 가 기대 seq 와 다르면 거절한다(r2 G-r2-3). */
  seq = 1
  /** 화면을 읽을 때 부르는 갈고리 — 판독과 키 사이 상태가 바뀌는 장면을 만든다. */
  onScreen: (() => void) | null = null
  /** 키 응답 전에 기다릴 것 — 겹친 호출 장면. */
  sendGate: Promise<void> | null = null
  screenText = EMPTY
  /** 화면 차례 — 있으면 읽을 때마다 앞에서 하나씩 꺼낸다(마지막 것은 남긴다). */
  screens: string[] = []
  input = { revision: 1, idleMs: 10_000 }
  observed: string | null = observedSessionKey({ source: SESSION_REF.source, kind: SESSION_REF.kind, value: SESSION })
  readonly prompts: { paneId: string; text: string }[] = []
  readonly keys: { paneId: string; text: string }[] = []
  readonly located: string[] = []
  /** true 면 `locate` 가 pane 을 못 찾는다(null). */
  lost = false
  /** 키를 넣을 때 기록에 쓰는 줄 — 없으면 쓰지 않는다. */
  keyLine: ((key: string) => string | null) | null = null
  readonly file: string

  constructor(file: string) {
    this.file = file
  }

  async locate(paneId: string): Promise<TerminalIdentity | null> {
    this.located.push(paneId)
    if (this.lost) return null
    return { epoch: 'e', ptyId: 't', paneId, tabId: 'tab', workspaceId: 'wa', path: AGENT_HOME, repo: AGENT_HOME, title: 'x' }
  }

  async observe(): Promise<PaneObservation> {
    // 조용함 = 한가(준비 관문) — 작업 중·막힘이면 넣지 않고 기다린다.
    return { status: this.status, seq: this.seq, quiet: this.status === 'idle', unmanaged: false, input: this.input, anyInput: null, session: this.observed }
  }

  unmanagedPrompt(): boolean {
    return true
  }

  async manifestVerified(): Promise<boolean> {
    return true
  }

  async screen(): Promise<ScreenRead> {
    this.onScreen?.()
    const text = this.screens.length > 1 ? this.screens.shift()! : (this.screens[0] ?? this.screenText)
    return { text, input: this.input, anyInput: null, seq: this.seq }
  }

  async prompt(pane: TerminalIdentity, input: { text: string; inputRevision: number }): Promise<SendResult> {
    if (input.inputRevision !== this.input.revision) return 'refused'
    this.input = { ...this.input, revision: this.input.revision + 1 }
    this.prompts.push({ paneId: pane.paneId, text: input.text })
    fs.appendFileSync(this.file, human(input.text, new Date().toISOString()))
    return 'sent'
  }

  async send(pane: TerminalIdentity, input: { text: string; seq: number | null; inputRevision: number | null }): Promise<KeyResult> {
    if (this.sendGate !== null) await this.sendGate
    // guard 울타리 — 기대 seq·(주면) 입력 revision 이 지금과 다르면 쓰지 않는다.
    if ((input.seq !== null && input.seq !== this.seq) || (input.inputRevision !== null && input.inputRevision !== this.input.revision)) return { kind: 'refused' }
    this.input = { ...this.input, revision: this.input.revision + 1 }
    this.keys.push({ paneId: pane.paneId, text: input.text })
    const line = this.keyLine?.(input.text) ?? null
    if (line !== null) fs.appendFileSync(this.file, line)
    return { kind: 'sent', revision: input.inputRevision === null ? null : this.input.revision, anyRevision: null }
  }
}

const TIMING = { pollMs: 5, gateMs: 5, quietMs: 500, confirmMs: 600, recordPollMs: 10, stepGapMs: 1, answerConfirmMs: 600, stopConfirmMs: 300 }

/** 에이전트 집 workspace — 대화 탭 둘(`pa1` 세션 있음 · `pb1` 세션 없음). 레포 worktree 에는 claude pane `r1`. */
function talkState(input: { paPane?: Partial<PaneRow> } = {}): { talk: TalkState; list: ListState } {
  const pa = fixturePane('pa1', 'claude', { agentSession: SESSION_REF, cwd: AGENT_HOME, stableCwd: AGENT_HOME, ...input.paPane })
  const pb = fixturePane('pb1', 'claude', { agentSession: null, cwd: AGENT_HOME, stableCwd: AGENT_HOME })
  const workspace = fixtureWorktree({ path: AGENT_HOME, branch: 'agent', repoName: 'agent', panes: [pa, pb] }).workspace
  const home: AgentHomeRow = { agentId: 'default', name: null, home: AGENT_HOME, tool: { kind: 'ok', tool: 'claude' }, workspace }
  const repo = fixtureWorktree({ path: REPO, branch: 'main', repoName: 'demo', isLinked: false, panes: [fixturePane('r1', 'claude', { agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 'repo-session' }, cwd: REPO })] })
  const list: ListState = { repos: [{ root: REPO, name: 'demo', error: null, worktrees: [repo] }], retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: USER_HOME, link: liveLink() }
  return { talk: { agentHomes: [home], home: USER_HOME }, list }
}

function setup(input: { paPane?: Partial<PaneRow>; noBackend?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c51t-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, `${SESSION}.jsonl`)
  parent = null
  fs.writeFileSync(file, human('이전 지시') + reply('이전 답'))
  const backend = new FakeBackend(file)
  let state = talkState(input)
  const events: TalkEvent[] = []
  const inputs: TalkInputState[] = []
  const logs: string[] = []
  const logLines: { tag: string; fields: Record<string, unknown> | undefined }[] = []
  const revealed: string[] = []
  const talk = new AgentTalk({
    state: () => state.talk,
    read: () => ({ state: state.list, prefs: null }),
    backend: () => (input.noBackend === true ? null : backend),
    pushEvent: (event) => events.push(event),
    pushInput: (pushed) => inputs.push(pushed),
    log: (tag, fields) => {
      logs.push(tag)
      logLines.push({ tag, fields })
    },
    reveal: (target) => revealed.push(target),
    exists: (target) => target.endsWith('.md') || target.endsWith('/inbox'),
    sleep: async () => {},
    chat: { resolveFile: () => file, pollMs: 20, graceMs: 30, refreshMs: 5, retryMs: 20 },
    hub: { resolveFile: () => ({ kind: 'found', file }), timing: TIMING },
  })
  cleanups.push(() => talk.chat.stop())
  const until = async <T>(read: () => T | undefined, timeoutMs = 2000): Promise<T> => {
    const started = Date.now()
    for (;;) {
      const value = read()
      if (value !== undefined) return value
      if (Date.now() - started > timeoutMs) throw new Error('timeout')
      await new Promise((done) => setTimeout(done, 5))
    }
  }
  const settled = (id: string): Promise<TalkInputState> => until(() => inputs.filter((pushed) => pushed.requestId === id).find((pushed) => !['queued', 'sending'].includes(pushed.state)))
  const itemsOf = (subId: string): TalkItem[] => {
    let items: TalkItem[] = []
    for (const event of events.filter((one) => one.subId === subId)) {
      if (event.frame.kind === 'page' && event.frame.reset) items = [...event.frame.items]
      else if (event.frame.kind !== 'unavailable') for (const item of event.frame.items) items = [...items.filter((one) => one.id !== item.id), item].sort((a, b) => a.id - b.id)
    }
    return items
  }
  return { talk, backend, file, events, inputs, logs, logLines, revealed, until, settled, itemsOf, setState: (next: ReturnType<typeof talkState>) => (state = next) }
}

describe('C10 채널 — 에이전트 탭의 pane 만', () => {
  it('에이전트 pane 은 Claude 채널, 레포 pane·없는 pane 은 not_listed, 세션 없으면 no_session', () => {
    const { talk } = talkState()
    expect(agentTalkChannel({ state: talk, channelId: 'pa1' })).toMatchObject({ ok: true, kind: 'claude', channel: { session: SESSION_REF, place: { worktree: AGENT_HOME, home: USER_HOME } } })
    expect(agentTalkChannel({ state: talk, channelId: 'r1' })).toEqual({ ok: false, reason: 'not_listed' })
    expect(agentTalkChannel({ state: talk, channelId: 'nope' })).toEqual({ ok: false, reason: 'not_listed' })
    expect(agentTalkChannel({ state: talk, channelId: 'pb1' })).toEqual({ ok: false, reason: 'no_session' })
    expect(agentTalkChannel({ state: null, channelId: 'pa1' })).toEqual({ ok: false, reason: 'not_ready' })
  })
  it('레포 pane·없는 pane 으로는 구독·보내기·답·멈추기·신뢰·화면 읽기가 모두 거절되고 백엔드 호출 0', async () => {
    const t = setup()
    for (const paneId of ['r1', 'nope']) {
      expect(t.talk.subscribe({ subId: 's1', paneId })).toEqual({ ok: false, reason: 'not_agent_pane' })
      expect(t.talk.send({ requestId: 'q1', paneId, text: '안녕' })).toEqual({ ok: false, reason: 'not_agent_pane' })
      expect(t.talk.answer({ requestId: 'q2', paneId, question: 1, call: 'c', digest: 'd', answers: [{ choices: [0], other: null }] })).toEqual({ ok: false, reason: 'not_agent_pane' })
      expect(t.talk.stop({ requestId: 'q3', paneId })).toEqual({ ok: false, reason: 'not_agent_pane' })
      expect(await t.talk.trust({ paneId, choice: 'trust' })).toEqual({ ok: false, reason: 'not_agent_pane' })
      expect(await t.talk.screen({ paneId })).toEqual({ kind: 'none' })
      expect(t.talk.reveal({ paneId, path: 'notes.md' })).toEqual({ ok: false })
    }
    expect(t.backend.located).toEqual([])
    expect(t.backend.prompts).toEqual([])
    expect(t.backend.keys).toEqual([])
    expect(t.talk.subscriptionCount()).toBe(0)
  })
  it('모양이 틀린 요청은 bad_input — 기록 파일 경로를 받는 칸은 없다', () => {
    const t = setup()
    expect(t.talk.send({ requestId: 'bad id!', paneId: 'pa1', text: 'x' })).toEqual({ ok: false, reason: 'bad_input' })
    expect(t.talk.send({ requestId: 'ok1', paneId: 'pa1', file: '/etc/passwd' })).toEqual({ ok: false, reason: 'bad_input' })
    expect(t.talk.answer({ requestId: 'ok2', paneId: 'pa1', question: 1, call: null, digest: 'd', answers: [{ choices: ['x'], other: null }] })).toEqual({ ok: false, reason: 'bad_input' })
  })
  it('C11④ — 에이전트 집이 있는 상태로 폰 목록(`buildMobileList`)에 에이전트 채널 0', () => {
    const { list, talk } = talkState()
    const withHomes = { ...list, agentHomes: talk.agentHomes }
    const built = buildMobileList({ state: withHomes, prefs: null })
    const channels = built.repos.flatMap((repo) => repo.tasks.flatMap((task) => task.channels)).map((channel) => channel.id)
    expect(channels).toContain('r1')
    expect(channels.filter((id) => id === 'pa1' || id === 'pb1')).toEqual([])
  })
})

describe('C1 기록 구독 — 말풍선·살아 있는 갱신·구독 해제', () => {
  it('첫 페이지에 사용자·답 말풍선, 기록에 줄이 붙으면 1초 안에 바뀐 말풍선이 온다(실 파일 꼬리)', async () => {
    const t = setup()
    expect(t.talk.subscribe({ subId: 'sub-a', paneId: 'pa1' })).toEqual({ ok: true, subId: 'sub-a' })
    await t.until(() => (t.itemsOf('sub-a').length >= 2 ? true : undefined))
    expect(t.itemsOf('sub-a').map((item) => item.kind)).toEqual(['prompt', 'reply'])
    const appended = Date.now()
    fs.appendFileSync(t.file, human('새 지시') + reply('`notes/today.md` 에 적었어요'))
    await t.until(() => (t.itemsOf('sub-a').length >= 4 ? true : undefined), 1000)
    expect(Date.now() - appended).toBeLessThan(1000)
    const last = t.itemsOf('sub-a').at(-1)
    expect(last).toMatchObject({ kind: 'reply', body: { text: '`notes/today.md` 에 적었어요' } })
  })
  it('세션이 아직 없으면(기동 직후·신뢰 창) 오류 없이 기다림(unavailable no_session · retrying)', async () => {
    const t = setup()
    expect(t.talk.subscribe({ subId: 'sub-b', paneId: 'pb1' })).toEqual({ ok: true, subId: 'sub-b' })
    const frame = await t.until(() => t.events.find((event) => event.subId === 'sub-b')?.frame)
    expect(frame).toEqual({ kind: 'unavailable', reason: 'no_session', retrying: true })
  })
  it('구독 해제(대화 화면 닫기·다른 대화로) — 구독 0, 판독자는 유예 뒤 사라진다', async () => {
    const t = setup()
    t.talk.subscribe({ subId: 'sub-c', paneId: 'pa1' })
    await t.until(() => (t.itemsOf('sub-c').length >= 2 ? true : undefined))
    expect(t.talk.chat.readerCount()).toBe(1)
    t.talk.unsubscribe({ subId: 'sub-c' })
    expect(t.talk.subscriptionCount()).toBe(0)
    expect(t.talk.chat.subscriberCount()).toBe(0)
    await t.until(() => (t.talk.chat.readerCount() === 0 ? true : undefined))
    const before = t.events.length
    fs.appendFileSync(t.file, human('닫은 뒤'))
    await new Promise((done) => setTimeout(done, 80))
    expect(t.events.length).toBe(before)
  })
  it('렌더러가 바뀌면(rendererGone) 구독을 다 닫는다', async () => {
    const t = setup()
    t.talk.subscribe({ subId: 'sub-d', paneId: 'pa1' })
    t.talk.subscribe({ subId: 'sub-e', paneId: 'pa1' })
    t.talk.rendererGone('reload')
    expect(t.talk.subscriptionCount()).toBe(0)
    expect(t.talk.chat.subscriberCount()).toBe(0)
  })
})

describe('C2 보내기 — 그 pane 에 정확히 한 번', () => {
  it('보낸 글이 대화 pane 에 넣기 1회 · 기록 대조 1건 · delivered', async () => {
    const t = setup()
    expect(t.talk.send({ requestId: 'send-1', paneId: 'pa1', text: '오늘 할 일 정리해 줘' })).toEqual({ ok: true })
    expect(await t.settled('send-1')).toMatchObject({ state: 'delivered', op: 'send' })
    expect(t.backend.prompts).toEqual([{ paneId: 'pa1', text: '오늘 할 일 정리해 줘' }])
    const lines = fs.readFileSync(t.file, 'utf8').split('\n').filter((line) => line.includes('오늘 할 일 정리해 줘'))
    expect(lines).toHaveLength(1)
    // 허브 로그는 데스크톱 이름으로 갈린다 — 폰 로그(`mobile.*`)와 섞이지 않는다.
    expect(t.logs.some((tag) => tag.startsWith('mobile.'))).toBe(false)
  })
  it('같은 요청 id 를 두 번 보내도 넣기 1회', async () => {
    const t = setup()
    t.talk.send({ requestId: 'send-2', paneId: 'pa1', text: '한 번만' })
    t.talk.send({ requestId: 'send-2', paneId: 'pa1', text: '한 번만' })
    await t.settled('send-2')
    expect(t.backend.prompts).toHaveLength(1)
  })
  it('C2② 빈 글·공백만은 empty, C2④ 슬래시 명령은 slash — 쓰기 0', () => {
    const t = setup()
    expect(t.talk.send({ requestId: 'e1', paneId: 'pa1', text: '   \n ' })).toEqual({ ok: false, reason: 'empty' })
    expect(t.talk.send({ requestId: 'e2', paneId: 'pa1', text: '/clear' })).toEqual({ ok: false, reason: 'slash' })
    expect(t.talk.send({ requestId: 'e3', paneId: 'pa1', text: '  /model' })).toEqual({ ok: false, reason: 'slash' })
    expect(t.backend.located).toEqual([])
  })
  it('S8 — 작업 중 보냄은 queued(turn) 로 기다렸다 조용해지면 넣는다', async () => {
    const t = setup()
    t.backend.status = 'working'
    t.talk.send({ requestId: 'send-3', paneId: 'pa1', text: '끝나면 이것도' })
    await t.until(() => t.inputs.find((pushed) => pushed.requestId === 'send-3' && pushed.wait === 'turn'))
    expect(t.backend.prompts).toEqual([])
    t.backend.status = 'idle'
    expect(await t.settled('send-3')).toMatchObject({ state: 'delivered' })
    expect(t.backend.prompts).toHaveLength(1)
  })
  it('대기 중 취소 — cancelled, 넣기 0', async () => {
    const t = setup()
    t.backend.status = 'working'
    t.talk.send({ requestId: 'send-4', paneId: 'pa1', text: '취소할 글' })
    await t.until(() => t.inputs.find((pushed) => pushed.requestId === 'send-4'))
    t.talk.cancel({ requestId: 'send-4' })
    expect(await t.settled('send-4')).toMatchObject({ state: 'cancelled' })
    expect(t.backend.prompts).toEqual([])
  })
})

describe('C4 질문 답 — 폰 question.answer 와 같은 경로', () => {
  it('열린 대화의 대기 질문에 답 → 숫자 키(데스크톱이 만들지 않는다)·기록 tool_result · delivered', async () => {
    const t = setup()
    fs.appendFileSync(t.file, asked())
    t.talk.subscribe({ subId: 'sub-q', paneId: 'pa1' })
    const question = await t.until(() => {
      const item = t.itemsOf('sub-q').find((one) => one.kind === 'question')
      return item?.kind === 'question' ? item : undefined
    })
    expect(question).toMatchObject({ state: 'pending', call: 'call-seat' })
    t.backend.status = 'blocked'
    t.backend.screenText = QUESTION_SCREEN
    t.backend.keyLine = (key) => (key === '2' ? answered('통로') : null)
    expect(t.talk.answer({ requestId: 'ans-1', paneId: 'pa1', question: question.id, call: question.call, digest: question.digest, answers: [{ choices: [1], other: null }] })).toEqual({ ok: true })
    expect(await t.settled('ans-1')).toMatchObject({ state: 'delivered', op: 'answer' })
    expect(t.backend.keys).toEqual([{ paneId: 'pa1', text: '2' }])
    await t.until(() => {
      const item = t.itemsOf('sub-q').find((one) => one.kind === 'question')
      return item?.kind === 'question' && item.state === 'answered' ? item : undefined
    })
  })
  it('지문이 다르면(다른 질문) question_changed — 키 0', async () => {
    const t = setup()
    fs.appendFileSync(t.file, asked())
    t.talk.subscribe({ subId: 'sub-q2', paneId: 'pa1' })
    const question = await t.until(() => {
      const item = t.itemsOf('sub-q2').find((one) => one.kind === 'question')
      return item?.kind === 'question' ? item : undefined
    })
    t.backend.status = 'blocked'
    t.backend.screenText = QUESTION_SCREEN
    t.talk.answer({ requestId: 'ans-2', paneId: 'pa1', question: question.id, call: question.call, digest: 'other-digest', answers: [{ choices: [0], other: null }] })
    expect(await t.settled('ans-2')).toMatchObject({ state: 'failed', reason: 'question_changed' })
    expect(t.backend.keys).toEqual([])
  })
})

describe('C3 멈추기·C4④ 건너뛰기 — 폰 stopTurn 경로로 Esc 1회', () => {
  it('작업 중 멈추기 → Esc 1회', async () => {
    const t = setup()
    t.backend.status = 'working'
    t.backend.keyLine = (key) => {
      if (key !== KEY.esc) return null
      t.backend.status = 'idle'
      return human('[Request interrupted by user]', new Date().toISOString())
    }
    expect(t.talk.stop({ requestId: 'stop-1', paneId: 'pa1' })).toEqual({ ok: true })
    await t.settled('stop-1')
    expect(t.backend.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
  })
  it('한가하면 not_running — 키 0', async () => {
    const t = setup()
    t.talk.stop({ requestId: 'stop-2', paneId: 'pa1' })
    expect(await t.settled('stop-2')).toMatchObject({ state: 'failed', reason: 'not_running' })
    expect(t.backend.keys).toEqual([])
  })
})

describe('C4④ 건너뛰기 — 멈추기와 다른 길 (r1 G3)', () => {
  it('막힘 + 화면의 질문 상자 → Esc 1회 · 사유(blockedReason)·digest 와 무관(사유 unknown 실측 장면)', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [QUESTION_SCREEN]
    expect(await t.talk.skip({ paneId: 'pa1' })).toEqual({ ok: true })
    expect(t.backend.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
  })
  it('작업 중(카드는 기록으로 서 있는데 herdr 는 아직 working) → 키 0 · not_waiting — 턴을 끊지 않는다', async () => {
    const t = setup()
    t.backend.status = 'working'
    t.backend.screens = [QUESTION_SCREEN]
    expect(await t.talk.skip({ paneId: 'pa1' })).toEqual({ ok: false, reason: 'not_waiting' })
    expect(t.backend.keys).toEqual([])
  })
  it('막혔지만 질문 상자가 아님(신뢰 창·빈 입력창) → 키 0 · no_question', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [EMPTY]
    expect(await t.talk.skip({ paneId: 'pa1' })).toEqual({ ok: false, reason: 'no_question' })
    expect(t.backend.keys).toEqual([])
  })
  it('r2 R2-1 — 같은 pane 에 건너뛰기가 겹치면 키는 1회(둘째는 busy)', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [QUESTION_SCREEN]
    let open: () => void = () => undefined
    t.backend.sendGate = new Promise((done) => (open = done))
    const both = Promise.all([t.talk.skip({ paneId: 'pa1' }), t.talk.skip({ paneId: 'pa1' })])
    await new Promise((done) => setTimeout(done, 10))
    open()
    expect(await both).toEqual([{ ok: true }, { ok: false, reason: 'busy' }])
    expect(t.backend.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
  })
  it('r2 R2-2 — 대기 글 + 건너뛰기 → 상태 풀림 → 그 글이 delivered(건너뛰기 Esc 를 맥 입력으로 보지 않는다)', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [QUESTION_SCREEN]
    expect(t.talk.send({ requestId: 'wait-1', paneId: 'pa1', text: '대기 중 보낸 글' })).toEqual({ ok: true })
    await t.until(() => t.inputs.find((pushed) => pushed.requestId === 'wait-1' && pushed.state === 'queued'))
    expect(await t.talk.skip({ paneId: 'pa1' })).toEqual({ ok: true })
    t.backend.status = 'idle'
    t.backend.screens = [EMPTY]
    expect(await t.settled('wait-1')).toMatchObject({ state: 'delivered' })
    expect(t.backend.prompts).toEqual([{ paneId: 'pa1', text: '대기 중 보낸 글' }])
    expect(t.backend.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
  })
  it('r2 G-r2-1② — 판독(observe)과 화면 읽기 사이 상태 seq 가 바뀌면 키 0 · state_changed', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [QUESTION_SCREEN]
    t.backend.onScreen = () => {
      t.backend.seq += 1
    }
    expect(await t.talk.skip({ paneId: 'pa1' })).toEqual({ ok: false, reason: 'state_changed' })
    expect(t.backend.keys).toEqual([])
    // 양성 — seq 가 그대로면 Esc 1회.
    t.backend.onScreen = null
    expect(await t.talk.skip({ paneId: 'pa1' })).toEqual({ ok: true })
    expect(t.backend.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
  })
  it('r2 R2-6 — 셸 pane(Claude 아님)에 건너뛰기 → 키 0', async () => {
    const t = setup({ paPane: { agent: null } })
    t.backend.status = 'blocked'
    t.backend.screens = [QUESTION_SCREEN]
    expect(await t.talk.skip({ paneId: 'pa1' })).toMatchObject({ ok: false })
    expect(t.backend.keys).toEqual([])
  })
  it('레포 pane·없는 pane·모양 틀림 → 거절, 백엔드 호출 0', async () => {
    const t = setup()
    expect(await t.talk.skip({ paneId: 'r1' })).toEqual({ ok: false, reason: 'not_agent_pane' })
    expect(await t.talk.skip({ paneId: 'zz' })).toEqual({ ok: false, reason: 'not_agent_pane' })
    expect(await t.talk.skip({})).toEqual({ ok: false, reason: 'bad_input' })
    expect(t.backend.located).toEqual([])
  })
})

describe('C6 신뢰 창 — 판별·키 순서·재판독', () => {
  it('① 판별: 맨 아래 선택 상자에 No, exit + Yes, I trust this folder · 선택 표시', () => {
    expect(readTrustScreen(trustScreen('exit'))).toEqual({ kind: 'trust', selected: 'exit' })
    expect(readTrustScreen(trustScreen('trust'))).toEqual({ kind: 'trust', selected: 'trust' })
    // 번호가 붙은 판·ANSI 색이 섞인 화면도 받는다.
    expect(readTrustScreen(trustScreen('exit').replace(' ❯ No, exit', ' ❯ 1. No, exit').replace('   Yes, I trust', '   2. Yes, I trust'))).toEqual({ kind: 'trust', selected: 'exit' })
    expect(readTrustScreen(trustScreen('trust').replace('Yes, I trust this folder', '\x1b[36mYes, I trust this folder\x1b[39m'))).toEqual({ kind: 'trust', selected: 'trust' })
  })
  it('① 제목 문구에 기대지 않는다 — 제목이 달라도 선택지 글이면 참, 제목만 있고 선택지가 없으면 거짓', () => {
    expect(readTrustScreen(trustScreen('exit').replace('Quick safety check', 'Do you trust the files in this folder?'))).toEqual({ kind: 'trust', selected: 'exit' })
    expect(readTrustScreen([RULE, ' Quick safety check: Is this a project you created or one you trust?', '', '❯ ', RULE].join('\r\n'))).toEqual({ kind: 'none' })
    // 한쪽만 · 질문 화면 · 빈 입력창 · 선택지 아래 글이 이어지는 화면(대화 속 인용)은 아니다.
    expect(readTrustScreen(trustScreen('exit').replace('   Yes, I trust this folder', '   Maybe later'))).toEqual({ kind: 'none' })
    expect(readTrustScreen(QUESTION_SCREEN)).toEqual({ kind: 'none' })
    expect(readTrustScreen(EMPTY)).toEqual({ kind: 'none' })
    expect(readTrustScreen([' ❯ No, exit', '   Yes, I trust this folder', '', '이어지는 답 글', '둘째 줄', '셋째 줄', RULE, '❯ ', RULE].join('\r\n'))).toEqual({ kind: 'none' })
  })
  it('③ 신뢰하고 시작 — ↓ → 다시 읽어 Yes 에 선택 표시가 있을 때만 Enter (키 순서 ↓, Enter · 처음 고른 pane 에만)', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('exit'), trustScreen('trust')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'trust' })).toEqual({ ok: true })
    expect(t.backend.keys).toEqual([
      { paneId: 'pb1', text: KEY.down },
      { paneId: 'pb1', text: KEY.enter },
    ])
  })
  it('③ 재판독 실패(↓ 유실 — 선택 표시가 그대로 No) → 키를 더 보내지 않고 not_selected', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('exit')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'trust' })).toEqual({ ok: false, reason: 'not_selected' })
    expect(t.backend.keys).toEqual([{ paneId: 'pb1', text: KEY.down }])
  })
  it('③ 이미 Yes 에 선택 표시면 ↓ 없이 — 그래도 Enter 직전에 다시 읽어 Yes 일 때 Enter', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('trust'), trustScreen('trust')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'trust' })).toEqual({ ok: true })
    expect(t.backend.keys).toEqual([{ paneId: 'pb1', text: KEY.enter }])
  })
  it('③ r1 G2 — 첫 판독이 Yes(오인) 이어도 Enter 직전 판독이 No 면 Enter 0 · not_selected', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('trust'), trustScreen('exit')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'trust' })).toEqual({ ok: false, reason: 'not_selected' })
    expect(t.backend.keys).toEqual([])
  })
  it('④ 나가기 — 선택 표시가 No, exit 면 Enter, 아니면 Esc', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('exit')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'exit' })).toEqual({ ok: true })
    t.backend.screens = [trustScreen('trust')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'exit' })).toEqual({ ok: true })
    expect(t.backend.keys.map((key) => key.text)).toEqual([KEY.enter, KEY.esc])
  })
  it('신뢰 창이 아니면(터미널에서 이미 치움) not_trust · 막힘이 아니면 키 0', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [EMPTY]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'trust' })).toEqual({ ok: false, reason: 'not_trust' })
    t.backend.status = 'idle'
    t.backend.screens = [trustScreen('trust')]
    expect(await t.talk.trust({ paneId: 'pb1', choice: 'trust' })).toEqual({ ok: false, reason: 'refused' })
    expect(t.backend.keys).toEqual([])
  })
  it('screen — 에이전트 pane 화면을 판독해 돌려준다', async () => {
    const t = setup()
    t.backend.screens = [trustScreen('exit')]
    expect(await t.talk.screen({ paneId: 'pb1' })).toEqual({ kind: 'trust', selected: 'exit' })
  })
})

describe('C1④ 파일 링크 — 그 대화 집 안 파일만 Finder 에서', () => {
  it('집 기준 상대경로·~ 경로·절대경로 중 집 안 + 있는 파일만 연다', () => {
    const t = setup()
    expect(t.talk.reveal({ paneId: 'pa1', path: 'notes/today.md' })).toEqual({ ok: true })
    expect(t.talk.reveal({ paneId: 'pa1', path: '~/agents/default/inbox' })).toEqual({ ok: true })
    expect(t.talk.reveal({ paneId: 'pa1', path: `${AGENT_HOME}/plan.md` })).toEqual({ ok: true })
    expect(t.revealed).toEqual([`${AGENT_HOME}/notes/today.md`, `${AGENT_HOME}/inbox`, `${AGENT_HOME}/plan.md`])
    // 집 밖(.. 로 빠짐·다른 절대경로)·없는 파일은 거절.
    expect(t.talk.reveal({ paneId: 'pa1', path: '../../secret.md' })).toEqual({ ok: false })
    expect(t.talk.reveal({ paneId: 'pa1', path: '/etc/hosts.md' })).toEqual({ ok: false })
    expect(t.talk.reveal({ paneId: 'pa1', path: 'missing.txt' })).toEqual({ ok: false })
    expect(t.revealed).toHaveLength(3)
  })
})

describe('기기 이름', () => {
  it('데스크톱 대화 요청은 폰 기기와 다른 이름 하나로 묶인다', () => {
    expect(TALK_DEVICE).toBe('desktop-agent')
  })
})

// CORR-52 C8 — 입력창 Enter 보내기 시도의 진단 기록(렌더러 → main 로그). 닫힌 목록만, 글 내용 0.
describe('CORR-52 C8 보내기 진단 기록', () => {
  const MARK = '지어낸표지-가나다-7731'
  it('갈래마다 main 로그 한 줄(agent_talk.send_key) · 제출 결과 한 줄(agent_talk.send_result)', () => {
    const t = setup()
    for (const branch of ['composing', 'locked', 'empty', 'sending', 'slash', 'submitted']) t.talk.trace({ step: 'key', paneId: 'pa1', branch, length: 4 })
    t.talk.trace({ step: 'result', paneId: 'pa1', outcome: 'accepted', reason: null })
    t.talk.trace({ step: 'result', paneId: 'pa1', outcome: 'refused', reason: 'not_ready' })
    t.talk.trace({ step: 'result', paneId: 'pa1', outcome: 'ipc_error', reason: null })
    const lines = t.logLines.filter((line) => line.tag.startsWith('agent_talk.send_'))
    expect(lines.filter((line) => line.tag === 'agent_talk.send_key').map((line) => line.fields)).toEqual(
      ['composing', 'locked', 'empty', 'sending', 'slash', 'submitted'].map((branch) => ({ paneId: 'pa1', branch, length: 4 })),
    )
    expect(lines.filter((line) => line.tag === 'agent_talk.send_result').map((line) => line.fields)).toEqual([
      { paneId: 'pa1', outcome: 'accepted', reason: null },
      { paneId: 'pa1', outcome: 'refused', reason: 'not_ready' },
      { paneId: 'pa1', outcome: 'ipc_error', reason: null },
    ])
    expect(t.backend.located).toEqual([])
  })
  it('닫힌 목록 밖·모양이 틀린 기록은 버린다(로그 0) — 글 칸을 실어 보내도 로그에 글 0', () => {
    const t = setup()
    t.talk.trace({ step: 'key', paneId: 'pa1', branch: 'typed', length: 1 })
    t.talk.trace({ step: 'key', paneId: 'pa1', branch: 'empty', length: -1 })
    t.talk.trace({ step: 'result', paneId: 'pa1', outcome: 'refused', reason: 'made_up' })
    t.talk.trace({ step: 'text', paneId: 'pa1', text: MARK })
    t.talk.trace(null)
    expect(t.logLines.filter((line) => line.tag.startsWith('agent_talk.send_'))).toEqual([])
    t.talk.trace({ step: 'key', paneId: 'pa1', branch: 'empty', length: 65537 })
    // r1 R1-05 — 지금 에이전트 대화 pane 이 아닌 id(표지 문자열·레포 pane·없는 pane)는 버린다.
    for (const paneId of [MARK, 'r1', 'gone']) t.talk.trace({ step: 'key', paneId, branch: 'empty', length: 0 })
    expect(t.logLines.filter((line) => line.tag.startsWith('agent_talk.send_'))).toEqual([])
    t.talk.trace({ step: 'key', paneId: 'pa1', branch: 'submitted', length: MARK.length, text: MARK })
    const lines = t.logLines.filter((line) => line.tag.startsWith('agent_talk.send_'))
    expect(lines).toHaveLength(1)
    expect(JSON.stringify(lines)).not.toContain(MARK)
  })
})

// CORR-74 K7·K12 — 폰 신뢰 카드는 데스크톱 신뢰 카드와 같은 판독·키 함수(`trustKeys`)다. 같은 화면 차례 → 같은 결과·같은 키(데스크톱 결과 불변).
// 대상 판정은 폰 허브가 하므로 여기서는 집 pane 으로 좁히지 않는다(레포 Claude pane `r1` — H5). 거절(`exit`)은 폰 길에 없다.
describe('CORR-74 폰 신뢰 — 데스크톱과 같은 판독·키', () => {
  const scenes: { name: string; status: string; screens: string[] }[] = [
    { name: 'No 선택 → ↓·재판독 Yes·Enter', status: 'blocked', screens: [trustScreen('exit'), trustScreen('trust')] },
    { name: '이미 Yes → Enter', status: 'blocked', screens: [trustScreen('trust'), trustScreen('trust')] },
    { name: '↓ 뒤에도 Yes 아님 → Enter 0', status: 'blocked', screens: [trustScreen('exit')] },
    { name: '첫 판독 Yes·재판독 No → Enter 0', status: 'blocked', screens: [trustScreen('trust'), trustScreen('exit')] },
    { name: '신뢰 창 아님', status: 'blocked', screens: [EMPTY] },
    { name: '그 사이 막힘이 풀림 → 키 0', status: 'idle', screens: [trustScreen('trust')] },
  ]
  for (const scene of scenes) {
    it(`S7 ${scene.name} — 폰 결과·키 = 데스크톱 결과·키`, async () => {
      const desk = setup()
      desk.backend.status = scene.status
      desk.backend.screens = [...scene.screens]
      const deskResult = await desk.talk.trust({ paneId: 'pb1', choice: 'trust' })
      const phone = setup()
      phone.backend.status = scene.status
      phone.backend.screens = [...scene.screens]
      expect(await phone.talk.trustFromPhone({ paneId: 'pb1' })).toEqual(deskResult)
      expect(phone.backend.keys).toEqual(desk.backend.keys)
    })
  }

  it('H5 — 레포 Claude pane 에도 같은 함수(데스크톱 `trust` 는 집 pane 만 — 그대로)', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('exit'), trustScreen('trust')]
    expect(await t.talk.trust({ paneId: 'r1', choice: 'trust' })).toEqual({ ok: false, reason: 'not_agent_pane' })
    expect(await t.talk.trustFromPhone({ paneId: 'r1' })).toEqual({ ok: true })
    expect(t.backend.keys).toEqual([
      { paneId: 'r1', text: KEY.down },
      { paneId: 'r1', text: KEY.enter },
    ])
  })

  it('겹침 막기는 데스크톱과 같은 장부 — 데스크톱 신뢰가 키를 보내는 동안 폰 신뢰는 refused', async () => {
    const t = setup()
    t.backend.status = 'blocked'
    t.backend.screens = [trustScreen('trust'), trustScreen('trust')]
    let release: () => void = () => {}
    t.backend.sendGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const desk = t.talk.trust({ paneId: 'pb1', choice: 'trust' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(await t.talk.trustFromPhone({ paneId: 'pb1' })).toEqual({ ok: false, reason: 'refused' })
    release()
    expect(await desk).toEqual({ ok: true })
  })

  it('신뢰 대기 판독(trustScreenOf) = readTrustScreen 결과', async () => {
    const t = setup()
    t.backend.screens = [trustScreen('exit')]
    expect(await t.talk.trustScreenOf({ paneId: 'r1' })).toEqual({ kind: 'trust', selected: 'exit' })
    t.backend.screens = [EMPTY]
    expect(await t.talk.trustScreenOf({ paneId: 'r1' })).toEqual({ kind: 'none' })
  })

  it('R4-01 — 백엔드 없음·pane 못 찾음이면 trustScreenOf 는 null(모름 — 폰 허브가 직전 값 유지), 같은 상황의 데스크톱 screen() 은 none(K12 불변)', async () => {
    const gone = setup({ noBackend: true })
    expect(await gone.talk.trustScreenOf({ paneId: 'pb1' })).toBeNull()
    expect(await gone.talk.screen({ paneId: 'pb1' })).toEqual({ kind: 'none' })
    const lost = setup()
    lost.backend.lost = true
    lost.backend.screens = [trustScreen('exit'), trustScreen('exit')]
    expect(await lost.talk.trustScreenOf({ paneId: 'pb1' })).toBeNull()
    expect(await lost.talk.screen({ paneId: 'pb1' })).toEqual({ kind: 'none' })
    expect(lost.backend.located).toEqual(['pb1', 'pb1'])
  })
})
