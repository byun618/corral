// 로컬 일감 순서 값 (LIFE-859 C3ⓓ) — 분수 색인. 두 값 사이에 늘 새 값이 있어 끼워 넣기 한 번이 그 일감의 rank 하나만 쓴다(이웃을 다시 쓰지 않는다).
//
// - 글자는 `0-9A-Za-z` 62자, 비교는 **바이트 순**(SQLite BINARY · JS `<`). `localeCompare` 로 비교하지 않는다(로케일이 순서를 바꾼다).
// - 값은 「0.」 뒤의 62진 소수로 읽는다 — 끝 글자는 `0` 이 아니다(그래야 `a < b` 사이가 늘 비지 않는다).
// - 같은 자리에 계속 끼우면 길이가 자란다(몇 번에 한 글자) — 길이 상한은 두지 않는다. 다시 매기기(rebalance)는 하지 않는다.

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const RANK_SHAPE = /^[0-9A-Za-z]*[1-9A-Za-z]$/

export function isRank(value: string): boolean {
  return RANK_SHAPE.test(value)
}

function digit(char: string | undefined): number {
  return char === undefined ? 0 : DIGITS.indexOf(char)
}

/** `before` < 결과 < `after`. `before` 가 null 이면 맨 앞(0), `after` 가 null 이면 맨 뒤(1). `before` < `after` 여야 한다. */
export function rankBetween({ before, after }: { before: string | null; after: string | null }): string {
  if (before !== null && after !== null && before >= after) throw new Error(`rank order: ${before} >= ${after}`)
  return midpoint({ low: before ?? '', high: after })
}

function midpoint({ low, high }: { low: string; high: string | null }): string {
  if (high !== null) {
    // 같은 앞부분은 그대로 두고 그 뒤에서 가운데를 찾는다.
    let shared = 0
    while ((low[shared] ?? '0') === high[shared]) shared += 1
    if (shared > 0) return high.slice(0, shared) + midpoint({ low: low.slice(shared), high: high.slice(shared) })
  }
  const lowDigit = digit(low[0])
  const highDigit = high === null ? DIGITS.length : digit(high[0])
  if (highDigit - lowDigit > 1) return DIGITS.charAt(Math.round((lowDigit + highDigit) / 2))
  // 첫 글자가 붙어 있다 — high 가 더 길면 high 의 첫 글자만으로 사이 값이 된다.
  if (high !== null && high.length > 1) return high.slice(0, 1)
  return DIGITS.charAt(lowDigit) + midpoint({ low: low.slice(1), high: null })
}
