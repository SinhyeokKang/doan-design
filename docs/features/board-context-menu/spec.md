# 보드 컨텍스트 메뉴와 요소 WebP 추출 — spec

선행: canvas-sort. canvas-sort가 만드는 앱 공통 컨텍스트 메뉴 부품을 보드에서 쓴다. canvas-sort가 develop에 머지된 뒤 시작한다.

## 사용자

- **사람**: 캔버스 페이지 보드에서 프레임이나 요소를 우클릭(또는 Ctrl-클릭)해 그 대상에 할 수 있는 동작을 메뉴로 고른다. 그중 하나로 요소나 프레임을 WebP 이미지 파일로 저장한다.
- **에이전트**: 사람이 요청하면 `doan export`로 프레임이나 요소(`data-doan-id`)를 WebP 파일로 쓴다.

## 문제

- 보드(캔버스 iframe) 안에서는 우클릭해도 아무 메뉴도 열리지 않는다(PRODUCT §5 'Text edit menu': "inside the canvas iframe … there is no menu"). 선택한 대상에 할 수 있는 동작(메시지에 넣기, 선택으로 확대, 프로토타입 재생, 내보내기)이 툴바·단축키·인스펙터에 흩어져 있다.
- 요소나 프레임 하나를 이미지 파일로 얻을 방법이 없다. Capture area는 보이는 화면의 픽셀을 그 줌 그대로 PNG로 떠서 대화 composer에 넣을 뿐이고, 파일로 저장하지 않는다.
- 에이전트가 렌더 결과를 얻는 기능은 PRODUCT §5 'Deferred'("Screenshots and ref comparison for the agent")에 있다.

## 결정 (사용자)

- 보드의 우클릭·Ctrl-클릭은 앱 공통 컨텍스트 메뉴(canvas-sort)를 포인터 자리에 연다.
- 우클릭한 자리가 지금 선택 안이면 그 선택이 대상이다. 밖이면 왼클릭과 같은 규칙(프레임 먼저)으로 선택을 바꾼 뒤 메뉴를 연다.
- 메뉴에는 그 대상에 할 수 있는 동작을 모두 넣는다. 예: 표시된 프레임이면 프로토타입 재생.
- 추출은 메뉴 항목으로만 제공한다. 별도 버튼은 두지 않는다.
- 앱에서 추출한 WebP는 macOS 저장 패널로 저장한다. 저장소에는 아무것도 쓰지 않는다.
- 해상도는 보드 줌과 관계없이 CSS px의 2배로 고정이다. 앱과 CLI가 같은 결과를 낸다.
- 요소 뒤가 비어 있으면 그 부분은 투명이다. 요소가 그리는 픽셀만 담는다.
- CLI로도 추출한다(`doan export`). PRODUCT §5 'Deferred'의 에이전트 스크린샷 항목 중 "요소·프레임을 파일로 추출"만 이번 범위로 가져오고, ref 비교와 자동 검증 용도는 Deferred에 남긴다.

## 완료 조건

1. 캔버스 페이지 보드(Select 도구)에서 프레임이나 요소를 우클릭하거나 Ctrl-클릭하면 그 대상의 메뉴가 포인터 자리에 열린다. 선택 밖이면 먼저 왼클릭과 같은 대상이 선택된다. Hand 도구, pick, Capture area 중에는 열리지 않는다.
2. 메뉴는 대상에 할 수 있는 동작을 지금 앱의 동작과 같은 이름·같은 사용 불가 이유로 보인다. 최소: Add to message, Zoom to selection, Play prototype(표시된 프레임), Export as WebP…, Export prototype…(표시된 프레임). 목록과 순서는 드래프트에서 정한다.
3. Export as WebP…는 저장 패널을 열고(기본 이름은 드래프트에서), 고른 파일에 대상을 2× WebP로 쓴다. 요소 뒤의 빈 부분은 투명하다. 보드의 선택 표시, hover, 마커, 툴바 같은 앱 표시는 들어가지 않는다. 진행과 실패는 canvas Export와 같은 toast로 알린다.
4. 보드가 그 줌에서 보이지 않는 부분(화면 밖, 스크롤 영역 아래)까지 대상 전체가 이미지에 담긴다.
5. `doan export <canvas path> --frame <id> --webp -o <path> --json`과 `--element <data-doan-id>`가 같은 2× WebP를 쓴다. 앱이 꺼져 있으면 렌더 검사 메모(PRODUCT §5 'Deferred')대로 실패하고 앱을 켜 달라고 안내한다. 없는 id, 크기 0인 대상, 너무 큰 대상은 이유와 함께 거부한다.
6. 가이드는 `doan export --webp`를 "사람이 요청할 때만, 경로는 사람의 것이고 `.doan/` 밖"으로 안내한다(지금 `doan export` 줄과 같은 규칙). `/agent-eval`에서 사람이 "로그인 버튼을 WebP로 뽑아 줘"라고 하면 에이전트가 그 요소의 `data-doan-id`로 `doan export --webp`를 실행한다.
7. 메뉴는 키보드로도 다룬다(공통 부품의 규칙: Esc로 닫으면 포커스가 보드로 돌아간다).

## 비목표

- ref 비교, 렌더 검사, 에이전트의 자동 화면 확인(Deferred에 남는다).
- PNG·SVG 같은 다른 형식, 배율 선택, 클립보드 복사.
- 여러 요소를 한 번에 추출하는 것.
- 내보낸 viewer(`doan export` HTML)의 우클릭 메뉴.
- 프로토타입 창 안의 우클릭 메뉴.
- 캔버스 텍스트 범위에서의 메뉴(지금 ⌘C 동작은 그대로).
