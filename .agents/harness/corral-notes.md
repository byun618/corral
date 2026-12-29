# corral 매핑 보충 — 이 프로젝트에서 확인한 도구 동작과 설치본 관문

paddock 매핑(`.agents/harness/corral/`)에 없는 것만 둔다. 매핑 파일은 paddock 고정이라 고치지 않고 여기에 적는다 —
옛 `.agents/harness/corral.md` 에서 원문 그대로 옮겼다(2026-11-24 adopt). 도구 일반 동작으로 굳으면 paddock 에 되돌려 보낸다.

## 『전제 점검』·응답 필드

| 보고가 오래된 시도에서 온 게 아니다 | **증명** | 워커 보고는 `--task-id`·`--dispatch-id` + pane 신원(`HERDR_PANE_ID`·`HERDR_SESSION`)으로 검사된다. 다른 pane = `sender_mismatch`, 사라진 pane·교체된 시도 = `stale_dispatch`, 두 번째 완료 보고 = `illegal_transition`, 정산·중단·회수된 시도 = `capability_revoked`. **거절은 아무것도 저장하지 않는다**. `←`·`/bg` 로 옮긴 claude 워커는 pane 신원 대신 세션 사슬(`CLAUDE_CODE_SESSION_ID` 가 그 Dispatch 의 민팅 세션이거나 `continued-in` 대상)로 받는다(답의 `proof: session_chain`, LIFE-796). 대화가 없던 pane 을 `←` 로 보낸 경우는 민팅 기록이 없어 `continued-in` 이 없다 — 그때만 Claude 세션 레지스트리의 `parkedJobId` 한 hop 으로 bg 세션을 사슬에 넣는다(LIFE-797, 아래 『감독 워커 기동』 agent view 줄). **사슬 증명은 호출자가 싣는 세션 id 다 — 혼동 방지이지 인증이 아니다**(`sessionVerified: false`). 한계: claude 시도만 · bg 안 `/clear` 뒤는 사슬이 끊겨 `sender_mismatch` · pane 생존 관측은 그대로(사라진 pane 은 `stale_dispatch`) |
| 세션이 백그라운드로 옮겨 간 뒤의 기록 (claude, LIFE-771) | `…agent.sessionRecord.path`·`terminal prompt` → `result.record.path` 는 **이어 가기 규칙이 마지막으로 닿은 파일**(`continued-in` 을 따라간 끝 — 보통 지금 자라는 파일이지만 hop 상한 8(대화 없이 `←` 로 park 된 pane 은 레지스트리 hop 1 을 더해 9 — LIFE-797)·되살아난 원본·증명 못 한 다음 hop 에서는 아닐 수 있다), `…agent.sessionRecord.continuedIn` 은 거쳐 간 세션 id 들(안 옮겼으면 `[]`. 대화 없이 `←` 로 park 된 pane 은 레지스트리 hop 의 bg 세션 id 가 첫 칸 — LIFE-797), `…agent.sessionId` 는 **민팅한 id 그대로**(pane 정체) — 옮겨 간 뒤 기록을 볼 때 sessionId 로 경로를 짓지 말고 이 경로를 읽는다 |

- **CLI 는 소켓 클라이언트다** — `corral` 명령은 소켓을 쥔 런타임(앱 또는 `serve`)이 기동 때 실은 번들로 돈다. 레포를 다시 빌드한 뒤 검증하려면
  먼저 `corral status --json` 의 런타임 pid·mode 를 보고 그 pid 가 새 번들 뒤에 떴는지 확인한다 — 아니면 그 런타임을 다시 띄우고 바뀐 인스턴스를 기록한다.
  GUI(`corral open`)와 headless `serve` 는 같은 소켓을 두고 경쟁해, serve 가 살아 있으면 그쪽이 서빙한다. 소켓 주인을 확인하지 않은 부정 결과는 근거가 아니다 (LIFE-394).

## 『세션 기동』

- **`terminal create` 의 `outcome_unknown` 은 미생성이 아니다** — 기본 대기 예산 안에 답이 없어도 pane 이 늦게 생길 수 있고, 그 pane 에는 에이전트 없이 셸만 남아 있을 수 있다. 다시 만들기 전에 `terminal list` 로 늦게 생긴 pane 을 찾는다 — 에이전트가 살아 있으면 그 handle 을 재사용하고(매핑 `session-start.md` 「타임아웃·빈 결과」), 셸만이면 `terminal close` 로 닫은 뒤 새로 만든다. 처음부터 `--timeout-ms 120000` 을 준다. `terminal create` 를 쓰는 기동 전부가 대상이다 — 『세션 기동』(task-start 4단계의 코디 기동·외부 서치 도구 기동)과 codex 2단 기동(`supervised-worker.md`) (LIFE-593).
- **격리 시험 pane 의 셸**: 시험용 셸 pane 은 `/bin/sh` 로 띄운다 — 사용자 zsh 의 oh-my-zsh 업데이트 질문이 명령 첫 글자를 먹는다. 코디·워커 기동은 해당 없음 (LIFE-769·771·772·787).

## 『본문 주입』

  `prompt_already_delivered` 는 라운드를 넘겨 같은 답(「진행」·「허용함」)을 다시 넣을 때도 난다 — 라운드·시각을 본문에 넣어 다르게 쓴다(LIFE-746).
- **agent view(LIFE-787)**: Claude pane 이 agent view(빈 프롬프트에서 `←`)면 `agent_view`(효과 없음, `not_started`)로 거절된다 —
  거기 넣으면 새 bg 세션이 생긴다. 사람이 그 pane 에서 `esc` 로 대화로 돌아온 뒤 **같은 `--request-id`** 로 다시 넣는다.
  판정 화면을 읽을 때 입력이 500ms 조용하지 않았거나(기다려 최대 6번 다시 읽음) 판정 뒤 사람 입력이 끼면 `input_changed`(효과 없음) — pane 을 보고 같은 방법으로 다시 넣는다.
  남는 한계: 500ms 는 폰 경로와 같은 상수라 한계도 같다 — 키의 에코가 그보다 늦게 화면에 오면 일반 화면으로 읽혀 걸러지지 않는다. 코디는 사용자·코디 pane 에서 `←` 를 누르지 않는다.

- **긴 글은 제출을 따로 확인한다** — `terminal send --stdin --enter` 로 수 KB 글을 Claude 세션에 넣으면 TUI 가 붙여넣기로 받아 Enter 까지 입력창에 남길 수 있다
  (`completed` 는 제출이 아니다). 화면이나 그 세션 기록으로 제출을 보고, 안 됐으면 CR 한 바이트(`--text $'\r'`)를 따로 보낸다 (2026-12-17 관측).

## 『감독 워커 기동』

- **agent view(LIFE-787)**: 워커 pane 이 Claude agent view 면 `worker-start` 가 리드 줄을 치기 **전에** 거절한다 — `incomplete`·`stage: dispatch_input`·
  `stages.input.error: agent_view`, pane 에는 아무것도 쓰지 않는다. 사람이 그 pane 에서 `esc` 로 대화로 돌아온 뒤 **같은 Task 에**
  `corral orchestration worker-start --task <t> --terminal <handle>` 을 다시 부르면 같은 Dispatch 로 재개된다(`launch: resumed`). 재개 중 본문 단계에서 걸려도 같다.
  아직 대화 기록이 없는 pane(민팅 세션 파일 없음)은 `←` 가 세션을 데몬의 bg 세션으로 park 하고, `esc` 뒤 본문은 그 bg 세션 파일에 들어간다(관측 Claude Code 2.1.296).
  corral 은 민팅 파일이 **없을 때만** Claude 세션 레지스트리(`~/.claude/sessions/<pid>.json`, 문서화되지 않은 내부 형식)를 한 hop 따라간다 — 민팅 id 의 대화형 항목 하나의
  `parkedJobId` → 그 job 의 `kind: "bg"` 항목 하나의 `sessionId`(job id 로 시작하는 세션 id 꼴) → 그 파일(LIFE-797). 파일을 찾는 곳은 둘이 다르다:
  - **배달 hop**(`terminal prompt`·`terminal show`·`orchestration worker-start` 입력 판정): pane cwd 로 정한 민팅 파일의 폴더 하나 — 그 폴더에 민팅 파일이 없고 bg 파일이 있어야 한다.
  - **보고자 hop**(`orchestration send`·`orchestration ask` 의 `proof: session_chain`): pane 없이 Dispatch 의 민팅 id 만 있어서 모든 project 폴더를 본다 — 민팅 id 파일이 어느 폴더에도 없고(못 읽는 폴더가 하나라도 있으면 hop 없음) bg 세션 파일이 정확히 한 폴더에 있어야 한다.
  - 비대칭은 양방향이다: bg 파일이 pane 폴더가 아닌 다른 project 폴더 하나에만 있으면 보고자 hop 만 서고, 민팅 id 파일이 다른 project 폴더에만 있고 bg 파일이 pane 폴더에 있으면 배달 hop 만 선다(보고자 쪽은 민팅 id 를 모든 폴더에서 0개로 본다).
  hop 뒤에는 `continued-in` 규칙이 그 bg 파일에서 다시 최대 8 hop 따라가므로 사슬은 민팅 뒤로 최대 1 + 8 = 9 세션이다.
  격리 실측 스모크 1회(2026-11-18, 2.1.296 Haiku 5.5 low — `corral-specs/LIFE-797-empty-pane-outcome/raw/claude/smoke1/`)에서 재개가 `ready`·`confirmed`·matchCount 1(`agent.sessionRecord.continuedIn` 첫 칸 = bg 세션 id)이고
  그 워커의 `worker_done` 이 `proof: session_chain` 으로 수락됐다 — 판정 회차(3회)는 최종 관문 몫이다. **남는 한계**: hop 의 어느 고리든 없거나·둘 이상이거나·모양이 다르면 hop 없음 — 이 일감 전과 같은 답
  (`incomplete`·`dispatch_input_unconfirmed`·`unavailableReason: not_found`, 예산을 다 쓰고 돌아옴 · 워커 보고 `sender_mismatch`)이다. 레지스트리 항목 하나라도 못 읽으면(쓰는 중 포함) 그 순간 hop 이 없고, 깨진 `.json` 항목이 영구히 남아 있으면 그동안 모든 빈 pane park 의 hop 이 없다(건너뛰면 무관한 항목이 아니라 같은 pane 항목을 숨길 수 있어 fail-closed 를 택했다).
  이 hop 은 runtime 판정(`terminal prompt`·`terminal show`·`orchestration worker-start`·보고자)만 따른다 — 채팅 뷰·폰 입력은 따르지 않는다(빈 pane park 뒤에도 민팅 경로를 본다). 민팅 파일은 있으나 대화가 빈 채로 park 된 경우(민팅 파일에 메타 줄만, `continued-in` 없음)는 확인하지 않았다 — 그때는 민팅 파일이 있으므로 hop 을 쓰지 않는다.
  형식은 Claude Code 2.1.296 에서 관측한 것뿐이다 — 더 새 버전(2.1.325 cwd 변경·2.1.326 빈 대화 `←` 뒤 Ctrl+C·Ctrl+D 두 번·`/exit` 로 세션 종료)의 park 동작은 확인하지 않았다.
  빈 idle bg 세션은 데몬이 약 5분 뒤 정리한다(v2.1.141 changelog 출처, 2.1.296 에서 관측하지 않음) — 그 뒤에는 hop 이 사라질 수 있다. agent view 에서 다른 행에 붙은 pane·bg 안 `/clear` 뒤는 다루지 않는다.
  그 답이 오면 `dispatch-show` 와 pane 을 먼저 보고 다시 넣지 않는다.
- **런타임 인스턴스가 바뀌었을 때**: 공유 설치본이 재기동돼 보존한 워커 pane 재사용이 `agent_not_found`, `worker-stop` 이 `identity_unproven` 이면
  `worker-abandon` → pane 정체(paneId·화면) 확인 후 `terminal close` → 새 세션에 이전 worklog·DONE·runs 를 읽게 하는 인계 문단으로 넘긴다(LIFE-754).
- **grok 감독 기동의 120초 `outcome_unknown` 은 미배달이 아닐 수 있다** — CLI 로컬 마감으로 `outcome_unknown` 이 나와도 본문은 들어갔을 수 있다. 다시 넣지 말고 `dispatch-show --task` 의 heartbeat 와 화면으로 확인한 뒤 완료 보고를 기다린다 — 16회 이상 겪었고 본 회차는 모두 본문이 도착했다(원인은 가르지 못했다). codex 의 같은 모양은 아래 「provider CLI」 절 codex 업데이트 안내 줄 (LIFE-797·813·852·CORR-46·17·22·53·64).

## 『질의응답』

- **공유 프로필에 Run 이 둘 이상이면 워커의 `ask` 를 쓰지 않는다** — 바인딩은 한쪽 Run 만 가리킨다. 워커는 `send --run <Run>` 의 escalation 으로 묻고, 코디는 `check` 로 받아
  답을 『본문 주입』(`terminal prompt --terminal <워커 handle> --wait accepted`)으로 넣는다 — `orchestration reply --id <escalation>` 은 `not_a_question` 으로 거절된다. 바인딩을 만들었으면 직후 원래 Run 으로 되돌린다.
  Run 이 하나뿐이면 `ask`·`reply` 가 정본이다(LIFE-716·717·867).

## 『완료 감지』

- **대기 루프**: 위 명령 그대로(`--block`·`--types`·`--timeout-ms` 상한 600000 안) 돌리고, 빈 결과가 너무 빨리 오거나 `ok:false` 면 루프를 멈추고 원인을 본다. 셸 `&` 가 아니라 도구의 백그라운드 실행으로 띄운다 (LIFE-769·787·795).
- **공유 프로필의 대기는 소켓 주인 재기동을 견디게 돈다** — 같은 프로필의 다른 일감이 설치본을 재기동하면 소켓 주인이 바뀌어 긴 `check --block` 이 `outcome_unknown` 으로 끝나고, 주인이 그대로여도 긴 대기(540000ms 이상)가 `request_cancelled` 로 끝날 수 있다(원인 미확인 — 호출자 예산이 짧아 끊기는 경우는 매핑 공통부 `--timeout-ms` 줄). ack 없는 대기는 다시 불러도 안전하니 짧은 재연결 루프로 감싸고(`--peek` 로 대기 메시지 0 을 본 뒤 같은 루프로), 끊김을 손실·워커 이상으로 읽지 않는다.
  ack 만 하는 대기에도 `--types` 를 붙인다. ack 안 한 지난 배달은 `--types` 에 맞는 메시지가 하나라도 있을 때만 다시 온다(`deliveryReplayed`) — heartbeat 뿐인 지난 배달은 `--types worker_done,escalation,question` 대기를 깨우지 않으므로 `--ack <id> --peek` 로 넘길 필요가 없다. 맞는 메시지가 오면 그 배달은 거둬져(메시지는 미배달로 되돌아감) 새 배달이 열리고, 거둔 배달 id 의 `--ack` 는 `delivery_stale` 이다(CORR-21 — 다른 `--types` 로 check 하지 않는 규칙은 매핑 『완료 감지』).
  `rpc.sock` 만 사라져 `runtime_unavailable` 이 오래 가면 워커는 보고를 재시도 스크립트로 남기고 코디가 복구 뒤 한 번 돌린다 — 재기동으로 고치지 않는다 (LIFE-626·754·861·CORR-46).

## 『화면 관측』

