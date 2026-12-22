# ui learnings

Last reviewed: 2026-11-24

## 꼭 보여야 할 꼬리는 줄임 비율이 아니라 줄지 않는 칸으로 지킨다

- **Scope:** `app/src/renderer/**` 의 한 줄 말줄임 레이아웃(경로·이름 + 줄 번호·개수 같은 꼬리)
- **Learning:** flex 줄임은 비율 배분이라 `flex-shrink` 를 1000:1 로 줘도 작은 쪽이 0 이 되지 않고, 1px 미만으로 준 칸에서도 말줄임이 끝 글자를 가린다. 꼭 보여야 할 부분은 `flex: 0 0 auto; max-width: 100%` 꼬리 안에 넣고 줄어도 되는 부분만 줄인다.
- **Evidence:** LIFE-811 — 1000:1 로 디렉터리를 먼저 줄였더니 짧은 파일 이름이 늘 한 글자 잘렸다. 꼬리 고정으로 바꾼 뒤 잘림 0.
- **Disposition:** 같은 레이아웃 결함이 다시 나면 `.agents/rules/coding.md`.

## macOS 홀드형 단축키는 수식 키 keyup 과 키 반복으로 판정하고, 뗀 뒤 남은 반복을 막는다

- **Scope:** `app/src/renderer/src/hooks/**`(키 길) · `app/src/main/index.ts`(before-input-event)
- **Learning:** macOS 는 ⌘ 를 누른 채인 글쇠의 keyup 을 버린다 — 홀드 끝은 누를 때 잡은 수식 키의 keyup 으로, 길이는 마지막 키 반복 시각으로 잰다. 수식 키를 먼저 떼면 아직 눌린 글쇠의 반복이 다른 단축키나 글자로 바뀌므로, 그 글쇠의 keyup 까지 반복을 삼키고 main 에서도 「수식 키가 줄어든 반복」만 막는다(더해진 경우는 막으면 Chromium 이 keyUp 을 삼켜 뗌이 사라진다).
- **Evidence:** LIFE-834 — 리뷰 세 라운드에서 세 모양으로 나왔다(⌘ 먼저 뗌·Esc 뒤 뗌·⇧ 먼저 뗌).
- **Disposition:** 다음 홀드형 단축키가 생기면 ADR 또는 `.agents/rules/coding.md`.

## 레이아웃 경계 폭은 CSS 합산이 아니라 base 실측으로 기준에 박는다

- **Scope:** `app/src/renderer/**` 레이아웃 경계(넘침·잘림·줄 바꿈이 시작되는 폭)를 판정 기준에 숫자로 박는 일감, task-coordinate §2
- **Learning:** 폭 경계를 CSS 값 합산으로 계산하면 상위 상자의 테두리·패딩(border-box 의 테두리 등)을 빠뜨리기 쉽다. 경계 숫자를 기준에 박기 전에 base 를 실제 브라우저 레이아웃(창 없는 headless 셸이면 충분)에서 경계 양쪽 폭으로 재고, 그 수치를 기준과 양성 대조에 쓴다.
- **Evidence:** CORR-39 — 「≈260」 계산이 패널 테두리 1px 를 빠뜨려 기준 경계·양성 대조 범위가 1px 틀렸고, 리뷰어 둘이 각자 headless 실측으로 잡았다(실제 261).
- **Disposition:** 다시 나면 task-coordinate §2 「기준 칸이 … base 에서 실제로 그렇게 되는지 대조한 뒤 박는다」(`.agents/corral-coordinate.md`) 에 「레이아웃 수치는 실측」 한 구절.
- **Observed:** 2026-12-18 · 코디네이터 · claude-opus-5-5

## 오버레이가 열린 동안 아래 목록 키를 막을 때는 새로 들인 키 전부를 한 번에 대조한다

- **Scope:** `app/src/renderer/**` 의 목록 + 메뉴·팝오버 키 처리
- **Learning:** 메뉴가 window 캡처로 가져가지 않는 키는 아래 목록으로 샌다. 일감이 새로 들인 키(글자·`/`·PageUp/Down 등)를 표로 놓고 「메뉴가 열려 있을 때」 칸을 하나씩 채운다 — 한 키씩 리뷰에서 발견하면 라운드가 늘어난다.
- **Evidence:** CORR-42 — r1 에서 글자·`/`, r2 에서 PageUp/Down 이 메뉴 아래 목록으로 샜다(같은 부류가 라운드를 나눠 나왔다).
- **Disposition:** 두 번째 일감에서 다시 겪으면 01-criteria 상태 표 템플릿 승격 후보.
- **Observed:** 2026-12-22 · 코디네이터 · claude-opus-5-5

## 이벤트 채널에 새 종류를 더하면 소비자 전부를 찾고, 제외 목록 방식 소비자를 허용 목록으로 바꾼다

- **Scope:** 렌더러가 구독하는 main push 채널(`onXxxEvent` 류)에 새 이벤트 종류를 더하는 변경
- **Learning:** 분석 단계에서 그 채널의 구독자를 코드 검색으로 전부 열거한다. 「이 종류만 빼고 다 반응」하는 제외 목록 방식 소비자는 새 종류를 그대로 받아 의도치 않은 재읽기·재렌더를 일으키므로, 허용 목록으로 바꾸고 「새 종류 push 에 반응 0」 시험을 붙인다.
- **Evidence:** CORR-43 — 줄 수 push 가 탐색기 이름 필터를 회차마다 다시 읽게 했다. 분석의 소비자 열거가 그 필터를 빠뜨렸고 리뷰가 잡았다.
- **Disposition:** 같은 실수 두 번째에 `.agents/rules/coding.md` 한 줄.
- **Observed:** 2026-12-21 · 코디네이터 · claude-opus-5-5
