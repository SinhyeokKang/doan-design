# 설계

## 방식: B(보이는 행만 그리기)와 시계 tick 수정 (사용자 확인)

PoC(tasks 1번, 2026-12-04)에서 A, C, A+C, B 어느 것도 지금 앱 그대로는 스크롤 목표를 채우지 못했다. 원인은 사이드바 밖의 시계 tick이었고(아래 'PoC 결과'), 그 수정을 더했을 때 두 목표를 함께 채운 것은 B뿐이다. 그래서 사용자 확인으로 B와 시계 수정을 이 기능 하나에서 함께 한다.

## 지금 구조에서 확인된 사실

- 스크롤 영역은 `.shell-projects`(`styles.css:534`, `padding-bottom: 20px`)이고, 바깥 `.shell-side`는 `overflow: hidden`이다. 사이드바에 sticky 요소는 없다.
- 행 높이는 32px이 기본이지만 고정이 아니다. 여러 줄로 감기는 `.shell-canvas-error`(오류 상세 토글 포함), `.shell-empty`, 프로젝트 행의 `margin-bottom: 4px`, 프로젝트 사이 8px, Projects 제목, 대화 목록이 다른 높이를 만든다.
- 키보드 순서와 글자 찾기, 메뉴·포커스 복구는 DOM과 무관한 `rows` 모델로 돈다(`typeaheadNext(rows…)`, `staleMenu`, `recoveryKey`). 그래서 그려지지 않은 행이 있어도 순서 계산은 맞다.
- DOM을 직접 찾는 곳은 세 군데다: `focus(key)`(`ShellSidebar.tsx:328`), 창 활성화 때의 포커스 복구(`:476`), 정렬 뒤 포커스 행 보이기(`:498`). 프로젝트 드래그의 블록 위치는 `useProjectDrag.ts`의 `blocks()`가 DOM rect로 읽는다.
- 행마다 Radix 메뉴·Tooltip 래퍼와 NameTip이 붙어 행당 DOM 노드가 약 12개다. `ShellSidebar`는 `setFocused`, `sidebarPointer`, `listPointer`가 바뀔 때마다 `rows`와 전체 JSX를 다시 만든다.
- 사이드바 행에는 썸네일이 없다. 썸네일 가시성 관찰은 이 기능과 관계없다.

## 보이는 행만 그리기 (B)

`rows`를 한 줄 목록으로 그리고 보이는 범위와 여유분만 DOM에 둔다.

- 트리 구조: 중첩 `role="group"` 대신 평평한 `role="treeitem"` 목록에 `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded`를 단다. setsize와 posinset은 그려진 행이 아니라 전체 행으로 계산한다. 대화 목록의 그룹 이름("Conversations")과 폴더의 `aria-owns`를 평평한 구조에서 어떻게 유지할지 정해야 한다.
- 높이: 행 높이가 다르므로 ResizeObserver로 잰 높이를 행 identity로 저장하고, 아직 안 잰 행은 추정치를 쓴다. 뷰포트 위쪽의 펼침·접힘으로 높이가 바뀌면 기준 행의 위치를 고정하도록 scrollTop을 보정한다(Chromium의 scroll anchoring은 가상화된 행에 듣지 않는다).
- 여유분: 위아래로 뷰포트 1–2개 높이(px). 빠른 trackpad 관성 스크롤에서 빈 영역이 보이지 않는지 8번에서 확인한다.
- 항상 그리는 행: roving 기준 행, 포커스가 있는 행, 메뉴가 열린 행, 드래그 중인 블록의 행, 보고 있는 캔버스 행과 그 대화 목록. 메뉴를 열기 전에 그 행을 고정한다.
- 포커스: 세 DOM 호출부(`:328`, `:476`, `:498`) 모두 "목표 key를 상태에 두고, index로 스크롤하고, 그려진 뒤 layout effect에서 포커스"하는 한 경로를 쓴다.
- 드래그: 블록 위치를 DOM rect가 아니라 높이 모델에서 계산한다. 가장자리 자동 스크롤과 휠 스크롤 중에도 삽입선이 높이 모델을 따른다.
- 대화 목록 고정: `listPointer`, `listFocus`는 `onPointerLeave`, `onBlur`로 풀린다. 언마운트 때는 이 이벤트가 오지 않으므로 목록을 늘 그리는 행에 넣는다.
- 알려진 한계: 그려지지 않은 행은 페이지 안 찾기에 잡히지 않는다(앱은 Quick Open으로 찾는다).
- PoC 시험 구현이 하지 않은 것(구현에서 정하고 8번에서 확인한다): 평평한 트리의 `aria-setsize`·`aria-posinset`, 위 포커스 경로, 드래그 높이 모델, 측정한 행 높이(시험 구현은 32px 고정 spacer), 빠른 관성 스크롤의 빈 영역.

