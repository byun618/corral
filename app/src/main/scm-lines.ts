// 소스 제어 줄 수 (CORR-43) — main 쪽. 허브의 같은 git 회차 안에서만 돈다(새 타이머·폴링 없음). 전부 읽기 전용.
//
// · 스테이지 = `git diff --cached --numstat -z`(이름 바뀜은 새 경로), 변경 = `git diff --numstat -z`(작업 트리 ↔ 인덱스) — 둘 다 그 영역에 status 가
//   이름 바뀜 행(스테이지 `INDEX_RENAMED` / 변경 `INTENT_TO_RENAME`)을 냈을 때만 `-M`, 아니면 `--no-renames`(status 와 같은 행이 되게 — 사용자
//   `diff.renames`·`status.renames` 어느 쪽을 꺼도 맞는다, r2 R2-1). base 대비 = `git diff --numstat -z -M <merge-base>`(base 목록 `--raw -M` 과 짝). 추적 안 함은 git 이 주지 않아 파일을 직접 읽어 개행 수를 센다(마지막 줄에 개행이 없으면 +1).
// · 그 그룹에 줄 수를 붙일 행이 없으면 그 git 을 부르지 않는다(C4). 목록이 상한을 넘어 잘린 회차는 아무것도 부르지 않는다(C3ⓖ).
// · 전부 `-c diff.autoRefreshIndex=false` — `--no-optional-locks` 는 porcelain `git diff` 의 stat 갱신(인덱스 재기록)을 끄지 않는다(00-analysis 4절, C4b).
//   인덱스를 다시 쓰면 허브의 index 도장이 바뀌어 회차가 한 번 더 돌고 사용자 git 과 `index.lock` 이 부딪친다.
// · 바이너리(`-`)·0/0·같은 경로 두 줄(충돌)·하위 모듈·2 MiB 넘는 추적 안 함·앞 8 000 바이트에 NUL 은 싣지 않는다 — 틀린 숫자 대신 빈칸(C3).
import fs from 'node:fs'
import path from 'node:path'
import { isPlainRel, type ScmChange, type ScmGroupId, type ScmLineCount, type ScmLineEntry, type ScmLinesPush } from '../shared/scm.js'
import type { GitRun } from './scm-base.js'

/** 줄 수 git 의 앞머리 — 인덱스를 쓰지 않는다(C4b). */
const LINES_GIT = ['--no-optional-locks', '-c', 'core.quotePath=false', '-c', 'diff.autoRefreshIndex=false']
/** 시험이 argv 를 고정한다. */
const renamesFlag = (renames: boolean): string => (renames ? '-M' : '--no-renames')
export const scmIndexNumstatArgs = (renames: boolean): string[] => [...LINES_GIT, 'diff', '--cached', '--numstat', '-z', renamesFlag(renames), '--no-color', '--no-ext-diff', '--']
export const scmWorkingNumstatArgs = (renames: boolean): string[] => [...LINES_GIT, 'diff', '--numstat', '-z', renamesFlag(renames), '--no-color', '--no-ext-diff', '--']
export const scmBaseNumstatArgs = (oid: string): string[] => [...LINES_GIT, 'diff', '--numstat', '-z', '-M', '--no-color', '--no-ext-diff', oid, '--']

/** 추적 안 함 파일을 세는 상한(Orca 와 같다) — 넘으면 칩 없음. */
export const UNTRACKED_MAX_BYTES = 2 * 1024 * 1024
/** 바이너리 판정 — 앞 이만큼에 NUL 이 있으면 바이너리(git `buffer_is_binary` 와 같은 길이). */
const BINARY_PROBE_BYTES = 8_000
/** 추적 안 함 파일 동시 읽기 수. */
export const UNTRACKED_CONCURRENCY = 8

/**
 * `--numstat -z` → 경로별 줄 수. 레코드: `추가\t삭제\t경로` NUL, 이름 바뀜은 `추가\t삭제\t` NUL 원래 NUL 새(새 경로에 붙인다).
 * 바이너리 `-\t-` 와 같은 경로가 두 번 나온 것(충돌)은 null — 칩 없음.
 */
export function parseNumstat(stdout: string): Map<string, ScmLineCount | null> {
  const out = new Map<string, ScmLineCount | null>()
  const records = stdout.split('\0')
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (record === undefined || record === '') continue
    const match = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(record)
    if (match === null) continue
    let rel = match[3] ?? ''
    if (rel === '') {
      // 이름 바뀜 — 다음 두 레코드가 원래·새 경로.
      rel = records[i + 2] ?? ''
      i += 2
    }
    if (rel === '') continue
    const added = match[1] === '-' ? null : Number(match[1])
    const deleted = match[2] === '-' ? null : Number(match[2])
    out.set(rel, out.has(rel) || added === null || deleted === null ? null : { added, deleted })
  }
  return out
}

