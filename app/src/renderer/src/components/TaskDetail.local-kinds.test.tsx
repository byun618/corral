// @vitest-environment happy-dom
// LIFE-897 C6 — 로컬 기본 종류에서 상세의 「자식 추가」는 에픽·체크포인트·버그 어디서든 작업(`task`)을 만든다. 길은 앱과 같다: 화면 → WorkService → 로컬 출처 → 런타임 → SQLite.
// 렌더러와 main·런타임을 함께 import 하므로 web 타입 검사에서 빼고 mixed 검사(tsconfig.mixed.json)에 둔다 — 선례 TaskDetail.service.test.tsx.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkCall, WorkRequest, WorkSettingsState } from '../../../shared/work.js'
import { startRuntime } from '../../../runtime/server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../../runtime/local-work/store.js'
import { localSourceEntry } from '../../../main/work/local-source.js'
import { workHarness } from '../../../main/work/test-kit.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
const cleanups: (() => void | Promise<void>)[] = []

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  act(() => root.unmount())
  host.remove()
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

/** 새 스페이스(기본 종류)에 에픽·체크포인트·버그 하나씩 — 런타임을 띄우기 전에 저장소로 심는다. */
function seed(file: string): string {
  const opened = openLocalDb({ file })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const inserted = store.insertSpace({ prefix: 'DEMO', name: 'Demo' })
    if (!inserted.ok) throw new Error(inserted.error.message)
    for (const kindKey of ['epic', 'checkpoint', 'bug']) {
      const outcome = store.answer({ call: { op: 'createItem', spaceKey: inserted.space.key, parentId: null, kindKey, title: `${kindKey} parent` }, writeId: null })
      if (!outcome.ok) throw new Error(outcome.error.message)
    }
    return inserted.space.key
  } finally {
    opened.db.close()
  }
}

async function rig(): Promise<{ calls: WorkCall[] }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l897d-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const spaceKey = seed(path.join(dir, LOCAL_DB_FILE))
  const env = { socket: process.env.CORRAL_RUNTIME_SOCKET, session: process.env.CORRAL_SESSION, backend: process.env.CORRAL_BACKEND_SOCKET, registry: process.env.CORRAL_REGISTRY }
  delete process.env.CORRAL_RUNTIME_SOCKET
  delete process.env.CORRAL_SESSION
  delete process.env.CORRAL_BACKEND_SOCKET
  process.env.CORRAL_REGISTRY = path.join(dir, 'repos.json')
  cleanups.push(() => {
    for (const [name, value] of [['CORRAL_RUNTIME_SOCKET', env.socket], ['CORRAL_SESSION', env.session], ['CORRAL_BACKEND_SOCKET', env.backend], ['CORRAL_REGISTRY', env.registry]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  const runtime = await startRuntime({ userData: dir })
  cleanups.push(() => runtime.close())
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke })] })
  const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
  if (connectionId === undefined) throw new Error('기본 로컬 연결이 없다')
  const calls: WorkCall[] = []
  let listener: (value: WorkSettingsState) => void = () => {}
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: { space: { kind: 'space', connectionId, spaceKey }, view: 'board' } }),
    setUiPrefs: () => {},
    getWorkSettings: async () => harness.service.settings(),
    onWorkSettings: (next: (value: WorkSettingsState) => void) => { listener = next; return () => {} },
    workRequest: (request: WorkRequest) => { calls.push(request.call); return harness.service.request(request) },
    workActivity: async (query: unknown) => harness.service.activity(query),
  })
  cleanups.push(() => { listener = () => {} })
  act(() => root.render(createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} })))
  await settle(24)
  return { calls }
}

function el(selector: string): HTMLElement {
  const found = document.querySelector(selector)
  if (!(found instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  return found
}
function click(selector: string): void {
  const target = el(selector)
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
function input(selector: string): HTMLInputElement {
  const target = el(selector)
  if (!(target instanceof HTMLInputElement)) throw new Error(selector)
  return target
}

describe('LIFE-897 C6 상세의 자식 추가 = 작업', () => {
  it('에픽·체크포인트·버그 상세에서 자식 추가가 kindKey task 로 createItem 을 보낸다', async () => {
    const { calls } = await rig()
    for (const [itemKey, title] of [['DEMO-1', 'under epic'], ['DEMO-2', 'under checkpoint'], ['DEMO-3', 'under bug']]) {
      click(`[data-tasks-board] [data-issue-card="${itemKey}"]`)
      await settle()
      expect(document.querySelector(`[data-issue-detail="${itemKey}"]`), itemKey).not.toBeNull()
      click('[data-child-add]')
      const field = input('[data-child-title]')
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, title)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      await settle(16)
    }
    const creates = calls.filter((call) => call.op === 'createItem')
    expect(creates.map((call) => (call.op === 'createItem' ? [call.title, call.kindKey] : null))).toEqual([['under epic', 'task'], ['under checkpoint', 'task'], ['under bug', 'task']])
  }, 30_000)
})
