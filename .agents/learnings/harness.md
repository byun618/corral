# harness learnings

Last reviewed: 2026-12-29

## 문서 블록을 꺼내 실행하는 코디 재실행

- **Scope:** task-coordinate §5·§6, 코디·리뷰어가 문서(`.agents/harness/*-notes.md` 등)의 명령 블록을 꺼내 치는 재실행
- **Learning:** 블록은 목록 안 펜스라 들여쓰여 있을 수 있다 — 끝 표지는 앞 공백을 허용해 잡고, 꺼낸 파일의 줄 수·마지막 줄을 본 뒤 친다(끝을 놓치면 다음 블록까지 실행된다). 꺼낸 블록을 셸 해석기에 넘기는 스크립트는 Claude Code 안전 검사가 막을 수 있다 — 우회하지 않고 그 칸을 공백으로 두며, 문서 일감이면 처음부터 리뷰어 일감에 블록 실행을 넣는다.
- **Evidence:** LIFE-719 — 코디 재실행이 두 번 막혔고 리뷰어의 sandbox 실행이 독립 근거가 됐다. CORR-59 — 끝 표지를 줄 첫머리 펜스로만 잡아 다음 블록까지 실행됐다(빈 값 가드가 멈춤).
- **Disposition:** 다시 나면 corral-notes 「dev 실행 관문」 머리의 블록 꺼내기 줄에 한 구절, 리뷰 쪽은 task-coordinate §5 리뷰 일감 명세.

## 리뷰어 일감 명세에 완료 보고를 명시한다

- **Scope:** task-coordinate §5 리뷰 명세, corral 『감독 워커 기동』으로 띄운 리뷰어
- **Learning:** 감독 워커로 띄운 리뷰어는 보고서 파일만 쓰고 끝날 수 있다 — 『완료 감지』가 공백이 된다. 리뷰 명세 끝에 「끝나면 반드시 완료 보고」를 적는다.
- **Evidence:** LIFE-724 — 첫 리뷰어가 보고 없이 끝났고, 명세에 적은 뒤 세 라운드는 모두 보고가 왔다.
- **Disposition:** task-coordinate §5 리뷰 기동 줄 또는 `.agents/agents/reviewer.md` — 다시 나면.

## TUI 선택 프롬프트는 선택 상태를 다시 읽은 뒤 Enter 를 보낸다

- **Scope:** 하네스·워커가 에이전트 TUI 를 키 입력으로 넘기는 자리(신뢰·업데이트 프롬프트)
- **Learning:** 입력 준비 전에 보낸 이동 키는 사라지고 Enter 가 기본값을 고른다. 선택 표시가 원하는 항목에 있는지 화면에서 읽은 다음에만 Enter 를 보낸다.
- **Evidence:** LIFE-710 — 신뢰 프롬프트의 ↓ 가 유실돼 기본 「No, exit」 로 pane 이 꺼졌다.
- **Disposition:** 같은 실수가 다시 나오면 harness 매핑의 『준비 대기』 주의사항.

## 손 넘김 명령 블록은 실제 값으로 비파괴 부분을 먼저 친다

- **Scope:** 사용자 손 넘김 절차, task-coordinate §5 최종 관문
- **Learning:** 사용자가 붙여 넣을 블록은 문법 검사·스텁으로 끝내지 않고, 실제 값을 채워 비파괴 부분을 코디가 먼저 친다(셸 차이는 env 「에이전트 셸은 zsh 다」).
- **Evidence:** LIFE-575 — 리뷰 네 라운드가 못 잡은 수식자 오류가 사용자 첫 실행에서 깨졌다.
- **Disposition:** task-coordinate §5 — 다시 나면.

## 공유 specs 레포의 push 거절은 fetch 뒤 다시 push 한다

