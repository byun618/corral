// @vitest-environment happy-dom
// 받은 함 훅 (LIFE-853 r1 B) — `useInbox` 를 실제 장부 함수(`acknowledgePane`·`markPaneUnread`)를 쥔 가짜 장부와 함께 돌린다.
// 훅이 `inboxStep` 의 명령을 실제로 실행하는지(확인·이동·되돌리기·모두 읽음), 닫힘이 방금 연 줄을 지우는지, 수가 읽음 표시 줄을 빼는지,
// 상태가 요청 없이 바뀔 때(보존되며 닫힘·대기 풀림) 목록과 방금 연 줄이 그 갱신에서 바뀌는지를 본다.
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inboxState, NOW, pane, repo, retained, worktree } from '../../../shared/inbox.fixture.js'
import type { InboxInput } from '../../../shared/inbox.js'
import type { PaneRow } from '../../../shared/types.js'
import { acknowledgePane, EMPTY_UNREAD, markPaneUnread, type UnreadModel } from '../unread.js'
import { useInbox, type Inbox } from './useInbox.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const A = '/fx/repo/.wt/a'
const B = '/fx/repo/.wt/b'

type State = InboxInput['state']

/** 훅이 읽는 칸(`inboxRows` 입력)만. */
function appState(input: { a: PaneRow[]; b: PaneRow[]; retainedPanes?: Parameters<typeof inboxState>[0]['retained'] }): State {
  return inboxState({ repos: [repo([worktree({ path: A, branch: 'a', panes: input.a }), worktree({ path: B, branch: 'b', panes: input.b })])], retained: input.retainedPanes })
}

type Probe = { inbox: Inbox | null; model: UnreadModel; reveals: string[]; activations: string[]; setState: (state: State) => void; setModel: (model: UnreadModel) => void }
const probe: Probe = { inbox: null, model: EMPTY_UNREAD, reveals: [], activations: [], setState: () => undefined, setModel: () => undefined }

function Harness({ initial, ledger }: { initial: State; ledger: UnreadModel }): null {
  const [state, setState] = useState(initial)
  const [model, setModel] = useState(ledger)
  probe.model = model
  probe.setState = setState
  probe.setModel = setModel
  probe.inbox = useInbox({
    state,
    unread: {
      entries: model.panes,
      acknowledgePane: (paneId) => setModel((prev) => acknowledgePane(prev, paneId)),
      markPaneUnread: (target) => setModel((prev) => markPaneUnread(prev, { ...target, now: NOW + 1 })),
    },
    revealPane: (paneId) => probe.reveals.push(paneId),
    activateWorktree: ({ worktreePath }) => probe.activations.push(worktreePath),
  })
  return null
}

let root: Root | null = null
beforeEach(() => {
  root = createRoot(document.createElement('div'))
  probe.reveals = []
  probe.activations = []
})
afterEach(() => act(() => root?.unmount()))

const ledgerOf = (entries: Record<string, string>): UnreadModel => ({ ...EMPTY_UNREAD, initialized: true, panes: new Map(Object.entries(entries).map(([paneId, worktreePath], index) => [paneId, { worktreePath, at: NOW - index }])), worktrees: new Set(Object.values(entries)) })
const inbox = (): Inbox => {
  if (probe.inbox === null) throw new Error('훅 없음')
  return probe.inbox
}
const rowsNow = (): Array<[string, string, boolean, boolean]> => inbox().rows.map((item) => [item.row.key, item.row.kind, item.current, item.read])
const rowOf = (paneId: string): Inbox['rows'][number]['row'] => {
  const found = inbox().rows.find((item) => item.row.paneId === paneId)
  if (found === undefined) throw new Error(paneId)
  return found.row
}

const idle = (id: string): PaneRow => pane(id, 'claude', { agentStatus: 'idle' })
const question = (id: string): PaneRow => pane(id, 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } })

function mount(input: { state: State; ledger: UnreadModel }): void {
  act(() => root?.render(createElement(Harness, { initial: input.state, ledger: input.ledger })))
  act(() => inbox().setOpen(true))
}

