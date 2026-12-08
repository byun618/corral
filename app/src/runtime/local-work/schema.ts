// 로컬 일감 스키마 (LIFE-859 ②) — 이전 목록의 n 번째(0 부터)가 `user_version` n+1 이 된다. 이전은 앞으로만, 한 번 내보낸 이전은 고치지 않는다.
//
// - 모든 표의 기본 키는 `TEXT PRIMARY KEY NOT NULL`(uuid) — 정수 rowid 키를 쓰지 않는다(다른 기기의 행과 섞어도 겹치지 않게, LIFE-857).
// - 일감 정체(`items.id`)와 사람 키(`<접두사>-<number>`)는 다른 칸이다. 키 번호는 스페이스의 `next_number` 에서 받고 줄지 않는다(개수로 세지 않는다).
// - 변경 기록(`changes`)은 기기 id · 기기 안 순번을 싣는다 — 순번은 메타 `device_seq` 에서 받아 같은 트랜잭션에서 올린다(재기동을 넘겨 단조 증가).
// - 접두사는 전체 유일(대소문자 무시). `LIFE` 예약은 저장소의 스페이스 넣기가 거절한다(`store.ts` — 스키마 제약이 아니라 이 판의 규칙).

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

export const LOCAL_MIGRATIONS: LocalMigration[] = [{ up: (db) => db.exec(V1) }]
