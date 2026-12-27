# desktop learnings

Last reviewed: 2026-12-28

## Electron 스크립트로 창을 여러 번 실을 때는 창 하나를 재사용한다

- **Scope:** `app/scripts/**` 의 Electron 메인 스크립트(합성 DOM·격리 하네스)
- **Learning:** 마지막 창을 닫으면 `window-all-closed` 기본 동작으로 앱이 종료에 들어가 다음 `loadURL` 이 싣기 실패로 보인다. 창 하나를 재사용하거나 빈 `window-all-closed` 처리기를 건다. ESM 메인은 top-level await 대신 `whenReady().then(...)` 으로 본문을 돌린다. 원인이 안 보이면 두 번 헛돌기 전에 최소 스크립트로 이분한다.
- **Evidence:** LIFE-467 — 싣기 실패를 URL·샌드박스 탓으로 보고 10회를 헛돌았다.
- **Disposition:** 공용 Electron 하네스 러너가 생기면 그 기본값.
- **Observed:** 2026-09-30 · 워커 · 확인 못 함(자동 메모리에서 이관 — 모델 기록 없음)

## 가로챈 keyDown 뒤 char 만 보내는 합성 입력은 버려진다

- **Scope:** main `before-input-event` 가 막는 단축키 뒤에 제어 소켓·CDP 합성 입력으로 글을 넣는 하네스
- **Learning:** main 이 keyDown 을 막으면 Chromium 이 다음 keyDown 까지 char 이벤트를 버린다 — char 만 보내는 입력은 입력칸에 안 들어가 제품 회귀처럼 보인다. 가로채는 단축키 뒤에는 무해한 keyDown(Shift)을 먼저 보낸다. 실제 키보드는 keyDown 이 늘 앞서 해당 없다.
- **Evidence:** LIFE-592 — 실패 회차의 원인이 하네스였다(keydown·input 이벤트 0 으로 증명).
- **Disposition:** 하네스 입력 도우미의 기본 동작.
- **Observed:** 2026-10-14 · 워커 · 확인 못 함(자동 메모리에서 이관 — 모델 기록 없음)

## 렌더러 reload 로 빌드를 바꾸는 드라이버는 조용히 불발한다

- **Scope:** 관문 드라이버의 빌드 전환, `app/src/main/index.ts` will-navigate 가드
- **Learning:** main 의 will-navigate 가드가 렌더러발 `location.reload()` 를 막아, 렌더러 빌드를 바꾸고 eval reload 로 전환하는 드라이버는 페이지가 안 바뀐 채 회차를 돈다. 빌드 전환은 Electron 재기동(herdr 서버는 살린다)으로 하고 전환 뒤 번들 이름 비교를 둔다.
- **Evidence:** LIFE-690 — 수정본 회차 전부가 기준선 렌더러로 돌아 무효, 번들 이름 비교로 잡혔다.
- **Disposition:** 관문 드라이버 공용 재기동 스크립트가 생기면 그 안.
- **Observed:** 2026-10-22 · 코디 · 확인 못 함(자동 메모리에서 이관 — 모델 기록 없음)

## 격리 창·OS 입력 관문은 사용자 입력과 섞인다

- **Scope:** 격리 Electron 인스턴스를 창으로 띄우는 관문, CGEvent·OS 클립보드·창 activate 를 쓰는 관문
- **Learning:** 격리 프로필은 userData·소켓만 나눌 뿐 OS 키보드 포커스는 공유한다 — 창이 앞으로 오면 사용자 타이핑이 그쪽으로 새고, 하네스의 합성 키가 사용자 앱에 들어갈 수 있다(`open -g` 로도 Electron 이 스스로 활성화한다). 런타임만 필요하면 창 없는 serve 로, 붙여넣기는 렌더러 합성 paste 이벤트로 잰다. OS 입력이 꼭 필요하면 입력 직전 HID 유휴 시간·맨 앞 앱을 확인하고 클립보드를 회차마다 저장·복원한다. GUI 회차는 기동 전에 손 넘김을 받고, 회차 뒤 격리 로그의 입력·포커스 수를 기록한다.
- **Evidence:** LIFE-505 사용자 입력이 격리 pane 으로 들어갔다. LIFE-603 사용자 Enter 가 격리 pane 의 신뢰 대화상자를 수락했다. LIFE-670.
- **Disposition:** 격리 관문 절이 corral-notes 에 생기면 그리로.
- **Observed:** 2026-10-15 · 워커 · 확인 못 함(자동 메모리에서 이관 — 모델 기록 없음)
