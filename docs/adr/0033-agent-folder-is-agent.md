---
status: accepted
date: 2026-12-26
decision-makers: 코디네이터(위임) · 사용자(명세 확인 「추천대로 전부 유지」 · v0.14.0 출고 회고 채택)
---

# 개인 에이전트 목록은 집 루트의 폴더이고, 지우기는 보관 폴더로 옮기기다

## Context and Problem Statement

개인 에이전트는 하나(`default`)로 고정돼 있었다(CORR-36). 여러 개를 만들고 없앨 수 있어야 하는데(CORR-56), 무엇이 목록의 원천인지, 없애면 기억 파일이 어떻게 되는지를 정해야 했다.

## Decision Drivers

* 에이전트의 기억(`SOUL.md`·`MEMORY.md`·`memory/`)은 사용자 데이터다 — 되돌릴 수 없는 손실을 피한다
* 목록과 실제 폴더가 어긋나는 상태를 만들지 않는다
* id 는 폴더 이름이고 Claude 세션 기록 키가 걸려 있다 — 만든 뒤 바뀌면 안 된다
* 프로필·그룹(CORR-55·CORR-60)이 같은 목록 위에 올라탄다

## Considered Options

* 집 루트 바로 아래 폴더가 곧 에이전트이고, 없애기 = `.archive/<id>-<시각>/` 로 옮기기
* 별도 목록 파일(에이전트 id·이름 배열)에 폴더를 매달고, 없애기 = 폴더 삭제
* 별도 목록 파일 + 보관 표시 칸

## Decision Outcome

Chosen option: "폴더가 곧 에이전트, 없애기는 보관 폴더로 옮기기", because 원천이 하나라 목록과 폴더가 어긋날 수 없고, 보관은 같은 파일시스템 안 rename 이라 원자적이며 손으로 되돌릴 수 있기 때문이다.

### Consequences

* Good, because 폴더를 손으로 넣고 빼도 목록이 따라온다. 기억 파일이 지워지지 않는다
* Good, because 보관한 id 는 새 에이전트에 다시 주지 않는다 — 옛 세션 기록 키를 잇지 않는다
* Bad, because 완전 삭제와 되살리기 화면이 없다 — 보관 폴더가 쌓인다(뒤 일감 후보)
* Bad, because 집 루트 아래 심링크·폴더 아닌 항목을 목록·열기에서 따로 걸러야 한다

### Confirmation

`app/src/main/agent-multi.test.ts` 의 M1(목록)·M2(만들기)·M7(보관)·F5(보관 id 재사용 금지) 시험. 머지 뒤 회고에서 CORR-55·CORR-60 이 이 목록을 그대로 쓰는지 본다.

## Pros and Cons of the Options

### 별도 목록 파일 + 폴더 삭제

* Good, because 순서·표시 칸을 자유롭게 둔다
* Bad, because 목록과 폴더가 어긋나는 상태가 생긴다. 삭제는 기억 손실이다

### 별도 목록 파일 + 보관 표시

* Good, because 되살리기 화면을 만들기 쉽다
* Bad, because 원천이 둘이다 — 어긋남 처리를 모든 소비자가 떠안는다

## More Information

CORR-56(결정 D1·D2·D4) · CORR-46(집 폴더 규칙) · CORR-55·CORR-60(올라탈 일감). 다시 볼 조건: 완전 삭제·되살리기 화면을 넣을 때.
