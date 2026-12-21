// 소스 제어 base 대비 (LIFE-830) — main 쪽 base 결정·merge-base·변경 목록. 전부 읽기 전용 git.
//
// · base 순서(00-analysis 3.2): ① 같은 레포의 부모 worktree(레지스트리 `parentWorktreeId`)의 지금 브랜치, 분리된 HEAD 면 그 커밋 ② `repo.baseRef`
//   ③ `refs/remotes/origin/HEAD` 가 가리키는 ref → origin/main → origin/master → main → master. 위에서 처음 **커밋으로 풀리는** 것을 쓴다.
//   PR base·upstream·reflog·fork-point 는 쓰지 않는다. git config·레지스트리에 쓰지 않는다(찾은 base 를 캐시하지 않는다).
// · 경계(00-analysis 3.3): 렌더러는 ref 를 보내지 않는다 — 이 모듈의 입력은 main 이 레지스트리·트리에서 읽은 값뿐이다.
//   argv = 고정 문자열 + hex oid(`OID` 검사) + ref 이름(`--end-of-options` 뒤, `^{commit}` 으로 커밋 검증). 전부 `--no-optional-locks`.
// · 비교: merge-base(base, HEAD) ↔ 작업 트리 — `diff --raw -z -M <merge-base oid> --`(커밋분 + 스테이지 + 미스테이지) + status 의 추적 안 함.
//   인덱스를 쓰지 않으려 refresh 를 끈 탓에 생기는 가짜 수정 줄(작업 트리 내용 = base)은 작업 트리 내용 해시로 걸러 refresh 한 diff 와 같은 목록으로
//   맞춘다(CORR-43 R3-A·R3-1).
//   merge-base 가 여럿(criss-cross)이면 `git merge-base` 가 고르는 하나(같은 입력이면 같은 답)를 쓴다.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { baseChangeOf, parseRawDiff, withUntracked, type RawDiffRecord, type ScmBaseInfo, type ScmBasePush, type ScmBaseSource, type ScmChange } from '../shared/scm.js'

export const OID = /^[0-9a-f]{40}([0-9a-f]{24})?$/

