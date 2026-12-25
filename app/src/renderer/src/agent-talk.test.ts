// 개인 에이전트 대화 화면 순수 판정·대화별 보관 (CORR-51 상태 표 S1·S3·S4·S5·S8·S9·S10 · C1⑤ · C2①) — 말풍선은 지어낸 것.
import { describe, expect, it } from 'vitest'
import { answerableQuestion, isSlashCommand, pathLike, readTalkEvent, readTalkFrame, readTalkInputState, type TalkInputState, type TalkItem } from '../../shared/agent-talk.js'
import { applyFrame, composerKey, currentTurn, failureNotice, formatElapsed, openQuestion, runningTool, TalkStore, toolSummary, turnMarks, turnStartAt } from './agent-talk.js'

const T = Date.parse('2026-12-01T01:00:00.000Z')
const prompt = (id: number, at: number | null, text = '지시'): TalkItem => ({ id, kind: 'prompt', at, body: { text, clipped: null } })
const reply = (id: number, at: number | null, text = '답'): TalkItem => ({ id, kind: 'reply', at, body: { text, clipped: null } })
const tools = (id: number, list: { name: string; target: string | null; status: 'running' | 'ok' | 'error' | 'unknown' }[]): Extract<TalkItem, { kind: 'tools' }> => ({ id, kind: 'tools', at: T, tools: list, count: list.length })
const question = (id: number, state: 'pending' | 'answered' | 'closed'): Extract<TalkItem, { kind: 'question' }> => ({
  id,
  kind: 'question',
  at: T,
  call: `call-${id}`,
  digest: `d-${id}`,
  questions: [{ question: '어느 쪽?', header: '고르기', multiSelect: false, options: [{ label: '왼쪽', description: null }, { label: '오른쪽', description: '설명' }] }],
  state,
  answer: state === 'answered' ? '왼쪽' : null,
  clipped: false,
})

describe('기록 프레임', () => {
  it('reset 은 통째로, items 는 id 로 갈아 끼우고 순서는 id', () => {
    const first = applyFrame({ items: [], frame: { kind: 'page', reset: true, items: [reply(2, T), prompt(1, T)] } })
    expect(first.map((item) => item.id)).toEqual([1, 2])
    const next = applyFrame({ items: first, frame: { kind: 'items', items: [reply(2, T, '고친 답'), reply(3, T)] } })
    expect(next.map((item) => item.id)).toEqual([1, 2, 3])
    expect(next[1]).toMatchObject({ body: { text: '고친 답' } })
    expect(applyFrame({ items: next, frame: { kind: 'page', reset: true, items: [prompt(10, T)] } }).map((item) => item.id)).toEqual([10])
    expect(applyFrame({ items: next, frame: { kind: 'unavailable', reason: 'no_file', retrying: true } })).toEqual(next)
  })
  it('읽개 — 폰 허브 프레임 모양만 받고 모르는 말풍선은 건너뛴다', () => {
    expect(readTalkFrame({ type: 'chat.page', mode: 'reset', items: [{ id: 1, kind: 'prompt', at: 1, body: { text: 'a', clipped: null } }, { id: 2, kind: 'mystery' }] })).toEqual({ kind: 'page', reset: true, items: [prompt(1, 1, 'a')] })
    expect(readTalkFrame({ type: 'chat.page', mode: 'older', items: [] })).toBeNull()
    expect(readTalkFrame({ type: 'chat.unavailable', reason: 'no_session', retrying: true })).toEqual({ kind: 'unavailable', reason: 'no_session', retrying: true })
    expect(readTalkFrame({ type: 'input.state' })).toBeNull()
    expect(readTalkEvent({ subId: 's', frame: { kind: 'items', items: [] } })).toEqual({ subId: 's', frame: { kind: 'items', items: [] } })
    expect(readTalkEvent({ subId: 1, frame: { kind: 'items', items: [] } })).toBeNull()
    expect(readTalkInputState({ type: 'input.state', id: 'r1', op: 'send', state: 'queued', wait: 'turn', reason: null })).toEqual({ requestId: 'r1', op: 'send', state: 'queued', wait: 'turn', reason: null })
    expect(readTalkInputState({ requestId: 'r1', state: 'nope' })).toBeNull()
  })
})

describe('S1 질문 카드 — 기록만 보고 세우고 지운다', () => {
  it('S1 짝 없는 질문이 있으면 그 질문, 답(answered)·중단(closed)이 기록되면 없다', () => {
    expect(openQuestion([prompt(1, T), question(2, 'pending')])).toMatchObject({ id: 2 })
    expect(openQuestion([prompt(1, T), question(2, 'answered')])).toBeNull()
    expect(openQuestion([prompt(1, T), question(2, 'closed')])).toBeNull()
    // 더 늦은 질문이 이긴다 — 앞 질문이 대기여도 마지막 질문이 답했으면 카드 없음.
    expect(openQuestion([question(1, 'pending'), question(2, 'answered')])).toBeNull()
  })
  it('카드로 답할 수 있는 모양 — 선택지 1~8, 덜어 낸 질문은 터미널', () => {
    expect(answerableQuestion(question(1, 'pending'))).toBe(true)
    expect(answerableQuestion({ ...question(1, 'pending'), clipped: true })).toBe(false)
    const many = { ...question(1, 'pending'), questions: [{ question: 'q', header: null, multiSelect: false, options: Array.from({ length: 9 }, (_, index) => ({ label: `o${index}`, description: null })) }] }
    expect(answerableQuestion(many)).toBe(false)
  })
})

