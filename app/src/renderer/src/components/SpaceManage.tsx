// 스페이스 고치기·보관·꺼내기·삭제 (LIFE-862 C11ⓔ) — 설정 › 연결 카드의 스페이스 행이 쓴다.
//
// 능력이 숨김이면(LA·Jira) 단추가 없고, 흐림이면 이유와 함께 막힌다. 보내기는 계약 연산(`workRequest`)이고, 성공하면 main 이 스페이스 목록을 고쳐 설정을 다시 밀어 준다.
// 보관된 스페이스는 기본 목록(설정의 스페이스)에 없다 — 카드가 `listSpaces` archived only 로 따로 읽어 「보관된 스페이스」 로 보인다(꺼내기·삭제).
// 삭제는 접두사를 쳐야 확인 단추가 켜진다(D6) — 저장소가 같은 값을 다시 견준다.
import { useEffect, useState } from 'react'
import type { WorkCall, WorkCapabilities, WorkCapability, WorkResult, WorkSpace } from '../../../shared/work.js'

type Sent = { ok: true; result: WorkResult } | { ok: false; message: string }

async function send({ connectionId, call }: { connectionId: string; call: WorkCall }): Promise<Sent> {
  try {
    const response = await window.corral.workRequest({ requestId: `space-manage:${call.op}:${connectionId}:${Date.now()}`, connectionId, call })
    return response.ok ? { ok: true, result: response.result } : { ok: false, message: response.error.message }
  } catch (reason) {
    return { ok: false, message: `요청이 끊겼습니다 — ${reason instanceof Error ? reason.message : String(reason)}` }
  }
}

/** 단추 하나의 상태 — 숨김이면 null(그리지 않는다), 흐림이면 이유. */
function gate(capability: WorkCapability | undefined): { reason: string | null } | null {
  if (capability === undefined || capability.state === 'hidden') return null
  return { reason: capability.state === 'disabled' ? capability.reason : null }
}

export type SpaceTarget = { key: string; name: string; prefix: string }

/** 스페이스 행 오른쪽 단추 — 고치기·보관(또는 꺼내기)·삭제. 고치기 폼·삭제 확인을 연다. `onDone` = 쓰기가 성공했다(카드가 보관 목록을 다시 읽는다). */
export function SpaceActions({ connectionId, capabilities, space, archived, onDone }: {
  connectionId: string
  capabilities: WorkCapabilities | null
  space: SpaceTarget
  archived: boolean
  onDone: () => void
}): React.JSX.Element | null {
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const update = archived ? null : gate(capabilities?.spaceUpdate)
  const archive = gate(capabilities?.spaceArchive)
  const remove = gate(capabilities?.spaceDelete)
  if (update === null && archive === null && remove === null) return null
  const toggleArchive = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    const sent = await send({ connectionId, call: archived ? { op: 'unarchiveSpace', spaceKey: space.key } : { op: 'archiveSpace', spaceKey: space.key } })
    setBusy(false)
    if (sent.ok) onDone()
    else setError(sent.message)
  }
  return (
    <>
      <span className="connection-space-actions">
        {update === null ? null : <button type="button" className="connection-link" data-space-edit={space.key} disabled={update.reason !== null || busy} title={update.reason ?? undefined} onClick={() => setEditing((value) => !value)}>고치기</button>}
        {archive === null ? null : (
          <button type="button" className="connection-link" data-space-archive={archived ? undefined : space.key} data-space-unarchive={archived ? space.key : undefined} disabled={archive.reason !== null || busy} title={archive.reason ?? undefined} onClick={() => void toggleArchive()}>
            {archived ? '꺼내기' : '보관'}
          </button>
        )}
        {remove === null ? null : <button type="button" className="connection-link is-danger" data-space-delete={space.key} disabled={remove.reason !== null || busy} title={remove.reason ?? undefined} onClick={() => setDeleting(true)}>삭제</button>}
      </span>
      {error === null ? null : <span className="connection-space-error" role="alert" data-space-manage-error={space.key}>{error}</span>}
      {editing ? <SpaceEditForm connectionId={connectionId} space={space} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onDone() }} /> : null}
      {deleting ? <SpaceDeleteConfirm connectionId={connectionId} space={space} onClose={() => setDeleting(false)} onDone={() => { setDeleting(false); onDone() }} /> : null}
    </>
  )
}

