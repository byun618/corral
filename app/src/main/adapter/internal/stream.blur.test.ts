// CORR-50 C4③ — 「포커스 없음」(`focusPane(null)`)이 고른 수단(마지막에 포커스한 연결에 바깥 포커스 false + 그 연결 보관)을 실제로 부른다.
// 실 herdr 실측(수단 고르기)은 corral-specs `raw/claude/c4/*.json` — 여기는 stream 층의 호출 순서만 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const events: string[] = []

vi.mock('./group-session.js', () => {
  class GroupSession {
    private paneIds: string[] = []
    private closed = false
    readonly zoomedPane: string | null = null
    readonly name: string
    constructor() {
      this.name = `s${events.filter((event) => event.startsWith('new ')).length + 1}`
      events.push(`new ${this.name}`)
    }
    get isClosed(): boolean {
      return this.closed
    }
    async attach(input: { tabId: string; paneId: string }): Promise<void> {
      this.paneIds = [input.paneId]
      events.push(`${this.name} focus ${input.paneId}`)
    }
    async focusTab(input: { tabId: string; paneId: string }): Promise<void> {
      this.paneIds = [input.paneId]
      events.push(`${this.name} focus ${input.paneId}`)
    }
    async focusPane(paneId: string): Promise<void> {
      events.push(`${this.name} focus ${paneId}`)
    }
    reportWindowFocus(focused: boolean): void {
      events.push(`${this.name} window ${focused}`)
    }
    hasPane(paneId: string): boolean {
      return !this.closed && this.paneIds.includes(paneId)
    }
    panes(): Array<{ paneId: string }> {
      return this.paneIds.map((paneId) => ({ paneId }))
    }
    requestGrid(): void {}
    close(): void {
      if (this.closed) return
      this.closed = true
      events.push(`${this.name} close`)
    }
  }
  return { GroupSession }
})

const { TerminalStreams } = await import('./stream.js')

const SOCK = '/Users/Shared/c50t/herdr-client.sock'
const group = (input: { groupId: string; tabId: string; paneId: string; active: boolean }) => ({ ...input, activePaneId: input.paneId, cols: 80, rows: 24 })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function streams() {
  return new TerminalStreams({ hooks: { onFrame: () => undefined, onState: () => undefined, onClipboard: () => undefined }, measuring: false })
}

beforeEach(() => {
  events.length = 0
})

describe('C4③ S-L1 — 레포 선택 pane 이 없을 때 에이전트 화면에서 나감', () => {
  it('S-L1 — focusPane(null) 은 마지막에 포커스한 연결(에이전트 대화)에 바깥 포커스 false 를 보내고, 영역 선언에서 빠져도 그 연결을 닫지 않는다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.sync({ clientSocketPath: SOCK, groups: [] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 window false'])
  })

  it('S-L1 — 다른 연결(다른 대화·레포 영역)에는 아무것도 안 보낸다 — 다른 pane 을 본 것으로 만들지 않는다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: false }), group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: false })] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w1:p1', 'new s2', 's2 focus w7:p1', 's2 window false'])
  })

  it('S-L1 — 다음 포커스(다시 들어온 대화의 새 연결) 직전에 보관 연결을 닫는다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.sync({ clientSocketPath: SOCK, groups: [] })
    await settle()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 window false', 'new s2', 's1 close', 's2 focus w7:p1'])
  })

  it('S-L1 — 같은 연결로 다시 포커스하면 먼저 바깥 포커스를 true 로 되돌린다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.focusPane('w1:p1')
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w1:p1', 's1 window false', 's1 window true', 's1 focus w1:p1'])
  })

  it('S-L1 — 연결이 하나도 없으면 보낼 곳이 없다(아무것도 안 보내고 던지지 않는다)', () => {
    const stream = streams()
    stream.focusPane(null)
    expect(events).toEqual([])
  })

  it('closeAll 은 보관 연결도 닫는다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.sync({ clientSocketPath: SOCK, groups: [] })
    await settle()
    stream.closeAll()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 window false', 's1 close'])
  })
})

describe('C4② S-L2 — 레포 선택 pane 이 있을 때 나감 = base 그대로', () => {
  it('S-L2 — focusPane(레포 pane) 은 그 pane 을 쥔 연결에 pane.focus 만 보낸다(바깥 포커스 보고 없음)', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: false }), group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane('w1:p1')
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: true })] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w1:p1', 'new s2', 's2 focus w7:p1', 's1 focus w1:p1', 's2 close'])
  })
})
