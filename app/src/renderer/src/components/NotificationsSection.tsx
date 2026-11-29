// 설정 › 인터페이스 › 알림 (LIFE-854 범위 6) — 기존 `SettingsRow`·`SettingsSwitch` 패턴. 값은 `settings.json` 의 `notify*` 칸.
// 판정이 읽는 칸(전체·작업 완료·입력 필요·포커스 중 억제)은 `notify-events.ts`, 소리·배지는 `useDesktopNotify.ts`·main `desktop-notify.ts`.
// macOS 안내는 권한 조회값으로 「권한 없음」 을 단정하지 않는다(U6′ 사실 2·G6) — 시스템 설정 열기 · 화면 공유 중 알림 설정 안내 · 마지막 알림 실패 사실만.
import { NOTIFICATION_SOUND_VALUES, SETTINGS_RANGES, type NotificationSound, type Settings } from '../../../shared/terminal-settings.js'
import { sendTestNotification, useLastNotifyOutcome } from '../hooks/useDesktopNotify.js'
import { updateSettings, useSettings } from '../settings-store.js'
import { SettingsNumberField, SettingsRow, SettingsSegmented, SettingsSubsectionHeader, SettingsSwitch } from './SettingsControls.js'

export const NOTIFICATION_SOUND_LABEL: Record<NotificationSound, string> = {
  system: 'OS 기본',
  none: '없음',
  glass: 'Glass',
  tink: 'Tink',
  pop: 'Pop',
  hero: 'Hero',
}

/** macOS 안내 문구 (N9②) — 상태를 감지하지 않는 정적 안내(G7). */
export const NOTIFY_MACOS_GUIDE = {
  settings: 'corral 알림이 보이지 않으면 시스템 설정 › 알림 › corral 에서 알림 허용과 배너 스타일을 확인하세요.',
  screenShare: '「디스플레이를 미러링하거나 공유할 때」 알림을 끄도록 되어 있으면, 화면을 공유하는 동안(외부 디스플레이 드라이버가 공유로 보일 때 포함) 모든 앱의 배너가 막힙니다.',
  builtinSound: '내장 알림음(Glass·Tink·Pop·Hero)은 앱이 직접 재생해서, 방해 금지 모드나 화면 공유 중 알림 끔이 배너를 막아도 소리는 납니다. OS 기본음은 OS 가 배너와 함께 막습니다.',
  lastFailed: '마지막 알림을 OS 가 거절했습니다 — 앱 안 알림으로 대신 보였습니다.',
  lastUnsupported: '이 환경에서는 OS 알림을 쓸 수 없습니다 — 앱 안 알림으로 대신 보였습니다.',
} as const

function ToggleRow({ id, label, description, checked, disabled, patch }: { id: string; label: string; description: string; checked: boolean; disabled?: boolean; patch: (next: boolean) => Partial<Settings> }): React.JSX.Element {
  return (
    <div data-settings-notify-row={id}>
      <SettingsRow label={label} description={description} control={<SettingsSwitch checked={checked} label={label} disabled={disabled} onChange={(next) => void updateSettings(patch(next))} />} />
    </div>
  )
}

