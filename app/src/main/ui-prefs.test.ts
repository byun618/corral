// 폴백 번호가 **재기동에도 남는다** (LIFE-366 **C13**, 수정 라운드 8).
//
// 화면 쪽 왕복은 `fallback-ordinal.test.ts` 가 잡는다. 여기는 **파일 쪽**이다: 실제로 디스크에
// 쓰고, 새 스토어로 다시 읽는다. 반례(관문 ⑤)는 영속을 빼는 것이고, 그때 이 표가 무너진다.
//
// 손으로 고친 파일이 화면을 깨뜨리지 않는 것도 같이 본다 — `ui-prefs.json` 은 사용자가 열어
// 볼 수 있는 자리라 **모양을 확인하며** 읽어야 한다 (registry.ts 와 같은 결).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SIDEBAR_VIEW, sidebarViewToPrefs } from '../shared/sidebar-view.js'
import { UiPrefsStore, type UiPrefs } from './ui-prefs.js'

/** LIFE-470 이 더한 칸의 기본값 — 470 이전 파일을 읽으면 이 값으로 선다. */
// LIFE-478: 고정 칸(`pinnedWorktrees`)이 새로 생겨 옛 파일을 읽으면 빈 목록으로 선다 — 옛 칸 기본값과 같은 자리에 둔다.
// LIFE-471: 안 읽음 벨 칸(`unreadWorktrees`)도 옛 파일에서는 빈 목록으로 선다.
// LIFE-495: 탭 핀·색 칸(`tabMarks`)도 옛 파일에서는 빈 목록으로 선다.
// LIFE-576: 접은 「N 하위」 칸(`collapsedLineage`)도 옛 파일에서는 빈 목록(= 전부 펼침)으로 선다.
// LIFE-589: 오른쪽 패널·탐색기 칸도 옛 파일에서는 닫힘·기본 폭·점 파일/ignored 보임으로 선다.
// LIFE-593: 최근 연 파일 칸(`recentFiles`)도 옛 파일에서는 빈 기록으로 선다.
// LIFE-682: 오른쪽 패널 보기·상세 폭 칸도 옛 파일에서는 탐색기 보기·기본 폭으로 선다.
// LIFE-683: 소스 제어 보기 모드 칸(`scmViewMode`)도 옛 파일에서는 목록으로 선다.
// LIFE-808: 세션 히스토리 칸(빈 세션 숨김 켬 · 에이전트 둘 다 켬)도 옛 파일에서는 기본값으로 선다.
// CORR-39: 머리 순서 칸(`rightPanelOrder`)도 옛 파일에서는 빈 목록(= 기본 순서)으로 선다.
const L589_DEFAULTS = { rightPanelOpen: false, rightPanelWidth: null, rightPanelView: 'explorer', rightPanelDetailWidth: null, rightPanelOrder: [], explorerShowDotfiles: true, explorerShowIgnored: true, scmViewMode: 'list', sessionHistoryHideEmpty: true, sessionHistoryAgents: { claude: true, codex: true }, recentFiles: {} }
const L470_DEFAULTS = { manualFlatOrder: [], pinnedWorktrees: [], collapsedLineage: [], unreadWorktrees: [], tabMarks: [], ...sidebarViewToPrefs(DEFAULT_SIDEBAR_VIEW), ...L589_DEFAULTS }

let dir = ''
let file = ''
let saved: string | undefined

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l366-prefs-'))
  file = path.join(dir, 'ui-prefs.json')
  saved = process.env.CORRAL_UI_PREFS
  process.env.CORRAL_UI_PREFS = file
})

