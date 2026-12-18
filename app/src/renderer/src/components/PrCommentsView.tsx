// PR 보기 (LIFE-811) — 오른쪽 패널 몸통. 활성 worktree 의 PR 에 달린 리뷰 · 줄 코멘트 스레드 · 일반 코멘트를 읽기만 한다(답글·해소·머지 입력 없음).
//
// · 머리: `PR #n · <상태>` + GitHub 열기 + 새로고침(C6). 탐색기·소스 제어와 같은 머리 줄(`explorer-section-head`).
// · 상태마다 다른 글(C5) — 「없다」(PR 없음·코멘트 0건) 와 「못 본다」(gh 없음·미인증·실패) 를 가른다.
// · 본문은 `MarkdownView`(C7) — raw HTML 은 글자, 이미지는 대체 글자(원격 src 를 가진 img 없음), 링크는 http·https 만 바깥 열기.
// · 해소된 스레드는 기본 접힘(펼칠 수 있다). 접힘은 메모리(세션 동안).
// · 스레드 위치(경로:줄)를 누르면 그 worktree 의 그 파일을 그 줄로 연다(CORR-40 — 검색 결과 열기와 같은 길, 줄 없음이면 파일만). 접기/펼치기는 꺾쇠·위치 밖 머리.
// · 미해소 스레드를 골라(또는 「미해소 전부」) 그 worktree 의 에이전트 pane 에 보낸다(CORR-40) — diff 메모 확인 단계(`SendConfirm`)·배달 상태 글을 같이 쓴다.
//   확인 단계는 연 순간의 본문을 붙든다(보인 글 = 나가는 글). 고름·결과는 worktree 별 저장소(`pr-send-store.ts`).
import { useEffect, useState, useSyncExternalStore } from 'react'
import { PR_COMMENTS_LEAD } from '../../../shared/diff-notes.js'
import { PR_COMMENTS_ERROR_LABEL, PR_REVIEW_STATE_LABEL, type PrComment, type PrComments, type PrCommentsResult, type PrThread } from '../../../shared/pr-comments.js'
import { formatPrCommentsBody, keepChosen, unresolvedThreads } from '../../../shared/pr-comments-send.js'
import { PR_STATE_LABEL, type PrInfo } from '../../../shared/pr-status.js'
import type { WorktreeRow } from '../../../shared/types.js'
import type { PrCommentsApi } from '../hooks/usePrComments.js'
import type { SearchOpenRequest } from '../hooks/useSearchOpen.js'
import { linkAction } from '../markdown.js'
import { cancelPrComments, prSends, sendPrComments } from '../pr-send-store.js'
import { SendConfirm, sendResultText } from './DiffNotes.js'
import { Codicon } from './ExplorerIcons.js'
import { MarkdownView } from './MarkdownView.js'
import './pr-comments.css'
import './scm.css'

const NO_KEY = (): void => undefined

function openExternal(url: string): void {
  const action = linkAction(url)
  if (action.kind === 'external') window.open(action.url, '_blank', 'noopener')
}

function timeLabel(at: string | null): string {
  if (at === null) return ''
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })
}

/** 몸통 대신 보일 글 — 내용을 그릴 상태면 null. 순수 함수(시험 대상). */
export function prCommentsNotice({ path, state }: Pick<PrCommentsApi, 'path' | 'state'>): string | null {
  if (path === null || state.kind === 'idle') return '열린 worktree 가 없습니다.'
  if (state.kind === 'loading') return 'PR 코멘트를 불러오는 중…'
  return resultNotice(state.result)
}

function resultNotice(result: PrCommentsResult): string | null {
  switch (result.kind) {
    case 'none':
      return '이 브랜치에 PR 이 없습니다.'
    case 'rejected':
      return `조회할 수 없습니다 — ${result.reason}`
    case 'error':
      return result.error === 'failed' ? `${PR_COMMENTS_ERROR_LABEL.failed} — ${result.message}` : PR_COMMENTS_ERROR_LABEL[result.error]
    case 'comments': {
      const { reviews, threads, comments, more } = result.comments
      return reviews.length + threads.length + comments.length + more.reviews + more.threads + more.comments === 0 ? '이 PR 에 리뷰 코멘트가 없습니다.' : null
    }
  }
}

/** 확인 단계를 연 순간 붙든 것 — 그 worktree·본문·실린 스레드. */
type PrConfirm = { root: string; body: string; threads: readonly string[] }

