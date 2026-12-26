---
status: accepted
date: 2026-12-26
decision-makers: 묶음 코디네이터(위임) · 사용자(v0.15.0 출고 회고 채택)
---

# 사용자 프로필은 렌더러의 보기 거르기로 하고, 레포 root 키 귀속을 ui-prefs 에 둔다

## Context and Problem Statement

여러 일의 맥락(개인·회사 등)을 한 앱에서 나눠 보고 싶다. 프로필마다 다른 레포 목록을 보이되, 다른 프로필의 에이전트·세션은 뒤에서 계속 돌고 알림은 놓치지 않아야 한다(CORR-55·CORR-57).

## Decision Drivers

* 전환해도 herdr·pane·세션이 끊기지 않는다(뒤에서 계속 돈다)
* 기존 사용자 이행이 화면 변화 없이 된다(프로필 하나 = 버튼 말고 그대로)
* Dock·OS·폰 알림, 안 읽음·수동 순서·탭 번호 같은 전체 데이터를 거른 값으로 덮어쓰지 않는다
* 그룹·스페이스 거르기·에이전트 귀속이 같은 모델에 올라탄다

## Considered Options

* 렌더러 보기 거르기 + ui-prefs 의 레포 root → 프로필 id 귀속
* main `AppState.repos` 를 프로필로 거른다
* 프로필마다 userData·herdr 를 분리한다

## Decision Outcome

Chosen option: "렌더러 보기 거르기 + ui-prefs 귀속", because main 상태·herdr 를 건드리지 않아 전환이 보기만 바꾸고, 전체 데이터가 필요한 소비자는 그대로 전체 상태를 받는다.

### Consequences

* Good, because 전환이 즉시·무손실이고 다른 프로필 작업이 계속 돈다. 프로필 하나면 렌더 차이가 버튼 노드뿐이다.
* Good, because 귀속이 레포 root 한 키라 워크트리·pane 은 따로 귀속하지 않아도 레포를 따른다.
* Bad, because 렌더러의 소비자마다 「거른 보기」 와 「전체」 중 무엇을 받는지 정해야 하고, 잘못 고르면 숨은 데이터가 덮인다 — 소비자 표와 변이 양성 대조로 지킨다.
* Bad, because 비동기 응답(열기·만들기)이 늦게 오면 그 사이 활성 프로필이 바뀔 수 있어 「목적지가 아직 현재인가」 판정이 필요하다.

### Confirmation

소비자 표(반드시 전체 / 거른 보기 / 그대로) 와 C15 변이 양성 대조, 단일 프로필 렌더 대조(base 대비 차이 = 프로필 버튼 노드뿐).

## Pros and Cons of the Options

### main 상태를 거른다

* Good, because 렌더러 소비자가 거르기를 신경 쓰지 않는다
* Bad, because Dock·알림·폰·안 읽음 등 전체가 필요한 소비자까지 거른 상태를 받는다 — 숨은 프로필 데이터가 사라지거나 덮인다

### 프로필마다 userData·herdr 분리

* Good, because 격리가 완전하다
* Bad, because 전환이 재기동·재연결이고 다른 프로필 작업이 뒤에서 돌지 않는다 — 범위 밖으로 뺐다

## More Information

CORR-55(묶음)·CORR-57. 레포 그룹(CORR-58)·스페이스 거르기(CORR-59)·에이전트 지정과 그룹 소속(CORR-60)도 같은 보기 계층·ui-prefs 의 선택 칸에 올렸다.
