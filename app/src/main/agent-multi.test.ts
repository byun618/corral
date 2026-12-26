// CORR-56 — 개인 에이전트 여러 개: 목록(M1)·만들기(M2)·id 를 받는 IPC 검증(M3)·에이전트마다 대화(M4 + 축 표)·보관(M7)·요청 순서(M9).
// 집 루트는 시험 임시 폴더다. 이름·내용은 지어낸 표지 문자열이다.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { agentDisplayName } from '../shared/agent-name.js'
import { EMPTY_SESSION_DIGEST, type PaneRow, type RetainedAgentRow, type WorkspaceRow } from '../shared/types.js'
import { ARCHIVE_AGENT_CHANNEL, CREATE_AGENT_CHANNEL, OPEN_AGENT_CHAT_CHANNEL, createAgentChatOpener, panesInsideHome, registerAgentChatIpc, retainedInsideHome, type AgentChatDeps, type Bindings } from './agent-chat.js'
import { AGENT_JSON, ARCHIVE_DIR, agentIdSlug, archiveAgentHome, createAgentHome, listAgents, prepareAgentHome, readAgentJson } from './agent-home.js'
import { agentTalkChannel, agentPaneOf } from './agent-talk.js'
import { agentHomeSpellings, agentViewOf, allAgentHomeSpellings } from './agent-view.js'

let scratch = ''
let root = ''
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'c56-'))
  root = path.join(scratch, 'agents')
})
afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

/** 폴더 아래 전부 — 종류·상대경로·(파일이면) 내용 해시. 빈 폴더도 센다(M7①). */
function snapshot(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      const rel = path.relative(dir, full)
      if (entry.isSymbolicLink()) out.push(`link ${rel} -> ${fs.readlinkSync(full)}`)
      else if (entry.isDirectory()) {
        out.push(`dir ${rel}`)
        walk(full)
      } else out.push(`file ${rel} ${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`)
    }
  }
  walk(dir)
  return out.sort()
}

const writeAgentJson = (agentId: string, body: unknown): void => {
  fs.mkdirSync(path.join(root, agentId), { recursive: true })
  fs.writeFileSync(path.join(root, agentId, AGENT_JSON), typeof body === 'string' ? body : JSON.stringify(body))
}
const ids = (): string[] => listAgents({ root }).map((agent) => agent.agentId)

// --- 가짜 herdr (agent-chat.test.ts 와 같은 모양 — 에이전트 여럿) ---
type PaneSpec = { stable: string | null; foreground?: string | null }
function pane(input: { id: string; workspaceId: string; tabId: string; spec: PaneSpec }): PaneRow {
  return { paneId: input.id, tabId: input.tabId, workspaceId: input.workspaceId, title: input.id, agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0),
    cwd: input.spec.foreground ?? input.spec.stable, stableCwd: input.spec.stable, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }
}
function workspace(input: { id: string; panes: PaneSpec[] }): WorkspaceRow {
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'idle',
    tabs: input.panes.map((spec, index) => {
      const tabId = `${input.id}:t${index + 1}`
      return { tabId, workspaceId: input.id, label: String(index + 1), number: index + 1, order: index, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST,
        panes: [pane({ id: `${input.id}:p${index + 1}`, workspaceId: input.id, tabId, spec })] }
    }) }
}
const at = (stable: string | null, foreground?: string | null): PaneSpec => ({ stable, foreground })

type Fake = { truth: WorkspaceRow[]; calls: string[]; state: { visible: boolean; live: boolean; bindings: Bindings; clock: number }; forgotten: string[][] }
function fake(): Fake {
  return { truth: [], calls: [], state: { visible: true, live: true, bindings: { known: true, ids: new Set() }, clock: 0 }, forgotten: [] }
}
function requests(herdr: Fake, overrides: Partial<AgentChatDeps> = {}): ReturnType<typeof createAgentChatOpener> {
  let next = 7
  return createAgentChatOpener({
    root,
    agents: () => listAgents({ root }),
    homesOf: agentHomeSpellings,
    prepare: prepareAgentHome,
    create: createAgentHome,
    archive: archiveAgentHome,
    forgetRetained: (homes) => herdr.forgotten.push([...homes]),
    socketPath: () => '/fake.sock',
    linkLive: () => herdr.state.live,
    now: () => herdr.state.clock,
    workspaces: () => (herdr.state.visible ? herdr.truth : []),
    bindings: () => herdr.state.bindings,
    openWorkspace: async ({ cwd, kind }) => {
      await new Promise((resolve) => setTimeout(resolve, 2))
      const id = `w${next++}`
      herdr.calls.push(`workspace.create ${path.basename(cwd)} ${kind}`)
      herdr.truth.push(workspace({ id, panes: [at(cwd)] }))
      return { ok: true, workspaceId: id, tabId: `${id}:t1`, paneId: `${id}:p1` }
    },
    createTab: async ({ workspaceId, cwd, kind }) => {
      herdr.calls.push(`tab.create ${workspaceId} ${path.basename(cwd)} ${kind}`)
      const target = herdr.truth.find((row) => row.workspaceId === workspaceId)
      if (target === undefined) return { ok: false, error: 'workspace_not_found', tabId: null, workspaceId: null }
      const index = target.tabs.length + 1
      const tabId = `${workspaceId}:t${index}`
      target.tabs.push({ tabId, workspaceId, label: String(index), number: index, order: index - 1, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST,
        panes: [pane({ id: `${workspaceId}:p${index}`, workspaceId, tabId, spec: at(cwd) })] })
      return { ok: true, workspaceId, tabId, paneId: `${workspaceId}:p${index}` }
    },
    closeTab: async ({ tabId }) => {
      herdr.calls.push(`tab.close ${tabId}`)
    },
    log: () => undefined,
    ...overrides,
  })
}
const create = (name: unknown) => createAgentHome({ root, name })