afterEach(() => {
  if (saved === undefined) delete process.env.CORRAL_UI_PREFS
  else process.env.CORRAL_UI_PREFS = saved
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('폴백 번호 영속 (C13)', () => {
  it('쓰고 → 새 스토어로 읽으면 **같은 배정표**다', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ tabOrdinals: [{ tabId: 'wA:t4', groupId: 'wA', ordinal: 2 }, { tabId: 'wA:t7', groupId: 'wA', ordinal: 1 }] })

    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get().tabOrdinals).toEqual([
      { tabId: 'wA:t4', groupId: 'wA', ordinal: 2 },
      { tabId: 'wA:t7', groupId: 'wA', ordinal: 1 },
    ])
  })

  it('앞 라운드가 쓰던 칸(폭·접힘)을 안 건드린다 — 부분 갱신이다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ sidebarWidth: 320, sidebarCollapsed: true, collapsedRepos: ['/tmp/r'] })
    store.update({ tabOrdinals: [{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }] })

    const next = new UiPrefsStore(dir)
    next.load()
    expect(next.get().sidebarWidth).toBe(320)
    expect(next.get().sidebarCollapsed).toBe(true)
    expect(next.get().collapsedRepos).toEqual(['/tmp/r'])
    expect(next.get().tabOrdinals).toHaveLength(1)
  })

  it('배정표가 없던 옛 파일도 읽힌다 — 빈 배열이 된다 (r7 동작)', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sidebarWidth: 300, collapsedRepos: [], collapsedGroups: [] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().tabOrdinals).toEqual([])
    expect(store.get().sidebarWidth).toBe(300)
  })

  it('망가진 칸은 버리고 **성한 칸만** 싣는다', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        tabOrdinals: [
          { tabId: 'wA:t1', groupId: 'wA', ordinal: 1 },
          { tabId: 'wA:t2', groupId: 'wA', ordinal: '2' },
          { tabId: 'wA:t3', groupId: 'wA', ordinal: 1.5 },
          { tabId: 'wA:t4', groupId: 'wA' },
          'wA:t5',
          null,
        ],
      }),
    )
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().tabOrdinals).toEqual([{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }])
  })

  it('파일 자체가 깨져 있으면 기본값이다 — 화면은 뜬다', () => {
    fs.writeFileSync(file, '{ 이건 JSON 이 아니다')
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toEqual({ sidebarWidth: null, sidebarCollapsed: false, collapsedRepos: [], collapsedGroups: [], expandedAgentGroups: [], tabOrdinals: [], groupLayouts: [], manualRepoOrder: [], manualWorktreeOrder: {}, ...L470_DEFAULTS })
  })

  it('`get()` 이 준 배열을 고쳐도 스토어 안이 안 바뀐다 (복사본이다)', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ tabOrdinals: [{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }] })
    const rows = store.get().tabOrdinals
    rows[0]!.ordinal = 99
    rows.push({ tabId: 'wA:t2', groupId: 'wA', ordinal: 2 })
    expect(store.get().tabOrdinals).toEqual([{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }])
  })
})

describe('사이드바 수동 순서 영속 (LIFE-469 K4·K6)', () => {
  /** 469 이전(468 출고 직후) 사용자 파일 모양 — 키 구성은 raw/claude/k6-user-ui-prefs-keys.json, 값은 지어낸 것. */
  const LEGACY = {
    version: 1,
    sidebarWidth: 312,
    sidebarCollapsed: false,
    collapsedRepos: ['/r/b'],
    collapsedGroups: ['/r/a/wt'],
    expandedAgentGroups: ['/r/a'],
    tabOrdinals: [{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }],
    groupLayouts: [{ worktree: '/r/a', tree: { kind: 'leaf' } }],
  }

  it('K6ⓐ 469 이전 파일 — 순서 칸이 비어 읽힌다(=기본 순서), 기존 칸은 그대로', () => {
    fs.writeFileSync(file, JSON.stringify(LEGACY))
    const store = new UiPrefsStore(dir)
    store.load()
    const { manualRepoOrder, manualWorktreeOrder, ...rest } = store.get()
    expect(manualRepoOrder).toEqual([])
    expect(manualWorktreeOrder).toEqual({})
    expect({ version: 1, ...rest }).toEqual({ ...LEGACY, ...L470_DEFAULTS })
  })

  it('K6ⓑ 469 이전 파일 → 첫 순서 저장 뒤 파일에 기존 칸이 바이트 값 그대로 남는다', () => {
    fs.writeFileSync(file, JSON.stringify(LEGACY))
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ manualRepoOrder: ['/r/a', '/r/b'], manualWorktreeOrder: { '/r/a': ['/r/a/wt'] } })
    const written: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(written).toEqual({ ...LEGACY, manualRepoOrder: ['/r/a', '/r/b'], manualWorktreeOrder: { '/r/a': ['/r/a/wt'] }, ...L470_DEFAULTS })
  })

  it('K4ⓐ 순서를 쓰고 → 새 스토어로 읽으면 같은 순서다(재시작)', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ manualRepoOrder: ['/r/c', '/r/a', '/r/b'], manualWorktreeOrder: { '/r/a': ['/r/a/z', '/r/a/m'] } })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get().manualRepoOrder).toEqual(['/r/c', '/r/a', '/r/b'])
    expect(second.get().manualWorktreeOrder).toEqual({ '/r/a': ['/r/a/z', '/r/a/m'] })
  })

  it('K4ⓓ 손상된 순서 칸(타입 틀림·중복·NaN·null) — 성한 키만 남고 다른 칸은 살아남는다', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        ...LEGACY,
        manualRepoOrder: ['/r/a', 7, null, '/r/a', '', '/r/b', { x: 1 }],
        manualWorktreeOrder: { '/r/a': ['/r/a/1', NaN, '/r/a/1', '/r/a/2'], '/r/b': 'oops', '': ['/x'] },
      }),
    )
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().manualRepoOrder).toEqual(['/r/a', '/r/b'])
    expect(store.get().manualWorktreeOrder).toEqual({ '/r/a': ['/r/a/1', '/r/a/2'] })
    expect(store.get().sidebarWidth).toBe(312)
    expect(store.get().tabOrdinals).toEqual(LEGACY.tabOrdinals)
  })

  it('K4ⓓ 순서 칸이 통째로 다른 타입이면 빈 순서(=기본 순서)다', () => {
    fs.writeFileSync(file, JSON.stringify({ ...LEGACY, manualRepoOrder: 'abc', manualWorktreeOrder: [['/r/a']] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().manualRepoOrder).toEqual([])
    expect(store.get().manualWorktreeOrder).toEqual({})
    expect(store.get().collapsedRepos).toEqual(['/r/b'])
  })

  it('`get()` 의 순서 목록을 고쳐도 스토어 안이 안 바뀐다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ manualWorktreeOrder: { '/r/a': ['/r/a/1'] } })
    store.get().manualWorktreeOrder['/r/a']!.push('/r/a/2')
    expect(store.get().manualWorktreeOrder).toEqual({ '/r/a': ['/r/a/1'] })
  })
})