- **읽기의 `outcome_unknown` 은 예산을 늘려 다시 읽는다** — `terminal read`·`orchestration worker-read` 도 `--timeout-ms` 를 주지 않으면 요청 예산이 기본 10000ms 라, 런타임 응답이 느린 구간에는 그 안에 답이 없어 `outcome_unknown` 으로 끝난다. 읽기는 아무것도 바꾸지 않으므로 `--timeout-ms` 를 늘려(예 60000) 다시 읽으면 된다 (CORR-44).

## 『회수·정리』

- **`terminal close` 가 `outcome_unknown` 이면 다시 닫지 말고 `terminal show` 로 본다** — `stale_terminal`(PTY 가 사라졌거나 바뀜, 효과 없음)이면 닫힌 것이고, show 가 그 pane 을 그대로 답하면(PTY 가 아직 보이면) 닫힌 것이 아니니 같은 handle 로 다시 닫는다 — 다시 닫기도 먼저 PTY 를 대조해 사라졌거나 바뀌었으면 효과 없이 `stale_terminal` 로 끝나고, 남아 있으면 그 PTY 에만 간다 (CORR-44).
- **Claude bg 세션을 만드는 실측은 정리를 기준에 둔다** — pane 을 격리해도 Claude Code 데몬은 계정 하나라 재현이 만든 bg 세션이 사용자 목록에 남는다. 기준에 `claude agents --json` 전후 목록 대조와, 자기가 만든 id(cwd·이름 확인)만 지우는 정리 항목을 처음부터 둔다 (LIFE-797).
- **시험 bg 세션 정리**: `claude stop`·`claude rm` 은 id 앞 8자로 준다(전체 uuid 는 「No job matching」). rc≠0 은 실패로 적고, 정리 뒤 `claude agents --json --all` 로 다시 본다. bg 안 `/clear` 뒤에는 처음 job id 만 받는다 (LIFE-771·772·795).
- 격리 herdr 세션(`life<NNN>*`)은 `scripts/task-finish.sh` 가 더는 멈추지 않는다(paddock 판은 corral pane 후보만 알린다) — 띄운 세션은 띄운 쪽이 `herdr session list` 로 찾아 `herdr session stop <이름>` 으로 멈추고 stopped 를 확인한다. pane 이 많으면 stop 이 15초 안에 안 끝날 수 있어(실측 233 pane 에 4회) 다시 친다. 사용자 default 세션은 건드리지 않는다.
- **격리 인스턴스·격리 herdr 를 띄우는 셸은 먼저 `HERDR_*` 를 unset 한다** — pane 안 셸의 `HERDR_*`(소켓·pane id)가 `XDG_CONFIG_HOME` 보다 앞서서, 그냥 치면 사용자 herdr 를 읽거나 누른다. `env | grep ^HERDR` 0줄을 원자료로 남기고, 키를 보내기 전 그 서버의 pane 목록을 확인한다. `herdr server stop` 은 치지 않는다 — 격리 서버는 명령줄을 확인한 PID 로 TERM 만 하고, 사용자 herdr 서버 PID 를 전후 대조한다. 위 이름 지정 `session stop` 도 env 를 지운 셸에서만 친다. 사용자가 일부러 자기 서버를 다루는 손 넘김은 대상 밖 (LIFE-797·729).

## 『세션 기록 오라클』

**이 방법은 이 일감에서 1회 실행했다** — `raw/claude/fix1-m5-session-record-read.txt`
(C6 3회차 자식 워커의 기록 62줄 중 user 4·assistant 4. 주입 본문 2건과 응답 2건이 그대로 보였고,
**두 user 줄의 모양이 같아 사람 입력과 주입 입력을 가를 필드가 없다는 것이 재확인됐다**).
Codex·Grok 판도 같은 형태의 JSONL 이지만 필드 이름이 다르므로 **먼저 한 줄을 열어 키를 확인한 뒤** 같은 요령으로 읽는다.

**⚠ `corral-specs/*/raw/` 의 옛 스크립트를 명령으로 적지 않는다.** 그 폴더의 파일은 누출 점검 도구가 절대경로류
문자열을 `<p:…>` 로 치환해 커밋한 것이라 **문법부터 깨져 있다**(`b2-oracle-*.mjs` 3개 모두 `node --check` 실패).
근거로 **인용**만 하고, 실행 방법은 위처럼 이 매핑에 직접 적는다.

- **`/cost` 는 세션 기록에 레코드를 쓰지 않는다**(Claude Code 2.1.296 — 패널만 띄운다). 「사람 발화가 아닌 레코드」 장면을 기준에 박기 전에
  그 버전에서 실제로 레코드를 쓰는 명령을 한 번 재 본다 (LIFE-867).

## dev 실행 관문 (작업 관문의 네이티브 실행 — LIFE-870)

작업 관문의 네이티브 실행은 **작업 worktree 의 dev 앱**(`npm run dev` — 레포 guard herdr + 분리 userData)을 사용자 PATH·셸·provider 로그인 그대로 띄워 센다(validation.md D5).
아래 「예외」에 걸리는 일감과 출고 관문은 설치본이다 — 다음 절 「설치본 네이티브 관문」. 블록은 첫 줄 표지(`# dev-run:…`)로 문서에서 그대로 꺼내 — 펜스 안 블록 전체를 파일로 저장해 — `bash <파일>` 로 친다(대화형 셸에 붙이면 `exit` 가 그 셸을 닫는다. `dev-run:start` 는 bash 배열 `PIPESTATUS` 를 써서 zsh 로 치면 `herdr:guard` 뒤 멈춘다 — CORR-36).

- **적용 시점**(LIFE-870, 소급 — 이 줄이 원본이고 validation.md D5 는 여기를 가리킨다): 이 절이 main 에 반영된 뒤 게이트 ⓪ 를 이미 지난 진행 중 일감은, **그 일감 사용자 재승인을 받으면** 아직 돌지 않은 네이티브 관문부터 dev 실행으로 세고, **재승인 전에는 01-criteria 의 기존 관문 문구대로** 돈다.
  01-criteria 관문 문구를 dev 실행으로 바꾸는 것은 기준 변경이라 그 일감의 코디가 갱신 문서를 커밋하고 재승인을 받는다(task-coordinate §3 「승인된 범위·기준이 바뀌면 … 재승인」 그대로). 이미 돈 설치본 관문 원자료는 그대로 유효하고, 예외 일감은 설치본을 유지한다.
  이 변경을 main 에 머지한 본체가 열린 일감의 코디에게 이 줄을 알린다(세션 간 통신 — AGENTS.md) — 알림을 받은 코디가 main 을 작업 브랜치로 merge 해 와 재승인을 묻는다.
- **예외 — 작업별 설치본 관문 유지.**
  - **판정 시점**: 게이트 ⓪ 에서는 구현 diff 가 없어 블록이 늘 0줄이다 — 그래서 ⓪ 는 코디가 분석의 예상 변경 범위를 아래 범위 목록과 대조한 **예상 분류**이고, 근거 한 줄을 02-kickoff 에 적는다.
    블록은 구현 커밋이 고정된 뒤·최종 관문 전에 치는 **확정 판정**이다. 예상과 확정이 갈리면 게이트 ① 보고 항목으로 올린다(관문 문구가 바뀌면 위 재승인).
  - **범위**: 패키징·서명(`electron-builder.yml`·`package:mac`·`codesign`·`build/`), 동봉 herdr 빌드(`herdr-bundle.patch`·`bundle-herdr.mjs`·`source.json` 의 upstream `tag`·`commit`·`archiveSHA256`·`platform`·`arch` 와 `herdr-bundle.patch` 항목·`build-terminal-backend.sh` 의 **빌드 방법 줄** — RUSTFLAGS·프로필·툴체인·remap 등, 아래 「herdr 패치」 줄), 제3자 고지(`build-notices`·`verify-notices`·`notices-lib`),
    CLI shim·PATH 설치(`build/bin/corral`·`install-cli*.ts`·`addInstallCliMenu`), `app.isPackaged`·`resourcesPath` 분기, 번들 도우미(`helper/`·`build-dictation`·`build-footprint`·`dictationHelperPath`·`footprintHelperPath`), TCC 권한(`UsageDescription`·`systemPreferences`·`entitlements`), dmg 출고 스크립트(`scripts/release-dmg.sh`).
  - **OS 알림 표면도 예외다(LIFE-854 · CORR-17)** — Electron `Notification` 객체의 생성·옵션(`silent`·소리 포함)·표시·이벤트(`show`·`failed`·`click`·`close`)와 그 처리, 지원 판정(`Notification.isSupported`), 알림 객체 보존(알림센터 — `RETAIN_LIMIT`), 시스템 설정 알림 화면 열기(`NOTIFICATION_SETTINGS_URL`). 지금 코드는 `app/src/main/desktop-notify.ts`·`desktop-notify-ipc.ts`(와 `control.ts` 의 실측 손잡이)다.
    이유: dev Electron 은 링커 서명만 있는 `Electron.app` 이라 macOS 가 알림을 거절한다 — `failed` 가 오고 배너·클릭이 없다(LIFE-854 분석 4 실측. Electron 공식 문서는 「서명 안 된 바이너리는 `failed`」 만 말하고, 링커 서명을 그에 넣는 것은 제3자 실측이다). 알림 권한·시스템 설정의 앱 항목은 번들 ID 에 묶여 dev(`com.github.Electron`)와 설치본이 다른 행이다. LIFE-854 는 블록이 0줄이었지만 손 회차 대부분이 dev 로 돌 수 없어 설치본을 유지했다.
    **들지 않는 것(dev 실행 관문)**: 알림 문구(제목·본문·테스트 알림 문구 — 렌더러 `notify-events.ts`), 렌더러의 사건 판정·억제·대체 토스트, 폰 알림, 에이전트 대화 기록의 「notification」(`transcript-lifecycle.ts`), 설정 UI 문구(`NotificationsSection`·`NotificationSound`).
    **미확인 — 예외에 넣지 않는다**: Dock 배지(렌더러 `setAppBadge`·`clearAppBadge` — API 는 서명을 안 보지만 화면 표시는 그 번들 ID 의 알림 권한·배지 설정에 묶인다. dev 에서 배지가 보이는지 미실측) · 앱이 `afplay` 로 내는 알림음(`playWithAfplay` — OS 알림이 아니라 앱 프로세스가 직접 재생해 dev 에서도 돌 것으로 보지만 코드 읽기뿐, dev 재생 미실측). 둘 중 하나를 실측하면 이 줄을 고친다.
    판정 시점(예상 분류 → 확정 판정)·예외 해제 사유·한계 줄은 이 범주에도 그대로다.
  - **herdr 패치 내용 변경·패치 추가는 예외가 아니다(dev 실행 관문)** — 감지·입력 패치 등 `app/backend/herdr-*.patch`(bundle 패치 말고)와 그것을 따라 바뀐 `source.json` 의 `patches`·`patchSHA256` 줄, `build-terminal-backend.sh` 의 패치 목록·digest·체인 줄(`herdr-*.patch` 를 언급하는 줄)과 주석(`#`)·빈 줄은 dev guard 가 같은 패치로 debug 빌드해 그대로 돈다(사용자 결정 2026-11-30). 그 스크립트에서 그 밖의 줄이 하나라도 바뀌면 빌드 방법 변경이라 예외다. 패치 이름이 든 줄(digest·`patch -p1` 체인)도 패치 경로를 지운 뒤 비교해 나머지(`patch -p1`·`shasum -a 256`·`cd` 대상 등)가 바뀌었으면 예외다. debug 와 release 프로필 차이는 출고 설치본 관문이 잡는다(LIFE-870 의 대가 — 설치본에서만 나는 결함은 출고 직전에 발견된다).
  - 문자열 검사는 diff 의 바뀐 줄만, `.md`·herdr 패치·`source.json`·`build-terminal-backend.sh` 는 빼고 본다 — 이 문서처럼 문자열을 설명만 하는 변경은 걸리지 않는다. `systemPreferences`·`entitlements` 는 지금 코드에 0줄이다 — 그것을 처음 들이는 미래 변경을 잡으려는 칸이다. 이름 변경은 옛 경로·새 경로를 둘 다 본다(`--no-renames`). 블록은 레포 루트로 옮겨 친다(cwd 와 무관).
    `source.json` 줄은 줄 끝 쉼표만 바뀐 쌍(패치를 bundle 바로 다음에 끼울 때)을 지우고 본다. 도우미·설치·동봉 herdr 함수 이름(`bundledServerEnv` 포함)은 호출·정의 꼴(`이름(`)만 보고, 동봉 herdr 폴더 상수 `BUNDLED_HERDR_APP_DIR` 는 이름으로 본다 — import·destructuring 나열은 걸리지 않는다. 테스트 파일(`*.test.ts`·`*.test.tsx`)은 문자열 검사에서 뺀다 — 테스트만 바꾼 변경은 설치본 동작을 바꾸지 않는다. 바뀐 줄 말고 hunk 머리(`@@ … @@ <함수 정의 줄>`)도 본다 — 그 함수 본문만 바뀐 변경(예: `bundledServerEnv` 의 filter 조건)도 걸린다.
    OS 알림 검사는 `app/src/main/` 의 바뀐 줄만(`.md`·테스트 파일 빼고, hunk 머리는 안 본다) 본다 — 어디서든 Electron API 꼴(`new Notification(`·`Notification.isSupported(`·알림센터의 `Notification.getHistory(`·`remove(`·`removeAll(`·`removeGroup(`·`notification.on(`·`once(`·`show(`·`close(`·`.on('click'`·`.on('failed'`(`once` 도))과 `NOTIFICATION_SETTINGS_URL`·`RETAIN_LIMIT`, 그리고 이름이 `desktop-notify.ts`·`desktop-notify-ipc.ts` 인 파일(하위 폴더로 옮겨도) 안에서만 처리 본문의 꼴(`silent`·`release(`·`reveal`·`event: '`·`retained.set(`·`retained.delete(`·`deps.isSupported(`·`app.focus(`·`target.restore(`·`show(`·`focus(`). 이름 `Notification` 으로 거르면 `NotificationSound`·`NotificationsSection`·`applyNotification` 까지 걸리므로 이름으로는 거르지 않는다.
    출력 줄 머리는 `OS 알림 <파일>: ` 이다 — 다른 줄(`경로`·`빌드 스크립트`·`source.json`·`문자열`)과 첫 낱말로 가른다.
    그래도 걸린 줄이 동작을 안 바꾸는 줄(이름 나열·주석 꼴)이면 코디가 그 줄을 보고 예외 해제 사유를 verdict 에 적고 게이트 ① 보고에 올린다.
  - **한계**: 이 목록 밖의 설치본 전용 결함(번들 CLI·asar 구성 — `build-runtime.mjs`·`electron.vite.config.ts`·`package.json` 의 `dependencies`·`files` 등, 동봉 herdr 배선 중 패턴으로 못 잡는 `server.ts` 의 `herdrAppDirFor`·`resolveHerdrBinary` 동봉 분기)은 dev 실행 관문으로 분류되고, 출고 설치본 관문이 잡는다 — 그런 일감은 게이트 ② 의 「출고 설치본 관문에서 볼 것」 줄에 적는다.
    OS 알림 검사도 꼴로만 본다 — 두 파일 밖으로 옮긴 처리 본문·위 꼴이 없는 줄(예: `click` 처리를 다른 이름의 함수로 빼낸 뒤 그 본문)·렌더러의 웹 `Notification` API·지금 코드에 없는 꼴(`n.on('reply'`·`n.on('action'`·큰따옴표 `n.on("click"`·`addListener`·`prependListener`·이벤트 이름 상수·`Notification.handleActivation(`, 별칭 import 의 `new ElectronNotification(`·`new electron.Notification(`)은 못 잡는다. 거꾸로 `control.ts` 의 실측 손잡이(LIFE-555)는 `new Notification(` 과 기본 본문 문구가 한 줄이라 문구만 바꿔도 걸리고, 알림이 아닌 emitter 의 `.on('click'`·`.on('failed'`(예 `tray.on('click'`)도 걸린다 — 그때는 예외 해제 사유로 적는다. 코디가 분석의 예상 분류에서 OS 알림 표면을 바꾸는지 직접 본다.

  ```bash
  # dev-run:exception — 작업 worktree 에서 친다(구현 커밋 고정 뒤 확정 판정). 종료코드 0 일 때만 판정한다 — stdout 줄이 있으면 예외(작업별 설치본 관문), 0줄이면 dev 실행 관문. 0 이 아니면 판정 불가다 — stderr 의 「멈춤:」 줄을 보고 입력(BASE·cwd)을 고쳐 다시 친다(그때 stdout 은 판정에 쓰지 않는다). 종료코드 2 = 입력·환경 문제(git 없음 · 작업 트리 밖 cwd · BASE 가 옵션·부정(^) 꼴 · BASE 가 커밋이 아님 · merge-base 없음 · bash 가 아닌 셸), 3 = diff 파이프라인의 한 단계(git diff · grep 오류 — 일치 0건 말고 · sed · awk) 실패. 로케일은 C 로 고정한다(비-UTF-8 바이트에서 sed·awk 가 죽지 않게). 입력: BASE(기본 main — 묶음 자식 일감은 BASE=feature/CORR-MMM-<슬러그>, 형제 자식 변경을 세지 않게)
  stop() { echo "멈춤: $2" >&2; exit "$1"; }
  ok() { local name="$1" mask="$2" i=0 s; shift 2; [ "$#" = "${#mask}" ] || stop 2 "PIPESTATUS 가 없다 — bash 가 아닌 셸로 쳤다. bash <파일> 로 친다"
    for s in "$@"; do case "${mask:$i:1}$s" in ?0|g1) ;; x*) [ "$i" = 0 ] && stop 3 "git diff 실패(exit $s) — $name 검사"; stop 3 "후처리 $((i + 1))번째 단계 실패(exit $s) — $name 검사" ;; *) stop 3 "후처리 $((i + 1))번째 단계 grep 오류(exit $s) — $name 검사" ;; esac; i=$((i + 1)); done; }   # mask: 단계마다 x(0 만 성공) 또는 g(grep — 0·1 성공)
  export LC_ALL=C
  command -v git > /dev/null || stop 2 "git 을 PATH 에서 못 찾는다"
  TOP="$(git rev-parse --show-toplevel)" && [ -n "$TOP" ] && cd "$TOP" || stop 2 "git rev-parse --show-toplevel 실패(cwd=$PWD) — 작업 트리 밖이면 작업 worktree 안에서 친다. 그 밖은 위 git 오류를 본다"
  BASE="${BASE:-main}"
  case "$BASE" in -*|^*) stop 2 "BASE=$BASE 가 옵션·부정(^) 꼴이다 — 커밋 이름 하나를 준다" ;; esac
  git rev-parse --verify --quiet "$BASE^{commit}" > /dev/null || stop 2 "BASE=$BASE 가 커밋이 아니다(없는 이름·해시, tree·blob)"
  git merge-base "$BASE" HEAD > /dev/null || stop 2 "BASE=$BASE 와 HEAD 의 merge-base 가 없다"
  git diff --name-only --no-renames "$BASE"...HEAD | grep -E '^(app/electron-builder\.yml|app/build/.*|app/helper/.*|app/backend/herdr-bundle\.patch|app/scripts/(bundle-herdr|build-dictation|build-footprint|build-notices|verify-notices|notices-lib)\.mjs|app/src/main/install-cli(-menu)?\.ts|scripts/release-dmg\.sh)$' | sed 's/^/경로 /'
  ok "경로" xgx "${PIPESTATUS[@]}"
  pairs() { awk '{ k = substr($0, 2); o[NR] = $0; if (substr($0, 1, 1) == "-") m[k]++; else p[k]++ } END { for (i = 1; i <= NR; i++) { k = substr(o[i], 2); if (!(m[k] && p[k])) print o[i] } }'; }   # 같은 내용의 -/+ 쌍을 지운다
  git diff -U0 --no-renames "$BASE"...HEAD -- app/scripts/build-terminal-backend.sh | grep -vE '^(\+\+\+|---) ' | grep -E '^[-+]' | grep -vE '^[-+][[:space:]]*(#|$)' | sed -E 's#[[:space:]]*&&[[:space:]]*patch -p1 < "\$repo_root/app/backend/herdr-[a-z0-9-]+\.patch"##g; s#[[:space:]]*"\$repo_root/app/backend/herdr-[a-z0-9-]+\.patch"##g' | pairs | sed 's/^/빌드 스크립트 /'
  ok "빌드 스크립트" xgggxxx "${PIPESTATUS[@]}"
  git diff -U0 --no-renames "$BASE"...HEAD -- app/backend/source.json | grep -vE '^(\+\+\+|---) ' | grep -E '^[-+]' | sed 's/,[[:space:]]*$//' | pairs | grep -E '"(upstream|tag|commit|archiveSHA256|platform|arch)":|"herdr-bundle\.patch"' | sed 's/^/source.json /'
  ok "source.json" xggxxgx "${PIPESTATUS[@]}"
  git diff -U0 --no-renames "$BASE"...HEAD -- . ':(exclude)*.md' ':(exclude)*.test.ts' ':(exclude)*.test.tsx' ':(exclude)app/backend/*.patch' ':(exclude)app/backend/source.json' ':(exclude)app/scripts/build-terminal-backend.sh' | grep -vE '^(\+\+\+|---) ' | grep -E '^([-+]|@@)' | sed -E 's/^@@ [^@]* @@ ?/@@ /' | grep -E 'isPackaged|resourcesPath|(bundledHerdrPath|bundledServerEnv|dictationHelperPath|footprintHelperPath|addInstallCliMenu)\(|BUNDLED_HERDR_APP_DIR|"package:mac"|UsageDescription|systemPreferences|codesign|entitlements' | sed 's/^/문자열 /'
  ok "문자열" xggxgx "${PIPESTATUS[@]}"
  git diff -U0 --no-renames "$BASE"...HEAD -- app/src/main ':(exclude)*.md' ':(exclude)*.test.ts' ':(exclude)*.test.tsx' | awk -v q="'" '/^diff --git / { f = substr($3, 3); next } /^(\+\+\+|---) / { next } /^[-+]/ && (/new Notification\(|Notification\.(isSupported|getHistory|remove|removeAll|removeGroup)\(|notification\.(on|once|show|close)\(|NOTIFICATION_SETTINGS_URL|RETAIN_LIMIT/ || $0 ~ ("\\.(on|once)\\(" q "(click|failed)" q) || (f ~ /(^|\/)desktop-notify(-ipc)?\.ts$/ && ($0 ~ /silent|release\(|reveal|retained\.(set|delete)\(|deps\.isSupported\(|app\.focus\(|target\.(restore|show|focus)\(/ || index($0, "event: " q)))) { print "OS 알림 " f ": " $0 }'
  ok "OS 알림" xx "${PIPESTATUS[@]}"
  true
  ```