/**
 * 추적 안 함 캐시 한 칸 — 크기·mtime·ctime·inode 가 같으면 다시 읽지 않는다. 작업 트리·base 두 출처가 한 벌을 나눠 쓰고(r1 R1-F),
 * 값은 읽기 약속이라 두 출처가 같은 회차에 동시에 물어도 한 번만 읽는다.
 */
export type UntrackedCache = Map<string, { sig: string; lines: Promise<number | null> }>

async function readLineCount(abs: string): Promise<number | null> {
  const buffer = await fs.promises.readFile(abs)
  if (buffer.length > UNTRACKED_MAX_BYTES || buffer.subarray(0, BINARY_PROBE_BYTES).includes(0)) return null
  let lines = 0
  for (let at = buffer.indexOf(10); at !== -1; at = buffer.indexOf(10, at + 1)) lines += 1
  if (buffer.length > 0 && buffer[buffer.length - 1] !== 10) lines += 1
  return lines
}

/** 추적 안 함 파일 하나의 개행 수 — 일반 파일이 아니거나 크거나(읽지 않는다) 바이너리면 null. 읽기 실패는 던진다(그 행만 칩 없음). */
async function countUntracked(input: { realRoot: string; rel: string; cache: UntrackedCache }): Promise<number | null> {
  if (!isPlainRel(input.rel)) return null
  const abs = path.join(input.realRoot, ...input.rel.split('/'))
  const stat = await fs.promises.lstat(abs)
  if (!stat.isFile() || stat.size > UNTRACKED_MAX_BYTES) return null
  const sig = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`
  const cached = input.cache.get(input.rel)
  if (cached !== undefined && cached.sig === sig) return cached.lines
  const lines = readLineCount(abs)
  input.cache.set(input.rel, { sig, lines })
  // 실패한 읽기는 캐시에 남기지 않는다 — 다음 회차에 다시 읽는다(권한을 고쳤을 수 있다).
  lines.catch(() => {
    if (input.cache.get(input.rel)?.lines === lines) input.cache.delete(input.rel)
  })
  return lines
}

/** 파일 하나의 읽기 오류(fs 오류 — ENOENT·EACCES·EPERM·EISDIR·ELOOP 등)인가. 그 밖에 던진 것은 회차 실패. */
const isFileError = (error: unknown): boolean => error instanceof Error && 'code' in error && typeof error.code === 'string'

/**
 * 추적 안 함 경로들의 개행 수 — 동시 `UNTRACKED_CONCURRENCY` 개. `prune` 이면 캐시는 이번 경로만 남긴다(작업 트리 출처만 — 회차마다 돈다).
 * 파일 하나의 읽기 오류(그 사이 지워짐·권한 등)는 그 행만 칩 없음 — 회차를 `failed` 로 만들지 않는다(C3ⓕ, r1 R1-D).
 */
export async function countUntrackedAll(input: { realRoot: string; rels: readonly string[]; cache: UntrackedCache; prune: boolean }): Promise<Map<string, number>> {
  if (input.prune) {
    const keep = new Set(input.rels)
    for (const rel of [...input.cache.keys()]) if (!keep.has(rel)) input.cache.delete(rel)
  }
  const found = new Map<string, number>()
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < input.rels.length) {
      const rel = input.rels[next] ?? ''
      next += 1
      let lines: number | null
      try {
        lines = await countUntracked({ realRoot: input.realRoot, rel, cache: input.cache })
      } catch (error) {
        if (isFileError(error)) continue
        throw error
      }
      if (lines !== null && lines > 0) found.set(rel, lines)
    }
  }
  await Promise.all(Array.from({ length: Math.min(UNTRACKED_CONCURRENCY, input.rels.length) }, worker))
  // 끝난 차례가 아니라 목록 차례로 — 캐시를 함께 쓰면 끝나는 차례가 회차마다 달라진다.
  const out = new Map<string, number>()
  for (const rel of input.rels) {
    const lines = found.get(rel)
    if (lines !== undefined) out.set(rel, lines)
  }
  return out
}

/** numstat 결과 중 줄 수를 붙일 행(`wanted`)만 칸으로 — 바이너리·0/0·목록에 없는 경로(하위 모듈·충돌)는 뺀다. */
function entriesOf(input: { group: ScmGroupId; counts: Map<string, ScmLineCount | null>; wanted: ReadonlySet<string> }): ScmLineEntry[] {
  const out: ScmLineEntry[] = []
  for (const [rel, count] of input.counts) {
    if (count === null || !input.wanted.has(rel) || (count.added === 0 && count.deleted === 0)) continue
    out.push({ group: input.group, rel, untracked: false, added: count.added, deleted: count.deleted })
  }
  return out
}

const untrackedEntries = (input: { group: ScmGroupId; counts: Map<string, number> }): ScmLineEntry[] =>
  [...input.counts].map(([rel, added]) => ({ group: input.group, rel, untracked: true, added, deleted: 0 }))

const relsOf = (changes: readonly ScmChange[], pick: (change: ScmChange) => boolean): string[] => changes.filter((change) => change.submodule !== true && pick(change)).map((change) => change.rel)

/** 한 회차의 계산 결과 + 부른 git 수(로그용). */
export type ScmLinesResult = { lines: ScmLinesPush; gitCalls: number; files: number }

/** 던진 것을 `failed` 로 — 허브 회차를 끊지 않는다(LIFE-830 수정 r1 A7 과 같은 원칙). */
const failed = (error: unknown, gitCalls: number): ScmLinesResult => ({ lines: { ok: false, reason: 'failed', error: String(error).slice(0, 300) }, gitCalls, files: 0 })

/**
 * 작업 트리 보기의 줄 수 — 같은 회차 `git status` 의 분류(`changes`, 상한 + 1 개까지)·전체 개수(`total`)를 받는다.
 * 스테이지 행이 있으면 `--cached`, 변경 그룹에 추적 대상 행이 있으면 작업 트리 numstat, 추적 안 함 행이 있으면 파일 읽기.
 */
export async function computeWorkingLines(input: { run: GitRun; realRoot: string; changes: readonly ScmChange[]; total: number; limit: number; cache: UntrackedCache }): Promise<ScmLinesResult> {
  if (input.total > input.limit) return { lines: { ok: false, reason: 'truncated', error: null }, gitCalls: 0, files: 0 }
  const indexRels = new Set(relsOf(input.changes, (change) => change.group === 'index'))
  const workingRels = new Set(relsOf(input.changes, (change) => change.group === 'workingTree' && change.status !== 'UNTRACKED'))
  const untrackedRels = relsOf(input.changes, (change) => change.group === 'workingTree' && change.status === 'UNTRACKED')
  let gitCalls = 0
  try {
    const entries: ScmLineEntry[] = []
    if (indexRels.size > 0) {
      gitCalls += 1
      const result = await input.run(scmIndexNumstatArgs(input.changes.some((change) => change.group === 'index' && change.status === 'INDEX_RENAMED')))
      if (!result.ok) return failed(result.error, gitCalls)
      entries.push(...entriesOf({ group: 'index', counts: parseNumstat(result.stdout), wanted: indexRels }))
    }
    if (workingRels.size > 0) {
      gitCalls += 1
      const result = await input.run(scmWorkingNumstatArgs(input.changes.some((change) => change.group === 'workingTree' && change.status === 'INTENT_TO_RENAME')))
      if (!result.ok) return failed(result.error, gitCalls)
      entries.push(...entriesOf({ group: 'workingTree', counts: parseNumstat(result.stdout), wanted: workingRels }))
    }
    const counts = untrackedRels.length === 0 ? new Map<string, number>() : await countUntrackedAll({ realRoot: input.realRoot, rels: untrackedRels, cache: input.cache, prune: true })
    entries.push(...untrackedEntries({ group: 'workingTree', counts }))
    return { lines: { ok: true, entries }, gitCalls, files: untrackedRels.length }
  } catch (error) {
    return failed(error, gitCalls)
  }
}

/** base 대비 보기의 줄 수 — 같은 회차 base 목록(`changes`, 상한 + 1 개까지)·전체 개수·merge-base 를 받는다. */
export async function computeBaseLines(input: { run: GitRun; realRoot: string; mergeBase: string; changes: readonly ScmChange[]; total: number; limit: number; cache: UntrackedCache }): Promise<ScmLinesResult> {
  if (input.total > input.limit) return { lines: { ok: false, reason: 'truncated', error: null }, gitCalls: 0, files: 0 }
  const diffRels = new Set(relsOf(input.changes, (change) => change.status !== 'UNTRACKED'))
  const untrackedRels = relsOf(input.changes, (change) => change.status === 'UNTRACKED')
  let gitCalls = 0
  try {
    const entries: ScmLineEntry[] = []
    if (diffRels.size > 0) {
      gitCalls += 1
      const result = await input.run(scmBaseNumstatArgs(input.mergeBase))
      if (!result.ok) return failed(result.error, gitCalls)
      entries.push(...entriesOf({ group: 'base', counts: parseNumstat(result.stdout), wanted: diffRels }))
    }
    const counts = untrackedRels.length === 0 ? new Map<string, number>() : await countUntrackedAll({ realRoot: input.realRoot, rels: untrackedRels, cache: input.cache, prune: false })
    entries.push(...untrackedEntries({ group: 'base', counts }))
    return { lines: { ok: true, entries }, gitCalls, files: untrackedRels.length }
  } catch (error) {
    return failed(error, gitCalls)
  }
}
