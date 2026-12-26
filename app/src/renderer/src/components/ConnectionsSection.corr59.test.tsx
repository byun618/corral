// @vitest-environment happy-dom
// CORR-59 설정에서 지정 — C5(설정 › 연결 스페이스 행의 프로필 선택지) · C6②④(삭제 확인 수·남은 지정) · C1②(옛 파일엔 칸을 쓰지 않는다).
// App 처럼 실제 훅 `useUserProfileSpaces` 하나로 설정 › 연결·작업 화면·설정 › 프로필을 같이 그린다 — 지정을 바꾸면 작업 화면 보기가 바로 따른다(C5②).
// 프로필 모델은 시험이 쥔다(`store` prop — App 에서는 `useUserProfiles` 의 것). 연결·스페이스 이름은 지어낸 값.
import { act, createElement, Fragment, useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiPrefs } from '../../../shared/types.js'
import type { WorkCapabilities, WorkRequest, WorkResponse, WorkSettingsState } from '../../../shared/work.js'
import { deleteProfile, type ProfileChange, type UserProfileStore } from '../../../shared/user-profiles.js'
import { useUserProfileSpaces } from '../hooks/useUserProfileSpaces.js'
import { ConnectionsSection } from './ConnectionsSection.js'
import { SettingsPage } from './SettingsPage.js'
import { DEFAULT_SIDEBAR_VIEW } from '../../../shared/sidebar-view.js'
import { TasksPageInPanel } from './TasksPage.harness.js'
import { UserProfilesSection } from './UserProfilesSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const CAPS: WorkCapabilities = { resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, itemArchive: { state: 'hidden' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' }, commentEdit: { state: 'hidden' }, kindChange: { state: 'hidden' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' },
  order: { state: 'on' }, cursorPaging: { state: 'disabled', reason: '커서 없음' },
  conflictCheck: { state: 'disabled', reason: 'x' }, comments: { state: 'disabled', reason: 'x' }, history: { state: 'disabled', reason: 'x' }, workLinkStore: { state: 'disabled', reason: 'x' },
}
const space = (key: string, hidden = false): NonNullable<WorkSettingsState['connections'][number]['spaces']>[number] => ({ key, name: `스페이스 ${key}`, color: null, openCount: 1, hidden, capabilities: {} })
const STORE: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeId: 'home', repoOwners: {} }
const ASSIGNED = { c1: { B: 'work', C: 'home', D: 'work' } }

let host: HTMLDivElement
let root: Root
let settings: WorkSettingsState
let writes: Partial<UiPrefs>[]