- **띄우기 전에 알 것**
  - dev 창은 뜨는 순간 사용자 키 입력을 가져간다(LIFE-603 K1) — 띄우는 회차는 코디가 시각을 알리고 손 떼기(키 + 포인터 + N 분)를 받은 뒤에만 친다. 워커는 『질의응답』으로 「창 띄울 준비 됨」을 묻는다.
  - dev 빌드는 서명이 달라 **키체인 허용 대화상자**가 뜰 수 있다 — 워커는 누르지 않고 『질의응답』으로 멈춘다. 손 떼기를 받을 때 「뜨면 『허용』 한 번 — **『항상 허용』은 누르지 않는다**(dev 바이너리가 그 키체인 항목의 접근 목록에 영구히 들어간다)」를 같이 알린다.
  - 띄우기 명령이 도중에 끊기면(도구 호출 거절·중단) 「안 떴다」고 알리기 전에 블록이 남긴 pid 파일과 그 그룹의 프로세스를 본다 — 세션을 떼어 띄운 자식은 부모 셸이 끊겨도 이미 시작됐을 수 있다. (LIFE-860)
  - `CORRAL_USER_DATA` 는 필수다 — 비우면 dev 앱의 userData 가 설치본 userData(`~/Library/Application Support/corral`)와 같다(LIFE-870 분석 F3 실측). 소켓 `<userData>/runtime/rpc.sock` 이 **100 바이트**를 넘으면 CLI 가 못 붙는다 — `~/.corral-dev/CORR-NNN` 처럼 짧게 둔다(scratchpad 류 긴 경로 불가).
    블록은 실제 경로(심링크·대소문자 — APFS 는 기본 대소문자 비구분)로 풀어 설치본 userData 와 같거나·그 아래거나·그 위(부모)면 멈추고, 이미 있는 폴더는 비었거나 이전 dev-run 흔적(`dev-run.log`)이 있을 때만 받는다. `chmod 700` 은 블록이 새로 만든 폴더에만 한다.
  - **분리 userData 는 비어 있다** — 저장소 목록·UI 설정·토큰 같은 설치본 userData 의 재료가 없다. 일감이 그 재료에 기대면 dev 저장소에 CLI 로 심는다(예: `CORRAL_USER_DATA=<dev userData> corral repo add --path <worktree>` — `repo add` 는 `--socket` 을 받지 않는 명령이라 env 로 dev 저장소를 가리킨다, 아래 backend 줄). 설치본 userData 를 복사하지 않는다.
  - 띄우는 셸에 남은 `HERDR_*`(사용자 herdr 의 소켓·pane id)·`CORRAL_*`(세션 바인딩·소켓)는 블록이 지운다 — `CORRAL_SESSION`·`CORRAL_BACKEND_SOCKET` 이 남으면 guard 대신 그 세션(사용자 herdr)에 붙는다.
  - herdr 는 레포 guard(debug — `<git-common-dir>/corral-herdr-dev/<패치 digest 16자>/herdr-0.9.0/target/debug/herdr`, 설정 폴더 `~/.config/herdr-dev`)다. 설치본 동봉 herdr(`corral-herdr`)와 폴더가 갈린다.
    `herdr:guard` 는 영수증이 맞으면 빌드 없이 끝나고, 패치가 바뀌었으면 새 칸을 빌드한다(처음엔 수십 분).
  - **어느 CLI 로 치나.** PATH 의 `corral` 은 설치본 shim 이고 **설치본에 든 CLI 번들**을 돈다 — worktree 의 CLI 코드가 아니다. CLI·orchestration·runtime 프로토콜을 바꾼 일감은 `npm --prefix <WT>/app run build:runtime` 뒤
    `node <WT>/app/cli/corral.mjs --socket "$CORRAL_USER_DATA/runtime/rpc.sock" …` 로 친다(그래야 바꾼 CLI 경로가 시험된다). 그 밖의 일감은 PATH `corral --socket …` 도 된다. 블록 안 `status` 대기는 선택 입력 `CORRAL_DEV_CLI`(기본 `corral` — 그런 일감이면 `node <WT>/app/cli/corral.mjs` 를 준다)로 친다.
  - **pane 안 `corral` 은 dev 런타임을 치지 않는다(실측 — LIFE-870 F-C4r2c).** 앱이 herdr 서버를 띄울 때 `CORRAL_*` 를 env 에서 뺀다(`app/src/main/adapter/internal/server.ts` `serverEnv`) — dev 앱 pane 셸의 `CORRAL_*` 는 0개, PATH `corral` 은 설치본 shim(`~/.local/bin/corral`)이고 `corral status` 는 기본 소켓, 즉 **설치본 런타임**에 붙는다.
  - **바인딩 없는 dev 런타임엔 terminal backend 가 없다(실측 — F-C4r2)** — dev 실행은 동봉 backend 바인딩을 쓰지 않아(`app/src/runtime/backend.ts`) **pane 을 만들거나 관측하는 경로만** `backend_unavailable` 이다 — `terminal` 명령 전부(`app/src/runtime/terminal/index.ts:184`)와 `orchestration` 의 pane 관측(`observePanes` — `orchestration/index.ts:271`, 워커 기동의 pane 생성·reconcile 관측), `worktree create --agent`·`--prompt` 의 terminal 단계(`app/src/runtime/workspace/` — terminal create 를 합성). **pane 경로를 바꾼 일감은 바인딩으로 띄운다** — **pane 에 입력을 넣는 관문(diff 메모·PR 코멘트 보내기·폰 입력)도 바인딩으로 띄운다**: 입력 쓰기도 guard 바인딩이 없으면 `not_ready` 다(CORR-40 C12 N-3)(서버 기동·세션 해소·guard 해소(`main/adapter/internal/server.ts` `spawnServer`·`serverEnv`, `main/adapter/internal/sessions.ts` `listSessions`, `main/backend-start.ts`, `main/index.ts` `usesDevGuard`·`ensureHerdrResolved`)를 바꾼 일감은 BIND 가 그 코드를 우회하므로 비BIND dev — `main/adapter/` 의 링크·스트림·pane 조작은 BIND 에서도 돈다 — 둘 다 바꿨으면 userData 를 나눠 둘 다; BIND 서버의 env 는 블록이 앱 `serverEnv` 와 같게 정리하고 `PANE_ENV` 를 얹는다) — `CORRAL_DEV_BIND` 가 비지 않은 값이면(권장 `1` — `0` 도 켜진다) start 가 guard herdr 서버를 먼저 띄우고(그 PID 를 `guards=` 에 기록 — stop 이 끝낸다) `CORRAL_BACKEND_SOCKET=${XDG_CONFIG_HOME:-~/.config}/herdr-dev/herdr.sock`·`CORRAL_SESSION=default` 로 dev 앱을 띄운다: 바인딩이 있으면 GUI 의 세션 목록은 그 소켓 하나(`main/adapter/internal/sessions.ts` `listSessions`)이고 서버를 띄우지 않으며(지정 세션 — `main/backend-start.ts`), 런타임의 `terminal`·`orchestration` 도 그 소켓을 쓴다(`backendBinding` 명시 바인딩 — `orchestration` 쪽은 코드 읽기, 미실측: `orchestration/index.ts:270`, 그리고 `backend_unavailable` 이 아닌 동작 차이로 `:658` `callerPlacement`(pane 에서 보낸 `orchestration send`·`ask` 의 발신자 위치 판정 — 바인딩 없으면 그 pane 이 이 런타임의 backend 것으로 안 읽힌다)·`:1169` 기록의 `paneSession`). 실측(LIFE-870 G1-C11r3 — `terminal` 만): `<userData>/corral.ndjson`(앱 로그 — 같은 줄이 `dev-run.log` stdout 에도 있다)의 `link.phase live`(GUI 연결 — guard 소켓·default)·status backend(런타임 바인딩 — env 로 받은 값을 돌려줄 뿐 GUI 붙음의 증거는 아니다) `corral --socket <dev 소켓> terminal create` 의 pane 이 guard 세션에 생긴다 — 새 dev userData 엔 등록된 repo 가 없어 `current` 가 `not_found` 이니 먼저 `CORRAL_USER_DATA=<dev userData> corral repo add --path <worktree>`(`--socket` 을 받지 않는 명령 — 그 env 로 dev 저장소에만 쓴다) 뒤 `--worktree path:<worktree>` 로 만든다. 그 pane 안의 `corral` 도 설치본 런타임을 본다(위 줄). **실측·시험이 만든 pane 은 stop 전에 `corral --socket <dev 소켓> terminal close --terminal <create 결과 handle>` 로 닫는다** — 안 닫으면 `herdr-dev` 의 `session.json` 에 남아 다음 guard 기동 때(바인딩이든 아니든 같은 default 세션) 재개된다(판정 기준은 stop 뒤 session.json 에 그 workspace 가 있나 — `terminal close` 뒤 live pane 목록에서 그 workspace 가 사라졌고 stop 뒤 session.json 에 없었다(LIFE-870 F4-C11 — session.json 은 지연 쓰기라 create 직후에도 비어 양성 대조는 없다). 남으면 guard 바이너리의 `workspace close`). **바인딩은 `<userData>/runtime/profile.json` 에 저장된다**(`app/src/runtime/server.ts` — 다음 기동이 env 없이도 되살린다): BIND 로 쓴 userData 는 BIND 전용으로 두고(예 `~/.corral-dev/CORR-NNN-bind`), 바인딩 없는 실행은 다른 userData 로 한다 — start 점검이 BIND 없이 바인딩 저장 userData 를 받거나 BIND 인데 저장된 소켓·세션이 다르면 exit 2 로 멈춘다(`CORRAL_DEV_CHECK_ONLY` 에서도). 바인딩 없이 dev 앱 pane 을 다룰 때는 guard herdr(`HERDR_SOCKET_PATH` 를 그 소켓으로 명시한 guard 바이너리의 `pane list`·`pane run` — pane env 의 `HERDR_*` 는 지우고)로 한다.
    dev 런타임을 칠 때는 어디서든 `--socket "$CORRAL_USER_DATA/runtime/rpc.sock"` 로 소켓을 박는다 — `open` 만은 `CORRAL_USER_DATA` 도 함께 준다(런타임 userData 와 대조해 다르면 `profile_mismatch`, 코드 읽기). 이미 떠 있던 herdr 서버에 붙으면 pane env 는 그 서버를 띄운 앱의 것이다(서버를 새로 띄울 때만 env 가 정해진다).
  - **직렬 자원** — dev herdr 서버(`herdr-dev`)는 모든 worktree 의 dev 실행이 같이 본다. 실측(LIFE-870 F-C2r4): 블록으로 띄운 dev 실행 위에 다른 userData 로 블록 밖 `npm run dev` 를 띄우면 **둘 다 뜨고**(각 런타임 ready) guard herdr 서버는 먼저 뜬 것 **하나를 같이 쓴다** — 블록의 guard 검사는 블록 밖 `npm run dev` 를 못 막는다. 그래도 한 번에 하나로 둔다(task-coordinate §3 D6): 한쪽의 `dev-run:stop` 은 자기가 띄운 공유 guard 서버를 끝내므로 다른 쪽 dev 앱의 pane 이 같이 끊긴다(코드 읽기 — 미실측). 블록은 **이 레포의** guard herdr 서버(`<git-common-dir>/corral-herdr-dev/` 아래)가 이미 떠 있으면 띄우지 않고 멈춘다 — 다른 clone 의 guard 가 같은 소켓에 떠 있으면 못 본다. BIND 에선 새 서버가 곧 죽어 기동 판정이 알아챌 수도 있으나 보장하지 않는다(판정이 기존 서버의 default 세션을 먼저 읽을 수 있다 — 미실측) — 다른 clone 의 guard 가 떠 있으면 먼저 끝낸다.
  - **CDP 로 dev 창 보기·조작(선택)** — `dev-run:start` 앞에 `REMOTE_DEBUGGING_PORT=<포트>` 를 주면 electron-vite 가 dev Electron 에 `--remote-debugging-port` 를 붙인다(블록은 이 변수를 지우지 않는다). 코디 pane 에서 화면 캡처가 막혀도 CDP `Page.captureScreenshot`·`Input.dispatchMouseEvent` 로 dev 창을 조작·캡처할 수 있다 — 관측·입력 채널만 더하고 셸·PATH·provider 는 그대로라 격리 실행이 아니다. 끝나면 그 포트 LISTEN 0 을 확인한다(CORR-40 C12). Electron 의 CDP 에는 `Browser.getWindowForTarget` 가 없다 — 최소 폭 캡처는 창 크기 대신 `Emulation.setDeviceMetricsOverride` 로 뷰포트를 좁힌다(오른쪽 패널 최소 폭 220 px = 뷰포트 760, CORR-43).
    CDP 로 닿지 않는 것 — 네이티브 폴더 선택 창(「레포 추가…」 → CLI `repo add` 로 대체)·`<select>` 팝업(값 바꾸기는 DOM 세터, 키 동작 관측은 사람 손)·OS 알림(dev Electron 은 표시 실패)·zsh pane 키 입력(글자 순서가 뒤틀림 → guard herdr `pane run`). 절차를 쓸 때 이 칸을 처음부터 사람 손·대체 경로로 적는다 (CORR-55).
  - **dev 창의 Claude 는 사용자 기본(권한 우회) 모드로 뜬다** — 승인 없이 글을 보낼 수 있으니 외부로 글이 나갈 수 있는 보내기·입력 회차는 그 pane 을 먼저 plan 모드(Shift+Tab)로 바꾸고, 계획 승인 질문은 Esc 로 닫는다 (CORR-40).
  - **폰 통로를 dev 앱으로 볼 때는 노출 층을 먼저 본다** — 설치본이 tailnet 노출 포트를 쥐고 있으면 dev 앱의 모바일 서버는 노출이 남의 것이라 loopback 클라이언트 인증도 거절한다. 시험 기기 회차는 기준 동결 전에 연결 한 번을 실제로 쳐 보고, 필요하면 노출 층만 가짜로 바꾼 블록 사본(셸·PATH·provider 그대로)을 기준에 적는다 (LIFE-855).