describe('M1 목록', () => {
  it('① 집 루트 바로 아래 실제 디렉터리이고 id 규칙에 맞는 항목마다 한 행', () => {
    for (const id of ['work', 'a1', 'x-y-2']) fs.mkdirSync(path.join(root, id), { recursive: true })
    expect(ids()).toEqual(['default', 'a1', 'work', 'x-y-2'])
  })
  it('② 점 항목(.archive)·파일·심링크(디렉터리를 가리켜도)·규칙 밖 이름(대문자·공백·한글·33자)은 행이 아니다', () => {
    fs.mkdirSync(path.join(root, 'real'), { recursive: true })
    fs.mkdirSync(path.join(root, ARCHIVE_DIR, 'old-1'), { recursive: true })
    fs.mkdirSync(path.join(root, '.hidden'))
    fs.writeFileSync(path.join(root, 'plainfile'), 'x')
    fs.symlinkSync(path.join(root, 'real'), path.join(root, 'linked'))
    for (const bad of ['Upper', 'has space', '한글', 'a'.repeat(33), 'a--b', '-lead', 'trail-']) fs.mkdirSync(path.join(root, bad))
    fs.mkdirSync(path.join(root, 'a'.repeat(32)))
    expect(ids()).toEqual(['default', 'a'.repeat(32), 'real'])
  })
  it('③⑦ 집 루트가 없으면 default 한 행뿐이고 집 루트가 생기지 않는다 · 있어도 default 폴더가 없으면 맨 앞', () => {
    expect(listAgents({ root })).toEqual([{ agentId: 'default', name: null, home: path.join(root, 'default'), tool: { kind: 'missing' } }])
    expect(fs.existsSync(root)).toBe(false)
    fs.mkdirSync(path.join(root, 'aaa'), { recursive: true })
    const before = snapshot(root)
    expect(ids()).toEqual(['default', 'aaa'])
    expect(snapshot(root)).toEqual(before)
  })
  it('④ 순서 — default 먼저, 나머지는 화면 이름순(같으면 id 순)', () => {
    writeAgentJson('zeta', { tool: 'claude', name: 'Alpha' })
    writeAgentJson('beta', { tool: 'claude', name: 'Charlie' })
    writeAgentJson('alpha2', { tool: 'claude', name: 'Bravo' })
    fs.mkdirSync(path.join(root, 'bravo'))
    writeAgentJson('default', { tool: 'claude', name: 'Zulu' })
    expect(ids()).toEqual(['default', 'zeta', 'alpha2', 'bravo', 'beta'])
  })
  it('⑤ 화면 이름 — name(공백 뗀 1..40자) → 없거나 못 쓰면 default 는 「기본 개인 에이전트」, 그 밖은 id', () => {
    writeAgentJson('good', { tool: 'claude', name: '  회사 비서  ' })
    writeAgentJson('num', { tool: 'claude', name: 42 })
    writeAgentJson('blank', { tool: 'claude', name: '   ' })
    writeAgentJson('long', { tool: 'claude', name: 'x'.repeat(41) })
    writeAgentJson('nameless', { tool: 'claude' })
    const names = Object.fromEntries(listAgents({ root }).map((agent) => [agent.agentId, [agent.name, agentDisplayName(agent)]]))
    expect(names).toEqual({
      default: [null, '기본 개인 에이전트'],
      good: ['회사 비서', '회사 비서'],
      num: [null, 'num'],
      blank: [null, 'blank'],
      long: [null, 'long'],
      nameless: [null, 'nameless'],
    })
  })
  it('⑥ agent.json 이 깨진 폴더도 행이 있고 실행 도구 칸이 broken', () => {
    writeAgentJson('broke', 'not json')
    const row = listAgents({ root }).find((agent) => agent.agentId === 'broke')
    expect(row?.tool.kind).toBe('broken')
    expect(row?.name).toBeNull()
  })
  it('⑧ 캐시 없음 — 만들기·보관·밖에서 넣고 뺀 폴더가 다음 읽기에 그대로', () => {
    create('Outer')
    expect(ids()).toEqual(['default', 'outer'])
    fs.mkdirSync(path.join(root, 'manual'))
    expect(ids()).toEqual(['default', 'manual', 'outer'])
    fs.rmdirSync(path.join(root, 'manual'))
    archiveAgentHome({ root, agentId: 'outer', now: new Date(2026, 11, 26, 9, 0, 0) })
    expect(ids()).toEqual(['default'])
  })
})

describe('M2 만들기', () => {
  it('① 이름 거절 — 이유를 담고 아무것도 쓰지 않는다', () => {
    const cases: Array<[unknown, string]> = [[123, 'invalid_name'], [undefined, 'invalid_name'], ['   ', 'invalid_name'], ['x'.repeat(41), 'invalid_name'], ['bell\u0007', 'invalid_name'], ['tab\there', 'invalid_name']]
    for (const [name, reason] of cases) {
      expect(create(name), String(name)).toMatchObject({ kind: 'rejected', reason })
      expect(fs.existsSync(root)).toBe(false)
    }
    create('Work Notes')
    const before = snapshot(root)
    for (const name of ['work notes', 'WORK NOTES', ' Work Notes ', '기본 개인 에이전트']) {
      const result = create(name)
      expect(result, name).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
      if (result.kind === 'rejected') expect(result.message.length).toBeGreaterThan(0)
      expect(snapshot(root)).toEqual(before)
    }
    expect(create('x'.repeat(40))).toMatchObject({ kind: 'created' })
  })
  it('② id 슬러그 표 — 한글·영문·섞임·충돌(파일·심링크 포함)·예약·32자', () => {
    expect(agentIdSlug('Work Notes')).toBe('work-notes')
    expect(agentIdSlug('회사')).toBe('agent')
    expect(agentIdSlug('회사 Work  2!')).toBe('work-2')
    expect(agentIdSlug('--A__b--')).toBe('a-b')
    expect(agentIdSlug('y'.repeat(40))).toBe('y'.repeat(32))
    expect(agentIdSlug(`${'z'.repeat(31)} q`)).toBe('z'.repeat(31))
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'work-notes'), 'a file')
    fs.symlinkSync(scratch, path.join(root, 'agent'))
    const made = ['Work Notes', '회사', '개인', 'default', 'DEFAULT!', 'y'.repeat(40), `${'y'.repeat(32)}!`].map((name) => {
      const result = create(name)
      return result.kind === 'created' ? result.agentId : result.reason
    })
    expect(made).toEqual(['work-notes-2', 'agent-2', 'agent-3', 'default-2', 'default-3', 'y'.repeat(32), `${'y'.repeat(30)}-2`])
  })
  it('③④ 집 구성 — CORR-46 A1 과 같은 파일 + agent.json {tool, name}, 새 폴더 0700, 결과에 id', () => {
    const result = create('  Side Project  ')
    expect(result).toEqual({ kind: 'created', agentId: 'side-project', name: 'Side Project', home: path.join(root, 'side-project') })
    const home = path.join(root, 'side-project')
    expect(snapshot(home).map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual([
      'dir .claude', 'dir inbox', 'dir memory', 'file .claude/settings.json', 'file AGENTS.md', 'file CLAUDE.md', 'file MEMORY.md', 'file SOUL.md', `file ${AGENT_JSON}`,
    ].sort())
    expect(JSON.parse(fs.readFileSync(path.join(home, AGENT_JSON), 'utf8'))).toEqual({ tool: 'claude', name: 'Side Project' })
    for (const dir of [root, home, path.join(home, 'memory'), path.join(home, 'inbox'), path.join(home, '.claude')]) expect(fs.statSync(dir).mode & 0o777, dir).toBe(0o700)
  })
  it('⑤ 같은 이름을 응답 전에 두 번 — 에이전트 하나, 둘째는 중복 거절 (한 직렬 줄)', async () => {
    const line = requests(fake())
    const [first, second] = await Promise.all([line.create({ name: 'Twin' }), line.create({ name: 'Twin' })])
    expect(first).toEqual({ kind: 'created', agentId: 'twin', name: 'Twin' })
    expect(second).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
    expect(ids()).toEqual(['default', 'twin'])
  })
  it('⑥ 만든 뒤 agent.json 은 다시 쓰지 않는다 — 손으로 더한 칸이 대화를 열어도 남는다', async () => {
    create('Keeper')
    const file = path.join(root, 'keeper', AGENT_JSON)
    const edited = `${JSON.stringify({ tool: 'claude', name: 'Keeper', profile: 'marker-c56-profile' })}\n`
    fs.writeFileSync(file, edited)
    const opened = await requests(fake()).open({ agentId: 'keeper' })
    expect(opened).toMatchObject({ kind: 'opened', agentId: 'keeper' })
    expect(fs.readFileSync(file, 'utf8')).toBe(edited)
    expect(readAgentJson(path.join(root, 'keeper')).name).toBe('Keeper')
  })
  it('우리 창 가드 — 다른 발신자는 집을 건드리기 전 거절', async () => {
    const handlers = new Map<string, (event: { ours: boolean }, value: unknown) => unknown>()
    registerAgentChatIpc<{ ours: boolean }>({ handle: (channel, listener) => handlers.set(channel, listener), allowed: (event) => event.ours, requests: requests(fake()) })
    expect([...handlers.keys()]).toEqual([OPEN_AGENT_CHAT_CHANNEL, CREATE_AGENT_CHANNEL, ARCHIVE_AGENT_CHANNEL])
    expect(await handlers.get(CREATE_AGENT_CHANNEL)?.({ ours: false }, { name: 'Nope' })).toMatchObject({ kind: 'rejected', reason: 'not_allowed' })
    expect(await handlers.get(ARCHIVE_AGENT_CHANNEL)?.({ ours: false }, { agentId: 'nope' })).toMatchObject({ kind: 'rejected', reason: 'not_allowed' })
    expect(fs.existsSync(root)).toBe(false)
    expect(await handlers.get(CREATE_AGENT_CHANNEL)?.({ ours: true }, { name: 'Yes' })).toMatchObject({ kind: 'created', agentId: 'yes' })
  })
})

