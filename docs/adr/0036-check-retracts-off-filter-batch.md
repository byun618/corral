---
status: accepted
date: 2026-12-28
decision-makers: 사용자(게이트 ⓪, v0.15.2 출고 회고 채택) · 코디네이터(초안)
---

# orchestration check 는 필터 밖 미확인 묶음을 거둬 미배달로 되돌린다

## Context and Problem Statement

`orchestration check --types …` 는 ack 안 한 미확인 묶음을 필터와 무관하게 재배달해, 완료 타입만 기다리는 대기가 heartbeat 묶음에 깨어났다. Run 당 미확인 묶음은 하나뿐이라(「한 id = 한 집합」·「최신 ack id 만 유효」), 재배달에 필터만 걸면 그 묶음이 새 `worker_done` 묶음까지 막는다. 필터 밖 미확인 묶음을 어떻게 다룰지 정해야 했다(CORR-21).

## Decision Drivers

* ack 하지 않은 메시지를 잃지 않는다(재배달이 있는 이유).
* Run 당 미확인 묶음 ≤ 1 불변식과 저장 검증을 유지한다.
* 기존 하네스 대기 명령(`--types worker_done,escalation,question` + ack)을 그대로 쓸 수 있어야 한다.
* 폴링이 쓰기를 만들지 않는다.

## Considered Options

* 남겨 둠 — 필터 밖 묶음을 건너뛰기만 한다
* 자동 확인 — 필터 밖 묶음을 확인 처리하고 새 묶음을 연다
* 되돌림 — 필터 밖 묶음을 거둬 메시지를 미배달로 되돌리고 새 묶음을 연다
* 섞인 묶음에서 맞는 메시지만 골라 재배달

## Decision Outcome

Chosen option: "되돌림", because 메시지를 잃지 않으면서 불변식을 지키고 새 완료 보고를 막지 않는 유일한 안이다. 묶음에 `--types` 에 맞는 메시지가 하나라도 있으면 지금처럼 묶음 전체를 재배달하고, 전부 밖일 때만 — 그리고 맞는 미배달 메시지가 있을 때만 — 거둔다(없으면 쓰기 없이 빈 답). 거둠은 묶음 기록을 지우고 메시지의 배달 표시만 푼다(저장 모양 불변).

### Consequences

* Good, because heartbeat 묶음이 완료 대기를 깨우지 않고, 하네스의 수동 우회(`--ack <id> --peek` 로 넘기기)가 필요 없어진다.
* Good, because 저장 형식이 바뀌지 않아 하위 버전 런타임도 같은 문서를 읽는다.
* Bad, because 같은 Run 에 다른 `--types` 로 check 하면 처리 중인 묶음이 거둬져 옛 id ack 가 `delivery_stale` 이 되고 같은 메시지가 새 id 로 다시 온다 — 매핑에 「그렇게 부르지 않는다」로 막는다.
* Bad, because 거둔 옛 id 는 「없던 id」와 구별되지 않는다(진단 정보 손실, 재발급 확률 2^-48).

### Confirmation

`app/src/runtime/orchestration/check-replay.test.ts` 의 장면 부류 시험(S0~S7·M1)과 그 판별 줄 변이. 매핑 『완료 감지』의 대기 명령이 그대로 통과하는지.

## Pros and Cons of the Options

### 남겨 둠

* Good, because 코드 변경이 가장 작다.
* Bad, because 필터 밖 묶음이 남아 있는 동안 새 `worker_done` 도 묶음으로 못 나와 대기가 마감까지 간다 — 「일찍 깸」이 「완료 놓침」으로 바뀐다.

### 자동 확인

* Good, because 대기가 정상으로 돈다.
* Bad, because 대기 필터가 빼는 `escalation`·`question` 이 그 묶음에 있으면 ack 없이 확인되어 다시 오지 않는다.

### 맞는 것만 골라 재배달

* Bad, because ack 가 묶음 전체를 확인하면 호출자가 못 본 메시지까지 확인되고, 부분만 확인하면 한 id 가 두 집합을 뜻한다.

## More Information

CORR-21(옛 LIFE-902). 다시 볼 조건: 같은 Run 에 서로 다른 `--types` 로 도는 소비자가 정당하게 필요해질 때(묶음 기록에 받은 필터를 남기는 안을 다시 본다).