describe('Workspace options 영속 (LIFE-470 K9)', () => {
  /** 469 출고 직후 사용자 파일의 키 구성(raw/claude/k9b-user-ui-prefs-keys.md) — 값은 지어낸 것. */
  const L469_BODY = {
    sidebarWidth: 300,
    sidebarCollapsed: false,
    collapsedRepos: ['/r/b'],
    collapsedGroups: [],
    expandedAgentGroups: ['/r/a/wt'],
    tabOrdinals: [{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }],
    groupLayouts: [{ worktree: '/r/a', tree: { kind: 'leaf' } }],
    manualRepoOrder: ['/r/b', '/r/a'],
    manualWorktreeOrder: { '/r/a': ['/r/a/wt', '/r/a'] },
  }
  const L469 = { version: 1, ...L469_BODY }

  it('K9ⓑ 470 이전 파일 — 옵션 칸은 기본값(Manual·Project·필터 없음), 469 칸은 그대로', () => {
    fs.writeFileSync(file, JSON.stringify(L469))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toEqual({ ...L469_BODY, ...L470_DEFAULTS })
    expect(store.get().sidebarSortBy).toBe('manual')
    expect(store.get().sidebarGroupBy).toBe('repo')
    expect(store.get().sidebarProjectOrderBy).toBe('manual')
  })

  it('K9ⓐ 모든 옵션을 쓰고 → 새 스토어로 읽으면 같은 값(재시작)', () => {
    fs.writeFileSync(file, JSON.stringify(L469))
    const first = new UiPrefsStore(dir)
    first.load()
    const patch: Partial<UiPrefs> = {
      sidebarGroupBy: 'none',
      sidebarSortBy: 'smart',
      sidebarProjectOrderBy: 'recent',
      sidebarRepoFilter: ['/r/a'],
      sidebarHideDefaultBranch: true,
      sidebarHideDetachedHead: true,
      manualFlatOrder: ['/r/a/wt', '/r/b'],
    }
    first.update(patch)
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject(patch)
    expect(second.get().manualRepoOrder).toEqual(L469.manualRepoOrder)
  })

  it('K9ⓒ 옵션 하나를 써도 파일의 기존 칸은 값 그대로 남는다', () => {
    fs.writeFileSync(file, JSON.stringify(L469))
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ sidebarSortBy: 'name' })
    const written: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(written).toEqual({ ...L469, ...L470_DEFAULTS, sidebarSortBy: 'name' })
  })

  it('K9ⓓ 손상된 새 칸(타입 틀림·모르는 모드 문자열)은 칸마다 기본값, 다른 칸은 살아남는다', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        ...L469,
        sidebarGroupBy: 'status',
        sidebarSortBy: 42,
        sidebarProjectOrderBy: 'manual',
        sidebarRepoFilter: ['/r/a', 3, '', '/r/a', null],
        sidebarHideDefaultBranch: 'yes',
        sidebarHideDetachedHead: true,
        manualFlatOrder: 'nope',
      }),
    )
    const store = new UiPrefsStore(dir)
    store.load()
    const got = store.get()
    expect(got.sidebarGroupBy).toBe('repo')
    expect(got.sidebarSortBy).toBe('manual')
    expect(got.sidebarProjectOrderBy).toBe('manual')
    expect(got.sidebarRepoFilter).toEqual(['/r/a'])
    expect(got.sidebarHideDefaultBranch).toBe(false)
    expect(got.sidebarHideDetachedHead).toBe(true)
    expect(got.manualFlatOrder).toEqual([])
    expect(got.manualRepoOrder).toEqual(L469.manualRepoOrder)
    expect(got.tabOrdinals).toEqual(L469.tabOrdinals)
  })

  it('`get()` 의 필터 목록을 고쳐도 스토어 안이 안 바뀐다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ sidebarRepoFilter: ['/r/a'] })
    store.get().sidebarRepoFilter.push('/x')
    expect(store.get().sidebarRepoFilter).toEqual(['/r/a'])
  })
})