## 시계 tick 수정

- `App.tsx:753`의 `useVisibleClock(1000)`이 창이 보이는 동안 App을 1초마다 다시 그린다. 그때 대화 slot 계산이 모든 대화에 `scheduledOf(c)`(`conversationList.ts:31`)를 부르고, 기본 인자 `clock = localClock()`(`limitReset.ts:10`)이 예약 시각이 없는 대화에서도 `Intl.DateTimeFormat`을 새로 만든다.
- 펼친 1000캔버스 기준에서 tick 한 번이 약 550ms, A·C·B 어느 방식 위에서도 125–135ms였다. 스크롤 중에 tick이 끼면 그 프레임이 목표를 넘는다.
- 수정: `scheduledAt`이 있는 대화에서만 clock을 만든다. 호출부(`sidebarConversations.ts`, `conversationList.ts`, `homeRun.ts`, `overviewConversation.ts`)의 동작과 결과는 바뀌지 않는다.
- PoC에서 함께 시험한 캔버스 조회 색인(slot lookup index)만으로는 잰 값이 바뀌지 않았으므로 하지 않는다.

## PoC 결과

잠긴 화면에서 쟀다(사용자 선택, 창 visible, 유휴 rAF 중앙값 8.3ms). 3회 중앙값, 부하 2.4–6.6. 8번에서 잠금을 푼 화면으로 다시 잰다.

| 방식 | 펼침 long task 최대(ms) | 스크롤 최장 프레임(ms) | DOM 노드 |
|---|---|---|---|
| develop 기준 | 704 | 667 | 37789 |
| A(폴더 묶음) | 707 | 567 | 37789 |
| C | 168 | 208 | 23509 |
| A+C | 155 | 134 | 23515 |
| B(시험 구현) | 140 | 117 | 2455 |
| A+C + 시계 수정 | 75 | 58 | 23515 |
| B + 시계 수정 | 54 | 50 | 2455 |

- B + 시계 수정의 스크롤은 목표와 같은 값이라 여유가 없다(3회 43/50/50).
- 펼침 long task는 대부분 React 렌더다(develop 기준 660ms = 렌더 473 + commit 111 + GC 65, 그 뒤 style/layout/paint 약 120ms). B에서도 렌더의 약 70ms는 slot 계산이다.
- A는 접근성에서 떨어졌다. 건너뛴 묶음의 행이 Chromium 접근성 트리에서 빠진다(3033개 중 833–933개만 남음). 그래서 A와 A+C는 스크린 리더 완료 조건을 깬다.
- C는 스크롤 중 style recalc가 요소 약 2.3만 개를 다시 계산했다(`:has()` 무효화로 보이나 확인하지 않음).
- 보고서와 원자료는 측정한 머신의 `.scratch/sidebar-virtualization-poc/`에만 있다(커밋하지 않음). 다른 머신에서는 아래 '측정 방법'으로 다시 만든다.

### 측정 방법 (8번 재측정과 다른 머신용)

