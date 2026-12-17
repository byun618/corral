---
status: accepted
date: 2026-12-17
decision-makers: CORR-33 코디네이터(사용자 위임 CORR-28) · 사용자(v0.11.0 출고 회고 채택 — 자율 진행 위임)
---

# 작업 목록의 서버 필터는 능력 문으로 열고, 수는 「끝까지 받음 = 정확, 아니면 부분 표기」로 정한다

## Context and Problem Statement

작업 화면의 검색은 받아 둔 쪽의 키·제목만 봤다. 그룹 수와 자식 진행도 받아 둔 행 기준이어서 큰 스페이스에서 틀렸고, 보드 칸·띠·백로그 수에는 그런 표기조차 없었다(CORR-28 16·19). 출처(로컬·LA·Jira·모의)마다 본문 검색과 자손 조회 능력이 다르다. 전체 수(total)를 정확히 주는 출처도 없다(LA 는 없고, Jira 는 근사치뿐이다). 그래서 계약에 무엇을 더하고, 화면이 수를 어떻게 믿을지를 정해야 했다(CORR-33).

## Decision Drivers

* 필터를 조용히 버리는 출처가 없어야 한다 — 버리면 필터 없는 전체가 「서버 결과」처럼 보인다.
* 출처가 total 을 주지 않는다.
* 받아 둔 목록은 부모 후보·쪽 넘김처럼 다른 소비자가 쓰고 있으므로 덮으면 안 된다.

## Considered Options

* A — 계약 `listItems.filter{text, rootId}` 와 능력 두 개(`bodySearch`·`subtreeFilter`)를 더하고, 서비스 능력 문에서 막는다. 결과는 받아 둔 목록과 따로 둔다. 수는 끝까지 받은 결과만 정확하다고 보고, 나머지 수 자리에는 모두 부분 표기를 붙인다.
* B — 계약에 total 을 더하고 출처마다 센다.
* C — 필터 없이 큰 스페이스를 자동으로 끝까지 받는다(쪽 정책 변경).

## Decision Outcome

Chosen option: "A". total 이 없어도 정확한 수와 「부분 집합임」을 화면에 정직하게 나눌 수 있고, 출처 능력 차이를 한 문(`capabilitiesOf`·`closedCapability`)에서 거절과 이유로 드러내기 때문이다.

### Consequences

* Good, because 받아 둔 쪽 밖의 본문 일치와 깊이 무관 자손이 나온다. 끝까지 받은 필터 결과 위에서는 모든 수가 정확하다.
* Good, because 능력이 없는 출처는 요청 0 이고, 필터 줄에 이유가 한 줄 뜬다.
* Bad, because 결과 상한(500)을 넘으면 앞 N건만 보인다. 필터가 없는 큰 스페이스의 수는 여전히 「받은 것」이다.
* Bad, because Jira 본문 검색은 낱말 단위(`text ~`)라 로컬·LA 의 부분 일치와 결과 모양이 다르다.

### Confirmation

* 계약 묶음 시험(`contract-suite.ts`)이 네 출처에서 「켜져 있으면 결과, 꺼져 있으면 사유와 함께 거절하고 출처 요청 0」을 단언한다.
* 화면 시험이 수 자리마다 정확한 값과 부분 표기를 단언한다(CORR-33 C9·C10).

## Pros and Cons of the Options

### B — total 계약

* Good, because 필터 없이도 정확한 수를 낼 수 있다.
* Bad, because LA·Jira 가 정확한 total 을 주지 않는다. Jira `approximate-count` 는 근사치이고 쓰기 직후에 늦게 반영된다.

### C — 자동 전부 받기

* Good, because 화면 수가 늘 정확하다.
* Bad, because 큰 스페이스에서 요청·메모리·지연이 커진다. 쪽 정책과 실시간 다시 읽기 비용이 함께 바뀐다.

## More Information

* CORR-28 묶음 16·19 · CORR-33 · CORR-32(실시간 다시 읽기 경로 위에서 서버 필터를 다시 읽는다).
* 다시 볼 조건: 출처가 정확한 total 을 주게 되면 B 를 다시 본다.