describe('S4 경과 · S5 진행 중 도구', () => {
  it('S4 경과 시작 = 지금 턴을 연 사용자 기록 자기 시각, 시각 없으면 null(메우지 않음)', () => {
    expect(turnStartAt([prompt(1, T - 9000), reply(2, T - 8000), prompt(3, T), tools(4, [])])).toBe(T)
    expect(turnStartAt([prompt(1, null), reply(2, T)])).toBeNull()
    expect(turnStartAt([reply(1, T)])).toBeNull()
    expect(formatElapsed(72_400)).toBe('1:12')
    expect(formatElapsed(-5)).toBe('0:00')
  })
  it('S5 지금 턴의 결과 없는 도구(마지막 것), 결과가 오면 없다 · 앞 턴 것은 보지 않는다', () => {
    const running = [prompt(1, T), tools(2, [{ name: 'Read', target: 'a.md', status: 'ok' }, { name: 'Grep', target: '할 일', status: 'running' }])]
    expect(runningTool(running)).toEqual({ name: 'Grep', target: '할 일', status: 'running' })
    expect(runningTool([prompt(1, T), tools(2, [{ name: 'Grep', target: '할 일', status: 'ok' }])])).toBeNull()
    expect(runningTool([prompt(1, T), tools(2, [{ name: 'Old', target: null, status: 'running' }]), prompt(3, T)])).toBeNull()
    expect(currentTurn([prompt(1, T), reply(2, T), prompt(3, T)]).map((item) => item.id)).toEqual([3])
  })
  it('도구 접힌 한 줄 — 마지막 도구 이름·대상, 둘 이상이면 개수', () => {
    expect(toolSummary(tools(1, [{ name: 'Read', target: 'inbox/', status: 'ok' }]))).toBe('Read inbox/')
    expect(toolSummary(tools(2, [{ name: 'Read', target: 'a.md', status: 'ok' }, { name: 'Glob', target: 'inbox/*', status: 'ok' }]))).toBe('Glob inbox/* · 도구 2개')
  })
})

describe('C1⑤ 턴 끝 표지', () => {
  it('턴마다 마지막 말풍선 뒤 「완료 · N초」(기록 자기 시각 차) · 중단은 「중단됨」 · 진행 중 마지막 턴은 없음', () => {
    const items = [prompt(1, T), reply(2, T + 14_000), prompt(3, T + 20_000), { id: 4, kind: 'note', at: T + 21_000, note: 'interrupted', text: null } satisfies TalkItem, prompt(5, T + 30_000), reply(6, T + 31_000)]
    const done = turnMarks({ items, live: false })
    expect(done.get(2)).toEqual({ kind: 'done', seconds: 14 })
    expect(done.get(4)).toEqual({ kind: 'interrupted' })
    expect(done.get(6)).toEqual({ kind: 'done', seconds: 1 })
    expect(turnMarks({ items, live: true }).has(6)).toBe(false)
    // 시각이 없으면 초 없이 「완료」.
    expect(turnMarks({ items: [prompt(1, null), reply(2, T)], live: false }).get(2)).toEqual({ kind: 'done', seconds: null })
    // 답이 없는 턴(사용자 말풍선만)은 표지 없음.
    expect(turnMarks({ items: [prompt(1, T)], live: false }).size).toBe(0)
  })
})

describe('C2 입력창 키', () => {
  it('C2① Enter 보내기 · ⇧Enter 줄바꿈 · IME 조합 중 Enter 는 아무것도 안 함(isComposing·keyCode 229)', () => {
    expect(composerKey({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 })).toBe('send')
    expect(composerKey({ key: 'Enter', shiftKey: true, isComposing: false, keyCode: 13 })).toBe('newline')
    expect(composerKey({ key: 'Enter', shiftKey: false, isComposing: true, keyCode: 13 })).toBe('none')
    expect(composerKey({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 229 })).toBe('none')
    expect(composerKey({ key: 'a', shiftKey: false, isComposing: false, keyCode: 65 })).toBe('none')
  })
  it('C2④ 슬래시 명령 — 앞 공백을 건너 `/` 로 시작', () => {
    expect(isSlashCommand('/clear')).toBe(true)
    expect(isSlashCommand('  /model x')).toBe(true)
    expect(isSlashCommand('a/b 경로')).toBe(false)
  })
  it('파일 경로처럼 보이는 글', () => {
    for (const yes of ['MEMORY.md', 'inbox/', 'notes/today.md', '~/agents/default/a.txt', '/Users/Shared/x.md']) expect(pathLike(yes)).toBe(true)
    for (const no of ['https://example.com/a.md', '2.1.296', 'e.g.', '-rf', '..', 'two words.md', 'plain', '']) expect(pathLike(no)).toBe(false)
  })
})

