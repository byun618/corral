---
status: accepted
date: 2026-12-16
decision-makers: 코디네이터(LIFE-857 게이트 ⓪·① 사용자 승인) · 사용자(출고 회고 채택)
---

# 작업 흐름의 일감 트래커를 corral 로컬로 — 키 `CORR-N`, forward-only 는 문서 읽기 규칙이 지킨다

## Context and Problem Statement

작업 흐름 스킬(task-start·task-coordinate·task-close·release)이 일감을 외부 서비스(LA)의 MCP 로 읽고 전이했다. 일감이 corral 로컬 출처로 옮겨지면서(체크포인트 CORR-14) 스킬이 어느 트래커를 부르고, 작업 이름의 접두사를 무엇으로 쓰고, LA 서버가 해 주던 forward-only 보장을 어디서 지킬지를 정해야 했다(LIFE-857 / CORR-24).

## Decision Drivers

* paddock 고정 구간·paddock 레포는 고치지 않는다 — 프로젝트 소유 설계 슬롯(D3)과 corral 전용 문서만 바꾼다
* corral 로컬 트래커는 뒤로·같은 상태 전이도 그대로 적용한다(거절 응답 없음)
* 새 스킬·플러그인을 만들지 않는다 — 도구 이름이 거의 같은 corral MCP, MCP 가 없으면 `corral work` CLI
* 옛 접두사로 시작한 작업의 번호가 다른 일감의 옛 키일 수 있다

## Considered Options

* D3 슬롯에서 corral MCP/CLI 를 지목하고 대응표·전이 전 읽기(+`ifVersion`)로 forward-only 를 지킨다, 접두사 `CORR`
* 공통 트래커 스킬을 새로 만들어 스킬들이 그것을 부르게 한다
* 접두사를 `LIFE` 로 유지하고 키 별칭으로 옛 번호를 그대로 쓴다

## Decision Outcome

Chosen option: "D3 슬롯 지목 + 대응표 + 전이 전 읽기, 접두사 `CORR`", because 고정 구간을 건드리지 않고 슬롯 두 곳과 corral 전용 문서만으로 바뀌며, 트래커가 막지 않는 뒤로 가는 전이를 읽기 규칙과 `ifVersion` 으로 막을 수 있다.

### Consequences

* Good, because 고정 문서의 「분석 중·개발 중·검증 중」이 대응표로 모두 「진행 중」이 되어, 대부분의 전이 자리가 읽기로 끝난다
* Good, because 작업 이름 = 트래커 키(`CORR-N-<슬러그>`)라 새 작업은 키를 따로 찾을 필요가 없다
* Bad, because forward-only 가 서버 보장이 아니라 문서를 따르는 세션의 규율이다 — 슬롯 밖 고정 문단은 여전히 거절 응답을 가정하는 문장을 담고 있다(paddock 되돌려 보낼 항목)
* Bad, because 옛 접두사 작업은 handoff 「트래커 일감」 줄로 키를 넘겨야 한다(작업 이름에서 키를 만들 수 없다)

### Confirmation

task-start D3 슬롯 문구 검사(LIFE-857 작업 폴더 scripts — 비공개), 새 독자 리허설(N2), 머지 뒤 첫 task-start 의 진행 중 전이와 출고 때 완료 전이 응답(handoff-main 「머지 뒤 확인할 것」).

## Pros and Cons of the Options

### 공통 트래커 스킬 신설

* Good, because 트래커 교체가 한 파일에 모인다
* Bad, because 사용자 결정(공통 스킬·플러그인을 만들지 않는다)과 어긋나고, paddock 고정 문서가 가리키는 D3 슬롯과 이중 출처가 된다

### `LIFE` 접두사 유지

* Good, because 브랜치·폴더·커밋 표기가 그대로다
* Bad, because corral 스페이스 키 접두사(`CORR`)와 작업 이름이 어긋나 작업 이름에서 키를 만들 수 없다

## More Information

LIFE-857(CORR-24), 체크포인트 CORR-14. 다시 볼 조건: corral 이 서버 쪽 forward-only 를 제공하거나, paddock 고정 문서가 트래커 응답을 가정하지 않게 바뀔 때.
