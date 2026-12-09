// LIFE-901 r1 C — `corral work` 의 machine 읽기(`savedMachine`, 런타임)가 앱(main `persistedMachine`)이 쓰고 읽는 값과 같은가.
// 런타임은 main 코드를 끌어오지 않고 같은 규칙을 다시 적었다(C9 — main·shared 무변경). 이 시험이 두 쪽을 묶는다:
// main 이 쓴 파일은 같은 값으로 읽고, main 이 「깨졌다」고 보고 다시 쓰는 파일은 런타임도 없는 것(null)으로 본다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MACHINE_FILE, persistedMachine } from '../../main/work/machine.js'
import { savedMachine } from './index.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const tempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l901m-'))
  dirs.push(dir)
  return dir
}

describe('LIFE-901 r1 C savedMachine ↔ main persistedMachine', () => {
  it('main 이 처음 정해 쓴 파일을 같은 값으로 읽는다 — 앞뒤 공백·100자 자르기·빈 이름(Mac)·비ASCII', async () => {
    for (const name of ['  Test Mac  ', 'x'.repeat(101), ` ${'y'.repeat(99)} z`, '   ', 'Mac 의 이름 Ä']) {
      const dir = tempDir()
      const chosen = await persistedMachine({ dir, read: async () => name })()
      expect(fs.existsSync(path.join(dir, MACHINE_FILE))).toBe(true)
      expect(savedMachine(dir), JSON.stringify(name)).toBe(chosen)
    }
  })

  it('손으로 둔 파일 — main 이 그대로 쓰는 파일은 같은 값, main 이 깨졌다고 다시 정하는 파일은 null', async () => {
    const files = [
      JSON.stringify({ version: 1, machine: 'Kept' }),
      JSON.stringify({ version: 1, machine: '  padded name  ', extra: true }),
      JSON.stringify({ version: 1, machine: 'z'.repeat(150) }),
      JSON.stringify({ version: 2, machine: 'Future' }),
      JSON.stringify({ version: '1', machine: 'Stringy' }),
      JSON.stringify({ version: 1, machine: '    ' }),
      JSON.stringify({ version: 1 }),
      JSON.stringify(['Kept']),
      '{ not json',
      '',
    ]
    for (const body of files) {
      const dir = tempDir()
      fs.writeFileSync(path.join(dir, MACHINE_FILE), body)
      // 런타임 먼저(읽기만) — main 은 깨진 파일을 다시 쓴다.
      const runtime = savedMachine(dir)
      const main = await persistedMachine({ dir, read: async () => 'Fallback' })()
      expect(runtime, body).toBe(main === 'Fallback' ? null : main)
    }
  })
})