export function NotificationsSection(): React.JSX.Element {
  const settings = useSettings()
  const last = useLastNotifyOutcome()
  const off = !settings.notifyEnabled
  const range = SETTINGS_RANGES.notifySoundVolume
  return (
    <>
      <section className="settings-appearance-block" data-settings-block="notify-events">
        <SettingsSubsectionHeader title="데스크톱 알림" />
        <div className="settings-indent settings-rows">
          <ToggleRow id="enabled" label="알림" description="에이전트가 끝나거나 나를 기다리면 OS 알림·알림음·Dock 배지로 알립니다. 꺼도 받은 함은 그대로입니다." checked={settings.notifyEnabled} patch={(next) => ({ notifyEnabled: next })} />
          <ToggleRow id="task-complete" label="작업 완료" description="에이전트 턴이 완료·실패·중단으로 끝나면 알립니다. 워커의 완료는 알리지 않습니다." checked={settings.notifyTaskComplete} disabled={off} patch={(next) => ({ notifyTaskComplete: next })} />
          <ToggleRow id="input-needed" label="입력 필요" description="질문·권한 승인·로그인·신뢰 확인 등 나를 기다리면 알립니다(워커 포함)." checked={settings.notifyInputNeeded} disabled={off} patch={(next) => ({ notifyInputNeeded: next })} />
          <ToggleRow id="suppress-focused" label="보고 있는 pane 은 알리지 않음" description="창이 앞에 있고 그 pane 을 보고 있으면 알리지 않습니다." checked={settings.notifySuppressWhenFocused} disabled={off} patch={(next) => ({ notifySuppressWhenFocused: next })} />
          <ToggleRow id="dock-badge" label="Dock 배지" description="받은 함 줄 수를 Dock 아이콘에 표시합니다." checked={settings.notifyDockBadge} disabled={off} patch={(next) => ({ notifyDockBadge: next })} />
        </div>
      </section>
      <section className="settings-appearance-block" data-settings-block="notify-sound">
        <SettingsSubsectionHeader title="알림음" />
        <div className="settings-indent settings-rows">
          <div data-settings-notify-row="sound">
            <SettingsRow
              label="알림음"
              description="OS 기본은 시스템 알림음, 그 밖은 앱이 직접 재생합니다(음량 적용)."
              control={<SettingsSegmented label="알림음" value={settings.notifySound} options={NOTIFICATION_SOUND_VALUES.map((value) => ({ value, label: NOTIFICATION_SOUND_LABEL[value] }))} onChange={(next) => void updateSettings({ notifySound: next })} />}
            />
          </div>
          <div data-settings-notify-row="volume">
            <SettingsRow
              label="음량"
              description="내장음(Glass·Tink·Pop·Hero)에 걸립니다. OS 기본음은 OS 가 정한 음량이고, OS 알림을 못 띄워 앱 안 알림으로 대신할 때 앱이 대신 재생하는 소리에는 이 음량이 걸립니다. 없음은 소리가 나지 않습니다."
              control={
                <span className="statusbar-settings-control">
                  <SettingsNumberField field="notify-volume" label="음량" value={settings.notifySoundVolume} min={range.min} max={range.max} step={range.step} integer={range.integer} suffix="%" width="sm" onCommit={(next) => updateSettings({ notifySoundVolume: next })} />
                  <button type="button" className="settings-ghostty-import" data-notify-preview disabled={settings.notifySound === 'system' || settings.notifySound === 'none'} onClick={() => window.corral.notifySoundPreview({ sound: settings.notifySound, volume: settings.notifySoundVolume })}>미리 듣기</button>
                </span>
              }
            />
          </div>
        </div>
      </section>
      <section className="settings-appearance-block" data-settings-block="notify-macos">
        <SettingsSubsectionHeader
          title="macOS"
          action={<button type="button" className="settings-ghostty-import" data-notify-test onClick={() => sendTestNotification()}>테스트 알림</button>}
        />
        <div className="settings-indent settings-rows">
          <div data-settings-notify-row="macos">
            <SettingsRow
              label="시스템 알림 설정"
              description={
                <>
                  {NOTIFY_MACOS_GUIDE.settings} {NOTIFY_MACOS_GUIDE.screenShare} {NOTIFY_MACOS_GUIDE.builtinSound}
                  {last !== null && last.event !== 'show' ? <span data-notify-last-failed={last.event}> {last.event === 'failed' ? NOTIFY_MACOS_GUIDE.lastFailed : NOTIFY_MACOS_GUIDE.lastUnsupported}</span> : null}
                </>
              }
              control={<button type="button" className="settings-ghostty-import" data-notify-open-settings onClick={() => window.corral.openNotificationSettings()}>시스템 설정 열기</button>}
            />
          </div>
        </div>
      </section>
    </>
  )
}
