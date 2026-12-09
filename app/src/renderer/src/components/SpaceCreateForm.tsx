// 스페이스 만들기 폼 (LIFE-860) — 설정 › 연결의 카드 · 작업 페이지 스페이스 메뉴 · 첫 실행 빈 화면이 **같은 폼**을 쓴다.
//
// - 틀은 연결 추가 폼(`connection-form` · settings.css) — 새 디자인 토큰을 만들지 않는다.
// - 이름을 치면 접두사 칸이 추천으로 채워진다(`suggestLocalPrefix`). 사람이 접두사 칸을 고치면 그 뒤로는 이름을 바꿔도 칸을 덮지 않는다(C4ⓐ).
//   칸에 친 글은 대문자로 보인다(C4ⓑ). 모양·예약·이미 쓰는 접두사는 칸 아래 이유 한 줄 + 저장 흐림 — 저장소와 같은 검사 함수(`shared/local-work.ts`).
// - 보내기는 계약 연산 `createSpace`(`workRequest`) — 출처가 거절하면(경합 등) 그 문구를 폼에 보이고 닫지 않는다(C4ⓒ).
// - 화면 글은 비개발자 문(C8) — 개발 낱말을 쓰지 않는다.
import { useEffect, useRef, useState } from 'react'
import { localNameProblem, localPrefixProblem, suggestLocalPrefix } from '../../../shared/local-work.js'
import type { WorkError, WorkResponse, WorkSpace } from '../../../shared/work.js'
import './settings.css'

export const SPACE_CREATE_COPY = {
  title: '스페이스 만들기',
  nameLabel: '이름',
  namePlaceholder: '예: 집 정리',
  prefixLabel: '접두사',
  prefixHint: '일감 번호 앞에 붙습니다 — 예: HR-1. 만든 뒤에는 바꿀 수 없습니다.',
  noSuggestion: '이름에서 영문 접두사를 추천하지 못했습니다 — 영문 대문자로 직접 쓰세요.',
  cancel: '취소',
  save: '만들기',
  saving: '만드는 중…',
}

export type SpaceCreateFormProps = {
  connectionId: string
  /** 이 연결에 이미 있는 접두사 — 추천이 겹치지 않게, 사전 검사가 「이미 쓰고 있습니다」 를 보이게. */
  taken: readonly string[]
  onCreated: (space: WorkSpace) => void
  onCancel: () => void
  /** 만들기 답을 기다리는 중인가 — 감싼 쪽(모달)이 그동안 배경 클릭으로 닫지 않게. */
  onBusyChange?: (busy: boolean) => void
}

export function SpaceCreateForm({ connectionId, taken, onCreated, onCancel, onBusyChange }: SpaceCreateFormProps): React.JSX.Element {
  const [name, setName] = useState('')
  /** 사람이 친 접두사 — null 이면 아직 손대지 않음(추천을 보인다). */
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<WorkError | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  // setup 에서 다시 참으로 — StrictMode(개발 실행)는 setup·cleanup·setup 을 한 번 더 돌린다. cleanup 만 두면 alive 가 거짓으로 남아 답을 버린다(r1 D).
  useEffect(() => {
    alive.current = true
    nameInput.current?.focus()
    return () => { alive.current = false }
  }, [])
  useEffect(() => { onBusyChange?.(busy) }, [busy, onBusyChange])

  const suggestion = suggestLocalPrefix({ name, taken })
  const prefix = typed ?? suggestion ?? ''
  const prefixProblem = prefix.length === 0 ? null : localPrefixProblem({ prefix, taken })
  const nameProblem = name.trim().length === 0 ? null : localNameProblem(name)
  const ready = !busy && name.trim().length > 0 && nameProblem === null && prefix.length > 0 && prefixProblem === null
  const showNoSuggestion = typed === null && suggestion === null && name.trim().length > 0

  const submit = async (): Promise<void> => {
    if (!ready) return
    setBusy(true)
    setError(null)
    const cut = (reason: unknown): WorkResponse => ({ requestId: '', connectionId, ok: false, error: { kind: 'network', message: `요청이 끊겼습니다 — ${reason instanceof Error ? reason.message : String(reason)}`, status: null } })
    const response = await window.corral.workRequest({ requestId: `space-create:${connectionId}:${Date.now()}`, connectionId, call: { op: 'createSpace', name, prefix } }).catch(cut)
    if (!alive.current) return
    setBusy(false)
    if (response.ok && response.result.op === 'createSpace') {
      onCreated(response.result.space)
      return
    }
    setError(response.ok ? { kind: 'invalid_response', message: '만들기 결과를 읽지 못했습니다 — 목록을 새로 확인하세요.', status: null } : response.error)
  }

  return (
    <form
      className="connection-form space-create-form"
      data-space-create-form={connectionId}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) {
          event.stopPropagation()
          onCancel()
        }
      }}
    >
      <div className="connection-form-title">{SPACE_CREATE_COPY.title}</div>
      <label className="connection-field">
        {SPACE_CREATE_COPY.nameLabel}
        <input
          ref={nameInput}
          type="text"
          autoComplete="off"
          spellCheck={false}
          data-space-create-name=""
          value={name}
          placeholder={SPACE_CREATE_COPY.namePlaceholder}
          readOnly={busy}
          onChange={(event) => setName(event.target.value)}
        />
        {nameProblem === null ? null : <span className="connection-form-error" data-space-create-problem="name">{nameProblem}</span>}
      </label>
      <label className="connection-field">
        {SPACE_CREATE_COPY.prefixLabel}
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="characters"
          data-space-create-prefix=""
          data-space-create-prefix-source={typed === null ? 'suggested' : 'typed'}
          value={prefix}
          readOnly={busy}
          onChange={(event) => setTyped(event.target.value.toUpperCase())}
        />
        {prefixProblem === null ? null : <span className="connection-form-error" data-space-create-problem="prefix">{prefixProblem}</span>}
        {showNoSuggestion ? <span className="connection-field-hint" data-space-create-no-suggestion="">{SPACE_CREATE_COPY.noSuggestion}</span> : <span className="connection-field-hint">{SPACE_CREATE_COPY.prefixHint}</span>}
      </label>
      {error === null ? null : <div className="connection-form-error" data-space-create-error={error.kind} role="alert">{error.message}</div>}
      <div className="connection-form-actions">
        <button type="button" className="connection-btn is-ghost" onClick={onCancel} disabled={busy}>{SPACE_CREATE_COPY.cancel}</button>
        <button type="submit" className="connection-btn is-primary" data-space-create-save="" disabled={!ready}>{busy ? SPACE_CREATE_COPY.saving : SPACE_CREATE_COPY.save}</button>
      </div>
    </form>
  )
}

/** 연결 요약의 스페이스 목록에서 접두사만(아는 것만). 목록을 모르면 빈 목록 — 폼은 목록을 알 때만 연다. */
export function takenPrefixes(spaces: readonly { keyPrefix?: string }[] | null): string[] {
  return (spaces ?? []).flatMap((space) => (space.keyPrefix === undefined ? [] : [space.keyPrefix]))
}
