# harness learnings

Last reviewed: 2026-12-07

## 감독 기동의 120초 `outcome_unknown` 은 도구마다 뜻이 다르다

- **Scope:** `.agents/harness/corral/` 『감독 워커 기동』·『세션 기동』 — codex·grok
- **Learning:** codex: corral 이 만드는 argv 에 `-c check_for_update_on_startup=false` 가 없어, 업데이트 안내가 뜨는 버전 간격에서는 모델과 무관하게 기동이 주입 미확정으로 멈춘다 — 띄우기 전에 이 가능성을 본다. grok: CLI 로컬 마감으로 `outcome_unknown` 이 나와도 본문은 들어갔을 수 있다 — 다시 넣지 말고 `dispatch-show --task` 의 heartbeat 와 화면으로 확인한 뒤 완료 보고를 기다린다.
- **Evidence:** LIFE-713 — codex 안내 화면 아래 감독 기동 3회가 멈췄다. LIFE-797·813·852 — grok 6회가 같은 모양이었고 6회 다 본문이 도착했다(원인은 가르지 못했다).
- **Disposition:** corral 매핑 『감독 워커 기동』 「상황 → 행동」 — 별도 일감 후보(codex 기동 `-c`, grok 배달 확인).

## Claude 코디의 독립 재실행은 셸 해석기 스크립트가 막힌다

- **Scope:** task-coordinate §5·§6, Claude 코디의 독립 재실행
- **Learning:** 문서에서 뽑은 블록을 셸 해석기에 넘기는 스크립트는 Claude Code 안전 검사가 막는다. 우회하지 않고 그 칸을 공백으로 두며, 문서 일감이면 처음부터 리뷰어 일감에 블록 실행을 넣는다.
- **Evidence:** LIFE-719 — 코디 재실행이 두 번 막혔고 리뷰어의 sandbox 실행이 독립 근거가 됐다.
- **Disposition:** task-coordinate §5 리뷰 일감 명세 — 다시 나면.

## 리뷰어 일감 명세에 완료 보고를 명시한다

- **Scope:** task-coordinate §5 리뷰 명세, corral 『감독 워커 기동』으로 띄운 리뷰어
- **Learning:** 감독 워커로 띄운 리뷰어는 보고서 파일만 쓰고 끝날 수 있다 — 『완료 감지』가 공백이 된다. 리뷰 명세 끝에 「끝나면 반드시 완료 보고」를 적는다.
- **Evidence:** LIFE-724 — 첫 리뷰어가 보고 없이 끝났고, 명세에 적은 뒤 세 라운드는 모두 보고가 왔다.
- **Disposition:** task-coordinate §5 리뷰 기동 줄 또는 `.agents/agents/reviewer.md` — 다시 나면.

## 공유 프로필의 대기는 소켓 주인 재기동을 견디게 돈다

- **Scope:** corral 매핑 『완료 감지』 — `orchestration check --block`
- **Learning:** 같은 프로필의 다른 일감이 설치본을 재기동하면 소켓 주인이 바뀌어 긴 `check --block` 이 `outcome_unknown` 으로 끝난다. ack 없는 대기는 다시 불러도 안전하니 짧은 재연결 루프로 감싸고, 끊김을 손실·워커 이상으로 읽지 않는다. ack 만 하는 대기에도 `--types` 를 붙인다. ack 안 한 지난 배달은 `--types` 에 맞는 메시지가 하나라도 있을 때만 다시 온다(`deliveryReplayed`). heartbeat 뿐인 지난 배달은 `--types worker_done,escalation,question` 대기를 깨우지 않으므로 `--ack <id> --peek` 로 넘길 필요가 없다 — 맞는 메시지가 오면 그 배달은 거둬져(메시지는 미배달로 되돌아감) 새 배달이 열리고, 거둔 배달 id 의 `--ack` 는 `delivery_stale` 이다(CORR-21). 그래서 미확인 묶음을 처리하는 동안 같은 Run 에 다른 `--types` 로 check 하지 않는다 — 그 묶음에 맞는 것이 없고 맞는 미배달이 있으면 그 묶음이 거둬져 옛 id 의 `--ack` 는 `delivery_stale`, 메시지는 새 묶음으로 다시 온다. `rpc.sock` 만 사라져 `runtime_unavailable` 이 오래 가면 워커는 보고를 재시도 스크립트로 남기고 코디가 복구 뒤 한 번 돌린다 — 재기동으로 고치지 않는다.
- **Evidence:** LIFE-626 — 병렬 재기동마다 대기가 끊겼고 `--types` 없는 ack 가 heartbeat 배치를 열었다. LIFE-754 — 재시도 110회 소켓 없음, 복구 뒤 전송. LIFE-861 — 재설치 뒤 heartbeat 재배달에 대기가 바로 끝났다.
- **Disposition:** `.agents/harness/corral/` 『완료 감지』 복구 절.

## 설치본 관문의 「쓰기 0」 은 main 쪽 trace 와 양성 대조로

