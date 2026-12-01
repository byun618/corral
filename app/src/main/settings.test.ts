// 사용자 설정 저장소 (LIFE-512 K1ⓐⓒⓓⓕ) — 실제로 디스크에 쓰고 새 저장소로 다시 읽는다.
// 손으로 고친 파일이 다른 칸을 깨뜨리지 않는 것(칸별 격리), 바꾸기 전에는 파일을 만들지 않는 것(K9 원복이 「없음」 으로 돌아가게),
// ui-prefs 와 칸이 겹치지 않는 것(U8)을 같이 본다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_TERMINAL_THEME, TERMINAL_COLOR_OVERRIDE_KEYS, type TerminalColorOverrideKey } from '../shared/terminal-settings.js'
import { SettingsStore } from './settings.js'
import { UiPrefsStore } from './ui-prefs.js'

let dir = ''
let file = ''
let saved: string | undefined

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l512-settings-'))
  file = path.join(dir, 'settings.json')
  saved = process.env.CORRAL_SETTINGS
  process.env.CORRAL_SETTINGS = file
})
afterEach(() => {
  if (saved === undefined) delete process.env.CORRAL_SETTINGS
  else process.env.CORRAL_SETTINGS = saved
  fs.rmSync(dir, { recursive: true, force: true })
})

const fresh = (): SettingsStore => {
  const store = new SettingsStore(dir)
  store.load()
  return store
}

describe('SettingsStore — 기본값·파일 생성 시점', () => {
  it('파일이 없으면 Orca 198 기본값이고 파일을 만들지 않는다', () => {
    const store = fresh()
    expect(store.get()).toEqual(DEFAULT_SETTINGS)
    expect(store.get()).toMatchObject({ terminalFontSize: 14, terminalFontFamily: 'SF Mono', terminalFontWeight: 500, terminalFontWeightBold: 700, terminalLineHeight: 1, terminalThemeDark: 'Ghostty Default Style Dark', terminalCursorStyle: 'block', terminalCursorBlink: true, terminalInactivePaneOpacity: 0.9, terminalDividerColorDark: '#3f3f46', terminalDividerThicknessPx: 3 })
    expect(fs.existsSync(file)).toBe(false)
  })

  it('바뀌는 것이 없는 갱신은 쓰지 않는다 — 기본값과 같은 값을 보내도 파일이 생기지 않는다', () => {
    const store = fresh()
    const result = store.update({ terminalFontSize: 14, terminalThemeDark: DEFAULT_TERMINAL_THEME })
    expect(result.status).toBe('unchanged')
    expect(fs.existsSync(file)).toBe(false)
  })

  it('CORRAL_SETTINGS 가 없으면 <userData>/settings.json', () => {
    delete process.env.CORRAL_SETTINGS
    expect(new SettingsStore(dir).file).toBe(path.join(dir, 'settings.json'))
  })
})

