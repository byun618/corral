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
