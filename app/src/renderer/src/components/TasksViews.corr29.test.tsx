// CORR-29 C5 — 종류 아이콘. epic·checkpoint·project·bug·그 밖(사각)이 모양(SVG)·클래스·색 토큰으로 서로 다르다.
// 색은 jsdom 이 캐스케이드를 계산하지 않으니 tasks.css 규칙(클래스 ↔ 토큰)으로 대조한다 — 계산 스타일은 묶음 dev 회차.
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { KindIcon } from './TasksViews.js'

describe('C5 종류 아이콘', () => {
  const KINDS = [
    { key: 'epic', label: 'Epic' },
    { key: 'checkpoint', label: 'Checkpoint' },
    { key: 'project', label: 'Project' },
    { key: 'bug', label: 'Bug' },
    { key: 'task', label: 'Task' },
  ]
  const markup = (kind: { key: string; label: string }): string => renderToStaticMarkup(createElement(KindIcon, { kind }))
  const shapeOf = (html: string): string => html.replace(/<title>.*<\/title>/, '').replace(/aria-label="[^"]*"/, '').replace(/class="[^"]*"/, '')

  it('ⓐ 다섯 갈래의 클래스·SVG 모양이 모두 다르다', () => {
    const htmls = KINDS.map(markup)
    expect(new Set(htmls.map((html) => /class="([^"]*)"/.exec(html)?.[1])).size).toBe(5)
    expect(new Set(htmls.map(shapeOf)).size).toBe(5)
    expect(htmls.map((html) => /class="tasks-kind (kind-[a-z]+)"/.exec(html)?.[1])).toEqual(['kind-epic', 'kind-checkpoint', 'kind-project', 'kind-bug', 'kind-square'])
  })

  it('ⓐ 대문자 키도 같은 결과 · ⓓ 모르는 키는 기본 사각', () => {
    expect(shapeOf(markup({ key: 'EPIC', label: 'Epic' }))).toBe(shapeOf(markup({ key: 'epic', label: 'Epic' })))
    expect(markup({ key: 'Project', label: 'Project' })).toContain('kind-project')
    expect(markup({ key: 'story', label: 'Story' })).toContain('kind-square')
    expect(shapeOf(markup({ key: 'story', label: 'Task' }))).toBe(shapeOf(markup({ key: 'task', label: 'Task' })))
  })

  it('ⓒ aria-label · title = 종류 라벨', () => {
    const html = markup({ key: 'checkpoint', label: '체크포인트' })
    expect(html).toContain('aria-label="체크포인트"')
    expect(html).toContain('<title>체크포인트</title>')
  })

  it('ⓑ tasks.css — 다섯 클래스의 color 가 서로 다른 var(--…) 토큰', () => {
    const css = readFileSync(new URL('./tasks.css', import.meta.url), 'utf8')
    const colors = ['square', 'epic', 'checkpoint', 'project', 'bug'].map((shape) => new RegExp(`^\\.tasks-kind\\.kind-${shape} \\{ color: (var\\(--[a-z0-9-]+\\)); \\}`, 'm').exec(css)?.[1])
    expect(colors.every((color) => color !== undefined)).toBe(true)
    expect(new Set(colors).size).toBe(5)
  })

  it('ⓑ (r1 F) 다섯 토큰이 design-tokens.css 에 정의돼 있고, 별칭을 따라 푼 값도 서로 다르다', () => {
    const css = readFileSync(new URL('./tasks.css', import.meta.url), 'utf8')
    const tokens = readFileSync(new URL('../design-tokens.css', import.meta.url), 'utf8')
    const defined = (name: string): string | undefined => new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm').exec(tokens)?.[1]?.trim()
    const resolve = (name: string, depth = 0): string | undefined => {
      const value = defined(name)
      const alias = value === undefined ? null : /^var\(--([a-z0-9-]+)\)$/.exec(value)
      return alias === null || depth > 8 ? value : resolve(alias[1] ?? '', depth + 1)
    }
    const names = ['square', 'epic', 'checkpoint', 'project', 'bug'].map((shape) => new RegExp(`^\\.tasks-kind\\.kind-${shape} \\{ color: var\\(--([a-z0-9-]+)\\); \\}`, 'm').exec(css)?.[1] ?? '')
    const values = names.map((name) => resolve(name))
    expect(values.every((value) => value !== undefined && value.length > 0), `정의 안 된 토큰: ${names.filter((_, index) => values[index] === undefined).join(', ')}`).toBe(true)
    expect(values).toEqual(['#a1a1a1', '#b98bd9', '#6ea8fe', '#d9a23f', '#e06c5f'])
    expect(new Set(values).size).toBe(5)
  })
})
