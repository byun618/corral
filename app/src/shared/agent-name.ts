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
const isControl = (code: number): boolean => code < 0x20 || (code >= 0x7f && code <= 0x9f)
/** 서식 문자(유니코드 Cf — 제로폭·방향 덮어쓰기 등, CORR-56 F6) — 보이지 않거나 글자 순서를 뒤집어 같은 이름처럼 보이게 한다. */
const FORMAT_CHAR = /\p{Cf}/u

export type AgentNameCheck = { ok: true; name: string } | { ok: false; message: string }

/** 이름 검증 — NFC 정규화 뒤 앞뒤 공백을 떼고 1..40자, 제어 문자·서식 문자 없음(F6). 중복 검사는 목록을 아는 쪽(main)이 한다. */
export function checkAgentName(value: unknown): AgentNameCheck {
  if (typeof value !== 'string') return { ok: false, message: '이름이 문자열이 아니다' }
  const name = value.normalize('NFC').trim()
  if (name.length === 0) return { ok: false, message: '이름이 비었다' }
  if ([...name].length > AGENT_NAME_MAX) return { ok: false, message: `이름은 ${AGENT_NAME_MAX}자까지다` }
  if ([...name].some((char) => isControl(char.codePointAt(0) ?? 0))) return { ok: false, message: '이름에 제어 문자가 있다' }
  if (FORMAT_CHAR.test(name)) return { ok: false, message: '이름에 보이지 않는 서식 문자가 있다' }
  return { ok: true, name }
}

/** 화면 이름 — `agent.json` 이름(검증을 통과한 것) → 기본이면 「기본 개인 에이전트」 → id. */
export function agentDisplayName(input: { agentId: string; name: string | null | undefined }): string {
  if (typeof input.name === 'string' && input.name.length > 0) return input.name
  return input.agentId === DEFAULT_AGENT_ID ? DEFAULT_AGENT_LABEL : input.agentId
}
