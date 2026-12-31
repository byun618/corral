// CORR-73 C4 — 레포 채널은 base 와 같은 결과: 폰 허브의 새 채널 찾기(`phoneChannel`·`phoneChatChannel`)를 base(b6f5561c — CORR-72 반영 feature)의
// `chatChannel`·`InputHub` 채널 찾기와 같은 fixture 에서 견준다. base 코드는 **시험 시점에** git 에서 꺼낸 사본이다(손으로 옮기지 않는다 — mobile/test/base-copy.ts 와 같은 방식).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { phoneChannel, phoneChatChannel } from './agent-channel.js'
import { agentsState, fixtureAgents } from './agents-fixture.js'
import type { ChannelLookup, InputHub } from './input.js'
import { buildMobileList, type chatChannel, type ListInput } from './list.js'
import { FIXTURE_NOW, listFixture } from './list-fixture.js'
import { UiPrefsStore } from '../ui-prefs.js'
import type { UiPrefs } from '../../shared/types.js'

const BASE = 'b6f5561c'
const repoRoot = path.resolve(__dirname, '..', '..', '..', '..')

/** base `app/src` 사본 — 프로세스마다 따로 풀고 이름 바꾸기 한 번으로 놓는다(병렬 시험 파일이 겹쳐도 반쪽 사본을 읽지 않게). */
function baseApp(): string {
  const full = execFileSync('git', ['-C', repoRoot, 'rev-parse', BASE], { encoding: 'utf8' }).trim()
  const dir = path.join(os.tmpdir(), `c73-app-base-${full.slice(0, 12)}`)
  const done = path.join(dir, '.done')
  if (fs.existsSync(done)) return dir
  // 반쪽 사본만 지운다 — 다른 프로세스가 그 사이 이름 바꾸기를 끝냈으면 그대로 쓴다(mobile/test/base-copy.ts 와 같은 가드, r1 R1-03).
  if (fs.existsSync(dir) && !fs.existsSync(done)) fs.rmSync(dir, { recursive: true, force: true })
  if (fs.existsSync(done)) return dir
  const staging = `${dir}.tmp-${process.pid}-${Date.now()}`
  fs.mkdirSync(staging, { recursive: true })
  execFileSync('tar', ['-x', '-C', staging], { input: execFileSync('git', ['-C', repoRoot, 'archive', '--format=tar', full, 'app/src'], { maxBuffer: 1 << 30 }) })
  fs.symlinkSync(path.join(repoRoot, 'app', 'node_modules'), path.join(staging, 'app', 'node_modules'))
  fs.writeFileSync(path.join(staging, '.done'), full)
  try {
    fs.renameSync(staging, dir)
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true })
    if (!fs.existsSync(done)) throw error
  }
  return dir
}

describe('C4 레포 채널 = base(b6f5561c) 찾기', () => {
  it('live·닫힌 레포 채널·목록 밖 id — `phoneChatChannel` = base `chatChannel`, `phoneChannel` = base `InputHub` 의 채널 찾기', async () => {
    const base = baseApp()
    const baseList: { chatChannel: typeof chatChannel } = await import(`${base}/app/src/main/mobile/list.ts`)
    const baseInput: { InputHub: typeof InputHub } = await import(`${base}/app/src/main/mobile/input.ts`)
    // 프로필 상태 + 에이전트 · 목록 고정 상태(보존 행·셸 pane·하위 워크트리·계보 — 닫힌 레포 채널 포함) + 에이전트.
    for (const { state, closed } of [{ state: agentsState(), closed: false }, { state: { ...listFixture(), agentHomes: fixtureAgents() }, closed: true }]) {
      const list: ListInput = { state, prefs: emptyPrefs(), now: FIXTURE_NOW }
      const hub = new baseInput.InputHub({ read: () => list, backend: () => null, log: () => {}, resolveFile: () => ({ kind: 'none' }), questionItems: () => null })
      // base 의 채널 찾기는 허브 안 메서드다 — 요소 접근으로 부른다(제품 코드를 바꾸지 않는다).
      const baseLocate = (channelId: string): ChannelLookup => hub['locate'](channelId)
      const built = buildMobileList(list)
      const ids = [...built.repos.flatMap((repo) => repo.tasks.flatMap((task) => task.channels.map((channel) => channel.id))), 'nope', 'retained:nope']
      expect(ids.length).toBeGreaterThan(2)
      expect(ids.some((id) => id.startsWith('retained:') && id !== 'retained:nope')).toBe(closed)
      for (const channelId of ids) {
        expect(phoneChatChannel({ list, channelId })).toEqual(baseList.chatChannel({ list, channelId }))
        expect(phoneChannel({ list, channelId })).toEqual(baseLocate(channelId))
      }
      // 에이전트 채널은 base 에서 목록 밖이었다(not_listed) — 이 일감이 연 것은 이것뿐이다.
      expect(baseLocate('ag-i')).toEqual({ ok: false, reason: 'not_listed' })
      expect(phoneChannel({ list, channelId: 'ag-i' })).toMatchObject({ ok: true, kind: 'claude' })
    }
  })
})

/** 프로필 칸 없는 ui-prefs 값(실제 저장소의 기본값 모양) — 레포 채널 찾기는 프로필을 보지 않는다. */
function emptyPrefs(): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c73b-'))
  const store = new UiPrefsStore(dir)
  store.load()
  const value = store.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}
