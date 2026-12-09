// LIFE-859 C7 — 만든 corral.app 의 실행 파일로 `node:sqlite` 파일 DB 를 열고 쓰고 다시 읽는다. 못 하면 exit 1 — package:mac 이 electron-builder 뒤에 불러 빌드를 멈춘다.
// 로컬 일감 저장소는 런타임 모듈이 `node:sqlite` 로 연다 — Electron 37.2.0 에서 `require('node:sqlite')` 가 깨졌던 회귀(37.2.3 에서 수정)처럼
// Electron 판이 오르며 내장 모듈이 빠지면, 런타임은 `node:sqlite` 를 처음 DB 를 열 때만 불러오므로 앱·CLI 는 뜨고 **로컬 출처만 오류**가 된다
// (조용히 빈 로컬 연결로 출고된다). 그 회귀를 출고 전에 멈추는 관문이다. 한계: Node 모드(`ELECTRON_RUN_AS_NODE`)만 본다 — main 모드는 출고 회차(C0ⓑ·C12)가 본다.
//
// 두 호출을 다 본다(r3 AC): 제품 런타임은 `process.getBuiltinModule('node:sqlite')`(지연 로드), 다른 코드·도구는 `require('node:sqlite')` —
// 회귀가 한쪽에만 날 수 있으므로 둘 중 하나라도 못 하면 exit 1. DB 쓰기는 제품과 같은 `getBuiltinModule` 쪽으로, 다시 읽기는 `require` 쪽으로 한다.
//
// 보는 길: 앱 실행 파일 `Contents/MacOS/<이름>` 을 `ELECTRON_RUN_AS_NODE=1` 로(동봉 CLI `serve` 와 같은 Node 모드) 띄워 임시 폴더에 DB 를 만든다.
// 창·Dock 없이 끝난다. 사용자 userData 를 건드리지 않는다(임시 폴더만, 끝에 지운다).
//
// node scripts/verify-sqlite.mjs <corral.app>          — 번들 안의 실행 파일(Info.plist CFBundleExecutable)
// node scripts/verify-sqlite.mjs --exec <실행 파일>      — 실행 파일을 바로(양성 대조: SQLite 없는 실행 파일을 주면 exit 1 이어야 한다)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

const PROBE = `
const viaBuiltin = process.getBuiltinModule('node:sqlite')
if (viaBuiltin === undefined || typeof viaBuiltin.DatabaseSync !== 'function') { console.error('getBuiltinModule("node:sqlite") unavailable'); process.exit(4) }
const viaRequire = require('node:sqlite')
if (typeof viaRequire.DatabaseSync !== 'function') { console.error('require("node:sqlite") has no DatabaseSync'); process.exit(5) }
const DatabaseSync = viaBuiltin.DatabaseSync
const path = require('node:path')
const file = path.join(process.argv[process.argv.length - 1], 'probe.sqlite')
let db = new DatabaseSync(file, { timeout: 500 })
db.exec('PRAGMA journal_mode=WAL')
db.exec('CREATE TABLE probe (id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT')
db.exec('BEGIN IMMEDIATE')
db.prepare('INSERT INTO probe (id, value) VALUES (?, ?)').run('probe-1', 'ok')
db.exec('COMMIT')
db.close()
db = new viaRequire.DatabaseSync(file)
const rows = db.prepare('SELECT id, value FROM probe').all()
const version = db.prepare('SELECT sqlite_version() AS v').get().v
db.close()
if (rows.length !== 1 || rows[0].value !== 'ok') { console.error('read-back mismatch'); process.exit(3) }
console.log(JSON.stringify({ node: process.versions.node, electron: process.versions.electron ?? null, sqlite: version }))
`

function executableOf(appBundle) {
  const plist = path.join(appBundle, 'Contents/Info.plist')
  if (!fs.existsSync(plist)) throw new Error(`Info.plist 없음: ${plist}`)
  const name = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim()
  return path.join(appBundle, 'Contents/MacOS', name)
}

const args = process.argv.slice(2)
const execIndex = args.indexOf('--exec')
const target = execIndex >= 0 ? args[execIndex + 1] : args[0]
if (target === undefined || target.startsWith('--')) {
  console.error('사용: node scripts/verify-sqlite.mjs <corral.app> | --exec <실행 파일>')
  process.exit(2)
}
let executable
try {
  executable = execIndex >= 0 ? path.resolve(target) : executableOf(path.resolve(target))
} catch (error) {
  console.error(`verify-sqlite: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
if (!fs.existsSync(executable)) {
  console.error(`verify-sqlite: 실행 파일 없음: ${executable}`)
  process.exit(1)
}
// 실패해도 임시 폴더를 지운 뒤 끝난다 — `process.exit` 는 finally 를 건너뛰어 쓰지 않는다(종료코드만 정한다).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-sqlite-'))
try {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  for (const key of Object.keys(env)) if (key.startsWith('HERDR_')) delete env[key]
  const result = spawnSync(executable, ['-e', PROBE, dir], { env, encoding: 'utf8', timeout: 30_000 })
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status !== 0 || !fs.existsSync(path.join(dir, 'probe.sqlite'))) {
    console.error(`verify-sqlite: ${executable} 가 node:sqlite 파일 DB 를 열지 못했습니다 (exit ${result.status}, signal ${result.signal ?? 'none'})`)
    if (out.length > 0) console.error(out.slice(0, 2000))
    process.exitCode = 1
  } else {
    console.log(`verify-sqlite: ok ${executable} ${out}`)
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
