// 계측용 제어 채널 — **CORRAL_CONTROL_SOCKET 이 설정된 실행에서만** 열린다.
//
// 왜 있나: 판정 근거가 "화면" 과 "타임스탬프 로그" 를 함께 요구한다. 사람 손으로 클릭해 가며
// 찍으면 재현이 안 되므로, 측정 스크립트가 라벨을 붙여 스크린샷을 요청하고 화면을 누를 수 있게
// 얇은 채널을 둔다. 평시 실행에는 열리지 않는다. 프로토콜은 NDJSON: {"cmd":"shot","name":"n3-1"}
//
// **이 파일은 herdr 를 모른다** — 어댑터 타입도 프로토콜 모듈도 import 하지 않는다 (기준 N2).

import { Menu, Notification } from 'electron'
import type { BrowserWindow } from 'electron'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks'
import { isRecord, readNumber, readString, safeParse } from '../shared/json.js'
import type { AddRepoResult } from '../shared/types.js'
import { log } from './log.js'
import type { DesktopNotifyRequest } from './desktop-notify.js'
import { checkUnixSocketPath } from './unix-socket-path.js'
import { listenPrivateSocket, socketMaySendSecrets } from './control-socket.js'

export type ControlHandlers = {
  capture: (name: string, selector?: string) => Promise<string>
  state: () => unknown
  window: () => BrowserWindow | null
  resync: (reason: string) => Promise<{ ok: boolean; note: string }>
  /** N7 — push 를 조용히 버리게/멈추게 한다. 커넥션은 살아 있다. `only` 면 그 이벤트만. */
  setDroppingPush: (input: { dropping: boolean; only?: readonly string[] | null }) => void
  /** 준비·뒷정리 전용 지름길. 판정 회차(N3)는 이게 아니라 `click` 으로 진짜 버튼을 누른다. */
  addRepo: (root: string) => AddRepoResult
  rebuildTree: () => Promise<void>
  /**
   * 네이티브 폴더 선택기의 **결과만** 갈아끼운다 (게이트 ① 2번째 지시 (5)).
   * macOS 다이얼로그는 OS 가 그리는 창이라 `sendInputEvent` 가 안 닿는다. 그 한 걸음만 스텁으로
   * 두고 버튼 클릭 → IPC → 판별 → 등록은 진짜로 지나가게 한다.
   *
   * 세 상태다: 경로를 고른 것 · **취소한 것** · 스텁을 뗀 것(`null` — 진짜 창이 뜬다).
   */
  setDialogStub: (value: { canceled: true } | { path: string } | null) => void
  /** R2 계측 — S5 격자 수렴이 창 크기를 3단계로 바꾼다. */
  resizeWindow: (size: { width: number; height: number }) => void
  /** R2 계측 — A1 이 OSC 52 복사가 OS 클립보드에 실렸는지 읽는다. corral 쪽 관측이다. */
  readClipboard: () => Promise<string>
  /**
   * **S6** 계측 — 연결별 카운터(크롭 skip·S1 차단·**자기정합 위반**·격자 요청).
   *
   * 자기정합은 `checkConsistency` 가 **매 서피스마다** 세고 있었는데 밖으로 나오는 길이 없었다.
   * "매 프레임 위반 0" 은 밖에서 폴링해서는 만들 수 없는 수라 이 문을 낸다 (읽기 전용).
   */
  counters: () => unknown
  /**
   * LIFE-577 최종 관문의 자동 경로 — repro 스크립트가 화면을 읽지 않고 페어링 코드를 받는다. 이 소켓은 계측 실행에만 열린다.
   * fix1 R1-A6: 코드를 주는 `mobile-pairing` 은 소켓 폴더가 내 소유·0700 이고 소켓이 0600 일 때만(`control-socket.ts`) — 아니면 거절.
   * 소켓은 umask 077 아래에서 만들고 0600 으로 고정한다. 응답은 로그에 남지 않는다(`control.cmd` 는 요청 줄만 적는다).
   */
  mobile: {
    status: () => unknown
    createPairing: () => unknown
    revoke: (id: string) => unknown
  }
  /** LIFE-589 E4 — 탐색기 감시 상태(pid·구독·계수)와 장애 주입. 계측 실행에만 열린다. */
  explorer: {
    status: () => unknown
    crash: () => boolean
  }
  /** LIFE-590 E5 — 열린 파일 탭 감시 상태(파일·폴더 감시 수)와 감시 유실 주입(폴더 감시를 끊는다 — 안전망 주기는 계속). 계측 실행에만 열린다. */
  fileWatch: {
    status: () => unknown
    drop: () => void
  }
  /**
   * LIFE-591 — 파일 탭 확인 대화상자(OS 기본 `showMessageBox` — `sendInputEvent` 가 안 닿는다)의 **답만** 갈아끼운다(`browse-stub` 과 같은 결).
   * 답 목록을 앞에서부터 하나씩 쓰고, 비면 진짜 창이 뜬다. 렌더러 → IPC → main 문구 → 답 → 렌더러 흐름은 그대로 지난다. 계측 실행에만 열린다.
   */
  setFileDialogStub: (answers: string[]) => { asked: string[] }
  /**
   * LIFE-591 E3ⓒ — 종료 입구를 계측에서 부른다: `quit` = `app.quit()`(메뉴 Quit·⌘Q 의 role quit 과 같은 함수) · `close` = 창 `close()`(빨간 닫기 단추와 같은 이벤트).
   * SIGTERM 은 첫 신호 뒤 Chromium 이 기본 처리로 되돌려 두 번째 신호가 확인 없이 프로세스를 끝낸다 — 사용자 입구가 아니라 반복 회차에 못 쓴다.
   */
  quitEntry: (via: 'quit' | 'close') => void
  /** LIFE-854 — 제품 알림 경로(`desktop-notify.ts`)로 알림 한 건. 결과(`show`·`failed`·`click`)는 앱 로그 `notify.os` 에 남는다. 계측 실행에만 열린다. */
  desktopNotify: (request: DesktopNotifyRequest) => void
}