describe('M3 id 를 받는 IPC 의 검증', () => {
  const bad: unknown[] = [undefined, null, 123, {}, { agentId: 5 }, { agentId: '' }, { agentId: '..' }, { agentId: 'a/b' }, { agentId: '/abs' }, { agentId: 'A' }, { agentId: 'a'.repeat(33) }, { agentId: 'ghost' }, { agentId: '.archive' }]
  it('열기 — 형식 밖·목록에 없는 id 는 집·herdr 를 건드리기 전에 거절, 집 루트 안팎 새 항목 0', async () => {
    create('Present')
    const herdr = fake()
    const line = requests(herdr)
    const before = snapshot(scratch)
    for (const value of bad) expect(await line.open(value), JSON.stringify(value)).toMatchObject({ kind: 'rejected', reason: 'unknown_agent' })
    expect(snapshot(scratch)).toEqual(before)
    expect(herdr.calls).toEqual([])
  })
  it('보관 — 같은 값들은 거절, 아무것도 옮기지 않는다', async () => {
    create('Present')
    const line = requests(fake())
    const before = snapshot(scratch)
    for (const value of bad) expect(await line.archive(value), JSON.stringify(value)).toMatchObject({ kind: 'rejected', reason: 'unknown_agent' })
    expect(snapshot(scratch)).toEqual(before)
  })
  it('예외 — default 는 폴더가 없어도 열기 대상(지금 동작)', async () => {
    const herdr = fake()
    expect(await requests(herdr).open({ agentId: 'default' })).toMatchObject({ kind: 'opened', agentId: 'default', createdWorkspace: true })
    expect(herdr.calls).toEqual(['workspace.create default claude'])
  })
})

describe('M4 에이전트마다 대화', () => {
  it('①②③ B 열기 = B 집 workspace, A 그대로 · B 다시 열기 = B workspace 탭 2 · 조각의 행이 각자의 workspace', async () => {
    create('Bee')
    const herdr = fake()
    const line = requests(herdr)
    await line.open({ agentId: 'default' })
    const aBefore = structuredClone(herdr.truth[0])
    expect(await line.open({ agentId: 'bee' })).toMatchObject({ kind: 'opened', agentId: 'bee', workspaceId: 'w8', createdWorkspace: true })
    expect(herdr.truth[0]).toEqual(aBefore)
    expect(await line.open({ agentId: 'bee' })).toMatchObject({ kind: 'opened', agentId: 'bee', workspaceId: 'w8', tabId: 'w8:t2', createdWorkspace: false })
    expect(herdr.truth.map((row) => [row.workspaceId, row.tabs.length])).toEqual([['w7', 1], ['w8', 2]])
    expect(herdr.calls).toEqual(['workspace.create default claude', 'workspace.create bee claude', 'tab.create w8 bee claude'])
    const view = agentViewOf({ agents: listAgents({ root }), workspaces: herdr.truth, skeleton: [], skeletonSocket: '/fake.sock', socketPath: '/fake.sock' })
    expect(view.agentHomes.map((row) => [row.agentId, row.name, row.workspace?.workspaceId])).toEqual([['default', null, 'w7'], ['bee', 'Bee', 'w8']])
  })
  it('④ 방금 만든 workspace 기억은 에이전트마다 — B 를 만든 직후(store 가 모름) A 를 열면 B workspace 에 탭을 더하지 않는다', async () => {
    create('Bee')
    const herdr = fake()
    herdr.state.visible = false
    const line = requests(herdr)
    await line.open({ agentId: 'bee' })
    const opened = await line.open({ agentId: 'default' })
    expect(opened).toMatchObject({ kind: 'opened', agentId: 'default', workspaceId: 'w8', createdWorkspace: true })
    expect(herdr.calls).toEqual(['workspace.create bee claude', 'workspace.create default claude'])
    // B 를 다시 열면 B 의 기억대로 B workspace 에 탭
    expect(await line.open({ agentId: 'bee' })).toMatchObject({ workspaceId: 'w7', createdWorkspace: false })
  })
  it('⑥ herdr 가 산 채 새 프로세스(새 줄·새 조각)로 다시 만들면 A·B 가 각자에 다시 붙는다', async () => {
    create('Bee')
    const herdr = fake()
    const first = requests(herdr)
    await first.open({ agentId: 'default' })
    await first.open({ agentId: 'bee' })
    const view = () => agentViewOf({ agents: listAgents({ root }), workspaces: structuredClone(herdr.truth), skeleton: [], skeletonSocket: '/fake.sock', socketPath: '/fake.sock' })
    const before = view().agentHomes.map((row) => [row.agentId, row.workspace?.workspaceId])
    const again = requests(herdr) // 기억 없는 새 줄
    expect(await again.open({ agentId: 'bee' })).toMatchObject({ workspaceId: 'w8', createdWorkspace: false })
    expect(await again.open({ agentId: 'default' })).toMatchObject({ workspaceId: 'w7', createdWorkspace: false })
    expect(before).toEqual([['default', 'w7'], ['bee', 'w8']])
    expect(view().agentHomes.map((row) => [row.agentId, row.workspace?.workspaceId])).toEqual(before)
  })
})