function answer(request: WorkRequest): WorkResponse {
  const { requestId, connectionId, call } = request
  const ok = (result: Extract<WorkResponse, { ok: true }>['result']): WorkResponse => ({ requestId, connectionId, ok: true, result })
  switch (call.op) {
    case 'listStatuses': return ok({ op: 'listStatuses', statuses: [], kinds: [] })
    case 'listItems': return ok({ op: 'listItems', items: [], nextCursor: null, truncated: false })
    default: return { requestId, connectionId, ok: false, error: { kind: 'unsupported', message: 'x', status: null } }
  }
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  settings = {
    sources: [{ accountFields: [], tokenHint: null, queryPattern: null, id: 'src-a', name: '출처 A', mono: 'SA', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+' }],
    connections: [
      { account: {}, id: 'c1', sourceId: 'src-a', name: '출처 A', mono: 'SA', tokenTail: 'aaaa', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
        spaces: [space('A'), space('B'), space('C'), space('D', true)], hiddenSpaceKeys: ['D'], capabilities: CAPS },
      { account: {}, id: 'c2', sourceId: 'src-a', name: '출처 A 둘째', mono: 'SA', tokenTail: 'bbbb', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
        spaces: [space('E')], hiddenSpaceKeys: [], capabilities: CAPS },
    ],
    repoDefaults: [],
  }
  writes = []
  const ok = { ok: true }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({}),
    setUiPrefs: (patch: Partial<UiPrefs>) => { writes.push(patch) },
    getWorkSettings: async () => settings,
    onWorkSettings: () => () => {},
    onWorkChange: () => () => {},
    workRequest: (request: WorkRequest) => Promise.resolve(answer(request)),
    testWorkConnection: async () => ok,
    setWorkSpaceHidden: async () => ok,
    setRepoDefaultSpace: async () => ok,
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(window, 'corral')
})

/** App 의 배선 그대로 — 훅 하나 · 읽기 1회 hydrate · 삭제 = `deleteProfile` 뒤 `moveFrom`. `prefs` 가 'pending' 이면 아직 못 읽음. */
type Scene = { store: UserProfileStore | null; prefs: Pick<UiPrefs, 'userProfileSpaces'> | null | 'pending' }
function Harness({ store: given, prefs }: Scene): React.JSX.Element {
  // 삭제 뒤 모델 — App 의 `useUserProfiles` 가 세우는 것과 같다.
  const [deleted, setDeleted] = useState<UserProfileStore | null>(null)
  const store = deleted ?? given
  const spaces = useUserProfileSpaces({ store })
  const hydrated = useRef(false)
  useEffect(() => {
    if (prefs === 'pending' || hydrated.current) return
    hydrated.current = true
    spaces.hydrate(prefs)
  }, [prefs, spaces])
  return createElement(Fragment, null,
    createElement(ConnectionsSection, { repos: [{ root: '/repo', name: 'repo' }], profileAssign: { profiles: store?.profiles ?? null, ownerOf: spaces.ownerOf, assign: spaces.assign } }),
    store === null ? null : createElement(UserProfilesSection, {
      profiles: store.profiles, activeId: store.activeId, repoCountOf: () => 0, spaceCountOf: spaces.countOf, onRename: (): ProfileChange => ({ kind: 'rejected', reason: 'x' }),
      onDelete: (id: string) => {
        const result = deleteProfile({ store, id })
        if (result.kind === 'ok') {
          spaces.moveFrom({ from: id, to: result.store.activeId })
          setDeleted(result.store)
        }
        return result
      },
    }),
    createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {}, spaceShown: spaces.shown, userProfileSwitch: 0 }),
  )
}
async function render(next: Scene): Promise<void> {
  await act(async () => { root.render(createElement(Harness, next)) })
  for (let index = 0; index < 6; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

const q = (selector: string): Element | null => host.querySelector(selector)
const qa = (selector: string): Element[] => [...host.querySelectorAll(selector)]
function select(key: string): HTMLSelectElement {
  const found = q(`[data-space-profile="${key}"]`)
  if (!(found instanceof HTMLSelectElement)) throw new Error(`선택지 없음 ${key}`)
  return found
}
async function choose(key: string, value: string): Promise<void> {
  const target = select(key)
  await act(async () => {
    target.value = value
    target.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function click(target: Element | null): Promise<void> {
  if (target === null) throw new Error('클릭 대상 없음')
  await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
const menuRows = async (): Promise<string[]> => {
  await click(q('[data-space-switch]'))
  const rows = qa('[data-tasks-menu="space"] [data-space-row]').map((row) => row.getAttribute('data-space-row') ?? '').filter((key) => key !== 'all')
  await click(q('[data-space-switch]'))
  return rows
}
const spaceWrites = (): unknown[] => writes.filter((patch) => 'userProfileSpaces' in patch).map((patch) => patch.userProfileSpaces)

describe('C5 설정 › 연결에서 지정', () => {
  it('C5① 스페이스 행마다 선택지 — 「모든 프로필」 + 프로필 이름(만든 순서), 지금 값 표시', async () => {
    await render({ store: STORE, prefs: { userProfileSpaces: ASSIGNED } })
    expect([...select('A').options].map((option) => option.textContent)).toEqual(['모든 프로필', '개인', '회사'])
    expect(select('A').value).toBe('')
    expect(select('B').value).toBe('work')
    expect(select('C').value).toBe('home')
    expect(select('E').value).toBe('')
  })
  it('C5② 바꾸면 ui-prefs 칸에 남고 작업 화면 보기가 바로 따른다', async () => {
    await render({ store: STORE, prefs: { userProfileSpaces: ASSIGNED } })
    expect(await menuRows()).toEqual(['A', 'C', 'E'])
    await choose('B', '')
    expect(spaceWrites()).toEqual([{ c1: { C: 'home', D: 'work' } }])
    expect(await menuRows()).toEqual(['A', 'B', 'C', 'E'])
    await choose('E', 'work')
    expect(spaceWrites().at(-1)).toEqual({ c1: { C: 'home', D: 'work' }, c2: { E: 'work' } })
    expect(await menuRows()).toEqual(['A', 'B', 'C'])
  })
  it('C5③ 숨긴 스페이스·가린 스페이스 모두 목록에 그대로 보인다(관리 화면은 거르지 않는다)', async () => {
    await render({ store: STORE, prefs: { userProfileSpaces: ASSIGNED } })
    expect(qa('[data-space-row]').filter((row) => row.closest('[data-connection-card]') !== null).map((row) => row.getAttribute('data-space-row'))).toEqual(['A', 'B', 'C', 'D', 'E'])
  })
  it('C5④ 레포 기본 스페이스 고르기 목록은 프로필과 무관하다', async () => {
    const options = async (): Promise<string[]> => {
      await click(q('[data-repo-default-space="repo"] .repo-default-button'))
      const rows = qa('[data-repo-default-space="repo"] .repo-default-option-label').map((entry) => entry.textContent ?? '')
      await click(q('[data-repo-default-space="repo"] .repo-default-button'))
      return rows
    }
    // base 와 같다 — 숨기지 않은 스페이스 전부(가린 B 포함). 활성 프로필을 바꿔도 같다.
    const base = ['지정 안 함', '스페이스 A', '스페이스 B', '스페이스 C', '스페이스 E']
    await render({ store: STORE, prefs: { userProfileSpaces: ASSIGNED } })
    expect(await options()).toEqual(base)
    await render({ store: { ...STORE, activeId: 'work' }, prefs: { userProfileSpaces: ASSIGNED } })
    expect(await options()).toEqual(base)
  })
  it('C5⑤ 프로필 이름 바꾸기가 선택지 이름에 반영된다', async () => {
    await render({ store: STORE, prefs: { userProfileSpaces: ASSIGNED } })
    await render({ store: { ...STORE, profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '사이드' }] }, prefs: { userProfileSpaces: ASSIGNED } })
    expect([...select('B').options].map((option) => option.textContent)).toEqual(['모든 프로필', '개인', '사이드'])
    expect(select('B').selectedOptions[0]?.textContent).toBe('사이드')
  })
  it('C5⑥ 프로필 저장을 읽기 전엔 선택지가 꺼져 있다', async () => {
    await render({ store: null, prefs: 'pending' })
    expect(select('B').disabled).toBe(true)
    expect(spaceWrites()).toEqual([])
  })
  // C5⑦ — 선택지는 메뉴·팝오버가 아니라 네이티브 선택 상자다. 실제 설정 페이지(설정 › 연결)에 싣고 선택 상자에 키를 보낸다.
  // 가정 — D1 에서 실측: 팝업이 **열린 동안**의 방향키·Esc·한글 입력은 OS 팝업이 가져가 문서로 오지 않는다. happy-dom 은 네이티브 팝업을 흉내내지 못해
  // 여기서 보내는 keydown 은 「닫힌 채 포커스만 가진 선택 상자」 의 것이다. 그래서 이 시험이 보는 것은 선택 상자가 새 키 처리를 들이지 않았다는 것 —
  // ↓ 는 설정 페이지를 움직이지 않고(섹션 그대로·닫기 없음·값 그대로), Esc 는 설정의 기존 규칙(포커스가 어디든 Esc = 설정 닫기, 단축키 섹션만 2단계)과
  // 같은 결과(검색 칸에서 보낸 Esc 와 같다)다. 열린 팝업에서의 Esc 가 설정을 닫지 않는지는 이 시험으로 판별할 수 없다(r1 R1-claude-5).
  it('C5⑦ 선택 상자의 키 — ↓ 는 설정 페이지를 움직이지 않고, Esc 는 기존 규칙과 같다(열린 팝업은 가정 — D1 에서 실측)', async () => {
    const onClose = vi.fn()
    const onSelectSection = vi.fn()
    function Page(): React.JSX.Element {
      const spaces = useUserProfileSpaces({ store: STORE })
      const hydrated = useRef(false)
      useEffect(() => {
        if (hydrated.current) return
        hydrated.current = true
        spaces.hydrate({ userProfileSpaces: ASSIGNED })
      }, [spaces])
      return createElement(SettingsPage, { section: 'connections', onSelectSection, onClose, overrides: {}, onChangeOverrides: () => {}, sidebarView: DEFAULT_SIDEBAR_VIEW, onChangeSidebarView: () => {},
        repos: [{ root: '/repo', name: 'repo' }], spaceProfiles: { profiles: STORE.profiles, ownerOf: spaces.ownerOf, assign: spaces.assign } })
    }
    await act(async () => { root.render(createElement(Page)) })
    for (let index = 0; index < 6; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const target = select('B')
    expect(target.tagName).toBe('SELECT')
    const key = (init: KeyboardEventInit, on: Element): void => { act(() => { on.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) }) }
    act(() => target.focus())
    key({ key: 'ArrowDown' }, target)
    key({ key: 'ArrowUp' }, target)
    expect(onSelectSection).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(q('[data-settings-nav-item="connections"]')?.getAttribute('aria-current')).toBe('page')
    expect(select('B').value).toBe('work')
    expect(spaceWrites()).toEqual([])
    expect(document.activeElement).toBe(target)
    key({ key: 'Escape' }, target)
    const fromSelect = onClose.mock.calls.length
    // base 규칙 — 설정 › 연결에서 Esc 는 설정 닫기를 한 번 부른다(r2 R2-claude-3).
    expect(fromSelect).toBe(1)
    const search = q('[data-settings-search]')
    if (search === null) throw new Error('검색 칸 없음')
    key({ key: 'Escape' }, search)
    expect(onClose.mock.calls.length - fromSelect).toBe(fromSelect)
    expect(onSelectSection).not.toHaveBeenCalled()
  })
})

describe('C1② 옛 파일 — 사용자가 바꾸기 전에는 칸을 쓰지 않는다', () => {
  it('칸 없는 ui-prefs 를 읽어도 쓰지 않는다 · 바꾸면 그때 쓴다', async () => {
    await render({ store: STORE, prefs: {} })
    expect(spaceWrites()).toEqual([])
    await choose('A', 'home')
    expect(spaceWrites()).toEqual([{ c1: { A: 'home' } }])
  })
  it('읽기 실패(hydrate null)면 바꿔도 파일에 쓰지 않는다(메모리만)', async () => {
    await render({ store: STORE, prefs: null })
    await choose('B', 'work')
    expect(spaceWrites()).toEqual([])
    expect(await menuRows()).toEqual(['A', 'C', 'E'])
  })
})

describe('C6 프로필 삭제·남은 지정', () => {
  it('C6① 「회사」 삭제 → 「회사」 지정이 삭제 뒤 활성 프로필(「개인」)로 옮겨진다 · C6② 확인에 스페이스 수', async () => {
    await render({ store: STORE, prefs: { userProfileSpaces: ASSIGNED } })
    await click(q('[data-user-profile-delete="work"]'))
    // B·D(숨겼어도 있는 스페이스) 둘.
    expect(q('[data-user-profile-delete-spaces="work"]')?.textContent).toBe('이 프로필에 지정한 스페이스 2개도 「개인」 로 옮깁니다.')
    await click(q('[data-user-profile-delete-yes="work"]'))
    expect(spaceWrites().at(-1)).toEqual({ c1: { B: 'home', C: 'home', D: 'home' } })
    expect(select('B').value).toBe('home')
    expect(await menuRows()).toEqual(['A', 'B', 'C', 'E'])
  })
  it('C6① 지운 것이 활성이면 남은 첫 프로필로 옮겨진다', async () => {
    await render({ store: { ...STORE, activeId: 'work' }, prefs: { userProfileSpaces: ASSIGNED } })
    await click(q('[data-user-profile-delete="work"]'))
    await click(q('[data-user-profile-delete-yes="work"]'))
    expect(spaceWrites().at(-1)).toEqual({ c1: { B: 'home', C: 'home', D: 'home' } })
  })
  it('C6② 취소면 저장 변화 0 · 지정 0 인 프로필은 스페이스 줄이 없다', async () => {
    await render({ store: { ...STORE, profiles: [...STORE.profiles, { id: 'side', name: '사이드' }] }, prefs: { userProfileSpaces: ASSIGNED } })
    await click(q('[data-user-profile-delete="side"]'))
    expect(q('[data-user-profile-delete-confirm="side"]')).not.toBeNull()
    expect(q('[data-user-profile-delete-spaces="side"]')).toBeNull()
    await click(q('[data-user-profile-delete-no="side"]'))
    await click(q('[data-user-profile-delete="work"]'))
    await click(q('[data-user-profile-delete-no="work"]'))
    expect(spaceWrites()).toEqual([])
  })
  it('C6④ 연결 제거·스페이스 삭제 뒤 남은 지정이 있어도 오류·빈 행이 없고, 삭제 확인 수에 세지 않는다', async () => {
    await render({ store: STORE, prefs: { userProfileSpaces: { ...ASSIGNED, c1: { ...ASSIGNED.c1, Z: 'work' }, gone: { Q: 'work' } } } })
    expect(qa('[data-connection-card] [data-space-row]').map((row) => row.getAttribute('data-space-row'))).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(qa('[data-space-profile]')).toHaveLength(5)
    expect(await menuRows()).toEqual(['A', 'C', 'E'])
    await click(q('[data-user-profile-delete="work"]'))
    expect(q('[data-user-profile-delete-spaces="work"]')?.textContent).toContain('스페이스 2개')
  })
})