/** 이름·설명 고치기 — 지금 설명은 열 때 출처에서 읽는다(설정의 스페이스 목록엔 설명이 없다). 바뀐 칸만 보낸다. 설명을 비우면 지운다. */
function SpaceEditForm({ connectionId, space, onClose, onDone }: { connectionId: string; space: SpaceTarget; onClose: () => void; onDone: () => void }): React.JSX.Element {
  const [name, setName] = useState(space.name)
  const [description, setDescription] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void send({ connectionId, call: { op: 'listSpaces', archived: 'all' } }).then((sent) => {
      if (!live) return
      const found = sent.ok && sent.result.op === 'listSpaces' ? sent.result.spaces.find((entry: WorkSpace) => entry.key === space.key) : undefined
      const current = found?.description ?? ''
      setLoaded(current)
      setDescription(current)
    })
    return () => { live = false }
  }, [connectionId, space.key])
  const save = async (): Promise<void> => {
    if (busy || description === null) return
    const nameChanged = name.trim() !== space.name
    const descriptionChanged = description.trim() !== (loaded ?? '')
    if (!nameChanged && !descriptionChanged) { onClose(); return }
    setBusy(true)
    setError(null)
    const trimmed = description.trim()
    const sent = await send({
      connectionId,
      call: { op: 'updateSpace', spaceKey: space.key, ...(nameChanged ? { name: name.trim() } : {}), ...(descriptionChanged ? { description: trimmed.length === 0 ? null : trimmed } : {}) },
    })
    setBusy(false)
    if (sent.ok) onDone()
    else setError(sent.message)
  }
  return (
    <form className="connection-form space-edit-form" data-space-edit-form={space.key} onSubmit={(event) => { event.preventDefault(); void save() }}>
      <label className="connection-field">
        <span className="connection-field-label">이름</span>
        <input className="connection-input" data-space-edit-name="" value={name} onChange={(event) => setName(event.target.value)} spellCheck={false} />
      </label>
      <label className="connection-field">
        <span className="connection-field-label">설명</span>
        <input className="connection-input" data-space-edit-description="" value={description ?? ''} placeholder={description === null ? '불러오는 중…' : '비우면 설명을 지웁니다'} disabled={description === null} onChange={(event) => setDescription(event.target.value)} spellCheck={false} />
      </label>
      <div className="connection-form-hint">접두사({space.prefix})는 바꿀 수 없습니다 — 작업 키가 접두사로 만들어집니다.</div>
      {error === null ? null : <div className="connection-form-error" data-space-edit-error="">{error}</div>}
      <div className="connection-form-actions">
        <button type="button" className="connection-btn is-ghost" onClick={onClose} disabled={busy}>취소</button>
        <button type="submit" className="connection-btn is-primary" data-space-edit-save="" disabled={busy || description === null || name.trim().length === 0}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </form>
  )
}

/** 스페이스 삭제 확인 — 접두사를 쳐야(대소문자 무관) 확인 단추가 켜진다. 거절 사유는 대화창 안에 보인다. */
function SpaceDeleteConfirm({ connectionId, space, onClose, onDone }: { connectionId: string; space: SpaceTarget; onClose: () => void; onDone: () => void }): React.JSX.Element {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = typed.trim().toUpperCase() === space.prefix.toUpperCase()
  const confirm = async (): Promise<void> => {
    if (!matches || busy) return
    setBusy(true)
    setError(null)
    const sent = await send({ connectionId, call: { op: 'deleteSpace', spaceKey: space.key, confirmPrefix: typed.trim() } })
    setBusy(false)
    if (sent.ok) onDone()
    else setError(sent.message)
  }
  return (
    <div className="modal-scrim" data-modal-scrim="" onClick={() => { if (!busy) onClose() }}>
      <div className="modal modal-confirm" role="dialog" aria-label="스페이스 삭제 확인" data-space-delete-confirm={space.key} onClick={(event) => event.stopPropagation()}>
        <div className="modal-head modal-head-plain">
          <h2 className="modal-title">{space.name} 스페이스를 지울까요?</h2>
          <button type="button" className="modal-close" aria-label="닫기" disabled={busy} onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <p className="modal-desc">이 스페이스의 작업(보관된 것 포함)과 그 코멘트·변경 기록·연결·작업 링크를 모두 지웁니다. 되돌릴 수 없습니다.</p>
          <label className="connection-field">
            <span className="connection-field-label">확인하려면 접두사 {space.prefix} 를 치세요</span>
            <input className="connection-input" data-space-delete-input="" value={typed} onChange={(event) => setTyped(event.target.value)} spellCheck={false} autoFocus />
          </label>
        </div>
        {error === null ? null : <p className="modal-note" data-space-delete-error="" role="alert">{error}</p>}
        <div className="modal-footer">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>취소</button>
          <button type="button" className="btn-danger" data-space-delete-ok="" disabled={!matches || busy} onClick={() => void confirm()}>{busy ? '지우는 중…' : '삭제'}</button>
        </div>
      </div>
    </div>
  )
}

/** 보관된 스페이스 — 카드 아래 따로(기본 목록엔 없다). `seq`·설정의 스페이스 목록이 바뀌면 다시 읽는다. 없으면 아무것도 그리지 않는다. */
export function ArchivedSpaces({ connectionId, capabilities, seq, onDone }: { connectionId: string; capabilities: WorkCapabilities | null; seq: string; onDone: () => void }): React.JSX.Element | null {
  const [spaces, setSpaces] = useState<WorkSpace[]>([])
  const [error, setError] = useState<string | null>(null)
  const shown = capabilities !== null && capabilities.spaceArchive.state !== 'hidden'
  useEffect(() => {
    if (!shown) return
    let live = true
    void send({ connectionId, call: { op: 'listSpaces', archived: 'only' } }).then((sent) => {
      if (!live) return
      if (sent.ok && sent.result.op === 'listSpaces') { setSpaces(sent.result.spaces); setError(null) }
      else setError(sent.ok ? '출처 응답 모양이 다릅니다.' : sent.message)
    })
    return () => { live = false }
  }, [connectionId, seq, shown])
  if (!shown || (spaces.length === 0 && error === null)) return null
  return (
    <div className="connection-archived-spaces" data-archived-spaces={connectionId}>
      <div className="connection-spaces-title">보관된 스페이스</div>
      {error === null ? null : <span className="connection-space-error" role="alert">{error}</span>}
      {spaces.map((space) => (
        <div key={space.key} className="connection-space is-hidden" data-archived-space={space.key}>
          <span className="connection-space-name">{space.name}</span>
          <SpaceActions connectionId={connectionId} capabilities={capabilities} space={{ key: space.key, name: space.name, prefix: space.keyPrefix ?? space.key }} archived onDone={onDone} />
        </div>
      ))}
    </div>
  )
}