describe('M4⑤ 축 표 (learnings herdr.md — 칸마다 한 줄)', () => {
  const A = () => path.join(root, 'default')
  const B = () => path.join(root, 'bee')
  const KNOWN = '/s'
  const view = (input: { rows: WorkspaceRow[]; known: boolean }) =>
    agentViewOf({ agents: listAgents({ root }), workspaces: input.rows, skeleton: [], skeletonSocket: input.known ? KNOWN : '/old.sock', socketPath: KNOWN }).agentHomes.map((row) => row.workspace?.workspaceId ?? null)
  beforeEach(() => {
    create('Bee')
  })
  it('a live·앎·A 강(wA)·B 강(wB) → A→wA, B→wB', () => {
    expect(view({ rows: [workspace({ id: 'wA', panes: [at(A())] }), workspace({ id: 'wB', panes: [at(B())] })], known: true })).toEqual(['wA', 'wB'])
  })
  it('b live·모름·A 강·B 강 → A→wA, B→wB (서로의 강한 증거를 세지 않는다)', () => {
    expect(view({ rows: [workspace({ id: 'wA', panes: [at(A())] }), workspace({ id: 'wB', panes: [at(B())] })], known: false })).toEqual(['wA', 'wB'])
  })
  it('c live·모름·A 강 둘·B 강 → A→null, B→wB', () => {
    expect(view({ rows: [workspace({ id: 'wA1', panes: [at(A())] }), workspace({ id: 'wA2', panes: [at(`${A()}/memory`)] }), workspace({ id: 'wB', panes: [at(B())] })], known: false })).toEqual([null, 'wB'])
  })
  it('d live·앎·A 없음·B 강 → A→null, B→wB', () => {
    expect(view({ rows: [workspace({ id: 'wB', panes: [at(B())] }), workspace({ id: 'wZ', panes: [at('/elsewhere')] })], known: true })).toEqual([null, 'wB'])
  })
  it('e live·앎·A 약(wX — 집 밖 셸 탭 섞임)·B 강 → A→wX, B→wB', () => {
    expect(view({ rows: [workspace({ id: 'wX', panes: [at(A()), at('/elsewhere')] }), workspace({ id: 'wB', panes: [at(B())] })], known: true })).toEqual(['wX', 'wB'])
  })
  it('e′ 한 workspace 에 A 집 pane·B 집 pane(둘 다 약) — 앞 에이전트 하나에만 실린다', () => {
    expect(view({ rows: [workspace({ id: 'wM', panes: [at(A()), at(B())] })], known: true })).toEqual(['wM', null])
  })
  it('f live·앎·wB 가 닫히고 herdr 가 그 id 를 A 집 cwd workspace 에 다시 줌 → A→그 id, B→null', () => {
    expect(view({ rows: [workspace({ id: 'wB', panes: [at(A())] })], known: true })).toEqual(['wB', null])
  })
  it('g 준비 전 — 열기·보관 둘 다 not_ready, 만들기는 store 와 무관(허용)', async () => {
    const herdr = fake()
    herdr.state.live = false
    const line = requests(herdr)
    expect(await line.open({ agentId: 'bee' })).toMatchObject({ kind: 'rejected', reason: 'not_ready' })
    expect(await line.archive({ agentId: 'bee' })).toMatchObject({ kind: 'rejected', reason: 'not_ready' })
    expect(await line.create({ name: 'Later' })).toMatchObject({ kind: 'created', agentId: 'later' })
    expect(herdr.calls).toEqual([])
    expect(ids()).toEqual(['default', 'bee', 'later'])
  })
})

