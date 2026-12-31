// 폰에서 열기 배선의 가짜 — 열기를 받지 않는 맥(옛 맥과 같은 화면, S1). 열기를 보지 않는 화면 시험이 `vi.mock('../src/runtime/open', () => import('./open-off'))` 로 꽂는다.
import type { OpenSnapshot } from '../src/core/open'

const off: OpenSnapshot = { supported: false, pending: null, last: null, opened: [] }

export const openStore = { request: () => null, consume: () => {}, dismiss: () => {} }
export const useOpen = (): OpenSnapshot => off
export const useOpenScreen = (): void => {}
