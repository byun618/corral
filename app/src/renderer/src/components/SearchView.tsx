// 검색 보기 (LIFE-803 C4) — 오른쪽 패널 몸통. 활성 worktree 에서 내용을 찾아 파일별로 묶어 보이고, 행을 누르면 그 줄로 연다(C5).
//
// · 입력칸 + 토글 3개(대소문자·단어·정규식 — `aria-pressed`). 입력 중엔 지연 검색, Enter 는 바로(IME 조합 중 Enter 는 검색하지 않는다).
// · 결과 = 파일 머리(이름·디렉터리·일치 수 — 접기/펴기) + 일치 줄 행(줄 번호·미리보기·일치 강조). 줄 번호·일치 수는 줄지 않는 칸(긴 경로에서도 보인다).
// · 상태(세션 — `content-search-session.ts`)는 App 이 든다 — 패널을 숨겨도 질의·결과가 그대로.
// · 키보드(CORR-42 C2·C3): 입력칸 Esc = 검색어 지우기 → 비었으면 닫기(`onDismiss`), ✕ = 지우고 입력칸으로. 결과는 VS Code 식 — 입력칸 ↓ = 첫 행,
//   행에서 ↑↓ = 화면 순서 이전/다음 행(접힌 파일의 줄은 그려지지 않아 건너뛴다), 첫 행 ↑·Esc = 입력칸, Enter = 그 행 클릭.
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ContentSearchFile, ContentSearchLine, ContentSearchOptions } from '../../../shared/content-search.js'
import type { SearchState } from '../content-search-session.js'
import type { ContentSearchApi } from '../hooks/useContentSearch.js'
import { Codicon, FileIcon } from './ExplorerIcons.js'
import './search.css'

export type SearchOpenInput = { rel: string; line: number; column: number; preview: boolean }

const TOGGLES: readonly { name: keyof ContentSearchOptions; label: string; icon: 'case-sensitive' | 'whole-word' | 'regex' }[] = [
  { name: 'caseSensitive', label: '대소문자 구분', icon: 'case-sensitive' },
  { name: 'wholeWord', label: '단어 단위로', icon: 'whole-word' },
  { name: 'regex', label: '정규식 사용', icon: 'regex' },
]

/** 결과 목록 대신 보일 글 — 목록을 그릴 상태면 null. 순수 함수(시험 대상). */
export function searchNotice(state: Pick<SearchState, 'root' | 'query' | 'status' | 'files' | 'error'>): string | null {
  if (state.root === null) return '열린 worktree 가 없습니다.'
  if (state.query === '') return null
  if (state.status === 'error') return `검색할 수 없습니다 — ${state.error ?? ''}`
  if (state.files.length > 0) return null
  if (state.status === 'searching') return '검색 중…'
  if (state.status === 'done') return '결과가 없습니다.'
  return null
}

/** 요약 — 「N개 파일에서 M개 결과」(일치 수가 부분값이면 「M개 이상」 — r1 R1-10). 결과가 없으면 null. */
export function searchSummary(state: Pick<SearchState, 'files' | 'matchCount' | 'matchCountExact'>): string | null {
  return state.files.length === 0 ? null : `${state.files.length}개 파일에서 ${state.matchCount}개${state.matchCountExact ? '' : ' 이상'} 결과`
}

export type PreviewSegment = { text: string; hit: boolean }

