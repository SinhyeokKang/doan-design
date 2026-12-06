# 캔버스 페이지 문구 찾기(⌘F) — design

## 영향 받는 컴포넌트

- **main**: `index.ts` Edit 메뉴에 Find…(⌘F), Find Next(⌘G), Find Previous(⇧⌘G)를 넣는다. 캔버스 페이지에서만 켠다(menu inputs). 메뉴 명령은 renderer로 보낸다. ⌘F·⌘G는 지금 쓰이지 않는다.
- **canvas script** (`app/src/main/canvasScript.ts`, iframe에 주입)
  - `find` 요청을 받아 보이는 텍스트 노드를 걷는다. 일치마다 board 좌표의 rect 목록과 담긴 요소의 anchor(선택과 같은 selector 규칙)를 돌려준다.
  - 결과는 데이터일 뿐이다. 캔버스 스크립트가 같은 세계에 있어 메시지를 위조할 수 있으므로(ARCHITECTURE §3 'Untrusted messages'), 위조된 결과로 할 수 있는 일은 강조와 뷰 이동뿐이다.
- **renderer**
  - 찾기 막대 UI와 상태
  - `CanvasController.ts`: 요청, 응답 순서(`seq`), 뷰 이동(frame jump과 같은 경로)
  - 보드 위 강조 overlay: measurement처럼 board transform 밖에 그려 1 screen px 선을 유지한다.
  - 선택 연결: 기존 `select-anchor` 명령을 쓴다.
- **문서**: PRODUCT §5 item 4(캔버스 페이지)와 item 2 'Toolbar'·메뉴, ARCHITECTURE §3 'Selection'의 메시지 목록, DESIGN.

## 보이는 텍스트 판정 (canvas script)

- `TreeWalker`로 `<body>` 아래 텍스트 노드를 걷는다. `<template>`, `<script>`, `<style>`, `<noscript>` 안은 건너뛴다.
- 부모 요소의 `checkVisibility({visibilityProperty: true, opacityProperty: true})`가 false면 제외한다. 이 검사는 `display:none`, `visibility:hidden`, opacity 0을 다룬다(사용자 결정).
- 일치 범위는 `Range.getClientRects()`로 잰다. rect가 없으면 제외한다.
- 각 rect는 조상의 overflow clip(`overflow` hidden·clip·scroll·auto)과 frame 경계에 맞춰 자른다. 남은 면적이 0이면 그 rect를 버리고, rect가 하나도 남지 않으면 그 일치를 버린다.
- 텍스트가 여러 노드에 걸친 일치(예: `<b>Pay</b> now`)도 찾는다. 블록 경계를 넘는 일치는 찾지 않는다.
- 대소문자·NFC 정규화는 검색어와 텍스트 양쪽에 적용한다. 정규화 후 위치를 원문 offset으로 되돌리는 매핑이 필요하다.

## 상호작용

- 막대의 위치와 모양은 초안에서 정한다. 후보는 캔버스 영역 위쪽 막대(Safari, Preview)와 우상단 떠 있는 상자(Figma, VS Code)다. 여러 안을 초안에 그려 사용자가 고른다.
- 입력 지연: 마지막 입력 뒤 150ms에 찾는다. 결과 상한은 1,000개이고, 넘으면 "1,000+"로 표시한다.
- 현재 일치로 뷰를 옮길 때 줌은 유지한다. 일치가 뷰의 가운데에 오도록 옮기고, 이미 뷰 안에 있으면 옮기지 않는다.
- 선택(사용자 결정): ⌘Return과 막대의 "Select" 버튼. 둘 다 현재 일치를 담은 가장 가까운 요소를 선택하고 막대는 열어 둔다. Return은 다음 일치로 가는 macOS 관례를 따른다.
- 캔버스 페이지에서 Select·Hand 도구, pick 모드, capture 모드와의 관계:
  - pick·capture 중에는 ⌘F가 꺼진다.
  - Hand 도구에서도 찾기는 동작한다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- 검색어·텍스트 정규화와 offset 매핑: 대소문자, NFC, 결합 문자, 한글 자모
- 일치 찾기: 여러 노드에 걸친 텍스트를 이어 붙여 찾고, 블록 경계에서 끊는다
- rect 자르기: overflow clip과 frame 경계의 교차, 0 면적 제거
- 순서: frame 순서 → 문서 순서
- 현재 순번 이동과 회전, 다시 그린 뒤 순번 유지
- 뷰 이동 판정: 뷰 안인지, 옮길 목표 위치
- 막대 문구: "N of M", "No results", "1,000+"

## 형식 변경

- 없다. canvas 메시지는 내부 형식이다(ARCHITECTURE §3 'Selection': 저장되는 schema, socket, CLI 계약이 없다).

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- PRODUCT §5 item 4에 찾기 규칙을 더하고, item 2의 메뉴 목록에 Find 항목을 더한다.
- ARCHITECTURE §3 'Selection'(또는 새 'Find' 절)에 `find` 메시지와 신뢰 경계를 적는다.

## Postmortem에서 가져온 함정

- `/tdd` 전에 `grep -rn 'canvasScript\|CanvasController\|frame jump\|overlay\|IME' docs/postmortem/`로 다시 확인한다. 특히 볼 것은 세 가지다.
  - 캔버스 메시지 위조와 `seq` 순서(ARCHITECTURE §3).
  - 한국어 IME 조합 중 키 처리(#529의 ⌥L 사례).
  - board transform 밖 overlay의 1px 유지(measurement).

## 위험과 미지수

- **큰 보드의 성능**: 텍스트 노드가 많은 보드에서 매 입력마다 걷는 비용이 크다. 결과 상한과 입력 지연으로 막고, 실제 큰 canvas(`.doan/canvases/` 중 가장 큰 것)에서 잰다.
- **캔버스 스크립트의 DOM 변경**: 캔버스가 스스로 DOM을 바꾸면 결과가 금방 낡는다. 문서가 바뀐 것(reload)과 달리 감지하지 않고, 다음 이동 때 다시 찾는다. 이 결정은 리뷰에서 확인한다.
- **`checkVisibility` 지원**: Electron의 Chromium 버전에서 동작하는지 PoC로 확인한다(T0).
