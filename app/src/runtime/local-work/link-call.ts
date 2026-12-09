// 작업 링크 연산 손검증 (LIFE-859 → LIFE-901 에서 파일로 뺐다) — 렌더러 계약(`readWorkCall`)이 받지 않는 main 전용 연산 둘.
// `work local`(stdin 본문)과 `corral work link-add`·`link-remove`(LIFE-901)가 같은 검사를 지난다. 이 파일은 DB 를 모른다(CLI 번들에도 실린다).

import { isRecord } from '../../shared/json.js'
import { readWorkLinkValue } from '../../shared/local-work.js'
import type { WorkCall } from '../../shared/work.js'

export function readLinkCall(value: unknown): WorkCall | null {
  if (!isRecord(value) || (value.op !== 'saveWorkLink' && value.op !== 'removeWorkLink')) return null
  const link = readWorkLinkValue(value.link)
  const { itemId, machine } = value
  if (link === null || typeof itemId !== 'string' || itemId.length === 0 || itemId.length > 512 || typeof machine !== 'string' || machine.trim().length === 0 || machine.length > 512) return null
  if (value.op === 'removeWorkLink') return { op: 'removeWorkLink', itemId, link, machine }
  const repo = value.repo ?? null
  if (!(repo === null || (typeof repo === 'string' && repo.length <= 512))) return null
  return { op: 'saveWorkLink', itemId, link, machine, repo }
}