/** `worktree` = 활성 worktree 행(에이전트 pane 후보). `onOpen` = 위치 열기(App 이 검색 결과 열기와 같은 `useSearchOpen` 으로 잇는다). */
export function PrCommentsView({ api, title, worktree, onOpen }: { api: PrCommentsApi; title: string | null; worktree: WorktreeRow | null; onOpen: (input: SearchOpenRequest) => void }): React.JSX.Element {
  const { path, state } = api
  const pr = state.kind === 'ready' && state.result.kind === 'comments' ? state.result.pr : null
  const notice = prCommentsNotice(api)
  const busy = state.kind === 'loading' || (state.kind === 'ready' && state.refreshing)
  useSyncExternalStore(prSends.subscribe, prSends.getVersion)
  const threads = state.kind === 'ready' && state.result.kind === 'comments' ? state.result.comments.threads : null
  // 새로고침 결과가 올 때마다 고름을 지금 목록에 맞춘다 — 해소·사라진 스레드는 빠진다(C3ⓓ).
  useEffect(() => {
    if (path !== null && threads !== null) prSends.prune({ root: path, keep: new Set(unresolvedThreads(threads).map((thread) => thread.id)) })
  }, [path, threads])
  const [confirm, setConfirm] = useState<PrConfirm | null>(null)
  // 확인 단계는 연 worktree 의 것 — worktree 가 바뀌면 닫는다(돌아와도 다시 열리지 않는다).
  useEffect(() => {
    if (confirm !== null && confirm.root !== path) setConfirm(null)
  }, [confirm, path])
  const target = worktree !== null && worktree.path === path ? worktree : null
  return (
    <div className="pr-view" data-pr-view="" data-pr-busy={busy ? '' : undefined}>
      <div className="explorer-section-head" data-pr-head="">
        <span className="explorer-section-twistie" />
        <span className="explorer-section-title" title={title ?? undefined} data-pr-title="">
          {pr === null ? 'PR' : `PR #${pr.number} · ${PR_STATE_LABEL[pr.state]}`}
        </span>
        <div className="explorer-toolbar">
          <button type="button" className="explorer-tool" data-pr-open="" title="GitHub 에서 열기" aria-label="GitHub 에서 열기" disabled={pr === null} onClick={() => { if (pr !== null) openExternal(pr.url) }}>
            <Codicon name="link-external" />
          </button>
          <button type="button" className="explorer-tool" data-pr-refresh="" title="새로고침" aria-label="새로고침" disabled={path === null} onClick={api.refresh}>
            <Codicon name="refresh" />
          </button>
        </div>
      </div>
      <div className="explorer-scroll pr-scroll">
        {notice !== null ? (
          <div className="explorer-empty" data-pr-empty="">
            {notice}
          </div>
        ) : state.kind === 'ready' && state.result.kind === 'comments' ? (
          <PrCommentsBody root={path} pr={state.result.pr} comments={state.result.comments} onOpen={onOpen} onSend={setConfirm} />
        ) : null}
      </div>
      {path === null ? null : <PrSendResult root={path} />}
      {confirm !== null && confirm.root === path && target !== null ? (
        <SendConfirm
          worktree={target}
          title={`코멘트 스레드 ${confirm.threads.length}개 보내기`}
          label="PR 코멘트 보내기 확인"
          lead={PR_COMMENTS_LEAD}
          body={confirm.body}
          shrink="고른 스레드를 줄이세요"
          busy={prSends.busy(confirm.root)}
          onSend={(paneId) => void sendPrComments({ root: confirm.root, paneId, text: confirm.body, threads: confirm.threads })}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </div>
  )
}

/** 배달 상태 글 — 그 worktree 의 마지막 보내기. 다른 worktree PR 보기에는 그리지 않는다(저장소가 worktree 별). */
function PrSendResult({ root }: { root: string }): React.JSX.Element | null {
  const send = prSends.sendOf(root)
  if (send === null) return null
  return (
    <div className={`scm-diff-notice diff-notes-result is-${send.state}`} data-pr-send-result={send.state} data-pr-send-reason={send.reason ?? undefined}>
      <span className="diff-notes-result-text">{sendResultText({ send, delivered: `들어감 — 코멘트 스레드 ${send.threads.length}개를 보냈습니다` })}</span>
      {send.state === 'queued' ? (
        <button type="button" className="diff-note-btn" data-pr-send-cancel="" onClick={() => cancelPrComments(root)}>취소</button>
      ) : send.state === 'sending' ? null : (
        <button type="button" className="diff-note-btn" data-pr-send-dismiss="" onClick={() => prSends.dismiss(root)}>닫기</button>
      )}
    </div>
  )
}

function PrCommentsBody({ root, pr, comments, onOpen, onSend }: { root: string | null; pr: PrInfo; comments: PrComments; onOpen: (input: SearchOpenRequest) => void; onSend: (confirm: PrConfirm) => void }): React.JSX.Element {
  const unresolved = unresolvedThreads(comments.threads)
  const chosen = root === null ? new Set<string>() : keepChosen({ chosen: prSends.chosenOf(root), threads: comments.threads })
  const allChosen = unresolved.length > 0 && unresolved.every((thread) => chosen.has(thread.id))
  const sending = root !== null && prSends.busy(root)
  const tools =
    root === null || unresolved.length === 0 ? null : (
      <span className="pr-send-tools" data-pr-send-tools="">
        <button type="button" className="scm-diff-open" data-pr-choose-all="" aria-pressed={allChosen} title={allChosen ? '미해소 스레드 고름을 모두 풉니다' : '미해소 스레드를 모두 고릅니다'} onClick={() => prSends.setAll({ root, ids: unresolved.map((thread) => thread.id), on: !allChosen })}>
          미해소 전부
        </button>
        <button
          type="button"
          className="scm-diff-open"
          data-pr-send=""
          data-pr-send-count={chosen.size}
          disabled={chosen.size === 0 || sending}
          title={sending ? '보내는 중입니다' : chosen.size === 0 ? '고른 미해소 스레드가 없습니다' : '고른 미해소 스레드를 이 worktree 의 에이전트에게 보내기'}
          onClick={() => {
            // 연 순간의 본문을 붙든다 — 확인 단계가 열려 있는 동안 새로고침으로 코멘트가 바뀌어도 보인 글이 그대로 나간다(C5ⓒ).
            const picked = unresolved.filter((thread) => chosen.has(thread.id))
            onSend({ root, body: formatPrCommentsBody({ pr: pr.number, threads: picked }), threads: picked.map((thread) => thread.id) })
          }}
        >
          보내기 {chosen.size}
        </button>
      </span>
    )
  return (
    <div className="pr-body" data-pr-body="">
      <Section id="reviews" title="리뷰" count={comments.reviews.length} more={comments.more.reviews} url={pr.url}>
        {comments.reviews.map((review) => (
          <article key={review.id} className="pr-item" data-pr-review={review.state} data-pr-minimized={review.minimized ? '' : undefined}>
            <ItemHead comment={review} badge={<span className={`pr-badge is-${review.state.toLowerCase()}`} data-pr-review-state="">{PR_REVIEW_STATE_LABEL[review.state]}</span>} />
            {review.body.trim() === '' && !review.minimized ? null : <CommentBody comment={review} />}
          </article>
        ))}
      </Section>
      <Section id="threads" title="줄 코멘트" count={comments.threads.length} more={comments.more.threads} url={pr.url} tools={tools}>
        {comments.threads.map((thread) => (
          <ThreadView
            key={thread.id}
            thread={thread}
            picked={root === null || thread.resolved ? null : chosen.has(thread.id)}
            onPick={() => { if (root !== null) prSends.toggle({ root, id: thread.id }) }}
            onOpen={() => onOpen(thread.line === null ? { rel: thread.path, line: null, preview: true } : { rel: thread.path, line: thread.line, column: 1, preview: true })}
          />
        ))}
      </Section>
      <Section id="comments" title="일반 코멘트" count={comments.comments.length} more={comments.more.comments} url={pr.url}>
        {comments.comments.map((comment) => (
          <article key={comment.id} className="pr-item" data-pr-comment="" data-pr-minimized={comment.minimized ? '' : undefined}>
            <ItemHead comment={comment} badge={null} />
            <CommentBody comment={comment} />
          </article>
        ))}
      </Section>
    </div>
  )
}

function Section({ id, title, count, more, url, tools = null, children }: { id: string; title: string; count: number; more: number; url: string; tools?: React.ReactNode; children: React.ReactNode }): React.JSX.Element | null {
  if (count === 0 && more === 0) return null
  return (
    <section className="pr-section" data-pr-section={id}>
      <div className="pr-section-head">
        <span className="pr-section-title">{title}</span>
        {tools}
        <span className="scm-count" data-pr-count={count}>
          {count}
        </span>
      </div>
      {children}
      {more > 0 ? <MoreLink count={more} url={url} /> : null}
    </section>
  )
}

function MoreLink({ count, url }: { count: number; url: string }): React.JSX.Element {
  return (
    <a className="pr-more" href={url} data-pr-more={count} onClick={(event) => { event.preventDefault(); openExternal(url) }}>
      {count}건 더 — GitHub 에서 보기
    </a>
  )
}

function ItemHead({ comment, badge }: { comment: PrComment; badge: React.ReactNode }): React.JSX.Element {
  return (
    <div className="pr-item-head">
      <span className="pr-author" data-pr-author="">{comment.author ?? 'ghost'}</span>
      {badge}
      <a className="pr-time" href={comment.url} title={comment.at ?? undefined} onClick={(event) => { event.preventDefault(); openExternal(comment.url) }}>
        {timeLabel(comment.at)}
      </a>
    </div>
  )
}

function Body({ source }: { source: string }): React.JSX.Element {
  return <MarkdownView source={source} keyPattern={null} onOpenKey={NO_KEY} className="pr-md" />
}

/** GitHub 에서 숨긴(minimized) 코멘트는 본문 대신 숨김 표시 — 리뷰·스레드 답글·일반 코멘트 모두(리뷰 r1 A4). */
function CommentBody({ comment }: { comment: PrComment }): React.JSX.Element {
  return comment.minimized ? <div className="pr-hidden" data-pr-hidden="">숨긴 코멘트 — GitHub 에서 보기</div> : <Body source={comment.body} />
}

export function threadLocation(thread: Pick<PrThread, 'path' | 'line'>): string {
  return thread.line === null ? `${thread.path} · 줄 없음` : `${thread.path}:${thread.line}`
}

/** `picked` = 보내기 고름(미해소 스레드만 — 해소된 스레드는 null 로 고르기 칸이 없다). */
function ThreadView({ thread, picked, onPick, onOpen }: { thread: PrThread; picked: boolean | null; onPick: () => void; onOpen: () => void }): React.JSX.Element {
  // 해소된 스레드는 기본 접힘(C6). 사용자가 직접 접거나 펼치기 전까지는 `resolved` 에서 파생 — 새로고침으로 해소↔미해소가 바뀌면 따라간다(리뷰 r2 B1).
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? !thread.resolved
  const first = thread.comments[0]
  // 좁은 패널에서 줄 표시는 잘리지 않고, 경로는 디렉터리만 준다 — 파일 이름은 파일 이름 + 줄이 칸보다 길 때만 준다(게이트 ① 수정 1).
  const cut = thread.path.lastIndexOf('/') + 1
  const dir = thread.path.slice(0, cut)
  const file = thread.path.slice(cut)
  return (
    <article className="pr-thread" data-pr-thread={thread.id} data-pr-resolved={thread.resolved ? '' : undefined} data-pr-outdated={thread.outdated ? '' : undefined} data-pr-thread-open={open ? '' : undefined}>
      {/* 머리 누름 = 접기/펼치기(꺾쇠 단추의 누름도 여기로 올라온다). 위치·고르기 칸은 자기 일만 하고 올려 보내지 않는다(C1ⓒ·C3ⓕ). */}
      <div className="pr-thread-head" onClick={() => setChosen(!open)}>
        {picked === null ? null : (
          <input type="checkbox" className="pr-thread-pick" data-pr-thread-pick="" checked={picked} aria-label={`${threadLocation(thread)} 보내기에 고르기`} onClick={(event) => event.stopPropagation()} onChange={onPick} />
        )}
        <button type="button" className="pr-thread-toggle" data-pr-thread-toggle="" aria-expanded={open} aria-label={open ? '스레드 접기' : '스레드 펼치기'}>
          <span className={`explorer-twistie is-collapsible${open ? '' : ' is-collapsed'}`}>
            <Codicon name="chevron-down" />
          </span>
        </button>
        <button
          type="button"
          className="pr-thread-path"
          data-pr-thread-location=""
          title={threadLocation(thread)}
          aria-label={`${threadLocation(thread)} 열기`}
          onClick={(event) => {
            event.stopPropagation()
            onOpen()
          }}
        >
          <span className="pr-thread-dir">{dir}</span>
          <span className="pr-thread-tail">
            <span className="pr-thread-file">{file}</span>
            <span className="pr-thread-line" data-pr-thread-line="">{thread.line === null ? ' · 줄 없음' : `:${thread.line}`}</span>
          </span>
        </button>
        {thread.resolved ? <span className="pr-badge is-resolved" data-pr-badge="resolved">해소됨</span> : null}
        {thread.outdated ? <span className="pr-badge is-outdated" data-pr-badge="outdated">outdated</span> : null}
        <span className="pr-thread-count">{thread.comments.length + thread.more}</span>
      </div>
      {open ? (
        <div className="pr-thread-body">
          {thread.comments.map((comment) => (
            <div key={comment.id} className="pr-item is-reply" data-pr-thread-comment="" data-pr-minimized={comment.minimized ? '' : undefined}>
              <ItemHead comment={comment} badge={null} />
              <CommentBody comment={comment} />
            </div>
          ))}
          {thread.more > 0 && first !== undefined ? <MoreLink count={thread.more} url={first.url} /> : null}
        </div>
      ) : null}
    </article>
  )
}