describe('SettingsStore — 영속·부분 갱신', () => {
  it('재기동해도 남는다 (새 저장소로 다시 읽는다)', () => {
    const store = fresh()
    store.update({ terminalThemeDark: 'Dracula', terminalFontSize: 16 })
    const again = fresh()
    expect(again.get()).toEqual({ ...DEFAULT_SETTINGS, terminalThemeDark: 'Dracula', terminalFontSize: 16 })
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(onDisk.version).toBe(1)
    expect(onDisk.terminalThemeDark).toBe('Dracula')
  })

  it('부분 갱신은 준 칸만 덮는다', () => {
    const store = fresh()
    store.update({ terminalFontSize: 18 })
    store.update({ terminalCursorStyle: 'bar' })
    expect(store.get()).toEqual({ ...DEFAULT_SETTINGS, terminalFontSize: 18, terminalCursorStyle: 'bar' })
  })

  it('연속 갱신(± 연타·숫자 입력)에도 파일이 깨지지 않고 마지막 값이 남는다 — 즉시 쓰기라 종료 비우기가 필요 없다', () => {
    const store = fresh()
    for (const size of [15, 16, 17, 18, 19, 1, 16]) store.update({ terminalFontSize: size })
    // 1 은 범위 밖 → 거부(r1 R1-02, 파일·IPC 경로는 고정하지 않는다)되고 16 이 마지막이다.
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).terminalFontSize).toBe(16)
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([])
    expect(fresh().get().terminalFontSize).toBe(16)
  })

  it('잘못된 갱신 칸은 버리고 나머지는 적용한다', () => {
    const store = fresh()
    const result = store.update({ terminalFontSize: 'big', terminalThemeDark: 'Nope', terminalCursorStyle: 'beam', terminalDividerColorDark: 'red', unknownKey: 1, terminalLineHeight: 1.5 })
    expect(result.status).toBe('saved')
    expect(store.get()).toEqual({ ...DEFAULT_SETTINGS, terminalLineHeight: 1.5 })
  })

  it('get() 은 복사본이다 — 받은 값을 고쳐도 저장소가 바뀌지 않는다', () => {
    const store = fresh()
    const got = store.get()
    got.terminalFontSize = 99
    got.terminalThemeDark = 'Dracula'
    expect(store.get()).toEqual(DEFAULT_SETTINGS)
  })
})

describe('SettingsStore — 쓰기 실패(r1 R1-03)', () => {
  it('쓰기가 실패하면 메모리를 확정하지 않고 저장값을 돌려준다 — 같은 값 재시도가 파일을 쓴다', () => {
    const store = fresh()
    // 대상 경로를 디렉터리로 막아 rename 이 EISDIR/EPERM 으로 실패하게 한다.
    fs.mkdirSync(file)
    const failed = store.update({ terminalFontSize: 16 })
    expect(failed.status).toBe('failed')
    expect(failed.settings.terminalFontSize).toBe(14)
    expect(store.get().terminalFontSize).toBe(14)
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([])
    fs.rmSync(file, { recursive: true })
    const retried = store.update({ terminalFontSize: 16 })
    expect(retried.status).toBe('saved')
    expect(retried.settings.terminalFontSize).toBe(16)
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).terminalFontSize).toBe(16)
    expect(fresh().get().terminalFontSize).toBe(16)
  })
})

describe('SettingsStore — 글꼴군 200자 초과(r3 R3-01)', () => {
  it('201자는 그 칸만 거부 — unchanged · 메모리·파일 바이트 그대로 · 200자는 저장된다', () => {
    const store = fresh()
    expect(store.update({ terminalFontFamily: 'Menlo' }).status).toBe('saved')
    const before = fs.readFileSync(file, 'utf8')
    const rejected = store.update({ terminalFontFamily: 'X'.repeat(201) })
    expect(rejected.status).toBe('unchanged')
    expect(store.get().terminalFontFamily).toBe('Menlo')
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    expect(store.update({ terminalFontFamily: 'Y'.repeat(200) }).status).toBe('saved')
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).terminalFontFamily).toBe('Y'.repeat(200))
  })
})

