// 일괄 막대 · 키 안내 줄 (CORR-31 C5·C9) — 그리기만. 상태·쓰기는 `useTaskBulk`, 막힘·항목은 `bulk-model.ts`.
// 막대는 보기 영역 아래 한 줄: 「N건 선택」 · 상태 ▾ · 우선순위 ▾ · 배치 ▾ · 부모 ▾ · 보관 · 해제. 막힌 동작은 흐림(aria-disabled) + 이유(title, 아래 이유 줄) —
// 눌러도 고르기가 열리지 않고 쓰기 0, 이유만 알린다(R1).
import { createPortal } from 'react-dom'
import { BULK_ACTION_LABEL, type BulkAction, type BulkGate, type BulkMenu, type BulkPick } from '../bulk-model.js'
import { anchorAboveOf } from '../hooks/useItemOps.js'
import type { TaskBulkModel } from '../hooks/useTaskBulk.js'
import { ContextMenu } from './ContextMenu.js'

const PICKED: Exclude<BulkAction, 'archive'>[] = ['status', 'priority', 'placement', 'parent']

export function TaskBulkBar({ count, gateOf, menuOf, bulk, onBlocked, onClear }: {
  count: number
  gateOf: (action: BulkAction) => BulkGate
  menuOf: (action: Exclude<BulkAction, 'archive'>) => BulkMenu
  bulk: TaskBulkModel
  /** 막힌 동작을 누름 — 이유를 알린다(쓰기 0). */
  onBlocked: (reason: string) => void
  onClear: () => void
}): React.JSX.Element {
  const reasons = (['status', 'priority', 'placement', 'parent', 'archive'] as const).flatMap((action) => {
    const gate = gateOf(action)
    return gate.state === 'off' ? [{ action, reason: gate.reason }] : []
  })
  const button = (action: BulkAction): React.JSX.Element => {
    const gate = gateOf(action)
    const off = gate.state === 'off'
    return (
      <button
        key={action}
        type="button"
        className={`tasks-bulk-btn${off ? ' is-disabled' : ''}`}
        data-bulk-action={action}
        aria-disabled={off ? true : undefined}
        aria-haspopup={action === 'archive' ? undefined : 'menu'}
        title={off ? gate.reason : undefined}
        onClick={(event) => {
          if (gate.state === 'off') { onBlocked(gate.reason); return }
          if (action === 'archive') { bulk.run({ action, pick: { kind: 'archive' } }); return }
          if (bulk.picker?.action === action) { bulk.close(); return }
          bulk.open({ action, anchor: anchorAboveOf(event.currentTarget) })
        }}
      >{BULK_ACTION_LABEL[action]}{action === 'archive' ? '' : ' ▾'}</button>
    )
  }
  const { picker } = bulk
  const menu = picker === null ? null : menuOf(picker.action)
  return (
    <div className="tasks-bulk" data-bulk-bar="" role="toolbar" aria-label="일괄 동작">
      <div className="tasks-bulk-line">
        <span className="tasks-bulk-count" data-bulk-count={count}>{count}건 선택</span>
        {PICKED.map(button)}
        {button('archive')}
        <span className="tasks-head-spacer" />
        <button type="button" className="tasks-bulk-btn" data-bulk-clear="" onClick={onClear} title="선택 해제 (Esc)">해제</button>
      </div>
      {reasons.length === 0 ? null : (
        <div className="tasks-bulk-reasons" data-bulk-reasons="">
          {reasons.map((entry) => <span key={entry.action} data-bulk-reason={entry.action}>{BULK_ACTION_LABEL[entry.action]}: {entry.reason}</span>)}
        </div>
      )}
      {picker === null || menu === null ? null : createPortal(
        <ContextMenu
          key={picker.seq}
          x={picker.anchor.x}
          y={picker.anchor.y}
          above
          entries={menu.entries}
          attrs={{ 'data-bulk-menu': picker.action }}
          toggleSelector={`[data-bulk-action="${picker.action}"]`}
          onClose={bulk.close}
          onAction={(id) => {
            const pick: BulkPick | null = menu.pickOf(id)
            if (pick !== null) bulk.choose({ current: picker, pick })
          }}
        />,
        document.body,
      )}
    </div>
  )
}

/**
 * 키 안내 줄(C5) — 지금 쓸 수 있는 키만. 다중 선택이 있으면 그 맥락의 키. 「작업 중」 보기·빈 목록이면 이동 키 안내를 뺀다.
 * 쓰기 막힘으로 안 듣는 키도 빼거나 흐리지 않는다 — 누르면 메뉴·막대가 이유를 보인다.
 */
export function TaskKeyHints({ selected, navigable, board }: { selected: number; navigable: boolean; board: boolean }): React.JSX.Element {
  const keys: [string, string][] = selected > 0
    ? [[board ? 'J K ↑↓←→' : 'J K ↑↓', '이동'], ['⇧+이동 · ⇧클릭', '범위'], ['X · ⌘클릭', '선택'], ['S', '상태'], ['P', '우선순위'], ['Esc', '해제']]
    : [
        ...(navigable ? [[board ? 'J K ↑↓←→' : 'J K ↑↓', '이동'], ['Enter', '열기'], ['X', '선택'], ['S', '상태'], ['P', '우선순위'], ['D', '마감'], ['⇧F10', '메뉴']] satisfies [string, string][] : []),
        ['C', '만들기'],
        ['/', '검색'],
      ]
  return (
    <div className="tasks-keys" data-tasks-keys={selected > 0 ? 'selection' : navigable ? 'nav' : 'basic'} aria-label="키 안내">
      {selected > 0 ? <span className="tasks-keys-context" data-keys-context="">{selected}건 선택</span> : null}
      {keys.map(([key, label]) => (
        <span key={key} className="tasks-keys-entry"><kbd>{key}</kbd>{label}</span>
      ))}
    </div>
  )
}
