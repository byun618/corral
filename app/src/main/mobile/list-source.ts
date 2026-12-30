// main 의 폰 목록 공급(`MobileService.listSource`) — 렌더러에 낸 마지막 상태 + 사이드바 정렬 설정(ui-prefs).
// index.ts 의 식을 그대로 옮겨 시험이 같은 경로를 부를 수 있게 했다(CORR-72 C5② — 이 경로는 ui-prefs 를 읽기만 한다).
import type { UiPrefsStore } from '../ui-prefs.js'
import type { ListInput, ListState } from './list.js'

/** 상태를 아직 못 냈으면 null(폰은 「아직 못 읽음」 으로 기다린다). ui-prefs 저장소가 없으면 prefs null. */
export function mobileListSource(input: { state: ListState | null; uiPrefs: UiPrefsStore | null }): ListInput | null {
  return input.state === null ? null : { state: input.state, prefs: input.uiPrefs?.get() ?? null }
}
