// 시험 도구 (LIFE-861) — 진짜 CLI 진입점을 자식 프로세스로 띄운다. `scripts/build-runtime.mjs` 와 같은 방식으로 `cli.ts` 를 묶고
// `cli/corral.mjs` 와 같은 두 줄 진입점으로 부른다 — `runCli` 를 시험 프로세스 안에서 직접 부르지 않는다(stdout·exit code·stdin 이 진짜).
// 시험만 쓴다(제품 번들에 들지 않는다).

import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'

let bundle: Promise<string> | null = null

/** 묶은 CLI 진입점 경로 — 시험 파일마다 한 번 묶는다. */
export function cliEntry(): Promise<string> {
  bundle ??= (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l861cli-'))
    await build({ entryPoints: [path.join(import.meta.dirname, '..', 'cli.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: path.join(dir, 'cli.mjs'), define: { __CORRAL_VERSION__: JSON.stringify('test') }, logLevel: 'error' })
    fs.writeFileSync(path.join(dir, 'corral.mjs'), "import process from 'node:process'\nimport { runCli } from './cli.mjs'\nawait runCli(process.argv.slice(2))\n")
    return path.join(dir, 'corral.mjs')
  })()
  return bundle
}

/** 시험 env — 사용자 런타임·herdr 를 가리키는 값을 지우고 격리 userData 만 준다. */
export function isolatedEnv(userData: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('HERDR_') && !key.startsWith('CORRAL_')) env[key] = value
  return { ...env, CORRAL_USER_DATA: userData }
}

export type CliRun = { code: number | null; stdout: string; stderr: string }

export async function runCorral({ args, userData, input }: { args: string[]; userData: string; input?: string }): Promise<CliRun> {
  const entry = await cliEntry()
  const child = spawn(process.execPath, [entry, ...args], { env: isolatedEnv(userData), stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  child.stdin.end(input ?? '')
  const code = await new Promise<number | null>((resolve) => child.once('close', (exit) => resolve(exit)))
  return { code, stdout, stderr }
}

/** `--json` 의 stdout 은 JSON 문서 하나다 — 그 밖의 바이트가 있으면 여기서 던진다. */
export function jsonOf(run: CliRun): { ok: boolean; result?: unknown; error?: { code: string; message: string; resources?: unknown }; _meta: { outcome?: string } } {
  return JSON.parse(run.stdout)
}

/** 오래 사는 자식(`corral mcp`) — 줄 단위로 주고받는다. */
export async function startCorral({ args, userData }: { args: string[]; userData: string }): Promise<ChildProcess> {
  const entry = await cliEntry()
  return spawn(process.execPath, [entry, ...args], { env: isolatedEnv(userData), stdio: ['pipe', 'pipe', 'pipe'] })
}
