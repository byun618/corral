// CORR-58 B10 — 레포 헤더 끌기의 놓일 자리 제한(`limitRepoSlot`)이 표시 줄·행 밀림·놓기에 같은 값으로 걸리는지(기하). 판정 함수는 실제
// `limitRepoGroupDrop`(Sidebar 가 넘기는 것과 같다). React 스케줄·DOM 사각형·이벤트 전달만 가짜다(fake-react.test-helper.mjs).
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => import('./fake-react.test-helper.mjs'))

const { HookHost, fakeDom } = await import('./fake-react.test-helper.mjs')
const { useSidebarReorder } = await import('./useSidebarReorder.js')
const { limitRepoGroupDrop, repoGroupKey } = await import('../../../shared/repo-groups.js')

const G1 = repoGroupKey('g1')
/** 목록: a(0..100) · 「묶음」 헤더(100..128) · b(128..228) · c(228..328) · d(328..428). b·c 가 「묶음」 멤버. */
const ROWS = [
  { root: '/a', top: 0, bottom: 100, head: [0, 28] },
  { root: G1, top: 100, bottom: 128, head: [100, 128] },
  { root: '/b', top: 128, bottom: 228, head: [128, 156] },
  { root: '/c', top: 228, bottom: 328, head: [228, 256] },
  { root: '/d', top: 328, bottom: 428, head: [328, 356] },
]
const groupOf = (key) => ({ [G1]: 'g1', '/b': 'g1', '/c': 'g1' })[key] ?? null

let dom
function mount(options) {
  dom = fakeDom({ repos: ROWS, listTop: 0, listBottom: 600 })
  for (const [name, value] of Object.entries(dom.globals)) vi.stubGlobal(name, value)
  const host = new HookHost()
  const commits = []
  const render = () =>
    host.render(() =>
      useSidebarReorder({
        listRef: { current: dom.list },
        onCommit: (commit) => commits.push(commit),
        limitRepoSlot: options.limit ? (input) => limitRepoGroupDrop({ ...input, groupOf }) : undefined,
      }),
    )
  return { api: render(), render, commits }
}
afterEach(() => vi.unstubAllGlobals())

describe('B10 레포 헤더 끌기 — 그룹 경계', () => {
  it('B10② 묶이지 않은 a 를 「묶음」 b·c 사이(y 230)에 놓으면 덩어리 끝(경계 4)으로 — 표시 줄도 그 자리', () => {
    const { api, render, commits } = mount({ limit: true })
    api.onRepoMouseDown({ event: dom.down(40, 10), root: '/a' })
    dom.doc.emit('mousemove', { clientX: 40, clientY: 230, buttons: 1 })
    const limitedY = render().state?.indicatorY
    dom.doc.emit('mouseup', { clientX: 40, clientY: 230 })
    expect(commits).toEqual([{ source: { kind: 'repo', root: '/a' }, keys: ['/a', G1, '/b', '/c', '/d'], slot: 4 }])
    // 양성 대조 — 제한이 없으면 같은 자리가 그룹 안 경계(3)다.
    const plain = mount({ limit: false })
    plain.api.onRepoMouseDown({ event: dom.down(40, 10), root: '/a' })
    dom.doc.emit('mousemove', { clientX: 40, clientY: 230, buttons: 1 })
    const plainY = plain.render().state?.indicatorY
    dom.doc.emit('mouseup', { clientX: 40, clientY: 230 })
    expect(plain.commits[0]?.slot).toBe(3)
    expect(limitedY).not.toBe(plainY)
  })
  it('B10① 묶인 c 를 맨 위(y 5)로 끌면 「묶음」 헤더 뒤(경계 2)까지만', () => {
    const { api, commits } = mount({ limit: true })
    api.onRepoMouseDown({ event: dom.down(40, 240), root: '/c' })
    dom.doc.emit('mousemove', { clientX: 40, clientY: 5, buttons: 1 })
    dom.doc.emit('mouseup', { clientX: 40, clientY: 5 })
    expect(commits).toEqual([{ source: { kind: 'repo', root: '/c' }, keys: ['/a', G1, '/b', '/c', '/d'], slot: 2 }])
  })
  it('B10① 묶인 b 를 맨 아래(y 420)로 끌면 마지막 멤버 뒤(경계 4)까지만', () => {
    const { api, commits } = mount({ limit: true })
    api.onRepoMouseDown({ event: dom.down(40, 140), root: '/b' })
    dom.doc.emit('mousemove', { clientX: 40, clientY: 420, buttons: 1 })
    dom.doc.emit('mouseup', { clientX: 40, clientY: 420 })
    expect(commits).toEqual([{ source: { kind: 'repo', root: '/b' }, keys: ['/a', G1, '/b', '/c', '/d'], slot: 4 }])
  })
})