- **Scope:** AGENTS.md 「쓰기와 커밋」 — 여러 일감 코디가 같은 corral-specs 를 같은 시각에 push
- **Learning:** 병렬 일감이 같은 순간 push 하면 `cannot lock ref` 로 거절된다. 자기 폴더만 커밋하므로 fetch 뒤 다시 push 하면 된다 — 거절을 커밋 실패로 읽고 다시 커밋하지 않는다.
- **Evidence:** LIFE-811 — 다른 일감 세션과 겹친 첫 push 가 거절, fetch 뒤 재push 성공.
- **Disposition:** 다시 나면 AGENTS.md 「쓰기와 커밋」 의 `index.lock` 재시도 줄 옆.

## 관문 재실행은 id 정확 일치로 고르고, 원자료 이름에 대상 커밋을 넣는다

- **Scope:** 최종 관문·회귀 재실행, GUI 창을 띄우는 시험 하네스, 관문 원자료 파일 이름
- **Learning:** 회귀를 다시 돌릴 때 행 id 를 패턴(접두·정규식)으로 고르면 이름이 겹치는 창 회차까지 잡혀 손 떼기 없이 창이 뜬다. 재실행은 id 정확 일치 목록으로 하고, 창을 띄우는 하네스는 목록에서 명시적으로 빼며, 하네스 머리에 「손 떼기 답 없이 실행 금지」 를 적는다. 명세의 「창 없음」 문장만으로는 막히지 않는다. 관문 원자료 파일 이름에는 대상 커밋(짧은 해시)을 넣는다 — 커밋을 가리지 않는 이름이면 대상 커밋이 바뀌어 다시 돌릴 때 앞 회차 원자료가 덮여 그 회차가 `미확정` 이 된다.
- **Evidence:** LIFE-870 — 접두 패턴이 다른 기준 항목의 창 회차 3개를 잡았다(입력 혼입은 없었으나 사용자 확인이 필요했다). CORR-50 — 대상 커밋이 바뀌며 첫 빌드 로그가 덮여 한 항목의 총 회차가 미확정이 됐다.
- **Disposition:** 다시 나면 task-coordinate references/implementation.md 의 관문 재실행 줄과 최종 관문 일감 명세.

## 동시에 도는 코디의 Run 바인딩은 서로 덮는다 — 쓸 때마다 조회한다

- **Scope:** 『제어 문맥 격리』 — 한 corral 프로필에서 코디 여럿이 `run-create`·`run-use` 할 때
- **Learning:** 바인딩은 프로필 단위라 다른 코디의 `run-create` 가 내 바인딩을 몇 분 만에 가져간다(워커 `ask` 가 바인딩을 따라가는 문제는 corral-notes 『질의응답』). 「끝나면 복원」 도 그 사이 바뀐 값을 덮을 수 있다 — 복원 전에 현재 바인딩과 Run 목록을 조회해 내 Run 이 아직 바인딩돼 있을 때만 되돌린다.
- **Evidence:** CORR-53 — 만든 지 2분 만에 다른 코디가 바인딩을 가져갔고, 그 뒤 또 다른 코디가 옛 Run 으로 되돌렸다(질문이 없어 피해 없음).
- **Disposition:** `.agents/harness/corral/isolation.md` 는 paddock 고정 — paddock 되돌려 보낼 후보(PADD 스페이스 일감).
- **Observed:** 2026-12-28 · 코디 · claude-opus-5-5

## 명령줄로 프로세스를 고를 때는 `ps -ww` 원문으로 맞추고 자른 뒤에 맞추지 않는다

- **Scope:** `ps` 출력으로 대상 PID 를 고르는 관측·하네스 스크립트
- **Learning:** 관측용으로 명령줄을 `cut -c` 로 자른 출력에서 대상을 찾으면 긴 경로(.app 안 Helper 등)의 꼬리가 잘려 못 찾는다. 고르기는 `ps -axwwo` 원문에서 하고, 자르기는 보여 줄 때만 한다.
- **Evidence:** CORR-66 — 관측 함수가 240자로 잘라 `Electron Helper (Renderer)` 를 못 찾아, 렌더러를 멈추지 않은 채 돈 무효 회차가 나왔다.
- **Disposition:** 다시 나면 `.agents/rules/coding.md` 한 줄.
- **Observed:** 2026-12-29 · 구현 워커 · claude-opus-5-5
