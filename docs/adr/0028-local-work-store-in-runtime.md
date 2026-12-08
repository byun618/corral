---
status: accepted
date: 2026-11-30
decision-makers: 묶음 코디네이터(LIFE-681 게이트 ⓪ 사용자 승인) · 코디네이터(LIFE-859 게이트 ① 사용자 승인) · 사용자(출고 회고 채택)
---

# 로컬 일감 저장소는 런타임 모듈이 소유하는 내장 `node:sqlite` 파일 DB 로 둔다

## Context and Problem Statement

corral 이 일감을 직접 갖는 로컬 출처가 필요했다(LIFE-681 → LIFE-859). 저장소를 어느 프로세스가 열고, 무엇으로 저장하며, 여러 프로세스(앱·headless `serve`·CLI·MCP)가 어떻게 같은 데이터를 보게 할지 정해야 했다. 기존 저장은 전부 JSON 파일이고 네이티브 모듈이 없다(`npmRebuild: false`).

## Decision Drivers

* 쓰는 쪽이 하나일 것 — 앱 런타임과 headless `serve` 가 같은 데이터를 동시에 쓰지 않을 것
* 앱이 떠 있지 않아도(headless) CLI·MCP 가 같은 데이터에 닿을 것(LIFE-861)
* 네이티브 모듈·재빌드 없이 dmg 에 실릴 것
* 나중 이관·기기 간 동기화를 막지 않을 것(정체 uuid · 필드 단위 변경 기록 · 기기 id)

## Considered Options

* A. 런타임 모듈 + 내장 `node:sqlite` — 런타임이 DB 를 열고, main 의 로컬 출처는 런타임을 부른다
* B. Electron main 이 직접 DB 를 연다
* C. 네이티브 SQLite 모듈(better-sqlite3 등)

## Decision Outcome

Chosen option: "A", because 런타임은 앱 안에서는 main 과 같은 프로세스, 앱 밖에서는 `serve` 하나뿐이고 기존 `owner.json` 잠금이 둘째 기동을 거절하므로 쓰는 쪽 하나가 이미 보장되며, CLI·MCP 가 같은 소켓으로 붙는다. Electron 44 가 동봉한 Node 24 의 `node:sqlite` 는 main 모드·Node 모드 둘 다에서 돈다(실측).

### Consequences

* Good, because 새 의존성·네이티브 재빌드가 없다.
* Good, because headless 에서도 같은 데이터·같은 쓰는 쪽이다.
* Bad, because Electron 을 올릴 때 `node:sqlite` 가 빠질 수 있다(Electron 37.2.0 회귀 이력) — 패키징 가드로만 막는다.
* Bad, because main 은 로컬 데이터를 동기로 읽지 못한다 — 자동 연결용 키 모양은 캐시를 거치고, 첫 읽기에서는 null 일 수 있다.
* Bad, because `node:sqlite` 는 Release candidate 단계다(Node 24) — API 변경을 따라가야 한다.

### Confirmation

* `app/scripts/verify-sqlite.mjs` — `package:mac` 체인 끝에서 실빌드 실행 파일(Node 모드)로 `require`·`getBuiltinModule` 둘 다 파일 DB 열기. 가드 자기 시험 `verify-sqlite.nodetest.mjs`.
* `node:sqlite` 는 `app/src/runtime/local-work/` 밖에서 쓰지 않는다(정적 import 금지, `process.getBuiltinModule` 지연 로드).
* main 모드는 가드가 보지 않는다 — Electron 을 올리는 일감은 설치본에서 DB 를 연 PID 를 확인한다.

## Pros and Cons of the Options

### A. 런타임 모듈 + `node:sqlite`

* Good, because 쓰는 쪽 하나·headless 지원을 기존 잠금이 준다.
* Bad, because 층이 하나 더(main → 런타임 호출) 있고 두 실행 모드 모두에서 돌아야 한다.

### B. main 직접

* Good, because 가장 단순 — 기존 출처와 같은 자리.
* Bad, because CLI·MCP 를 붙이려면 결국 A 로 옮겨야 하고, headless 에서는 작업 기능이 없다.

### C. 네이티브 SQLite 모듈

* Good, because 성숙한 API·기본 busy timeout.
* Bad, because 네이티브 재빌드·Electron ABI 맞춤이 생긴다(`npmRebuild: false` 를 깬다).

## More Information

LIFE-681(묶음 분석 §5.1 결정) · LIFE-859(구현) · LIFE-860(스페이스 만들기) · LIFE-861(CLI·MCP). 다시 볼 조건: Electron 이 `node:sqlite` 를 빼거나, 쓰는 쪽이 둘이 되는 실행 형태(여러 기기 동시 쓰기 등)가 생길 때.
