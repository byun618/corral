// @vitest-environment happy-dom
// CORR-43 C11 — 다른 소비자 무회귀: 탐색기 이름 필터가 열린 채 `scmLines`(줄 수 push)만 오면 파일 목록을 다시 읽지 않는다.
// 양성 대조 — 같은 장면에서 `changed`(감시 배치)는 1회 다시 읽는다. git 상태·base 목록 push 도 0회(r1 R1-C — 「바뀐 것」 종류만 통과).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExplorerPush } from '../../../shared/explorer.js'
import type { ExplorerApi } from '../hooks/useExplorer.js'
import { Explorer, type ExplorerFileOps } from './Explorer.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let listener: ((event: ExplorerPush) => void) | null = null
let fileListCalls = 0

function api(): ExplorerApi {
  const noop = (): void => {}
  return {
    root: '/wt',
    state: { listings: new Map([['', []]]), real: new Map(), ids: new Map(), invalid: new Set(), errors: new Map(), expanded: new Set(), selected: null, scrollTop: 0, git: null },
    filter: { showDotfiles: true, showIgnored: false },
    version: 0,
    toggle: noop,
    expand: noop,
    collapse: noop,
    select: noop,
    reveal: () => false,
    setScrollTop: noop,
    collapseAll: noop,
    refresh: noop,
    setFilter: noop,
    reloadDirs: noop,
    remap: noop,
  }
}

const ops: ExplorerFileOps = { create: async () => null, rename: async () => null, move: async () => {}, trash: async () => {}, duplicate: async () => {} }

/** 한 push 를 보내고 재읽기 간격(최대 2 s)보다 넉넉히 흘린 뒤 그동안의 `fileList` 호출 수. */
async function reloadsAfter(event: ExplorerPush): Promise<number> {
  const before = fileListCalls
  await act(async () => {
    listener?.(event)
    await vi.advanceTimersByTimeAsync(5_000)
  })
  return fileListCalls - before
}

beforeEach(async () => {
  vi.useFakeTimers()
  fileListCalls = 0
  listener = null
  Reflect.set(window, 'corral', {
    onExplorerEvent: (callback: (event: ExplorerPush) => void) => {
      listener = callback
      return () => {
        listener = null
      }
    },
    fileList: async (input: { root: string; includeIgnored: boolean }) => {
      fileListCalls += 1
      return { ok: true, root: input.root, includeIgnored: input.includeIgnored, paths: 'a.ts', count: 1, truncated: false, ms: 1 }
    },
    fileListCancel: () => {},
    explorerFocus: () => {},
    activateWindow: () => {},
    explorerAction: async () => ({ ok: true, value: '' }),
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(createElement(Explorer, { explorer: api(), title: 'wt', focusToken: 0, revealRequest: null, filterToken: 1, onOpenFile: () => {}, ops, notify: () => {} }))
    await vi.advanceTimersByTimeAsync(5_000)
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('C11 탐색기 필터 — 줄 수 push 로 파일 목록을 다시 읽지 않는다', () => {
  it('필터를 열면 한 번 읽고, scmLines·git·scmBase 는 0회, changed(양성 대조)는 1회', async () => {
    expect(fileListCalls).toBe(1)
    expect(listener).not.toBeNull()
    expect(await reloadsAfter({ kind: 'scmLines', root: '/wt', source: 'working', seq: 1, lines: { ok: true, entries: [] } })).toBe(0)
    expect(await reloadsAfter({ kind: 'scmLines', root: '/wt', source: 'base', seq: 2, lines: { ok: false, reason: 'failed', error: null } })).toBe(0)
    expect(await reloadsAfter({ kind: 'git', root: '/wt', git: null, error: 'x', seq: 3 })).toBe(0)
    expect(await reloadsAfter({ kind: 'scmBase', root: '/wt', base: { ok: false, reason: 'no_base', error: 'x' }, seq: 3 })).toBe(0)
    expect(await reloadsAfter({ kind: 'changed', root: '/wt', dirs: [''] })).toBe(1)
    expect(await reloadsAfter({ kind: 'overflow', root: '/wt' })).toBe(1)
  })
})
