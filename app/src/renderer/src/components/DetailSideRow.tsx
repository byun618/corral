// 상세 사이드바 칸 한 줄 (CORR-18 C9·C13) — 이름 · 값 · 그 칸의 쓰기 상태(저장 중·대기·보내지 않음). 두 칸 격자(`.issue-fields`) 안에 놓는다.
// 종류 칸(CORR-19)·부모 칸·우선순위… 가 같은 줄 모양을 쓴다.
import type { SlotState } from '../hooks/useTaskDetail.js'

/** 칸의 쓰기 상태 글 — 없으면 그리지 않는다. */
export function SlotNote({ state }: { state: SlotState | undefined }): React.JSX.Element | null {
  if (state === undefined) return null
  const text = state.state === 'saving' ? '저장 중…' : state.state === 'waiting' ? '대기 — 앞 변경 확인 뒤 저장' : state.message
  return <span className={`issue-slot-note is-${state.state}`} data-slot-state={state.state} role={state.state === 'dropped' ? 'status' : undefined}>{text}</span>
}

export function DetailSideRow({ label, field, slot, children }: {
  label: string
  /** 칸 이름 — `data-side-row`. */
  field: string
  slot?: SlotState
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <span className="issue-field-label" data-side-label={field}>{label}</span>
      <span className="issue-field-value issue-side-value" data-side-row={field}>
        {children}
        <SlotNote state={slot} />
      </span>
    </>
  )
}
