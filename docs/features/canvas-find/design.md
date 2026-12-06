# 캔버스 페이지 문구 찾기(⌘F) — design

## 영향 받는 컴포넌트

- **main**: `index.ts` Edit 메뉴에 Find…(⌘F), Find Next(⌘G), Find Previous(⇧⌘G)를 넣는다.
  - 켜짐 조건은 `MenuInputs`/`menuState`가 정한다: 캔버스 페이지, modal·first run·lock 아님. 이 조건은 메뉴 테스트로 고정한다.
  - pick·capture 중에는 renderer가 명령을 무시한다. 메뉴 입력을 새로 만들지 않는다.
  - macOS accelerator는 텍스트 필드에서도 키를 가져간다(ARCHITECTURE §7, ⌥L 기록). 그래서 ⌘F는 대화 입력란에서도 찾기를 연다(사용자 결정).
- **canvas script** (`app/src/main/canvasScript.ts`): `find` 요청을 받아 일치 목록을 돌려준다. 일치마다 들어 있는 것은 다음과 같다.
  - iframe viewport 좌표의 rect 목록. 곧 board 좌표다. 문서 좌표와 섞지 않는다(ARCHITECTURE §3 'Ordering', postmortem 2026-12-02).
  - 담긴 요소의 anchor. 선택과 같은 selector 규칙이다.
  - frame id(없으면 null)
  - 재사용: `textRects`(Text node rect, 겹침 없음), `rectOf`/`lib.visibleRect`(조상 clip). frame 경계에서는 자르지 않는다. frame은 스스로 자르지 않기 때문이다.
  - 블록 경계는 computed `display`가 `inline`·`contents`가 아닌 가장 가까운 조상이다. `lib.textBoundary`는 텍스트 드래그의 frame 경계를 정하므로 블록 경계에 쓰지 않는다(T0).
- **`canvasMessage.ts`**: `find` 응답을 파싱한다. 상한을 둔다: 일치 1,000개, 일치당 rect 수, 문자열 길이, 좌표 범위. 기존 `MAX_TEXT_RECTS`와의 관계를 정한다. 상한을 넘으면 잘라 낸다.
- **renderer**
  - 막대 UI와 상태
  - `CanvasController.ts`
    - 요청과 seq: element-tree처럼 자기 seq 채널과 raw post를 쓰고, 문서 token을 싣는다. selection seq는 올리지 않는다. 같은 href라도 token이 바뀌면 reset한다(postmortem 2026-11 "seq reset ran only on an href change").
    - 뷰 이동: rect 중심, 줌 유지. 순수 함수는 `viewport.ts`에 둔다.
    - 선택: 기존 `selectElement`(⌘-click direct, `transition`·`personActive` 포함)
    - 사람의 활동: 찾기 이동을 `personActive`로 친다(Following).
  - 강조 overlay: board transform 밖에 그려 선 두께를 유지한다(measurement와 같다). 화면에 보이는 rect만 그린다. 최소 6px.
  - Capture area 제외 목록에 막대와 강조를 넣는다. pick·capture를 시작하면 막대를 닫는다.
  - Following 판정(`canvasTool.ts`의 `OPEN_OVERLAY` 또는 rest 판정)에 막대 입력과 포커스를 넣는다.
- **문서**: spec '바뀌는 결정'.

## 보이는 텍스트 판정 (canvas script)

- `TreeWalker`로 `<body>` 아래 텍스트 노드를 걷는다. `<template>`, `<script>`, `<style>`, `<noscript>`는 건너뛴다.
- 부모 요소의 `checkVisibility({visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true})`가 false면 제외한다. Electron 45.3.4(Chromium 156)가 이 옵션을 지원한다. T0에서 `display:none`, `visibility:hidden`, 자신이나 조상의 opacity 0을 이 판정이 걸렀다.
- sr-only와 `clip-path`에는 `checkVisibility`가 true를 돌려준다(T0). 그래서 다음 규칙을 따로 둔다: `clip`(absolute·fixed일 때)·`clip-path` 조상이 있거나 rect 면적이 1px² 이하면 제외한다.
- `content-visibility: auto`인 글은 찾는다(T0 실측). canvas iframe의 viewport가 문서 높이 전체라서 화면 밖으로 건너뛰는 일이 없고, `checkVisibility`도 true다.
- `Range.getClientRects()` rect를 조상의 overflow clip으로 자른다. 조상 사슬은 텍스트의 부모 요소부터 만든다(부모의 overflow가 자기 글을 자른다). 면적이 1px² 이하가 되면 버린다. iframe viewport 밖도 버린다. viewport가 문서 높이 전체라서, 실제로 밖이 생기는 경우는 문서를 옆으로 스크롤했을 때다.
- rect는 iframe viewport 좌표다. 요소의 iframe 안 client rect와 같고, 앱 화면 위치는 iframe box + rect × 보드 배율이다(T0).
- 정규화: 소문자화, NFC, 연속 공백 접기를 한다. `white-space`가 `pre` 계열이면 접지 않는다. 정규화된 위치를 원문 offset으로 되돌리는 매핑을 둔다. 길이가 바뀌는 소문자화(`İ`→`i̇`)와 surrogate·ZWJ 시퀀스는 문자 중간에서 끊지 않는다.
- `toLowerCase`는 `ß`를 `ss`로 바꾸지 않는다. 그래서 "strasse"로는 "Straße"를 찾지 못한다(T0, 받아들인 한계).