describe('카드 표시 영속 (LIFE-477 K7)', () => {
  /** 470 출고 직후 사용자 파일의 키 구성(raw/claude/k7b-user-ui-prefs-keys.md, 17칸) — 값은 지어낸 것. */
  const L470 = {
    version: 1,
    sidebarWidth: 300,
    sidebarCollapsed: false,
    collapsedRepos: ['/r/b'],
    collapsedGroups: [],
    expandedAgentGroups: ['/r/a/wt'],
    tabOrdinals: [{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }],
    groupLayouts: [{ worktree: '/r/a', tree: { kind: 'leaf' } }],
    manualRepoOrder: ['/r/b', '/r/a'],
    manualWorktreeOrder: { '/r/a': ['/r/a/wt', '/r/a'] },
    manualFlatOrder: ['/r/a/wt'],
    sidebarGroupBy: 'none',
    sidebarSortBy: 'recent',
    sidebarProjectOrderBy: 'recent',
    sidebarRepoFilter: ['/r/a'],
    sidebarHideDefaultBranch: true,
    sidebarHideDetachedHead: false,
  }
  const { version: _version, ...L470_BODY } = L470
  void _version

  it('K7ⓑ 477 이전 파일 — 카드 표시 칸은 기본값(Detailed·에이전트 활동 켬·Compact 에이전트), 470 칸은 그대로', () => {
    fs.writeFileSync(file, JSON.stringify(L470))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toEqual({ ...L470_BODY, pinnedWorktrees: [], collapsedLineage: [], unreadWorktrees: [], tabMarks: [], sidebarCardLayout: 'detailed', sidebarCardProperties: ['inline-agents'], sidebarAgentActivityLayout: 'compact', ...L589_DEFAULTS })
  })

  it('K7ⓐ 세 칸을 쓰고 → 새 스토어로 읽으면 같은 값(재시작)', () => {
    fs.writeFileSync(file, JSON.stringify(L470))
    const first = new UiPrefsStore(dir)
    first.load()
    const patch: Partial<UiPrefs> = { sidebarCardLayout: 'compact', sidebarCardProperties: [], sidebarAgentActivityLayout: 'full' }
    first.update(patch)
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject(patch)
  })

  it('K7ⓒ 카드 표시 칸 하나를 써도 파일의 기존 칸은 값 그대로 남는다(전후 JSON 대조)', () => {
    fs.writeFileSync(file, JSON.stringify(L470))
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ sidebarAgentActivityLayout: 'full' })
    const written: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(written).toEqual({ ...L470, pinnedWorktrees: [], collapsedLineage: [], unreadWorktrees: [], tabMarks: [], sidebarCardLayout: 'detailed', sidebarCardProperties: ['inline-agents'], sidebarAgentActivityLayout: 'full', ...L589_DEFAULTS })
  })

  it('K7ⓓ 손상된 새 칸(타입 틀림·모르는 값·모르는 속성 id)은 기본값/정규화, 다른 칸은 살아남는다', () => {
    fs.writeFileSync(file, JSON.stringify({ ...L470, sidebarCardLayout: 'dense', sidebarCardProperties: ['branch', 'inline-agents', 7, 'inline-agents'], sidebarAgentActivityLayout: 3 }))
    const store = new UiPrefsStore(dir)
    store.load()
    const got = store.get()
    expect(got.sidebarCardLayout).toBe('detailed')
    expect(got.sidebarCardProperties).toEqual(['inline-agents'])
    expect(got.sidebarAgentActivityLayout).toBe('compact')
    expect(got.sidebarGroupBy).toBe('none')
    expect(got.manualFlatOrder).toEqual(['/r/a/wt'])
    expect(got.expandedAgentGroups).toEqual(['/r/a/wt'])
  })

  it('K7ⓓ 속성 칸이 배열이 아니면 기본값, 빈 배열은 빈 배열(= 에이전트 활동 끔 — 198 `[]` 규칙)', () => {
    fs.writeFileSync(file, JSON.stringify({ ...L470, sidebarCardProperties: 'inline-agents' }))
    const a = new UiPrefsStore(dir)
    a.load()
    expect(a.get().sidebarCardProperties).toEqual(['inline-agents'])
    fs.writeFileSync(file, JSON.stringify({ ...L470, sidebarCardProperties: [] }))
    const b = new UiPrefsStore(dir)
    b.load()
    expect(b.get().sidebarCardProperties).toEqual([])
  })

  it('`get()` 의 속성 목록을 고쳐도 스토어 안이 안 바뀐다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.get().sidebarCardProperties.push('inline-agents')
    expect(store.get().sidebarCardProperties).toEqual(['inline-agents'])
  })
})

