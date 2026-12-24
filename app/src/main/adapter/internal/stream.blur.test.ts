// CORR-50 C4③ — 「포커스 없음」(`focusPane(null)`)이 고른 수단(마지막에 포커스한 연결에 바깥 포커스 false + 그 연결 보관)을 실제로 부른다.
// 실 herdr 실측(수단 고르기)은 corral-specs `raw/claude/c4/*.json` — 여기는 stream 층의 호출 순서만 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const events: string[] = []
/** `stream.*` 로그 — `stream.blur` 의 `sent` 가 실제 전송과 맞는지 본다(r1 F2). */
const logs: Array<{ tag: string; data: Record<string, unknown> }> = []
/** 설정하면 다음 attach 가 이 약속이 풀릴 때까지 붙지 않는다(붙는 중 나가기 — r1 F2). */
let attachGate: Promise<void> | null = null

vi.mock('../../log.js', () => ({ log: (tag: string, data: Record<string, unknown>) => logs.push({ tag, data }) }))

vi.mock('./group-session.js', () => {
  class GroupSession {
    private paneIds: string[] = []
    private closed = false
    private attached = false
    readonly zoomedPane: string | null = null
    readonly name: string
    private readonly hooks: { onClose: () => void }
    constructor(input: { hooks: { onClose: () => void } }) {
      this.hooks = input.hooks
      this.name = `s${events.filter((event) => event.startsWith('new ')).length + 1}`
      events.push(`new ${this.name}`)
    }
    get isClosed(): boolean {
      return this.closed
    }
    async attach(input: { tabId: string; paneId: string }): Promise<void> {
      const gate = attachGate
      attachGate = null
      if (gate !== null) await gate
      this.attached = true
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
    reportWindowFocus(focused: boolean): boolean {
      if (this.closed || !this.attached) return false
      events.push(`${this.name} window ${focused}`)
      return true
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
      // 실제 GroupSession 처럼 명시 close 뒤에도 소켓 close 이벤트가 비동기로 닫힘 훅을 부른다(r2 G2 — 벤더 sock.destroy 뒤 'close').
      setTimeout(() => this.hooks.onClose(), 0)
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
  logs.length = 0
  attachGate = null
})

const blurLogs = () => logs.filter((entry) => entry.tag === 'stream.blur').map((entry) => entry.data)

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
    await settle()
    stream.focusPane('w1:p1')
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w1:p1', 's1 window false', 's1 window true', 's1 focus w1:p1'])
  })

  it('S-L1 — 연결이 하나도 없으면 보낼 곳이 없다(아무것도 안 보내고 던지지 않는다)', async () => {
    const stream = streams()
    stream.focusPane(null)
    await settle()
    expect(events).toEqual([])
    expect(blurLogs()).toEqual([{ sent: false, reason: 'no-connection' }])
  })

  it('줄 서 기다리던 「포커스 없음」 은 그 사이 온 pane 포커스에 밀려 버려진다(뒤 동작이 이긴다)', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.focusPane('w1:p1')
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w1:p1', 's1 focus w1:p1'])
    expect(blurLogs()).toEqual([])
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

describe('r1 F1 — 「포커스 없음」 은 selectPane(null) 과 영역 선언의 도착 순서에 기대지 않는다', () => {
  it('S-L1 선언 먼저 — 에이전트 영역이 빠진 선언이 먼저 와도 그 연결(마지막 포커스)을 닫지 않고, 뒤이은 focusPane(null) 이 false 를 보낸다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.sync({ clientSocketPath: SOCK, groups: [] })
    await settle()
    stream.focusPane(null)
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 window false'])
    expect(blurLogs()).toEqual([{ sent: true }])
  })

  it('S-L1 선언 먼저 + 레포 영역 선언 유지 — 레포 연결에는 아무것도 안 보낸다', async () => {
    const stream = streams()
    const repo = group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: false })
    stream.sync({ clientSocketPath: SOCK, groups: [repo, group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.sync({ clientSocketPath: SOCK, groups: [repo] })
    await settle()
    stream.focusPane(null)
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w1:p1', 'new s2', 's2 focus w7:p1', 's2 window false'])
  })

  it('나가지 않았는데 영역이 빠짐(보던 대화 닫힘 → 빈 상태) — 「포커스 없음」 을 걸지 않는다: false 0, 다음 포커스 직전에 그 연결을 닫는다', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.sync({ clientSocketPath: SOCK, groups: [] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1'])
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t2', paneId: 'w7:p2', active: true })] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 'new s2', 's1 close', 's2 focus w7:p2'])
  })

  it('대화 바꾸기(같은 영역 다른 탭)는 영역이 빠지지 않는다 — false 0, 연결 닫기 0', async () => {
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t2', paneId: 'w7:p2', active: true })] })
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 focus w7:p2'])
  })
})

describe('r1 F2 — 붙는 중에 나가면 붙은 뒤에 false 를 보내고, 로그 sent 는 실제 전송과 같다', () => {
  it('attach 가 끝나기 전 focusPane(null) — 「포커스 없음」 은 그 attach 뒤로 줄 서고, 붙은 뒤 false 1회(sent:true)', async () => {
    let release: () => void = () => undefined
    attachGate = new Promise<void>((resolve) => { release = resolve })
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    await settle()
    expect(events).toEqual(['new s1'])
    expect(blurLogs()).toEqual([])
    release()
    await settle()
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 window false'])
    expect(blurLogs()).toEqual([{ sent: true }])
  })

  it('붙는 중 나갔다가 곧 레포 영역이 선언되면 — 선언도 같은 줄이라 false 가 먼저, 레포 포커스 직전에 그 연결을 닫는다(사용자 동작 순서 그대로)', async () => {
    let release: () => void = () => undefined
    attachGate = new Promise<void>((resolve) => { release = resolve })
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    await settle()
    stream.focusPane(null)
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: true })] })
    release()
    await settle()
    await settle()
    await settle()
    expect(events).toEqual(['new s1', 's1 focus w7:p1', 's1 window false', 'new s2', 's1 close', 's2 focus w1:p1'])
  })

  it('보고를 실제로 못 보냈으면(붙지 못한 연결) sent:false 와 이유를 남기고, 다음 포커스 때 true 를 보내지 않는다', async () => {
    attachGate = Promise.reject(new Error('connect failed'))
    attachGate.catch(() => undefined)
    const stream = streams()
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })] })
    stream.focusPane(null)
    await settle()
    await settle()
    expect(blurLogs()).toEqual([{ sent: false, reason: 'report-failed' }])
    stream.sync({ clientSocketPath: SOCK, groups: [group({ groupId: 'g-repo', tabId: 'w1:t1', paneId: 'w1:p1', active: true })] })
    await settle()
    expect(events.filter((event) => event.includes('window'))).toEqual([])
  })
})