describe('SettingsStore — 정리까지 실패(r2 R2-01)', () => {
  it('부모 폴더 권한이 없어 쓰기·임시 파일 정리가 둘 다 실패해도 던지지 않고 failed — 권한을 돌리면 같은 값 재시도가 저장된다', () => {
    const locked = path.join(dir, 'locked')
    fs.mkdirSync(locked)
    process.env.CORRAL_SETTINGS = path.join(locked, 'settings.json')
    const store = new SettingsStore(dir)
    store.load()
    fs.chmodSync(locked, 0o000)
    try {
      const failed = store.update({ terminalFontSize: 18 })
      expect(failed.status).toBe('failed')
      expect(failed.settings.terminalFontSize).toBe(14)
      expect(store.get().terminalFontSize).toBe(14)
    } finally {
      fs.chmodSync(locked, 0o700)
    }
    const retried = store.update({ terminalFontSize: 18 })
    expect(retried.status).toBe('saved')
    expect(JSON.parse(fs.readFileSync(path.join(locked, 'settings.json'), 'utf8')).terminalFontSize).toBe(18)
    expect(fs.readdirSync(locked).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})

describe('SettingsStore — 손상 격리 (칸마다 따로 기본값)', () => {
  it('손상된 칸만 기본값이고 나머지는 산다', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, terminalFontSize: 'x', terminalThemeDark: 'Dracula', terminalCursorStyle: 42, terminalCursorBlink: false, terminalDividerColorDark: '#zzz', terminalDividerThicknessPx: 5 }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalThemeDark: 'Dracula', terminalCursorBlink: false, terminalDividerThicknessPx: 5 })
  })

  it('범위 밖 숫자는 그 칸만 기본값이다 — 범위 고정은 UI 입력에서만(r1 R1-02)', () => {
    fs.writeFileSync(file, JSON.stringify({ terminalFontSize: 30, terminalFontWeight: 50, terminalLineHeight: 9, terminalInactivePaneOpacity: -1, terminalDividerThicknessPx: 100, terminalFontWeightBold: 760 }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalFontWeightBold: 760 })
  })

  it('codex r1 R1-02 재현 입력 — 범위 밖 칸은 기본값, 유효한 칸은 산다', () => {
    fs.writeFileSync(file, JSON.stringify({ terminalFontSize: 99, terminalLineHeight: 0, terminalDividerThicknessPx: -1, terminalThemeDark: 'Dracula' }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalThemeDark: 'Dracula' })
  })

  it('없는 테마 이름은 기본 테마로', () => {
    fs.writeFileSync(file, JSON.stringify({ terminalThemeDark: 'Not A Theme' }))
    expect(fresh().get().terminalThemeDark).toBe(DEFAULT_TERMINAL_THEME)
  })

  it('JSON 이 깨졌거나 객체가 아니면 전부 기본값', () => {
    fs.writeFileSync(file, '{not json')
    expect(fresh().get()).toEqual(DEFAULT_SETTINGS)
    fs.writeFileSync(file, '[1,2]')
    expect(fresh().get()).toEqual(DEFAULT_SETTINGS)
  })
})

describe('U8 — settings.json 과 ui-prefs.json 은 칸이 겹치지 않는다', () => {
  it('두 저장소 기본값의 키 교집합이 0 이다(버전 칸 제외)', () => {
    const prefsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'l512-uiprefs-'))
    const savedPrefs = process.env.CORRAL_UI_PREFS
    process.env.CORRAL_UI_PREFS = path.join(prefsDir, 'ui-prefs.json')
    try {
      const prefs = new UiPrefsStore(prefsDir)
      prefs.load()
      const prefKeys = new Set(Object.keys(prefs.get()))
      const shared = Object.keys(fresh().get()).filter((key) => prefKeys.has(key))
      expect(shared).toEqual([])
      expect(prefKeys.size).toBeGreaterThan(5)
    } finally {
      if (savedPrefs === undefined) delete process.env.CORRAL_UI_PREFS
      else process.env.CORRAL_UI_PREFS = savedPrefs
      fs.rmSync(prefsDir, { recursive: true, force: true })
    }
  })
})