describe('고정 영속 (LIFE-478 K5ⓖ · 게이트 ⓪ Q1 — ui-prefs)', () => {
  /** 477 출고 뒤 사용자 파일의 키 구성(raw/claude/user-prefs-keys-before.md, 20칸) — 값은 지어낸 것. */
  const L477 = {
    version: 1,
    sidebarWidth: 280,
    sidebarCollapsed: false,
    collapsedRepos: [],
    collapsedGroups: [],
    expandedAgentGroups: ['/r/a/wt'],
    tabOrdinals: [{ tabId: 'wA:t1', groupId: 'wA', ordinal: 1 }],
    groupLayouts: [],
    manualRepoOrder: ['/r/a'],
    manualWorktreeOrder: { '/r/a': ['/r/a', '/r/a/wt'] },
    manualFlatOrder: [],
    sidebarGroupBy: 'repo',
    sidebarSortBy: 'manual',
    sidebarProjectOrderBy: 'manual',
    sidebarRepoFilter: [],
    sidebarHideDefaultBranch: false,
    sidebarHideDetachedHead: false,
    sidebarCardLayout: 'detailed',
    sidebarCardProperties: ['inline-agents'],
    sidebarAgentActivityLayout: 'compact',
  }
  const { version: _v, ...L477_BODY } = L477
  void _v

  it('ⓖ 477 모양 파일 — 고정은 빈 목록, 나머지 칸은 그대로(= 이전 빌드와 같은 사이드바)', () => {
    fs.writeFileSync(file, JSON.stringify(L477))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toEqual({ ...L477_BODY, pinnedWorktrees: [], collapsedLineage: [], unreadWorktrees: [], tabMarks: [], ...L589_DEFAULTS })
  })

  it('ⓖ 고정 목록을 쓰고 새 스토어로 읽으면 같은 값(재시작), 파일의 다른 칸은 값 그대로', () => {
    fs.writeFileSync(file, JSON.stringify(L477))
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ pinnedWorktrees: ['/r/a/wt', '/r/a'] })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get().pinnedWorktrees).toEqual(['/r/a/wt', '/r/a'])
    const written: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(written).toEqual({ ...L477, pinnedWorktrees: ['/r/a/wt', '/r/a'], collapsedLineage: [], unreadWorktrees: [], tabMarks: [], ...L589_DEFAULTS })
  })

  it('ⓖ 손상된 고정 칸 — 문자열 아닌 값·빈 문자열·중복은 버리고 다른 칸은 산다', () => {
    fs.writeFileSync(file, JSON.stringify({ ...L477, pinnedWorktrees: ['/r/a/wt', 3, '', '/r/a/wt', null] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().pinnedWorktrees).toEqual(['/r/a/wt'])
    expect(store.get().manualWorktreeOrder).toEqual(L477.manualWorktreeOrder)
    fs.writeFileSync(file, JSON.stringify({ ...L477, pinnedWorktrees: '/r/a/wt' }))
    const other = new UiPrefsStore(dir)
    other.load()
    expect(other.get().pinnedWorktrees).toEqual([])
  })

  it('`get()` 의 고정 목록을 고쳐도 스토어 안이 안 바뀐다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.get().pinnedWorktrees.push('/x')
    expect(store.get().pinnedWorktrees).toEqual([])
  })
})

describe('안 읽음 벨 영속 (LIFE-471 K8 · 게이트 ⓪ Q1 — ui-prefs 경로 키)', () => {
  // 478 출고 모양(고정 칸까지 있고 벨 칸은 없다).
  const L478 = {
    version: 1, sidebarWidth: 280, sidebarCollapsed: false, collapsedRepos: [], collapsedGroups: [], expandedAgentGroups: [], tabOrdinals: [], groupLayouts: [],
    manualRepoOrder: ['/r/a'], manualWorktreeOrder: {}, manualFlatOrder: [], pinnedWorktrees: ['/r/a/wt'],
    sidebarGroupBy: 'repo', sidebarSortBy: 'manual', sidebarProjectOrderBy: 'manual', sidebarRepoFilter: [], sidebarHideDefaultBranch: false,
    sidebarHideDetachedHead: false, sidebarCardLayout: 'detailed', sidebarCardProperties: ['inline-agents'], sidebarAgentActivityLayout: 'compact',
  }
  const { version: _v, ...L478_BODY } = L478
  void _v

  it('ⓒ 478 모양 파일 — 벨 없음(빈 목록), 나머지 칸은 그대로(= 이전 빌드와 같은 사이드바)', () => {
    fs.writeFileSync(file, JSON.stringify(L478))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toEqual({ ...L478_BODY, collapsedLineage: [], unreadWorktrees: [], tabMarks: [], ...L589_DEFAULTS })
  })
  it('ⓐ 벨 목록을 쓰고 새 스토어로 읽으면 같은 값(재시작), 파일의 다른 칸은 값 그대로', () => {
    fs.writeFileSync(file, JSON.stringify(L478))
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ unreadWorktrees: ['/r/a', '/r/a/wt'] })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get().unreadWorktrees).toEqual(['/r/a', '/r/a/wt'])
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ ...L478, collapsedLineage: [], unreadWorktrees: ['/r/a', '/r/a/wt'], tabMarks: [], ...L589_DEFAULTS })
  })
  it('손상된 벨 칸 — 문자열 아닌 값·빈 문자열·중복은 버리고 다른 칸은 산다', () => {
    fs.writeFileSync(file, JSON.stringify({ ...L478, unreadWorktrees: ['/r/a', 7, '', '/r/a', null] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().unreadWorktrees).toEqual(['/r/a'])
    expect(store.get().pinnedWorktrees).toEqual(['/r/a/wt'])
  })
  it('`get()` 의 벨 목록을 고쳐도 스토어 안이 안 바뀐다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.get().unreadWorktrees.push('/x')
    expect(store.get().unreadWorktrees).toEqual([])
  })
})

