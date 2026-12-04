# 설계

## 방식은 PoC가 정한다 (사용자 확인)

A와 C를 먼저 재고, 둘 다(또는 둘을 함께 써도) 목표(스크롤 최장 프레임 50ms 이하, 펼침 long task 200ms 이하)에 못 미칠 때만 B를 시도한다(tasks 1번). 목표를 채운 가장 작은 변경 하나(또는 A+C)만 구현한다.

## 지금 구조에서 확인된 사실

- 스크롤 영역은 `.shell-projects`(`styles.css:534`, `padding-bottom: 20px`)이고, 바깥 `.shell-side`는 `overflow: hidden`이다. 사이드바에 sticky 요소는 없다.
- 행 높이는 32px이 기본이지만 고정이 아니다. 여러 줄로 감기는 `.shell-canvas-error`(오류 상세 토글 포함), `.shell-empty`, 프로젝트 행의 `margin-bottom: 4px`, 프로젝트 사이 8px, Projects 제목, 대화 목록이 다른 높이를 만든다.
- 키보드 순서와 글자 찾기, 메뉴·포커스 복구는 DOM과 무관한 `rows` 모델로 돈다(`typeaheadNext(rows…)`, `staleMenu`, `recoveryKey`). 그래서 그려지지 않은 행이 있어도 순서 계산은 맞다.
- DOM을 직접 찾는 곳은 세 군데다: `focus(key)`(`ShellSidebar.tsx:328`), 창 활성화 때의 포커스 복구(`:476`), 정렬 뒤 포커스 행 보이기(`:498`). 프로젝트 드래그의 블록 위치는 `useProjectDrag.ts`의 `blocks()`가 DOM rect로 읽는다.
- 행마다 Radix 메뉴·Tooltip 래퍼와 NameTip이 붙어 행당 DOM 노드가 약 12개다. `ShellSidebar`는 `setFocused`, `sidebarPointer`, `listPointer`가 바뀔 때마다 `rows`와 전체 JSX를 다시 만든다.
- 사이드바 행에는 썸네일이 없다. 썸네일 가시성 관찰은 이 기능과 관계없다.

## A. CSS `content-visibility`

DOM, ARIA, React 구조는 그대로 두고 화면 밖 묶음의 레이아웃과 페인트를 건너뛴다.

- 단위: `content-visibility: auto`는 요소 전체만 건너뛴다. 프로젝트 블록이나 최상위 캔버스 그룹은 1000행이 한 요소라 늘 일부가 보이므로 건너뛰지 못한다. 실제로 건너뛸 수 있는 것은 폴더 묶음이다. 행마다 거는 방식은 비용 모델이 달라 PoC에서 따로 잰다.
- `contain-intrinsic-size: auto <추정 px>`를 써서 한 번 그린 크기를 기억하게 한다.
- 확인할 위험(PoC에서 CDP로 확인한다):
  - 페인트 containment가 넘치는 내용을 자른다. 묶음 밖으로 그리는 `.project-drop-line.at-first`와 포커스 outline이 잘리지 않는지.
  - 건너뛴 묶음의 `getBoundingClientRect`가 추정 크기를 돌려준다. `blocks()`로 계산한 드롭 위치와 스크롤 위치가 어긋나지 않는지.
  - 건너뛴 내용이 Chromium 접근성 트리에 남는지(기억에 기댄 주장이라 확인이 필요하다).
  - `:has()`를 쓰는 규칙(`styles.css:595`, `:631-633`)의 style recalc가 스크롤 프레임에서 차지하는 몫.
- React 렌더와 DOM 노드 수는 줄지 않는다. 펼침 long task가 React 렌더 때문이면 A만으로는 못 채운다.

## C. 행 하나의 비용 줄이기

트리, 드래그, 접근성 구조는 그대로 두고 행마다 드는 비용을 줄인다.

- 메뉴 버튼, Radix 메뉴·Tooltip 래퍼, NameTip을 포커스한 행, hover 중인 행, 메뉴가 열린 행에만 만든다. 다른 행에는 보이는 모양이 같은 가벼운 자리만 둔다. 메뉴 버튼은 지금도 hover·포커스 때만 보이므로 모양은 같다. 오른쪽 클릭으로 메뉴를 여는 동작은 행 자체가 받는다.
- 행 컴포넌트를 memo해서 포커스·pointer 상태가 바뀔 때 그 행만 다시 그린다.
- 확인할 위험: 메뉴 버튼이 hover와 동시에 생기면서 첫 클릭을 놓치지 않는지, `aria-describedby`가 가리키는 id가 사라지지 않는지, roving tabindex의 기준 행에 메뉴 버튼이 늘 있는지.

## B. 보이는 행만 그리기 (A와 C가 모자랄 때만)

