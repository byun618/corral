// 개인 에이전트 id·이름 규칙 (CORR-56 D2·D3) — main(목록·만들기·검증)과 렌더러(행 이름)가 같은 규칙을 쓴다.
//
// id = 집 폴더 이름. 형식 `^[a-z0-9]+(-[a-z0-9]+)*$`, 1..32자. `default` 는 기본 에이전트 자리(예약). 만든 뒤 바뀌지 않는다.
// 이름 = `agent.json` 의 `name` 칸(화면 이름). 앞뒤 공백을 뗀 1..40자, 제어 문자 없음.
// 화면 표시 = 이름 → 없으면 `default` 는 「기본 개인 에이전트」, 그 밖은 id.

/** 기본 에이전트 id — 폴더가 없어도 목록 맨 앞이다(CORR-46 그대로). */
export const DEFAULT_AGENT_ID = 'default'

/** 이름이 없을 때 기본 에이전트의 화면 이름(CORR-47 C7 — 맨 「기본」 은 다른 칩과 겹친다). */
export const DEFAULT_AGENT_LABEL = '기본 개인 에이전트'

export const AGENT_ID_MAX = 32
export const AGENT_NAME_MAX = 40

const AGENT_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** id 형식에 맞나 — 경로 조립 전에 본다(`..`·`/`·대문자·빈 값·33자 이상은 아니다). */
export function isAgentId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= AGENT_ID_MAX && AGENT_ID_PATTERN.test(value)
}

// 제어 문자(C0·DEL·C1) — 정규식 리터럴 대신 코드 포인트로 본다(lint no-control-regex).
// 줄·문단 구분자(U+2028·U+2029)도 같이 막는다 — 행에서 줄바꿈으로 그려진다(F15).
const isControl = (code: number): boolean => code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
/** 방향 제어 문자(CORR-56 F11) — 글자 순서를 뒤집어 다른 이름처럼 보이게 한다. ZWJ·ZWNJ·이형 선택자는 이모지·문자 시퀀스에 쓰여 허용한다. */
const BIDI_CONTROL = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u
/** 보이는 글자 — 공백·서식(Cf)·결합 표지·채움 문자(한글 채움·점자 빈칸) 밖의 글자. 이름에 하나 이상 있어야 한다(F11). */
const VISIBLE_CHAR = /[^\s\p{Z}\p{Cf}\p{Mn}\p{Me}\u115F\u1160\u3164\uFFA0\u2800]/u
/** 중복 비교에서 지우는 글자 — 서식(Cf)·채움 문자. 저장 이름에는 남는다(이모지 ZWJ 허용과 양립 — F15). */
const INVISIBLE_FOR_KEY = /[\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]/gu

export type AgentNameCheck = { ok: true; name: string } | { ok: false; message: string }

/**
 * 이름 검증 — NFC 정규화 뒤 앞뒤 공백을 떼고 1..40자, 제어 문자·방향 제어 문자 없음, 보이는 글자 하나 이상(F11 — F6 대체).
 * 중복 검사는 목록을 아는 쪽(main)이 한다.
 */
export function checkAgentName(value: unknown): AgentNameCheck {
  if (typeof value !== 'string') return { ok: false, message: '이름이 문자열이 아니다' }
  const name = value.normalize('NFC').trim()
  if (name.length === 0) return { ok: false, message: '이름이 비었다' }
  if ([...name].length > AGENT_NAME_MAX) return { ok: false, message: `이름은 ${AGENT_NAME_MAX}자까지다` }
  if ([...name].some((char) => isControl(char.codePointAt(0) ?? 0))) return { ok: false, message: '이름에 제어 문자가 있다' }
  if (BIDI_CONTROL.test(name)) return { ok: false, message: '이름에 글자 방향을 바꾸는 문자가 있다' }
  if (!VISIBLE_CHAR.test(name)) return { ok: false, message: '이름에 보이는 글자가 없다' }
  return { ok: true, name }
}

/** 이름 중복 비교 키(F15) — NFC + 대소문자 접기 + 서식·채움 문자 제거. `Bee` 와 ZWSP·WJ 를 끼운 `Bee` 는 같은 키다. */
export function agentNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase().replace(INVISIBLE_FOR_KEY, '')
}

/** 화면 이름 — `agent.json` 이름(검증을 통과한 것) → 기본이면 「기본 개인 에이전트」 → id. */
export function agentDisplayName(input: { agentId: string; name: string | null | undefined }): string {
  if (typeof input.name === 'string' && input.name.length > 0) return input.name
  return input.agentId === DEFAULT_AGENT_ID ? DEFAULT_AGENT_LABEL : input.agentId
}