describe('「N 하위」 접기 영속 (LIFE-576 K2ⓑ·ⓔ — ui-prefs `collapsedLineage`)', () => {
  it('없는 칸(이전 빌드 파일) = 빈 목록 — 기본 펼침(D6)', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sidebarWidth: 280, pinnedWorktrees: ['/r/a/wt'] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().collapsedLineage).toEqual([])
    expect(store.get().pinnedWorktrees).toEqual(['/r/a/wt'])
  })
  it('접은 부모를 쓰고 새 스토어로 읽으면 같은 값(재시작 왕복 — 화이트리스트 통과)', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ collapsedLineage: ['/r/a/coord', '/gone/parent'] })
    const second = new UiPrefsStore(dir)
    second.load()
    // 없는 부모 경로도 그대로 실어 나른다 — 무시는 화면 몫(K2ⓔ, `nestSectionItems` 는 자식이 없는 경로를 접힘으로 안 본다).
    expect(second.get().collapsedLineage).toEqual(['/r/a/coord', '/gone/parent'])
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).collapsedLineage).toEqual(['/r/a/coord', '/gone/parent'])
  })
  it('손상된 칸 — 문자열 아닌 값·빈 문자열·중복은 버리고 다른 칸은 산다', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, collapsedLineage: ['/r/a', 3, '', '/r/a', null], unreadWorktrees: ['/r/b'] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().collapsedLineage).toEqual(['/r/a'])
    expect(store.get().unreadWorktrees).toEqual(['/r/b'])
    fs.writeFileSync(file, JSON.stringify({ version: 1, collapsedLineage: '/r/a' }))
    const other = new UiPrefsStore(dir)
    other.load()
    expect(other.get().collapsedLineage).toEqual([])
  })
  it('`get()` 의 목록을 고쳐도 스토어 안이 안 바뀐다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.get().collapsedLineage.push('/x')
    expect(store.get().collapsedLineage).toEqual([])
  })
})

describe('오른쪽 패널·탐색기 영속 (LIFE-589 E1ⓒ·E2ⓓⓔ)', () => {
  it('쓰고 → 새 스토어로 읽으면 같은 값(재시작), 다른 칸은 그대로', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ sidebarWidth: 280 })
    first.update({ rightPanelOpen: true, rightPanelWidth: 412, explorerShowDotfiles: false, explorerShowIgnored: false })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject({ sidebarWidth: 280, rightPanelOpen: true, rightPanelWidth: 412, explorerShowDotfiles: false, explorerShowIgnored: false })
  })
  it('손상된 칸은 칸마다 기본값', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, rightPanelOpen: 'yes', rightPanelWidth: 'wide', explorerShowDotfiles: 0, explorerShowIgnored: false, sidebarWidth: 300 }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toMatchObject({ rightPanelOpen: false, rightPanelWidth: null, explorerShowDotfiles: true, explorerShowIgnored: false, sidebarWidth: 300 })
  })
})

