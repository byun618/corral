// CORR-73 C5 — 같은 결과(허브 수준, G4 빠른): 가짜 백엔드·기록 파일 하나에 데스크톱 `AgentTalk` 와 폰 허브(`service.ts` 와 같은 조립 — 새 채널 찾기
// `phoneChannel`·`phoneChatChannel`)를 각각 붙여 같은 조작을 하고 결과를 견준다.
//   ① 같은 기록 → 두 구독의 말풍선이 같다  ② 보내기 1건 → 백엔드가 받은 글·기록 대조(1건)·결과가 같다
//   ③ 같은 질문·첫 선택지 → 보낸 키 열이 같다  ④ 멈추기 → 보낸 키(Esc 1회)·결과가 같다 · 대기 판정이 갈릴 수 있는 장면(사유 없음·권한)의 멈추기 허용이 같다
// 기록 줄·가짜 백엔드는 `agent-talk.test.ts` 와 같은 모양이다(시험 파일은 서로 import 하지 않는다 — 옮겨 적었다). 경로·이름은 가짜다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readTalkFrame, TALK_FINAL, type TalkFrame, type TalkInputState, type TalkItem } from '../../shared/agent-talk.js'
import type { AgentHomeRow, AgentSessionRef, PaneRow } from '../../shared/types.js'
import type { TerminalIdentity } from '../adapter/index.js'
import { AgentTalk } from '../agent-talk.js'
import { InputHub, observedSessionKey, type InputBackend, type KeyResult, type PaneObservation, type ScreenRead, type SendResult } from './input.js'
import { KEY } from './keys.js'
import { fixturePane, fixtureWorktree, liveLink } from './list-fixture.js'
import type { ListInput, ListState } from './list.js'
import { phoneHubs } from './service.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

const USER_HOME = '/fx-c73-home'
const AGENT_HOME = '/fx-c73-home/agents/default'
const REPO = '/fx-c73-home/repos/demo'
const SESSION = 'c73-hub-0001'
const SESSION_REF: AgentSessionRef = { kind: 'id', agent: 'claude', source: 'herdr', id: SESSION }
const RULE = '─'.repeat(40)
const EMPTY = ['', RULE, '❯ ', RULE].join('\r\n')
const QUESTION = { question: '어느 색을 고를까요?', header: '색', multiSelect: false, options: [{ label: '빨강', description: '따뜻한 쪽' }, { label: '파랑', description: '차가운 쪽' }] }
const QUESTION_SCREEN = ['', RULE, ' ☐ 색', '어느 색을 고를까요?', '❯ 1. 빨강', '     따뜻한 쪽', '  2. 파랑', '     차가운 쪽', '  3. Type something.', RULE, '  4. Chat about this', 'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\r\n')
const TIMING = { pollMs: 5, gateMs: 5, quietMs: 500, confirmMs: 600, recordPollMs: 10, stepGapMs: 1, answerConfirmMs: 600, stopConfirmMs: 300 }