- **띄우기·정리** — `dev-run:start` 는 띄운 npm 의 PID(세션·그룹 리더)와, 런타임이 뜬 뒤(guard 서버가 뜰 때까지 `CORRAL_DEV_GUARD_WAIT_S` 초 더 기다려) **이 실행이 띄운 guard herdr 서버 PID**(조상이 그 그룹인 것)와 guard 폴더(`guarddir=`), 받은 `CORRAL_USER_DATA` 그대로(`userdata=` — `socket=` 에서 역산하지 않게, CORR-66)를 `$CORRAL_USER_DATA/dev-run.pid` 에 남긴다.
  npm 리더의 시작 시각(`ps -o lstart`)도 같이 적는다. `dev-run:stop` 은 그 PID 의 시작 시각이 기록과 같을 때만(PID 재사용이면 exit 7) 그 파일의 그룹과, 그 그룹의 자손(그룹 밖으로 떨어져 나간 것 포함)·기록한 guard 서버 PID 만 끝낸다(`pgrep -f`·`pkill` 을 쓰지 않는다 — corral.md).
  끝에 dev 소켓이 응답하지 않고·그 자손이 없고·dev userData 를 연 프로세스가 없고·**`corral-herdr-dev/` 아래 guard 서버가 하나도 없을 때만** 「정리 끝」이다. 기록 밖 guard 서버(dev 창을 먼저 닫아 자손 사슬이 끊긴 것·블록 없이 띄운 `npm run dev` 의 것·남의 것)는 끝내지 않고 PID·시작 시각을 찍고 exit 1 — 사람이 자기 것인지 확인해 그 PID 에 `kill -TERM` 한다(`herdr server stop` 금지 — 『회수·정리』 729).
  stop 때 Electron 주 프로세스가 그룹 TERM 에 늦게 내려가 15초 뒤 KILL 로 끝날 수 있다 — 정리 결과는 같다(LIFE-870 F-C2r1·F-C4r2·F-C2r4).
  늦는 까닭(앱만 다시 띄우기 CORR-36 — 앱 로그 원자료 2회 `b7r-restart-2`·`devrun-stop-2-repro` + CORR-36 runs.md 서술): 그룹 TERM 을 받은 앱이 종료를 가로채고(앱 로그 `quit.intercepted`) 3초 안에 렌더러가 답하지 않으면 `quit.unresponsive` 를 남기고 **「창이 응답하지 않습니다. …」 창**을 띄운다(`app/src/main/file-dialogs.ts` `unresponsiveDialogSpec`) — 버튼은 「저장하지 않고 종료」/「취소」이고 **기본은 「취소」라 Enter 를 누르면 앱이 살아남는다.** 사람이 「저장하지 않고 종료」를 누르지 않으면 앱은 TERM 으로 끝나지 않는다. `dev-run:stop` 은 누르지 않아도 그룹 TERM 15초 뒤 그룹 KILL 이 끝낸다(CORR-36 r3-stop 1회의 KILL 로그 — 창을 본 회차는 아니다).
  렌더러가 답하지 못하는 까닭은 **그룹 TERM 이 렌더러까지 직접 죽이기 때문이다** — 실측(CORR-66 F6, corral-specs `CORR-66-dev-relaunch/raw/coordinate/f6/`): 그룹 TERM 은 렌더러(`Electron Helper (Renderer)`)를 16ms 안에 죽였고 3001ms 뒤 `quit.unresponsive` 로 창이 떴다(1회). 주 프로세스(Electron)에만 TERM 하면 렌더러가 살아 있어 바로 답하고(`quit.confirmed` 0~1ms) 창 없이 0.3초 안에 npm 그룹 전체가 내려갔다(2회). 그래서 `dev-run:restart` 는 **주 프로세스에 먼저 TERM** 하고, 15초 안에 그룹이 안 내려갈 때만 그룹 TERM(5초)·그룹 KILL 로 간다.
  stop 이 guard herdr 서버도 끝내므로 에이전트 「끝남」 같은 런타임 상태는 재기동에서 살아남지 않는다 — base·feature 화면 대조는 다시 띄운 뒤 상태를 다시 만들고 찍는다 (CORR-55).
  stop 뒤 dev userData 의 SQLite 옆에 `-wal` 이 남으면 다음 판이 열고 닫으며 체크포인트해, 쓴 내용이 0 이어도 본 파일 바이트가 바뀐다 — 판 사이 이행 대조는 논리 덤프 해시나 앞 사본을 `wal_checkpoint(truncate)` 한 뒤의 바이트로 한다 (CORR-55).
  - **dev 앱만 다시 띄우기**(guard herdr 서버·그 pane 은 살린 채 앱만 다시 — 예: main 프로세스 코드를 고친 뒤 pane 이 다시 붙는지 볼 때)는 아래 `dev-run:restart` 블록으로 한다 — 손으로 옮겨 치지 않는다(CORR-66). 블록 실측(CORR-66 최종 관문 — 주 프로세스에 먼저 TERM 하는 지금 순서, 원자료 corral-specs `CORR-66-dev-relaunch/raw/claude/final2-eb0d77f-bind/`·`final2-eb0d77f-bind-c1/`·`final2-eb0d77f-bind-c1main/`·`final2-eb0d77f-nobind/`): **BIND** 연속 2회는 주 TERM 뒤 0.3초 안에 창 없이 그룹 전체가 내려갔다(`quit.confirmed`, 그룹 신호 없음). 렌더러를 `kill -STOP` 한 앱은 주 TERM 3초 뒤 창이 떴고 15초 뒤 그룹 TERM 에 0.3초 안에 내려갔다(KILL 없음). 주 프로세스를 `kill -STOP` 한 앱은 15초 뒤 그룹 TERM, 그 5초 뒤 그룹 KILL 로 끝났다. 세 경우 모두 guard 와 그 pane 의 셸·`zsh -i`·`sleep` 은 PID·시작 시각 그대로였고 다시 떠 ready 였다. **비BIND** 1회도 주 TERM 뒤 0.3초 정상 경로로 내려갔고, guard(부모가 1 로 바뀜)와 그 pane 이 그대로 살아 다시 띄운 앱이 같은 guard 에 붙었다. 앞 판(그룹 TERM 먼저)의 관측은 `final-709eba9-bind/`·`final-709eba9-nobind/` 원자료에만 둔다. **비BIND**: guard 는 Electron 주 프로세스의 자식(자기 그룹)이라 TERM 전 그룹 밖 자손 원목록에 guard 와 그 pane 이 섞이고 `guards=` 에도 있다 — 블록은 guard 와 그 아래를 빼고 끝낸다(아래 ②). 다른 일감이 남긴 작업공간이 herdr-dev `session.json` 에 있으면 비BIND 앱은 guard 를 자동으로 띄우지 않고 GUI 확인을 기다린다(앱 로그 `backend.status` `confirm`·`app/src/main/backend-start.ts`, 이때 블록 start 는 `guards=` 빈 값으로 ready).
    블록이 하는 일: ① `dev-run.pid` 의 `pid=` 가 npm·perl 이고 시작 시각이 `lstart=` 와 같은지(stop 과 같은 확인 — 다르면 exit 7), `userdata=`(있으면 — 끝 슬래시 무관)·`socket=` 가 이 userData 의 것인지, `guarddir=` 가 `/…/corral-herdr-dev/` 꼴인지(형태만) 본다 — 설치본 userData 는 받지 않는다 ② TERM **전에** 그룹 밖으로 떨어져 나간 자손을 조상 사슬로 뽑되(TERM 뒤에는 못 뽑는다 — stop 의 `DET` 와 같다) `guards=` PID 에서 사슬을 막아 guard 와 그 아래(pane 셸·에이전트)를 넣지 않는다 — 비BIND 의 guard 는 앱이 detached 로 띄운 자손이라 막지 않으면 guard 의 pane 까지 이 목록에 섞인다(`app/src/main/adapter/internal/server.ts`, CORR-66 리뷰 r1). `guards=` 에 없는 guard 가 자손에 있으면 신호 전에 멈춘다. guard 의 PID·시작 시각을 기준값으로 찍는다
    ③ **주 프로세스 확정** — 그 npm 그룹(pgid = `pid=`) 멤버 가운데 명령줄 첫 칸이 정확히 `<worktree=>/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron` 인 것. PID·시작 시각을 찍는다(점검 모드에도). 1개면 ④, **2개 이상이면 신호 전에 멈춘다(exit 2)**, 0개(앱이 없거나 아직 안 뜸)면 사유 줄을 찍고 ⑤ 로 ④ TERM 직전에 주 프로세스 시작 시각을 다시 대조하고(처음에 못 읽었거나 다르면 신호 없이 exit 7) **주 프로세스에만** `kill -TERM` — **15초** 안에 그룹 전체가 내려가면 ⑤ 를 건너뛴다(정상 경로 — 창 없이 앱이 스스로 내려가며 npm·electron-vite 도 따라 끝난다, 위 F6) ⑤ 안 내려가면 `kill -TERM -- -<pid>` 로 **그 npm 그룹만** 끝내고(guard 는 다른 그룹이라 닿지 않는다) **5초** 뒤 남으면 그룹 KILL(각 단계 시각을 ms 로 찍는다 — KILL 뒤 5초에도 그룹이 남으면 띄우지 않고 exit 8) ⑥ ② 의 자손에 TERM 하고 15초 안에 다 내려갔는지, guard 가 같은 PID·시작 시각으로 살아 있는지 본다 — 아니면 띄우지 않고 exit 8
    ⑦ BIND 였으면(`<userData>/runtime/profile.json` 에 `backend` — start 점검과 같은 근거) start 와 같은 바인딩(`CORRAL_BACKEND_SOCKET`=guard 소켓 `HS`·`CORRAL_SESSION=default`)을 export 하고, start 처럼 `HERDR_*`·`CORRAL_*` 를 지운 셸에서 `<WT>/app` 으로 가 start 의 띄우는 줄 그대로 세션을 떼어 띄운다
    ⑧ 띄운 즉시 `dev-run.pid` 를 다시 쓴다 — `pid=`·`lstart=`·`command=` 는 새 npm 값, `userdata=` 는 이 `CORRAL_USER_DATA`(옛 기록에 없었어도 넣는다), `worktree=`·`guarddir=`·`socket=`·`cli=`·`guards=` 는 옛 값 그대로. 값마다 따옴표를 친 printf 다 — stop 은 `lstart=` 를 문자열 그대로 비교하므로 공백이 접히면 exit 7 이 난다. 그다음 `status` 가 `ready` 인지 `CORRAL_DEV_WAIT_S` 까지 기다린다(npm 이 먼저 끝나면 바로 exit 6 — 기록은 이미 새 그룹이라 `dev-run:stop` 으로 정리한다).
    「창이 응답하지 않습니다. …」 창(위 줄 — 정상 경로에선 뜨지 않는다. 렌더러가 멈춘 앱이면 주 TERM 3초 뒤부터, 아니면 ⑤ 의 그룹 TERM 뒤에 뜰 수 있다)이 떠도 누를 필요는 없다 — KILL 이 주 TERM 뒤 최대 약 20초(15초 + 그룹 TERM 뒤 5초) 안에 끝낸다(「저장하지 않고 종료」를 누르면 그 전에 끝난다). Enter·「취소」로 닫으면 앱은 산다. 그 뒤 다시 TERM 하면 앱이 종료를 다시 가로채 3초 뒤 같은 창을 **다시 묻는다**(창이 떠 있는 동안 온 TERM 은 창을 하나 더 띄우지 않는다 — `app/src/main/quit-gate.ts` `invalidate`·`app/src/main/index.ts` `unresponsivePrompt`, 코드 읽기·미실측). 다시 TERM 은 안전하지만 사람 없이는 끝나지 않는다 — 끝을 보장하는 것은 KILL 뿐이라 블록은 그룹 TERM 을 한 번만 보내고 5초 뒤 KILL 한다.
    KILL 은 런타임 정리를 건너뛰지만 다음 기동이 잠금을 회수한다(`app/src/runtime/server.ts` `recoverLock` — stop 의 KILL 과 같다). dev 앱에 저장하지 않은 편집이 있었으면 잃는다(창의 경고와 같은 손실). 그룹이 이미 없으면(앱이 먼저 내려감) 끝내기를 건너뛰고 guard 확인 뒤 띄우기만 한다 — dev 소켓이 아직 응답하면 멈춘다.
  런타임이 `CORRAL_DEV_WAIT_S`(기본 180)초 안에 `ready` 가 아니거나 그 전에 npm 이 끝나면(빌드 오류 등 — 기다리지 않고 바로) start 는 exit 6 — 그때도 `dev-run:stop` 으로 정리한다.
  `dev-run:stop` 은 dev 앱 안 pane 에서 치지 않는다 — 그 pane 의 셸도 앱의 자손이라 같이 끝난다. 설치본 앱 pane 이나 다른 터미널에서 친다.
  손 떼기 전에 `CORRAL_DEV_CHECK_ONLY=1` 로 같은 블록의 점검 부분을 실제 값으로 먼저 친다(learnings harness.md 「손 넘김 명령 블록」). 설치본 무영향 대조용으로 띄우기 전·정리 뒤 설치본 런타임 소켓 inode·`owner.json` pid 를 찍는다.

  ```bash
  # dev-run:start — 작업 worktree 의 dev 앱을 분리 userData 로 띄운다. 입력: CORRAL_USER_DATA(필수·절대경로·짧게) · WT(기본 현재 git worktree) · CORRAL_DEV_CHECK_ONLY=1 이면 점검까지만 · CORRAL_DEV_WAIT_S(기본 180) · CORRAL_DEV_GUARD_WAIT_S(ready 뒤 guard 기록 대기, 기본 30) · CORRAL_DEV_BIND(비지 않은 값이면 — 권장 1) 이면 guard herdr 서버를 먼저 띄워 dev 런타임을 그 default 세션에 묶는다(pane 경로) · CORRAL_DEV_CLI(기본 corral — CLI 를 바꾼 일감은 "node <WT>/app/cli/corral.mjs"). <userData>/dev-run.pid 에 pid·lstart·command·userdata(받은 CORRAL_USER_DATA 그대로)·worktree·guarddir·socket·cli·guards 를 남긴다
  set -u
  UD="${CORRAL_USER_DATA:-}"; CHECK_ONLY="${CORRAL_DEV_CHECK_ONLY:-}"; WAIT_S="${CORRAL_DEV_WAIT_S:-180}"; CLI="${CORRAL_DEV_CLI:-corral}"; GW="${CORRAL_DEV_GUARD_WAIT_S:-30}"; BIND="${CORRAL_DEV_BIND:-}"
  for k in $(env | sed -n 's/^\(HERDR_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(CORRAL_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$k"; done
  echo "남은 HERDR_* $(env | grep -c '^HERDR_') 줄 · CORRAL_* $(env | grep -c '^CORRAL_') 줄"
  [ "$(env | grep -c -e '^HERDR_' -e '^CORRAL_')" = 0 ] || { echo "멈춤: HERDR_*·CORRAL_* 를 지우지 못했다"; exit 3; }
  [ -n "$UD" ] || { echo "멈춤: CORRAL_USER_DATA 가 비었다 — 비우면 설치본 userData 를 쓴다"; exit 2; }
  case "$UD" in /*) ;; *) echo "멈춤: CORRAL_USER_DATA 는 절대경로여야 한다 ($UD)"; exit 2 ;; esac
  case "$UD" in */../*|*/..|*/./*|*/.) echo "멈춤: CORRAL_USER_DATA 에 . · .. 칸을 쓰지 않는다 ($UD)"; exit 2 ;; esac
  real() { local p="${1%/}" rest=""; [ -n "$p" ] || p=/
    while [ ! -d "$p" ]; do [ ! -L "$p" ] || return 1; rest="/$(basename "$p")$rest"; p="$(dirname "$p")"; done
    printf '%s%s' "$(cd "$p" && pwd -P)" "$rest"; }
  lc() { printf %s "$1" | tr '[:upper:]' '[:lower:]'; }
  INST="$HOME/Library/Application Support/corral"
  UR="$(real "$UD")" || { echo "멈춤: 경로에 끊어진 심링크가 있다 ($UD)"; exit 2; }
  IR="$(real "$INST")" || IR="$INST"
  UR="${UR#/System/Volumes/Data}"; IR="${IR#/System/Volumes/Data}"   # APFS firmlink 별칭(/System/Volumes/Data/Users/…)을 같은 경로로
  U="$(lc "${UR%/}")"; I="$(lc "${IR%/}")"
  case "$U/" in "$I"/*) echo "멈춤: 설치본 userData 이거나 그 아래다 ($UD → $UR)"; exit 2 ;; esac
  case "$I/" in "$U"/*) echo "멈춤: 설치본 userData 의 위(부모) 폴더다 ($UD → $UR)"; exit 2 ;; esac
  if [ -e "$UD" ]; then
    [ -d "$UD" ] || { echo "멈춤: $UD 가 폴더가 아니다"; exit 2; }
    [ -z "$(ls -A "$UD")" ] || [ -e "$UD/dev-run.log" ] || { echo "멈춤: $UD 가 비어 있지 않고 dev-run 흔적(dev-run.log)도 없다 — 다른 용도의 폴더일 수 있다"; exit 2; }
  fi
  SOCK="${UD%/}/runtime/rpc.sock"; N="$(printf %s "$SOCK" | wc -c | tr -d ' ')"
  [ "$N" -le 100 ] || { echo "멈춤: 소켓 경로가 $N 바이트 — 100 이하로 짧은 CORRAL_USER_DATA 를 준다 ($SOCK)"; exit 2; }
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' || { echo "멈춤: node $(node -v 2>/dev/null) — app 은 22.12 이상이 필요하다(PATH 앞에 새 node)"; exit 2; }
  WT="${WT:-$(git rev-parse --show-toplevel 2>/dev/null)}"; [ -f "$WT/app/package.json" ] || { echo "멈춤: 작업 worktree 를 못 찾았다 (WT=$WT)"; exit 2; }
  GUARD_DIR="$(git -C "$WT" rev-parse --path-format=absolute --git-common-dir)/corral-herdr-dev/"
  guards() { ps -axo pid=,command= | awk -v d="$GUARD_DIR" 'index($2, d) == 1 && $2 ~ /\/target\/debug\/herdr$/ { print $1 }'; }
  RUNNING="$(guards | tr '\n' ' ')"
  [ -z "$RUNNING" ] || { echo "멈춤: guard herdr 서버가 이미 떠 있다(PID $RUNNING) — 다른 dev 실행이 쓰는 중일 수 있다(직렬 자원). 그 실행의 dev-run:stop 을 먼저 친다"
    echo "  pid 파일이 없는 서버면(dev 창을 먼저 닫음·블록 없이 띄운 npm run dev) 사람이 PID·시작 시각을 확인해 자기 것이면 그 PID 에 kill -TERM 한다 — herdr server stop 은 치지 않는다:"
    for g in $RUNNING; do ps -o pid=,lstart=,command= -p "$g" | cut -c1-160; done; exit 5; }
  [ ! -e "$UD/dev-run.pid" ] || { echo "멈춤: $UD/dev-run.pid 가 있다 — 앞 실행의 dev-run:stop 을 먼저 친다"; exit 5; }
  HS="${XDG_CONFIG_HOME:-$HOME/.config}/herdr-dev/herdr.sock"
  PB="$(node -e 'const fs = require("fs"); let j; try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")) } catch (e) { process.stdout.write(e.code === "ENOENT" ? "" : "__corrupt__"); process.exit(0) } const b = j && j.backend; process.stdout.write(b ? `${b.socket} · 세션 ${b.session}` : "")' "$UD/runtime/profile.json")"
  [ "$PB" != __corrupt__ ] || { echo "멈춤: $UD/runtime/profile.json 을 읽을 수 없다(손상) — 앱이 storage_corrupt 로 멈춘다. 다른 CORRAL_USER_DATA 로"; exit 2; }
  if [ -z "$BIND" ]; then   # 바인딩은 profile.json 에 저장돼 다음 기동이 되살린다(app/src/runtime/server.ts restoreBackend) — 바인딩 없는 실행에 그 userData 를 쓰면 묶인 채 뜬다
    [ -z "$PB" ] || { echo "멈춤: $UD/runtime/profile.json 에 바인딩이 저장돼 있다($PB) — CORRAL_DEV_BIND 로 쓴 userData 다. 바인딩 없는 실행은 다른 CORRAL_USER_DATA 로"; exit 2; }
  else
    [ -z "$PB" ] || [ "$PB" = "$HS · 세션 default" ] || { echo "멈춤: $UD/runtime/profile.json 의 바인딩($PB)이 이번 바인딩($HS · 세션 default)과 다르다 — 앱이 backend_conflict 로 멈춘다. 다른 CORRAL_USER_DATA 로"; exit 2; }
  fi
  echo "설치본 런타임(띄우기 전): 소켓 inode $(ls -i "$INST/runtime/rpc.sock" 2>/dev/null | awk '{print $1}') · owner.json $(tr -d '\n' < "$INST/runtime/owner.json" 2>/dev/null | head -c 200)"
  command -v "${CLI%% *}" > /dev/null || { echo "멈춤: CLI($CLI)를 PATH 에서 못 찾는다 — 설치본 shim 을 PATH 에 두거나 CORRAL_DEV_CLI 로 worktree CLI 를 준다"; exit 2; }
  echo "점검 통과 — userData $UD (실제 $UR) · 소켓 $SOCK ($N 바이트) · worktree $WT · node $(node -v) · CLI $CLI ($(command -v "${CLI%% *}")) · 바인딩 사용: $([ -n "$BIND" ] && echo 예 || echo 아니오) · 소켓 $HS"
  [ -z "$CHECK_ONLY" ] || { echo "CORRAL_DEV_CHECK_ONLY — 띄우지 않고 끝낸다"; exit 0; }
  if [ ! -e "$UD" ]; then mkdir -p "$UD" && chmod 700 "$UD" || exit 2; fi
  : >> "$UD/dev-run.log"
  cd "$WT/app" || exit 2
  [ -d node_modules ] || npm ci || { echo "멈춤: npm ci 실패"; exit 4; }
  npm run herdr:guard 2>&1 | tee "$UD/guard-build.log"; [ "${PIPESTATUS[0]}" = 0 ] || { echo "멈춤: herdr:guard 실패 — guard 없이 띄우면 로그인 셸의 herdr 에 붙는다"; exit 4; }
  BPID=""
  if [ -n "$BIND" ]; then   # pane 경로 — 바인딩(CORRAL_BACKEND_SOCKET+CORRAL_SESSION)이 있으면 GUI·런타임 둘 다 그 소켓에 붙고 서버를 띄우지 않으므로 먼저 띄운다
    GBIN="$(sed -n 's/^herdr:guard: .* \(\/[^ ]*\/target\/debug\/herdr\)$/\1/p' "$UD/guard-build.log" | tail -1)"
    case "$GBIN" in "$GUARD_DIR"*) ;; *) echo "멈춤: herdr:guard 출력에서 guard 경로를 못 읽었다($GBIN)"; exit 4 ;; esac
    # 앱이 서버를 띄울 때 하는 env 정리를 서브셸 안에서만 같게 한다 — 목록 원본은 app/src/main/adapter/internal/server.ts serverEnv 와
    # app/src/shared/session-markers.ts(에이전트 세션 마커), 얹는 값은 app/src/main/adapter/internal/pane-env.ts PANE_ENV — 그쪽을 바꾸면 여기도 고친다(HERDR_*·CORRAL_* 는 위에서 이미 지웠다)
    ( for k in $(env | sed -En 's/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_JOB_DIR|CLAUDE_CODE_[A-Za-z0-9_]*|ORCA_AGENT_HOOK_[A-Za-z0-9_]*|npm_config_[A-Za-z0-9_]*|npm_lifecycle_[A-Za-z0-9_]*|ELECTRON_[A-Za-z0-9_]*|VITE_[A-Za-z0-9_]*|NODE_OPTIONS|NODE_ENV|NODE_CHANNEL_FD)=.*/\1/p'); do unset "$k"; done
      export FORCE_HYPERLINK=1
      exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' "$GBIN" server ) >> "$UD/guard-server.log" 2>&1 < /dev/null &
    BPID=$!
    srun() { "$GBIN" session list --json 2> /dev/null | node -e 'let t = ""; process.stdin.on("data", d => t += d).on("end", () => { let ok = false; try { ok = JSON.parse(t).sessions.some(x => x.name === "default" && x.running === true) } catch {} process.exit(ok ? 0 : 1) })'; }
    for i in $(seq 1 40); do [ -S "$HS" ] && srun && break; sleep 0.5; done
    kill -0 "$BPID" 2> /dev/null && [ -S "$HS" ] && srun ||
      { echo "멈춤: guard herdr 서버(PID $BPID)가 20초 안에 소켓 $HS 의 default 세션을 running 으로 내놓지 않았다(서버가 죽었거나 남은 소켓)"; kill -TERM "$BPID" 2> /dev/null; exit 4; }
    echo "바인딩: guard herdr 서버 PID $BPID · 소켓 $HS · 세션 default"
    export CORRAL_BACKEND_SOCKET="$HS" CORRAL_SESSION=default
  fi
  export CORRAL_USER_DATA="$UD"
  echo "띄운다 $(date '+%F %T')"
  perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' npm run dev >> "$UD/dev-run.log" 2>&1 < /dev/null &
  PID=$!
  printf 'pid=%s\nlstart=%s\ncommand=%s\nuserdata=%s\nworktree=%s\nguarddir=%s\nsocket=%s\ncli=%s\nguards=%s\n' "$PID" "$(ps -o lstart= -p "$PID")" "$(ps -o command= -p "$PID")" "$UD" "$WT" "$GUARD_DIR" "$SOCK" "$CLI" "${BPID:+ $BPID}" > "$UD/dev-run.pid"
  echo "npm PID $PID (세션·그룹 리더) · 로그 $UD/dev-run.log"
  desc() { ps -axo pid=,ppid=,pgid= | awk -v g="$PID" '{ p[NR] = $1; pp[NR] = $2; pg[NR] = $3; if ($3 == g) s[$1] = 1 }
    END { do { c = 0; for (i = 1; i <= NR; i++) if (!(p[i] in s) && (pp[i] in s)) { s[p[i]] = 1; c = 1 } } while (c); for (i = 1; i <= NR; i++) if ((p[i] in s) && pg[i] != g) print p[i] }'; }
  OK=0; DEAD=0; END_AT=$(( $(date +%s) + WAIT_S ))
  while [ "$(date +%s)" -lt "$END_AT" ]; do
    kill -0 "$PID" 2>/dev/null || { DEAD=1; break; }
    if $CLI --socket "$SOCK" status --json > "$UD/dev-run.status.json" 2>&1 \
      && node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(j.ok === true && j.result?.runtime?.state === "ready" ? 0 : 1)' "$UD/dev-run.status.json"; then OK=1; break; fi
    sleep 2
  done
  # runtime ready 는 RPC 가 listen 한 시점이다 — guard herdr 서버는 그 뒤에 뜰 수 있어 CORRAL_DEV_GUARD_WAIT_S(기본 30)초까지 더 기다려 기록한다
  for i in $(seq 1 "${GW:-30}"); do MINE="${BPID:+ $BPID}"; for d in $(desc); do for g in $(guards); do [ "$d" != "$g" ] || MINE="$MINE $g"; done; done
    [ -n "$MINE" ] || [ "$OK" != 1 ] && break; sleep 1; done
  echo "status backend: $(node -e 'try { const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(JSON.stringify(j.result?.backend ?? null)) } catch { console.log("읽지 못함") }' "$UD/dev-run.status.json")"
  sed -i '' "s/^guards=.*/guards=$MINE/" "$UD/dev-run.pid"
  cat "$UD/dev-run.status.json" 2>/dev/null; echo
  echo "그룹 $PID 와 자손 (pid pgid ppid command):"; ps -axo pid=,pgid=,ppid=,command= | awk -v g="$PID" -v d=" $(desc | tr '\n' ' ') " '$2 == g || index(d, " " $1 " ") { print }' | cut -c1-160
  echo "이 실행이 띄운 guard herdr 서버:$MINE"
  [ "$DEAD" = 0 ] || { echo "멈춤: npm(PID $PID)이 런타임 ready 전에 끝났다 — $UD/dev-run.log 를 보고 dev-run:stop 으로 정리한다"; exit 6; }
  [ "$OK" = 1 ] || { echo "멈춤: 런타임이 ${WAIT_S}초 안에 ready 가 아니다 — $UD/dev-run.log 를 보고 dev-run:stop 으로 정리한다"; exit 6; }
  echo "ready — dev 런타임 $SOCK"
  ```

  ```bash
  # dev-run:stop — dev-run:start 가 띄운 그룹·그 자손·기록한 guard 서버만 PID 로 끝낸다. 입력: CORRAL_USER_DATA(띄울 때와 같은 값)
  set -u
  UD="${CORRAL_USER_DATA:?띄울 때 준 CORRAL_USER_DATA}"; F="$UD/dev-run.pid"
  [ -f "$F" ] || { echo "멈춤: $F 가 없다 — 이 userData 로 띄운 기록이 없다"; exit 2; }
  PID="$(sed -n 's/^pid=//p' "$F")"; LST="$(sed -n 's/^lstart=//p' "$F")"; WT="$(sed -n 's/^worktree=//p' "$F")"; SOCK="$(sed -n 's/^socket=//p' "$F")"; REC="$(sed -n 's/^guards=//p' "$F")"; CLI="$(sed -n 's/^cli=//p' "$F")"
  GUARD_DIR="$(sed -n 's/^guarddir=//p' "$F")"   # start 가 적은 값 — worktree 가 정리된 뒤에도 쓴다
  case "$GUARD_DIR" in /*/corral-herdr-dev/) ;; *) echo "멈춤: pid 파일에 guarddir= 가 없거나 이상하다($GUARD_DIR) — guard 점검을 못 해 정리 끝을 말할 수 없다"; exit 2 ;; esac
  guards() { ps -axo pid=,command= | awk -v d="$GUARD_DIR" 'index($2, d) == 1 && $2 ~ /\/target\/debug\/herdr$/ { print $1 }'; }
  isguard() { ps -o command= -p "$1" 2>/dev/null | awk -v d="$GUARD_DIR" 'index($1, d) == 1 && $1 ~ /\/target\/debug\/herdr$/ { f = 1 } END { exit !f }'; }
  group() { ps -axo pid=,pgid= | awk -v g="$PID" '$2 == g { print $1 }'; }
  desc() { ps -axo pid=,ppid=,pgid= | awk -v g="$PID" '{ p[NR] = $1; pp[NR] = $2; pg[NR] = $3; if ($3 == g) s[$1] = 1 }
    END { do { c = 0; for (i = 1; i <= NR; i++) if (!(p[i] in s) && (pp[i] in s)) { s[p[i]] = 1; c = 1 } } while (c); for (i = 1; i <= NR; i++) if ((p[i] in s) && pg[i] != g) print p[i] }'; }
  LEAD="$(ps -o command= -p "$PID" 2>/dev/null)"
  [ -z "$LEAD" ] || case "$LEAD" in *npm*|*perl*) ;; *) echo "멈춤: PID $PID 가 띄운 npm 이 아니다($LEAD) — 끝내지 않는다"; exit 7 ;; esac
  [ -z "$LEAD" ] || [ "$(ps -o lstart= -p "$PID")" = "$LST" ] || { echo "멈춤: PID $PID 의 시작 시각($(ps -o lstart= -p "$PID"))이 기록($LST)과 다르다 — PID 재사용, 끝내지 않는다"; exit 7; }
  DET=" $(desc | tr '\n' ' ')"; for g in $REC; do isguard "$g" && case "$DET " in *" $g "*) ;; *) DET="$DET $g" ;; esac; done
  echo "그룹 $PID: $(group | tr '\n' ' ') · 그룹 밖 자손·기록한 guard 서버:$DET"
  [ -z "$(group)" ] || kill -TERM -- "-$PID"
  for i in $(seq 1 15); do [ -z "$(group)" ] && break; sleep 1; done
  [ -z "$(group)" ] || { echo "15초 안에 안 내려가 KILL: $(group | tr '\n' ' ')"; kill -KILL -- "-$PID"; sleep 1; }
  for d in $DET; do kill -TERM "$d" 2>/dev/null; done
  for i in $(seq 1 15); do L=""; for d in $DET; do kill -0 "$d" 2>/dev/null && L="$L $d"; done; [ -z "$L" ] && break; sleep 1; done
  SOCKUP=""; [ -S "$SOCK" ] && ${CLI:-corral} --socket "$SOCK" status --json > /dev/null 2>&1 && SOCKUP=yes
  REST=""; for g in $(guards); do case "$DET " in *" $g "*) ;; *) REST="$REST $g" ;; esac; done
  OPEN="$(lsof -t +D "$UD" 2>/dev/null | sort -u | tr '\n' ' ')"
  echo "남은 것 — 그룹: $(group | tr '\n' ' ') · 자손·guard 서버:${L:-} · dev 소켓 응답: ${SOCKUP:-없음} · dev userData 를 연 프로세스: ${OPEN:-없음}"
  INST="$HOME/Library/Application Support/corral"
  echo "설치본 런타임(정리 뒤): 소켓 inode $(ls -i "$INST/runtime/rpc.sock" 2>/dev/null | awk '{print $1}') · owner.json $(tr -d '\n' < "$INST/runtime/owner.json" 2>/dev/null | head -c 200)"
  if [ -n "$REST" ]; then echo "경고: 기록 밖 guard herdr 서버가 남아 있다 — 끝내지 않았다. 자기 것인지 PID·시작 시각을 확인해 그 PID 에 kill -TERM 한다(herdr server stop 금지):"
    for g in $REST; do ps -o pid=,lstart=,command= -p "$g" | cut -c1-160; done; fi
  [ -z "$(group)" ] && [ -z "${L:-}" ] && [ -z "$SOCKUP" ] && [ -z "$OPEN" ] && [ -z "$REST" ] || { echo "멈춤: 남은 것이 있다 — 정리 끝이 아니다. 위 PID 를 확인해 그 PID 로 끝낸다"; exit 1; }
  mv "$F" "$F.done" && echo "정리 끝 — userData $UD 는 남긴다(지울 때는 그 폴더만)"
  ```

  ```bash
  # dev-run:restart — dev-run:start 로 띄운 dev 앱(npm 그룹)만 끝내고 같은 userData·start 의 띄우는 줄로 다시 띄운다 — guard herdr 서버(guards=)와 그 pane 은 살린다. 입력: CORRAL_USER_DATA(필수 — 띄울 때와 같은 값) · CORRAL_DEV_CHECK_ONLY=1 이면 점검과 끝낼 그룹·주 프로세스·뺄 guard·TERM 전 그룹 밖 자손 목록까지만(신호 0건) · CORRAL_DEV_WAIT_S(다시 띄운 뒤 ready 대기, 기본 180) · CORRAL_DEV_CLI(기본 pid 기록의 cli=). dev 앱 안 pane 에서 치지 않는다(그 셸도 앱 자손 — 조상이 그 그룹이면 멈춘다). 주 프로세스(그룹 안 <worktree=>/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron)에만 먼저 TERM 한다 — 그룹 TERM 은 렌더러까지 직접 죽여 「창이 응답하지 않습니다」 창을 띄운다(CORR-66 F6). 15초 안에 그룹이 안 내려가거나 주 프로세스가 없으면 그룹 TERM, 5초 뒤 남으면 그룹 KILL 하고 계속 띄운다. 주 프로세스 후보가 2개 이상이면 신호 전에 멈춘다. 그룹이 이미 없으면(앱이 먼저 내려감) 끝내기를 건너뛰고 띄우기만 한다 — 그때 dev 소켓이 아직 응답하면 멈춘다. 종료: 0 다시 떠 ready(점검 모드는 점검 통과) · 2 입력·기록 이상·주 프로세스 후보 2개 이상(신호 전) · 3 env 정리 실패 · 6 다시 띄운 npm 이 ready 전에 끝남·CORRAL_DEV_WAIT_S 초과(dev-run.pid 는 이미 새 그룹 — dev-run:stop 으로 정리) · 7 pid= 가 npm·perl 이 아님·PID 재사용·주 프로세스 시작 시각을 못 읽음·TERM 직전에 바뀜(신호 전) · 8 guard 가 내려감·KILL 뒤에도 그룹이 남음·그룹 밖 자손이 안 내려감·앱 없이 dev 소켓이 응답 — 띄우지 않는다
  set -u
  UD="${CORRAL_USER_DATA:-}"; CHECK_ONLY="${CORRAL_DEV_CHECK_ONLY:-}"; WAIT_S="${CORRAL_DEV_WAIT_S:-180}"; CLI_IN="${CORRAL_DEV_CLI:-}"
  for k in $(env | sed -n 's/^\(HERDR_[A-Za-z0-9_]*\)=.*/\1/p; s/^\(CORRAL_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$k"; done
  [ "$(env | grep -c -e '^HERDR_' -e '^CORRAL_')" = 0 ] || { echo "멈춤: HERDR_*·CORRAL_* 를 지우지 못했다"; exit 3; }
  [ -n "$UD" ] || { echo "멈춤: CORRAL_USER_DATA 가 비었다 — 띄울 때 준 값을 준다(비우면 설치본 userData 다)"; exit 2; }
  case "$UD" in /*) ;; *) echo "멈춤: CORRAL_USER_DATA 는 절대경로여야 한다 ($UD)"; exit 2 ;; esac
  real() { local p="${1%/}" rest=""; [ -n "$p" ] || p=/
    while [ ! -d "$p" ]; do [ ! -L "$p" ] || return 1; rest="/$(basename "$p")$rest"; p="$(dirname "$p")"; done
    printf '%s%s' "$(cd "$p" && pwd -P)" "$rest"; }
  lc() { printf %s "$1" | tr '[:upper:]' '[:lower:]'; }
  INST="$HOME/Library/Application Support/corral"
  UR="$(real "$UD")" || { echo "멈춤: 경로에 끊어진 심링크가 있다 ($UD)"; exit 2; }
  IR="$(real "$INST")" || IR="$INST"
  UR="${UR#/System/Volumes/Data}"; IR="${IR#/System/Volumes/Data}"
  U="$(lc "${UR%/}")"; I="$(lc "${IR%/}")"
  case "$U/" in "$I"/*) echo "멈춤: 설치본 userData 이거나 그 아래다 ($UD → $UR) — 설치본 앱은 끝내지 않는다"; exit 2 ;; esac
  case "$I/" in "$U"/*) echo "멈춤: 설치본 userData 의 위(부모) 폴더다 ($UD → $UR)"; exit 2 ;; esac
  F="$UD/dev-run.pid"
  [ -f "$F" ] || { echo "멈춤: $F 가 없다 — 이 userData 로 띄운 기록이 없다(dev-run:start 로 띄운다)"; exit 2; }
  key() { sed -n "s/^$1=//p" "$F"; }
  PID="$(key pid)"; LST="$(key lstart)"; RUD="$(key userdata)"; WT="$(key worktree)"; GUARD_DIR="$(key guarddir)"; SOCK="$(key socket)"; RCLI="$(key cli)"; REC="$(key guards)"
  CLI="${CLI_IN:-${RCLI:-corral}}"
  case "$PID" in ''|*[!0-9]*) echo "멈춤: pid 기록의 pid= 가 숫자가 아니다($PID)"; exit 2 ;; esac
  [ -z "$RUD" ] || [ "${RUD%/}" = "${UD%/}" ] || { echo "멈춤: pid 기록의 userdata=($RUD)가 이번 CORRAL_USER_DATA($UD)와 다르다 — 다른 실행의 기록이다"; exit 2; }
  [ "$SOCK" = "${UD%/}/runtime/rpc.sock" ] || { echo "멈춤: pid 기록의 socket=($SOCK)이 이 userData 의 소켓이 아니다"; exit 2; }
  case "$GUARD_DIR" in /*/corral-herdr-dev/) ;; *) echo "멈춤: pid 기록에 guarddir= 가 없거나 이상하다($GUARD_DIR) — guard 를 가려 살릴 수 없다"; exit 2 ;; esac
  [ -f "$WT/app/package.json" ] && [ -d "$WT/app/node_modules" ] || { echo "멈춤: pid 기록의 worktree=($WT)에 app/package.json·node_modules 가 없다 — 끝낸 뒤 다시 띄울 수 없다"; exit 2; }
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' || { echo "멈춤: node $(node -v 2>/dev/null) — app 은 22.12 이상이 필요하다(PATH 앞에 새 node)"; exit 2; }
  command -v "${CLI%% *}" > /dev/null || { echo "멈춤: CLI($CLI)를 PATH 에서 못 찾는다"; exit 2; }
  HS="${XDG_CONFIG_HOME:-$HOME/.config}/herdr-dev/herdr.sock"
  PB="$(node -e 'const fs = require("fs"); let j; try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")) } catch (e) { process.stdout.write(e.code === "ENOENT" ? "" : "__corrupt__"); process.exit(0) } const b = j && j.backend; process.stdout.write(b ? `${b.socket} · 세션 ${b.session}` : "")' "$UD/runtime/profile.json")"
  [ "$PB" != __corrupt__ ] || { echo "멈춤: $UD/runtime/profile.json 을 읽을 수 없다(손상)"; exit 2; }
  [ -z "$PB" ] || [ "$PB" = "$HS · 세션 default" ] || { echo "멈춤: $UD/runtime/profile.json 의 바인딩($PB)이 guard 소켓($HS · 세션 default)과 다르다 — 앱이 backend_conflict 로 멈춘다"; exit 2; }
  [ -z "$PB" ] || [ -S "$HS" ] || { echo "멈춤: 바인딩 userData 인데 guard 소켓 $HS 가 없다 — guard 가 내려갔다. dev-run:stop 뒤 dev-run:start 로"; exit 2; }
  guards() { ps -axo pid=,command= | awk -v d="$GUARD_DIR" 'index($2, d) == 1 && $2 ~ /\/target\/debug\/herdr$/ { print $1 }'; }
  isguard() { ps -o command= -p "$1" 2>/dev/null | awk -v d="$GUARD_DIR" 'index($1, d) == 1 && $1 ~ /\/target\/debug\/herdr$/ { f = 1 } END { exit !f }'; }
  group() { ps -axo pid=,pgid= | awk -v g="$PID" '$2 == g { print $1 }'; }
  desc() { ps -axo pid=,ppid=,pgid= | awk -v g="$PID" -v x=" ${1:-} " '{ p[NR] = $1; pp[NR] = $2; pg[NR] = $3; if ($3 == g) s[$1] = 1 }
    END { do { c = 0; for (i = 1; i <= NR; i++) if (!(p[i] in s) && (pp[i] in s) && !index(x, " " p[i] " ")) { s[p[i]] = 1; c = 1 } } while (c); for (i = 1; i <= NR; i++) if ((p[i] in s) && pg[i] != g) print p[i] }'; }   # 인자 = 확장을 막을 PID 목록 — 그 PID 와 그 아래는 넣지 않는다
  same() { case "$2|" in *"|$1=$(ps -o lstart= -p "$1" 2>/dev/null)|"*) return 0 ;; esac; return 1; }   # $1 의 지금 시작 시각이 기준값 목록 $2(|pid=lstart…)와 같다
  ms() { perl -MTime::HiRes=time -e 'printf "%d", time * 1000'; }
  tmo() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }   # CLI 한 번에 상한(초)
  LEAD="$(ps -o command= -p "$PID" 2>/dev/null)"
  [ -z "$LEAD" ] || case "$LEAD" in *npm*|*perl*) ;; *) echo "멈춤: PID $PID 가 띄운 npm 이 아니다($LEAD) — 끝내지 않는다"; exit 7 ;; esac
  [ -z "$LEAD" ] || [ "$(ps -o lstart= -p "$PID")" = "$LST" ] || { echo "멈춤: PID $PID 의 시작 시각($(ps -o lstart= -p "$PID"))이 기록($LST)과 다르다 — PID 재사용, 끝내지 않는다"; exit 7; }
  a=$$; while [ -n "$a" ] && [ "$a" -gt 1 ]; do [ "$(ps -o pgid= -p "$a" | tr -d ' ')" != "$PID" ] || { echo "멈춤: 이 셸(PID $$)이 그룹 $PID 의 자손이다 — dev 앱 안 pane 에서 쳤다. 설치본 앱 pane 이나 다른 터미널에서 친다"; exit 2; }; a="$(ps -o ppid= -p "$a" | tr -d ' ')"; done
  GRP="$(group | tr '\n' ' ')"; RAW="$(desc | tr '\n' ' ')"
  DET=" $(desc "$REC" | tr '\n' ' ')"   # TERM 전 그룹 밖 자손 — guards= PID 와 그 아래(pane 셸·에이전트)는 확장에서 막아 넣지 않는다. 비BIND 의 guard 는 앱이 띄운 자손이라 막지 않으면 섞인다
  KEEP=""; for d in $RAW; do case "$DET " in *" $d "*) ;; *) KEEP="$KEEP $d" ;; esac; done
  for d in $DET; do ! isguard "$d" || { echo "멈춤: 그룹 밖 자손 $d 가 guard herdr 서버인데 pid 기록 guards= 에 없다 — 끝내면 pane 을 잃는다. dev-run:stop 으로 정리하고 다시 띄운다"; exit 2; }; done
  DB=""; for d in $DET; do DB="$DB|$d=$(ps -o lstart= -p "$d" 2>/dev/null)"; done
  GB=""; for g in $REC; do isguard "$g" || { echo "멈춤: guard 가 내려갔다 — pane 을 잃었다(guards= 의 $g 가 살아 있는 guard herdr 서버가 아니다). 신호 보내지 않음 — dev-run:stop 뒤 dev-run:start 로"; exit 8; }; GB="$GB|$g=$(ps -o lstart= -p "$g")"; done
  NG0="$(guards | wc -l | tr -d ' ')"
  EL="$WT/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
  MAINS="$(ps -axo pid=,pgid=,command= | awk -v g="$PID" -v m="$EL" '$2 == g { c = $0; sub(/^ *[0-9]+ +[0-9]+ /, "", c); if (c == m || index(c, m " ") == 1) print $1 }' | tr '\n' ' ')"   # 명령줄 첫 칸이 정확히 EL 인 그룹 멤버
  NM="$(echo $MAINS | wc -w | tr -d ' ')"; MP=""; ML=""
  case "$NM" in
    0) echo "주 프로세스: 후보 0개 — 그룹 $PID 에 $EL 이 없다(앱이 없거나 아직 안 떴다)${GRP:+ — 주 TERM 없이 그룹을 끝낸다}" ;;
    1) MP="${MAINS% }"; ML="$(ps -o lstart= -p "$MP")"
       [ -n "$ML" ] || { echo "멈춤: 주 프로세스 $MP 의 시작 시각을 읽지 못했다 — 그새 내려갔을 수 있다. 신호 보내지 않음 — 다시 친다"; exit 7; }   # 빈 값이면 TERM 직전 재대조가 "" = "" 로 통과한다
       echo "주 프로세스: PID $MP · 시작 $ML · $EL" ;;
    *) echo "멈춤: 그룹 $PID 에 주 프로세스 후보가 ${NM}개다(${MAINS% }) — 어느 것에 TERM 할지 모른다. 신호 보내지 않음"; for m in $MAINS; do echo "  후보: $(ps -o pid=,ppid=,lstart=,command= -p "$m" | cut -c1-200)"; done; exit 2 ;;
  esac
  echo "끝낼 그룹 $PID: ${GRP:-없음} · 뺄 guard(guards=):${REC:- 없음} · TERM 전 그룹 밖 자손(원목록): ${RAW:-없음} · guard 와 그 아래를 뺀 자손(끝낸다):${DET% } · 살리는 guard·그 아래:${KEEP:- 없음}"
  for g in $REC; do echo "  guard 기준값: $(ps -o pid=,ppid=,lstart=,command= -p "$g" | cut -c1-200)"; done
  echo "바인딩: ${PB:-없음(비BIND)} · guard herdr 서버 수 $NG0 · 설치본 런타임(끝내기 전): 소켓 inode $(ls -i "$INST/runtime/rpc.sock" 2>/dev/null | awk '{print $1}') · owner.json $(tr -d '\n' < "$INST/runtime/owner.json" 2>/dev/null | head -c 200)"
  echo "점검 통과 — userData $UD · worktree $WT · CLI $CLI · pid 기록 userdata= ${RUD:-없음(옛 기록 — 다시 쓸 때 넣는다)}"
  [ -z "$CHECK_ONLY" ] || { echo "CORRAL_DEV_CHECK_ONLY — 신호 없이 끝낸다"; exit 0; }
  if [ -n "$GRP" ]; then
    GT=""
    if [ -n "$MP" ]; then
      [ "$(ps -o lstart= -p "$MP" 2>/dev/null)" = "$ML" ] || { echo "멈춤: 주 프로세스 $MP 의 시작 시각이 점검 때($ML)와 다르다 — PID 재사용이거나 그새 내려갔다. 신호 보내지 않음 — 다시 친다"; exit 7; }
      T0="$(ms)"; kill -TERM "$MP"; echo "주 프로세스 TERM $(date '+%F %T') (ms $T0): PID $MP"
      while [ -n "$(group)" ] && [ $(( $(ms) - T0 )) -lt 15000 ]; do sleep 0.2; done
      [ -z "$(group)" ] || GT="주 TERM 뒤 $(( $(ms) - T0 ))ms — 15초 안에 안 내려감"
    else T0="$(ms)"; GT="주 프로세스 없음"; fi
    if [ -n "$GT" ]; then
      T1="$(ms)"; GL="$(group | tr '\n' ' ')"; kill -TERM -- "-$PID"; echo "그룹 TERM $(date '+%F %T') (ms $T1 · $GT): $GL"
      while [ -n "$(group)" ] && [ $(( $(ms) - T1 )) -lt 5000 ]; do sleep 0.2; done
      if [ -n "$(group)" ]; then T2="$(ms)"; echo "5초 안에 안 내려가 그룹 KILL $(date '+%F %T') (ms $T2 · 그룹 TERM 뒤 $(( T2 - T1 ))ms): $(group | tr '\n' ' ')"; kill -KILL -- "-$PID"
        for i in 1 2 3 4 5; do [ -z "$(group)" ] && break; sleep 1; done
        [ -z "$(group)" ] || { echo "멈춤: KILL 뒤 5초에도 그룹이 남았다($(group | tr '\n' ' ')) — 띄우지 않는다"; exit 8; }
      fi
      echo "그룹 내려감 $(date '+%F %T') (첫 TERM 뒤 $(( $(ms) - T0 ))ms)"
    else echo "그룹 내려감 $(date '+%F %T') (주 TERM 뒤 $(( $(ms) - T0 ))ms) — 정상 경로, 그룹 신호 없음"; fi
  else
    [ -S "$SOCK" ] && tmo 10 $CLI --socket "$SOCK" status --json > /dev/null 2>&1 && { echo "멈춤: 그룹 $PID 가 없는데 dev 소켓이 응답한다 — 기록 밖 앱이 이 userData 를 쓰는 중이다"; exit 8; }
    echo "그룹 $PID 가 이미 없다(앱이 먼저 내려감) — 끝내기를 건너뛰고 띄우기만 한다"
  fi
  for d in $DET; do ! same "$d" "$DB" || kill -TERM "$d" 2>/dev/null; done
  L=""; for i in $(seq 1 15); do L=""; for d in $DET; do kill -0 "$d" 2>/dev/null && same "$d" "$DB" && L="$L $d"; done; [ -z "$L" ] && break; sleep 1; done
  [ -z "$L" ] || { echo "멈춤: 그룹 밖 자손이 15초 안에 안 내려갔다:$L — 띄우지 않는다. PID 를 확인해 그 PID 로 끝낸 뒤 다시 친다"; exit 8; }
  for g in $REC; do kill -0 "$g" 2>/dev/null && isguard "$g" && same "$g" "$GB" || { echo "멈춤: guard 가 내려갔다 — pane 을 잃었다(guards= 의 $g). 다시 띄우지 않는다 — dev-run:stop 뒤 dev-run:start 로"; exit 8; }; done
  echo "guard 생존:${REC:- 없음} · guard herdr 서버 수 끝내기 전 $NG0 → 뒤 $(guards | wc -l | tr -d ' ')"
  [ -z "$PB" ] || export CORRAL_BACKEND_SOCKET="$HS" CORRAL_SESSION=default
  export CORRAL_USER_DATA="$UD"
  cd "$WT/app" || exit 2
  echo "다시 띄운다 $(date '+%F %T') — 바인딩 사용: $([ -n "$PB" ] && echo 예 || echo 아니오)"
  perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' npm run dev >> "$UD/dev-run.log" 2>&1 < /dev/null &
  NPID=$!
  printf 'pid=%s\nlstart=%s\ncommand=%s\nuserdata=%s\nworktree=%s\nguarddir=%s\nsocket=%s\ncli=%s\nguards=%s\n' "$NPID" "$(ps -o lstart= -p "$NPID")" "$(ps -o command= -p "$NPID")" "$UD" "$WT" "$GUARD_DIR" "$SOCK" "$RCLI" "$REC" > "$F"
  echo "새 npm PID $NPID (세션·그룹 리더) · $F 다시 씀(pid·lstart·command 새 값 · userdata= · 나머지 옛 값)"
  OK=0; DEAD=0; END_AT=$(( $(date +%s) + WAIT_S ))
  while [ "$(date +%s)" -lt "$END_AT" ]; do
    kill -0 "$NPID" 2>/dev/null || { DEAD=1; break; }
    if tmo 10 $CLI --socket "$SOCK" status --json > "$UD/dev-run.status.json" 2>&1 \
      && node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(j.ok === true && j.result?.runtime?.state === "ready" ? 0 : 1)' "$UD/dev-run.status.json"; then OK=1; break; fi
    sleep 2
  done
  [ "$DEAD" = 0 ] || { echo "멈춤: 새 npm(PID $NPID)이 런타임 ready 전에 끝났다 — $UD/dev-run.log 를 보고 dev-run:stop 으로 정리한다"; exit 6; }
  [ "$OK" = 1 ] || { echo "멈춤: 런타임이 ${WAIT_S}초 안에 ready 가 아니다 — $UD/dev-run.log 를 보고 dev-run:stop 으로 정리한다"; exit 6; }
  echo "ready $(date '+%F %T') — dev 런타임 $SOCK · 새 그룹 $NPID"
  ```

