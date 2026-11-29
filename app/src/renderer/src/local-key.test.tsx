// LIFE-859 C9ⓒ — 본문 키 링크(MarkdownView)·연결 키 검사(checkRelationKey)가 로컬 키를 알아본다. 예약 접두사(LIFE)는 로컬 키가 아니다.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { localKeyPattern } from '../../shared/local-work.js'
import { MarkdownView } from './components/MarkdownView.js'
import { checkRelationKey } from './task-detail-model.js'

const LOCAL_KEY_PATTERN = localKeyPattern(['DEMO'])

it('본문 키 링크 — DEMO-3 은 링크, LIFE-1 은 로컬 키가 아니다', () => {
  const html = renderToStaticMarkup(createElement(MarkdownView, { source: 'DEMO-3 먼저, LIFE-1 은 LA. demo-4 도. PR-12 · CVE-2024-1 · PROJ_DEMO-5 는 아니다.', keyPattern: LOCAL_KEY_PATTERN, onOpenKey: () => {}, onToggleCheck: () => {} }))
  const keys = [...html.matchAll(/data-issue-key="([^"]+)"/g)].map((match) => match[1])
  expect(keys).toEqual(['DEMO-3', 'DEMO-4'])
})

it('연결 키 검사 — 로컬 키는 통과(대문자로), LIFE 키·모양 밖은 거절', () => {
  expect(checkRelationKey({ input: 'demo-12', selfKey: 'DEMO-1', keyPattern: LOCAL_KEY_PATTERN })).toEqual({ ok: true, key: 'DEMO-12' })
  expect(checkRelationKey({ input: 'LIFE-12', selfKey: 'DEMO-1', keyPattern: LOCAL_KEY_PATTERN })).toMatchObject({ ok: false })
  expect(checkRelationKey({ input: 'not a key', selfKey: 'DEMO-1', keyPattern: LOCAL_KEY_PATTERN })).toMatchObject({ ok: false })
  // C9ⓓ — 로컬 접두사가 아닌 키는 로컬 키가 아니다.
  for (const input of ['CORE-12', 'PR-123', 'X-1']) expect(checkRelationKey({ input, selfKey: 'DEMO-1', keyPattern: LOCAL_KEY_PATTERN }), input).toMatchObject({ ok: false })
  expect(localKeyPattern([])).toBeNull()
  // r2 Z — 모양이 아닌 접두사는 거른다(M13 — LIFE-857 동기화로 밖에서 들어올 수 있다) · 같은 접두사는 하나로(M14).
  expect(localKeyPattern(['DEMO', 'de-mo', '(.*)', 'A1234567890', '1AB', ''])).toBe(localKeyPattern(['DEMO']))
  expect(localKeyPattern(['DEMO', 'DEMO'])).toBe(localKeyPattern(['DEMO']))
  expect(localKeyPattern(['(.*)'])).toBeNull()
})