const row = (value: unknown): string => `${JSON.stringify(value)}\n`
/** 기록 줄 만들기 — 쪽마다 같은 줄을 쓰도록 순번·부모를 그 기록 하나에 묶는다. */
function recordWriter() {
  let seq = 0
  let parent: string | null = null
  const link = (uuid: string) => {
    const linked = { uuid, parentUuid: parent }
    parent = uuid
    return linked
  }
  const stamp = (offsetMs = 0): string => new Date(Date.parse('2026-12-01T01:00:00.000Z') + offsetMs).toISOString()
  return {
    human: (text: string, at = stamp()): string => {
      seq += 1
      return row({ type: 'user', sessionId: SESSION, origin: { kind: 'human' }, ...link(`u-${seq}`), timestamp: at, message: { role: 'user', content: text } })
    },
    reply: (text: string): string => {
      seq += 1
      return row({ type: 'assistant', sessionId: SESSION, ...link(`a-${seq}`), timestamp: stamp(1000), message: { id: `m-${seq}`, role: 'assistant', model: 'claude-fx', content: [{ type: 'text', text }] } })
    },
    asked: (): string => row({ type: 'assistant', sessionId: SESSION, ...link('a-q'), timestamp: stamp(2000), message: { id: 'm-q', role: 'assistant', model: 'claude-fx', content: [{ type: 'tool_use', id: 'call-color', name: 'AskUserQuestion', input: { questions: [QUESTION] } }] } }),
    answered: (choice: string): string =>
      row({ type: 'user', sessionId: SESSION, ...link('r-q'), timestamp: stamp(3000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-color', content: `Your questions have been answered: "${QUESTION.question}"="${choice}". You can now continue with these answers in mind.` }] }, toolUseResult: { questions: [QUESTION], answers: { [QUESTION.question]: choice } } }),
  }
}

class FakeBackend implements InputBackend {
  status = 'idle'
  seq = 1
  screenText = EMPTY
  input = { revision: 1, idleMs: 10_000 }
  observed: string | null = observedSessionKey({ source: SESSION_REF.source, kind: SESSION_REF.kind, value: SESSION })
  readonly prompts: { paneId: string; text: string }[] = []
  readonly keys: { paneId: string; text: string }[] = []
  keyLine: ((key: string) => string | null) | null = null
  constructor(
    readonly file: string,
    private readonly human: (text: string, at?: string) => string,
  ) {}
  async locate(paneId: string): Promise<TerminalIdentity | null> {
    return { epoch: 'e', ptyId: 't', paneId, tabId: 'tab', workspaceId: 'wa', path: AGENT_HOME, repo: AGENT_HOME, title: 'x' }
  }
  async observe(): Promise<PaneObservation> {
    return { status: this.status, seq: this.seq, quiet: this.status === 'idle', unmanaged: false, input: this.input, anyInput: null, session: this.observed }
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
  async prompt(pane: TerminalIdentity, input: { text: string; inputRevision: number }): Promise<SendResult> {
    if (input.inputRevision !== this.input.revision) return 'refused'
    this.input = { ...this.input, revision: this.input.revision + 1 }
    this.prompts.push({ paneId: pane.paneId, text: input.text })
    fs.appendFileSync(this.file, this.human(input.text, new Date().toISOString()))
    return 'sent'
  }
  async send(pane: TerminalIdentity, input: { text: string; seq: number | null; inputRevision: number | null }): Promise<KeyResult> {
    if ((input.seq !== null && input.seq !== this.seq) || (input.inputRevision !== null && input.inputRevision !== this.input.revision)) return { kind: 'refused' }
    this.input = { ...this.input, revision: this.input.revision + 1 }
    this.keys.push({ paneId: pane.paneId, text: input.text })
    const line = this.keyLine?.(input.text) ?? null
    if (line !== null) fs.appendFileSync(this.file, line)
    return { kind: 'sent', revision: input.inputRevision === null ? null : this.input.revision, anyRevision: null }
  }
}

/** 에이전트 집 workspace(대화 `pa1` — 세션 있음) + 레포 claude pane `r1`. 폰 목록 재료(`agentHomes` 포함)와 데스크톱 대화 상태가 같은 값이다. */
function state(input: { pane?: Partial<PaneRow> } = {}): ListState {
  const pa = fixturePane('pa1', 'claude', { agentSession: SESSION_REF, cwd: AGENT_HOME, ...input.pane })
  const workspace = fixtureWorktree({ path: AGENT_HOME, branch: 'agent', repoName: 'agent', panes: [pa] }).workspace
  const home: AgentHomeRow = { agentId: 'default', name: '비서', home: AGENT_HOME, tool: { kind: 'ok', tool: 'claude' }, workspace }
  const repo = fixtureWorktree({ path: REPO, branch: 'main', repoName: 'demo', isLinked: false, panes: [fixturePane('r1', 'claude', { agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 'repo-session' }, cwd: REPO })] })
  return { repos: [{ root: REPO, name: 'demo', error: null, worktrees: [repo] }], retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: USER_HOME, link: liveLink(), agentHomes: [home] }
}

type Settled = { state: string; reason: string | null }
type Side = {
  backend: FakeBackend
  file: string
  record: ReturnType<typeof recordWriter>
  subscribe: (paneId: string) => void
  items: () => TalkItem[]
  /** 데스크톱은 접수 결과(동기 거절 포함), 폰은 없음(결과는 `settled`). */
  send: (id: string, text: string, channel?: string) => unknown
  answer: (input: { id: string; question: number; call: string | null; digest: string | null; choice: number }) => void
  stop: (id: string) => void
  settled: (id: string) => Promise<Settled>
}

const until = async <T,>(read: () => T | undefined, timeoutMs = 2000): Promise<T> => {
  const started = Date.now()
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() - started > timeoutMs) throw new Error('timeout')
    await new Promise((done) => setTimeout(done, 5))
  }
}

function applyFrames(frames: readonly TalkFrame[]): TalkItem[] {
  let items: TalkItem[] = []
  for (const frame of frames) {
    if (frame.kind === 'page' && frame.reset) items = [...frame.items]
    else if (frame.kind !== 'unavailable') for (const item of frame.items) items = [...items.filter((one) => one.id !== item.id), item].sort((a, b) => a.id - b.id)
  }
  return items
}

function setupFiles(listState: () => ListState) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c73h-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, `${SESSION}.jsonl`)
  const record = recordWriter()
  fs.writeFileSync(file, record.human('이전 지시') + record.reply('`notes/today.md` 에 적었어요'))
  const backend = new FakeBackend(file, record.human)
  const read = (): ListInput => ({ state: listState(), prefs: null })
  return { file, record, backend, read }
}

