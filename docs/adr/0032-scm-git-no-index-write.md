---
status: accepted
date: 2026-12-22
decision-makers: 사용자(게이트 ⓪ 승인 — 기존 base 호출 포함) · 코디네이터(거르기 방법 — 사용자 위임) · 사용자(v0.12.0 출고 회고 채택 — 자율 진행 위임)
---

# 소스 제어 회차의 git 은 인덱스를 쓰지 않고, 그 대가인 가짜 수정 행은 작업 트리 내용 해시로 거른다

## Context and Problem Statement

소스 제어 줄 수(CORR-43)는 허브 회차마다 `git diff --numstat` 을 더 부른다. `--no-optional-locks` 는 `git status` 의 인덱스 쓰기만 막고, `git diff` 의 자동 갱신(stat 이 안 맞는 항목을 다시 해시해 인덱스를 고쳐 씀)은 막지 않는다. 그래서 기존 base 대비 `--raw` 호출도 회차마다 인덱스를 다시 썼다. 그 결과 `index.lock` 경합이 생기고, 감시가 인덱스 변경을 다시 회차로 부를 수 있었다. 회차가 인덱스를 쓰지 않게 하면서 목록은 예전과 같게 둘 방법이 필요했다.

## Decision Drivers

* 보기만으로 사용자 git 상태(인덱스)가 바뀌면 안 된다 — ADR-0023 의 「쓰기 0」 전제
* base 대비 목록은 예전 결과와 같아야 한다(stat 만 바뀐 파일·내용을 되돌린 파일은 행 없음)
* 보통 회차(stat 이 맞는 트리)에는 git 호출을 더하지 않는다
* `GitRun` 에 환경변수·임시 파일 관리를 새로 열지 않는다

## Considered Options

* 인덱스 갱신을 그대로 둔다(이전 동작)
* `-c diff.autoRefreshIndex=false` + 작업 트리 내용 해시로 가짜 행 거르기
* 인덱스 사본(`GIT_INDEX_FILE`)에서 갱신하는 diff
* `diff.autoRefreshIndex=false` + status 가드와 인덱스 해시(`ls-files -s`)로 거르기

## Decision Outcome

Chosen option: "`diff.autoRefreshIndex=false` + 작업 트리 내용 해시로 거르기", because 인덱스와 `.git` 에 아무것도 쓰지 않으면서 base 빌드와 같은 목록을 내고, 보통 회차 비용이 0 이다.

동작은 아래와 같다.

- **후보:** git 은 자동 갱신을 끄면 stat 불일치 거르기도 같이 끈다. 그래서 `--raw` 에 작업 트리 쪽 해시가 0 인 `M` 줄이 내용 비교 없이 나온다. 이 줄 가운데 모드가 같고 하위 모듈이 아닌 것만 후보로 둔다.
- **해시:** 파일은 `git hash-object -- <경로>…`(200 경로씩, `-w` 없음 — 객체를 쓰지 않는다)로 해시한다. 심볼릭 링크는 `readlink` 문자열을 저장소 해시 방식(SHA-1/SHA-256)의 blob 으로 해시한다.
- **거르기:** 해시가 base 쪽 전체 해시(`--no-abbrev`)와 같으면 그 줄을 뺀다.
- **실패 시:** 보조 git 이 실패하면 거르지 않은 목록을 싣고 로그 한 줄을 남긴다.

### Consequences

* Good, because 회차가 인덱스를 쓰지 않는다. 줄 수 numstat 과 base `--raw` 모두 해당하고, 시험은 인덱스 inode·mtime 불변으로 본다.
* Good, because 목록은 인덱스 사본에서 갱신한 base 빌드 결과와 같다. touch·같은 내용 저장·손으로 되돌림·스테이지 뒤 되돌림·링크 touch 장면을 시험이 고정한다.
* Bad, because stat 만 바뀐 파일이 많으면, 사용자 git 이 인덱스를 고칠 때까지 회차마다 그 파일들을 다시 해시한다. 측정은 3 000 파일 touch 에서 수십~수백 ms 였고, 목록 push 는 막지 않는다.
* Bad, because diff 와 hash-object 사이에 파일이 바뀌는 좁은 창이 있다. 그때 빠진 줄은 그 변경이 부르는 다음 회차에 다시 나온다.

### Confirmation

* `scm-base.stat.test.ts` — 실제 git, 일반·linked worktree. 목록이 인덱스 사본 갱신 결과와 같은지, 인덱스가 불변인지 본다.
* `explorer-hub.index.test.ts` — 허브 전체 경로의 인덱스 불변(양성 대조 포함).
* `scmBaseDiffArgs` argv 고정 시험.

## Pros and Cons of the Options

### 인덱스 갱신을 그대로 둔다

* Good, because 코드가 가장 단순하고, stat 을 고쳐 두므로 다음 회차가 빠르다
* Bad, because 보기만으로 인덱스가 바뀐다. 사용자 git 과 `index.lock` 경합이 생기고, 감시가 회차를 다시 부른다

### 인덱스 사본에서 갱신

* Good, because git 의 거르기를 그대로 쓴다(실측으로 성립)
* Bad, because 회차마다 인덱스를 복사한다(큰 인덱스 비용). split index 는 사본 재기록 때 `$GIT_DIR` 에 새 shared index 를 쓸 수 있다. `GitRun` 에 환경변수 칸과 임시 파일 정리도 새로 필요하다

### status 가드 + 인덱스 해시

* Good, because 후보가 없으면 git 추가가 0 이고, `ls-files` 는 읽기만 한다
* Bad, because 내용을 base 로 되돌렸는데 인덱스와 다른 장면(손으로 되돌림·스테이지 뒤 되돌림)을 status 가 「변경」으로 봐서 가짜 행이 남는다(CORR-43 r3 에서 두 리뷰어가 재현)

## More Information

* CORR-43 — 줄 수 칩. 게이트 ⓪ 에서 기존 base 호출도 같이 고치기로 했다.
* ADR-0023 — Consequences 의 「`--no-optional-locks` 로 쓰기 0」 은 `git diff` 의 자동 갱신에는 맞지 않았다. 이 ADR 이 그 줄을 보충한다.
* 다시 볼 조건: git 이 diff 의 stat 거르기를 갱신 설정과 분리하면 거르기 코드를 뺄 수 있다. 회차 비용이 체감되는 보고가 오면 인덱스 사본 방식과 다시 견준다.
