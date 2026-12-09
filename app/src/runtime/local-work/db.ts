// 로컬 일감 DB 열기·이전 (LIFE-859 ①②) — `node:sqlite` 를 import 하는 곳은 이 폴더(런타임 로컬 모듈)뿐이다(C1ⓐ).
//
// - **쓰는 쪽 하나**: DB 는 런타임 서버 프로세스만 연다 — userData 하나에 런타임은 `owner.json` 잠금으로 하나뿐이다(`server.ts`).
//   CLI 클라이언트는 이 모듈을 등록하지 않고, 등록해도 첫 실행 전에는 열지 않는다(`index.ts`).
// - busy timeout 은 `DatabaseSync` 의 `timeout` 으로 **WAL 전환 전에** 건다(기본 0 이면 동시 첫 열기가 곧바로 SQLITE_BUSY).
// - 쓰기 트랜잭션은 `BEGIN IMMEDIATE` — WAL 의 deferred 트랜잭션은 읽다가 쓰기로 올라갈 때 timeout 과 상관없이 BUSY 가 난다.
// - `StatementSync.close()` 를 부르지 않는다 — 설치본 Node 24.20.0 에 없다. 문장은 DB 를 닫을 때 같이 정리된다.
// - `node:sqlite` 는 **DB 를 처음 열 때만** 불러온다(정적 import 금지) — 이 모듈은 CLI·main 번들에도 들어간다. SQLite 가 없는 Node·Electron 에서도
//   `agent-context`·`--version`·앱 기동은 살고, 로컬 연결만 오류가 된다(r1 판정 C). 형(type) import 는 번들에 남지 않는다.
// - DB 파일은 0600 으로 만든다(`work-connections.json` 과 같다). `-wal`·`-shm` 은 SQLite 가 본파일 권한을 따른다.
// - 전진 이전만: `PRAGMA user_version` = 적용한 마지막 이전 번호. DB 가 코드보다 새 판이면 **아무것도 쓰지 않고** 열기를 거절한다.

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RuntimeError } from '../contracts.js'
import { LOCAL_MIGRATIONS, type LocalMigration } from './schema.js'

/** DB 파일 이름 — userData 바로 아래. Chromium 이 같은 폴더에 두는 `*.db` 와 겹치지 않게 `.sqlite`. 옆에 `-wal`·`-shm` 이 생긴다. */
export const LOCAL_DB_FILE = 'corral-local.sqlite'
export const LOCAL_BUSY_TIMEOUT_MS = 2000

export type LocalDb = { db: DatabaseSync; file: string; deviceId: string }

export function localDbPath(userData: string): string {
  return path.join(userData, LOCAL_DB_FILE)
}

/** `node:sqlite` 를 지금 불러온다 — 없으면(SQLite 를 끈 Node·빠진 Electron) 로컬 저장소만 못 연다. */
function loadSqlite(): typeof import('node:sqlite') {
  const sqlite = process.getBuiltinModule('node:sqlite')
  if (sqlite === undefined) throw new RuntimeError('local_store_unavailable', '이 실행 파일에는 SQLite(node:sqlite)가 없어 로컬 저장소를 열 수 없습니다.')
  return sqlite
}

/** 없는 DB 파일을 0600 빈 파일로 먼저 만든다 — SQLite 는 빈 파일을 새 DB 로 연다. 있는 파일은 건드리지 않는다. */
function createPrivate(file: string): void {
  try {
    fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (!(error instanceof Error && Reflect.get(error, 'code') === 'EEXIST')) throw error
  }
}

export function openLocalDb({ file, busyTimeoutMs = LOCAL_BUSY_TIMEOUT_MS, migrations = LOCAL_MIGRATIONS }: { file: string; busyTimeoutMs?: number; migrations?: LocalMigration[] }): LocalDb {
  const { DatabaseSync } = loadSqlite()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  createPrivate(file)
  const db = new DatabaseSync(file, { timeout: busyTimeoutMs })
  try {
    // 판 검사가 먼저 — 새 판 DB 에는 journal 전환도 하지 않는다(쓰기 0).
    const version = userVersion(db)
    const latest = migrations.length
    if (version > latest) throw new RuntimeError('local_store_newer', `로컬 저장소가 이 corral 보다 새 판입니다 (DB v${version} > 코드 v${latest}) — corral 을 업데이트하세요.`)
    db.exec('PRAGMA journal_mode=WAL')
    db.exec('PRAGMA foreign_keys=ON')
    migrate({ db, migrations, from: version })
    return { db, file, deviceId: ensureDevice(db) }
  } catch (error) {
    db.close()
    throw error
  }
}

function userVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get()
  const value = row?.user_version
  return typeof value === 'number' ? value : 0
}

/** 이전은 하나씩 자기 트랜잭션에서 — 실패하면 그 판 앞에서 멈추고 앞선 판은 남는다. */
function migrate({ db, migrations, from }: { db: DatabaseSync; migrations: LocalMigration[]; from: number }): void {
  for (let index = from; index < migrations.length; index += 1) {
    const migration = migrations[index]
    if (migration === undefined) break
    transaction({ db, run: () => {
      migration.up(db)
      db.exec(`PRAGMA user_version = ${index + 1}`)
    } })
  }
}

/** 기기 id — 처음 한 번 만들고 그 뒤로는 같은 값(메타 표). 기기 안 순번은 0 에서 시작한다. */
function ensureDevice(db: DatabaseSync): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'device_id'").get()
  if (typeof row?.value === 'string') return row.value
  const deviceId = randomUUID()
  transaction({ db, run: () => {
    db.prepare("INSERT INTO meta (key, value) VALUES ('device_id', ?)").run(deviceId)
    db.prepare("INSERT INTO meta (key, value) VALUES ('device_seq', '0') ON CONFLICT (key) DO NOTHING").run()
  } })
  return deviceId
}

/**
 * 쓰기 트랜잭션 — `BEGIN IMMEDIATE` 로 쓰기 잠금을 먼저 잡는다. `run`·COMMIT 이 던지면 되돌린다(부분 쓰기 0).
 * `db.isTransaction`(Node 22.16+)에 기대지 않는다(r2 판정 Y) — BEGIN 이 성공했고 COMMIT 이 끝나지 않았으면 열린 것으로 보고 ROLLBACK 한다.
 * SQLite 가 이미 스스로 되돌렸으면(일부 오류) ROLLBACK 이 「트랜잭션 없음」으로 던진다 — 그 실패는 삼키고 원래 오류를 던진다.
 */
export function transaction<T>({ db, run }: { db: DatabaseSync; run: () => T }): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // 이미 되돌려졌다 — 원래 오류가 사유다.
    }
    throw error
  }
}

/** SQLITE_BUSY·SQLITE_LOCKED — 다른 연결이 잠금을 쥔 채 timeout 이 지났다. */
export function isBusy(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = Reflect.get(error, 'errcode')
  return code === 5 || code === 6 || /database is locked/i.test(error.message)
}
