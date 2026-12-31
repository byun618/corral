// 데스크톱 알림의 화면 쪽 (LIFE-854) — 판정(`notify-events.ts`, 순수)을 상태 묶음·장부·설정에 잇고, 결정을 main(OS 알림·소리)·토스트·Dock 배지로 낸다.
//
// # 그림자 장부
// 「끝남」 줄의 재료는 안 읽음 장부와 **같은 `ingest`** 를 `watched: null` 로 돌린 사본이다 — 보고 있던 완료도 세서 「포커스 중 억제」 를 끈 장면(S16)을
// 낼 수 있게. 억제가 켜져 있으면 판정이 진짜 장부(`unread.entries`)에 그 완료가 남았는지 본다 — 받은 함 끝남 줄이 있을 때만 낸다(N2).
//
// # 숨은 창 (N10)
// 판정은 상태 묶음이 올 때마다(IPC 메시지 — 타이머가 아니다) 돌고, 늦은 재료를 기다리는 완료만 상한 시각의 `setTimeout` 하나로 다시 본다.
// `backgroundThrottling` 은 끄지 않는다(전력·다른 렌더러 작업 비용). 근거는 리뷰 r1(claude-r1 낮음 1)의 dev Electron `hide()` 실측뿐이다 —
// 숨긴 창에서 이 한 번짜리 타이머가 상한 뒤 3.1~3.6초(330초 숨긴 뒤에도 3.56초)에 돌았다. **가림·최소화 장면은 재지 않았다** — 설치본 N10 관문이 앱 로그
// 두 시각(`notify.decision.at` → `notify.os show`)으로 잰다. 그 전에는 5초 안이라고 말하지 않는다.
//
// # 누름
// OS 알림(main 이 창을 앞으로)·대체 토스트 둘 다 받은 함 줄 누름과 같은 길 — `clickPlan` → 끝남이면 확인 + `revealPane`/그 worktree 활성.
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { DesktopNotifyEvent } from '../../../shared/desktop-notify.js'
import { livePaneIdsOf } from '../../../shared/sidebar-agents.js'
import { clickPlan } from '../inbox-model.js'
import { agentPhoneDecisionOf, badgeCountOf, decisionLogOf, EMPTY_NOTIFY_MODELS, notifyInputOf, notifyRequestOf, notifyTick, phoneDecisionOf, shadowStep, TEST_NOTIFY_ID_PREFIX, TEST_NOTIFY_TEXT, UNKNOWN_NOTIFY_TEXT, type NotifyEvent, type NotifyModels, type NotifyState } from '../notify-events.js'
import { getSettings, useSettings } from '../settings-store.js'
import { EMPTY_UNREAD, type UnreadModel } from '../unread.js'
import type { UnreadLedger } from './useUnread.js'

/** 누름을 되돌릴 사건 — 이만큼만 기억한다(main 이 잡아 두는 알림 수 `RETAIN_LIMIT` 과 같은 결). */
const SENT_LIMIT = 50
/** 대체 토스트 수명 — 쌓여도 sonner 가 3개까지만 보인다(N4③). */
export const FALLBACK_TOAST_MS = 10_000

// 마지막 OS 알림 결과 — 설정의 macOS 안내가 「마지막 알림이 실패했다」 를 보인다(N9②). 권한 조회값이 아니다(G6).
type LastOutcome = { event: 'show' | 'failed' | 'unsupported'; error: string | null; at: number } | null
let lastOutcome: LastOutcome = null
const outcomeListeners = new Set<() => void>()
function setLastOutcome(next: LastOutcome): void {
  lastOutcome = next
  for (const listener of outcomeListeners) listener()
}
export function useLastNotifyOutcome(): LastOutcome {
  return useSyncExternalStore(
    (listener) => {
      outcomeListeners.add(listener)
      return () => outcomeListeners.delete(listener)
    },
    () => lastOutcome,
  )
}

