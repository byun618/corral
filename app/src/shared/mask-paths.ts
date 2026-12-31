// 폰에 보내는 글의 경로 가림·한 줄 자르기 (LIFE-580 J8 — CORR-75 에서 `main/mobile/list.ts` 에서 옮김). 순수 함수만 둔다(node·electron 없음).
// 폰 목록(`main/mobile/list.ts`·`agents.ts`)과 렌더러 폰 알림 판정(`renderer/src/notify-events.ts` — 에이전트 사건 제목)이 같은 함수를 쓴다 —
// 알림 제목이 그 순간 폰 목록의 대화 제목과 같은 문자열이 되게(CORR-75 H4).

/** 제목 표시 길이 상한 — 행 수가 아니라 글자만 자른다(J8 「조용히 자르지 않는다」 는 행 이야기다). */
export const TITLE_MAX = 120

export function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/**
 * 경로 가림(R1-A3 ② → R4-A1). 경계를 열거하지 않는다 — 계약은 하나다: **결과 글에 홈 아래 절대경로(퍼센트 인코딩 모양 포함)가 남지 않는다.**
 * ① 퍼센트 디코딩 — 유효한 `%XX` 만, 바뀌지 않을 때까지(8중 인코딩까지). 한 덩어리가 UTF-8 로 안 풀리면 그 안의 ASCII 바이트만 푼다.
 *    8회 안에 고정점에 닿지 못하면(9중 이상) 글 전체를 `…` 로 바꾼다 — fail-closed(R5-A1).
 * ② 홈 문자열이 나오는 **모든 위치** — 앞 글자는 보지 않는다(`-I/Users/me`·`//Users/me`·`file://localhost/Users/me` 모두). 뒤 경계만 본다:
 *    글 끝·`/`·홈 이름에 이어질 수 없는 글자. 이름에 이어지는 글자 = 영숫자 `_` `-` — 그래서 `/Users/meow`·`/Users/me2`·`/Users/me-old` 는
 *    다른 홈으로 남는다. `.` 은 경계로 본다(`/Users/me.bak` → `~.bak` 과잉 가림) — `.` 다음 글자로 다른 이름을 짐작하면 `/Users/me.file://…` 처럼
 *    문장 끝 점 뒤에 글이 붙은 홈이 샌다(불변식 시험이 찾은 모양).
 * ③ 그 pane 의 worktree 안이면 worktree 상대(`src/a.ts`, 자신은 `.`), 그 밖의 홈 아래면 `~`.
 * ④ 과잉 가림은 허용한다(`/x/Users/me/a` → `/x~/a`, `file:///Users/me/a` → `file://~/a`) — 정보 손실일 뿐 노출이 아니다.
 * 범위 밖: Windows 모양(`C:\Users\me`) — 데스크톱 macOS POSIX 경로가 계약이다.
 */
const ROOT_AFTER = String.raw`(?![A-Za-z0-9_-])`
const PERCENT_RUN = /(?:%[0-9A-Fa-f]{2})+/g
const DECODE_ROUNDS = 8

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function decodeRun(run: string): string {
  try {
    return decodeURIComponent(run)
  } catch {
    // UTF-8 로 안 풀리는 덩어리(`%FF%2F`) — ASCII 바이트만 푼다. 그래야 `%FF%2FUsers…` 의 `%2F` 가 숨지 못한다.
    return run.replace(/%([0-7][0-9A-Fa-f])/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  }
}

/**
 * 퍼센트 디코딩을 고정점까지 — 최대 `DECODE_ROUNDS` 번 풀고 한 번 더 확인한다(8중 인코딩까지 고정점에 닿는다).
 * 그 안에 고정점에 닿지 못하면 `complete: false` 다(R5-A1 — 그 글은 아직 인코딩된 홈을 품을 수 있다).
 */
function decodeToFixpoint(text: string): { text: string; complete: boolean } {
  let out = text
  for (let round = 0; round <= DECODE_ROUNDS; round += 1) {
    const next = out.replace(PERCENT_RUN, decodeRun)
    if (next === out) return { text: out, complete: true }
    out = next
  }
  return { text: out, complete: false }
}

export function percentDecode(text: string): string {
  return decodeToFixpoint(text).text
}

/** 디코딩이 고정점에 닿지 못한 글 전체를 대신하는 표시(R5-A1, fail-closed) — 원문·부분 디코딩 결과 어느 것도 싣지 않는다. */
export const MASKED_UNDECODABLE = '…'

export function maskPaths(input: { text: string; worktree: string | null; home: string }): string {
  const home = input.home.replace(/\/+$/, '')
  const worktree = input.worktree === null ? '' : input.worktree.replace(/\/+$/, '')
  const decoded = decodeToFixpoint(input.text)
  // 9중 이상 인코딩 — 남은 `%XX` 안에 홈이 숨을 수 있어 글 전체를 가린다(main 비용 상한은 유지).
  if (!decoded.complete && home !== '') return MASKED_UNDECODABLE
  let out = decoded.text
  // worktree 가 홈 자체면 상대경로로 바꾸지 않는다(홈 전체가 `.` 이 되면 `~` 보다 덜 알려 준다).
  if (worktree !== '' && worktree !== home) {
    const root = escapeRegExp(worktree)
    out = out.replace(new RegExp(`${root}/(?=[^\\s])`, 'g'), '')
    out = out.replace(new RegExp(`${root}${ROOT_AFTER}`, 'g'), '.')
  }
  if (home !== '') out = out.replace(new RegExp(`${escapeRegExp(home)}${ROOT_AFTER}`, 'g'), '~')
  return out
}