describe('오른쪽 패널 머리 순서 영속 (CORR-39 C7)', () => {
  it('ⓐ 칸 없음(옛 파일)·배열 아님 → 빈 목록(기본), 다른 오른쪽 패널 칸은 그대로(ⓓ)', () => {
    for (const order of [undefined, 'scm', { a: 1 }, 42]) {
      fs.writeFileSync(file, JSON.stringify({ version: 1, rightPanelOpen: true, rightPanelView: 'scm', rightPanelWidth: 330, rightPanelDetailWidth: 600, ...(order === undefined ? {} : { rightPanelOrder: order }) }))
      const store = new UiPrefsStore(dir)
      store.load()
      expect(store.get()).toMatchObject({ rightPanelOrder: [], rightPanelOpen: true, rightPanelView: 'scm', rightPanelWidth: 330, rightPanelDetailWidth: 600 })
    }
  })
  it('ⓐ 모르는 이름·중복은 버리고 빠진 보기는 기본 자리에 끼운다', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, rightPanelOrder: ['detail', 'terminal', 'detail', 3, 'pr', 'search', 'scm', 'explorer'] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().rightPanelOrder).toEqual(['detail', 'pr', 'sessions', 'search', 'scm', 'explorer'])
  })
  it('ⓐ 정규화해 기본 순서가 되면 빈 목록', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, rightPanelOrder: ['explorer', 'scm', 'search', 'pr', 'sessions', 'detail', 'detail'] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().rightPanelOrder).toEqual([])
  })
  it('쓰고 새 스토어로 읽으면 같은 순서(재시작), 초기화(빈 목록)도 그대로 · get 은 사본', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ rightPanelOrder: ['scm', 'explorer', 'search', 'pr', 'sessions', 'detail'] })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get().rightPanelOrder).toEqual(['scm', 'explorer', 'search', 'pr', 'sessions', 'detail'])
    second.get().rightPanelOrder.push('detail')
    expect(second.get().rightPanelOrder).toHaveLength(6)
    second.update({ rightPanelOrder: [] })
    const third = new UiPrefsStore(dir)
    third.load()
    expect(third.get().rightPanelOrder).toEqual([])
  })
})

describe('오른쪽 패널 보기·보기별 폭 영속 (LIFE-682 A3)', () => {
  it('보기·두 폭을 쓰고 → 새 스토어로 읽으면 같은 값(재시작), 탐색기 폭을 바꿔도 상세 폭 불변', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ rightPanelOpen: true, rightPanelView: 'detail', rightPanelWidth: 330, rightPanelDetailWidth: 600 })
    first.update({ rightPanelWidth: 250 })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject({ rightPanelOpen: true, rightPanelView: 'detail', rightPanelWidth: 250, rightPanelDetailWidth: 600 })
  })
  it('682 이전 파일 — 기존 rightPanelWidth 는 탐색기 폭으로 이어받고, 보기는 탐색기·상세 폭은 기본(null)', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, rightPanelOpen: true, rightPanelWidth: 412 }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toMatchObject({ rightPanelOpen: true, rightPanelWidth: 412, rightPanelView: 'explorer', rightPanelDetailWidth: null })
  })
  it('깨진 값 — 모르는 보기 이름은 탐색기, 숫자 아닌·무한 폭은 null(기본). 다른 칸은 그대로', () => {
    // LIFE-683 — 'scm' 은 이제 아는 보기라 모르는 이름 예를 'terminal' 로 바꿨다.
    fs.writeFileSync(file, '{"version":1,"rightPanelView":"terminal","rightPanelDetailWidth":"wide","rightPanelWidth":1e999,"sidebarWidth":300}')
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toMatchObject({ rightPanelView: 'explorer', rightPanelDetailWidth: null, rightPanelWidth: null, sidebarWidth: 300 })
  })
  it('LIFE-683 — 소스 제어 보기·보기 모드를 쓰고 새 스토어로 읽으면 같은 값, 폭은 탐색기 칸 하나, 깨진 모드는 목록', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ rightPanelOpen: true, rightPanelView: 'scm', scmViewMode: 'tree', rightPanelWidth: 333 })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject({ rightPanelView: 'scm', scmViewMode: 'tree', rightPanelWidth: 333, rightPanelDetailWidth: null })
    fs.writeFileSync(file, '{"version":1,"rightPanelView":"scm","scmViewMode":"grid"}')
    const third = new UiPrefsStore(dir)
    third.load()
    expect(third.get()).toMatchObject({ rightPanelView: 'scm', scmViewMode: 'list' })
  })
  it('LIFE-811 C10 — PR 보기를 쓰고 새 스토어로 읽으면 같은 값, 파일에 적힌 `pr` 도 읽는다, 모르는 이름은 여전히 탐색기', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ rightPanelOpen: true, rightPanelView: 'pr' })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject({ rightPanelOpen: true, rightPanelView: 'pr' })
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).rightPanelView).toBe('pr')
    fs.writeFileSync(file, '{"version":1,"rightPanelView":"PR"}')
    const third = new UiPrefsStore(dir)
    third.load()
    expect(third.get()).toMatchObject({ rightPanelView: 'explorer' })
  })
  it('LIFE-803 C4ⓖ — 검색 보기를 쓰고 새 스토어로 읽으면 같은 값, 파일에 적힌 `search` 도 읽는다, 모르는 이름은 여전히 탐색기', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    first.update({ rightPanelOpen: true, rightPanelView: 'search' })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject({ rightPanelOpen: true, rightPanelView: 'search' })
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).rightPanelView).toBe('search')
    fs.writeFileSync(file, '{"version":1,"rightPanelView":"Search"}')
    const third = new UiPrefsStore(dir)
    third.load()
    expect(third.get()).toMatchObject({ rightPanelView: 'explorer' })
  })
})

