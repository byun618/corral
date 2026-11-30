---
status: accepted
date: 2026-11-30
decision-makers: 코디네이터(게이트 ⓪ 사용자 승인) · 사용자(출고 회고 채택)
---

# 작업 관문은 dev 실행으로, 설치본 교체는 출고마다 한 번

## Context and Problem Statement

일감마다 네이티브 실행 관문을 사용자 설치본(`/Applications/corral.app`)을 그 일감 빌드로 바꿔 돌렸다. 일감이 여럿 동시에 진행되면 설치본이 직렬 자원이 되어 교체·원복·잠금 비용이 일감 수만큼 쌓였다(LIFE-870). 개발 중 확인은 dev 실행으로 하고 설치본 교체는 줄일 수 있는가.

## Decision Drivers

* 사용자 설치본·userData·herdr 를 진행 중 다른 일감이 쓰고 있다 — 일감 관문이 그것을 바꾸면 안 된다.
* 네이티브 실행 관문의 뜻(격리 fixture 만으로는 판정이 뒤집힌다)은 지켜야 한다.
* dev 실행은 설치본과 package name 이 같아 userData·런타임 소켓을 기본값으로 공유한다.
* 패키징·서명·번들 도우미·동봉 herdr 빌드처럼 dev 로는 원래 볼 수 없는 경로가 있다.

## Considered Options

* 일감마다 설치본 교체 유지
* 작업 관문은 dev 실행(분리 userData + 레포 guard herdr), 설치본 관문은 출고 통합 확인 때 1회, 예외 범위 일감만 작업별 설치본
* 격리 인스턴스(별도 userData·XDG)만으로 관문을 세기

## Decision Outcome

Chosen option: "작업 관문은 dev 실행, 설치본은 출고 1회 + 예외", because 사용자 설치본을 건드리지 않으면서도 일감의 실제 코드를 실제 앱 프로세스로 돌리고, dev 로 볼 수 없는 경로는 기계 판정 블록(`dev-run:exception`)으로 골라 설치본 관문을 유지하기 때문이다. pane 을 만들거나 관측하는 런타임 경로는 dev 런타임을 guard herdr 에 env 로 묶어(`CORRAL_DEV_BIND`) dev 에서 확인한다.

### Consequences

* Good, because 일감 수만큼 쌓이던 설치본 교체·원복이 출고마다 한 번으로 준다.
* Good, because 일감 관문이 진행 중 다른 일감의 설치본·제어 통로를 깨지 않는다(분리 userData 필수·가드).
* Bad, because 설치본에서만 나는 결함(release herdr 빌드·번들 CLI·asar 구성 등 예외 밖)이 출고 직전에야 발견된다 — 게이트 ② 「출고 설치본 관문에서 볼 것」 줄로 보완한다.
* Bad, because dev 앱 창이 사용자 키 입력을 가져가 창 회차마다 손 떼기가 필요하다.

### Confirmation

일감 판정표의 네이티브 실행 근거가 dev 실행 블록 원자료(예외 일감은 설치본)이고, 출고 retro 에 「출고 설치본 관문」 절이 있는지로 확인한다.

## More Information

LIFE-870. 절차 원본은 `.agents/harness/corral-notes.md` 「dev 실행 관문」·release 스킬 §3. 소급은 진행 중 일감의 사용자 재승인을 받은 뒤.
