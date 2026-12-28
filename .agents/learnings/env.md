# env learnings

Last reviewed: 2026-12-29

## app 시험은 짧은 TMPDIR·node v24 를 먼저 갖춘다

- **Scope:** worktree `app/` 의 vitest 전량(빠른 확인)
- **Learning:** 소켓 시험은 `TMPDIR` 아래에 소켓을 만든다 — 기본 macOS TMPDIR 에서는 통과하지만 scratchpad·리뷰 폴더처럼 더 긴 TMPDIR 에서는 경로가 104바이트를 넘어 `listen EINVAL` 로 실패하니, 그런 셸에서는 짧은 TMPDIR 을 먼저 만든다. 셸 기본 node 가 v20 이면 무관한 시험이 `Promise.withResolvers` 부재로 실패한다 — nvm 의 v24 bin 을 PATH 앞에 둔다. 둘 다 제품 회귀처럼 보이니 실패 로그에서 먼저 찾는다. 새 worktree 에는 `node_modules` 가 없다 — 시험 전에 `npm ci`. 없이 `npx vitest` 를 치면 프로젝트와 다른 메이저 버전이 받아져 돈다. 전량 실행에서 `receipts.test.ts` 의 5초 시간 초과는 부하 흔들림일 수 있으니 단독 재실행으로 가린다.
- **Evidence:** LIFE-394(세 세션이 같은 함정), LIFE-470, LIFE-638, CORR-65.
- **Disposition:** task-coordinate 빠른 확인 줄 — 다시 나면.
- **Observed:** 2026-12-29 · 코디네이터 · claude-opus-5-5

## 텍스트 파이프라인의 판정은 로케일과 모든 단계의 종료코드에 걸린다

- **Scope:** 셸 판정 블록·검사 스크립트의 `git diff … | grep | sed | awk` 파이프라인
- **Learning:** macOS 의 sed·awk 는 UTF-8 로케일에서 비-UTF-8 바이트를 만나면 오류로 죽고, 파이프라인 종료코드는 끝 명령 것이라 「일치 0줄」 과 구별되지 않는다. 판별 문자열이 ASCII 면 `LC_ALL=C` 로 고정하고, `PIPESTATUS` 의 모든 단계를 본다(grep 만 1 을 허용).
- **Evidence:** CORR-67 — 예외 판정 블록이 비-UTF-8 diff 에서 exit 0 · 0줄(= 예외 아님)로 오판했고, git 실패만 확인한 1차 수정이 이것을 놓쳤다.
- **Disposition:** 다시 나면 `.agents/rules/coding.md` 한 줄.
- **Observed:** 2026-12-29 · 코드 리뷰 ① · claude-sonnet-5-5

## 공유 레포 정리에 `--prune-tags` 를 쓰지 않는다

- **Scope:** worktree 정리·원격 반영 명령
- **Learning:** 태그는 모든 worktree 가 같이 쓰고 reflog 도 남지 않는다 — `--prune-tags` 는 원격에 없는 로컬 전용 태그(판정 태그 등)를 한꺼번에 지운다. 브랜치 정리는 `--prune` 만, 태그는 이름을 하나씩 `git tag -d` 한다.
- **Evidence:** LIFE-574 — 로컬 판정 태그 약 55개가 사라졌다.
- **Disposition:** 다시 나면 `.agents/rules/corral.md` 「브랜치·출고」.
- **Observed:** 2026-10-08 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## macOS 의 ps·lsof 빈 결과는 맹점일 수 있다

- **Scope:** ps·lsof 로 프로세스·연결을 세는 관문
- **Learning:** `lsof` 는 unix 소켓 경로를 서버 쪽에만 보이고 클라이언트 쪽은 상대 주소만 보인다 — 클라이언트 lsof 의 경로 grep 0줄은 근거가 아니니 서버 소켓 주소와 맞추거나 제품 로그를 쓴다. 셸의 xcrun 경유 git 은 `ps` 에 인자 없이 `(git)` 로 보여 인자 정규식이 0 이 된다 — `(git)` 도 같이 센다. `--no-optional-locks` 는 index 를 갱신하지 않아 stat 이 바뀐 파일을 호출마다 새로 해시한다(1000개에 약 2.5배).
- **Evidence:** LIFE-561 C5 보류, LIFE-672.
- **Disposition:** validation.md 양성 대조 줄의 예시 — 다시 나면.
- **Observed:** 2026-10-22 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## XDG 격리는 사용자 zsh rc 를 끊는다

- **Scope:** `XDG_CONFIG_HOME` 을 바꿔 herdr·corral 을 띄우는 격리 관문·사용자 확인 인스턴스
- **Learning:** 사용자 zsh 설정 위치(ZDOTDIR)가 XDG 아래로 정해져 있으면 격리 루트의 pane 셸이 rc 없이 기본 프롬프트로 떠, 「실제 로그인 셸」 주장이 조용히 무너진다. 격리 XDG 의 zsh 폴더를 사용자 것으로 심링크하고(정리 때 링크만 지운다) 판정표에 rc 적용 여부를 적는다.
- **Evidence:** LIFE-565 — 최종 관문이 사용자 rc 없이 돌았다.
- **Disposition:** corral-notes 『세션 기동』 격리 셸 줄 — 다시 나면.
- **Observed:** 2026-10-09 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## 에이전트 셸은 zsh 다 — 관문 명령에 bash 습관을 그대로 쓰지 않는다

- **Scope:** 워커·코디가 셸 도구로 치는 관문 명령과 원자료 기록, 작업 폴더 `scripts/`, 사용자에게 넘기는 명령 블록
- **Learning:** zsh 는 변수에 담은 명령줄을 단어로 나누지 않고(명령 전체가 파일 이름이 되어 exit 127), `PIPESTATUS` 가 없어(파이프 앞 명령의 종료코드가 빈 값) 기록이 조용히 빈다. 명령은 직접 쓰거나 배열로 부르고, 종료코드는 파이프 없이 받거나 `bash -c` 안에서 받는다. 변수 바로 뒤에 글자가 붙으면 `${v}` 로 감싼다 — zsh 는 큰따옴표 안 `"$v:s…"` 를 수식자로 읽고, bash `set -u` 는 비ASCII 글자(`"$w×"`)를 이름에 붙여 unbound 로 죽는다.
- **Evidence:** CORR-22 — sync 시도 exit 127, 재모사 점검 종료코드 미기록, 판별력 점검 오보(세 번 다 같은 셸 차이). LIFE-575 — 손 넘김 블록의 수식자 오류.
- **Disposition:** 다시 나면 `.agents/rules/coding.md` 한 줄(관문 스크립트·명령 기록).
- **Observed:** 2026-12-28 · 구현 워커·코디 · claude-opus-5-5

## 사용자 설정 디렉터리 복원 관문은 소유별 범위·디렉터리 항목까지 본다

- **Scope:** 네이티브 관문의 사용자 데이터 백업·복원·대조
- **Learning:** 복원 범위를 소유별(사람 설정 = 바이트 일치, 관문 생성분 = 되돌림, 상주 주체 = 기록만)로 기준에 박는다. 상주 주체 파일도 사람 선택값(화면 선택·필터)이 있으면 바이트 백업한다. 대조는 빈 디렉터리까지 세고 심링크는 따라가지 않는다. 설정 파일은 사본 전체를 교체 전에 작업 폴더 밖에 떠 둔다.
- **Evidence:** LIFE-626·868·859.
- **Disposition:** validation.md 「원자료 보관」 사본 줄.