describe('terminalColorOverrides (LIFE-513 K7)', () => {
  it('override 칸 22개 — 타입의 칸과 목록이 같다(R1-06, as const 대신 명시 타입)', () => {
    // Record 는 칸이 빠지거나 남으면 typecheck 가 실패한다 — 목록과 타입이 어긋나지 않게 묶는 자리.
    const every: Record<TerminalColorOverrideKey, true> = {
      foreground: true, background: true, cursor: true, cursorAccent: true, selectionBackground: true, selectionForeground: true,
      black: true, red: true, green: true, yellow: true, blue: true, magenta: true, cyan: true, white: true,
      brightBlack: true, brightRed: true, brightGreen: true, brightYellow: true, brightBlue: true, brightMagenta: true, brightCyan: true, brightWhite: true,
    }
    expect([...TERMINAL_COLOR_OVERRIDE_KEYS].sort()).toEqual(Object.keys(every).sort())
    expect(new Set(TERMINAL_COLOR_OVERRIDE_KEYS).size).toBe(22)
  })

  it('기본값은 빈 override 이고, 파일이 없을 때 빈 override 를 보내도 파일을 만들지 않는다', () => {
    const store = fresh()
    expect(store.get().terminalColorOverrides).toEqual({})
    expect(store.update({ terminalColorOverrides: {} }).status).toBe('unchanged')
    expect(fs.existsSync(file)).toBe(false)
  })

  it('저장·재기동 유지 · 값은 소문자 · 같은 내용(키 순서 달라도)이면 쓰지 않는다', () => {
    const store = fresh()
    expect(store.update({ terminalColorOverrides: { background: '#1A1B26', red: '#F00' } }).status).toBe('saved')
    expect(fresh().get().terminalColorOverrides).toEqual({ background: '#1a1b26', red: '#f00' })
    expect(store.update({ terminalColorOverrides: { red: '#f00', background: '#1a1b26' } }).status).toBe('unchanged')
  })

  it('패치는 통째로 바꾼다 — {} 가 비움이고, 비운 상태가 재기동 뒤 유지된다', () => {
    const store = fresh()
    store.update({ terminalColorOverrides: { background: '#101010' } })
    expect(store.update({ terminalColorOverrides: {} }).status).toBe('saved')
    expect(store.get().terminalColorOverrides).toEqual({})
    expect(fresh().get().terminalColorOverrides).toEqual({})
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).terminalColorOverrides).toEqual({})
  })

  it('테마 + 비움을 한 번의 쓰기로(F12 쓰기 모양)', () => {
    const store = fresh()
    store.update({ terminalColorOverrides: { background: '#101010' } })
    const result = store.update({ terminalThemeDark: 'Dracula', terminalColorOverrides: {} })
    expect(result.status).toBe('saved')
    expect(fresh().get()).toMatchObject({ terminalThemeDark: 'Dracula', terminalColorOverrides: {} })
  })

  it('손상 격리(파일) — 잘못된 키·값은 그 키만 버리고, 다른 칸과 다른 색은 산다', () => {
    fs.writeFileSync(file, JSON.stringify({ terminalFontSize: 16, terminalColorOverrides: { background: '#101010', bold: '#ffffff', red: 'red', extendedAnsi: ['#000000'], green: '#00ff00', __proto__: { x: 1 } } }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalFontSize: 16, terminalColorOverrides: { background: '#101010', green: '#00ff00' } })
  })

  it('손상 격리(파일) — 칸이 객체가 아니면 그 칸만 기본값(빈 override)', () => {
    fs.writeFileSync(file, JSON.stringify({ terminalThemeDark: 'Dracula', terminalColorOverrides: ['#000000'] }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalThemeDark: 'Dracula' })
  })

  it('손상 격리(IPC 패치) — 잘못된 색만 버리고, 전부 잘못이면 기존 override 를 지우지 않는다', () => {
    const store = fresh()
    store.update({ terminalColorOverrides: { background: '#101010' } })
    expect(store.update({ terminalColorOverrides: { nope: '#123456', red: 'crimson' } }).status).toBe('unchanged')
    expect(store.get().terminalColorOverrides).toEqual({ background: '#101010' })
    store.update({ terminalColorOverrides: { foreground: '#eeeeee', red: 'crimson' } })
    expect(store.get().terminalColorOverrides).toEqual({ foreground: '#eeeeee' })
    expect(store.update({ terminalColorOverrides: 'x' }).status).toBe('unchanged')
  })

  it('get() 의 override 는 복사본이다', () => {
    const store = fresh()
    store.update({ terminalColorOverrides: { background: '#101010' } })
    store.get().terminalColorOverrides.background = '#ffffff'
    expect(store.get().terminalColorOverrides).toEqual({ background: '#101010' })
  })
})