- 데이터: 프로젝트 3개(git repo, `doan init`), 각 캔버스 1000개. 캔버스 5개 중 1개는 `.doan/canvases/` 바로 아래, 나머지는 하위 폴더 10개에 나눈다. 캔버스마다 frame 2–5개. 대화는 캔버스마다 1개를 격리 userData의 `conversations/index.json`(v3)과 `<id>.jsonl`로 만든다. jsonl 크기는 70%가 50–200KB, 25%가 0.2–1MB, 5%가 1–3MB이고, 제목은 `Conversation about <canvas id>`다. 프로젝트 목록은 userData의 `folders.json`에 둔다.
- 실행: `app/runtime/environment.ts`의 `isolatedEnv`로 격리 환경을 만들고 Playwright `_electron`으로 빌드한 `app/out`을 띄운다. 인자는 `--user-data-dir=<tmp>`, `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`, `--disable-background-timer-throttling`. 전후로 `app/runtime/real-state.ts`의 `realState()`가 같아야 하고, 설치된 Doan은 꺼 둔다.
- 순서: 첫 프로젝트를 펼치고 썸네일 수가 멈출 때까지 최대 20초 기다린다 → 나머지 두 프로젝트를 펼친다 → 캔버스 행 하나를 눌러 대화 목록을 띄우고 10초 둔다 → 닫힌 폴더 3개를 하나씩, 나머지를 한 번에 연다(longtask PerformanceObserver로 최대값, CDP `Performance.getMetrics`로 style/layout) → 10초 유휴(rAF 간격) → `.shell-projects`의 `scrollTop`을 rAF마다 400px씩 바꾸며 아래, 위, 다시 아래로 지나간다(rAF 간격 최댓값이 스크롤 최장 프레임).
- 기록: `window.isVisible()`, `document.visibilityState`, 유휴 rAF 중앙값, 1분 부하 평균, DOM 노드 수. 3회 중앙값.
- B 시험 구현은 캔버스 행만 `scrollTop / 320 * 10 - 30`부터 90행 밖이면 32px spacer로 바꾸고(이웃 spacer는 하나로 합침), 보고 있는 캔버스·포커스 행·메뉴가 열린 행은 늘 그렸다. 중첩 트리는 그대로 두었다. 실제 구현의 기준이 아니라 상한 확인용이다.

## 영향받는 구성 요소

- 앱 renderer: `ShellSidebar.tsx`, 사이드바 CSS(`styles.css`), `useProjectDrag.ts`, `projectOrder.ts`, `conversationList.ts`.
- main, CLI, 스킬, 형식: 바뀌지 않는다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- 시계: `scheduledOf`가 `scheduledAt` 없는 대화에서 clock을 만들지 않는다(`Intl.DateTimeFormat` 생성 횟수로 고정).
- 행 높이 목록과 추정치로 위치를 내는 `rowOffsets(rows, measured, estimate)`, 그릴 범위 `visibleRange(offsets, scrollTop, viewportHeight, overscanPx)`, 늘 그릴 행 `pinnedRows({ roving, focused, menu, dragged, viewed })`, 행마다 `ariaPosition(rows)`.

## 형식 변경

없다.

## 규칙 영향

ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.

## 결정 영향

- PRODUCT §5 item 1의 사이드바 규칙은 바꾸지 않는다. 완료 조건이 그것을 지키는 것이다.
- ARCHITECTURE의 사이드바 서술(트리 구조와 포커스 이동)을 승격 때 고친다.

## 과거 함정 (docs/postmortem/)

- `2026-11-29 — The preset drawer clipped its notice and hid the focused row under a sticky header`: 목록에서 포커스를 옮길 때 `focus({ preventScroll: true })` 뒤 `scrollIntoView({ block: "nearest" })`. 지금 `focus(key)`가 이렇게 한다. 어느 방식이든 이 순서를 지킨다.
- `2026-10-25 — Removing the remembered row removed a card from keyboard navigation`: roving 포커스는 현재 항목 집합에서 다시 계산한다. 기준 행이 렌더 범위 밖으로 나가도 Tab 진입점이 사라지면 안 된다.
- `2026-12-03 — A dragged sidebar project row kept its hover fill and chevron under pointer capture`: 드래그 중 pointer capture와 hover 상태. 드래그 원본 행을 늘 그리는 행으로 고정하는 부분이 이 함정과 겹친다.

## PoC 의존

끝났다(위 'PoC 결과'). 남은 가정은 잠금을 푼 화면에서도 B + 시계 수정이 스크롤 50ms 이하라는 것이고, 8번에서 확인한다.
