// @vitest-environment happy-dom
// LIFE-859 C5ⓓ — 자격 없는 출처(descriptor `credential: 'none'`)의 연결 폼·카드. 출처 id 는 중립 이름 — 화면은 descriptor 칸으로만 가른다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { WorkConnectionAddInput, WorkConnectionSummary, WorkSettingsState, WorkSourceDescriptor } from '../../../shared/work.js'
import { ConnectionsSection } from './ConnectionsSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const FREE: WorkSourceDescriptor = { id: 'src-free', name: 'Source Free', mono: 'SF', addLabel: '+ Free', formTitle: 'Free 연결', tokenLabel: '토큰', tokenPrefix: null, keyPattern: null, accountFields: [], tokenHint: '여기서 만든다', queryPattern: null, credential: 'none' }
const TOKEN: WorkSourceDescriptor = { ...FREE, id: 'src-token', name: 'Source Token', mono: 'ST', addLabel: '+ Token', formTitle: 'Token 연결', tokenLabel: 'T 토큰', credential: 'token' }
const CARD: WorkConnectionSummary = {
  id: 'c-free', sourceId: 'src-free', name: 'Source Free', mono: 'SF', tokenTail: '', account: {}, addedAt: Date.UTC(2026, 10, 1), generation: 0, status: 'ok', pending: null,
  error: { message: '가짜 오류', action: 'replace_token' }, checkedAt: Date.now(), hiddenSpaceKeys: [], capabilities: null, spaces: [],
}
const TOKEN_CARD: WorkConnectionSummary = { ...CARD, id: 'c-token', sourceId: 'src-token', name: 'Source Token', tokenTail: 'wxyz' }

let host: HTMLDivElement
let root: Root
let state: WorkSettingsState
const added: WorkConnectionAddInput[] = []

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  state = { sources: [FREE, TOKEN], connections: [CARD, TOKEN_CARD], repoDefaults: [] }
  added.length = 0
  const ok = { ok: true }
  Reflect.set(window, 'corral', {
    getWorkSettings: async () => state,
    onWorkSettings: () => () => {},
    addWorkConnection: async (input: WorkConnectionAddInput) => { added.push(input); return { ok: true, connection: CARD } },
    testWorkConnection: async () => ok,
    removeWorkConnection: async () => ok,
    setWorkSpaceHidden: async () => ok,
    setRepoDefaultSpace: async () => ok,
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(window, 'corral')
})

function q(selector: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(selector)
  if (found === null) throw new Error(`${selector} 없음`)
  return found
}

async function mount(): Promise<void> {
  await act(async () => { root.render(createElement(ConnectionsSection, { repos: [] })) })
}

it('자격 없는 출처의 폼 — 토큰 칸·키체인 안내가 없고 「저장」 이 토큰 없이 눌린다', async () => {
  state = { ...state, connections: [TOKEN_CARD] }
  await mount()
  act(() => q('[data-connection-add="src-free"]').click())
  const form = q('[data-connection-form="src-free"]')
  expect(form.querySelector('[data-connection-token]')).toBeNull()
  expect(form.querySelector('[data-connection-token-hint]')).toBeNull()
  expect(form.textContent).not.toContain('키체인')
  const save = q('[data-connection-save]')
  expect(save.textContent).toBe('저장')
  expect(save.hasAttribute('disabled')).toBe(false)
  await act(async () => { save.click() })
  expect(added).toEqual([{ sourceId: 'src-free', token: '', replaceId: null }])
})

it('토큰 출처의 폼은 그대로 — 토큰 칸·키체인 안내가 있고 토큰 없이는 저장이 막힌다', async () => {
  await mount()
  act(() => q('[data-connection-add="src-token"]').click())
  const form = q('[data-connection-form="src-token"]')
  expect(form.querySelector('[data-connection-token]')).not.toBeNull()
  expect(form.textContent).toContain('키체인')
  expect(q('[data-connection-save]').hasAttribute('disabled')).toBe(true)
})

it('자격 없는 연결 카드 — ••••·토큰 꼬리·「토큰 다시 붙여넣기」 가 없다(토큰 카드에는 있다)', async () => {
  await mount()
  const free = q('[data-connection-card="c-free"]')
  expect(free.textContent).not.toContain('••••')
  expect(free.querySelector('[data-connection-token-tail]')).toBeNull()
  expect(free.textContent).not.toContain('토큰 다시 붙여넣기')
  const token = q('[data-connection-card="c-token"]')
  expect(token.textContent).toContain('T 토큰 ••••wxyz')
  expect(token.textContent).toContain('토큰 다시 붙여넣기')
})

it('r3 C5ⓔ 자격 없는 출처는 연결이 이미 있으면 「+」 버튼이 없다 — 「이미 있습니다」 로 막히는 길을 열지 않는다(토큰 출처 버튼은 그대로)', async () => {
  await mount()
  expect(host.querySelector('[data-connection-add="src-free"]')).toBeNull()
  expect(host.querySelector('[data-connection-add="src-token"]')).not.toBeNull()
  act(() => root.unmount())
  root = createRoot(host)
  state = { ...state, connections: [TOKEN_CARD] }
  await mount()
  expect(host.querySelector('[data-connection-add="src-free"]')?.textContent).toBe('+ Free')
})