## 설치본 네이티브 관문 (사용자 설치본을 CDP·계측 소켓으로 조작·관측할 때)

**범위**: 위 「dev 실행 관문」 의 예외 일감과 출고 관문(release §3)이다 — 그 밖의 작업 관문은 dev 실행으로 센다(LIFE-870).

- **손 떼기 요청 = 키 + 포인터 + 시간.** 시작 전에 「키보드를 치지 않고, 포인터를 창 밖에 두고, N 분」을 받는다 — 창 위 포인터의 스크롤·hover 도 합성 입력과 섞여 회차를 무효로 만든다.
  실입력 칸(사용자가 창에 손을 대야 하는 회차)만 예외로 적는다. 닫힘·선택 변경을 감지하면 다투지 말고 멈춘다.
- **「X 가 뜰 때까지」 대기는 대상 정체(선택된 worktree·보기)를 같이 단언한다** — 「못 봤다」와 「다른 대상을 봤다」를 가른다.
  사이드바 worktree 카드는 페이지 안 `element.click()` 으로는 골라지지 않는다 — 계측 소켓 `click` 명령으로 카드의 이름 요소(`.worktree-name`)를 누른다. 카드 한가운데를 누르면 작업 제목 줄이 눌려 작업 화면으로 넘어간다. 창에 포커스가 없으면 첫 클릭은 버려질 수 있다. 질문에 사람이 답하는 순간에도 고른 worktree 가 바뀌니, 답을 받으면 대상을 다시 고르고 잠깐 안정되는지 본 다음 잰다 (LIFE-683).