/**
 * 그 버튼이 **사람에게 닿나** — 누르기 전에 화면에 물어본다 (관문 ⑤).
 *
 * `el.click()` 은 요소에 이벤트를 직접 꽂는 것이라 가시성·z-order·히트테스트를 하나도 안 거친다.
 * 그래서 순서를 바꾼다: ① 보이는 데까지 스크롤 ② 중심 좌표의 `elementFromPoint` 가 그 버튼인지
 * 확인 ③ 맞을 때만 **좌표로** 마우스 이벤트를 보낸다. 아니면 무엇이 위에 있는지 적고 누르지 않는다.
 *
 * **조상은 히트가 아니다**: 최상위가 목표를 *담고 있는* 상자여도 그 좌표에서 실제로 눌리는 것은
 * 그 상자다. 그래서 `el.contains(top)` 만 인정한다 (목표 또는 그 안의 글리프).
 */
/**
 * `menu-dump` 의 항목 하나 — role 항목은 `accelerator` 가 비어 있고 키가 role 기본값에서 온다(Electron `menu-item.ts`
 * `getDefaultRoleAccelerator`, 공개 타입에 없어 함수인지 확인하고 부른다). 하위 메뉴(Edit › Speech 등)까지 내려간다 —
 * LIFE-515 K3ⓔ 「실행 중 앱 메뉴의 실제 accelerator 목록」.
 */
type MenuDumpItem = { label: string; role: string | null; accelerator: string | null; roleAccelerator: string | null; enabled: boolean; items?: MenuDumpItem[] }
function dumpMenuItem(item: Electron.MenuItem): MenuDumpItem {
  const getDefault: unknown = Reflect.get(item, 'getDefaultRoleAccelerator')
  const roleAccelerator: unknown = typeof getDefault === 'function' ? Reflect.apply(getDefault, item, []) : null
  const children = item.submenu?.items ?? []
  return {
    label: item.label,
    role: item.role ?? null,
    accelerator: item.accelerator ?? null,
    roleAccelerator: typeof roleAccelerator === 'string' ? roleAccelerator : null,
    enabled: item.enabled,
    ...(children.length > 0 ? { items: children.map(dumpMenuItem) } : {}),
  }
}

