# work learnings

Last reviewed: 2026-12-08

## 새 작업 출처의 키 모양은 기존 출처들과의 겹침을 기준에 박는다

- **Scope:** `app/src/main/work/**`, `app/src/shared/work-link.ts`, task-coordinate §2
- **Learning:** 브랜치 자동 연결은 「한 출처만 맞을 때만 붙인다」 규칙이라, 새 출처의 `keyPattern` 이 기존 출처 패턴과 겹치면 기존 사용자의 자동 연결이 조용히 사라지거나 엉뚱하게 붙는다. 새 출처를 넣을 때 기준 단계에서 기존 출처별(기본 연결 있음/없음) 브랜치 예시를 base 동작과 대조하는 칸을 둔다.
- **Evidence:** LIFE-859 — 정적 일반 패턴이 리뷰에서 높음으로 잡혔다(기존 출처 링크 소실·가짜 링크). 기준에 동작 칸은 있었지만 기존 출처 쪽 예시가 없어 구현·시험이 같이 놓쳤다.
- **Disposition:** contract-suite 에 「다른 출처 패턴과의 교차」 시험 또는 task-coordinate §2 기준 체크.

## SQLite 파일 해시 관문은 「앱 종료 뒤」끼리 비교한다

- **Scope:** 네이티브 관문의 DB 바이트 불변 칸(`corral-local.sqlite` 와 `-wal`·`-shm`)
- **Learning:** WAL 모드 SQLite 는 앱이 닫힐 때 WAL 을 본 파일에 체크포인트하고 `-wal`·`-shm` 을 지운다 — 「종료 직전」과 「종료 뒤」 해시는 늘 다르다. 「X 가 DB 를 건드리지 않는다」는 칸은 종료 뒤 X 전·뒤로 비교하고, 종료 직전 값은 기록만 한다.
- **Evidence:** LIFE-861 — 마른 점검에서 런타임을 끈 뒤 해시가 달라져 기준 해석을 정했다. 앱 꺼짐 안내·되돌림 대조를 하는 관문마다 같은 함정이 있다.
- **Disposition:** 같은 함정이 또 나오면 validation 규칙 한 줄.