- **「쓰기 0」 은 main 쪽 trace 와 양성 대조로 본다** — contextBridge 로 노출된 렌더러 API 는 얼어 있어 렌더러 쪽 쓰기 가드를 걸 수 없다. main 쪽 IPC trace 로 사후 검출하고 양성 대조(읽기 응답 ≥ 1, 보낸 요청 id 전부가 trace 에 있음)를 붙인다. trace 를 거치지 않는 IPC 는 판정표에 공백으로 둔다.
  파일·ref 해시로 보는 쓰기 0 관문은 관문 안의 모든 git 호출(오라클 포함)에 `--no-optional-locks` 를 붙인다 — 오라클 `git status` 가 index 를 고쳐 써서 제품 탓으로 깨진다 (LIFE-711·830).
- **코디 pane 은 화면 캡처(`screencapture`)·System Events 가 막힌다** — 캡처·DOM·IPC 는 CDP 로, 창 표시는 CGWindowList(권한 불필요)로 보고, 앱 종료는 osascript `quit` 으로 한다(허용됨). 사용자 로그 `corral.ndjson` 은 기가바이트 크기라 마지막 몇 줄 대신 바이트 위치로 잘라 읽는다 (LIFE-600·624).
- **교체·재기동은 최소 환경으로 띄우고 종료→교체→기동·해시를 한 절차로 묶는다.** 셸의 `open -a` 는 호출 셸 환경(PATH 포함)을 앱에 넘기므로 PATH 가 판정 조건이면
  `env -i HOME USER LOGNAME TMPDIR PATH=/usr/bin:/bin:/usr/sbin:/sbin open -a …` 로 띄우고 `ps eww` 로 앱 PATH 를 찍는다(로케일·셸 환경이 판정 조건인 관문은 Finder 기동 env 를 따로 찍는다).
  공유 설치본은 끈 사이 다른 주체가 띄울 수 있어 종료→교체→기동을 한 명령으로 묶고, 교체 전 GUI 잠금을 잡아 형제 코디에게 알린다. 설치본 해시는 방식까지 적고, 새 기동은 새 pid 로 단언한다.
  앱만 재기동하는 블록은 코디가 세션을 떼어(setsid·nohup, 출력은 파일) 직접 돌릴 수 있다 — herdr 서버가 앱과 별개라 코디 pane 이 산다. 손 넘김은 GUI 조작·외부 쓰기·herdr 서버 재기동만.