describe('M7 보관', () => {
  const stamp = new Date(2026, 11, 26, 9, 8, 7)
  it('①② pane 이 없으면 .archive/<id>-<YYYYMMDDHHmmss>/ 로 옮긴다 — 해시·항목 수(빈 폴더 포함) 같음, 다음 목록에 없음', async () => {
    create('Bee')
    const home = path.join(root, 'bee')
    fs.writeFileSync(path.join(home, 'MEMORY.md'), 'MEMORY-MARKER-c56-bee\n')
    fs.mkdirSync(path.join(home, 'memory', 'empty-sub'))
    const before = snapshot(home)
    const herdr = fake()
    herdr.state.clock = stamp.getTime()
    const result = await requests(herdr).archive({ agentId: 'bee' })
    const target = path.join(root, ARCHIVE_DIR, 'bee-20261226090807')
    expect(result).toEqual({ kind: 'archived', agentId: 'bee', archivedTo: target })
    expect(fs.existsSync(home)).toBe(false)
    expect(snapshot(target)).toEqual(before)
    expect(snapshot(target).length).toBe(before.length)
    expect(ids()).toEqual(['default'])
  })
  it('① 같은 이름이 이미 있으면 겹치지 않는 이름 — 남의 폴더를 덮지 않는다', () => {
    create('Bee')
    fs.mkdirSync(path.join(root, ARCHIVE_DIR, 'bee-20261226090807'), { recursive: true })
    fs.writeFileSync(path.join(root, ARCHIVE_DIR, 'bee-20261226090807', 'other'), 'keep')
    expect(archiveAgentHome({ root, agentId: 'bee', now: stamp })).toEqual({ kind: 'archived', archivedTo: path.join(root, ARCHIVE_DIR, 'bee-20261226090807-2') })
    expect(fs.readFileSync(path.join(root, ARCHIVE_DIR, 'bee-20261226090807', 'other'), 'utf8')).toBe('keep')
  })
  it('③ 그 에이전트의 「끝난 대화」 보존 행을 걷는다 — 집 안 cwd 행만', async () => {
    create('Bee')
    const spellings = agentHomeSpellings(path.join(root, 'bee'))
    const herdr = fake()
    await requests(herdr).archive({ agentId: 'bee' })
    expect(herdr.forgotten).toEqual([spellings])
    const row = (paneId: string, cwd: string | null): RetainedAgentRow => ({ paneId, tabId: `t-${paneId}`, workspaceId: 'w1', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd, retainedAt: 1 })
    const homes = ['/r/bee']
    expect(retainedInsideHome({ retained: [row('in', '/r/bee'), row('sub', '/r/bee/memory'), row('twin', '/r/bee-2'), row('none', null), row('other', '/r/default')], homes })).toEqual(['in', 'sub'])
  })
  it('④ 그 집 안에 pane 이 하나라도 있으면 거절 — 에이전트 workspace 의 pane 이든, 다른 workspace 에서 cd 한 셸 pane 이든', async () => {
    create('Bee')
    const home = path.join(root, 'bee')
    const before = snapshot(root)
    for (const rows of [
      [workspace({ id: 'w8', panes: [at(home)] })],
      [workspace({ id: 'w1', panes: [at('/repos/app'), at(null, `${home}/inbox`)] })],
      [workspace({ id: 'w1', panes: [at(`${home}/memory`, '/tmp')] })],
    ]) {
      const herdr = fake()
      herdr.truth.push(...rows)
      expect(await requests(herdr).archive({ agentId: 'bee' })).toMatchObject({ kind: 'rejected', reason: 'has_panes' })
      expect(snapshot(root)).toEqual(before)
      expect(herdr.forgotten).toEqual([])
    }
    expect(panesInsideHome({ workspaces: [workspace({ id: 'w2', panes: [at(`${home}-2`)] })], homes: [home] })).toEqual([])
  })
  it('⑤ default·목록에 없는 id 는 거절', async () => {
    fs.mkdirSync(path.join(root, 'default'), { recursive: true })
    const line = requests(fake())
    expect(await line.archive({ agentId: 'default' })).toMatchObject({ kind: 'rejected', reason: 'default_agent' })
    expect(await line.archive({ agentId: 'ghost' })).toMatchObject({ kind: 'rejected', reason: 'unknown_agent' })
    expect(fs.existsSync(path.join(root, 'default'))).toBe(true)
    expect(fs.existsSync(path.join(root, ARCHIVE_DIR))).toBe(false)
  })
  it('⑥ store 가 준비 전(링크 live 아님)이면 거절', async () => {
    create('Bee')
    const herdr = fake()
    herdr.state.live = false
    expect(await requests(herdr).archive({ agentId: 'bee' })).toMatchObject({ kind: 'rejected', reason: 'not_ready' })
    expect(ids()).toEqual(['default', 'bee'])
  })
  it('⑦ 옮긴 폴더를 손으로 집 루트로 되돌리면 다음 목록에 다시 나온다', () => {
    create('Bee')
    const moved = archiveAgentHome({ root, agentId: 'bee', now: stamp })
    if (moved.kind !== 'archived') throw new Error('보관 실패')
    fs.renameSync(moved.archivedTo, path.join(root, 'bee'))
    expect(listAgents({ root }).map((agent) => [agent.agentId, agent.name])).toEqual([['default', null], ['bee', 'Bee']])
  })
})

describe('M9 요청 순서 (한 직렬 줄)', () => {
  it('① 열기가 먼저 — 보관은 pane 있음으로 거절, 옮긴 폴더 안에 pane 이 생기지 않는다', async () => {
    create('Bee')
    const herdr = fake()
    const line = requests(herdr)
    const [opened, archived] = await Promise.all([line.open({ agentId: 'bee' }), line.archive({ agentId: 'bee' })])
    expect(opened).toMatchObject({ kind: 'opened', agentId: 'bee' })
    expect(archived).toMatchObject({ kind: 'rejected', reason: 'has_panes' })
    expect(fs.existsSync(path.join(root, ARCHIVE_DIR))).toBe(false)
  })
  it('① 열기가 먼저인데 store 가 아직 그 pane 을 못 봤어도(push 지연) 보관은 거절 — 방금 만든 workspace 기억', async () => {
    create('Bee')
    const herdr = fake()
    herdr.state.visible = false
    const line = requests(herdr)
    const [, archived] = await Promise.all([line.open({ agentId: 'bee' }), line.archive({ agentId: 'bee' })])
    expect(archived).toMatchObject({ kind: 'rejected', reason: 'has_panes' })
    expect(ids()).toEqual(['default', 'bee'])
  })
  it('① 보관이 먼저 — 열기는 목록에 없음으로 거절, 같은 id 폴더가 다시 생기지 않는다', async () => {
    create('Bee')
    const herdr = fake()
    const line = requests(herdr)
    const [archived, opened] = await Promise.all([line.archive({ agentId: 'bee' }), line.open({ agentId: 'bee' })])
    expect(archived).toMatchObject({ kind: 'archived' })
    expect(opened).toMatchObject({ kind: 'rejected', reason: 'unknown_agent' })
    expect(fs.existsSync(path.join(root, 'bee'))).toBe(false)
    expect(herdr.calls).toEqual([])
  })
})

