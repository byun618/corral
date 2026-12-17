// LIFE-859 C4 — 로컬 출처가 LA·Jira·모의와 **같은** 계약 묶음을 통과한다. 길은 앱과 같다: WorkService → 로컬 클라이언트 → 런타임 `invoke` → 런타임 로컬 모듈 → SQLite.
// 스페이스·일감은 런타임을 띄우기 전에 저장소로 심는다(스페이스 만들기 연산 없이 — LIFE-860). 시험 데이터는 지어낸 이름(Demo).
// 다른 편집기가 바꾼 것(외부 본문·다른 기기 링크)은 같은 파일을 따로 열어 쓴다 — 런타임은 WAL·busy timeout 으로 기다린다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { startRuntime } from '../../runtime/server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../runtime/local-work/db.js'
import { LocalWorkStore, workLinkRow } from '../../runtime/local-work/store.js'
import type { WorkCall, WorkItem } from '../../shared/work.js'
import { type ServerFilterPlan, workContractSuite } from './contract-suite.js'
import { localSourceEntry } from './local-source.js'
import { workHarness } from './test-kit.js'

function seed(file: string): { ids: string[]; demo: string; alt: string; epic: string; done: string; filter: ServerFilterPlan } {
  const opened = openLocalDb({ file })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const space = (prefix: string, name: string): string => {
      const inserted = store.insertSpace({ prefix, name })
      if (!inserted.ok) throw new Error(inserted.error.message)
      return inserted.space.key
    }
    const demo = space('DEMO', 'Demo')
    const alt = space('ALT', 'Demo Alt')
    const write = (call: WorkCall): WorkItem => {
      const outcome = store.answer({ call, writeId: null })
      if (!outcome.ok || !('item' in outcome.result) || outcome.result.item === null) throw new Error(`seed ${call.op}`)
      return outcome.result.item
    }
    const epic = write({ op: 'createItem', spaceKey: demo, parentId: null, kindKey: 'epic', title: '결제 개편', body: '에픽 본문' })
    const story = write({ op: 'createItem', spaceKey: demo, parentId: epic.id, kindKey: 'task', title: '카드 저장', body: '카드 본문' })
    const bug = write({ op: 'createItem', spaceKey: demo, parentId: null, kindKey: 'bug', title: '환불 버그', placement: 'backlog' })
    const child = write({ op: 'createItem', spaceKey: demo, parentId: epic.id, kindKey: 'task', title: '영수증 메일' })
    const finished = write({ op: 'createItem', spaceKey: demo, parentId: null, kindKey: 'task', title: '끝난 일' })
    write({ op: 'changeStatus', itemId: finished.id, statusKey: 'done', ifVersion: null })
    const other = write({ op: 'createItem', spaceKey: alt, parentId: null, kindKey: 'task', title: '랜딩 문구' })
    // CORR-33 서버 필터 재료 — 따로 둔 스페이스(다른 시험의 무대를 바꾸지 않는다). 에픽 → 체크포인트 → 작업(손자) 사슬 · 본문에만 있는 낱말 · 보관된 일치 · 다른 스페이스 일치.
    const zoo = space('ZOO', 'Demo Zoo')
    const root = write({ op: 'createItem', spaceKey: zoo, parentId: null, kindKey: 'epic', title: 'Zebra 정리', body: '루트' })
    const mid = write({ op: 'createItem', spaceKey: zoo, parentId: root.id, kindKey: 'checkpoint', title: '검토', body: '여기 zebra 노트' })
    const leaf = write({ op: 'createItem', spaceKey: zoo, parentId: mid.id, kindKey: 'task', title: '마감', body: 'ZEBRA 끝' })
    const loose = write({ op: 'createItem', spaceKey: zoo, parentId: null, kindKey: 'task', title: '떨어진 zebra' })
    const shelved = write({ op: 'createItem', spaceKey: zoo, parentId: null, kindKey: 'task', title: 'zebra 보관' })
    const archived = store.answer({ call: { op: 'archiveItem', itemId: shelved.id }, writeId: null })
    if (!archived.ok) throw new Error('seed archive')
    const outside = write({ op: 'createItem', spaceKey: alt, parentId: null, kindKey: 'task', title: 'zebra 바깥' })
    const filter: ServerFilterPlan = {
      spaceKey: zoo, word: 'zebra', textKeys: [root.key, mid.key, leaf.key, loose.key], bodyOnlyKey: mid.key, absentKeys: [shelved.key, outside.key],
      titleWord: '정리', titleKey: root.key, keyQuery: leaf.key.toLowerCase(), keyHit: leaf.key, rootId: root.id, rootKey: root.key, descendantKeys: [mid.key, leaf.key],
    }
    return { ids: [epic.id, story.id, bug.id, child.id, finished.id, other.id], demo, alt, epic: epic.id, done: finished.id, filter }
  } finally {
    opened.db.close()
  }
}

