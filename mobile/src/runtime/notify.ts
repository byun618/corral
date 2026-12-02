// 폰 알림 런타임 (LIFE-855) — `core/notify.ts` 를 expo-notifications 에 잇는다: 채널 네 개 · 권한 · 로컬 알림 띄우기 · 누름 → 화면.
// 판단(내용·채널·다시 보내기·경로·권한 다음 행동)은 전부 core 순수 함수다. 여기는 그 결과를 OS 에 건넨다.
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useEffect, useSyncExternalStore } from 'react'
import { Platform } from 'react-native'
import { NOTIFY_CHANNELS, NotifyStore, permissionStep, routeOf, type NotifyContent, type NotifySnapshot } from '../core/notify'
import { connection, connectionLog, useConnection } from './connection'
import { notifyFile } from './phone-store'

// 앱이 앞에 있어도 알림을 보인다 — 소리는 채널이 정한다.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
})

let channelsReady: Promise<void> | null = null
/** 채널 네 개(소리 × 배지) — 만든 뒤 소리는 바뀌지 않으므로 설정은 채널을 고르는 것으로 건다. 여러 번 불러도 한 번. */
function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve()
  channelsReady ??= Promise.all(
    NOTIFY_CHANNELS.map((channel) =>
      Notifications.setNotificationChannelAsync(channel.id, {
        name: channel.name,
        importance: Notifications.AndroidImportance.HIGH,
        sound: channel.sound ? 'default' : null,
        enableVibrate: channel.sound,
        showBadge: channel.badge,
      }),
    ),
  ).then(() => undefined)
  return channelsReady
}

function present(content: NotifyContent): void {
  void ensureChannels()
    .then(() => Notifications.scheduleNotificationAsync({ content: { title: content.title, body: content.body, data: content.data }, trigger: { channelId: content.channelId } }))
    .catch((error: unknown) => connectionLog.add('notify_present_failed', { error: error instanceof Error ? error.name : 'unknown' }))
}

export const notifyStore = new NotifyStore({ connection, file: notifyFile, presenter: { present } })

export function useNotify(): NotifySnapshot {
  return useSyncExternalStore(notifyStore.subscribe, notifyStore.getSnapshot)
}

type PermissionView = 'granted' | 'denied' | 'unknown'
let permission: PermissionView = 'unknown'
const permissionListeners = new Set<() => void>()
function setPermission(next: PermissionView): void {
  permission = next
  for (const listener of permissionListeners) listener()
}

export function usePermission(): PermissionView {
  return useSyncExternalStore(
    (listener) => {
      permissionListeners.add(listener)
      return () => permissionListeners.delete(listener)
    },
    () => permission,
  )
}

/** 권한 — 한 번만 묻는다. 거절이면 설정 화면에 안내 한 줄(다시 묻지 않는다). */
export async function ensurePermission(): Promise<void> {
  try {
    await ensureChannels()
    const status = await Notifications.getPermissionsAsync()
    const step = permissionStep({ status, asked: notifyStore.permissionAsked() })
    if (step !== 'ask') return setPermission(step)
    notifyStore.markPermissionAsked()
    const answered = await Notifications.requestPermissionsAsync()
    setPermission(answered.granted ? 'granted' : 'denied')
  } catch (error) {
    connectionLog.add('notify_permission_failed', { error: error instanceof Error ? error.name : 'unknown' })
  }
}

/**
 * 누름 → 화면 — 세 진입이 같은 `routeOf` 를 쓴다: 앱 살아 있음·백그라운드(응답 리스너) · 콜드 스타트(마지막 응답 조회).
 * 같은 응답을 두 번 따라가지 않는다(콜드 스타트 응답이 리스너로도 올 수 있다). 페어링·채널 사라짐은 루트 가드·채널 화면이 그대로 처리한다.
 */
const followed = new Set<string>()
export function useNotificationRouting(): void {
  const router = useRouter()
  useEffect(() => {
    const follow = (response: Notifications.NotificationResponse | null): void => {
      if (response === null) return
      const key = response.notification.request.identifier
      if (followed.has(key)) return
      followed.add(key)
      const route = routeOf(response.notification.request.content.data)
      if (route !== null) router.push(route)
    }
    follow(Notifications.getLastNotificationResponse())
    const subscription = Notifications.addNotificationResponseReceivedListener(follow)
    return () => subscription.remove()
  }, [router])
}

/** 루트 레이아웃 하나 — 누름 → 화면 · 페어링된 연결이 처음 확인되면 권한을 (한 번만) 묻는다. */
export function useNotifySetup(): void {
  useNotificationRouting()
  const connected = useConnection().conn.kind === 'connected'
  useEffect(() => {
    if (connected) void ensurePermission()
  }, [connected])
}
