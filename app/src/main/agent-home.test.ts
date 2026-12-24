// CORR-46 A1·A2·A3·A4 — 집 만들기·다시 열기·실행 도구 거절·집 루트. 모두 시험 임시 폴더에서 — 실제 홈에 쓰지 않는다.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENTS_ROOT_ENV, AGENT_ID, AGENT_JSON, CLAUDE_MD, USER_DATA_ENV, agentHomePath, agentsRoot, prepareAgentHome, readAgentTool } from './agent-home.js'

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
  it('덮어쓰기가 없으면 <홈>/.corral/agents (주입한 홈)', () => {
    expect(agentsRoot({ env: {}, homedir: '/fake-home' })).toBe(path.join('/fake-home', '.corral', 'agents'))
    expect(agentsRoot({ env: { [AGENTS_ROOT_ENV]: '' }, homedir: '/fake-home' })).toBe(path.join('/fake-home', '.corral', 'agents'))
  })

  it('덮어쓰기가 있으면 그 경로 — 분리 userData 보다 앞선다', () => {
    expect(agentsRoot({ env: { [AGENTS_ROOT_ENV]: path.join(scratch, 'iso') }, homedir: '/fake-home' })).toBe(path.join(scratch, 'iso'))
    expect(agentsRoot({ env: { [AGENTS_ROOT_ENV]: path.join(scratch, 'iso'), [USER_DATA_ENV]: path.join(scratch, 'ud') }, homedir: '/fake-home' })).toBe(path.join(scratch, 'iso'))
  })

  it('덮어쓰기가 없고 분리 userData 로 뜬 실행(dev-run 블록은 CORRAL_* 중 이것만 남긴다)이면 <userData>/agents', () => {
    expect(agentsRoot({ env: { [USER_DATA_ENV]: path.join(scratch, 'ud') }, homedir: '/fake-home' })).toBe(path.join(scratch, 'ud', 'agents'))
    expect(agentsRoot({ env: { [USER_DATA_ENV]: '' }, homedir: '/fake-home' })).toBe(path.join('/fake-home', '.corral', 'agents'))
  })

  it('readAgentTool(상태 계산)은 없는 집 루트를 만들지 않는다', () => {
    const root = path.join(scratch, 'not-yet')
    expect(readAgentTool(agentHomePath({ root, agentId: AGENT_ID }))).toEqual({ kind: 'missing' })
    expect(fs.existsSync(root)).toBe(false)
  })
})