/** 데스크톱 쪽 — `AgentTalk`(렌더러 IPC 의 main 인스턴스). */
function desktop(listState: () => ListState = () => state()): Side {
  const { file, record, backend, read } = setupFiles(listState)
  const frames: TalkFrame[] = []
  const inputs: TalkInputState[] = []
  const talk = new AgentTalk({
    state: () => {
      const current = listState()
      return { agentHomes: current.agentHomes ?? [], home: current.home }
    },
    read,
    backend: () => backend,
    pushEvent: (event) => frames.push(event.frame),
    pushInput: (pushed) => inputs.push(pushed),
    log: () => {},
    reveal: () => {},
    exists: () => false,
    sleep: async () => {},
    chat: { resolveFile: () => file, pollMs: 20, graceMs: 30, refreshMs: 5, retryMs: 20 },
    hub: { resolveFile: () => ({ kind: 'found', file }), timing: TIMING },
  })
  cleanups.push(() => talk.chat.stop())
  return {
    backend,
    file,
    record,
    subscribe: (paneId) => void talk.subscribe({ subId: 'sub-d', paneId }),
    items: () => applyFrames(frames),
    send: (id, text, channel = 'pa1') => talk.send({ requestId: id, paneId: channel, text }),
    answer: (input) => void talk.answer({ requestId: input.id, paneId: 'pa1', question: input.question, call: input.call, digest: input.digest, answers: [{ choices: [input.choice], other: null }] }),
    stop: (id) => void talk.stop({ requestId: id, paneId: 'pa1' }),
    settled: (id) =>
      until(() => {
        const found = inputs.filter((pushed) => pushed.requestId === id).find((pushed) => TALK_FINAL.has(pushed.state))
        return found === undefined ? undefined : { state: found.state, reason: found.reason }
      }),
  }
}

/** 폰 쪽 — `service.ts` 와 같은 조립(대화 허브 + 쓰기 허브, 새 채널 찾기). 기기 하나가 채널 id 만 보낸다. */
function phone(listState: () => ListState = () => state()): Side {
  const { file, record, backend, read } = setupFiles(listState)
  // `service.ts` 의 조립 함수 그대로(r1 R1-02 — 배선을 이 시험이 본다). 시간·기록 찾기만 꽂는다.
  const hubs = phoneHubs({ read, log: () => {}, resolveChatFile: () => file, backend: () => backend, deviceValid: () => true, chat: { pollMs: 20, graceMs: 30, refreshMs: 5, retryMs: 20 }, hub: { resolveFile: () => ({ kind: 'found', file }), timing: TIMING } })
  const chat = hubs.chat
  cleanups.push(() => chat.stop())
  const hub = hubs.input
  if (hub === null) throw new Error('input hub')
  const frames: TalkFrame[] = []
  const wires: { id: string; state: string; reason: string | null }[] = []
  hub.attach({ device: 'phone-1', sink: (text) => wires.push(JSON.parse(text)) })
  return {
    backend,
    file,
    record,
    subscribe: (paneId) =>
      void chat.subscribe({
        channelId: paneId,
        resume: null,
        // 데스크톱이 렌더러로 내는 것과 같은 판독(`readTalkFrame`)으로 폰 메시지를 읽는다.
        sink: (text) => {
          const frame = readTalkFrame(JSON.parse(text))
          if (frame !== null) frames.push(frame)
        },
      }),
    items: () => applyFrames(frames),
    send: (id, text, channel = 'pa1') => hub.send({ device: 'phone-1', id, channel, text }),
    answer: (input) => hub.answer({ device: 'phone-1', id: input.id, channel: 'pa1', question: input.question, call: input.call, digest: input.digest, answers: [{ choices: [input.choice], other: null }] }),
    stop: (id) => hub.stopTurn({ device: 'phone-1', id, channel: 'pa1' }),
    settled: (id) =>
      until(() => {
        const found = wires.filter((wire) => wire.id === id).find((wire) => FINAL.has(wire.state))
        return found === undefined ? undefined : { state: found.state, reason: found.reason }
      }),
  }
}