describe('defaultAgent (LIFE-515 K1)', () => {
  it('기본값은 자동이고, 파일이 없을 때 자동을 보내도 파일을 만들지 않는다', () => {
    const store = fresh()
    expect(store.get().defaultAgent).toBe('auto')
    expect(store.update({ defaultAgent: 'auto' }).status).toBe('unchanged')
    expect(fs.existsSync(file)).toBe(false)
  })

  it('다섯 값 왕복 — 저장·재기동 뒤 같은 값', () => {
    const store = fresh()
    for (const value of ['blank', 'claude', 'codex', 'grok', 'auto'] as const) {
      expect(store.update({ defaultAgent: value }).status).toBe('saved')
      expect(fresh().get().defaultAgent).toBe(value)
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).defaultAgent).toBe(value)
    }
  })

  it('같은 값 쓰기는 unchanged — 파일을 다시 쓰지 않는다', () => {
    const store = fresh()
    store.update({ defaultAgent: 'codex' })
    const before = fs.statSync(file).mtimeMs
    fs.utimesSync(file, new Date(0), new Date(0))
    expect(store.update({ defaultAgent: 'codex' }).status).toBe('unchanged')
    expect(fs.statSync(file).mtimeMs).toBe(0)
    expect(before).toBeGreaterThan(0)
  })

  it('손상 격리(파일) — 모르는 문자열·타입은 그 칸만 자동, 다른 칸은 산다', () => {
    for (const bad of ['opencode', 'Claude', 'shell', null, 3, ['codex'], { agent: 'codex' }]) {
      fs.writeFileSync(file, JSON.stringify({ terminalFontSize: 16, defaultAgent: bad }))
      expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalFontSize: 16 })
    }
  })

  it('손상 격리(IPC 패치) — 잘못된 값은 버리고 직전 값 유지, 함께 온 다른 칸은 적용', () => {
    const store = fresh()
    store.update({ defaultAgent: 'grok' })
    expect(store.update({ defaultAgent: 'shell' }).status).toBe('unchanged')
    expect(store.update({ defaultAgent: null, terminalFontSize: 15 }).status).toBe('saved')
    expect(fresh().get()).toMatchObject({ defaultAgent: 'grok', terminalFontSize: 15 })
  })
})