## 상호작용

- ⌘F로 막대를 여는 길은 메뉴 accelerator뿐이다. 포커스가 canvas iframe에 있으면 keydown은 canvas 문서에만 가고 renderer에는 오지 않는다. canvas script는 ⌘가 눌린 키를 `key` 메시지로 넘기지 않는다(`toolKeyAllowed`). T0에서 지금 메뉴로 ⌘F를 누르면 canvas와 대화 입력란 어디에서도 아무 일도 일어나지 않았다(CDP 키 입력 기준). iframe에 포커스가 있을 때 native accelerator가 메뉴에 닿는지는 T6에서 확인한다.
- 입력 지연은 150ms다. layout 변화 뒤 다시 찾기는 300ms debounce다. 이미 오는 `layout` 메시지를 신호로 쓴다(`MutationObserver`·`ResizeObserver`, canvasScript.ts).
- 뷰 이동 안전 영역: 보드 영역에서 `FIT_INSET`, 막대, toolbar, notice 열을 뺀 사각형이다.
- Esc 처리: 막대 입력란의 Esc는 `preventDefault`와 `stopPropagation`을 같이 한다. 그래야 `CanvasController.keydown`의 선택 단계가 돌지 않는다(postmortem 2026-10-25 "Delete confirmation did not consume Escape"). 막대가 Radix 계열 tooltip을 쓰면 postmortem 2026-11-07의 Esc 사례도 본다.
- 검색어 기억은 renderer 메모리에만 하고, 앱이 꺼지면 잊는다. 저장하지 않는다.

## 신뢰 경계

- canvas script와 같은 세계의 canvas 코드가 `find` 응답을 위조할 수 있다. 위조로 일어날 수 있는 일은 다음과 같다.
  - 강조와 뷰 이동
  - ⌘Return을 누르면 위조 결과가 지목한 요소가 선택된다. 위조 click과 같은 수준이므로 새 권한은 아니다.
- 검색어가 canvas main world로 간다. canvas 코드가 사람이 친 검색어를 읽어 외부로 보낼 수 있다. canvas는 외부 script를 허용하므로, 이것은 받아들인 위험으로 ARCHITECTURE §3 'Untrusted messages'에 적는다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- 정규화와 offset 매핑: 대소문자, NFC, 공백 접기, `İ`·`ß`, surrogate·ZWJ, 한글 NFD
- 일치 찾기: inline 노드에 걸친 일치, 블록 경계
- rect 판정: overflow clip 교차, 0 면적, 1px² 이하, viewport 밖
- 응답 파싱과 상한
- 순번: 이동, 회전, 1건, 0건, 999·1,000·1,001 경계, 다시 찾은 뒤 순번 조정
- 뷰 이동 판정: 안전 영역 안, 일부만 들어옴, 막대에 가려짐, 목표 위치
- 막대 개수 문구와 status 문구: "N/M", "0/0", "N/99+"(99·100 경계), "N of M", "No results", "N of more than 99", frame 이름
- ⌘Return 선택 가능 판정: Hand, frame 밖, 일치 없음

## 형식 변경

- 없다. canvas 메시지는 내부 형식이다(ARCHITECTURE §3 'Selection').

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- spec '바뀌는 결정'의 PRODUCT·ARCHITECTURE 항목.

## Postmortem에서 가져온 함정

