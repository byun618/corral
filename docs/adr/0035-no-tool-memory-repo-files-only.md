---
status: accepted
date: 2026-12-28
decision-makers: 사용자(PM 에이전트를 통해 일감으로 지시, v0.15.1 출고 회고 채택) · 코디네이터(초안)
---

# 도구별 기억 저장소를 끄고, 작업 지식은 레포 파일로만 흐르게 한다

## Context and Problem Statement

Claude Code 자동 메모리는 레포 단위(worktree 공유)로 쌓여 Claude 세션에만 매번 실렸고, Codex·Grok 워커는 보지 못했다. 같은 배움이 도구마다 다르게 보이고, 하네스의 정식 경로(게이트 ② 제안 → 머지 뒤 회고 채택 → `.agents/learnings`)를 거치지 않은 지식이 몰래 쌓였다(CORR-62). 작업 지식을 어디에 둘 것인가.

## Decision Drivers

* 모든 도구(Claude·Codex·Grok)가 같은 지식을 본다 — 도구 전환·병렬 워커에서 판단이 갈리지 않게
* 지식이 리뷰·채택 절차를 거친다 — 검증 안 된 기억이 매 세션 문맥을 차지하지 않게
* 공개 레포 — 들어가는 문장은 일반화하고 근거는 일감 번호로

## Considered Options

* 도구 메모리를 그대로 두고 레포 파일과 병행
* 도구 메모리를 끄고 기존 항목을 레포 파일(learnings·rules·스킬·매핑 보충·ADR)로 옮긴 뒤 비운다
* 도구 메모리 폴더를 레포로 가리키게(`autoMemoryDirectory`) 해 공유

## Decision Outcome

Chosen option: "도구 메모리를 끄고 레포 파일로 옮긴다", because 레포 파일만이 모든 도구가 읽고 리뷰·채택 절차를 거치는 자리다.

### Consequences

* Good, because Claude·Grok·Codex 워커가 같은 지침을 본다(Grok 은 `.agents/skills`·`AGENTS.md` 를 그대로 읽는다)
* Good, because 매 세션 자동으로 실리던 기억 인덱스가 빠진다
* Bad, because 세션 중 떠오른 배움을 바로 저장할 자리가 없다 — 게이트 ② 제안까지 기다리거나 일감 작업 폴더에 적어 둬야 한다
* Bad, because 레포 설정은 그 커밋을 가진 checkout 에서만 읽힌다 — 열려 있던 다른 worktree·개인 `settings.local.json`·환경변수 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=0` 은 이 결정을 우회한다

### Confirmation

레포 `.claude/settings.json` 의 `"autoMemoryEnabled": false`. 확인은 카나리 대조 — 메모리 인덱스에만 있는 문자열을 새 세션이 도구 없이 인용하지 못하는지(설정 없는 base 에서는 인용하는 양성 대조와 함께). Grok 쪽은 `grok inspect --json` 의 project 스킬 목록.

## Pros and Cons of the Options

### 병행

* Good, because 바꿀 것이 없다
* Bad, because Claude 만 보는 지식이 계속 쌓이고 정식 경로와 둘로 갈린다

### 메모리 폴더를 레포로 가리키기

* Good, because 저장 습관을 그대로 둔다
* Bad, because 채택 절차를 거치지 않은 글이 레포에 직접 쌓이고, 저장소가 고른 경로는 신뢰·권한 규칙에 따라 무시될 수 있다

## More Information

CORR-62(설정·이관 57항목·Grok 스킬 탐색 확인). 다른 도구(Grok 전역 기억·opencode)의 기억 끄기는 범위 밖 — 따로 정한다. paddock 으로 되돌려 보내 다른 레포에 퍼뜨릴 때 다시 본다.
