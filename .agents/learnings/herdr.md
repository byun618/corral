# herdr learnings

Last reviewed: 2026-12-25

## 재기동 뒤 다시 붙기 매칭은 상태 축을 기준에 표로 먼저 박는다

- **Scope:** herdr 상태(store)로 corral 쪽 대상을 다시 찾는 매칭 — 01-criteria 단계
- **Learning:** 「저장 id 없이 지금 상태로 다시 찾는」 매칭은 store 준비(스냅샷 전·후) · 바인딩 지식(골격이 지금 세션 것인가) · id 재사용 · 증거 강도(전부/일부/모름) 축의 곱으로 엣지가 생긴다. 기준에 이 축의 상태 표와 「모르면 안 붙이고 여는 쪽은 거절」 규칙을 먼저 박고, 시험이 각 칸을 한 줄씩 잠그게 한다. 저장 id 가 권위인 매칭(재사용 없는 id)은 대상이 아니다.
- **Evidence:** CORR-46 — 같은 매칭 경로가 리뷰 세 라운드에 걸쳐 축 하나씩 드러나 수정 상한을 다 썼다.
- **Disposition:** 다시 나면 `.agents/rules/coding.md` 둘째 줄에 「외부 상태로 다시 붙기」 를 더한다.
- **Observed:** 2026-12-24 · 코디네이터 · claude-opus-5-5

## pane 의 `cwd` 는 셸 작업 폴더이고 `foreground_cwd` 는 tty 전경만 따른다

- **Scope:** herdr pane 의 cwd 로 판정하는 코드·관문
- **Learning:** herdr `cwd` 는 셸의 작업 폴더라 `cd` 를 따라오고, 서브셸·전경 명령은 `foreground_cwd` 만 바꾼다. Claude Code 의 Bash 도구 명령은 tty 전경이 아니라 `foreground_cwd` 도 안 바꾼다. 「전경이 밖이어도 유지」 류 판정의 양성 표본은 셸 서브셸로 만든다.
- **Evidence:** CORR-46 최종 관문 실측(herdr 0.9.0).
- **Disposition:** 다시 쓰이면 `.agents/harness/corral-notes.md` 의 herdr 동작 절.
- **Observed:** 2026-12-24 · 구현 워커 · claude-opus-5-5