function clickProbe(selector: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return { found: false }
    el.scrollIntoView({ block: 'center', inline: 'center' })
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return { found: true, hit: false, blockedBy: 'zero-size' }
    const x = Math.round(r.left + r.width / 2)
    const y = Math.round(r.top + r.height / 2)
    const top = document.elementFromPoint(x, y)
    const describe = (node) => {
      if (!node) return null
      const id = node.id ? '#' + node.id : ''
      const cls = typeof node.className === 'string' && node.className.length > 0
        ? '.' + node.className.trim().split(/\\s+/).join('.') : ''
      return node.tagName.toLowerCase() + id + cls
    }
    const hit = top !== null && (top === el || el.contains(top))
    return {
      found: true, hit, x, y,
      rect: { left: r.left, top: r.top, w: r.width, h: r.height },
      elementFromPoint: describe(top),
      target: describe(el),
      blockedBy: hit ? null : describe(top),
    }
  })()`
}

export function startControlServer(handlers: ControlHandlers): net.Server | null {
  const socketPath = process.env.CORRAL_CONTROL_SOCKET
  if (socketPath === undefined || socketPath.length === 0) return null

  // 경로가 길면 bind 가 EINVAL 로 던지고, main 의 uncaught exception 은 Electron 모달로 앱을 막는다.
  // 계측 채널 하나 때문에 앱이 죽지 않게 **바인드 전에** 재고 식별 가능한 실패로 남긴다.
  const check = checkUnixSocketPath(socketPath)
  if (!check.ok) {
    log('control.path_too_long', { socketPath, bytes: check.bytes, limit: check.limit })
    return null
  }
  // 폴더가 없으면 0700 으로 만든다. 있으면 권한을 고치지 않는다 — 비공개가 아니면 비밀 명령만 거절된다(R1-A6).
  fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 })
  if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath)

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('error', (error) => log('control.error', { error: String(error) }))
    socket.on('data', (chunk) => {
      buffer += String(chunk)
      for (;;) {
        const index = buffer.indexOf('\n')
        if (index === -1) break
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.trim().length === 0) continue
        void handle(line, socket, handlers, socketPath)
      }
    })
  })
  server.on('error', (error) => log('control.listen_failed', { socketPath, error: String(error) }))
  listenPrivateSocket({ server, socketPath }).then(
    () => log('control.listening', { socketPath, bytes: check.bytes, secrets: socketMaySendSecrets({ dir: path.dirname(socketPath), socketPath }) }),
    (error: unknown) => log('control.listen_failed', { socketPath, error: String(error) }),
  )
  return server
}

let loopHistogram: IntervalHistogram | null = null

function readLoopDelay(): { started: boolean; count: number; p50: number; p99: number; max: number; mean: number } {
  if (loopHistogram === null) {
    loopHistogram = monitorEventLoopDelay({ resolution: 10 })
    loopHistogram.enable()
    return { started: true, count: 0, p50: 0, p99: 0, max: 0, mean: 0 }
  }
  const ms = (ns: number): number => Math.round((ns / 1e6) * 100) / 100
  const out = { started: false, count: loopHistogram.count, p50: ms(loopHistogram.percentile(50)), p99: ms(loopHistogram.percentile(99)), max: ms(loopHistogram.max), mean: ms(loopHistogram.mean) }
  loopHistogram.reset()
  return out
}

async function handle(line: string, socket: net.Socket, handlers: ControlHandlers, socketPath: string): Promise<void> {
  const parsed = safeParse(line)
  if (!isRecord(parsed)) {
    socket.write(JSON.stringify({ ok: false, error: 'bad frame' }) + '\n')
    return
  }
  const reply = (payload: Record<string, unknown>): void => {
    socket.write(JSON.stringify(payload) + '\n')
  }
  const cmd = readString(parsed, 'cmd')
  log('control.cmd', { line: line.slice(0, 300) })
  try {
    switch (cmd) {
      case 'shot': {
        const file = await handlers.capture(
          readString(parsed, 'name') ?? 'shot',
          readString(parsed, 'selector') ?? undefined,
        )
        reply({ ok: true, file })
        return
      }
      case 'state':
        reply({ ok: true, at: Date.now(), state: handlers.state() })
        return
      case 'mobile-status':
        reply({ ok: true, at: Date.now(), mobile: handlers.mobile.status() })
        return
      case 'mobile-pairing':
        // 비밀(코드)을 주는 유일한 계측 명령 — 폴더·소켓 권한을 **요청마다** 다시 본다(R1-A6).
        if (!socketMaySendSecrets({ dir: path.dirname(socketPath), socketPath })) {
          reply({ ok: false, error: 'control_socket_not_private' })
          return
        }
        reply({ ok: true, at: Date.now(), pairing: handlers.mobile.createPairing() })
        return
      case 'mobile-revoke':
        reply({ ok: true, at: Date.now(), revoked: handlers.mobile.revoke(readString(parsed, 'id') ?? '') })
        return
      /** S6 — 연결별 누적 카운터. 재는 대상의 **자기 신고**라 판정은 제3 오라클과 함께 읽는다. */
      case 'counters':
        reply({ ok: true, at: Date.now(), counters: handlers.counters() })
        return
      /**
       * **메인 프로세스**의 누적 CPU 시간 (μs). 기준 A7 본문이 "메인 프로세스 추가 CPU" 를
       * 재라고 하는데 1회차는 벽시계(ms)만 쟀다 — 수정 라운드 1 (V12) 에서 이 문을 낸다.
       * 구간 앞뒤로 두 번 떠서 빼면 그 구간이 실제로 쓴 CPU 다. `ps` 의 초·센티초 해상도로는
       * 6ms 짜리 주기를 못 가르므로 프로세스 자신에게 묻는다.
       */
      case 'cpu':
        reply({ ok: true, at: Date.now(), cpu: process.cpuUsage(), uptimeMs: Math.round(process.uptime() * 1000) })
        return
      /**
       * **main 이벤트 루프 지연** (LIFE-580 J6 — K9 A/B). 첫 요청에서 히스토그램(해상도 10 ms)을 켜고, 요청마다 지난 요청 이후의
       * 분포(ms)를 돌려준 뒤 비운다 — 구간 앞에서 한 번(비우기), 뒤에서 한 번(읽기). 계측 소켓이 있는 실행에만 있다.
       */
      case 'explorer-status':
        reply({ ok: true, at: Date.now(), explorer: handlers.explorer.status() })
        return
      case 'explorer-crash':
        reply({ ok: true, at: Date.now(), injected: handlers.explorer.crash() })
        return
      case 'file-watch-status':
        reply({ ok: true, at: Date.now(), fileWatch: handlers.fileWatch.status() })
        return
      case 'file-watch-drop':
        handlers.fileWatch.drop()
        reply({ ok: true, at: Date.now(), fileWatch: handlers.fileWatch.status() })
        return
      case 'loop-delay':
        reply({ ok: true, at: Date.now(), loopDelay: readLoopDelay() })
        return
      /**
       * **herdr 쪽 대조값은 이 채널이 주지 않는다.**
       * 판별자는 재는 대상 자신의 출력이면 안 된다 (관문 ⑤ 제3 오라클) — 하네스가 자기
       * 커넥션으로 `tab.list`·`pane.list` 를 떠서 상대편을 만든다. 여기는 corral 쪽만 준다.
       */
      case 'resync': {
        const result = await handlers.resync(readString(parsed, 'reason') ?? 'control')
        reply({ ok: result.ok, note: result.note, at: Date.now() })
        return
      }
      case 'drop-push': {
        // `only` 를 주면 **그 이벤트만** 버린다 — "corral 이 일부를 모르는 상태" 를 만드는 손잡이다.
        const raw = parsed['only']
        const only = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : null
        const dropping = parsed['dropping'] === true
        handlers.setDroppingPush({ dropping, only })
        reply({ ok: true, dropping, only, at: Date.now() })
        return
      }
      case 'add-repo': {
        const root = readString(parsed, 'root')
        if (root === null) throw new Error('root 필요')
        const result = handlers.addRepo(root)
        reply({ ...result, at: Date.now() })
        return
      }
      /**
       * 다음 「폴더 찾아보기」가 **고른 것으로 칠** 경로. 계측 전용이고, 이 채널은
       * `CORRAL_CONTROL_SOCKET` 이 있을 때만 선다 — 평시 앱에는 이 손잡이가 없다.
       */
      case 'browse-stub': {
        // `path` 가 있으면 그 폴더를 고른 것, `canceled:true` 면 그냥 닫은 것, 둘 다 없으면 스텁을 뗀다.
        const raw = readString(parsed, 'path')
        const value = raw !== null ? { path: raw } : parsed['canceled'] === true ? ({ canceled: true } as const) : null
        handlers.setDialogStub(value)
        reply({ ok: true, stub: value, at: Date.now() })
        return
      }
      case 'file-dialog-stub': {
        // `answers` = 다음 대화상자들에 줄 답(단추 이름이 아니라 답 — save·discard·cancel·overwrite·recreate·reload). 빈 배열이면 스텁을 뗀다.
        // 돌려주는 `asked` = 지금까지 스텁이 받은 대화상자 갈래(회차 원자료 — 무엇을 물었나).
        const raw = parsed['answers']
        const answers = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
        const { asked } = handlers.setFileDialogStub(answers)
        reply({ ok: true, answers, asked, at: Date.now() })
        return
      }
      case 'quit-entry': {
        const via = readString(parsed, 'via')
        if (via !== 'quit' && via !== 'close') throw new Error('via 는 quit · close')
        reply({ ok: true, via, at: Date.now() })
        handlers.quitEntry(via)
        return
      }
      case 'rebuild-tree': {
        await handlers.rebuildTree()
        reply({ ok: true, at: Date.now() })
        return
      }
      /**
       * 화면의 **진짜 버튼**을 누른다. main 핸들러를 부르는 지름길로는 "UI 조작만으로" 가
       * 증명되지 않는다 — 렌더러의 onClick 이 실제로 그 IPC 를 부르는지가 증명 대상의 일부다.
       */
      case 'click': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const selector = readString(parsed, 'selector')
        if (selector === null) throw new Error('selector 필요')
        const probe = await target.webContents.executeJavaScript(clickProbe(selector), true)
        if (!isRecord(probe) || probe['found'] !== true) {
          reply({ ok: false, hit: false, selector, error: '선택자가 화면에 없다' })
          return
        }
        const x = readNumber(probe, 'x')
        const y = readNumber(probe, 'y')
        if (probe['hit'] !== true || x === null || y === null) {
          // **누르지 않는다.** 가려진 버튼을 눌러 주는 순간 측정이 거짓말을 하기 시작한다.
          log('control.click.blocked', { selector, blockedBy: readString(probe, 'blockedBy') })
          reply({ ok: false, selector, ...probe })
          return
        }
        const at = Date.now()
        // 좌표로 보낸다 — 히트테스트·z-order 를 **크로미움이** 하게 두는 것이 요점이다.
        target.webContents.sendInputEvent({ type: 'mouseMove', x, y })
        target.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        target.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
        log('control.click', { selector, hit: true, x, y, at, method: 'sendInputEvent' })
        reply({ ok: true, selector, at, method: 'sendInputEvent', ...probe })
        return
      }
      /**
       * 더블클릭 (11-gate1-fix3.md I-7 인라인 리네임 진입). `click` 과 **같은 좌표 경로**다 —
       * 히트테스트를 크로미움이 하고, 가려져 있으면 누르지 않는다. 다른 점은 두 번째 누름의
       * `clickCount: 2` 뿐이고, 크로미움은 그 mouseUp 에서 `dblclick` 을 만든다.
       * (규칙을 약하게 하는 추가가 아니다 — 좌표·가림 판정은 그대로다.)
       */
      case 'dblclick': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const selector = readString(parsed, 'selector')
        if (selector === null) throw new Error('selector 필요')
        const probe = await target.webContents.executeJavaScript(clickProbe(selector), true)
        if (!isRecord(probe) || probe['found'] !== true) {
          reply({ ok: false, hit: false, selector, error: '선택자가 화면에 없다' })
          return
        }
        const x = readNumber(probe, 'x')
        const y = readNumber(probe, 'y')
        if (probe['hit'] !== true || x === null || y === null) {
          log('control.dblclick.blocked', { selector, blockedBy: readString(probe, 'blockedBy') })
          reply({ ok: false, selector, ...probe })
          return
        }
        const at = Date.now()
        target.webContents.sendInputEvent({ type: 'mouseMove', x, y })
        target.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        target.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
        target.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 2 })
        target.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 2 })
        log('control.dblclick', { selector, hit: true, x, y, at, method: 'sendInputEvent' })
        reply({ ok: true, selector, at, method: 'sendInputEvent', ...probe })
        return
      }
      /**
       * 글자를 친다 (붙여넣기 아님). 수정 5회차에서 경로 입력칸이 사라져 한동안 쓰는 측정이
       * 없었는데, I-7 인라인 리네임 입력칸이 생기며 다시 쓴다 — `char` 이벤트는 **포커스된
       * 요소**로 간다. 그래서 "편집 중 키가 터미널로 새지 않는다"를 이 손잡이 하나로 잰다.
       */
      case 'type': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const text = readString(parsed, 'text')
        if (text === null) throw new Error('text 필요')
        // **주입 시각을 넣기 직전에 찍는다** (수정 1회차 C3). S2 는 이 `at` 을 레이턴시의 시작점으로
        // 쓴다 — 루프가 끝난 뒤에 찍으면 그 사이 시간만큼 레이턴시를 과소평가한다. 시계는 injection
        // 순간에 시작해야 한다. (main·renderer 는 같은 머신이라 Date.now 벽시계가 동일 — 스큐 없음.)
        const at = Date.now()
        for (const ch of text) {
          target.webContents.sendInputEvent({ type: 'char', keyCode: ch })
        }
        reply({ ok: true, typed: text.length, at })
        return
      }
      /**
       * 키를 누른다 (수식자 포함) — 입력칸을 비우는 것도 **사람이 하는 걸음**이라 키로 한다.
       * 모르는 수식자는 Electron 이 조용히 무시하므로 아는 것만 통과시킨다.
       *
       * `type` 으로 **누름/뗌을 따로** 보낼 수 있다 (기본은 둘 다 — 기존 호출부 그대로).
       * MRU 홀드(`⌃Tab` 을 쥔 채 `Tab` 을 여러 번)는 누름만 이어 보내야 재현되고, 확정은
       * `Control` **뗌** 하나로 나야 한다 — 붙여 보내면 그 사이 뗌이 홀드를 먼저 끝낸다.
       */
      case 'key': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const keyCode = readString(parsed, 'keyCode')
        if (keyCode === null) throw new Error('keyCode 필요')
        const known = ['shift', 'control', 'alt', 'meta']
        const raw = parsed['modifiers']
        const modifiers = Array.isArray(raw) ? raw.filter((item) => typeof item === 'string' && known.includes(item)) : []
        const type = readString(parsed, 'type')
        const types = type === 'keyDown' || type === 'keyUp' ? [type] : ['keyDown', 'keyUp']
        for (const one of types) target.webContents.sendInputEvent({ type: one === 'keyUp' ? 'keyUp' : 'keyDown', keyCode, modifiers })
        reply({ ok: true, keyCode, modifiers, types, at: Date.now() })
        return
      }
      /** 화면에 그 선택자가 있나 / 무슨 글자를 들고 있나. */
      case 'query': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const selector = readString(parsed, 'selector')
        if (selector === null) throw new Error('selector 필요')
        // 입력칸은 textContent 가 빈 문자열이다 — **화면의 값**을 보려면 value 를 같이 읽어야 한다.
        const found = await target.webContents.executeJavaScript(
          `(() => Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map((el) =>
            'value' in el && typeof el.value === 'string' ? el.value : el.textContent))()`,
          true,
        )
        reply({ ok: true, selector, found, at: Date.now() })
        return
      }
      // Isolated verification only: acts on this control socket's window.
      case 'window-visibility': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const action = readString(parsed, 'action')
        if (action === 'hide') target.hide()
        else if (action === 'minimize') target.minimize()
        // LIFE-471 — 숨긴·최소화한 창을 되살린다(창 복귀 확인 시험). `show` 는 앞으로 가져오며 포커스까지 준다.
        // 제품 빌드에 있어도 의도대로다 — 이 채널은 `CORRAL_CONTROL_SOCKET` 이 설정된 계측 실행에서만 열린다(r3 L-8).
        else if (action === 'restore') target.restore()
        else if (action === 'show') {
          target.show()
          target.focus()
        } else if (action !== 'read') throw new Error('hide/minimize/restore/show/read 필요')
        reply({ ok: true, visible: target.isVisible(), minimized: target.isMinimized(), focused: target.isFocused() })
        return
      }
      /** S5 — 창 크기 변경. 리사이즈→fit→요청→수렴 경로 전체가 진짜로 돈다. */
      case 'resize-window': {
        const width = readNumber(parsed, 'width')
        const height = readNumber(parsed, 'height')
        if (width === null || height === null) throw new Error('width·height 필요')
        handlers.resizeWindow({ width, height })
        reply({ ok: true, width, height, at: Date.now() })
        return
      }
      /**
       * LIFE-373 R23 — **지금 앱이 들고 있는 메뉴**를 그대로 읽는다 (읽기 전용).
       *
       * `⌘W` 를 `before-input-event` 로 가로채면서 "메뉴는 손대지 않았다"를 주장하는데, 그건
       * 소스에 `setApplicationMenu` 가 없다는 사실만으로는 **살아 있는 앱**에 대한 증거가 아니다.
       * `⌘Q`·Edit role 이 그대로인지를 여기서 원본 그대로 찍는다.
       */
      case 'menu-dump': {
        const menu = Menu.getApplicationMenu()
        reply({
          ok: true,
          at: Date.now(),
          menu:
            menu === null
              ? null
              : menu.items.map((item) => ({
                  label: item.label,
                  items: (item.submenu?.items ?? []).map(dumpMenuItem),
                })),
        })
        return
      }
      /** A1 — Electron 클립보드 내용. corral 이 썼는지를 보는 것이라 corral 쪽 관측이 맞다. */
      case 'read-clipboard': {
        reply({ ok: true, text: await handlers.readClipboard(), at: Date.now() })
        return
      }
      /**
       * S1·S2·S3 — **xterm 버퍼 실물**을 렌더러에서 읽는다. 렌더러가 diagnostics 실행에서
       * 노출하는 프로브 훅(window.corralTermProbe)을 부른다 — 기준 S1 이 지정한 대조 대상이
       * "xterm 버퍼 실물(buffer.getLine)" 이라 화면 스크린샷이 아니라 버퍼를 뜬다.
       * herdr 쪽 대조값은 여전히 이 채널이 주지 않는다 (위 'state' 주석의 규칙 그대로).
       */
      case 'term-read': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const result = await target.webContents.executeJavaScript(
          `(() => window.corralTermProbe ? window.corralTermProbe.read() : null)()`,
          true,
        )
        reply({ ok: result !== null, at: Date.now(), term: result })
        return
      }
      /**
       * S4 — 진짜 wheel 이벤트를 터미널 위에 꽂는다. 렌더러의 캡처-단계 wheel 핸들러가
       * 받아 termScroll → stream.scroll(벤더 session.scroll) 한 길로 흐른다. `el.dispatchEvent`
       * 로 실제 WheelEvent 를 만들어 그 경로가 실증되게 한다 (main 핸들러 지름길 아님).
       */
      case 'wheel': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const deltaY = readNumber(parsed, 'deltaY')
        if (deltaY === null) throw new Error('deltaY 필요')
        const dispatched = await target.webContents.executeJavaScript(
          `(() => {
             const host = document.querySelector('.term-host')
             if (!host) return { ok: false, reason: 'no term-host' }
             const screen = host.querySelector('.xterm-screen') ?? host
             const r = screen.getBoundingClientRect()
             const ev = new WheelEvent('wheel', {
               deltaY: ${deltaY}, bubbles: true, cancelable: true,
               clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2),
             })
             host.dispatchEvent(ev)
             return { ok: true }
           })()`,
          true,
        )
        reply({ ok: isRecord(dispatched) && dispatched['ok'] === true, deltaY, at: Date.now(), dispatched })
        return
      }
      /**
       * A5 — mouseReporting TUI 에 마우스 클릭을 전달한다. 진짜 MouseEvent 를 .xterm-screen 에
       * 꽂아 xterm 의 마우스 핸들러가 SGR 시퀀스로 onData 를 발화하게 한다 (wheel 과 같은 결). fx·fy
       * 는 스크린 rect 안 비율. main 지름길이 아니라 렌더러의 실제 입력 경로를 지난다.
       */
      case 'term-click': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const fx = readNumber(parsed, 'fx') ?? 0.5
        const fy = readNumber(parsed, 'fy') ?? 0.5
        const dispatched = await target.webContents.executeJavaScript(
          `(() => {
             const host = document.querySelector('.term-host')
             if (!host) return { ok: false, reason: 'no term-host' }
             const screen = host.querySelector('.xterm-screen') ?? host
             const r = screen.getBoundingClientRect()
             const x = Math.round(r.left + r.width * ${fx})
             const y = Math.round(r.top + r.height * ${fy})
             const opt = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }
             screen.dispatchEvent(new MouseEvent('mousedown', opt))
             screen.dispatchEvent(new MouseEvent('mouseup', opt))
             return { ok: true, x, y }
           })()`,
          true,
        )
        reply({ ok: isRecord(dispatched) && dispatched['ok'] === true, fx, fy, at: Date.now(), dispatched })
        return
      }
      /** S7ⓔ — xterm 이 한 문자열에 매기는 셀 폭. 폭 오라클의 xterm 축. */
      case 'term-cell-width': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const text = readString(parsed, 'text')
        if (text === null) throw new Error('text 필요')
        const width = await target.webContents.executeJavaScript(
          `(() => window.corralTermProbe ? window.corralTermProbe.cellWidth(${JSON.stringify(text)}) : null)()`,
          true,
        )
        reply({ ok: width !== null, width, text, at: Date.now() })
        return
      }
      /**
       * L2 — #5800 우회 직접 관측. DECRQM 질의를 xterm 에 먹이고 그 DECRPM 응답을 그대로 받는다.
       * 프로덕션(재-minify) 빌드에서도 `\x1b[?2026;<value>$y` 가 오면 DECRQM CSI 핸들러가 살아
       * 있다는 증거다 (renderer build.target es2022 우회). 응답 없음이면 우회가 깨진 것이다.
       */
      case 'term-decrqm': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const mode = readNumber(parsed, 'mode') ?? 2026
        const response = await target.webContents.executeJavaScript(
          `(() => window.corralTermProbe ? window.corralTermProbe.decrqm(${mode}) : null)()`,
          true,
        )
        reply({ ok: typeof response === 'string' && response.length > 0, mode, response, at: Date.now() })
        return
      }
      /**
       * C9′ — `getComputedStyle` 실측(색상·치수 대조). `properties` 는 읽을 CSS 속성 이름 목록.
       * 화면 자신의 출력이 아니라 브라우저 엔진이 계산한 값이라 관문 ⑤ 오라클 문제와 무관하다 —
       * 대조 대상(Orca 소스 리터럴)은 이 채널 밖(정적 소스 읽기)에서 따로 구한다.
       */
      case 'computed-style': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const selector = readString(parsed, 'selector')
        if (selector === null) throw new Error('selector 필요')
        const raw = parsed['properties']
        const properties = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
        const values = await target.webContents.executeJavaScript(
          `(() => {
             const el = document.querySelector(${JSON.stringify(selector)})
             if (!el) return null
             const style = getComputedStyle(el)
             const out = {}
             for (const prop of ${JSON.stringify(properties)}) out[prop] = style.getPropertyValue(prop)
             return out
           })()`,
          true,
        )
        reply({ ok: values !== null, selector, values, at: Date.now() })
        return
      }
      /** 치수 실측(C9′ⓑ) — `getBoundingClientRect()`. */
      case 'rect': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const selector = readString(parsed, 'selector')
        if (selector === null) throw new Error('selector 필요')
        const rect = await target.webContents.executeJavaScript(
          `(() => {
             const el = document.querySelector(${JSON.stringify(selector)})
             if (!el) return null
             const r = el.getBoundingClientRect()
             return { width: r.width, height: r.height, top: r.top, left: r.left }
           })()`,
          true,
        )
        reply({ ok: rect !== null, selector, rect, at: Date.now() })
        return
      }
      /**
       * 원 마우스 이벤트 하나를 좌표로 보낸다 — 드래그(mousedown→여러 mousemove→mouseup) 실측용.
       * `click` 은 한 지점을 눌렀다 떼는 것까지 한 걸음이라 리사이즈 드래그처럼 여러 중간 지점을
       * 지나야 하는 동작엔 못 쓴다. `type`(mouseDown/mouseMove/mouseUp)·x·y·button 필요.
       */
      case 'raw-mouse': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const type = readString(parsed, 'type')
        const x = readNumber(parsed, 'x')
        const y = readNumber(parsed, 'y')
        if (type !== 'mouseDown' && type !== 'mouseMove' && type !== 'mouseUp') throw new Error('type 은 mouseDown/mouseMove/mouseUp')
        if (x === null || y === null) throw new Error('x·y 필요')
        const rawButton = readString(parsed, 'button') ?? 'left'
        const button = rawButton === 'right' ? 'right' : rawButton === 'middle' ? 'middle' : 'left'
        if (type === 'mouseMove') target.webContents.sendInputEvent({ type, x, y })
        else target.webContents.sendInputEvent({ type, x, y, button, clickCount: 1 })
        reply({ ok: true, type, x, y, at: Date.now() })
        return
      }
      /**
       * 임의 JS 를 렌더러에서 평가해 결과를 돌려준다 — localStorage 실측(C2·C3 재기동 후 값
       * 확인) 등 전용 cmd 를 매번 늘리기엔 좁은 용도에 쓴다. **판정 대상 자신의 계산값을
       * 읽는 게 아니라 저장소 원값을 그대로 읽는 용도로만 쓴다**(관문 ⑤ — 이 채널로 상태를
       * 조작하지 않는다, 읽기만).
       */
      case 'eval': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        const code = readString(parsed, 'code')
        if (code === null) throw new Error('code 필요')
        const result: unknown = await target.webContents.executeJavaScript(code, true)
        reply({ ok: true, result: result === undefined ? null : result, at: Date.now() })
        return
      }
      /**
       * localStorage 등 DOM 저장소를 디스크에 강제 커밋한다 (C2·C3 재기동-후-유지 실측용).
       * Chromium 의 커밋 타이머를 기다리지 않고 `session.flushStorageData()` 로 즉시 내린다 —
       * 안 그러면 테스트 하네스가 SIGTERM 으로 죽일 때 아직 안 커밋된 값이 사라질 수 있다.
       */
      case 'flush-storage': {
        const target = handlers.window()
        if (target === null) throw new Error('창이 없다')
        target.webContents.session.flushStorageData()
        reply({ ok: true, at: Date.now() })
        return
      }
      /**
       * LIFE-555 A8(U5) — main `Notification.show()` 1회 실측. 설치본에서 알림이 뜨는지(D1 재결정 근거)를 재는 손잡이다.
       * 제어 채널에만 있으므로 평시(측정 소켓 없음) 설치본에는 사용자 표면이 없다. 결과는 `show`·`failed`(오류값) 또는
       * 시한 안에 아무 이벤트도 없었음(`timeout`) — 표시 여부의 최종 판정은 같은 시각 OS 로그·스크린샷과 함께 읽는다.
       */
      case 'notify': {
        const supported = Notification.isSupported()
        const notification = new Notification({ title: readString(parsed, 'title') ?? 'corral', body: readString(parsed, 'body') ?? 'LIFE-555 알림 실측' })
        const timeoutMs = readNumber(parsed, 'timeoutMs') ?? 5000
        const shownAt = Date.now()
        const outcome = await new Promise<{ event: 'show' | 'failed' | 'timeout'; error: string | null }>((resolve) => {
          const timer = setTimeout(() => resolve({ event: 'timeout', error: null }), timeoutMs)
          notification.once('show', () => { clearTimeout(timer); resolve({ event: 'show', error: null }) })
          notification.once('failed', (_event, error) => { clearTimeout(timer); resolve({ event: 'failed', error }) })
          notification.show()
        })
        log('control.notify', { supported, ...outcome, shownAt })
        reply({ ok: true, supported, ...outcome, shownAt, at: Date.now() })
        return
      }
      case 'desktop-notify': {
        const id = readString(parsed, 'id') ?? `control-${Date.now()}`
        handlers.desktopNotify({ id, title: readString(parsed, 'title') ?? 'corral', body: readString(parsed, 'body') ?? 'LIFE-854 알림 시험', sound: 'system', volume: 70 })
        reply({ ok: true, id, at: Date.now() })
        return
      }
      default:
        reply({ ok: false, error: `모르는 cmd: ${cmd ?? '(없음)'}` })
        return
    }
  } catch (error) {
    log('control.failed', { cmd, error: String(error) })
    reply({ ok: false, error: String(error) })
  }
}
