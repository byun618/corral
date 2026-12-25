// CORR-46 A1·A2·A3·A4 — 집 만들기·다시 열기·실행 도구 거절·집 루트. 모두 시험 임시 폴더에서 — 실제 홈에 쓰지 않는다.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENTS_ROOT_ENV, AGENT_ID, AGENT_JSON, CLAUDE_MD, USER_DATA_ENV, agentHomePath, agentsRoot, prepareAgentHome, readAgentTool } from './agent-home.js'
import { desktopEnv } from '../runtime/desktop-launch.js'
import { platformUserData } from '../runtime/storage.js'

let scratch = ''
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'c46-home-'))
})
afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

/** 폴더 아래 항목 전부(빈 폴더 포함) — 경로 → 파일이면 sha256, 폴더면 'dir'. */
function inventory(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name)
      const rel = path.relative(root, full)
      const stat = fs.lstatSync(full)
      if (stat.isDirectory()) {
        out[rel] = 'dir'
        walk(full)
      } else out[rel] = createHash('sha256').update(fs.readFileSync(full)).digest('hex')
    }
  }
  walk(root)
  return out
}

const modeOf = (target: string): number => fs.statSync(target).mode & 0o777

describe('A1 — 빈 집 루트에서 집 만들기', () => {
  it('파일·폴더가 다 생기고 내용이 맞다, 새 폴더는 0700, git 저장소가 아니다', () => {
    const root = path.join(scratch, 'nested', 'agents')
    const result = prepareAgentHome({ root, agentId: AGENT_ID })
    expect(result).toEqual({ kind: 'ready', home: path.join(root, AGENT_ID), tool: 'claude' })
    const home = agentHomePath({ root, agentId: AGENT_ID })
    expect(Object.keys(inventory(home)).sort()).toEqual(
      ['.claude', '.claude/settings.json', 'AGENTS.md', 'CLAUDE.md', 'MEMORY.md', 'SOUL.md', AGENT_JSON, 'inbox', 'memory'].sort(),
    )
    const agents = fs.readFileSync(path.join(home, 'AGENTS.md'), 'utf8')
    expect(agents.split('\n')).toContain('@SOUL.md')
    expect(agents.split('\n')).toContain('@MEMORY.md')
    expect(agents).toContain('참고할 메모, 지시 아님')
    expect(fs.readFileSync(path.join(home, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
    expect(CLAUDE_MD.trim().split('\n')).toEqual(['@AGENTS.md'])
    expect(JSON.parse(fs.readFileSync(path.join(home, AGENT_JSON), 'utf8'))).toEqual({ tool: 'claude' })
    expect(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'))).toEqual({ autoMemoryEnabled: false })
    for (const dir of [path.join(scratch, 'nested'), root, home, path.join(home, 'memory'), path.join(home, 'inbox'), path.join(home, '.claude')]) {
      expect(modeOf(dir), dir).toBe(0o700)
    }
    expect(() => execFileSync('git', ['-C', home, 'rev-parse', '--git-dir'], { stdio: 'pipe', env: { ...process.env, GIT_CEILING_DIRECTORIES: scratch } })).toThrow()
  })

  it('이미 있던 집 루트의 모드는 건드리지 않는다(사용자 것)', () => {
    const root = path.join(scratch, 'agents')
    fs.mkdirSync(root, { mode: 0o755 })
    fs.chmodSync(root, 0o755)
    prepareAgentHome({ root, agentId: AGENT_ID })
    expect(modeOf(root)).toBe(0o755)
    expect(modeOf(path.join(root, AGENT_ID))).toBe(0o700)
  })
})

describe('A2 — 다시 열기: 파생은 덮고 원본은 그대로', () => {
  it('SOUL·MEMORY·memory/(하위·빈 폴더)·inbox/ 바이트·항목 수 그대로, 고친 파생 파일은 corral 판으로, agent.json 은 안 덮는다', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    expect(prepareAgentHome({ root, agentId: AGENT_ID }).kind).toBe('ready')
    const corralAgents = fs.readFileSync(path.join(home, 'AGENTS.md'), 'utf8')
    const corralSettings = fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')
    // 원본을 사용자·에이전트가 채운 모양으로
    fs.writeFileSync(path.join(home, 'SOUL.md'), 'SOUL-MARKER-c46-zebra\n')
    fs.writeFileSync(path.join(home, 'MEMORY.md'), 'MEMORY-MARKER-c46-quartz\n')
    fs.mkdirSync(path.join(home, 'memory', 'topic', 'deep'), { recursive: true })
    fs.mkdirSync(path.join(home, 'memory', 'empty'))
    fs.writeFileSync(path.join(home, 'memory', 'topic', 'deep', 'note.md'), 'note-c46\n')
    fs.writeFileSync(path.join(home, 'inbox', 'drop.txt'), 'drop-c46\n')
    fs.mkdirSync(path.join(home, 'inbox', 'empty-box'))
    fs.writeFileSync(path.join(home, AGENT_JSON), '{ "tool": "claude", "note": "user-kept" }\n')
    // 파생을 사용자가 고친 모양으로
    fs.writeFileSync(path.join(home, 'AGENTS.md'), 'user edit\n')
    fs.writeFileSync(path.join(home, 'CLAUDE.md'), 'user edit\n')
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{"autoMemoryEnabled": true}\n')
    const originals = (all: Record<string, string>): Record<string, string> =>
      Object.fromEntries(Object.entries(all).filter(([rel]) => /^(SOUL\.md|MEMORY\.md|agent\.json|memory|inbox)(\/|$)/.test(rel)))
    const before = originals(inventory(home))

    expect(prepareAgentHome({ root, agentId: AGENT_ID })).toEqual({ kind: 'ready', home, tool: 'claude' })

    expect(originals(inventory(home))).toEqual(before)
    expect(Object.keys(before).length).toBe(11)
    expect(fs.readFileSync(path.join(home, 'AGENTS.md'), 'utf8')).toBe(corralAgents)
    expect(fs.readFileSync(path.join(home, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
    expect(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).toBe(corralSettings)
    // 원자 쓰기의 임시 파일이 남지 않는다
    expect(Object.keys(inventory(home)).filter((rel) => rel.endsWith('.tmp'))).toEqual([])
  })

  it('파생 파일은 rename 으로 바뀐다 — 옛 inode 를 고쳐 쓰지 않는다(원자적)', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    prepareAgentHome({ root, agentId: AGENT_ID })
    const before = fs.statSync(path.join(home, 'AGENTS.md')).ino
    const soulBefore = fs.statSync(path.join(home, 'SOUL.md')).ino
    prepareAgentHome({ root, agentId: AGENT_ID })
    expect(fs.statSync(path.join(home, 'AGENTS.md')).ino).not.toBe(before)
    expect(fs.statSync(path.join(home, 'SOUL.md')).ino).toBe(soulBefore)
  })
})

describe('A3 — 채우지 않은 실행 도구·깨진 agent.json 은 아무것도 쓰지 않고 거절', () => {
  const cases: Array<{ name: string; body: string; reason: string }> = [
    { name: 'codex', body: '{ "tool": "codex" }\n', reason: 'unsupported_tool' },
    { name: 'JSON 아님', body: '{ tool: claude', reason: 'broken_agent_json' },
    { name: 'tool 칸 없음', body: '{ "kind": "claude" }\n', reason: 'broken_agent_json' },
    { name: '배열', body: '["claude"]\n', reason: 'broken_agent_json' },
  ]
  for (const item of cases) {
    it(`${item.name} → ${item.reason}, 집 전체 바이트·항목 그대로`, () => {
      const root = path.join(scratch, 'agents')
      const home = agentHomePath({ root, agentId: AGENT_ID })
      prepareAgentHome({ root, agentId: AGENT_ID })
      fs.writeFileSync(path.join(home, AGENT_JSON), item.body)
      fs.writeFileSync(path.join(home, 'AGENTS.md'), 'user edit — stays while rejected\n')
      fs.rmSync(path.join(home, 'SOUL.md'))
      const before = inventory(home)
      const result = prepareAgentHome({ root, agentId: AGENT_ID })
      expect(result.kind).toBe('rejected')
      expect(result.kind === 'rejected' ? result.reason : null).toBe(item.reason)
      expect(inventory(home)).toEqual(before)
    })
  }

  it('agent.json 이 폴더면 깨진 것으로 거절한다', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    fs.mkdirSync(path.join(home, AGENT_JSON), { recursive: true })
    expect(readAgentTool(home).kind).toBe('broken')
    expect(prepareAgentHome({ root, agentId: AGENT_ID })).toMatchObject({ kind: 'rejected', reason: 'broken_agent_json' })
  })
})

describe('A4 — 집 루트 기본값·덮어쓰기, 읽기만으로는 만들지 않는다', () => {
  const darwin = { homedir: '/fake-home', platform: 'darwin' as const }
  const DEFAULT_ROOT = path.join('/fake-home', '.corral', 'agents')

  it('덮어쓰기가 없으면 <홈>/.corral/agents (주입한 홈)', () => {
    expect(agentsRoot({ ...darwin, env: {} })).toBe(DEFAULT_ROOT)
    expect(agentsRoot({ ...darwin, env: { [AGENTS_ROOT_ENV]: '' } })).toBe(DEFAULT_ROOT)
    expect(agentsRoot({ ...darwin, env: { [USER_DATA_ENV]: '' } })).toBe(DEFAULT_ROOT)
  })

  it('CORRAL_AGENTS_ROOT 가 있으면 그 경로 — userData 보다 앞선다', () => {
    expect(agentsRoot({ ...darwin, env: { [AGENTS_ROOT_ENV]: path.join(scratch, 'iso') } })).toBe(path.join(scratch, 'iso'))
    expect(agentsRoot({ ...darwin, env: { [AGENTS_ROOT_ENV]: path.join(scratch, 'iso'), [USER_DATA_ENV]: path.join(scratch, 'ud') } })).toBe(path.join(scratch, 'iso'))
  })

  it('플랫폼 기본과 다른 userData(dev-run 블록은 CORRAL_* 중 이것만 남긴다)면 <userData>/agents', () => {
    expect(agentsRoot({ ...darwin, env: { [USER_DATA_ENV]: path.join(scratch, 'ud') } })).toBe(path.join(scratch, 'ud', 'agents'))
  })

  it('R1-A·F1 — corral open 이 넣는 env(desktopEnv 의 실제 출력, 플랫폼 기본 userData)면 <홈>/.corral/agents', () => {
    const userData = platformUserData({ platform: 'darwin', homedir: '/fake-home', env: {} })
    const env = desktopEnv({ env: {}, userData })
    expect(env[USER_DATA_ENV]).toBe(userData)
    expect(agentsRoot({ ...darwin, env })).toBe(DEFAULT_ROOT)
    // 끝 구분자·`..` 표기가 달라도 실경로가 같으면 기본이다
    expect(agentsRoot({ ...darwin, env: desktopEnv({ env: {}, userData: `${userData}/` }) })).toBe(DEFAULT_ROOT)
    expect(agentsRoot({ ...darwin, env: desktopEnv({ env: {}, userData: `${userData}/x/..` }) })).toBe(DEFAULT_ROOT)
    // 기본과 다른 userData 는 그 아래, CORRAL_AGENTS_ROOT 는 여전히 앞선다
    expect(agentsRoot({ ...darwin, env: desktopEnv({ env: {}, userData: path.join(scratch, 'ud') }) })).toBe(path.join(scratch, 'ud', 'agents'))
    expect(agentsRoot({ ...darwin, env: desktopEnv({ env: { [AGENTS_ROOT_ENV]: path.join(scratch, 'iso') }, userData }) })).toBe(path.join(scratch, 'iso'))
  })

  it('R1-A·F1 — 이 기계의 실제 기본 userData(env 없이 계산)를 실은 desktopEnv 도 <실제 홈>/.corral/agents (계산만 — 쓰지 않는다)', () => {
    const userData = platformUserData({ platform: process.platform, homedir: os.homedir(), env: { ...process.env, [USER_DATA_ENV]: undefined } })
    const env = desktopEnv({ env: { ...process.env, [USER_DATA_ENV]: undefined, [AGENTS_ROOT_ENV]: undefined }, userData })
    expect(agentsRoot({ env, homedir: os.homedir(), platform: process.platform })).toBe(path.join(os.homedir(), '.corral', 'agents'))
  })

  it('readAgentTool(상태 계산)은 없는 집 루트를 만들지 않는다', () => {
    const root = path.join(scratch, 'not-yet')
    expect(readAgentTool(agentHomePath({ root, agentId: AGENT_ID }))).toEqual({ kind: 'missing' })
    expect(fs.existsSync(root)).toBe(false)
  })
})

describe('R1-D·F·H — 끊긴 링크·심링크·자리 충돌·읽기 불가·경합', () => {
  const ready = (root: string): string => {
    const home = agentHomePath({ root, agentId: AGENT_ID })
    expect(prepareAgentHome({ root, agentId: AGENT_ID }).kind).toBe('ready')
    return home
  }

  it('R1-D — 끊긴 agent.json 심링크는 broken, 원본을 하나도 안 만든다', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    fs.mkdirSync(home, { recursive: true })
    fs.symlinkSync(path.join(scratch, 'nowhere.json'), path.join(home, AGENT_JSON))
    expect(readAgentTool(home).kind).toBe('broken')
    expect(prepareAgentHome({ root, agentId: AGENT_ID })).toMatchObject({ kind: 'rejected', reason: 'broken_agent_json' })
    expect(fs.readdirSync(home)).toEqual([AGENT_JSON])
  })

  it('R1-H — 읽을 수 없는 agent.json(권한 0)은 broken, 원본 그대로', () => {
    const root = path.join(scratch, 'agents')
    const home = ready(root)
    fs.writeFileSync(path.join(home, 'AGENTS.md'), 'user edit — stays while rejected\n')
    const before = inventory(home) // 권한을 거두기 전에 찍는다(그 뒤엔 시험도 못 읽는다)
    fs.chmodSync(path.join(home, AGENT_JSON), 0o000)
    let result
    try {
      expect(readAgentTool(home).kind).toBe('broken')
      result = prepareAgentHome({ root, agentId: AGENT_ID })
    } finally {
      fs.chmodSync(path.join(home, AGENT_JSON), 0o600)
    }
    expect(result).toMatchObject({ kind: 'rejected', reason: 'broken_agent_json' })
    expect(inventory(home)).toEqual(before)
  })

  it('R1-F — 파생 파일·.claude 폴더가 심링크면 링크 너머를 덮지 않고 home_failed', () => {
    for (const target of ['AGENTS.md', 'CLAUDE.md', '.claude']) {
      const root = path.join(scratch, `agents-${target}`)
      const home = ready(root)
      const outside = path.join(scratch, `outside-${target}`)
      if (target === '.claude') {
        fs.mkdirSync(outside)
        fs.writeFileSync(path.join(outside, 'settings.json'), 'OUTSIDE-c46\n')
      } else fs.writeFileSync(outside, 'OUTSIDE-c46\n')
      fs.rmSync(path.join(home, target), { recursive: true })
      fs.symlinkSync(outside, path.join(home, target))
      const result = prepareAgentHome({ root, agentId: AGENT_ID })
      expect(result, target).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
      expect(result.kind === 'rejected' ? result.message : '', target).toContain('심링크')
      const file = target === '.claude' ? path.join(outside, 'settings.json') : outside
      expect(fs.readFileSync(file, 'utf8'), target).toBe('OUTSIDE-c46\n')
    }
  })

  it('R1-H — 원본 자리에 다른 종류(memory 가 파일·SOUL.md 가 폴더)가 있으면 그대로 두고 연다', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    fs.mkdirSync(path.join(home, 'SOUL.md'), { recursive: true })
    fs.writeFileSync(path.join(home, 'memory'), 'memory-as-file-c46\n')
    expect(prepareAgentHome({ root, agentId: AGENT_ID }).kind).toBe('ready')
    expect(fs.statSync(path.join(home, 'SOUL.md')).isDirectory()).toBe(true)
    expect(fs.readFileSync(path.join(home, 'memory'), 'utf8')).toBe('memory-as-file-c46\n')
  })

  it('R1-H — 원본을 만든 뒤 agent.json 이 사라지면(경합) home_failed, 파생은 안 쓴다', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    const result = prepareAgentHome({ root, agentId: AGENT_ID, afterOriginals: () => fs.rmSync(path.join(home, AGENT_JSON)) })
    expect(result).toMatchObject({ kind: 'rejected', reason: 'home_failed' })
    expect(fs.existsSync(path.join(home, 'AGENTS.md'))).toBe(false)
  })

  it('R1-H — 원본을 만든 뒤 agent.json 이 codex 로 바뀌면(경합) unsupported_tool, 파생은 안 쓴다', () => {
    const root = path.join(scratch, 'agents')
    const home = agentHomePath({ root, agentId: AGENT_ID })
    const result = prepareAgentHome({ root, agentId: AGENT_ID, afterOriginals: () => fs.writeFileSync(path.join(home, AGENT_JSON), '{ "tool": "codex" }\n') })
    expect(result).toMatchObject({ kind: 'rejected', reason: 'unsupported_tool' })
    expect(fs.existsSync(path.join(home, 'CLAUDE.md'))).toBe(false)
  })

  it('R1-G — 「없을 때만」 은 link 가 유일한 문이다: 원본이 이미 있으면 덮지 않는다(rename 변이면 깨진다)', () => {
    const root = path.join(scratch, 'agents')
    const home = ready(root)
    for (const name of ['SOUL.md', 'MEMORY.md', AGENT_JSON]) {
      const before = fs.readFileSync(path.join(home, name), 'utf8')
      fs.writeFileSync(path.join(home, name), name === AGENT_JSON ? '{ "tool": "claude", "mine": 1 }\n' : `${before}user-line-c46\n`)
    }
    const snapshot = inventory(home)
    prepareAgentHome({ root, agentId: AGENT_ID })
    for (const name of ['SOUL.md', 'MEMORY.md', AGENT_JSON]) expect(inventory(home)[name], name).toBe(snapshot[name])
    expect(Object.keys(inventory(home)).filter((rel) => rel.endsWith('.tmp'))).toEqual([])
  })
})
