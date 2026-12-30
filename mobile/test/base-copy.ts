// CORR-72 C8·C9 — base(묶음 브랜치 기준 5170b9f5) 코드를 **시험 시점에** git 에서 꺼낸 사본. 손으로 옮기지 않는다.
// `git archive <base> app/src mobile/src` 를 TMPDIR 아래에 풀고, 사본이 의존성을 찾게 `node_modules` 를 심볼릭 링크로 잇는다.
// 같은 base 를 이미 풀었으면 그대로 쓴다(시험 파일마다 다시 풀지 않게).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const BASE_COMMIT = '5170b9f5'

const repoRoot = path.resolve(__dirname, '..', '..')

export function baseCopy(): string {
  const full = execFileSync('git', ['-C', repoRoot, 'rev-parse', BASE_COMMIT], { encoding: 'utf8' }).trim()
  const dir = path.join(os.tmpdir(), `c72-base-${full.slice(0, 12)}`)
  const done = path.join(dir, '.done')
  if (fs.existsSync(done)) return dir
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const archive = execFileSync('git', ['-C', repoRoot, 'archive', '--format=tar', full, 'app/src', 'mobile/src'], { maxBuffer: 1 << 30 })
  execFileSync('tar', ['-x', '-C', dir], { input: archive })
  fs.symlinkSync(path.join(repoRoot, 'app', 'node_modules'), path.join(dir, 'app', 'node_modules'))
  fs.symlinkSync(path.join(repoRoot, 'mobile', 'node_modules'), path.join(dir, 'mobile', 'node_modules'))
  fs.writeFileSync(done, full)
  return dir
}
