// 폰 에이전트 알림 — IPC 결정 검증 (CORR-75 C8). `requires` 는 칸이 있으면 알려진 이름이어야 하고(틀리면 버림), 없으면 레포 결정 그대로.
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { on: () => undefined }, powerMonitor: { getSystemIdleState: () => 'unknown' } }))

import type { PhoneNotifyDecision } from '../shared/phone-notify.js'
import { readPhoneDecision } from './phone-notify-ipc.js'

const repo: PhoneNotifyDecision = { id: 'input:p1:5', kind: 'input', wait: 'question', at: 5, decision: 'surface', channel: 'p1', worktree: 'wt-a', title: '작업 A' }
const agent: PhoneNotifyDecision = { ...repo, id: 'input:a1:6', channel: 'a1', worktree: '비서', title: '자리 고르기', requires: 'agents' }

describe('readPhoneDecision — requires (C8)', () => {
  it('requires:agents 는 그대로 옮긴다 · 칸이 없으면 칸 없는 결정(레포)', () => {
    expect(readPhoneDecision(agent)).toEqual(agent)
    expect(readPhoneDecision(repo)).toEqual(repo)
    expect(readPhoneDecision(repo)).not.toHaveProperty('requires')
  })

  it.each([['모르는 이름', 'future'], ['대문자', 'Agents'], ['배열', ['agents']], ['null', null], ['숫자', 1]])('틀린 requires(%s) → 버린다', (_, requires) => {
    expect(readPhoneDecision({ ...agent, requires })).toBeNull()
  })
})
