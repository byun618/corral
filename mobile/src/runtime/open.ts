// 폰에서 열기 배선 (CORR-74) — 연결 관리자 위에 열기 요청 하나. React 구독 훅 + 화면 포커스(H7 「떠남」) 신호.
import { useFocusEffect } from 'expo-router'
import { useCallback, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { createTimerClock } from '../core/clock'
import { OpenStore, type OpenSnapshot } from '../core/open'
import { connection, connectionLog } from './connection'

export const openStore = new OpenStore({ connection, now: () => Date.now(), timer: createTimerClock(), log: connectionLog })

// 앱이 배경으로 가면 결과가 와도 화면을 옮기지 않는다(S9).
openStore.setActive(AppState.currentState !== 'background')
AppState.addEventListener('change', (state) => openStore.setActive(state === 'active'))

export function useOpen(): OpenSnapshot {
  return useSyncExternalStore(openStore.subscribe, openStore.getSnapshot)
}

/** 이 화면이 포커스를 가진 동안 요청 출처 `origin` 의 「머묾」 — 포커스를 잃으면(뒤로·다른 대화·홈) 떠남이다. */
export function useOpenScreen(origin: string): void {
  useFocusEffect(
    useCallback(() => {
      openStore.enter(origin)
      return () => openStore.leave(origin)
    }, [origin]),
  )
}
