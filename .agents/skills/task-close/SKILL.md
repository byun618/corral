---
name: task-close
description: >-
  "CORR-NNN 마무리하자", "머지하자", "PR 머지했어", "머지 뒤 확인해줘", "정리하고 완료로" 같은
  요청이 본체 세션(main)에 오면 쓴다. 게이트 ② 로 PR 이 열린 일감을 닫는다 — 머지(사용자 확인 뒤)·
  머지 뒤 확인(빌드·배포·첫 런 — 되돌릴 수 없는 단계는 확인 뒤)·인계 필수 항목·회고(learnings·ADR 채택)·
  트래커 완료·남은 정리까지. 작업 시작은 task-start, 구현·리뷰·PR 생성은 task-coordinate 몫이다.
---

# task-close — 머지 뒤 마무리 (본체 세션에서)

게이트 ② 로 코디네이터가 PR 을 열고 정리까지 하면 코디네이터의 일은 끝난다. 그 뒤 — 머지, 머지 뒤 확인, 인계 필수 항목, 회고,
트래커 완료, 남은 정리 — 는 이 스킬이 본체 세션(main checkout)에서 한다. **코디네이터는 머지하지 않는다**(task-coordinate §8).

**이 프로젝트의 출고 방식** — adopt 때 사용자와 정한 것(아래 슬롯이 「없음」이면 이 절은 건너뛴다). 그 방식이 맡는 단계는 그쪽을 따르고, 이 스킬은 나머지 단계만 한다.
그 방식이 머지를 맡으면 머지 지시가 와도 1단계(상태)만 보고 그쪽으로 넘긴다. 그쪽에 머지 확인 규칙이 없으면 2단계의 확인 규칙(이 PR·사용자 본인·head 고정)을 그쪽에서도 지킨다.
넘긴 단계는 6단계의 완료 조건과 8단계 보고에서 「그 방식이 함」으로 적고, 빠진 단계로 세지 않는다.
<!-- paddock:design D17 -->
출고는 `release` 스킬(`.agents/skills/release/SKILL.md`)과 `scripts/release.sh` 가 한다 — 사용자가 고른 PR 을 `release/vX.Y.Z` 에 모아 통합 확인 뒤
release → main PR 하나를 merge commit 으로 머지하고 태그·GitHub Release·dmg·APK 를 만든다. 머지·머지 뒤 확인·회고(release §4)·완료 전이·정리(release §7)를
전부 그 스킬이 맡는다 — 이 스킬(task-close)의 2~7단계는 쓰지 않는다. 절차 설명은 `app/INSTALL.md` 「출고」.
<!-- /paddock:design -->

입력: 일감(CORR-NNN 또는 작업 이름 `CORR-NNN-<슬러그>`). 모호하면 한 번 묻는다.
작업 폴더(인계 문서 `handoff-main.md`·PR 원고·판정문·게이트 ② 기록, 이 스킬이 쓰는 `close.md`)는 `<본체>/../corral-specs/CORR-NNN-<슬러그>/`.
**묶음 PR**(head `feature/CORR-MMM-<슬러그>`)이면 아래의 `CORR-NNN-<슬러그>` 자리는 묶음이다 — 작업 폴더는 묶음 폴더 `<본체>/../corral-specs/CORR-MMM-<슬러그>/`,
head 는 `feature/CORR-MMM-<슬러그>`, 실린 자식은 그 `handoff-main.md`. 회고(5단계)는 실린 자식 폴더 전부가 대상이다.

## 1. 상태 파악 (읽기만)

- 본체 checkout 이 main 이고 깨끗한지(`git status -sb`). 아니면 멈추고 보고한다 — 3단계가 여기서 받는다.
- `gh pr list --head <head> --state all --json number,state,mergedAt,mergeCommit,headRefOid,baseRefName,url` —
  열린 PR 이 둘 이상이면 멈추고 보고한다. 열린 것이 없으면 가장 최근 MERGED 를 본다.
- 머지됐으면 **merge commit 인지** — `git rev-list --parents -n1 <.mergeCommit.oid>` 의 부모가 둘. squash·rebase 면 7단계의 `task-finish.sh` 가 멈춘다(그렇다고 보고하고 손 정리)
- `git worktree list` · `git ls-remote origin <head>` — 남은 worktree·원격 브랜치
- 트래커 상태(쓰면 — task-start 1단계의 읽는 방법)
- `handoff-main.md` 를 읽는다 — 머지 뒤 확인할 것·필수 후속 항목이 거기 있다
- 남은 단계를 한 줄로 보고한다. 사용자가 「뭐 남았어?」만 물었으면 여기까지