- **종료는 멈출 수 있다** — `--remote-debugging-port` 로 띄운 설치본은 osascript quit 에 끝나지 않고 CDP 도 빈 응답이 될 수 있다(원인 미확정). 교체 스크립트는 옛 PID 가
  정해진 시간 안에 내려가지 않으면 덮어쓰지 않고 멈춘다. 끝내는 것은 샘플(`sample <pid>`)을 남긴 뒤 그 PID 만 TERM→KILL. (LIFE-624·520·813·811·812)
- **CDP 로 시간을 재거나 누르는 회차는 창이 보일 때만 센다** — 창이 숨겨지면(최소화·숨김 — `document.visibilityState === 'hidden'`) 렌더러 타이머와 CDP 마우스 입력이 초 단위로 늦어져 지연·연타 회차가 무효다. 다른 창에 덮인 가림은 `visibilityState` 가 `visible` 로 남을 수 있어 그 값만으로 보임을 단언하지 못한다 — 가림은 창 z-order 로 본다(LIFE-854). 회차 전에 보임을 단언하고 연타·끼어들기는 페이지 안 DOM 이벤트로 한다.
  클릭 좌표는 화면에 보이는 사각형 안에서 고르고(스크롤 컨테이너 안 요소는 사각형이 화면 밖까지 뻗는다) `elementFromPoint` 가 대상 안인지 단언한 뒤 누른다 — 결과는 상태 변화로 확인한다. (LIFE-803·808)