describe('확인 대화상자 칸 셋 (LIFE-516 K1)', () => {
  const KEYS: ReadonlyArray<'confirmClosePinnedTab' | 'skipCloseTerminalWithRunningProcessConfirm' | 'skipDeleteWorktreeConfirm'> = ['confirmClosePinnedTab', 'skipCloseTerminalWithRunningProcessConfirm', 'skipDeleteWorktreeConfirm']

  it('기본값 = 셋 다 「묻는다」(지금 동작) — 칸 없는 기존 파일도 같고, 기본값을 보내도 파일을 만들지 않는다', () => {
    const store = fresh()
    expect(store.get()).toMatchObject({ confirmClosePinnedTab: true, skipCloseTerminalWithRunningProcessConfirm: false, skipDeleteWorktreeConfirm: false })
    expect(store.update({ confirmClosePinnedTab: true, skipCloseTerminalWithRunningProcessConfirm: false, skipDeleteWorktreeConfirm: false }).status).toBe('unchanged')
    expect(fs.existsSync(file)).toBe(false)
    fs.writeFileSync(file, JSON.stringify({ version: 1, terminalFontSize: 16 }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, terminalFontSize: 16 })
  })

  it('왕복 — 칸마다 저장·재기동 뒤 같은 값, 다른 두 칸은 그대로', () => {
    for (const key of KEYS) {
      const store = fresh()
      const flipped = !DEFAULT_SETTINGS[key]
      expect(store.update({ [key]: flipped }).status).toBe('saved')
      expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, [key]: flipped })
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))[key]).toBe(flipped)
      expect(store.update({ [key]: DEFAULT_SETTINGS[key] }).status).toBe('saved')
      expect(fresh().get()).toEqual(DEFAULT_SETTINGS)
    }
  })

  it('같은 값 쓰기는 unchanged — 파일을 다시 쓰지 않는다', () => {
    const store = fresh()
    store.update({ skipDeleteWorktreeConfirm: true })
    fs.utimesSync(file, new Date(0), new Date(0))
    expect(store.update({ skipDeleteWorktreeConfirm: true }).status).toBe('unchanged')
    expect(fs.statSync(file).mtimeMs).toBe(0)
  })

  it('손상 격리(파일) — boolean 아님은 그 칸만 기본값, 다른 칸은 산다', () => {
    for (const key of KEYS) {
      for (const bad of ['true', 0, 1, null, [], {}]) {
        fs.writeFileSync(file, JSON.stringify({ terminalFontSize: 16, skipDeleteWorktreeConfirm: key === 'skipDeleteWorktreeConfirm' ? false : true, [key]: bad }))
        const expected = { ...DEFAULT_SETTINGS, terminalFontSize: 16, skipDeleteWorktreeConfirm: key === 'skipDeleteWorktreeConfirm' ? false : true }
        expect(fresh().get()).toEqual(expected)
      }
    }
  })

  it('손상 격리(IPC 패치) — 잘못된 값은 버리고 직전 값 유지, 함께 온 다른 칸은 적용', () => {
    const store = fresh()
    store.update({ confirmClosePinnedTab: false })
    expect(store.update({ confirmClosePinnedTab: 'true' }).status).toBe('unchanged')
    expect(store.update({ skipCloseTerminalWithRunningProcessConfirm: 1, terminalFontSize: 15 }).status).toBe('saved')
    expect(fresh().get()).toMatchObject({ confirmClosePinnedTab: false, skipCloseTerminalWithRunningProcessConfirm: false, terminalFontSize: 15 })
  })
})

describe('데스크톱 알림 칸 (LIFE-854 N7①)', () => {
  const NEXT = { notifyEnabled: false, notifyTaskComplete: false, notifyInputNeeded: false, notifySuppressWhenFocused: false, notifySound: 'glass', notifySoundVolume: 35, notifyDockBadge: false } as const

  it('기본값 — 전체·작업 완료·입력 필요·포커스 중 억제·배지 켬, 알림음 OS 기본, 음량 70', () => {
    expect(fresh().get()).toMatchObject({ notifyEnabled: true, notifyTaskComplete: true, notifyInputNeeded: true, notifySuppressWhenFocused: true, notifySound: 'system', notifySoundVolume: 70, notifyDockBadge: true })
  })

  it('왕복 — 일곱 칸을 저장 → 재기동 뒤 같은 값(Settings·DEFAULT_SETTINGS·readSettingField·SETTING_KEYS·sanitizeSettingsPatch 를 다 지난다)', () => {
    const store = fresh()
    expect(store.update(NEXT).status).toBe('saved')
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, ...NEXT })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject(NEXT)
  })

  it('손상 격리 — 잘못된 값은 그 칸만 기본값(파일), IPC 패치는 그 칸만 버리고 나머지를 적용', () => {
    fs.writeFileSync(file, JSON.stringify({ notifyEnabled: 'yes', notifySound: 'Glass', notifySoundVolume: 101, notifyDockBadge: false }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, notifyDockBadge: false })
    fs.writeFileSync(file, JSON.stringify({ notifySoundVolume: -1, notifySound: 'tink' }))
    expect(fresh().get()).toEqual({ ...DEFAULT_SETTINGS, notifySound: 'tink' })
    const store = fresh()
    expect(store.update({ notifySound: 'nope', notifySoundVolume: 20, notifyInputNeeded: 1 }).status).toBe('saved')
    expect(store.get()).toMatchObject({ notifySound: 'tink', notifySoundVolume: 20, notifyInputNeeded: true })
  })
})