describe('useInbox — 명령 실행·방금 연 줄·수', () => {
  it('끝남 줄 누름 → 그 pane 만 확인 + revealPane · 읽음 표시로 남음 · 수에서 빠짐 · 닫으면 남긴 줄도 빠짐', () => {
    mount({ state: appState({ a: [idle('a1'), idle('a2'), question('q')], b: [] }), ledger: ledgerOf({ a1: A, a2: A }) })
    expect(inbox().count).toBe(3)
    act(() => inbox().pick(rowOf('a1')))
    expect([...probe.model.panes.keys()]).toEqual(['a2'])
    expect(probe.reveals).toEqual(['a1'])
    expect(rowsNow()).toEqual([
      ['q', 'waiting', false, false],
      ['a1', 'done', true, true],
      ['a2', 'done', false, false],
    ])
    expect(inbox().count).toBe(2)
    act(() => inbox().setOpen(false))
    expect(inbox().open).toBe(false)
    expect(rowsNow().map(([key]) => key)).toEqual(['q', 'a2'])
  })
  it('읽음 표시 줄에서 안 읽음으로 표시 → 장부에 다시(원래 시각·되돌린 시각), 방금 연 표시 지움', () => {
    mount({ state: appState({ a: [idle('a1')], b: [] }), ledger: ledgerOf({ a1: A }) })
    const row = rowOf('a1')
    act(() => inbox().pick(row))
    act(() => inbox().markUnread(rowOf('a1')))
    expect(probe.model.panes.get('a1')).toEqual({ worktreePath: A, at: row.at, markedAt: NOW + 1 })
    expect(rowsNow()).toEqual([['a1', 'done', false, false]])
  })
  it('모두 읽음 → 끝남 줄 전부 확인, 나를 기다림은 남음', () => {
    mount({ state: appState({ a: [idle('a1'), question('q')], b: [idle('b1')] }), ledger: ledgerOf({ a1: A, b1: B }) })
    act(() => inbox().markAllRead())
    expect([...probe.model.panes.keys()]).toEqual([])
    expect(rowsNow()).toEqual([['q', 'waiting', false, false]])
  })
  it('닫힌 줄 누름 → pane 으로 가지 않고 worktree 활성화 + 확인', () => {
    mount({ state: appState({ a: [idle('a1')], b: [], retainedPanes: [retained('x', { cwd: B, at: NOW - 5 })] }), ledger: ledgerOf({ x: B }) })
    act(() => inbox().pick(rowOf('x')))
    expect(probe.reveals).toEqual([])
    expect(probe.activations).toEqual([B])
    expect([...probe.model.panes.keys()]).toEqual([])
  })
})

describe('useInbox — 요청 없이 상태가 오갔다', () => {
  it('방금 연 끝남 줄의 pane 이 보존되며 닫힘 → 그 갱신에서 닫힘 줄(읽음 표시)', () => {
    mount({ state: appState({ a: [idle('a1')], b: [idle('x')] }), ledger: ledgerOf({ x: B }) })
    act(() => inbox().pick(rowOf('x')))
    act(() => probe.setState(appState({ a: [idle('a1')], b: [], retainedPanes: [retained('x', { cwd: B, at: NOW - 5 })] })))
    expect(rowsNow()).toEqual([['retained:x', 'done', true, true]])
    const kept = inbox().rows[0]?.row
    expect(kept?.kind === 'done' && kept.closed).toBe(true)
  })
  it('방금 연 나를 기다림 줄의 대기가 풀림 → 빠지고 표시를 비움 — 그 pane 의 뒤 끝남 줄은 방금 연 줄이 아니다', () => {
    mount({ state: appState({ a: [question('q')], b: [] }), ledger: ledgerOf({}) })
    act(() => inbox().pick(rowOf('q')))
    expect(rowsNow()).toEqual([['q', 'waiting', true, false]])
    act(() => probe.setState(appState({ a: [pane('q', 'claude', { agentStatus: 'working' })], b: [] })))
    expect(rowsNow()).toEqual([])
    // 그 뒤 끝나 장부에 섰다(사이드바 장부가 세운 것과 같다).
    act(() => {
      probe.setState(appState({ a: [idle('q')], b: [] }))
      probe.setModel(ledgerOf({ q: A }))
    })
    expect(rowsNow()).toEqual([['q', 'done', false, false]])
  })
  it('방금 연 나를 기다림 줄이 풀렸다가 같은 pane 이 다시 기다림 → 새 줄은 방금 연 줄이 아니다(한 번 사라지면 표시를 비운다)', () => {
    mount({ state: appState({ a: [question('q')], b: [] }), ledger: ledgerOf({}) })
    act(() => inbox().pick(rowOf('q')))
    act(() => probe.setState(appState({ a: [pane('q', 'claude', { agentStatus: 'working' })], b: [] })))
    act(() => probe.setState(appState({ a: [question('q')], b: [] })))
    expect(rowsNow()).toEqual([['q', 'waiting', false, false]])
  })
})
