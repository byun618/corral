// LIFE-860 C3 — 추천 접두사(H2) · 폼과 저장소가 같이 쓰는 검사(`localSpaceProblem`). 시험 이름은 지어낸 것.
import { describe, expect, it } from 'vitest'
import { localSpaceProblem, normalizeLocalPrefix, RESERVED_LOCAL_PREFIXES, suggestLocalPrefix } from './local-work.js'

const SHAPE = /^[A-Z][A-Z0-9]{0,9}$/

describe('C3 추천 접두사', () => {
  it('정해진 예 — 머리글자 · 한 낱말은 앞 4자 · 예약·이미 씀은 숫자를 붙여 피한다 · 라틴 문자가 없으면 추천 없음', () => {
    const cases: { name: string; taken: string[]; expected: string | null }[] = [
      { name: 'Home Renovation', taken: [], expected: 'HR' },
      { name: 'my side project', taken: [], expected: 'MSP' },
      { name: 'Demo', taken: [], expected: 'DEMO' },
      { name: 'Gardening', taken: [], expected: 'GARD' },
      { name: 'Life', taken: [], expected: 'LIFE2' },
      { name: 'Demo', taken: ['DEMO'], expected: 'DEMO2' },
      { name: 'Demo', taken: ['demo', 'DEMO2'], expected: 'DEMO3' },
      { name: '집안일', taken: [], expected: null },
      { name: '', taken: [], expected: null },
      { name: '  2024  ', taken: [], expected: null },
    ]
    for (const entry of cases) expect(suggestLocalPrefix({ name: entry.name, taken: entry.taken }), `${entry.name} / ${entry.taken.join(',')}`).toBe(entry.expected)
  })

  it('낱말 = 공백·-·_·. 로 자른 덩어리 중 ASCII 영문자로 시작하는 것, 낱말 안의 ASCII 영숫자만 (r1 F)', () => {
    const cases: { name: string; expected: string | null }[] = [
      { name: '3D Printing', expected: 'PRIN' },
      { name: 'naïve plan', expected: 'NP' },
      { name: 'Café', expected: 'CAF' },
      { name: 'Café Menu', expected: 'CM' },
      { name: 'home-renovation_plan.v2', expected: 'HRPV' },
      { name: '3D', expected: null },
      { name: 'Ärger Box', expected: 'BOX' },
    ]
    for (const entry of cases) expect(suggestLocalPrefix({ name: entry.name, taken: [] }), entry.name).toBe(entry.expected)
  })

  it('덩어리 앞뒤 기호는 떼고 본다 — 괄호·따옴표로 감싼 낱말도 낱말, 숫자로 시작하면 계속 빠짐 (r2 N)', () => {
    const cases: { name: string; expected: string | null }[] = [
      { name: '(Demo)', expected: 'DEMO' },
      { name: '[Home] Renovation', expected: 'HR' },
      { name: '"Home" Reno', expected: 'HR' },
      { name: '#1 Fan Club', expected: 'FC' },
      { name: 'Home & Garden', expected: 'HG' },
      { name: 'R&D Lab', expected: 'RL' },
      { name: '(3D) Printing', expected: 'PRIN' },
      { name: '3D Printing', expected: 'PRIN' },
    ]
    for (const entry of cases) expect(suggestLocalPrefix({ name: entry.name, taken: [] }), entry.name).toBe(entry.expected)
  })

  it('10자 경계 — 머리글자가 10자를 넘으면 자르고, 숫자를 붙일 때도 10자를 넘지 않는다', () => {
    const long = 'a b c d e f g h i j k l'
    expect(suggestLocalPrefix({ name: long, taken: [] })).toBe('ABCDEFGHIJ')
    expect(suggestLocalPrefix({ name: long, taken: ['ABCDEFGHIJ'] })).toBe('ABCDEFGHI2')
  })

  it('성질 — 무작위 이름 200개: 추천이 비어 있지 않으면 늘 모양 안·예약 아님·기존 접두사와 다름(대소문자 무시)', () => {
    let seed = 860
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -_.가나다집일'
    const word = (): string => Array.from({ length: 1 + Math.floor(random() * 9) }, () => alphabet[Math.floor(random() * alphabet.length)] ?? 'a').join('')
    const taken: string[] = ['LIFE2', 'demo', 'HR', 'A', 'AB']
    let suggested = 0
    for (let index = 0; index < 200; index += 1) {
      const name = Array.from({ length: 1 + Math.floor(random() * 4) }, word).join(' ')
      const prefix = suggestLocalPrefix({ name, taken })
      if (prefix === null) continue
      suggested += 1
      expect(prefix, name).toMatch(SHAPE)
      expect(RESERVED_LOCAL_PREFIXES.includes(prefix), name).toBe(false)
      expect(taken.some((entry) => entry.toUpperCase() === prefix), name).toBe(false)
      expect(localSpaceProblem({ prefix, name: name.trim().length === 0 ? 'x' : name, taken }), name).toBeNull()
      // 쓰인 접두사가 늘어도 성질은 그대로 — 다음 이름은 이 추천과도 겹치지 않아야 한다.
      taken.push(index % 2 === 0 ? prefix.toLowerCase() : prefix)
    }
    expect(suggested).toBeGreaterThan(100)
  })
})

describe('검사 — 폼과 저장소가 같은 함수', () => {
  it('모양 → 예약 → 이름 → 이미 씀 순서로 한 줄', () => {
    expect(normalizeLocalPrefix('  hr ')).toBe('HR')
    expect(localSpaceProblem({ prefix: 'hr', name: 'Home', taken: [] })).toBeNull()
    expect(localSpaceProblem({ prefix: '9X', name: 'Home', taken: [] })).toMatch(/영문 대문자로 시작/)
    expect(localSpaceProblem({ prefix: 'life', name: '', taken: [] })).toMatch(/예약/)
    expect(localSpaceProblem({ prefix: 'HR', name: ' ', taken: [] })).toMatch(/이름/)
    expect(localSpaceProblem({ prefix: 'hr', name: 'Home', taken: ['HR'] })).toMatch(/이미 쓰고/)
  })
})