- 2026-11 "seq reset ran only on an href change": 문서 token 기준 reset.
- 2026-12-02 canvas scroll·wheel recurrence: 좌표 공간을 섞지 않는다.
- 2026-10-25 "Delete confirmation did not consume Escape": Esc를 소비한다.
- 2026-11-26 forced colors recurrence, 2026-12-05 메뉴 아이콘: 강조와 막대의 forced colours.
- macOS accelerator가 텍스트 필드 키를 가져가는 문제: ARCHITECTURE §7(⌥L)과 BACKLOG의 Collapse all 줄. #529 postmortem은 없다.

## 위험과 미지수

- 큰 보드의 성능: 상한 200ms(spec 11). T0의 PoC 스크립트로 한 번 찾는 시간을 5회 재어 중앙값을 냈다. `readme-features.html`(요소 6,587개)에서 일치 10건은 14ms, 1,000건 상한은 35ms, 0건은 10ms였다. 다른 큰 캔버스 3개는 모두 15ms 이하였다. 응답 직렬화와 강조 그리기 시간은 들어 있지 않다.
- iframe에 포커스가 있을 때 ⌘F accelerator가 메뉴에 닿는지: T6에서 확인한다.

## 초안

- 캔버스: `.doan/canvases/00-upcoming/canvas-find.html`, canvas id `canvas-find`, 폭 1600(`03-canvas/`의 최근 초안과 같다). 구현 뒤에는 `.doan/canvases/03-canvas/`로 옮긴다(docs/DIRECTORY.md 'Design canvases').
- 막대 형태: 사용자가 A(보드 영역 오른쪽 위에 16px 띄운 떠 있는 막대)를 먼저 그리라고 정했다. 위쪽 전폭 막대와 일치 목록 패널 같은 대안은 A가 거절될 때만 그린다.
- frame
  - `overview`: 캔버스 페이지(사이드바, 헤더, 보드, toolbar)에 막대 A가 열린 모습. 대화 패널이 닫힌 창과 열린 창
  - `states`: 막대 A의 상태. 닫힘, 빈 입력(개수 칸이 비고 이전·다음이 `aria-disabled`), 다시 연 막대(기억한 검색어가 선택됨), 입력 중, IME 조합 중, "3/12", "0/0", 불가 이유 tooltip, "3/99+", 1건, 다시 찾은 뒤, ⌘Return 선택 직후(보드에 선택이 그려지고 막대는 열려 있음), tooltip, 좁은 보드(약 360px), Hide UI, 대화 패널과 inspector가 열린 상태의 막대
  - `highlights`: 밝은, 어두운, 채도 높은 노란 보드 영역에서 일치 강조와 현재 일치. 100%, 25%(최소 6px), 400% 줌. text range와 같은 색의 채움, 현재 일치는 더 진한 채움으로 구분. 안전 영역(보드에서 막대, toolbar, notice 열을 뺀 영역)을 이름 붙인 overlay로 보인다
  - `forced-colors`: forced colours에서 막대와 강조(`Highlight` 채움, 시스템 색)
  - `menus`: Edit 메뉴의 Find…(⌘F), Find Next(⌘G), Find Previous(⇧⌘G). 캔버스 페이지에서 켜지고 다른 곳에서 꺼진다. 메뉴 구조는 `app/src/main/index.ts`에서 그대로 옮긴다
- lead 결정(초안 검토 뒤)
  - top column(agent 작업 notice, canvas notice)은 출시된 자리(보드 위에서 28px)를 지킨다(사용자 결정). 막대와 겹치면 막대가 위에 그려져 notice를 가린다. 사람이 쓰려고 연 막대이기 때문이다. 쌓는 순서는 막대(z-index 4)가 top column과 toolbar(3) 위다. 받아들인 한계: 가려진 notice의 Open 같은 버튼은 막대가 열린 동안 포인터로 누를 수 없다. Tab으로는 닿고, status는 이미 읽혔고, Esc나 Close find로 막대를 닫으면 다시 보인다. 작업 중 notice에는 버튼이 없어 글만 가려진다.
  - 이전·다음의 불가 이유는 입력이 비었을 때 "Type text to find.", 결과가 없을 때 "No results."이고, tooltip과 `aria-describedby`로 보인다.
  - 메뉴 자리(Select All 다음, Find 세 줄을 한 그룹으로)를 받아들였다.