workContractSuite({
  name: '로컬 (런타임 SQLite)',
  setup: async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l859c-'))
    const file = path.join(root, LOCAL_DB_FILE)
    const seeded = seed(file)
    const env = { socket: process.env.CORRAL_RUNTIME_SOCKET, session: process.env.CORRAL_SESSION, backend: process.env.CORRAL_BACKEND_SOCKET, registry: process.env.CORRAL_REGISTRY }
    delete process.env.CORRAL_RUNTIME_SOCKET
    delete process.env.CORRAL_SESSION
    delete process.env.CORRAL_BACKEND_SOCKET
    process.env.CORRAL_REGISTRY = path.join(root, 'repos.json')
    // 쪽 크기 2 — 커서 시험의 첫 쪽이 스페이스 전체보다 작다.
    const runtime = await startRuntime({ userData: root, localWork: { pageSize: 2 } })
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke })] })
    // 기본 로컬 연결(C6) — 하네스가 서비스를 만들 때 생긴다. 계약 묶음은 그 연결로 돈다(토큰·금고 없이).
    const connection = harness.store.data.connections.find((row) => row.sourceId === 'local')
    if (connection === undefined) throw new Error('기본 로컬 연결이 없다')
    // 키 모양(E3)은 로컬 접두사 답이 온 뒤에야 값이 있다(r2 판정 R) — 로컬은 **첫 읽기에서 E3 를 지키지 못한다**(데우기 전 null, 제품 동작).
    // 계약 묶음이 순서·단독 실행에 기대지 않게 setup 이 로컬 연산 한 번으로 데운다.
    const warmed = await harness.service.request({ requestId: 'warm', connectionId: connection.id, call: { op: 'listSpaces' } })
    if (!warmed.ok) throw new Error(`데우기 실패: ${warmed.error.message}`)
    const editor = (): DatabaseSync => new DatabaseSync(file, { timeout: 2000 })
    return {
      service: harness.service,
      connectionId: connection.id,
      close: async () => {
        await runtime.close()
        for (const [key, value] of Object.entries({ CORRAL_RUNTIME_SOCKET: env.socket, CORRAL_SESSION: env.session, CORRAL_BACKEND_SOCKET: env.backend, CORRAL_REGISTRY: env.registry })) {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        }
        if (harness.cipher.encrypts + harness.cipher.decrypts !== 0) throw new Error('로컬 연결이 금고(키체인)를 불렀다')
        fs.rmSync(root, { recursive: true, force: true })
      },
      visibleItems: seeded.ids,
      retiredSpaceKeys: [],
      missingKey: 'DEMO-999',
      crossSpace: { itemId: seeded.epic, otherKey: 'ALT-1', otherSpaceKey: seeded.alt },
      externalBody: ({ itemId, body }) => {
        const db = editor()
        try {
          const before = db.prepare('SELECT body FROM items WHERE id = ?').get(itemId)?.body
          if (before === undefined) throw new Error(`픽스처에 없음: ${itemId}`)
          db.prepare('UPDATE items SET body = ? WHERE id = ?').run(body, itemId)
          return () => {
            const restore = editor()
            try {
              restore.prepare('UPDATE items SET body = ? WHERE id = ?').run(typeof before === 'string' ? before : null, itemId)
            } finally {
              restore.close()
            }
          }
        } finally {
          db.close()
        }
      },
      workLinkStore: 'on',
      declared: { cursorPaging: 'on', comments: 'on', history: 'on' },
      plantWorkLink: ({ itemId, link, machine, repo }) => {
        const db = editor()
        try {
          const row = workLinkRow({ link, machine })
          db.prepare('INSERT INTO work_links (id, item_id, identity, link, machine, repo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), itemId, row.identity, row.link, machine, repo, '2026-10-18T00:00:00.000Z')
        } finally {
          db.close()
        }
      },
      doneItem: seeded.done,
      spaceCreate: 'on',
      archiveDelete: 'on', kindChange: 'on',
      serverFilter: { declared: { bodySearch: 'on', subtreeFilter: 'on' }, plan: seeded.filter },
      // CORR-20 — 코멘트 수정·삭제는 로컬만.
      commentEdit: 'on',
    }
  },
})
