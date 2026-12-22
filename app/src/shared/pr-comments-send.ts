// PR 미해소 줄 코멘트를 에이전트에게 보내기 (CORR-40) — 렌더러가 쓰는 순수 함수(고르기·본문). 보내기 자체는 diff 메모 장치(LIFE-832)를 그대로 쓴다.
//
// · 대상(I1) = 줄 코멘트 **스레드** 중 `resolved=false`(outdated 포함). 리뷰 본문·일반 코멘트는 「해소」 상태가 없어 대상이 아니다. 고르는 단위는 스레드.
// · 본문 = 머리 한 줄(PR 번호·스레드 수) + 스레드마다 `File:`/`Line:` + 코멘트마다 `Author:`/`Comment:`, 경로 → 줄 순(줄 없음은 그 경로 끝).
//   글 칸은 diff 메모와 같은 `quote`(제어문자 정리·`"…"`·이스케이프·비가시 문자) — 확인 단계 글 = main 이 넣는 글(`cleanBody` 고정점·well-formed).
// · 숨긴(minimized) 코멘트는 본문을 싣지 않고 표지만(I3). 답글이 상한 밖이면 「N건 더」 + GitHub URL.
import { quote } from './diff-notes.js'
import { cleanBody } from './input-body.js'
import type { PrThread } from './pr-comments.js'

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** 숨긴 코멘트 표지 — 글 칸이 아니라 따옴표 없이 쓴다(본문 글은 늘 `"…"` 라 구별된다). */
export const HIDDEN_COMMENT_MARK = '(숨긴 코멘트 — 본문 생략)'

/** 고를 수 있는 스레드 — 미해소(outdated 포함). */
export function unresolvedThreads(threads: readonly PrThread[]): PrThread[] {
  return threads.filter((thread) => !thread.resolved)
}

/** 고른 id 중 지금 목록의 미해소 스레드인 것만 — 새로고침으로 해소·사라진 스레드는 빠진다(C3ⓓ). */
export function keepChosen(input: { chosen: ReadonlySet<string>; threads: readonly PrThread[] }): Set<string> {
  const open = new Set(unresolvedThreads(input.threads).map((thread) => thread.id))
  return new Set([...input.chosen].filter((id) => open.has(id)))
}

/** 경로 → 줄 순, 줄 없음은 그 경로 끝, 같은 자리면 스레드 id(코드 단위 비교 — 로캘에 따라 바뀌지 않는다). */
export function compareThreads(a: Pick<PrThread, 'id' | 'path' | 'line'>, b: Pick<PrThread, 'id' | 'path' | 'line'>): number {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  if (a.line !== b.line) {
    if (a.line === null) return 1
    if (b.line === null) return -1
    return a.line - b.line
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function lineField(thread: Pick<PrThread, 'line' | 'outdated'>): string {
  const at = thread.line === null ? '없음' : String(thread.line)
  return thread.outdated ? `${at} (outdated)` : at
}

function threadBlock(thread: PrThread): string {
  const lines = [`File: ${quote(thread.path)}`, `Line: ${lineField(thread)}`]
  for (const comment of thread.comments) {
    lines.push(`Author: ${quote(comment.author ?? 'ghost')}`)
    lines.push(`Comment: ${comment.minimized ? HIDDEN_COMMENT_MARK : quote(comment.body)}`)
  }
  const first = thread.comments[0]
  if (thread.more > 0 && first !== undefined) lines.push(`More: 답글 ${thread.more}건 더 — ${quote(first.url)}`)
  return lines.join('\n')
}

/** 보낼 본문 — 결정적이다(같은 스레드·같은 PR → 같은 바이트). 돌려준 글은 이미 `cleanBody` 를 거친 well-formed 글이다. */
export function formatPrCommentsBody(input: { pr: number; threads: readonly PrThread[] }): string {
  const head = `PR #${input.pr} 미해소 리뷰 코멘트 스레드 ${input.threads.length}개`
  const blocks = [...input.threads].sort(compareThreads).map(threadBlock)
  return cleanBody([head, ...blocks].join('\n\n')).replace(LONE_SURROGATE, '�')
}