- **Scope:** 설치본을 CDP 로 관측하는 네이티브 관문(실제 외부 연결 위, 읽기 전용 조건)
- **Learning:** contextBridge 로 노출된 렌더러 API 는 얼어 있어 렌더러 쪽 쓰기 가드를 걸 수 없다. main 쪽 IPC trace 로 사후 검출하고 양성 대조(읽기 응답 ≥ 1, 보낸 요청 id 전부가 trace 에 있음)를 붙인다. trace 를 거치지 않는 IPC 는 판정표에 공백으로 둔다. 파일·ref 해시로 보는 쓰기 0 관문은 관문 안의 모든 git 호출(오라클 포함)에 `--no-optional-locks` 를 붙인다 — 오라클 `git status` 가 index 를 고쳐 써서 제품 탓으로 깨진다.
- **Evidence:** LIFE-711 — 가드 불가로 멈췄다가 trace 검출로 통과. LIFE-830 — 오라클 git 이 해시를 바꿨다.
- **Disposition:** `.agents/harness/corral-notes.md` 설치본 관문 절 또는 validation.md 네이티브 관문 줄.

## TUI 선택 프롬프트는 선택 상태를 다시 읽은 뒤 Enter 를 보낸다

- **Scope:** 하네스·워커가 에이전트 TUI 를 키 입력으로 넘기는 자리(신뢰·업데이트 프롬프트)
- **Learning:** 입력 준비 전에 보낸 이동 키는 사라지고 Enter 가 기본값을 고른다. 선택 표시가 원하는 항목에 있는지 화면에서 읽은 다음에만 Enter 를 보낸다.
- **Evidence:** LIFE-710 — 신뢰 프롬프트의 ↓ 가 유실돼 기본 「No, exit」 로 pane 이 꺼졌다.
- **Disposition:** 같은 실수가 다시 나오면 harness 매핑의 『준비 대기』 주의사항.

## 손 넘김 명령 블록은 실제 값으로 비파괴 부분을 먼저 친다

- **Scope:** 사용자 손 넘김 절차, task-coordinate §5 최종 관문
- **Learning:** 사용자가 붙여 넣을 블록은 문법 검사·스텁으로 끝내지 않고, 실제 값을 채워 비파괴 부분을 코디가 먼저 친다. zsh 는 큰따옴표 안 `"$v:s…"` 를 수식자로 읽으니 변수 뒤에 콜론이 오면 `${v}` 로 쓴다.
- **Evidence:** LIFE-575 — 리뷰 네 라운드가 못 잡은 수식자 오류가 사용자 첫 실행에서 깨졌다.
- **Disposition:** task-coordinate §5 — 다시 나면.

## 공유 specs 레포의 push 거절은 fetch 뒤 다시 push 한다

- **Scope:** AGENTS.md 「쓰기와 커밋」 — 여러 일감 코디가 같은 corral-specs 를 같은 시각에 push
- **Learning:** 병렬 일감이 같은 순간 push 하면 `cannot lock ref` 로 거절된다. 자기 폴더만 커밋하므로 fetch 뒤 다시 push 하면 된다 — 거절을 커밋 실패로 읽고 다시 커밋하지 않는다.
- **Evidence:** LIFE-811 — 다른 일감 세션과 겹친 첫 push 가 거절, fetch 뒤 재push 성공.
- **Disposition:** 다시 나면 AGENTS.md 「쓰기와 커밋」 의 `index.lock` 재시도 줄 옆.

## 창을 띄우는 하네스는 재실행 목록에서 id 정확 일치로만 고른다

- **Scope:** 최종 관문·회귀 재실행, GUI 창을 띄우는 시험 하네스
- **Learning:** 회귀를 다시 돌릴 때 행 id 를 패턴(접두·정규식)으로 고르면 이름이 겹치는 창 회차까지 잡혀 손 떼기 없이 창이 뜬다. 재실행은 id 정확 일치 목록으로 하고, 창을 띄우는 하네스는 목록에서 명시적으로 빼며, 하네스 머리에 「손 떼기 답 없이 실행 금지」 를 적는다. 명세의 「창 없음」 문장만으로는 막히지 않는다.
- **Evidence:** LIFE-870 — 접두 패턴이 다른 기준 항목의 창 회차 3개를 잡았다(입력 혼입은 없었으나 사용자 확인이 필요했다).
- **Disposition:** 다시 나면 task-coordinate references/implementation.md 의 관문 재실행 줄.

## 폰 통로를 dev 앱으로 볼 때는 노출 층을 먼저 본다

- **Scope:** corral-notes 「dev 실행 관문」, 모바일 서버(`main/mobile/**`)를 바꾼 일감의 01-criteria
- **Learning:** 설치본이 tailnet 노출 포트를 쥐고 있으면 dev 앱의 모바일 서버는 노출이 남의 것이라 loopback 클라이언트 인증도 거절한다. 시험 기기 회차는 기준 동결 전에 연결 한 번을 실제로 쳐 보고, 필요하면 노출 층만 가짜로 바꾼 블록 사본(셸·PATH·provider 그대로)을 기준에 적는다.
- **Evidence:** LIFE-855 — 분석은 「loopback 으로 닿는다」였고 최종 관문 직전에 인증 거절을 만났다.
- **Disposition:** 다시 나면 corral-notes 「dev 실행 관문」 「띄우기 전에 알 것」 한 줄.