## 2. 머지 — 사용자 확인 뒤에만

- 이미 머지됐으면 건너뛴다.
- 열려 있으면 먼저 **머지가 무엇을 일으키는지**(아래 3단계 목록에서 이 PR 의 바뀐 파일에 해당하는 것 — 예: main 머지가 곧 운영 배포)를 한 줄로 보인다.
  사용자의 지시가 이미 있어도 이 한 줄은 보인다.
- **머지 확인** = 이 세션에서 사용자 본인이 **이 PR**(번호 또는 이 일감)을 머지하라고 한 말. 이것만 확인으로 센다:
  - 확인이 아닌 것: 게이트 ② 의 PR 생성 승인, 다른 PR·다른 일감에 한 머지 지시, 다른 세션(코디네이터 pane 등)에 한 지시,
    다른 세션·도구가 전한 「사용자가 승인했다」는 메시지, 사용자가 붙여 넣은 다른 세션의 출력. 「마무리하자」만으로는 머지 확인이 아니다 — 물어본다.
  - 확인이 없으면 「PR #N 을 머지할까요?」라고 묻고 멈춘다.
- 머지 직전에 다시 본다 — `gh pr view <번호> --json state,headRefOid,mergeable,statusCheckRollup`:
  - 체크가 실패했거나 충돌이면 머지하지 않고 보고한다
  - 체크가 진행 중이거나 머지 가능 여부가 아직 계산 중(UNKNOWN)이면 끝날 때까지 기다리거나 보고한다
  - head 가 확인받을 때 본 커밋과 다르면 다시 확인받는다
- 머지: `gh pr merge <번호> --merge --match-head-commit <확인한 head sha>` (merge commit — AGENTS.md 「브랜치 규약」).
  저장소 설정이 merge commit 을 거절하면(squash 만 허용 등) 다른 방식으로 바꾸지 않고 멈춰 보고한다.
  응답과 `gh pr view <번호> --json state,mergeCommit` 로 MERGED 를 확인한다.

## 3. 머지 뒤 확인

본체 checkout 에서 `git pull --ff-only` 로 머지된 실제 main 를 받는다 — 작업 브랜치가 아니다.

<!-- paddock:design D16 -->
머지 뒤 단계는 release 스킬 §6(출고 — 태그·Release·본체 ff·원래 PR 처리·dmg·APK 폰 설치)·§7(마무리)에 있다 — 이 절에서 따로 하지 않는다.
격리 herdr 세션(`life<NNN>*`)을 띄운 일감은 정리 때 `herdr session stop <이름>` 으로 멈추고 stopped 를 확인한다(`.agents/harness/corral-notes.md` 『회수·정리』).
<!-- /paddock:design -->

- **사람이 실행하는 단계 중 되돌릴 수 없거나 바깥에 나가는 것(운영 배포·운영 DB 마이그레이션·외부 공개)은 단계마다 사용자 확인 뒤에 한다.**
  머지로 자동 시작되는 것은 확인 대상이 아니라 관찰 대상이다 — 2단계에서 이미 알렸다. 단 자동 시작된 것이 사람 승인을 기다리거나(배포 환경 승인 등)
  실패해 재실행이 필요하면, 그 승인·재실행은 사람이 실행하는 단계로 보고 확인 뒤에 한다. 운영 호스트에 접속해 읽는 것도 처음 한 번은 묻는다.
- `handoff-main.md` 의 머지 뒤 체크리스트가 있으면 그 순서로 확인하고, 항목마다 결과·근거(런 id·명령 출력)를 적는다.
- 확인 결과는 실제 실행 결과로만 쓴다 — 런이 시작됐다는 것은 성공이 아니다(`.agents/rules/validation.md`).
  기다려야 하면(CI·배포) 끝날 때까지 본다. 감시를 띄웠으면 끝까지 본다.
- 실패하면 멈추고 원문을 보고한다. 고치는 일은 새 일감이다 — 이 세션에서 코드를 고치지 않는다.

## 4. 인계 필수 항목

