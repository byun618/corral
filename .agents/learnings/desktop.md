# desktop learnings

Last reviewed: 2026-12-28

## Electron 스크립트로 창을 여러 번 실을 때는 창 하나를 재사용한다

- **Scope:** `app/scripts/**` 의 Electron 메인 스크립트(합성 DOM·격리 하네스)
- **Learning:** 마지막 창을 닫으면 `window-all-closed` 기본 동작으로 앱이 종료에 들어가 다음 `loadURL` 이 싣기 실패로 보인다. 창 하나를 재사용하거나 빈 `window-all-closed` 처리기를 건다. ESM 메인은 top-level await 대신 `whenReady().then(...)` 으로 본문을 돌린다. 원인을 모르겠으면 두 번째로 헛돌기 전에 가장 작은 스크립트로 반씩 잘라 찾는다.
- **Evidence:** LIFE-467 — 싣기 실패를 URL·샌드박스 탓으로 보고 10회를 헛돌았다.
- **Disposition:** 공용 Electron 하네스 러너가 생기면 그 기본값.
- **Observed:** 2026-09-30 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## 가로챈 keyDown 뒤 char 만 보내는 합성 입력은 버려진다

- **Scope:** main `before-input-event` 가 막는 단축키 뒤에 제어 소켓·CDP 합성 입력으로 글을 넣는 하네스
- **Learning:** main 이 keyDown 을 막으면 그 뒤로 다음 keyDown 이 올 때까지 Chromium 이 char 이벤트를 무시한다 — char 만 보내는 입력은 입력칸에 안 들어가 제품 회귀처럼 보인다. 가로채는 단축키 뒤에는 무해한 keyDown(Shift)을 먼저 보낸다. 실제 키보드는 keyDown 이 늘 앞서 해당 없다.
- **Evidence:** LIFE-592 — 실패한 회차의 원인은 제품이 아니라 하네스였다 — keydown·input 이벤트가 한 번도 없었다.
- **Disposition:** 하네스 입력 도우미의 기본 동작.
- **Observed:** 2026-10-14 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## 렌더러 reload 로 빌드를 바꾸는 드라이버는 조용히 불발한다

- **Scope:** 관문 드라이버의 빌드 전환, main 의 will-navigate 가드(`app/src/main/index.ts`)
- **Learning:** 렌더러가 부른 `location.reload()` 도 main 의 will-navigate 가드가 막는다 — 빌드를 갈아 끼운 뒤 eval 로 reload 하는 드라이버는 화면이 예전 빌드 그대로인 채 회차를 진행한다. 빌드 전환은 Electron 재기동(herdr 서버는 살린다)으로 하고 전환 뒤 번들 이름 비교를 둔다.
- **Evidence:** LIFE-690 — 고친 빌드로 돌린 줄 알았던 회차가 모두 기준선 렌더러였고, 번들 이름을 비교해서야 드러났다.
- **Disposition:** 관문 드라이버 공용 재기동 스크립트가 생기면 그 안.
- **Observed:** 2026-10-22 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## 격리 창·OS 입력 관문은 사용자 입력과 섞인다

- **Scope:** 격리 Electron 인스턴스를 창으로 띄우는 관문, CGEvent·OS 클립보드·창 activate 를 쓰는 관문
- **Learning:** 격리 실행이 나누는 것은 userData 와 소켓뿐이고 OS 키보드 포커스는 같이 쓴다 — 창이 앞으로 오면 사용자 타이핑이 그쪽으로 새고, 하네스의 합성 키가 사용자 앱에 들어갈 수 있다(`open -g` 로도 Electron 이 스스로 활성화한다). 런타임만 필요하면 창 없는 serve 로, 붙여넣기는 렌더러 합성 paste 이벤트로 잰다. OS 입력이 꼭 필요하면 매 입력 직전 HID 유휴 시간이 20초 이상인지(`ioreg -c IOHIDSystem` 의 HIDIdleTime)와 맨 앞 앱이 대상인지 확인하고 클립보드를 회차마다 저장·복원한다. GUI 회차는 기동 전에 손 넘김을 받고, 회차 뒤 격리 로그의 입력·포커스 수를 기록한다.
- **Evidence:** LIFE-505 사용자 입력이 격리 pane 으로 들어갔다. LIFE-603 사용자 Enter 가 격리 pane 의 신뢰 대화상자를 수락했다. LIFE-670.
- **Disposition:** 격리 관문 절이 corral-notes 에 생기면 그리로.
- **Observed:** 2026-10-15 · 확인 못 함 · 확인 못 함 (자동 메모리에서 이관 — 역할·모델 기록 없음, 날짜는 메모리 기록일)

## Electron 앱을 신호로 끝낼 때는 주 프로세스에만 TERM 한다

- **Scope:** Electron 앱(dev·설치본)을 스크립트로 끝내는 자리 — `dev-run:*` 블록, 출고 때 설치본 교체, 시험 하네스
- **Learning:** 프로세스 그룹에 TERM 을 보내면 도우미(렌더러 포함)가 먼저 죽어, 종료를 가로챈 주 프로세스가 렌더러 답을 못 받고 「창이 응답하지 않습니다」 창에서 멈춘다. 주 프로세스에만 TERM 하면 창 없이 스스로 내려가고 자식(npm·electron-vite)도 따라 끝난다 — 그룹 신호는 시간 제한 뒤의 안전망으로만 쓴다.
- **Evidence:** CORR-66 — 주 프로세스만 TERM 7회 모두 0.3초 안 정상 종료, 그룹 TERM 은 렌더러를 16ms 안에 죽이고 3초 뒤 창. v0.15.3 설치본 교체 때 60초 안에 안 내려간 건이 같은 원인인지는 미확인.
- **Disposition:** 설치본 교체 스크립트가 그룹·앱 전체에 신호를 보내면 같은 문제 — 그 자리를 고치는 일감이 생기면 그 스크립트·release 스킬.
- **Observed:** 2026-12-29 · 코디·구현 워커 · claude-opus-5-5
