import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { RuntimeError, type Invocation, type RpcRequest, type RpcResponse } from './contracts.js'
import { CommandRegistry, foundationSpecs, validateFoundation } from './registry.js'
import { atomicWrite, privateDirectory, readFile, recoverLock } from './storage.js'
import { serveSocket, socketPath } from './transport.js'
import { workspaceModule } from './workspace/index.js'
import type { WorkspaceDesktop } from './workspace/model.js'
import { terminalModule, type TerminalDesktop } from './terminal/index.js'
import { paneRecovery } from './terminal/agent.js'
import { orchestrationModule, orchestrationStartupSweep } from './orchestration/index.js'
import { localWorkModule, type LocalWorkOptions } from './local-work/index.js'
import type { LocalWorkChange } from '../shared/local-work.js'
import { workModule } from './work/index.js'
import { isRecord } from '../shared/json.js'
import { memorySnapshot } from './memory.js'
import { backendBinding, useBundledBackend } from './backend.js'

interface Profile { runtimeId: string; backend?: { socket: string; session: string } }
export function restoreBackend(userData: string): void {
  const profile = readFile<Profile | null>(path.join(userData, 'runtime/profile.json'), () => null)
  if (!profile?.backend) return
  if ((process.env.CORRAL_BACKEND_SOCKET && process.env.CORRAL_BACKEND_SOCKET !== profile.backend.socket) ||
      (process.env.CORRAL_SESSION && process.env.CORRAL_SESSION !== profile.backend.session))
    throw new RuntimeError('backend_conflict', 'Profile belongs to a different backend/session')
  process.env.CORRAL_BACKEND_SOCKET = profile.backend.socket
  process.env.CORRAL_SESSION = profile.backend.session
}
export async function startRuntime(options: {
  userData: string
  workspaceDesktop?: WorkspaceDesktop
  terminalDesktop?: TerminalDesktop
  requestDesktop?: () => void
  ui?: () => boolean
  focus?: () => void
  appProcessRoles?: () => Map<number, string>
  /**
   * 설치본 GUI 가 지금 붙어 있는 동봉 서버 (LIFE-556) — 명시 바인딩이 없을 때만 쓰고 프로필에 저장하지 않는다(`backend.ts`).
   * 개발 실행·headless 런타임은 넘기지 않는다.
   */
  bundledBackend?: () => { socket: string; session: string } | null
  /** 로컬 일감 모듈 설정(LIFE-859) — 시험만 쪽 크기·busy timeout 을 준다. */
  localWork?: LocalWorkOptions
  /** 로컬 저장소 쓰기가 성공할 때마다(CORR-32) — 듣는 쪽이 던져도 쓰기 결과는 그대로다. 데스크톱 main 이 창으로 보낸다. */
  onLocalWorkChange?: (change: LocalWorkChange) => void
}) {
  const directory = path.join(options.userData, 'runtime')
  privateDirectory(directory)
  const endpoint = socketPath(options.userData)
  privateDirectory(path.dirname(endpoint))
  const lock = path.join(directory, 'owner.json')
  let fd: number
  try { fd = fs.openSync(lock, 'wx', 0o600) } catch {
    fd = recoverLock(lock, () => {
      const owner = readFile<{ pid: number; socket?: string; socketInode?: number }>(lock, () => ({ pid: 0 }))
      let dead = false
      if (Number.isSafeInteger(owner.pid) && owner.pid > 0) {
        try { process.kill(owner.pid, 0) } catch (error) { dead = error instanceof Error && 'code' in error && error.code === 'ESRCH' }
      }
      if (!dead) throw new RuntimeError('runtime_busy', 'Runtime owner is alive or still initializing')
      // Only the dead owner's recorded inode is ours to reclaim.
      if (owner.socket === endpoint && fs.existsSync(endpoint) && fs.lstatSync(endpoint).isSocket() && fs.lstatSync(endpoint).ino === owner.socketInode) fs.unlinkSync(endpoint)
      fs.unlinkSync(lock)
      return fs.openSync(lock, 'wx', 0o600)
    })
  }
  const instanceId = randomUUID()
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, instanceId })); fs.closeSync(fd)
  let stopSocket: (() => Promise<void>) | undefined
  // 로컬 일감 DB 는 이 서버 프로세스만 연다(LIFE-859 C1) — 잠금을 풀기 전에 닫아 다음 주인(serve → 앱 넘김)과 겹치지 않게.
  const localWork = localWorkModule(options.userData, { ...options.localWork, onChange: options.onLocalWorkChange })
  const controller = new AbortController()
  const cleanup = async () => {
    controller.abort()
    await stopSocket?.()
    try {
      localWork.close()
    } finally {
      // 닫기가 던져도 잠금은 푼다 — 남은 잠금은 죽은 주인 정리(recoverLock)까지 다음 런타임을 막는다(r1 판정 H).
      const owner = readFile<{ instanceId: string } | null>(lock, () => null)
      if (owner?.instanceId === instanceId) fs.unlinkSync(lock)
    }
  }
  try {
    restoreBackend(options.userData)
    const profileFile = path.join(directory, 'profile.json')
    const profile = readFile<Profile>(profileFile, () => ({ runtimeId: randomUUID() }))
    if (typeof profile.runtimeId !== 'string' || !profile.runtimeId) throw new RuntimeError('storage_corrupt', 'Invalid runtime profile')
    if (!!process.env.CORRAL_BACKEND_SOCKET !== !!process.env.CORRAL_SESSION) throw new RuntimeError('invalid_backend', 'Set both CORRAL_BACKEND_SOCKET and CORRAL_SESSION')
    if (process.env.CORRAL_BACKEND_SOCKET && process.env.CORRAL_SESSION) profile.backend = { socket: process.env.CORRAL_BACKEND_SOCKET, session: process.env.CORRAL_SESSION }
    atomicWrite(profileFile, profile)
    useBundledBackend(profile.backend ? null : options.bundledBackend ?? null)
    const { runtimeId } = profile
    const status = () => ({ target: { kind: 'local', socket: endpoint }, runtime: { state: 'ready', reachable: true, runtimeId, instanceId, pid: process.pid, mode: options.ui ? 'desktop' : 'headless', capabilities: registry.schema().commands.map(s => s.command) }, ui: { available: options.ui?.() ?? false }, backend: backendStatus() })
    const backendStatus = () => {
      if (profile.backend) return { ...profile.backend, ownership: 'external', lifecycle: 'independent' }
      if (!options.bundledBackend) return { state: 'not_configured' }
      // 동봉 서버 — 앱이 띄우고 앱 종료 뒤에도 남는다(`spawnServer`). GUI 가 아직 붙지 않았으면 그렇게 말한다.
      const binding = backendBinding()
      return binding ? { socket: binding.socket, session: binding.session, ownership: 'bundled', lifecycle: 'independent' } : { state: 'not_connected', ownership: 'bundled' }
    }
    const registry = new CommandRegistry()
    registry.register({ specs: foundationSpecs, validate: validateFoundation, execute: async (inv, ctx) => {
      if (inv.command === 'status') return status()
      if (inv.command === 'diagnostics memory') return memorySnapshot(options.appProcessRoles?.(), ctx.signal)
      if (inv.command === 'open') {
        if (options.ui) {
          options.focus?.()
          while (!options.ui()) {
            await delay(25, undefined, { signal: ctx.signal })
            options.focus?.()
          }
          return status()
        }
        if (!options.requestDesktop) throw new RuntimeError('ui_unavailable', 'Desktop handoff unavailable')
        return { handoff: 'desktop', runtimeId, instanceId }
      }
      throw new RuntimeError('client_command', 'This command must execute in the CLI client')
    } })
    registry.register(workspaceModule(options.userData, options.workspaceDesktop))
    registry.register(terminalModule(options.userData, options.terminalDesktop))
    registry.register(orchestrationModule(options.userData, { terminalDesktop: options.terminalDesktop }))
    registry.register(localWork)
    // LIFE-861: 사람·에이전트용 `work …` 명령 — `work local` 과 같은 모듈의 저장소(DB 를 한 번 연 그 인스턴스)·같은 lane(`local-work`).
    // LIFE-901: 목록 거르기·검색은 계약 밖 저장소 읽기(`filterItems`) — 같은 인스턴스·같은 lane.
    // CORR-32: `work …` 는 사람·에이전트 표면(CLI·MCP)이라 그 쓰기는 늘 바깥 쓰기다 — 데스크톱은 `work local` 만 부른다.
    registry.register(workModule({ answer: (request) => localWork.answer({ ...request, origin: 'outside' }), filter: (filter) => localWork.store().filterItems(filter) }))
    const lanes = new Map<string, Promise<unknown>>()
    // One dispatcher for the socket and for in-process GUI calls (LIFE-478 K1ⓑ·K7ⓒ): same validation,
    // same serial lanes, same command bodies — the GUI never reimplements `worktree set`/`worktree rm`.
    // 길(transport)만 다른 같은 디스패처 — 소켓 요청과 in-process `invoke` 를 가른다(CORR-32 자기·바깥 쓰기 표시).
    const dispatchVia = (transport: 'socket' | 'process') => async (req: RpcRequest, cancelled: AbortSignal): Promise<RpcResponse> => {
      const signal = AbortSignal.any([controller.signal, cancelled, AbortSignal.timeout(req.timeoutMs ?? 10000)])
      const meta = { runtimeId, instanceId }
      let effectsStarted = false
      const deadlineAt = Date.now() + (req.timeoutMs ?? 10000)
      try {
        if (req.expectedRuntimeId && req.expectedRuntimeId !== runtimeId) throw new RuntimeError('identity_mismatch', 'Request addresses a different runtime')
        if (req.invocation.command === 'open') {
          let matches = false
          try { matches = !!req.expectedUserData && fs.realpathSync(req.expectedUserData) === fs.realpathSync(options.userData) } catch { /* Missing profile cannot own this runtime. */ }
          if (!matches) throw new RuntimeError('profile_mismatch', 'Selected runtime belongs to another profile; set CORRAL_USER_DATA to its owner before open')
        }
        registry.validate(req.invocation)
        signal.throwIfAborted()
        const module = registry.module(req.invocation.command)!
        const execute = async () => {
          signal.throwIfAborted()
          effectsStarted = (req.invocation.command === 'open' && !!options.ui) || (!module.tracksEffects && !!module.isMutation?.(req.invocation))
          return module.execute(req.invocation, { ...meta, userData: options.userData, signal, remote: false, transport, deadlineAt, onEffect: () => { effectsStarted = true } })
        }
        const key = module.serialKey?.(req.invocation)
        const pending = key ? (lanes.get(key) ?? Promise.resolve()).catch(() => {}).then(execute) : execute()
        if (key) lanes.set(key, pending)
        let result: unknown
        try { result = await pending } finally { if (key && lanes.get(key) === pending) lanes.delete(key) }
        signal.throwIfAborted()
        return { id: req.id, ok: true, result, _meta: { ...meta, outcome: 'completed' } }
      } catch (error) {
        const terminal = req.invocation.command.startsWith('terminal ')
        const waitTimeout = req.invocation.command === 'terminal wait' && !cancelled.aborted && !controller.signal.aborted && (signal.aborted || error instanceof RuntimeError && ['wait_timeout', 'backend_timeout', 'deadline_exceeded'].includes(error.code))
        const detail = error instanceof RuntimeError ? error.resources : undefined
        const resources = terminal ? { ...(isRecord(detail) ? detail : {}), terminal: req.invocation.flags.terminal ?? null,
          requestId: req.invocation.flags['request-id'] ?? null, recovery: (error instanceof RuntimeError ? paneRecovery(error.code) : null) ?? 'Inspect terminal list/show/read; retry mutations only with the same request ID' } : detail
        const stage = error instanceof RuntimeError && error.stage ? error.stage : terminal ? (effectsStarted ? 'backend' : 'preflight') : undefined
        return { id: req.id, ok: false, error: { code: waitTimeout ? 'wait_timeout' : signal.aborted ? 'request_cancelled' : error instanceof RuntimeError ? error.code : 'operation_failed', message: error instanceof Error ? error.message : String(error), resources, stage }, _meta: { ...meta, outcome: error instanceof RuntimeError && error.outcome ? error.outcome : effectsStarted ? 'unknown' : 'not_started' } }
      }
    }
    stopSocket = await serveSocket(endpoint, dispatchVia('socket'), (req, response) => { if (req.invocation.command === 'open' && response.ok && !options.ui) options.requestDesktop?.() })
    atomicWrite(lock, { pid: process.pid, instanceId, socket: endpoint, socketInode: fs.lstatSync(endpoint).ino })
    // LIFE-409 §4.5: reconcile the open attempts once as this runtime becomes ready, so a pane that
    // died while corral was not running is `unknown` on disk without waiting for a command. It runs
    // in the orchestration serial lane, so the first command queues behind it rather than racing it,
    // and it never rejects: a backend it cannot reach writes nothing.
    lanes.set('orchestration', orchestrationStartupSweep(options.userData, { instanceId, signal: controller.signal }))
    /** In-process call for the desktop UI — the same dispatcher the socket uses, without a client. */
    const invoke = (invocation: Invocation, timeoutMs = 60000): Promise<RpcResponse> =>
      dispatchVia('process')({ version: 1, id: randomUUID(), invocation, timeoutMs }, new AbortController().signal)
    return { runtimeId, status, close: cleanup, invoke, localWorkOpens: () => localWork.opens() }
  } catch (error) { await cleanup(); throw error }
}
