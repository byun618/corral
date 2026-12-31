// CORR-72 C8·C9 — base(묶음 브랜치 기준 5170b9f5) 코드를 **시험 시점에** git 에서 꺼낸 사본. 손으로 옮기지 않는다.
// `git archive <base> app/src mobile/src` 를 TMPDIR 아래에 풀고, 사본이 의존성을 찾게 `node_modules` 를 심볼릭 링크로 잇는다.
// 같은 base 를 이미 풀었으면 그대로 쓴다(시험 파일마다 다시 풀지 않게).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const BASE_COMMIT = '5170b9f5'

const repoRoot = path.resolve(__dirname, '..', '..')

/** CORR-73 — `commit` 으로 다른 base 를 고른다(CORR-72 반영 feature `b6f5561c` 등). 없으면 `BASE_COMMIT`. */
export function baseCopy(commit: string = BASE_COMMIT): string {
  const full = execFileSync('git', ['-C', repoRoot, 'rev-parse', commit], { encoding: 'utf8' }).trim()
  const dir = path.join(os.tmpdir(), `c72-base-${full.slice(0, 12)}`)
  const done = path.join(dir, '.done')
  if (fs.existsSync(done)) return dir
  // CORR-73 — 시험 파일이 병렬로 같은 사본을 처음 풀 수 있다(CORR-72 리뷰 r3 가설). 프로세스마다 따로 푼 뒤 이름 바꾸기 한 번으로 자리에 놓는다 —
  // 먼저 놓은 쪽이 이기고 진 쪽은 자기 것을 지운다. 끝까지 못 푼 사본(`.done` 없음)만 지우고 다시 푼다.
  if (fs.existsSync(dir) && !fs.existsSync(done)) fs.rmSync(dir, { recursive: true, force: true })
  const staging = `${dir}.tmp-${process.pid}-${Date.now()}`
  fs.mkdirSync(staging, { recursive: true })
  const archive = execFileSync('git', ['-C', repoRoot, 'archive', '--format=tar', full, 'app/src', 'mobile/src'], { maxBuffer: 1 << 30 })
  execFileSync('tar', ['-x', '-C', staging], { input: archive })
  fs.symlinkSync(path.join(repoRoot, 'app', 'node_modules'), path.join(staging, 'app', 'node_modules'))
  fs.symlinkSync(path.join(repoRoot, 'mobile', 'node_modules'), path.join(staging, 'mobile', 'node_modules'))
  fs.writeFileSync(path.join(staging, '.done'), full)
  try {
    fs.renameSync(staging, dir)
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true })
    if (!fs.existsSync(done)) throw error
  }
  return dir
}