/** 미리보기 → 조각(강조 여부). 앞 공백은 첫 일치 앞까지만 걷는다. 앞이 잘린 줄은 「…」 로 시작하고 뒤가 잘린 줄은 「…」 로 끝난다. */
export function previewSegments(line: Pick<ContentSearchLine, 'preview' | 'ranges' | 'clippedStart' | 'clippedEnd'>): PreviewSegment[] {
  const firstHit = line.ranges.reduce((least, range) => Math.min(least, range.start), line.preview.length)
  let skip = 0
  while (skip < firstHit && (line.preview[skip] === ' ' || line.preview[skip] === '\t')) skip += 1
  const segments: PreviewSegment[] = line.clippedStart ? [{ text: '…', hit: false }] : []
  let at = skip
  for (const range of [...line.ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(range.start, at)
    if (range.end <= start) continue
    if (start > at) segments.push({ text: line.preview.slice(at, start), hit: false })
    segments.push({ text: line.preview.slice(start, range.end), hit: true })
    at = range.end
  }
  if (at < line.preview.length) segments.push({ text: line.preview.slice(at), hit: false })
  if (line.clippedEnd) segments.push({ text: '…', hit: false })
  return segments
}

/** 결과 행(파일 머리·줄 행) — 화면 순서 그대로. 키보드 이동의 대상(C3). */
const ROW_SELECTOR = '[data-search-row]'

export function SearchView({
  api,
  title,
  focusToken,
  onOpen,
  onDismiss,
}: {
  api: ContentSearchApi
  title: string | null
  focusToken: number
  onOpen: (input: SearchOpenInput) => void
  /** 빈 검색어에서 Esc — 보기를 닫는다(CORR-42 C2ⓑ — App 은 오른쪽 패널을 닫고 본문으로 포커스). */
  onDismiss?: () => void
}): React.JSX.Element {
  const { session, state } = api
  const inputRef = useRef<HTMLInputElement | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  /** 키보드 포커스를 받은 결과 행(`data-search-row` 값). 행이 결과 갱신으로 사라졌을 때 포커스를 입력칸으로 돌리는 데 쓴다(C3 상태 표). */
  const focusedRowRef = useRef<string | null>(null)
  const rowsOf = (): HTMLElement[] => [...(resultsRef.current?.querySelectorAll<HTMLElement>(ROW_SELECTOR) ?? [])]
  const focusRow = (element: HTMLElement): void => {
    element.focus({ preventScroll: true })
    element.scrollIntoView?.({ block: 'nearest' })
  }
  /** 검색어 지우기 — 세션이 세대를 올려 진행 중 요청을 버리고 결과를 비운다(C2ⓐ). */
  const clear = (): void => {
    session.setQuery('')
    inputRef.current?.focus()
  }
  // 포커스된 행이 결과 갱신(새 응답·worktree 전환·접기)으로 사라져 포커스가 `body` 로 떨어졌으면 입력칸으로 돌린다. 같은 `rel:line` 행이 남아 있으면
  // React 가 같은 요소를 두므로 포커스가 그대로다. 사용자가 다른 곳으로 옮겼으면(포커스가 body 가 아니다) 건드리지 않는다.
  useLayoutEffect(() => {
    const key = focusedRowRef.current
    if (key === null) return
    if (rowsOf().some((element) => element.dataset.searchRow === key)) return
    focusedRowRef.current = null
    const active = document.activeElement
    if (active === null || active === document.body) inputRef.current?.focus()
  }, [state.files, state.collapsed, state.root])
  // ⌘⇧F — 입력칸 포커스·기존 글 전체 선택(C7ⓐ).
  useEffect(() => {
    if (focusToken === 0) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusToken])
  const notice = searchNotice(state)
  const summary = searchSummary(state)
  return (
    <div className="search-view" data-search-view="" data-search-status={state.status}>
      <div className="explorer-section-head" data-search-head="">
        <span className="explorer-section-twistie" />
        <span className="explorer-section-title" title={title ?? undefined} data-search-title="">
          {title ?? '검색'}
        </span>
      </div>
      <div className="search-form">
        <div className="search-box">
          <input
            ref={inputRef}
            className="search-input"
            data-search-input=""
            type="text"
            spellCheck={false}
            placeholder="검색"
            aria-label="검색"
            value={state.query}
            disabled={state.root === null}
            onChange={(event) => session.setQuery(event.target.value)}
            onKeyDown={(event) => {
              // IME 조합 중 키(조합 확정 Enter·조합 취소 Esc 등)는 검색·지우기·이동이 아니다(C4ⓕ · CORR-42 C2ⓒ).
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Enter') {
                event.preventDefault()
                session.submit()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                if (state.query !== '') clear()
                else onDismiss?.()
              } else if (event.key === 'ArrowDown' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
                // 결과가 없으면(검색 중·결과 0) 커서 이동 기본 동작 그대로(C3ⓖ).
                const first = rowsOf()[0]
                if (first === undefined) return
                event.preventDefault()
                focusRow(first)
              }
            }}
          />
          {state.query !== '' && state.root !== null ? (
            <button type="button" className="search-toggle search-clear" data-search-clear="" title="검색어 지우기" aria-label="검색어 지우기" onClick={clear}>
              <Codicon name="close" />
            </button>
          ) : null}
          <div className="search-toggles">
            {TOGGLES.map((toggle) => (
              <button
                key={toggle.name}
                type="button"
                className="search-toggle"
                data-search-toggle={toggle.name}
                title={toggle.label}
                aria-label={toggle.label}
                aria-pressed={state.options[toggle.name]}
                onClick={() => session.setOption(toggle.name, !state.options[toggle.name])}
              >
                <Codicon name={toggle.icon} />
              </button>
            ))}
          </div>
        </div>
      </div>
      {state.status === 'searching' ? <div className="search-progress" data-search-progress="" role="progressbar" aria-label="검색 중" /> : null}
      {summary === null ? null : (
        <div className="search-summary" data-search-summary="">
          <span>{summary}</span>
          {state.truncated ? (
            <span className="search-truncated" data-search-truncated="">
              결과가 많아 일부만 보입니다
            </span>
          ) : null}
        </div>
      )}
      <div className="explorer-scroll search-scroll">
        {notice !== null ? (
          <div className="explorer-empty" data-search-empty={state.status}>
            {notice}
          </div>
        ) : (
          <div
            className="search-results"
            data-search-results=""
            ref={resultsRef}
            onFocus={(event) => {
              if (event.target instanceof HTMLElement && event.target.dataset.searchRow !== undefined) focusedRowRef.current = event.target.dataset.searchRow
            }}
            onBlur={(event) => {
              // 다른 곳으로 실제로 옮겼을 때만 지운다 — 행이 사라져 잃은 포커스는 위 레이아웃 효과가 입력칸으로 돌린다.
              if (event.relatedTarget !== null) focusedRowRef.current = null
            }}
            onKeyDown={(event) => {
              if (!(event.target instanceof HTMLElement) || event.target.dataset.searchRow === undefined) return
              if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
              const rows = rowsOf()
              const index = rows.indexOf(event.target)
              switch (event.key) {
                case 'ArrowDown': {
                  event.preventDefault()
                  const next = rows[index + 1]
                  if (next !== undefined) focusRow(next)
                  return
                }
                case 'ArrowUp': {
                  event.preventDefault()
                  const previous = rows[index - 1]
                  if (previous !== undefined) focusRow(previous)
                  else inputRef.current?.focus()
                  return
                }
                case 'Escape':
                  event.preventDefault()
                  inputRef.current?.focus()
                  return
                case 'Enter':
                  // 단추 기본 동작(클릭)을 막고 한 번만 누른다 — 줄 행 = 미리보기로 열기, 파일 머리 = 접기/펴기(C3ⓓ).
                  event.preventDefault()
                  event.target.click()
                  return
              }
            }}
          >
            {state.files.map((file) => (
              <FileGroup key={file.rel} file={file} collapsed={state.collapsed.has(file.rel)} onToggle={() => session.toggleCollapsed(file.rel)} onOpen={onOpen} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function FileGroup({ file, collapsed, onToggle, onOpen }: { file: ContentSearchFile; collapsed: boolean; onToggle: () => void; onOpen: (input: SearchOpenInput) => void }): React.JSX.Element {
  const slash = file.rel.lastIndexOf('/')
  const name = file.rel.slice(slash + 1)
  const dir = slash === -1 ? '' : file.rel.slice(0, slash)
  const count = file.lines.reduce((sum, line) => sum + line.matches, 0)
  const exact = file.lines.every((line) => line.matchesExact)
  return (
    <div className="search-file" data-search-file={file.rel}>
      <button type="button" className="search-file-head" data-search-row={`head:${file.rel}`} aria-expanded={!collapsed} title={file.rel} onClick={onToggle}>
        <span className={`explorer-twistie is-collapsible${collapsed ? ' is-collapsed' : ''}`}>
          <Codicon name="chevron-down" />
        </span>
        <FileIcon name={name} />
        <span className="search-file-label">
          <span className="search-file-name">{name}</span>
          <span className="search-file-dir">{dir}</span>
        </span>
        <span className="search-file-count" data-search-file-count={count} data-search-file-count-exact={exact ? 'true' : 'false'}>
          {exact ? count : `${count}+`}
        </span>
      </button>
      {collapsed
        ? null
        : file.lines.map((line) => (
            <button
              key={line.line}
              type="button"
              className="search-line"
              data-search-line={`${file.rel}:${line.line}`}
              data-search-row={`line:${file.rel}:${line.line}`}
              title={`${file.rel}:${line.line}:${line.column}`}
              onClick={() => onOpen({ rel: file.rel, line: line.line, column: line.column, preview: true })}
              onDoubleClick={() => onOpen({ rel: file.rel, line: line.line, column: line.column, preview: false })}
            >
              <span className="search-line-text">
                {previewSegments(line).map((segment, index) =>
                  segment.hit ? (
                    <mark key={index} className="search-hit" data-search-hit="">
                      {segment.text}
                    </mark>
                  ) : (
                    <span key={index}>{segment.text}</span>
                  ),
                )}
              </span>
              <span className="search-line-no" data-search-line-no={line.line}>
                {line.line}
              </span>
            </button>
          ))}
    </div>
  )
}
