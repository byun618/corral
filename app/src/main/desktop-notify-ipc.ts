// 데스크톱 알림 배선 (LIFE-854) — `main/desktop-notify.ts` 를 창·Electron `Notification`·IPC 에 잇는다. `index.ts` 는 이 함수 한 줄만 부른다.
//
// IPC: 렌더러 → main `corral:desktopNotify`(알림 한 건) · `corral:notifySoundPreview`(미리 듣기) · `corral:openNotificationSettings`(시스템 설정 알림 화면)
//      main → 렌더러 `corral:desktopNotifyEvent`(`show`·`failed`·`click`·`unsupported` — 렌더러가 토스트 대체·pane 이동을 한다).
import { app, ipcMain, Notification, shell, type BrowserWindow } from 'electron'
import { isRecord, readNumber, readString } from '../shared/json.js'
import { NOTIFICATION_SOUND_VALUES, type NotificationSound } from '../shared/terminal-settings.js'
import { createDesktopNotifier, playWithAfplay, type DesktopNotifyRequest } from './desktop-notify.js'

/** 시스템 설정 › 알림 (macOS 13+). corral 항목을 직접 여는 공개 URL 은 없다 — 알림 화면까지만. */
export const NOTIFICATION_SETTINGS_URL = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'

function readSound(value: unknown): NotificationSound | null {
  return NOTIFICATION_SOUND_VALUES.find((sound) => sound === value) ?? null
}

/** 렌더러가 보낸 요청 → 검증된 요청. 모양이 틀리면 null(버린다). */
export function readNotifyRequest(value: unknown): DesktopNotifyRequest | null {
  if (!isRecord(value)) return null
  const id = readString(value, 'id')
  const title = readString(value, 'title')
  const body = readString(value, 'body')
  const sound = readSound(value['sound'])
  const volume = readNumber(value, 'volume')
  if (id === null || title === null || body === null || sound === null || volume === null) return null
  return { id, title, body, sound, volume }
}

/** 창을 앞으로 — 최소화면 되살리고, 숨었으면 보이고, 앱을 활성화한다(G3: Electron 은 누름에서 창을 건드리지 않는다). */
export function revealWindow(target: Pick<BrowserWindow, 'isDestroyed' | 'isMinimized' | 'restore' | 'show' | 'focus'> | null): void {
  if (target === null || target.isDestroyed()) return
  if (target.isMinimized()) target.restore()
  target.show()
  app.focus({ steal: true })
  target.focus()
}

export function registerDesktopNotify(deps: {
  window: () => BrowserWindow | null
  fromOurWindow: (event: Electron.IpcMainEvent) => boolean
  log: (event: string, fields: Record<string, unknown>) => void
}): ReturnType<typeof createDesktopNotifier> {
  const notifier = createDesktopNotifier({
    isSupported: () => Notification.isSupported(),
    create: (options) => new Notification(options),
    reveal: () => revealWindow(deps.window()),
    play: (input) => playWithAfplay({ ...input, log: deps.log }),
    onEvent: (event) => {
      const target = deps.window()
      if (target !== null && !target.isDestroyed()) target.webContents.send('corral:desktopNotifyEvent', event)
    },
    log: deps.log,
  })
  ipcMain.on('corral:desktopNotify', (event, input: unknown) => {
    if (!deps.fromOurWindow(event)) return
    const request = readNotifyRequest(input)
    if (request === null) {
      deps.log('notify.rejected', { reason: 'bad_request' })
      return
    }
    notifier.notify(request)
  })
  ipcMain.on('corral:notifySoundPreview', (event, input: unknown) => {
    if (!deps.fromOurWindow(event) || !isRecord(input)) return
    const sound = readSound(input['sound'])
    const volume = readNumber(input, 'volume')
    if (sound !== null && volume !== null) notifier.preview({ sound, volume })
  })
  // 사건 판정 로그 — 렌더러가 정한 결정을 앱 로그에 한 줄. 알려진 칸만 옮긴다(사용자 내용이 섞여 들어오지 않게).
  ipcMain.on('corral:notifyLog', (event, input: unknown) => {
    if (!deps.fromOurWindow(event) || !isRecord(input)) return
    deps.log('notify.decision', {
      id: readString(input, 'id'),
      kind: readString(input, 'kind'),
      wait: readString(input, 'wait'),
      paneId: readString(input, 'paneId'),
      at: readNumber(input, 'at'),
      decidedAt: readNumber(input, 'decidedAt'),
      decision: readString(input, 'decision'),
    })
  })
  ipcMain.on('corral:openNotificationSettings', (event) => {
    if (!deps.fromOurWindow(event)) return
    void shell.openExternal(NOTIFICATION_SETTINGS_URL).catch((error: unknown) => deps.log('notify.open_settings_failed', { error: String(error) }))
  })
  return notifier
}
