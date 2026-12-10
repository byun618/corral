// 로컬 일감 스키마 (LIFE-859 ②) — 이전 목록의 n 번째(0 부터)가 `user_version` n+1 이 된다. 이전은 앞으로만, 한 번 내보낸 이전은 고치지 않는다.
//
// - 모든 표의 기본 키는 `TEXT PRIMARY KEY NOT NULL`(uuid) — 정수 rowid 키를 쓰지 않는다(다른 기기의 행과 섞어도 겹치지 않게, LIFE-857).
// - 일감 정체(`items.id`)와 사람 키(`<접두사>-<number>`)는 다른 칸이다. 키 번호는 스페이스의 `next_number` 에서 받고 줄지 않는다(개수로 세지 않는다).
// - 변경 기록(`changes`)은 기기 id · 기기 안 순번을 싣는다 — 순번은 메타 `device_seq` 에서 받아 같은 트랜잭션에서 올린다(재기동을 넘겨 단조 증가).
// - 접두사는 전체 유일(대소문자 무시). `LIFE` 예약은 저장소의 스페이스 넣기가 거절한다(`store.ts` — 스키마 제약이 아니라 이 판의 규칙).

import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export type LocalMigration = { up: (db: DatabaseSync) => void }

const V1 = `
CREATE TABLE meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE spaces (
  id TEXT PRIMARY KEY NOT NULL,
  prefix TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  description TEXT,
  next_number INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX spaces_prefix ON spaces (prefix COLLATE NOCASE);

CREATE TABLE statuses (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES spaces (id),
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('todo', 'in_progress', 'done')),
  position INTEGER NOT NULL,
  color TEXT,
  UNIQUE (space_id, key)
) STRICT;

CREATE TABLE kinds (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES spaces (id),
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  child_kinds TEXT NOT NULL,
  position INTEGER NOT NULL,
  UNIQUE (space_id, key)
) STRICT;

CREATE TABLE items (
  id TEXT PRIMARY KEY NOT NULL,
  space_id TEXT NOT NULL REFERENCES spaces (id),
  number INTEGER NOT NULL,
  kind_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  status_key TEXT NOT NULL,
  resolution TEXT,
  done_at TEXT,
  priority TEXT,
  due_at TEXT,
  parent_id TEXT REFERENCES items (id),
  placement TEXT NOT NULL CHECK (placement IN ('board', 'backlog')),
  rank TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (space_id, number)
) STRICT;
CREATE INDEX items_space_rank ON items (space_id, rank, id);
CREATE INDEX items_parent ON items (parent_id);

CREATE TABLE relations (
  id TEXT PRIMARY KEY NOT NULL,
  from_id TEXT NOT NULL REFERENCES items (id),
  to_id TEXT NOT NULL REFERENCES items (id),
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (from_id, to_id, kind)
) STRICT;
CREATE INDEX relations_to ON relations (to_id);

CREATE TABLE comments (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES items (id),
  author TEXT,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX comments_item ON comments (item_id, created_at);

CREATE TABLE changes (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES items (id),
  field TEXT NOT NULL,
  from_value TEXT,
  to_value TEXT,
  at TEXT NOT NULL,
  write_id TEXT,
  device_id TEXT NOT NULL,
  device_seq INTEGER NOT NULL,
  UNIQUE (device_id, device_seq)
) STRICT;
CREATE INDEX changes_item ON changes (item_id, device_seq);

CREATE TABLE work_links (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES items (id),
  identity TEXT NOT NULL,
  link TEXT NOT NULL,
  machine TEXT,
  repo TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (item_id, identity)
) STRICT;
`

/** V2 의 대상 — V1 시절 기본 종류 3행(position 순). 이 값과 행 수·키·라벨·child_kinds 문자열·position 이 모두 같은 스페이스만 올린다(LIFE-897). */
const V1_DEFAULT_KINDS = [
  { key: 'epic', label: '에픽', childKinds: '["task","bug"]' },
  { key: 'task', label: '작업', childKinds: '[]' },
  { key: 'bug', label: '버그', childKinds: '[]' },
]

/**
 * V2 (LIFE-897) — 옛 기본 종류 그대로인 스페이스를 새 기본 종류(에픽 → 작업·버그·체크포인트 / 체크포인트 → 작업·버그 / 버그 → 작업)로 올린다.
 * 값은 여기 얼린다(store 의 기본값이 뒤에 또 바뀌어도 V2 는 그대로). 기존 3행의 id 는 두고 체크포인트 행만 새로 넣는다. 일감·변경 기록은 건드리지 않는다.
 */
function upgradeDefaultKinds(db: DatabaseSync): void {
  const spaceIds = db.prepare('SELECT id FROM spaces ORDER BY id').all().map((row) => row.id)
  for (const spaceId of spaceIds) {
    if (typeof spaceId !== 'string') continue
    const rows = db.prepare('SELECT key, label, child_kinds, position FROM kinds WHERE space_id = ? ORDER BY position, key').all(spaceId)
    const isV1Default = rows.length === V1_DEFAULT_KINDS.length && V1_DEFAULT_KINDS.every((kind, position) => {
      const row = rows[position]
      return row !== undefined && row.key === kind.key && row.label === kind.label && row.child_kinds === kind.childKinds && row.position === position
    })
    if (!isV1Default) continue
    db.prepare(`UPDATE kinds SET child_kinds = '["task","bug","checkpoint"]', position = 0 WHERE space_id = ? AND key = 'epic'`).run(spaceId)
    db.prepare(`INSERT INTO kinds (id, space_id, key, label, child_kinds, position) VALUES (?, ?, 'checkpoint', '체크포인트', '["task","bug"]', 1)`).run(randomUUID(), spaceId)
    db.prepare(`UPDATE kinds SET child_kinds = '[]', position = 2 WHERE space_id = ? AND key = 'task'`).run(spaceId)
    db.prepare(`UPDATE kinds SET child_kinds = '["task"]', position = 3 WHERE space_id = ? AND key = 'bug'`).run(spaceId)
  }
}

/**
 * V3 (LIFE-862) — 보관 표시 칸. 일감·스페이스에 `archived_at`(보관한 시각, ISO) — null = 보관 안 됨. 기존 행은 모두 null(보관 안 됨)로 남는다.
 * 일감을 지우는 연산은 스키마를 바꾸지 않는다(FK `ON DELETE` 없이 저장소가 딸린 행을 먼저 지운다 — 한 트랜잭션).
 */
const V3 = `
ALTER TABLE items ADD COLUMN archived_at TEXT;
ALTER TABLE spaces ADD COLUMN archived_at TEXT;
`

export const LOCAL_MIGRATIONS: LocalMigration[] = [{ up: (db) => db.exec(V1) }, { up: upgradeDefaultKinds }, { up: (db) => db.exec(V3) }]
