# 설계

## 방식은 PoC가 정한다 (사용자 확인)

두 방식을 격리한 앱에서 비교하고 결과를 보고 고른다(tasks 1번). 둘 중 하나만 구현한다.

### A. CSS `content-visibility`

DOM, ARIA, React 구조는 그대로 두고, 화면 밖 행 묶음의 레이아웃과 페인트만 건너뛴다.

- 대상: 펼친 그룹과 폴더의 `role="group"` 묶음, 또는 프로젝트 블록. `content-visibility: auto`와 `contain-intrinsic-size`(행 32px × 행 수의 추정 높이)를 준다.
- 바뀌지 않는 것: `focus(key)`의 DOM 조회, roving tabindex, 글자 찾기, 드래그 drop slot 계산, 대화 목록, `aria-*`. 그래서 영향 범위가 작다.
- 확인할 위험:
  - 건너뛴 묶음 안의 행에 `focus()`와 `scrollIntoView({ block: "nearest" })`가 맞게 동작하는지.
  - 추정 높이가 실제와 달라 스크롤 위치가 튀지 않는지(행 높이가 32px로 고정이고, 대화 목록만 예외다).
  - `projectDropSlot`이 쓰는 블록 rect가 건너뛴 블록에서도 맞는지.
  - 썸네일 우선순위를 정하는 `IntersectionObserver`가 건너뛴 행을 어떻게 보는지(POSTMORTEM 2026-11-27).
  - React 렌더 비용과 DOM 노드 수, 메모리는 줄지 않는다. 펼칠 때 long task가 React 렌더 때문이라면 A로는 부족하다.

### B. 보이는 행만 그리기

행을 한 줄 목록(지금 키보드 순서를 만드는 `rows`)으로 평평하게 만들고, 보이는 범위와 위아래 여유분만 DOM에 둔다.

- 트리 구조: 중첩 `role="group"` 대신 평평한 `role="treeitem"` 목록에 `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded`를 단다(WAI-ARIA tree의 평평한 형태).
- 항상 남겨 두는 행: roving 기준 행, 포커스가 있는 행, 메뉴나 tooltip이 열린 행, 드래그 중인 블록의 행, 보고 있는 캔버스 행과 그 대화 목록. 이 행들은 화면 밖에 있어도 그린다.
- 다시 짜야 하는 것:
  - `focus(key)`: DOM 조회 대신 행 index로 스크롤한 뒤 그려진 행에 포커스한다.
  - 프로젝트 드래그: `projectDropSlot`의 블록 rect를 DOM에서 읽지 않고 행 높이 모델에서 계산한다.
  - 대화 목록의 높이와 행 상태: 평평한 목록 안에 넣는다.
  - 썸네일 우선순위: 그려진 행만 관찰된다. 그려지지 않은 행이 "보이지 않음"으로 처리되는지 확인한다.

## 영향받는 구성 요소

- 앱 renderer: `ShellSidebar.tsx`, 사이드바 CSS(`styles.css`), 드래그 위치(`projectOrder.ts`), 썸네일 가시성(`thumbnails.ts` 호출부).
- main, CLI, 스킬, 형식: 바뀌지 않는다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- 공통: 펼친 상태의 행 목록에서 행마다 위치(top)와 높이를 계산하는 `rowOffsets(rows, heights)`. A에서는 `contain-intrinsic-size` 추정에, B에서는 렌더 범위와 드래그 위치에 쓴다.
- B만:
  - `visibleRange(offsets, scrollTop, viewportHeight, overscan)`: 그릴 index 범위.
  - `pinnedRows(state)`: 화면 밖이어도 그릴 행 key 집합.
  - `ariaPosition(rows)`: 행마다 `aria-level`, `aria-setsize`, `aria-posinset`.
- A만 고른다면 남는 순수 함수가 `rowOffsets`뿐이라, CSS 규칙을 테스트로 고정하는 일이 중심이 된다.

## 형식 변경

없다.

## 규칙 영향

ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.

## 결정 영향

- PRODUCT §5 item 1의 사이드바 동작(키보드, 포커스, 드래그, 대화 목록, 정렬)은 바꾸지 않는다. 완료 조건이 그것을 지키는 것이다.
- B를 고르면 ARCHITECTURE의 사이드바 서술(트리 구조와 포커스 이동)을 승격 때 고친다.

## 과거 함정 (docs/postmortem/)

- `2026-11-29 — The preset drawer clipped its notice and hid the focused row under a sticky header`: 목록에서 포커스를 옮길 때 `focus({ preventScroll: true })` 뒤 `scrollIntoView({ block: "nearest" })`. 지금 `focus(key)`가 이렇게 한다. A, B 모두 이 순서를 지킨다.
- `2026-11-27 — A hidden conversation row lowered a visible canvas's thumbnail priority`: 관찰 대상이 여럿일 때 가시성을 행 identity로 저장하고 마지막 행이 나갈 때까지 유지한다. B에서 행이 DOM에서 빠지면 관찰도 끝나므로 이 규칙을 다시 확인한다.
- `2026-10-25 — Removing the remembered row removed a card from keyboard navigation`: roving 포커스는 현재 항목 집합에서 다시 계산한다. B에서 기준 행이 렌더 범위 밖으로 나가도 Tab 진입점이 사라지면 안 된다.
- `2026-12-03 — A dragged sidebar project row kept its hover fill and chevron under pointer capture`: 드래그 중 pointer capture와 hover 상태. B에서 드래그 원본 행을 항상 남기는 이유다.

## PoC 의존

있다. 어느 방식이 목표를 채우는지, 펼칠 때 long task가 React 렌더와 레이아웃 중 어디서 오는지 아직 모른다. tasks 1번이 PoC다.
