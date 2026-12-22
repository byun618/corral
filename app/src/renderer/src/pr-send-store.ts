// PR 미해소 코멘트 보내기 보관 (CORR-40) — worktree 별, **앱 실행 중에만**(메모리). diff 메모 저장소(`diff-notes-store.ts`)와 같은 결.
//
// 상태 표(.agents/rules/coding.md 비동기 적용 규칙 — 01-criteria C3·C5·C7):
// · 고름: 사람이 체크·「미해소 전부」 로만 세운다. 지우는 것은 사람의 해제 · 새로고침으로 그 스레드가 해소·사라짐(`prune`) · 보낸 요청이 `delivered`(I4 — 그 요청에 실린 스레드만).
// · 보내기: worktree 당 보내는 중(대기·보내는 중) 하나 — 그동안 보내기는 막힌다(`busy`). 시작은 동기라 연타해도 한 건만 나간다.
// · 결과: requestId 가 그 worktree 의 지금 요청일 때만 적용한다(끝난 요청에 늦게 온 상태·다른 요청 id 는 무시). worktree 상태라 다른 worktree PR 보기에는 남지 않는다.
// main push 는 diff 메모와 같은 채널(`onDiffNotesState`)로 온다 — 요청 id 가 다르므로 각 저장소가 자기 id 만 받는다.
import type { DiffNotesPhase, DiffNotesRefusal, DiffNotesState } from '../../shared/diff-notes.js'

export type PrSend = { requestId: string; paneId: string; state: DiffNotesPhase; wait: 'turn' | 'gate' | null; reason: string | null; threads: readonly string[] }

type RootState = { chosen: ReadonlySet<string>; send: PrSend | null }

const NONE: ReadonlySet<string> = new Set()
const BUSY: ReadonlySet<DiffNotesPhase> = new Set<DiffNotesPhase>(['queued', 'sending'])

export class PrSendStore {
  private readonly roots = new Map<string, RootState>()
  private readonly listeners = new Set<() => void>()
  private version = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion = (): number => this.version

  chosenOf(root: string): ReadonlySet<string> {
    return this.roots.get(root)?.chosen ?? NONE
  }

  sendOf(root: string): PrSend | null {
    return this.roots.get(root)?.send ?? null
  }

  busy(root: string): boolean {
    const send = this.sendOf(root)
    return send !== null && BUSY.has(send.state)
  }

  toggle(input: { root: string; id: string }): void {
    const chosen = new Set(this.chosenOf(input.root))
    if (chosen.has(input.id)) chosen.delete(input.id)
    else chosen.add(input.id)
    this.put(input.root, { chosen })
  }

  /** 「미해소 전부」 — 주어진 id 를 전부 고르거나(`on`) 전부 푼다. */
  setAll(input: { root: string; ids: readonly string[]; on: boolean }): void {
    const chosen = new Set(this.chosenOf(input.root))
    for (const id of input.ids) {
      if (input.on) chosen.add(id)
      else chosen.delete(id)
    }
    this.put(input.root, { chosen })
  }

  /** 새로고침 뒤 — 고른 것 중 `keep` 에 없는 것(해소·사라짐)을 뺀다. 바뀐 것이 없으면 알리지 않는다. */
  prune(input: { root: string; keep: ReadonlySet<string> }): void {
    const chosen = this.chosenOf(input.root)
    if ([...chosen].every((id) => input.keep.has(id))) return
    this.put(input.root, { chosen: new Set([...chosen].filter((id) => input.keep.has(id))) })
  }

  /** 확인 → 접수 직전. 이미 보내는 중이면 false(아무것도 안 바꾼다). */
  begin(input: { root: string; requestId: string; paneId: string; threads: readonly string[] }): boolean {
    if (this.busy(input.root)) return false
    this.put(input.root, { send: { requestId: input.requestId, paneId: input.paneId, state: 'queued', wait: null, reason: null, threads: input.threads } })
    return true
  }

  /** main 이 접수 전에 거절했다 — 아무것도 쓰지 않았다. */
  refuse(input: { requestId: string; reason: DiffNotesRefusal | 'backend' }): void {
    this.apply({ requestId: input.requestId, state: 'failed', wait: null, reason: input.reason })
  }

  /** 허브 결과 한 건 — 그 worktree 의 지금 요청이고 아직 끝나지 않았을 때만. `delivered` 면 그 요청에 실린 스레드의 고름을 푼다(I4). */
  apply(state: DiffNotesState): void {
    for (const [root, entry] of this.roots) {
      const send = entry.send
      if (send === null || send.requestId !== state.requestId) continue
      if (!BUSY.has(send.state)) return
      const next: PrSend = { ...send, state: state.state, wait: state.wait, reason: state.reason }
      if (state.state !== 'delivered') return this.put(root, { send: next })
      const sent = new Set(send.threads)
      return this.put(root, { send: next, chosen: new Set([...entry.chosen].filter((id) => !sent.has(id))) })
    }
  }

  /** 결과 안내 닫기 — 보내는 중이면 닫지 않는다(대기는 취소로). */
  dismiss(root: string): void {
    if (this.sendOf(root) === null || this.busy(root)) return
    this.put(root, { send: null })
  }

  private put(root: string, patch: Partial<RootState>): void {
    const previous = this.roots.get(root) ?? { chosen: NONE, send: null }
    this.roots.set(root, { ...previous, ...patch })
    this.version += 1
    for (const listener of this.listeners) listener()
  }
}

export const prSends = new PrSendStore()

let subscribed = false

/** main push 구독 — 첫 보내기 때 한 번(결과는 이 저장소가 낸 요청 것만 받는다 — 보내기 전에는 받을 것이 없다). */
export function ensurePrSendSubscribed(): void {
  if (subscribed) return
  subscribed = true
  window.corral.onDiffNotesState((state) => prSends.apply(state))
}

/** 확인한 본문 그대로 보낸다 — 리드는 main 이 `kind` 로 고른다. 시작은 동기(`begin`)라 연타는 한 건. */
export async function sendPrComments(input: { root: string; paneId: string; text: string; threads: readonly string[] }): Promise<void> {
  ensurePrSendSubscribed()
  const requestId = crypto.randomUUID()
  if (!prSends.begin({ root: input.root, requestId, paneId: input.paneId, threads: input.threads })) return
  const result = await window.corral.diffNotesSend({ requestId, worktree: input.root, paneId: input.paneId, text: input.text, kind: 'pr_comments' }).catch(() => null)
  if (result === null) prSends.refuse({ requestId, reason: 'backend' })
  else if (!result.ok) prSends.refuse({ requestId, reason: result.reason })
}

export function cancelPrComments(root: string): void {
  const send = prSends.sendOf(root)
  if (send !== null && send.state === 'queued') window.corral.diffNotesCancel({ requestId: send.requestId })
}