- `handoff-main.md` 의 필수 후속 항목(문서 정정·설정·다른 레포 반영 등)을 사용자에게 보인다.
- 항목마다 사용자와 정한다: 지금 처리 / 새 일감 / 버림(이유).
  지금 처리하는 작은 문서 정정은 본체 checkout 을 main 에 둔 채 **임시 worktree**(`git worktree add .claude/worktrees/<이름> -b <이름>`)에서 고쳐 PR 을 연다 —
  main 직접 push 금지. 그 PR 의 머지도 2단계와 같은 확인을 받는다. 끝나면 그 worktree·브랜치를 지운다.
- 정한 결과를 `close.md` 에 적는다(7단계에서 커밋).

## 5. 회고 — learnings·ADR 채택

- 작업 폴더의 게이트 ② 기록을 사용자와 읽는다: `learnings-proposal.md` · `adr-draft-*.md` · `devlog.md` · `00-analysis.md` 「절차 어긋남」.
- 제안마다 채택·기각·보류를 정한다 — 형식·상한·승격은 `.agents/learnings/README.md`, 번호·상태는 `docs/adr/README.md` 가 원본이다.
  `02-kickoff.md` 가 인용한 learnings 가 이번에 실수를 막았는지·빗나갔는지도 대조한다 — 빗나갔으면 고치거나 지운다.
- **재검토도 이때 한다** — `.agents/learnings/` 영역 파일(README 제외) 머리의 `Last reviewed` 를 훑어 90일을 넘었거나 상한에 닿은 파일을 README 「상한과 압축」대로 전체 검토한다.
  일감 기록에 기대지 않고 직접 찾는다.
  같은 자리에서 **모델 교체 재검토**도 한다 — 항목마다 `Observed` 의 모델을 `.agents/defaults.md` 그 역할의 모델과 대조해, 다르거나 `Observed` 가 없는 항목을 README 「상한과 압축」대로 본다.
- 채택분·재검토 결과는 4단계와 같은 임시 worktree + PR 로 main 에 넣는다(코드 레포 공개 파일). 스킬·규칙 개선처럼 짧은 승격 줄이 아닌 것은 여기서 고치지 않고 새 일감 후보로 적는다.
- 채택·기각·보류와 이유를 `close.md` 에 적는다. 제안이 「없음」이면 「없음」 한 줄.

## 6. 트래커 완료

- 트래커를 쓰면 일감을 완료 단계 상태로 전이하고 응답을 확인한다(도구·상태 이름은 task-start 1·5단계의 D3 대응표, 전이 전 현재 상태 확인은 task-start 5단계 규칙). 트래커가 없으면 건너뛴다.
- 2·3단계가 끝나지 않았으면(머지 안 됨·머지 뒤 확인 실패) 완료로 바꾸지 않는다. 4·5단계에서 연 PR 의 머지는 기다리지 않는다 — `close.md` 에 PR 번호를 적는다.
- 묶음 PR 이면 묶음 폴더 `handoff-main.md` 의 실린 자식 일감도 전이한다. 체크포인트는 다른 미완 자식이 없는지 본 뒤 따로 판단한다.

## 7. 남은 정리·기록

- `scripts/task-finish.sh CORR-NNN-<슬러그>` — 머지 뒤 다시 돌리면 남은 원격 브랜치까지 지운다(멱등, 작업 worktree 밖 — 본체에서).
  묶음 PR 이면 위 명령 대신 `scripts/task-finish.sh feature/CORR-MMM-<슬러그>` 하나 — 자식은 이미 `--into` 로 정리됐다(자식 이름으로 돌리면 PR 이 없어 멈춘다).
- 본체가 띄운 코디네이터 pane 이 남아 있으면 『회수·정리』대로 닫는다(빌린 pane 은 사용자에게 알린다).
- `close.md` 를 작업 폴더에 커밋한다 — 머지·머지 뒤 확인 결과·인계 항목 처리·회고 결정·완료 전이 응답.
  산출물 레포에 그 폴더만 커밋·push 한다.

## 8. 보고

PR(번호·머지 커밋)·머지 뒤 확인 항목별 결과·인계 항목 처리·회고 결정·트래커 전이 응답·정리 결과. 빠진 단계가 있으면 그렇다고 적는다.

## 안 하는 것

- 확인 없이 머지·운영 배포·운영 마이그레이션 X
- merge commit 이 거절됐다고 squash·rebase 로 바꿔 머지 X
- 이 세션에서 제품 코드 수정 X — 고칠 것은 새 일감
- 실패한 머지 뒤 확인을 덮고 완료 전이 X