describe('세션 히스토리 보기·필터 영속 (LIFE-808 C14)', () => {
  it('세션 보기·빈 세션 숨기기·에이전트 필터를 쓰고 새 스토어로 읽으면 같은 값 — 파일 칸도 같다', () => {
    const first = new UiPrefsStore(dir)
    first.load()
    expect(first.get()).toMatchObject({ rightPanelView: 'explorer', sessionHistoryHideEmpty: true, sessionHistoryAgents: { claude: true, codex: true } })
    first.update({ rightPanelOpen: true, rightPanelView: 'sessions', sessionHistoryHideEmpty: false, sessionHistoryAgents: { claude: false, codex: true } })
    const second = new UiPrefsStore(dir)
    second.load()
    expect(second.get()).toMatchObject({ rightPanelOpen: true, rightPanelView: 'sessions', sessionHistoryHideEmpty: false, sessionHistoryAgents: { claude: false, codex: true } })
    const written = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect([written.rightPanelView, written.sessionHistoryHideEmpty, written.sessionHistoryAgents]).toEqual(['sessions', false, { claude: false, codex: true }])
  })
  it('깨진·모르는 값은 기본값 — 보기 이름 `Sessions` 는 탐색기, 숨김 문자열은 켬, 에이전트 칸은 칸마다 기본(켬)', () => {
    fs.writeFileSync(file, '{"version":1,"rightPanelView":"Sessions","sessionHistoryHideEmpty":"no","sessionHistoryAgents":{"claude":"off","codex":false}}')
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get()).toMatchObject({ rightPanelView: 'explorer', sessionHistoryHideEmpty: true, sessionHistoryAgents: { claude: true, codex: false } })
    fs.writeFileSync(file, '{"version":1,"sessionHistoryAgents":[true,false]}')
    const third = new UiPrefsStore(dir)
    third.load()
    expect(third.get()).toMatchObject({ sessionHistoryAgents: { claude: true, codex: true } })
  })
  it('get() 은 에이전트 필터 사본을 준다 — 받은 쪽이 고쳐도 스토어 값은 그대로', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.get().sessionHistoryAgents.claude = false
    expect(store.get().sessionHistoryAgents).toEqual({ claude: true, codex: true })
  })
})

describe('최근 연 파일 영속 (LIFE-593 E5ⓓⓔ)', () => {
  it('쓰고 → 새 스토어로 읽으면 같은 순서다(재시작)', () => {
    const one = new UiPrefsStore(dir)
    one.load()
    one.update({ recentFiles: { '/wt/a': ['src/b.ts', 'src/a.ts'], '/wt/b': ['README.md'] } })
    const two = new UiPrefsStore(dir)
    two.load()
    expect(two.get().recentFiles).toEqual({ '/wt/a': ['src/b.ts', 'src/a.ts'], '/wt/b': ['README.md'] })
  })
  it('ⓔ E8ⓔ 상대 경로만 — 절대 경로·.. ·NUL·상대 키는 버리고 다른 칸은 그대로', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, sidebarWidth: 300, recentFiles: { '/wt/a': ['/etc/passwd', '../x', 'a\u0000b', 'ok.ts', 'ok.ts', 7], relative: ['x.ts'], '/wt/c': 'nope' } }),
    )
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().recentFiles).toEqual({ '/wt/a': ['ok.ts'] })
    expect(store.get().sidebarWidth).toBe(300)
  })
  it('ⓓ 칸이 깨져도(배열·문자열) 앱은 뜨고 빈 기록이다', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sidebarCollapsed: true, recentFiles: ['broken'] }))
    const store = new UiPrefsStore(dir)
    store.load()
    expect(store.get().recentFiles).toEqual({})
    expect(store.get().sidebarCollapsed).toBe(true)
  })
  it('렌더러가 준 기록도 저장 전에 같은 규칙으로 거른다', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ recentFiles: { '/wt/a': ['../../etc/passwd', 'fine.ts'] } })
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).recentFiles).toEqual({ '/wt/a': ['fine.ts'] })
  })
  it('ⓔ 새 칸은 기존 칸 형식을 바꾸지 않는다(최상위 키 하나 추가 — 기준 빌드 실물 대조는 최종 관문)', () => {
    const store = new UiPrefsStore(dir)
    store.load()
    store.update({ sidebarWidth: 280, explorerShowDotfiles: false, recentFiles: { '/wt/a': ['x.ts'] } })
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(raw).toMatchObject({ sidebarWidth: 280, explorerShowDotfiles: false })
  })
})
