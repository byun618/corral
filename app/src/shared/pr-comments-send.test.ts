// CORR-40 C3ⓓ·C4 — 미해소 고르기·보낼 본문 순수 함수.
import { describe, expect, it } from 'vitest'
import { bodyTooLarge, quote, wellFormed } from './diff-notes.js'
import { cleanBody, MAX_INPUT_BYTES, utf8Bytes } from './input-body.js'
import type { PrComment, PrThread } from './pr-comments.js'
import { compareThreads, formatPrCommentsBody, HIDDEN_COMMENT_MARK, keepChosen, unresolvedThreads } from './pr-comments-send.js'

const comment = (patch: Partial<PrComment> & { id: string }): PrComment => ({ author: 'alice', body: '본문', at: null, url: `https://github.com/o/r/pull/1#discussion_${patch.id}`, minimized: false, ...patch })
const thread = (patch: Partial<PrThread> & { id: string }): PrThread => ({ path: 'src/a.ts', line: 1, resolved: false, outdated: false, comments: [comment({ id: `${patch.id}-c` })], more: 0, ...patch })

describe('C3 — 미해소 고르기', () => {
  const threads = [thread({ id: 't1' }), thread({ id: 't2', resolved: true }), thread({ id: 't3', outdated: true, line: null })]
  it('ⓐ 대상은 미해소 스레드(outdated 포함) — 해소된 스레드는 빠진다', () => {
    expect(unresolvedThreads(threads).map((item) => item.id)).toEqual(['t1', 't3'])
  })
  it('ⓓ 새로고침으로 고른 스레드가 해소·사라지면 고른 목록에서 빠진다(스레드 id 기준)', () => {
    const chosen = new Set(['t1', 't3', 'gone'])
    expect([...keepChosen({ chosen, threads })].sort()).toEqual(['t1', 't3'])
    const refreshed = [thread({ id: 't1', resolved: true }), thread({ id: 't3', outdated: true, line: null, path: 'moved.ts' })]
    expect([...keepChosen({ chosen, threads: refreshed })]).toEqual(['t3'])
    expect([...keepChosen({ chosen, threads: [] })]).toEqual([])
  })
})

describe('C4 — 보낼 본문', () => {
  const threads: PrThread[] = [
    thread({ id: 'b2', path: 'src/b.ts', line: null, outdated: true, comments: [comment({ id: 'x', author: null, body: '사라진 줄' })] }),
    thread({ id: 'a2', path: 'src/a.ts', line: 30, comments: [comment({ id: 'y', body: '뒤 줄' })] }),
    thread({ id: 'a1', path: 'src/a.ts', line: 4, outdated: true, comments: [comment({ id: 'z', body: '앞 줄' }), comment({ id: 'w', author: 'bob', body: '숨겨진 글', minimized: true })], more: 3 }),
    thread({ id: 'b1', path: 'src/b.ts', line: 2, comments: [comment({ id: 'v', body: 'b 첫 줄' })] }),
  ]
  const body = formatPrCommentsBody({ pr: 42, threads })

  it('ⓐ 결정적 — 같은 스레드·같은 PR → 같은 바이트(입력 순서가 달라도), 경로 → 줄 순, 줄 없음은 그 경로 끝', () => {
    expect(formatPrCommentsBody({ pr: 42, threads: [...threads].reverse() })).toBe(body)
    const files = body.split('\n').filter((line) => line.startsWith('File: ') || line.startsWith('Line: '))
    expect(files).toEqual(['File: "src/a.ts"', 'Line: 4 (outdated)', 'File: "src/a.ts"', 'Line: 30', 'File: "src/b.ts"', 'Line: 2', 'File: "src/b.ts"', 'Line: 없음 (outdated)'])
    expect(compareThreads({ id: 'a', path: 'x', line: 3 }, { id: 'b', path: 'x', line: 3 })).toBeLessThan(0)
  })
  it('ⓑ 머리 한 줄에 PR 번호와 스레드 수', () => {
    expect(body.split('\n')[0]).toBe('PR #42 미해소 리뷰 코멘트 스레드 4개')
  })
  it('ⓒ 코멘트마다 작성자(null → ghost)와 본문 · 글 칸은 diff 메모 quote 와 같은 결과', () => {
    expect(body).toContain('Author: "ghost"\nComment: "사라진 줄"')
    expect(body).toContain('Author: "alice"\nComment: "앞 줄"')
    const tricky = ['따옴표 " · 백슬래시 \\ · 줄\n바꿈 · 탭\t끝', '제어\x1b[31m문자\x07', 'zwsp​ · bom﻿ · ls ', '이모지 👨‍👩‍👧 ❤️', '짝 없는 \uD83D 서로게이트']
    for (const text of tricky) {
      const one = formatPrCommentsBody({ pr: 1, threads: [thread({ id: 't', path: text, comments: [comment({ id: 'c', author: text, body: text })] })] })
      expect(one).toContain(`File: ${quote(text)}`)
      expect(one).toContain(`Author: ${quote(text)}\nComment: ${quote(text)}`)
    }
  })
  it('ⓓ 숨긴 코멘트는 본문 대신 숨김 표지', () => {
    expect(body).toContain(`Author: "bob"\nComment: ${HIDDEN_COMMENT_MARK}`)
    expect(body).not.toContain('숨겨진 글')
  })
  it('ⓔ 답글이 상한 밖이면 「N건 더」 와 GitHub URL 한 줄', () => {
    expect(body).toContain('More: 답글 3건 더 — "https://github.com/o/r/pull/1#discussion_z"')
    expect(body.match(/^More: /gm)).toHaveLength(1)
  })
  it('ⓕ 결과는 cleanBody 고정점·well-formed', () => {
    const nasty = formatPrCommentsBody({ pr: 1, threads: [thread({ id: 't', path: 'a\uDC00', comments: [comment({ id: 'c', author: 'x\uD800', body: '\x1b[201~\r\n\uD83D' })] })] })
    for (const text of [body, nasty]) {
      expect(cleanBody(text)).toBe(text)
      expect(wellFormed(text)).toBe(true)
    }
  })
  it('ⓖ 65536 UTF-8 바이트를 넘는 본문은 bodyTooLarge — 확인 단계가 보내기 전에 막는다', () => {
    const big = formatPrCommentsBody({ pr: 1, threads: [thread({ id: 't', comments: [comment({ id: 'c', body: '가'.repeat(25_000) })] })] })
    expect(utf8Bytes(big)).toBeGreaterThan(MAX_INPUT_BYTES)
    expect(bodyTooLarge(big)).toBe(true)
    expect(bodyTooLarge(body)).toBe(false)
  })
})