export function useDesktopNotify(input: {
  /** 판정이 읽는 칸 — 받은 함 분류 입력 + 에이전트 대화(CORR-75 — 폰만). */
  state: NotifyState | null
  unread: Pick<UnreadLedger, 'entries' | 'watching' | 'acknowledgePane'>
  /** 받은 함 줄 수(`useInbox().count`) — Dock 배지. */
  inboxCount: number
  revealPane: (paneId: string) => void
  activateWorktree: (target: { repoRoot: string; worktreePath: string }) => void
}): void {
  const settings = useSettings()
  const { state } = input
  const shadow = useRef<UnreadModel>(EMPTY_UNREAD)
  // 그림자 장부 — 상태 묶음마다 한 번(같은 묶음을 두 번 넣지 않는다).
  const shadowed = useMemo(() => {
    if (state === null) return shadow.current
    shadow.current = shadowStep(shadow.current, state)
    return shadow.current
  }, [state])

  const models = useRef<NotifyModels>(EMPTY_NOTIFY_MODELS)
  const sent = useRef(new Map<string, NotifyEvent | null>())
  const latest = useRef({ ...input, settings, shadowed })
  latest.current = { ...input, settings, shadowed }

  const surface = useCallback((event: NotifyEvent) => {
    const map = sent.current
    map.set(event.id, event)
    while (map.size > SENT_LIMIT) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
    window.corral.desktopNotify(notifyRequestOf({ event, settings: latest.current.settings }))
  }, [])

  const run = useCallback(() => {
    const current = latest.current
    if (current.state === null) return null
    const now = Date.now()
    const result = notifyTick(models.current, notifyInputOf({ now, state: current.state, shadow: current.shadowed, ledger: current.unread.entries, watching: current.unread.watching, settings: current.settings }))
    models.current = result.models
    for (const decision of result.decisions) {
      window.corral.notifyLog(decisionLogOf({ decision, now }))
      // 폰 통로(LIFE-855) — 억제한 결정도 사유와 함께 넘긴다. 폰이 따를 사유는 main 이 고른다(판정은 여기 한 번).
      window.corral.phoneNotify(phoneDecisionOf(decision))
      if (decision.outcome.kind === 'surface') surface(decision.event)
    }
    // 개인 에이전트 대화(CORR-75 — 게이트 ⓪ D6 A) — 폰 통로로만. 데스크톱 요청·결정 로그·대체 토스트로 내지 않는다(같은 IPC 한 통로 — 새 채널 없음).
    for (const decision of result.agentDecisions) window.corral.phoneNotify(agentPhoneDecisionOf(decision))
    // 다음 판정 시각 — 레포 대기 중 완료 상한 · 에이전트 막힘 유예 끝(A14 — 새 상태가 안 와도 그때 다시 판정).
    return result.deadline
  }, [surface])

  // 상태·장부·보기·설정이 바뀔 때마다 판정, 대기 중 완료가 있으면 가장 이른 상한 시각에 다시 — 상태가 그사이 안 와도 끝나게.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const schedule = useCallback((deadline: number | null) => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = deadline === null ? null : setTimeout(() => schedule(run()), Math.max(0, deadline - Date.now()))
  }, [run])
  useEffect(() => {
    schedule(run())
  }, [run, schedule, shadowed, input.unread.entries, input.unread.watching, settings])
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  // 누름 — OS 알림·토스트 공통.
  const go = useCallback((id: string) => {
    toast.dismiss(id)
    const event = sent.current.get(id)
    const current = latest.current
    if (event === undefined || event === null || current.state === null) return
    const repos = current.state.repos
    const plan = clickPlan({ row: event.row, livePaneIds: livePaneIdsOf(repos), worktreePaths: new Set(repos.flatMap((repo) => repo.worktrees.map((worktree) => worktree.path))) })
    if (plan.acknowledge !== null) current.unread.acknowledgePane(plan.acknowledge)
    if (plan.kind === 'reveal') current.revealPane(plan.paneId)
    if (plan.kind === 'activate') current.activateWorktree({ repoRoot: plan.repoRoot, worktreePath: plan.worktreePath })
  }, [])

  useEffect(
    () =>
      window.corral.onDesktopNotifyEvent((event: DesktopNotifyEvent) => {
        switch (event.event) {
          case 'show':
            setLastOutcome({ event: 'show', error: null, at: Date.now() })
            return
          case 'click':
            go(event.id)
            return
          case 'failed':
          case 'unsupported': {
            setLastOutcome({ event: event.event, error: event.event === 'failed' ? event.error : null, at: Date.now() })
            // 대체 토스트 — OS 알림을 못 냈다. 같은 사건은 같은 토스트 하나(id).
            // 테스트 문구는 `test:` id 만, 보낸 기록이 없는 그 밖의 id 는 일반 문구(이동 없음 — 리뷰 r2 V).
            const entry = sent.current.get(event.id)
            const known = entry === undefined || entry === null ? null : entry
            const text = known !== null ? notifyRequestOf({ event: known, settings: latest.current.settings }) : event.id.startsWith(TEST_NOTIFY_ID_PREFIX) ? TEST_NOTIFY_TEXT : UNKNOWN_NOTIFY_TEXT
            toast(text.title, { id: event.id, description: text.body, duration: FALLBACK_TOAST_MS, action: known === null ? undefined : { label: '열기', onClick: () => go(event.id) } })
            return
          }
        }
      }),
    [go],
  )

  // Dock 배지 = 받은 함 줄 수(N6). 반환값을 성공 판정으로 쓰지 않는다(G5).
  const badge = badgeCountOf({ count: input.inboxCount, settings })
  useEffect(() => {
    const done = badge === null ? navigator.clearAppBadge?.() : navigator.setAppBadge?.(badge)
    void done?.catch(() => undefined)
  }, [badge])

}

/** 테스트 알림 (Q5) — 토글·쿨다운·포커스 억제를 지나지 않고 늘 보낸다. 지금 알림음으로. 실패면 위 대체 토스트(테스트 문구). */
export function sendTestNotification(): void {
  const settings = getSettings()
  window.corral.desktopNotify({ id: `${TEST_NOTIFY_ID_PREFIX}${Date.now()}`, title: TEST_NOTIFY_TEXT.title, body: TEST_NOTIFY_TEXT.body, sound: settings.notifySound, volume: settings.notifySoundVolume })
}