describe('r1 보강 (01-criteria F1~F8 · R1-06 · R1-09)', () => {
  const entries = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [])
  it('F1 만들기 중 채우기가 실패하면 이 호출이 만든 폴더를 되돌린다 — 집 루트 목록 같음, home_failed, 같은 이름 재시도 created', () => {
    create('Keep')
    const before = entries(root)
    const outside = path.join(scratch, 'outside')
    fs.mkdirSync(outside)
    // 채우기 실패 주입 — `.claude` 를 심링크로 심으면 파생 쓰기가 거절한다(R1-F). 되돌리기가 링크 너머(outside)를 지우지 않는지도 본다.
    const failed = createAgentHome({ root, name: 'Ghost', afterClaim: (home) => fs.symlinkSync(outside, path.join(home, '.claude')) })
    expect(failed).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(entries(root)).toEqual(before)
    expect(fs.existsSync(outside)).toBe(true)
    expect(ids()).toEqual(['default', 'keep'])
    expect(create('Ghost')).toMatchObject({ kind: 'created', agentId: 'ghost' })
    const thrown = createAgentHome({ root, name: 'Boom', afterClaim: () => { throw new Error('주입') } })
    expect(thrown).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(entries(root)).toEqual([...before, 'ghost'].sort())
  })
  it('F2① .archive 가 심링크면 보관 거절(archive_failed) — 집·링크 대상 목록 그대로', async () => {
    create('Bee')
    const outside = path.join(scratch, 'archive-outside')
    fs.mkdirSync(outside)
    fs.symlinkSync(outside, path.join(root, ARCHIVE_DIR))
    const home = snapshot(path.join(root, 'bee'))
    const result = await requests(fake()).archive({ agentId: 'bee' })
    expect(result).toMatchObject({ kind: 'rejected', reason: 'archive_failed' })
    expect(snapshot(path.join(root, 'bee'))).toEqual(home)
    expect(entries(outside)).toEqual([])
    expect(ids()).toEqual(['default', 'bee'])
  })
  it('F2②·F10 목록의 집(기본) 자신이 집 루트 안을 가리키는 심링크면 열기 거절 — 링크 대상에 새 항목 0, herdr 무접촉, 행은 unsafe_home', async () => {
    // r2 에서 F10 으로 좁혔다 — 처음 판은 집 루트 밖 링크도 거절했다(리뷰 r2 R2-01 claude). 집 루트 안(다른 에이전트 집이 아닌 빈 폴더)으로 바꿈.
    fs.mkdirSync(path.join(root, ARCHIVE_DIR, 'inside-target'), { recursive: true })
    const inside = path.join(root, ARCHIVE_DIR, 'inside-target')
    fs.symlinkSync(inside, path.join(root, 'default'))
    const herdr = fake()
    expect(await requests(herdr).open({ agentId: 'default' })).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(entries(inside)).toEqual([])
    expect(herdr.calls).toEqual([])
    expect(listAgents({ root })[0]?.tool.kind).toBe('unsafe_home')
  })
  it('F2② 기본 집이 다른 에이전트 집을 가리키는 심링크여도 그 에이전트의 workspace 는 그 행에 그대로 — 보존 표기에도 링크 실경로 없음', () => {
    create('Bee')
    fs.symlinkSync(path.join(root, 'bee'), path.join(root, 'default'))
    const realBee = fs.realpathSync.native(path.join(root, 'bee'))
    const rows = [workspace({ id: 'wB', panes: [at(realBee)] })]
    const view = agentViewOf({ agents: listAgents({ root }), workspaces: rows, skeleton: [], skeletonSocket: '/s', socketPath: '/s' })
    expect(view.agentHomes.map((row) => [row.agentId, row.tool.kind, row.workspace?.workspaceId ?? null])).toEqual([['default', 'unsafe_home', null], ['bee', 'ok', 'wB']])
    expect(allAgentHomeSpellings(listAgents({ root })).filter((home) => home.startsWith(path.join(root, 'default')) || home === realBee).sort()).toEqual([path.join(root, 'default'), ...agentHomeSpellings(path.join(root, 'bee')).filter((home) => home === realBee)].sort())
  })
  it('F2③ 집 루트가 심링크인 경우(CORR-46 F6)는 그대로 — 만들기·열기·실경로 매칭', async () => {
    const realRoot = path.join(scratch, 'real-agents')
    fs.mkdirSync(realRoot)
    fs.symlinkSync(realRoot, root)
    expect(create('Bee')).toMatchObject({ kind: 'created', agentId: 'bee' })
    const herdr = fake()
    expect(await requests(herdr).open({ agentId: 'bee' })).toMatchObject({ kind: 'opened', agentId: 'bee' })
    const realBee = fs.realpathSync.native(path.join(root, 'bee'))
    const view = agentViewOf({ agents: listAgents({ root }), workspaces: [workspace({ id: 'wB', panes: [at(realBee)] })], skeleton: [], skeletonSocket: '/s', socketPath: '/s' })
    expect(view.agentHomes.map((row) => [row.agentId, row.tool.kind, row.workspace?.workspaceId ?? null])).toEqual([['default', 'missing', null], ['bee', 'ok', 'wB']])
  })
  it('F5 보관한 에이전트의 id 는 새 에이전트에 다시 주지 않는다 — 같은 이름이면 -2', () => {
    create('Bee')
    archiveAgentHome({ root, agentId: 'bee', now: new Date(2026, 11, 26, 9, 0, 0) })
    expect(create('Bee')).toMatchObject({ kind: 'created', agentId: 'bee-2' })
    fs.mkdirSync(path.join(root, ARCHIVE_DIR, 'cee-notes-20261226090000'), { recursive: true })
    expect(create('Cee')).toMatchObject({ kind: 'created', agentId: 'cee' })
  })
  it('F6 서식 문자(Cf) 이름은 invalid_name · NFC 정규화(NFD 로 친 같은 이름은 duplicate_name)', () => {
    // r2 에서 F11 이 F6 을 대체 — 서식 문자 전부가 아니라 방향 제어 문자·보이는 글자 없음만 거절(ZWJ·BOM 가운데는 허용 — 아래 F11 시험).
    for (const name of ['\u200B', 'a\u202Eb']) expect(create(name), JSON.stringify(name)).toMatchObject({ kind: 'rejected', reason: 'invalid_name' })
    expect(fs.existsSync(root)).toBe(false)
    const nfc = '회사'.normalize('NFC')
    const nfd = '회사'.normalize('NFD')
    expect(nfd).not.toBe(nfc)
    expect(create(nfd)).toMatchObject({ kind: 'created', name: nfc })
    expect(readAgentJson(path.join(root, 'agent')).name).toBe(nfc)
    expect(create(nfc)).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
    expect(create(nfd)).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
  })
  it('F7 안정 cwd 또는 cwd 중 하나라도 집 안이면 거절 · 둘 다 null 인 pane 은 세지 않는다', async () => {
    create('Bee')
    const home = path.join(root, 'bee')
    const foreground = fake()
    foreground.truth.push(workspace({ id: 'w1', panes: [at('/repos/app', `${home}/inbox`)] }))
    expect(await requests(foreground).archive({ agentId: 'bee' })).toMatchObject({ kind: 'rejected', reason: 'has_panes' })
    const unknown = fake()
    unknown.truth.push(workspace({ id: 'w1', panes: [at(null, null)] }))
    expect(panesInsideHome({ workspaces: unknown.truth, homes: [home] })).toEqual([])
    expect(await requests(unknown).archive({ agentId: 'bee' })).toMatchObject({ kind: 'archived' })
  })
  it('F8 집 루트 읽기가 ENOENT 아닌 오류로 실패하면 직전 목록 — 처음부터 못 읽으면 기본 한 행', () => {
    create('Bee')
    expect(ids()).toEqual(['default', 'bee'])
    fs.chmodSync(root, 0o000)
    try {
      expect(ids()).toEqual(['default', 'bee'])
    } finally {
      fs.chmodSync(root, 0o700)
    }
    const fresh = path.join(scratch, 'fresh-root')
    fs.mkdirSync(path.join(fresh, 'cee'), { recursive: true })
    fs.chmodSync(fresh, 0o000)
    try {
      expect(listAgents({ root: fresh }).map((agent) => agent.agentId)).toEqual(['default'])
    } finally {
      fs.chmodSync(fresh, 0o700)
    }
    fs.rmSync(root, { recursive: true })
    expect(ids()).toEqual(['default'])
  })
  it('R1-06 e′ 열기 경로 — 앞 에이전트가 약한 증거로 가져간 workspace 에 뒤 에이전트를 열면 탭을 더하지 않고 새 workspace', async () => {
    create('Bee')
    const herdr = fake()
    herdr.truth.push(workspace({ id: 'wM', panes: [at(path.join(root, 'default')), at(path.join(root, 'bee'))] }))
    const opened = await requests(herdr).open({ agentId: 'bee' })
    expect(opened).toMatchObject({ kind: 'opened', agentId: 'bee', createdWorkspace: true })
    expect(herdr.calls).toEqual(['workspace.create bee claude'])
    const opened2 = await requests(herdr).open({ agentId: 'default' })
    expect(opened2).toMatchObject({ kind: 'opened', agentId: 'default', workspaceId: 'wM', createdWorkspace: false })
  })
  it('R1-09 대화 채널(agent-talk)은 둘째 에이전트 행의 pane 도 그 집과 함께 찾는다', () => {
    const homeB = path.join(root, 'bee')
    const pb = { ...pane({ id: 'pb1', workspaceId: 'wB', tabId: 'wB:t1', spec: at(homeB) }), agentSession: { kind: 'id' as const, agent: 'claude' as const, source: 'herdr' as const, id: 'session-c56' } }
    const wB: WorkspaceRow = { ...workspace({ id: 'wB', panes: [] }), tabs: [{ tabId: 'wB:t1', workspaceId: 'wB', label: '1', number: 1, order: 0, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST, panes: [pb] }] }
    const state = { home: '/home-of-user', agentHomes: [
      { agentId: 'default', name: null, home: path.join(root, 'default'), tool: { kind: 'ok' as const, tool: 'claude' as const }, workspace: null },
      { agentId: 'bee', name: 'Bee', home: homeB, tool: { kind: 'ok' as const, tool: 'claude' as const }, workspace: wB },
    ] }
    expect(agentPaneOf({ state, paneId: 'pb1' })).toMatchObject({ pane: { paneId: 'pb1' }, home: homeB })
    expect(agentTalkChannel({ state, channelId: 'pb1' })).toMatchObject({ ok: true, kind: 'claude' })
  })
})