- 공유 입력란의 새 옵션: `ds/controls.css`의 `.doan-input`에 trailing label 옵션(`data-ui-trailing`)을 더한다. 입력란 모양(크기, 채움, 모서리, focus 테두리)은 그대로 두고, 안쪽 끝에 오른쪽 정렬 label을 둔다. 구현은 T4, `.doan/ds/` 디자인 시스템 캔버스와 DESIGN 줄은 T9에서 한다. 초안의 `states` frame에 이 옵션 tile(빈 입력, "3/12", "0/0", "150/99+", 긴 검색어 말줄임, focus)을 그렸다.
- 사용자 결정(초안 검토)
  - 막대: 입력란은 md(40px), 이전·다음·닫기는 캔버스 헤더와 같은 32×32 `doan-icon-button`(아이콘 16px)이다(사용자 결정). 이전·다음 아이콘은 lucide `arrow-up`·`arrow-down`(16px)이다(사용자 결정). 개수는 입력란 안쪽 끝의 trailing label이다(사용자 결정): caption(12/16) 글자, `--text-subtle`, tabular figures. 입력한 글은 label 밑으로 들어가지 않고, 검색어가 비어 개수가 없으면 label도 없고 자리도 비워 두지 않는다. 세 버튼 사이 간격은 0이라 붙어 있고, 입력란과 버튼 묶음 사이는 4px(`--space-1`)다(사용자 결정). 남는 폭은 입력란이 쓴다. 막대는 360×50이다(입력란 40 + 안쪽 여백 4×2 + 테두리 1×2). 순서는 입력란(search glyph), 개수, 이전, 다음, 닫기다. 닫기 왼쪽의 세로 구분선은 없다(사용자 결정).
  - 강조는 canvas text range(`styles.css` `.text-range > .text-rect`, 30%)와 같은 색의 채움이고, 현재 일치는 진하기로만 구분한다. 모서리와 선은 없다(사용자 결정). 다른 일치는 `color-mix(in srgb, var(--affordance-accent) 20%, transparent)`, 현재 일치는 55%다. 55%는 밝은·어두운·노란 영역에서 25%·100%·400% 모두 다른 일치와 뚜렷이 다르고, 글자도 읽힌다. 일치(20%)는 나란히 보면 text range(30%)보다 옅지만, 따로 보면 text range로 볼 수 있다(받아들인 한계). accent 색 영역에서는 text range처럼 채움이 거의 보이지 않는다(받아들인 한계). 최소 크기는 6px다. accent를 쓰므로 승격 때 DESIGN 'Accent places'(step 9 fill)에 이 자리를 더한다.
  - forced colours(사용자 결정): 일치는 `forced-color-adjust: none`으로 `Highlight` 35% 채움을 두고, 현재 일치는 같은 채움에 3px `Highlight` 외곽선을 더한다. '선 없음'의 예외다. 포커스된 입력란 테두리는 `Highlight`다. overlay는 canvas 글자색을 바꿀 수 없어 `HighlightText`를 쓸 수 없고, 꽉 찬 `Highlight`는 글자를 가린다.
  - 보드가 392px(막대 360 + 양쪽 16)보다 좁으면 막대 폭은 보드 폭 −32이고, 입력란이 먼저 줄어든다. 버튼은 줄지 않는다.
  - Select 버튼을 없앤다. ⌘Return은 ⌘-click(direct) 규칙으로 현재 일치의 요소를 선택한다. Hand이거나 frame 밖 일치면 ⌘Return은 아무것도 하지 않고 이유도 보이지 않는다. 다른 tooltip에 ⌘Return을 적지 않는다.
  - 개수 칸은 "3/12", 일치가 없으면 "0/0", 전체가 99를 넘으면 "3/99+"다. 내부 상한은 1,000개 그대로다. `role="status"`는 문장으로 읽는다("3 of 12, in Checkout", "No results", "3 of more than 99").
- 지킬 것: 출시된 chrome(헤더, toolbar, notice 열, inspector, 대화 패널, tooltip, `ds/`의 버튼과 입력란)을 그대로 옮긴다. Light only, Accent places, 색 띠 금지, tokens first, 'No overlap'. 아이콘은 lucide search, arrow-up·down, x. UI 문구는 영어이고 spec에서 정한 문구를 쓴다.

## 초안 확인

- 2026-12-06 사용자가 초안(`.doan/canvases/00-upcoming/canvas-find.html`, develop `895384aab`)을 확정했다. 독립 리뷰를 두 번 받았고 두 번째에 통과했다. 그 뒤의 수정은 모두 사용자 지시에 따른 것이다.