describe('r2 G2 — 든 연결의 닫힘 훅이 같은 groupId 로 다시 선언된 새 영역을 failed 로 만들지 않는다', () => {
  it('나가기(null) → 영역 제거 → 같은 영역 재선언: 새 영역 상태는 connecting → streaming, failed 0', async () => {
    const phases: string[] = []
    const stream = new TerminalStreams({
      hooks: { onFrame: () => undefined, onState: () => { for (const row of stream.groupStates()) if (row.groupId === 'personal-agent') phases.push(row.phase) }, onClipboard: () => undefined },
      measuring: false,
    })
    const agent = group({ groupId: 'personal-agent', tabId: 'w7:t1', paneId: 'w7:p1', active: true })
    stream.sync({ clientSocketPath: SOCK, groups: [agent] })
    await settle()
    stream.focusPane(null)
    stream.sync({ clientSocketPath: SOCK, groups: [] })
    await settle()
    phases.length = 0
    let release: () => void = () => undefined
    attachGate = new Promise<void>((resolve) => { release = resolve })
    stream.sync({ clientSocketPath: SOCK, groups: [agent] })
    await settle()
    await settle()
    release()
    await settle()
    await settle()
    expect(events).toContain('s1 close')
    expect(phases).not.toContain('failed')
    expect(stream.groupStates().find((row) => row.groupId === 'personal-agent')?.phase).toBe('streaming')
  })
})