/** 시험이 argv 를 고정한다. */
export const scmBaseVerifyArgs = (name: string): string[] => ['--no-optional-locks', 'rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]
export const SCM_BASE_ORIGIN_HEAD_ARGS = ['--no-optional-locks', 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']
export const scmMergeBaseArgs = (oid: string): string[] => ['--no-optional-locks', 'merge-base', oid, 'HEAD']
// CORR-43 C4b — `diff.autoRefreshIndex=false`: `--no-optional-locks` 는 porcelain `git diff` 의 stat 갱신(인덱스 재기록)을 끄지 않는다.
/** 가짜 줄 거르기(CORR-43 R3-A·R3-1)용 작업 트리 내용 해시 — `-w` 없이(객체를 쓰지 않는다), 경로 기준 필터·eol 적용. 경로는 `--` 뒤 인자. */
export const scmHashObjectArgs = (rels: readonly string[]): string[] => ['--no-optional-locks', 'hash-object', '--', ...rels]
/** 한 번에 넘기는 경로 수 — 인자 길이 상한을 넘지 않게 나눠 부른다. */
export const SCM_HASH_OBJECT_CHUNK = 200
/** 링크 blob 을 직접 해시할 때 저장소 해시 방식(sha1·sha256). */
export const SCM_OBJECT_FORMAT_ARGS = ['--no-optional-locks', 'rev-parse', '--show-object-format']
export const scmBaseDiffArgs = (oid: string): string[] => ['--no-optional-locks', '-c', 'core.quotePath=false', '-c', 'diff.autoRefreshIndex=false', 'diff', '--raw', '-z', '--no-abbrev', '-M', '--no-color', '--no-ext-diff', oid, '--']

/** 기본 브랜치 사슬의 고정 뒷부분(③ — origin/HEAD 다음). */
const DEFAULT_CHAIN: readonly { ref: string; name: string }[] = [
  { ref: 'refs/remotes/origin/main', name: 'origin/main' },
  { ref: 'refs/remotes/origin/master', name: 'origin/master' },
  { ref: 'refs/heads/main', name: 'main' },
  { ref: 'refs/heads/master', name: 'master' },
]

export type GitResult = { ok: true; stdout: string } | { ok: false; code: number | null; error: string }
/** `git -C <그 worktree 실경로> ...args` — 시험은 가짜를 꽂아 argv 를 센다. */
export type GitRun = (args: string[]) => Promise<GitResult>

/** main 이 레지스트리·트리에서 읽은 base 재료. `parent` = 부모 worktree 행(없으면 null), `baseRef` = 그 레포의 `repo.baseRef`. */
export type ScmBaseInputs = { parent: { branch: string | null; head: string | null } | null; baseRef: string | null }

/** 트리 행 중 base 재료에 쓰는 칸만(`RepoRow`·`WorktreeRow` 가 그대로 맞는다). */
export type ScmBaseTreeRepo = { root: string; worktrees: readonly { path: string; branch: string | null; head: string | null; parentPath: string | null }[] }

/**
 * base 재료 배선 (LIFE-830 수정 r1 A2·A3) — 루트(열린 worktree 경로)의 부모 worktree 행과 그 레포의 `baseRef`. 렌더러 입력은 쓰지 않는다.
 * 부모는 **같은 레포 행 안에서만** 찾는다 — 다른 레포의 worktree 를 부모로 적어 두었으면 그 브랜치 이름이 이 레포의 `refs/heads` 로
 * 엉뚱하게 풀리므로 부모 없음으로 보고 다음 출처로 간다(B2ⓕ). 부모 행이 트리에 없어도(지워진 worktree) 부모 없음.
 */
export function scmBaseInputsOf(input: { repos: readonly ScmBaseTreeRepo[]; root: string; baseRefOf: (repoRoot: string) => string | null }): ScmBaseInputs {
  const repo = input.repos.find((row) => row.worktrees.some((worktree) => worktree.path === input.root))
  if (repo === undefined) return { parent: null, baseRef: null }
  const parentPath = repo.worktrees.find((worktree) => worktree.path === input.root)?.parentPath ?? null
  const parentRow = parentPath === null || parentPath === input.root ? undefined : repo.worktrees.find((worktree) => worktree.path === parentPath)
  return { parent: parentRow === undefined ? null : { branch: parentRow.branch, head: parentRow.head }, baseRef: input.baseRefOf(repo.root) }
}

export type ScmBaseResolved = { ok: true; info: ScmBaseInfo } | { ok: false; reason: 'no_base' | 'no_merge_base' | 'git_error'; error: string }

type Candidate = { source: ScmBaseSource; name: string; spec: string }

/** ref 이름 모양 — 빈 값·NUL·줄바꿈은 git 에 넘기지 않는다(옵션 모양은 `--end-of-options` 가 막는다). */
const usableName = (value: string | null): value is string => value !== null && value.trim() !== '' && !/[\0\n\r]/.test(value)

async function verify({ run, spec }: { run: GitRun; spec: string }): Promise<string | null> {
  const result = await run(scmBaseVerifyArgs(spec))
  if (!result.ok) return null
  const oid = result.stdout.trim()
  return OID.test(oid) ? oid : null
}

/** ③ 의 첫 칸 — `origin/HEAD` 가 가리키는 ref(없으면 빈 목록). 가리키는 곳이 `refs/remotes/origin/` 아래가 아니면 쓰지 않는다. */
async function originHead(run: GitRun): Promise<Candidate[]> {
  const result = await run(SCM_BASE_ORIGIN_HEAD_ARGS)
  if (!result.ok) return []
  const ref = result.stdout.trim()
  if (!ref.startsWith('refs/remotes/origin/') || !usableName(ref)) return []
  return [{ source: 'default', name: ref.slice('refs/remotes/'.length), spec: ref }]
}

/** base 결정 + merge-base. 첫 출처부터 커밋으로 풀리는지 보고, 풀리지 않으면 다음 출처로 간다(B2ⓔ). */
export async function resolveScmBase(input: { run: GitRun } & ScmBaseInputs): Promise<ScmBaseResolved> {
  const { run } = input
  const head: Candidate[] = []
  const parent = input.parent
  if (parent !== null) {
    if (usableName(parent.branch)) head.push({ source: 'parent', name: parent.branch, spec: `refs/heads/${parent.branch}` })
    else if (parent.head !== null && OID.test(parent.head)) head.push({ source: 'parent', name: parent.head.slice(0, 7), spec: parent.head })
  }
  if (usableName(input.baseRef)) head.push({ source: 'repo', name: input.baseRef, spec: input.baseRef })
  let found: { candidate: Candidate; oid: string } | null = null
  for (const candidate of head) {
    const oid = await verify({ run, spec: candidate.spec })
    if (oid !== null) {
      found = { candidate, oid }
      break
    }
  }
  if (found === null) {
    // ③ 은 앞 출처가 다 안 풀렸을 때만 묻는다 — 쓰지 않을 symbolic-ref 를 부르지 않는다.
    const chain = [...(await originHead(run)), ...DEFAULT_CHAIN.map((item): Candidate => ({ source: 'default', name: item.name, spec: item.ref }))]
    for (const candidate of chain) {
      const oid = await verify({ run, spec: candidate.spec })
      if (oid !== null) {
        found = { candidate, oid }
        break
      }
    }
  }
  if (found === null) return { ok: false, reason: 'no_base', error: 'base 브랜치를 찾지 못했다' }
  const merged = await run(scmMergeBaseArgs(found.oid))
  // `git merge-base` — 공통 조상이 없으면 출력 없이 exit 1.
  if (!merged.ok) return merged.code === 1 ? { ok: false, reason: 'no_merge_base', error: `${found.candidate.name} 와(과) 공통 조상이 없다` } : { ok: false, reason: 'git_error', error: merged.error }
  const mergeBase = merged.stdout.trim().split('\n')[0] ?? ''
  if (!OID.test(mergeBase)) return { ok: false, reason: 'git_error', error: 'merge-base 를 읽지 못했다' }
  return { ok: true, info: { name: found.candidate.name, source: found.candidate.source, mergeBase } }
}

/** base 대비 목록 — `status` 는 같은 회차 `git status` 의 분류(추적 안 함을 여기서 얻는다). `limit` 상한 + 1 개까지만 싣는다. */
/** `log` — 거르기용 보조 git 이 실패했을 때 한 줄(R3-4). 없으면 남기지 않는다. */
export async function computeScmBase(input: { run: GitRun; realRoot: string; status: readonly ScmChange[]; limit: number; log?: (event: string, data: Record<string, unknown>) => void } & ScmBaseInputs): Promise<ScmBasePush> {
  const resolved = await resolveScmBase(input)
  if (!resolved.ok) return resolved
  const diff = await input.run(scmBaseDiffArgs(resolved.info.mergeBase))
  if (!diff.ok) return { ok: false, reason: 'git_error', error: diff.error }
  const records = parseRawDiff(diff.stdout)
  const unchanged = await sameAsWorktree({ run: input.run, realRoot: input.realRoot, candidates: refreshCandidates(records) })
  // 보조 git 이 실패하면 목록을 버리지 않고 거르지 않은 목록을 싣는다(R3-4) — 가짜 행이 남을 수 있어도 진짜 행을 잃지 않는다.
  if (!unchanged.ok) input.log?.('explorer.scm_base.filter_failed', { error: unchanged.error })
  const dropped = unchanged.ok ? unchanged.same : new Set<RawDiffRecord>()
  const kept = records.filter((record) => !dropped.has(record)).flatMap((record) => baseChangeOf(record) ?? [])
  const changes = withUntracked({ diff: kept, status: input.status })
  return { ok: true, info: resolved.info, changes: changes.slice(0, input.limit + 1), total: changes.length }
}

/**
 * refresh 를 껐기 때문에 생겼을 수 있는 base `--raw` 줄(CORR-43 R3-A·R3-1). `diff.autoRefreshIndex=false`(C4b)면 git 이 stat 불일치를 내용으로
 * 확인하지 않아, 작업 트리 내용이 base 와 같은 파일(touch·되돌림·스테이지 뒤 되돌림)도 작업 트리 쪽 해시 `0…0` 인 수정(`M`) 줄로 나온다.
 * 후보 = 상태 `M` · 양쪽 모드 같음 · 작업 트리 쪽 해시 `0…0` · 하위 모듈(`160000`) 아님. 모드가 바뀐 줄·이름 바뀜·삭제·추가는 그 자체로 진짜 변경이라 대상 밖.
 */
export function refreshCandidates(records: readonly RawDiffRecord[]): RawDiffRecord[] {
  return records.filter((record) => record.letter === 'M' && record.srcMode === record.dstMode && record.srcMode !== '160000' && /^0+$/.test(record.dstOid) && record.srcOid !== '' && (record.paths[0] ?? '') !== '')
}

/**
 * 후보 중 작업 트리 내용 해시가 base 쪽 해시와 같은 레코드 — refresh 하는 diff(base 빌드)에는 없는 줄이다. 후보가 없으면 git 을 부르지 않는다.
 * · 파일: `git hash-object -- <경로>…`(`-w` 없음 — 객체를 쓰지 않는다, 경로 기준 필터·eol 적용), `SCM_HASH_OBJECT_CHUNK` 개씩.
 * · 심볼릭 링크(`120000`): `hash-object` 는 링크를 따라가 대상 파일 내용을 해시하므로 쓰지 않고, 링크 문자열(`readlink`)을 저장소 해시 방식으로
 *   `blob <길이>\0<대상>` 그대로 해시한다(git 이 링크 blob 을 만드는 방식). 읽을 수 없으면(그 사이 링크가 아님 등) 같지 않음 — 줄을 둔다.
 * base `--raw` 는 `--no-abbrev` 라 전체 해시끼리 비교한다(CORR-43 r4 R4-1 — 줄여 쓴 해시의 앞부분 일치는 같은 객체가 아니다: `core.abbrev=4` 에서
 * 앞 4자가 우연히 같은 진짜 수정이 빠졌다).
 */
export async function sameAsWorktree(input: { run: GitRun; realRoot: string; candidates: readonly RawDiffRecord[] }): Promise<{ ok: true; same: Set<RawDiffRecord> } | { ok: false; error: string }> {
  const same = new Set<RawDiffRecord>()
  const files = input.candidates.filter((record) => record.srcMode !== '120000')
  const links = input.candidates.filter((record) => record.srcMode === '120000')
  for (let at = 0; at < files.length; at += SCM_HASH_OBJECT_CHUNK) {
    const chunk = files.slice(at, at + SCM_HASH_OBJECT_CHUNK)
    const hashed = await input.run(scmHashObjectArgs(chunk.map((record) => record.paths[0] ?? '')))
    if (!hashed.ok) return { ok: false, error: hashed.error }
    const oids = hashed.stdout.split('\n').filter((line) => line !== '')
    if (oids.length !== chunk.length) return { ok: false, error: `hash-object 출력 ${oids.length} 줄 ≠ 경로 ${chunk.length}` }
    chunk.forEach((record, index) => {
      if (oids[index] === record.srcOid) same.add(record)
    })
  }
  if (links.length > 0) {
    const format = await input.run(SCM_OBJECT_FORMAT_ARGS)
    if (!format.ok) return { ok: false, error: format.error }
    const algorithm = format.stdout.trim() === 'sha256' ? 'sha256' : 'sha1'
    for (const record of links) {
      let target: Buffer
      try {
        target = await fs.promises.readlink(path.join(input.realRoot, ...(record.paths[0] ?? '').split('/')), { encoding: 'buffer' })
      } catch {
        continue
      }
      const oid = createHash(algorithm).update(Buffer.concat([Buffer.from(`blob ${target.length}\0`), target])).digest('hex')
      if (oid === record.srcOid) same.add(record)
    }
  }
  return { ok: true, same }
}

/** 실제 git — `git -C <cwd>`. 출력은 utf8(경로는 `core.quotePath=false` 로 그대로). */
export function gitRunner(cwd: string): GitRun {
  return (args) =>
    new Promise((resolve) => {
      execFile('git', ['-C', cwd, ...args], { timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
        if (error === null) resolve({ ok: true, stdout })
        else resolve({ ok: false, code: typeof error.code === 'number' ? error.code : null, error: String(error).slice(0, 300) })
      })
    })
}