describe('r2 보강 (01-criteria F10~F12 · R2-01·R2-03·R2-04)', () => {
  const entries = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [])
  it('F10 집 루트 밖을 가리키는 기본 집 심링크는 base 그대로 — 열리고(링크 너머에 집 구성), 실경로 표기로 떠 있는 대화가 다시 붙는다', async () => {
    const outside = path.join(scratch, 'outside-home')
    fs.mkdirSync(outside)
    fs.mkdirSync(root)
    fs.symlinkSync(outside, path.join(root, 'default'))
    expect(listAgents({ root })[0]?.tool.kind).not.toBe('unsafe_home')
    const herdr = fake()
    expect(await requests(herdr).open({ agentId: 'default' })).toMatchObject({ kind: 'opened', agentId: 'default', createdWorkspace: true })
    expect(entries(outside)).toContain('MEMORY.md')
    const realOutside = fs.realpathSync.native(outside)
    const view = agentViewOf({ agents: listAgents({ root }), workspaces: [workspace({ id: 'wD', panes: [at(realOutside)] })], skeleton: [], skeletonSocket: '/s', socketPath: '/s' })
    expect(view.agentHomes[0]?.workspace?.workspaceId).toBe('wD')
    expect(allAgentHomeSpellings(listAgents({ root }))).toContain(realOutside)
  })
  it('F10 집 루트 자신을 가리키는 심링크도 unsafe_home — 열기 거절', async () => {
    fs.mkdirSync(root)
    fs.symlinkSync(root, path.join(root, 'default'))
    expect(listAgents({ root })[0]?.tool.kind).toBe('unsafe_home')
    expect(await requests(fake()).open({ agentId: 'default' })).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(entries(root)).toEqual(['default'])
  })
  it('F10 집 자리에 파일이 있으면 그대로 거절(unsafe_home)', async () => {
    fs.mkdirSync(root)
    fs.writeFileSync(path.join(root, 'default'), 'not a folder')
    expect(listAgents({ root })[0]?.tool.kind).toBe('unsafe_home')
    expect(await requests(fake()).open({ agentId: 'default' })).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
  })
  it('F11 이름 규칙 — 방향 제어 문자·보이는 글자 없음은 거절, ZWJ·ZWNJ·이형 선택자 시퀀스는 허용', () => {
    const rejected = ['ㅤ', '\u3164\u3164', '\u2800', '\u115F', '\uFFA0', '\u200B', '\u200D', '\uFE0F', ' \u200C ', 'a\u202Eb', 'x\u061Cy', 'x\u200Ey', 'x\u200Fy', 'x\u2066y', 'x\u2069y', 'x\u202Ay']
    for (const name of rejected) expect(create(name), JSON.stringify(name)).toMatchObject({ kind: 'rejected', reason: 'invalid_name' })
    expect(fs.existsSync(root)).toBe(false)
    expect(create('👩‍💻 코드')).toMatchObject({ kind: 'created', name: '👩‍💻 코드' })
    expect(create('하\u200C나')).toMatchObject({ kind: 'created' })
    expect(create('❤\uFE0F 하트')).toMatchObject({ kind: 'created' })
    expect(create('zero\u200Dwidth')).toMatchObject({ kind: 'created' })
  })
  it('F12·R2-03 자리를 차지한 뒤 chmod 가 실패해도 그 폴더를 되돌린다 — 집 루트 목록 같음, 재시도 created', () => {
    create('Keep')
    const before = entries(root)
    const spy = vi.spyOn(fs, 'chmodSync').mockImplementationOnce(() => {
      throw new Error('chmod 주입')
    })
    try {
      expect(create('Ghost')).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    } finally {
      spy.mockRestore()
    }
    expect(entries(root)).toEqual(before)
    expect(create('Ghost')).toMatchObject({ kind: 'created', agentId: 'ghost' })
  })
  it('F12·R2-01 보관 뒤 집 루트 읽기가 실패해도(직전 목록) 보관한 id 는 목록에 없다', () => {
    create('Bee')
    create('Cee')
    expect(ids()).toEqual(['default', 'bee', 'cee'])
    expect(archiveAgentHome({ root, agentId: 'bee', now: new Date(2026, 11, 26, 9, 0, 0) })).toMatchObject({ kind: 'archived' })
    fs.chmodSync(root, 0o000)
    try {
      expect(ids()).toEqual(['default', 'cee'])
    } finally {
      fs.chmodSync(root, 0o700)
    }
  })
  it('F12·R2-04 만들기 뒤 집 루트 읽기가 실패해도 만든 id 가 목록에 있고 같은 이름 둘째는 duplicate_name', () => {
    create('Bee')
    expect(ids()).toEqual(['default', 'bee'])
    expect(create('Twin')).toMatchObject({ kind: 'created', agentId: 'twin' })
    fs.chmodSync(root, 0o000)
    try {
      expect(ids()).toEqual(['default', 'bee', 'twin'])
      expect(create('Twin')).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
    } finally {
      fs.chmodSync(root, 0o700)
    }
  })
  it('F12 열기는 기본이 아닌 id 의 집이 실제 폴더로 없으면 unknown_agent — 낡은 목록이어도 아무것도 만들지 않는다', async () => {
    create('Bee')
    const stale = listAgents({ root })
    archiveAgentHome({ root, agentId: 'bee', now: new Date(2026, 11, 26, 9, 0, 0) })
    const before = snapshot(root)
    const herdr = fake()
    const line = requests(herdr, { agents: () => stale })
    expect(await line.open({ agentId: 'bee' })).toMatchObject({ kind: 'rejected', reason: 'unknown_agent' })
    expect(snapshot(root)).toEqual(before)
    expect(fs.existsSync(path.join(root, 'bee'))).toBe(false)
    expect(herdr.calls).toEqual([])
    // 기본은 폴더가 없어도 연다(CORR-46 그대로)
    expect(await line.open({ agentId: 'default' })).toMatchObject({ kind: 'opened', agentId: 'default' })
  })
})

