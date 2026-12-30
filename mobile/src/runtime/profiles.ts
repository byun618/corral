// 고른 프로필·레포 그룹 접힘 배선 (CORR-72) — 폰 장부(`profiles.json`)에만 기억한다. 맥에는 아무것도 보내지 않는다. React 구독 훅.
import { useSyncExternalStore } from 'react'
import { ProfileMemory } from '../core/profiles'
import { profileFile } from './phone-store'

export const profileMemory = new ProfileMemory({ store: profileFile, now: () => Date.now() })

export function useProfileVersion(): number {
  return useSyncExternalStore(profileMemory.subscribe, profileMemory.getVersion)
}