const FINAL = new Set<string>([...TALK_FINAL, 'unknown'])

/** 말풍선 비교 — 시각·id 순서까지 같은 기록에서 같은 값. */
const bubbles = (items: readonly TalkItem[]) => items.map((item) => ({ kind: item.kind, id: item.id, body: 'body' in item ? item.body : null }))

describe('C5 같은 결과 — 데스크톱 AgentTalk 와 폰 허브(새 채널 찾기)', () => {
  it('① 같은 기록 → 두 구독의 말풍선(종류·글·순서, 경로 가림 결과 포함)이 같다', async () => {
    const sides = [desktop(), phone()]
    for (const side of sides) side.subscribe('pa1')
    const [d, p] = await Promise.all(sides.map((side) => until(() => (side.items().length >= 2 ? side.items() : undefined))))
    expect(bubbles(p ?? [])).toEqual(bubbles(d ?? []))
    expect(d?.map((item) => item.kind)).toEqual(['prompt', 'reply'])
  })
  it('② 보내기 1건 → 백엔드가 받은 글·기록의 사용자 줄 1회·결과가 같다', async () => {
    const results: { prompts: unknown; lines: number; settled: Settled }[] = []
    for (const side of [desktop(), phone()]) {
      side.send('send-1', '연습 1. 숫자 하나로만 답해: 2 더하기 3')
      const settled = await side.settled('send-1')
      const lines = fs.readFileSync(side.file, 'utf8').split('\n').filter((line) => line.includes('2 더하기 3')).length
      results.push({ prompts: side.backend.prompts, lines, settled })
    }
    expect(results[1]).toEqual(results[0])
    expect(results[0]).toMatchObject({ lines: 1, settled: { state: 'delivered' }, prompts: [{ paneId: 'pa1', text: '연습 1. 숫자 하나로만 답해: 2 더하기 3' }] })
  })
  it('③ 같은 질문·첫 선택지 → 보낸 키 열·결과·질문 말풍선 상태가 같다', async () => {
    const results: { keys: unknown; settled: Settled; state: string | null }[] = []
    for (const side of [desktop(), phone()]) {
      fs.appendFileSync(side.file, side.record.asked())
      side.subscribe('pa1')
      const question = await until(() => {
        const item = side.items().find((one) => one.kind === 'question')
        return item?.kind === 'question' ? item : undefined
      })
      side.backend.status = 'blocked'
      side.backend.screenText = QUESTION_SCREEN
      side.backend.keyLine = (key) => (key === '1' ? side.record.answered('빨강') : null)
      side.answer({ id: 'ans-1', question: question.id, call: question.call, digest: question.digest, choice: 0 })
      const settled = await side.settled('ans-1')
      const answered = await until(() => {
        const item = side.items().find((one) => one.kind === 'question')
        return item?.kind === 'question' && item.state === 'answered' ? item.state : undefined
      })
      results.push({ keys: side.backend.keys, settled, state: answered })
    }
    expect(results[1]).toEqual(results[0])
    expect(results[0]).toMatchObject({ keys: [{ paneId: 'pa1', text: '1' }], settled: { state: 'delivered' }, state: 'answered' })
  })
  it('④ 작업 중 멈추기 → Esc 1회·결과가 같다', async () => {
    const results: { keys: unknown; settled: Settled }[] = []
    for (const side of [desktop(), phone()]) {
      side.backend.status = 'working'
      side.backend.keyLine = (key) => {
        if (key !== KEY.esc) return null
        side.backend.status = 'idle'
        return side.record.human('[Request interrupted by user]', new Date().toISOString())
      }
      side.stop('stop-1')
      results.push({ keys: side.backend.keys, settled: await side.settled('stop-1') })
    }
    expect(results[1]).toEqual(results[0])
    expect(results[0]?.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
  })
  it('④ 대기 판정 장면 — 막힘 사유 없음(unknown)·권한 대기에서 멈추기 허용 결과가 같다', async () => {
    for (const reason of [null, 'permission'] as const) {
      const scene = () => state({ pane: { agentStatus: 'blocked', agentState: { ...fixturePane('x', 'claude').agentState, blockedReason: reason } } })
      const results: { keys: unknown; settled: Settled }[] = []
      for (const side of [desktop(scene), phone(scene)]) {
        side.backend.status = 'blocked'
        side.backend.keyLine = (key) => (key === KEY.esc ? side.record.human('[Request interrupted by user]', new Date().toISOString()) : null)
        side.stop(`stop-${reason ?? 'none'}`)
        results.push({ keys: side.backend.keys, settled: await side.settled(`stop-${reason ?? 'none'}`) })
      }
      expect(results[1]).toEqual(results[0])
      // 사유 없는 막힘(데스크톱 대기 판정 「그 밖」)은 멈추기를 숨긴다 · 권한 대기는 Esc 1회.
      if (reason === null) expect(results[0]).toEqual({ keys: [], settled: { state: 'failed', reason: 'stop_hidden' } })
      else expect(results[0]?.keys).toEqual([{ paneId: 'pa1', text: KEY.esc }])
    }
  })
  it('r1 R1-01 슬래시 보내기 — 에이전트 대화: 데스크톱·폰 둘 다 백엔드 쓰기 0(데스크톱 동기 거절 slash · 폰 failed/slash)', async () => {
    const d = desktop()
    expect(d.send('send-s', '/clear')).toEqual({ ok: false, reason: 'slash' })
    const p = phone()
    p.send('send-s', '  /clear')
    expect(await p.settled('send-s')).toEqual({ state: 'failed', reason: 'slash' })
    expect([d.backend.prompts, d.backend.keys, p.backend.prompts, p.backend.keys]).toEqual([[], [], [], []])
  })
  it('r1 R1-01 슬래시 보내기 — 레포 채널은 base 그대로(채널 찾기·거절 주입 없는 허브와 같은 결과·같은 넣기)', async () => {
    const run = async (hub: InputHub, backend: FakeBackend, wires: { id: string; state: string; reason: string | null }[]) => {
      hub.send({ device: 'phone-1', id: 'send-r', channel: 'r1', text: '/compact' })
      const settled = await until(() => {
        const found = wires.filter((wire) => wire.id === 'send-r').find((wire) => FINAL.has(wire.state))
        return found === undefined ? undefined : { state: found.state, reason: found.reason }
      })
      return { settled, prompts: backend.prompts }
    }
    const results = []
    // 가짜 백엔드가 관측하는 세션을 레포 pane 이 갖는 장면(에이전트 대화는 그대로 목록에 있다 — 거절이 채널을 가르는지 본다).
    const repoScene = (): ListState => {
      const base = state({ pane: { agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 'agent-other' } } })
      return { ...base, repos: base.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((tree) => ({ ...tree, workspace: tree.workspace === null ? null : { ...tree.workspace, tabs: tree.workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((pane) => ({ ...pane, agentSession: SESSION_REF })) })) } })) })) }
    }
    for (const kind of ['phone', 'base'] as const) {
      const { file, backend, read } = setupFiles(repoScene)
      const wires: { id: string; state: string; reason: string | null }[] = []
      const hub =
        kind === 'phone'
          ? phoneHubs({ read, log: () => {}, resolveChatFile: () => file, backend: () => backend, deviceValid: () => true, hub: { resolveFile: () => ({ kind: 'found', file }), timing: TIMING } }).input
          : new InputHub({ read, log: () => {}, backend: () => backend, resolveFile: () => ({ kind: 'found', file }), questionItems: () => null, timing: TIMING })
      if (hub === null) throw new Error('hub')
      hub.attach({ device: 'phone-1', sink: (text) => wires.push(JSON.parse(text)) })
      results.push(await run(hub, backend, wires))
    }
    expect(results[0]).toEqual(results[1])
    expect(results[0]).toMatchObject({ settled: { state: 'delivered' }, prompts: [{ paneId: 'r1', text: '/compact' }] })
  })

})