- **입력 금지의 사유는 키 입력이 그 순간 포커스 pane 으로 새는 것이다** — 마우스 이벤트(⌘ 는 `modifiers`)만 쓰고 누르는 자리를 코디가 만든 셸 pane 출력으로 한정하면 사용자 pane·에이전트 TUI 에 입력이 들어가지 않는다. 화면 전환은 CLI(`terminal switch`)로.
  계측 소켓 `click` 은 창 배율이 1 이 아니면 다른 요소를 누른다 — CDP `Input.dispatchMouseEvent`(CSS px)와 수신 대상 단언을 쓴다. 안 통하는 자리: 마우스 리포팅이 켜진 pane, 키 입력·OS 입력 경로가 판정 대상인 회차. (LIFE-835·802)
- **OS 대화상자 회차는 그 앱 창 어디에도 키 입력 금지 — 마우스로만.** 모달은 뜨는 순간 키 포커스를 가져가 사용자가 같은 앱의 다른 pane 에 친 Enter·Esc 가 답이 된다. 열기 전 입력 유휴를 확인하고, 회차마다 앱 로그의 선택값·기록기·사용자 보고를 대조한 뒤 다음 회차를 열고, 확인 질문은 대화상자가 닫힌 뒤에 묻는다.
  사람이 답을 치는 pane 이 대상 앱 안에 있으면 답할 때마다 그 pane 의 worktree 가 활성이 된다 — 단계마다 「대상 카드 먼저 → 화면의 대상 이름 확인」을 넣고 동작 로그의 대상으로 회차를 대조한다. (LIFE-829·831)
- **앱 본체 PID 는 「인자 없음 또는 `--` 로 시작하는 플래그」로 가른다** — CLI shim 이 같은 실행 파일을 node 모드로 쓰므로 「끝 고정·인자 허용」 패턴은 다른 일감의 CLI 대기까지 잡는다. macOS 에는 `setsid` 명령이 없다 — 세션 떼기는 perl `POSIX::setsid` 로. (LIFE-834·831)
- **ad-hoc 서명 헬퍼를 다시 빌드하면 TCC 권한이 초기화된다** — 설치본을 교체하는 라운드마다 권한 창이 다시 뜨고, 거부 회차 뒤엔 사용자가 직접 다시 켜야 한다. 권한 회차(허용·거부)는 마지막 설치본에서 한 번에 몰고 거부 회차는 맨 끝에 둔다. 정식 서명을 붙이면 이 줄을 지운다. (LIFE-834)
- **dev 빌드와 브랜치 dmg 설치본(출고 서명과 다름)은 키체인 허용 대화상자가 뜬다** — 손 떼기를 받을 때 「뜨면 『허용』 한 번 — 『항상 허용』은 누르지 않는다」를 같이 알리고, 워커는 대화상자를 누르지 않고 멈춘다. 기다릴 때는 상한(예: 10분)을 두고, 넘기면 앱을 띄운 채 멈춰 알린다. (LIFE-859)
- 안 통하는 자리: 창 없는 serve 관문(입력 혼입 없음), 폰 실기기 회차(맥 손 떼기와 별개), orca·bare 매핑(설치본 CDP 관문 없음). (LIFE-683·745·755)

## herdr 동작 (관측 — 공식 계약 아님)

버전 이름이 붙은 줄은 그 버전에서 관측한 것이다(`done`·report-agent·재기동 id·worktree 부모는 herdr 0.9.0). 버전이 바뀌면 다시 잰다.

- **`done` 은 「idle 인데 아직 안 본 것」이다** — 포커스는 곧 seen 이라 포커스된 pane 은 `done` 을 건너뛰고 바로 `idle` 이 된다.
  `done` 전이를 재려면 다른 탭을 먼저 포커스하고 프롬프트를 넣는다 — 모르면 「done 이 안 뜬다」를 구현 결함으로 오진한다. corral `pane.focus` 가 seen 을 찍는다 (LIFE-456).
- **provider 없이 `done` pane 만들기** — 포커스 안 된 셸 pane 에 `herdr pane report-agent --source <id> --agent claude --state working --seq 1 <pane>` 을, 몇 초 뒤 `--state idle --seq 2` 로 다시 보내면
  `agent_status: done` 이 선다. provider CLI 를 띄우지 않아 사용자 설정 쓰기가 생기지 않는다 — 상태 점·보존 행만 필요한 관문에 먼저 쓴다.
  transcript 가 없어 폰 목록의 안 읽음(완료 점)은 생기지 않는다 — 폰 완료 표시를 보려면 실제 에이전트가 일해야 한다. 지시 재료 없이 접두어가 붙은 행만 있으면 되는 관문은 상태를 `unknown`(확인 불가)이나 `blocked` 로 보고한다 (LIFE-467·587).
- **재기동과 id** — 서버 재기동 뒤 살아남은 탭 id 는 그대로고, 닫았던 워크스페이스의 id 는 재기동하고 나면 새로 연 워크스페이스가 다시 가져간다(서버 수명 안에서는 재사용 없음).
  workspace 메타데이터 토큰은 재기동에 사라지고 pane terminal id 는 매번 새로 생긴다. herdr id 를 저장 키로 쓰는 설계나 리뷰는 「유실」 보다 「잘못 붙음」 을 먼저 본다 (LIFE-507).
- **linked worktree 는 부모(main) workspace 와 함께만 열린다** — `cwd` 로 열어도 서버가 부모를 자동으로 열고 응답에 알리지 않는다(상류는 고치지 않기로 닫았다).
  corral 은 부모를 명시적으로 열고 「herdr 제약」 안내를 띄운다 — 딸림 기본 탭은 숨기지 않는다(상태 왜곡 금지). 회피는 헛수고이고 표시 계층에서만 다룬다 (LIFE-356).
- **본체·코디 세션도 herdr pane 안이다** — 그 pane 에서 herdr 서버를 멈추면(`herdr server stop`) 명령을 친 세션이 끝나기 전에 같이 죽는다. herdr 서버 재기동이 필요하면 사용자에게
  ① 이유(앱을 꺼도 예전 herdr 서버는 남는다) ② corral 밖에서 터미널을 여는 방법 ③ 줄별 기대 출력을 처음부터 함께 준다. 재기동했으면 herdr 프로세스 번호와 시작 시각이 달라졌는지부터 확인한다.
  재기동 앞서 있던 pane 은 `terminal prompt`(corral) 가 `agent_not_found` 로 거절하니 `herdr agent prompt` 를 쓴다 (LIFE-772).

## provider CLI 가 스스로 하는 일 (관문 설계 때 알 것)

줄 안에 적힌 버전·날짜에서 관측한 것이다. 그 도구 버전이 바뀌면 관문에 쓰기 전에 다시 잰다.

- **Claude Code 는 홈의 `.claude.json` 을 수시로 다시 쓴다** — 실행 중인 코디·워커·리뷰어 세션 자신이 쓰므로, provider 설정 무변경을 보는 전후 해시 목록에 넣으면
  판정이 흐려진다. 목록에서 빼거나, 넣으면 관문 전 바이트 사본을 두고 차이 줄을 대조한다 (LIFE-561).
- **codex 는 띄우기만 해도 자기 `config.toml` 을 고친다** — 대화형 TUI 는 안내 표시 횟수 카운터를, `codex exec` 는 처음 보는 cwd 의 신뢰 수준 줄을 더한다.
  업데이트 안내를 끄는 `-c` 로는 막히지 않는다. codex 를 띄우는 네이티브 관문은 시작하기 전에 그 파일 전체를 백업하고, 원복 때 차이가 그 줄뿐인지 본 뒤 백업 바이트로 되돌리고 기록한다 (LIFE-467).
- **codex 기동 반짝임 재현** — 프롬프트 없이 `unknown → working → idle` 을 결정적으로 보려면 설정 파일 대신 런타임 덮어쓰기로 느린 MCP 를 붙인다:
  `codex -c check_for_update_on_startup=false -c 'mcp_servers.slow.command="sleep"' -c 'mcp_servers.slow.args=["8"]' -c mcp_servers.slow.startup_timeout_sec=6` — 설정 파일 무변경·토큰 0.
  claude 는 같은 덮어쓰기로 반짝이지 않았다. herdr 의 codex 세션 참조는 첫 프롬프트 때에야 오고 에이전트가 끝나도 pane 에 남는다(같은 pane 재기동은 옛 참조를 들고 뜬다) —
  claude 는 다시 띄우자마자 참조가 새것으로 바뀐다 (LIFE-502).
- **codex 업데이트 안내는 첫 화면 뒤 비동기로 뜬다** — 첫 관측이 입력 프롬프트여도 그 뒤 안내가 떠서 주입의 Enter 가 기본 선택 「Update now」 를 고르면 사용자 provider 환경에 설치가 써진다(LIFE-462).
  corral 이 만드는 감독 기동 argv 에는 `-c check_for_update_on_startup=false` 가 없다 — 업데이트 안내가 뜨는 버전 간격에서는 모델과 무관하게 감독 기동이 주입 미확정으로 멈춘다(LIFE-713 — 3회). argv 보강은 별도 일감 후보. 대처는 사용자 설정에 `check_for_update_on_startup = false` 를 두도록 제안하거나(`.agents/agent-tools.md` — 코디가 직접 쓰지 않는다), 2단 기동(`terminal create` → 화면 읽기 → 주입, `supervised-worker.md`)을 쓰는 것이다.
  본문을 넣기 바로 전에 화면을 한 번 더 읽는 것은 2단 기동에서만 할 수 있다 — 한 호출 `worker-start` 는 준비와 주입 사이에 화면을 볼 자리가 없으니 사용자 설정 쪽에 기댄다. `-c` 를 직접 붙이는 것은 codex 를 손으로 띄우는 재현 명령(위 「codex 기동 반짝임 재현」)에서만 맞다.
- **Claude Code 토큰 사용량은 세션 기록에서 센다** — `assistant` 레코드의 `message.usage` 를 `message.id` 로 중복 제거해 합산하고(한 응답이 여러 레코드로 나뉜다), 컴팩션은 `system` 레코드 `subtype: compact_boundary` 로 센다. `/cost` 는 Max 구독에서 금액을 보이지 않는다. 파일 하나의 비용은 크기 × 그 뒤 남은 호출 수다 — 줄이는 길은 다이제스트·부분 읽기·재독 안 함 (LIFE-394).
- **Claude Code 는 `/exit` 로 끝낸 다음 「Resume this session」 안내를 화면에 남기지 않는다** — 종료 감지는 입력줄(`❯`)이 사라지는 것으로 본다 (LIFE-690).
- **Claude Code 서브에이전트가 띄운 하위 팀원은 세션 목록에 남는다** — 프로세스를 끝내거나 팀 명단 파일을 지워도 목록에서 빠지지 않는다. 남아 있는 팀원은 `ListAgents` 로 찾아
  `TaskStop`(`<이름>@<팀>`)으로 끝낸다. 조사 위임 지시에는 「하위 위임 금지, 결과 파일을 먼저 쓴다」 를 넣는다 — 재촉 메시지는 그 팀을 다시 살린다 (LIFE-564).
- **Claude Code 의 질문 상자(AskUserQuestion) Esc 는 턴을 끝낸다** — 2.1.296 은 Esc 를 도구 거절(`is_error`) + `[Request interrupted by user for tool use]` 로 기록하고 다음 지시를 기다린다. 「질문만 건너뛰고 이어 가기」 가 아니다 — 건너뛰기를 설계할 때 이 뜻을 기준에 적고, 판이 바뀌면 기록 모양을 다시 잰다 (CORR-51).
- **Claude Code 는 이미 신뢰한 폴더의 하위를 신뢰한 것으로 보아 trust 창을 띄우지 않는다** — `/tmp`(=`/private/tmp`)·홈 아래가 그랬다(버전 미기록). 「창 없음」 으로 판정하기 전에 새 집에서 창이 뜨는지 양성 대조를 먼저 보고, 시험 집은 홈·`/tmp` 밖, macOS 의 사용자 공용 폴더(Shared) 아래 짧은 경로에 둔다. 수락하면 Claude 가 홈의 `.claude.json` 에 항목을 스스로 쓰므로 그 목록을 남긴다 (CORR-51).
