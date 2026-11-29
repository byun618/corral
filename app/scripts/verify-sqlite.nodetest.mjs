// LIFE-859 C7 — verify-sqlite 가드의 음성·양성 대조(빠른 층). 실빌드 앱으로 도는 회차는 package:mac 체인 안에서 한다.
// 음성: SQLite 가 있는 실행 파일(이 node) → exit 0. 양성: SQLite 를 끈 실행 파일(`node --no-experimental-sqlite` 를 감싼 것) → exit 1.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const script = path.join(path.dirname(new URL(import.meta.url).pathname), 'verify-sqlite.mjs')
const guard = (executable) => spawnSync(process.execPath, [script, '--exec', executable], { encoding: 'utf8' })

test('SQLite 가 있는 실행 파일은 통과한다', () => {
  const result = guard(process.execPath)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /verify-sqlite: ok/)
})

test('SQLite 를 끈 실행 파일은 0 이 아닌 종료로 멈추고, 임시 폴더를 남기지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l859g-'))
  try {
    const wrapper = path.join(dir, 'no-sqlite')
    fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" --no-experimental-sqlite "$@"\n`, { mode: 0o755 })
    // 가드의 임시 폴더는 이 시험만의 TMPDIR 아래 — 끝난 뒤 남은 것이 없어야 한다(r1 판정 E).
    const tmp = path.join(dir, 'tmp')
    fs.mkdirSync(tmp)
    const result = spawnSync(process.execPath, [script, '--exec', wrapper], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp } })
    assert.deepEqual(fs.readdirSync(tmp), [])
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, /ERR_UNKNOWN_BUILTIN_MODULE|node:sqlite/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('없는 앱 번들은 실패한다', () => {
  const result = spawnSync(process.execPath, [script, path.join(os.tmpdir(), 'no-such.app')], { encoding: 'utf8' })
  assert.equal(result.status, 1)
})

// r3 AC · C7ⓗ — 두 호출을 하나씩 막은 실행 파일(같은 node 에 --require 로 막는 모듈을 먼저 싣는다) → 각각 exit 1.
const SABOTAGE = {
  builtin: "const original = process.getBuiltinModule; process.getBuiltinModule = (id) => (id === 'node:sqlite' ? undefined : original.call(process, id))\n",
  require: "const Module = require('node:module'); const load = Module._load; Module._load = function (request, ...rest) { if (request === 'node:sqlite') throw new Error('sabotaged require(node:sqlite)'); return load.call(this, request, ...rest) }\n",
}
for (const [name, source] of Object.entries(SABOTAGE)) {
  test(`${name} 쪽 호출만 막은 실행 파일도 exit 1 로 멈추고 임시 폴더를 남기지 않는다`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l859h-'))
    try {
      const sabotage = path.join(dir, 'sabotage.cjs')
      fs.writeFileSync(sabotage, source)
      const wrapper = path.join(dir, 'one-side')
      fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" --require "${sabotage}" "$@"\n`, { mode: 0o755 })
      const tmp = path.join(dir, 'tmp')
      fs.mkdirSync(tmp)
      const result = spawnSync(process.execPath, [script, '--exec', wrapper], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp } })
      assert.deepEqual(fs.readdirSync(tmp), [])
      assert.equal(result.status, 1, result.stdout)
      assert.match(result.stderr, name === 'builtin' ? /getBuiltinModule\("node:sqlite"\) unavailable/ : /sabotaged require/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
}