`rows`를 한 줄 목록으로 그리고 보이는 범위와 여유분만 DOM에 둔다.

- 트리 구조: 중첩 `role="group"` 대신 평평한 `role="treeitem"` 목록에 `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded`를 단다. setsize와 posinset은 그려진 행이 아니라 전체 행으로 계산한다. 대화 목록의 그룹 이름("Conversations")과 폴더의 `aria-owns`를 평평한 구조에서 어떻게 유지할지 정해야 한다.
- 높이: 행 높이가 다르므로 ResizeObserver로 잰 높이를 행 identity로 저장하고, 아직 안 잰 행은 추정치를 쓴다. 뷰포트 위쪽의 펼침·접힘으로 높이가 바뀌면 기준 행의 위치를 고정하도록 scrollTop을 보정한다(Chromium의 scroll anchoring은 가상화된 행에 듣지 않는다).
- 여유분: 위아래로 뷰포트 1–2개 높이(px). 빠른 trackpad 관성 스크롤에서 빈 영역이 보이지 않는지 PoC에서 확인한다.
- 항상 그리는 행: roving 기준 행, 포커스가 있는 행, 메뉴가 열린 행, 드래그 중인 블록의 행, 보고 있는 캔버스 행과 그 대화 목록. 메뉴를 열기 전에 그 행을 고정한다.
- 포커스: 세 DOM 호출부(`:328`, `:476`, `:498`) 모두 "목표 key를 상태에 두고, index로 스크롤하고, 그려진 뒤 layout effect에서 포커스"하는 한 경로를 쓴다.
- 드래그: 블록 위치를 DOM rect가 아니라 높이 모델에서 계산한다. 가장자리 자동 스크롤과 휠 스크롤 중에도 삽입선이 높이 모델을 따른다.
- 대화 목록 고정: `listPointer`, `listFocus`는 `onPointerLeave`, `onBlur`로 풀린다. 언마운트 때는 이 이벤트가 오지 않으므로 목록을 늘 그리는 행에 넣는다.
- 알려진 한계: 그려지지 않은 행은 페이지 안 찾기에 잡히지 않는다(앱은 Quick Open으로 찾는다).

## 영향받는 구성 요소

- 앱 renderer: `ShellSidebar.tsx`, 사이드바 CSS(`styles.css`). B라면 `useProjectDrag.ts`와 `projectOrder.ts`.
- main, CLI, 스킬, 형식: 바뀌지 않는다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- C: 행이 무거운 부분(메뉴·tooltip)을 가져야 하는지 정하는 `rowActive(key, { focused, hovered, menu, roving })`.
- B: 행 높이 목록과 추정치로 위치를 내는 `rowOffsets(rows, measured, estimate)`, 그릴 범위 `visibleRange(offsets, scrollTop, viewportHeight, overscanPx)`, 늘 그릴 행 `pinnedRows({ roving, focused, menu, dragged, viewed })`, 행마다 `ariaPosition(rows)`.
- A만 고르면 순수 함수가 남지 않는다. 그때는 CSS 규칙 문자열 확인으로 끝내지 않고, 위 위험 항목을 실제 앱(`/runtime-test`)에서 확인하는 것을 검증의 중심으로 둔다.

## 형식 변경

없다.

## 규칙 영향

ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.

## 결정 영향

- PRODUCT §5 item 1의 사이드바 규칙은 바꾸지 않는다. 완료 조건이 그것을 지키는 것이다.
- B를 고르면 ARCHITECTURE의 사이드바 서술(트리 구조와 포커스 이동)을 승격 때 고친다. A나 C만 고르면 `docs/design/shell.md`가 바뀌지 않을 수 있다.

## 과거 함정 (docs/postmortem/)

- `2026-11-29 — The preset drawer clipped its notice and hid the focused row under a sticky header`: 목록에서 포커스를 옮길 때 `focus({ preventScroll: true })` 뒤 `scrollIntoView({ block: "nearest" })`. 지금 `focus(key)`가 이렇게 한다. 어느 방식이든 이 순서를 지킨다.
- `2026-10-25 — Removing the remembered row removed a card from keyboard navigation`: roving 포커스는 현재 항목 집합에서 다시 계산한다. C에서 기준 행이 무거운 부분을 잃거나, B에서 렌더 범위 밖으로 나가도 Tab 진입점이 사라지면 안 된다.
- `2026-12-03 — A dragged sidebar project row kept its hover fill and chevron under pointer capture`: 드래그 중 pointer capture와 hover 상태. C의 hover 판단과 B의 드래그 원본 고정이 이 함정과 겹친다.

## PoC 의존

있다. 펼침 long task가 React 렌더, 레이아웃, style recalc 중 어디서 오는지, A와 C가 목표를 채우는지 아직 모른다. tasks 1번이 PoC다.
