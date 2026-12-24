// CORR-47 C6 — 개인 에이전트 화면 단축키 표: 앱 단축키 전부가 한 칸씩 갖고, 덮인 레포 화면·오른쪽 패널에 작용하는 키는 삼킨다.
import { describe, expect, it } from 'vitest'
import { ACTIONS } from '../../shared/keybindings.js'
import { AGENT_CHAT_KEYS } from './agent-chat-keys.js'

describe('C6 단축키 표', () => {
  it('ACTIONS 전부가 표에 있고 표에 남는 키가 없다', () => {
    expect(Object.keys(AGENT_CHAT_KEYS).sort()).toEqual(ACTIONS.map((action) => action.id).sort())
  })
  it('레포 화면 layout·탭·pane 을 바꾸는 키와 오른쪽 패널 키는 삼킴', () => {
    const layoutKeys = ['terminal.new', 'terminal.newAgent', 'terminal.split', 'group.split', 'group.close', 'group.maximize', 'group.even', 'tab.cycle', 'tab.selectByIndex', 'tab.reopenClosed', 'tab.rename', 'terminal.zoom', 'terminal.focus', 'focus.toggleTerminalEditor', 'file.save', 'markdown.togglePreview'] as const
    for (const id of layoutKeys) expect([id, AGENT_CHAT_KEYS[id]]).toEqual([id, 'swallow'])
    for (const id of ['rightPanel.toggle', 'explorer.show', 'scm.show', 'search.show'] as const) expect([id, AGENT_CHAT_KEYS[id]]).toEqual([id, 'swallow'])
  })
  it('CORR-50 C1② 탭 닫기(⌘W)는 에이전트 화면에 작용 — 보는 대화 닫기(App 처리기)', () => {
    expect(AGENT_CHAT_KEYS['terminal.close']).toBe('agent')
  })
  it('「작업」·MRU·빠른 열기는 그대로 돈다(작업은 openTasks 가 나감) · 에이전트 화면 위에 열리고 확정 때 나간다(R1-claude-5)', () => {
    expect([AGENT_CHAT_KEYS['tasks.toggle'], AGENT_CHAT_KEYS['mru.open'], AGENT_CHAT_KEYS['quickOpen.open']]).toEqual(['agent', 'agent', 'agent'])
  })
})