describe('대화별 보관 — S3·S8·S9·S10', () => {
  const state = (requestId: string, value: TalkInputState['state'], reason: string | null = null): TalkInputState => ({ requestId, op: null, state: value, wait: null, reason })

  it('S9 초안은 대화마다 남는다 · S10 모드 기본은 대화, 대화마다', () => {
    const store = new TalkStore()
    store.setDraft({ tabId: 'ta', text: '쓰던 글' })
    store.setMode({ tabId: 'tb', mode: 'terminal' })
    expect(store.draftOf('ta')).toBe('쓰던 글')
    expect(store.draftOf('tb')).toBe('')
    expect(store.modeOf('ta')).toBe('chat')
    expect(store.modeOf('tb')).toBe('terminal')
  })
  it('S8·S9 받아들여지면 초안 비움 + 대기 글, 들어감이면 대기 글만 빠진다', () => {
    const store = new TalkStore()
    store.setDraft({ tabId: 'ta', text: '보낼 글' })
    store.accepted({ tabId: 'ta', requestId: 'r1', op: 'send', text: '보낼 글', question: null })
    expect(store.draftOf('ta')).toBe('')
    expect(store.sendsOf('ta')).toMatchObject([{ requestId: 'r1', text: '보낼 글', state: 'queued' }])
    store.handle({ ...state('r1', 'queued'), wait: 'turn' })
    expect(store.sendsOf('ta')).toMatchObject([{ wait: 'turn' }])
    store.handle(state('r1', 'delivered'))
    expect(store.sendsOf('ta')).toEqual([])
    expect(store.draftOf('ta')).toBe('')
    expect(store.noticeOf('ta')).toBeNull()
  })
  it('S9 실패면 초안으로 되돌린다(그 사이 쓴 초안 앞에) · 안내', () => {
    const store = new TalkStore()
    store.accepted({ tabId: 'ta', requestId: 'r2', op: 'send', text: '못 간 글', question: null })
    store.setDraft({ tabId: 'ta', text: '새로 쓰는 중' })
    store.handle(state('r2', 'failed', 'mac_input'))
    expect(store.draftOf('ta')).toBe('못 간 글\n새로 쓰는 중')
    expect(store.noticeOf('ta')).toContain('터미널에 입력이 있었습니다')
  })
  it('보내는 사이 이어 쓴 초안은 받아들여져도 지우지 않는다', () => {
    const store = new TalkStore()
    store.setDraft({ tabId: 'ta', text: '보낸 글 더' })
    store.accepted({ tabId: 'ta', requestId: 'r3', op: 'send', text: '보낸 글', question: null })
    expect(store.draftOf('ta')).toBe('보낸 글 더')
  })
  it('S8 결과는 그 요청을 낸 대화에만 — 다른 대화 보관은 그대로 · 모르는 id 는 버린다', () => {
    const store = new TalkStore()
    store.accepted({ tabId: 'ta', requestId: 'r4', op: 'send', text: 'A 글', question: null })
    store.setDraft({ tabId: 'tb', text: 'B 초안' })
    store.handle(state('r4', 'cancelled'))
    expect(store.draftOf('ta')).toBe('A 글')
    expect(store.draftOf('tb')).toBe('B 초안')
    const version = store.getVersion()
    store.handle(state('zz', 'failed'))
    expect(store.getVersion()).toBe(version)
  })
  it('S3 답 보내는 중은 그 요청의 결과(성공·실패)가 오면 풀린다', () => {
    const store = new TalkStore()
    store.accepted({ tabId: 'ta', requestId: 'a1', op: 'answer', text: null, question: 7 })
    expect(store.answeringOf('ta')).toEqual({ requestId: 'a1', question: 7 })
    store.handle(state('a1', 'sending'))
    expect(store.answeringOf('ta')).not.toBeNull()
    store.handle(state('a1', 'failed', 'question_closed'))
    expect(store.answeringOf('ta')).toBeNull()
    expect(store.noticeOf('ta')).toBe('질문이 이미 닫혔습니다')
  })
  it('결과 push 는 한 번만 붙는다', () => {
    const store = new TalkStore()
    let attached = 0
    const on = (): (() => void) => {
      attached += 1
      return () => undefined
    }
    store.listen(on)
    store.listen(on)
    expect(attached).toBe(1)
  })
  it('안내 문구', () => {
    expect(failureNotice({ op: 'send', state: 'delivered', reason: null })).toBeNull()
    expect(failureNotice({ op: 'stop', state: 'failed', reason: 'not_running' })).toBe('멈출 작업이 없습니다')
    expect(failureNotice({ op: 'send', state: 'unconfirmed', reason: null })).toContain('확인하지 못했습니다')
  })
})