describe('r3 보강 (01-criteria F14·F15 · R3-04·R3-05)', () => {
  const entries = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [])
  /** 집 루트 읽기(`readdirSync(root)`)만 실패시킨다 — 권한과 무관(R3-05②, root 로 돌려도 잠근다). */
  const failRootReads = (target: string): { mockRestore: () => void } => {
    const real = fs.readdirSync
    const spy = vi.spyOn(fs, 'readdirSync')
    spy.mockImplementation((...args) => {
      if (String(args[0]) === target) throw Object.assign(new Error('주입 EIO'), { code: 'EIO' })
      return Reflect.apply(real, fs, args)
    })
    return spy
  }
  it('F14 기본 집이 집 루트의 상위를 가리키는 심링크면 unsafe_home — 열기 거절·상위에 새 항목 0·다른 에이전트 workspace 유지', async () => {
    create('Bee')
    const parent = path.dirname(root)
    fs.symlinkSync(parent, path.join(root, 'default'))
    const before = entries(parent)
    const herdr = fake()
    expect(listAgents({ root })[0]?.tool.kind).toBe('unsafe_home')
    expect(await requests(herdr).open({ agentId: 'default' })).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(entries(parent)).toEqual(before)
    expect(herdr.calls).toEqual([])
    const realBee = fs.realpathSync.native(path.join(root, 'bee'))
    const view = agentViewOf({ agents: listAgents({ root }), workspaces: [workspace({ id: 'wB', panes: [at(realBee)] })], skeleton: [], skeletonSocket: '/s', socketPath: '/s' })
    expect(view.agentHomes.map((row) => [row.agentId, row.workspace?.workspaceId ?? null])).toEqual([['default', null], ['bee', 'wB']])
  })
  it('F14·R3-05① 집 루트 자신이 심링크이고 기본 집이 그 실제 루트 안을 가리키면 unsafe_home(실경로 비교)', async () => {
    const realRoot = path.join(scratch, 'real-agents')
    fs.mkdirSync(realRoot)
    fs.symlinkSync(realRoot, root)
    create('Bee')
    fs.symlinkSync(path.join(realRoot, 'bee'), path.join(realRoot, 'default'))
    const bee = snapshot(path.join(realRoot, 'bee'))
    expect(listAgents({ root })[0]?.tool.kind).toBe('unsafe_home')
    expect(await requests(fake()).open({ agentId: 'default' })).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(snapshot(path.join(realRoot, 'bee'))).toEqual(bee)
  })
  it('F14 포함 관계가 없는 밖 폴더를 가리키는 심링크는 그대로 열린다(F10 셋째 칸 유지)', async () => {
    const outside = path.join(scratch, 'elsewhere', 'home')
    fs.mkdirSync(outside, { recursive: true })
    fs.mkdirSync(root)
    fs.symlinkSync(outside, path.join(root, 'default'))
    expect(await requests(fake()).open({ agentId: 'default' })).toMatchObject({ kind: 'opened', agentId: 'default' })
  })
  it('F15 중복 키 — NFC·대소문자·서식(Cf)·채움 문자를 지운 값이 같으면 duplicate_name, 저장 이름은 그대로', () => {
    expect(create('Bee')).toMatchObject({ kind: 'created', agentId: 'bee' })
    for (const name of ['B\u200Bee', 'Bee\u2060', '\u200BBee', 'bEE', 'B\u3164ee']) expect(create(name), JSON.stringify(name)).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
    expect(create('👩‍💻 코드')).toMatchObject({ kind: 'created', name: '👩‍💻 코드' })
    expect(readAgentJson(path.join(root, 'agent')).name).toBe('👩‍💻 코드')
    expect(ids().sort()).toEqual(['agent', 'bee', 'default'])
  })
  it('F15 U+2028·U+2029 가 든 이름은 invalid_name', () => {
    for (const name of ['Bee\u2028x', 'a\u2029b']) expect(create(name), JSON.stringify(name)).toMatchObject({ kind: 'rejected', reason: 'invalid_name' })
    expect(fs.existsSync(root)).toBe(false)
  })
  it('R3-04 되돌리기(rmSync)도 실패하면 예외 없이 home_failed — 사유에 남은 폴더', () => {
    const rm = vi.spyOn(fs, 'rmSync').mockImplementationOnce(() => {
      throw new Error('rm 주입')
    })
    try {
      const result = createAgentHome({ root, name: 'Ghost', afterClaim: () => { throw new Error('채우기 주입') } })
      expect(result).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
      expect(result.kind === 'rejected' ? result.message : '').toContain('남아 있다')
    } finally {
      rm.mockRestore()
    }
  })
  it('R3-05② F8 — 읽기 실패 주입(권한 무관): 직전 목록, 처음부터 못 읽으면 기본 한 행', () => {
    create('Bee')
    expect(ids()).toEqual(['default', 'bee'])
    const spy = failRootReads(root)
    try {
      expect(ids()).toEqual(['default', 'bee'])
      const fresh = path.join(scratch, 'fresh-root')
      fs.mkdirSync(path.join(fresh, 'cee'), { recursive: true })
      spy.mockRestore()
      const freshSpy = failRootReads(fresh)
      try {
        expect(listAgents({ root: fresh }).map((agent) => agent.agentId)).toEqual(['default'])
      } finally {
        freshSpy.mockRestore()
      }
    } finally {
      spy.mockRestore()
    }
  })
  it('R3-05② F12 — 읽기 실패 주입: 보관한 id 는 없고 만든 id 는 있으며 같은 이름 둘째는 duplicate_name', () => {
    create('Bee')
    create('Cee')
    archiveAgentHome({ root, agentId: 'bee', now: new Date(2026, 11, 26, 9, 0, 0) })
    expect(create('Twin')).toMatchObject({ kind: 'created', agentId: 'twin' })
    const spy = failRootReads(root)
    try {
      expect(ids()).toEqual(['default', 'cee', 'twin'])
      expect(create('Twin')).toMatchObject({ kind: 'rejected', reason: 'duplicate_name' })
    } finally {
      spy.mockRestore()
    }
  })
})
