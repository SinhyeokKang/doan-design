# 보드 컨텍스트 메뉴와 요소 WebP 추출 — design

## 영향 범위

### 보드 컨텍스트 메뉴 (앱)

- 캔버스 스크립트(`canvasScript.ts`)는 이미 신뢰할 수 있는 모든 `pointerdown`(우클릭·Ctrl 포함)을 `press`로 앱에 보낸다(ARCHITECTURE §3 'Canvas presses'). 우클릭·Ctrl-클릭을 위해 새 메시지 `context`(iframe 좌표, 대상 판정에 쓸 정보)를 더하거나 `press`에 버튼 정보를 더한다. 어느 쪽인지는 구현에서 정하고 ARCHITECTURE 'Untrusted messages'에 근거를 적는다. 캔버스 스크립트는 그 iframe의 기본 `contextmenu`를 막는다(지금은 메뉴가 없으므로 동작이 바뀌지 않는다).
- `CanvasController.ts`: 우클릭이 선택 밖이면 왼클릭과 같은 선택 규칙(프레임 먼저, PRODUCT §5 'Selection')을 먼저 적용하고, iframe 좌표를 창 좌표로 바꿔 canvas-sort의 공통 컨텍스트 메뉴 부품을 그 점에 연다. Hand, pick, Capture area, 텍스트 드래그 중에는 열지 않는다. 메뉴가 닫히면 포커스는 `section.area`로 돌아간다.
- 메뉴 항목(드래프트에서 목록·순서·문구 확정): Add to message(Picker의 칩 넣기와 같은 경로), Zoom to selection(⇧2와 같은 경로), Play prototype(⇧Space와 같은 판단·이유, 표시된 프레임), Export as WebP…, Export prototype…(프로토타입 창 헤더의 Export와 같은 경로, 표시된 프레임). 사용 불가는 지금 그 동작의 이유 문구를 그대로 쓴다.

### 렌더와 WebP (main)

- 한 경로를 앱 메뉴와 CLI가 같이 쓴다: `renderTarget(root, canvasPath, {frame | element}) → webp bytes`.
- 렌더는 오프스크린 창에서 한다. 썸네일 창(`thumbnailWindow.ts`: 격리 partition, sandbox, 측정 스크립트, 실패·시간 초과 처리)과 같은 방식으로 캔버스를 띄우고, 대상(`[data-doan-frame="<id>"]` 또는 `[data-doan-id="<id>"]`, 앱 메뉴는 선택된 노드)을 찾아 사각형을 잰다. 창 크기를 대상 크기에 맞추고 `deviceScaleFactor` 2로 `capturePage(rect)` 한다. 보드의 앱 표시는 이 창에 없으므로 들어갈 수 없다.
- 투명: 대상의 조상과 형제가 그리는 픽셀을 빼야 한다(사용자 결정: 요소가 그리는 픽셀만). 방법은 PoC로 정한다(후보: 투명 창 + 대상 밖 요소 `visibility: hidden`·조상 배경 투명화를 측정 스크립트가 적용, 또는 대상을 복제해 빈 문서에 그리기).
- WebP 인코딩: Electron `nativeImage`에는 WebP 출력이 없는 것으로 안다(`toPNG`, `toJPEG`, `toBitmap`; 기억이며 PoC에서 Electron 45로 확인). 후보: 오프스크린 창의 격리된 스크립트에서 `OffscreenCanvas.convertToBlob({type: "image/webp", quality: 1})`, 또는 새 의존성. 무손실 여부와 알파 보존을 PoC로 확인한다. 새 의존성은 ARCHITECTURE의 의존성 제약을 확인하고 사용자에게 묻는다.
- 크기 한도: 2× 기준 한 변 최대 길이(GPU 텍스처 한도)를 PoC로 재고, 넘으면 거부한다(`target_too_large`). 크기 0이면 `target_empty`.
- 저장(앱): `canvas:export`처럼 main이 저장 패널을 연다. 기본 이름은 `<캔버스 stem>-<frame id 또는 data-doan-id, 없으면 태그>.webp`(드래프트에서 확정). 진행·실패 toast는 canvas Export의 것을 쓴다.

### CLI와 형식

- `doan export <canvas path> (--frame <id> | --element <doan-id>) --webp -o PATH --json`. `--webp`는 `--frame`이나 `--element` 중 하나가 필요하고 `--prototype`과 함께 쓸 수 없다. 경로 규칙과 `-o` 규칙은 지금 `doan export`와 같다(canvas-folders 뒤에는 하위 폴더 캔버스도 받는다).
- 렌더는 실행 중인 앱에 맡긴다: 새 app-socket 명령 `render`(새 `v`; canvas-sort가 v9 `sort`를 쓰므로 그다음 번호, 머지 순서대로 정한다). 요청 `{v, token, root, path, frame | element, out}`, 응답 `{v, ok, bytes, width, height}` 또는 오류. 앱이 파일을 쓰는지 CLI가 바이트를 받아 쓰는지는 64 KiB 줄 상한(ARCHITECTURE §4 'Connection contract') 때문에 앱이 `out`에 쓰는 쪽을 기본으로 한다(PoC에서 확인). 앱이 꺼져 있으면 `app_not_running`과 앱을 켜라는 `nextSteps`(PRODUCT §5 'Deferred'의 렌더 검사 메모와 같은 규칙). 앱을 띄우지 않는다.
- 스키마 `schema/app-socket.v<N>.schema.json`과 fixtures(Go와 TS가 같이 읽는다).
- 가이드(`cli/internal/cli/skill.md`): `doan export` 줄에 `--webp`를 더한다. "only if asked; PATH theirs, not in `.doan/`" 규칙 그대로. 가이드 출력 예산(`skillOutputBudget`) 안에서.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `contextTarget(press, selection)`: 우클릭 자리와 지금 선택에서 메뉴 대상(지금 선택 유지 또는 새 선택)을 정한다. 왼클릭 선택 규칙을 그대로 부른다.
- `boardMenuItems(target, state)`: 대상과 앱 상태(표시된 프레임, 재생 가능, 잠금, 보드 그림 여부, pick 중 등)에서 항목, 순서, 사용 불가 이유.
- `iframeToWindow(point, view)`: iframe 좌표 → 창 좌표.
- `exportName(canvasStem, target)`: 기본 파일 이름(파일 이름에 쓸 수 없는 글자 처리).
- `renderRect(rect, scale, limit)`: 캡처 사각형과 창 크기, 한도 판정(`target_empty`, `target_too_large`).
- Go `exportArgs`: `--webp`와 `--frame`·`--element`·`--prototype`·`-o` 조합 판정. `renderReply`: 응답 한 줄 → 결과·실패.

## postmortem과 BACKLOG에서 가져온 주의점

- 2026-11-26 "A thumbnail job that never captured stuck as "Preview unavailable"": 렌더 작업은 모든 경로에서 끝나야 한다(시간 초과, 창 닫힘, 캔버스 로드 실패). CLI는 응답 없이 기다리지 않는다.
- 2026-10-25 "A failed embedded frame suppressed a healthy outer thumbnail": 캔버스 안의 iframe 실패가 대상 렌더를 막지 않게 한다.
- BACKLOG Known defects: 자기 renderer를 영원히 멈추는 캔버스가 같은 세션의 뒤 썸네일을 모두 흰 이미지로 만든다. 렌더 창이 썸네일 창과 renderer를 공유하면 같은 문제가 추출에도 온다. 별도 partition이나 프로세스 정책을 design 단계에서 정하고, 흰 이미지를 성공으로 쓰지 않는다.
- 2026-10-27 "Runtime clipboard capture constructed an item with no MIME types": 이번에는 클립보드를 쓰지 않지만, 바이트를 파일로 쓰기 전에 WebP 서명(`imageType`)을 확인한다.
- 2026-11-18 "Space after a click on a canvas toolbar tool pressed the tool instead of panning", 2026-11-20 "The stale-press test opened the drawer during the canvas click": 우클릭 `press`가 기존 press 처리(열린 목록 닫기, 포커스)와 순서가 엇갈리지 않게 한다.

## 형식, 규약, 결정에 미치는 영향

- PRODUCT §5 'Deferred': "Screenshots and ref comparison for the agent"를 "요소·프레임 파일 추출은 `doan export --webp`; ref 비교와 렌더 검사는 Deferred"로 고친다. §5 'Text edit menu'의 "inside the canvas iframe … there is no menu"를 보드 컨텍스트 메뉴로 고친다. §5 item 2(보드, 툴바)와 item 12(CLI `doan export`).
- ARCHITECTURE: §3 'Canvas presses'(우클릭·Ctrl), 'Untrusted messages'(새 메시지나 필드의 근거), 렌더 경로(오프스크린 창, 투명, WebP 인코딩, 한도), §4 새 app-socket `render`, §11 fixtures, §12 `doan export --webp` 결과와 실패 코드.
- `doan check` 규칙과 캔버스 규약은 바뀌지 않는다.
- 신뢰 경계: 렌더 창은 썸네일 창과 같은 격리(sandbox, partition, 권한 거부)를 쓴다. 캔버스 메시지는 메뉴를 여는 요청일 뿐 메뉴 항목을 정하지 않는다(항목은 앱 상태로 정한다). `out` 경로는 CLI가 정하고 앱은 `.doan/` 안 쓰기를 거부한다.

## PoC (구현 전, T1)

`.scratch/board-context-menu/`의 probe로 격리된 실제 앱에서 확인한다.

- WebP 인코딩 경로(오프스크린 창의 `OffscreenCanvas.convertToBlob` 등)와 무손실·알파 보존, 결과 크기.
- 투명: 대상 밖 픽셀을 빼는 방법과 그 결과(배경 없는 버튼, 그림자·둥근 모서리, `overflow`로 잘린 자식, 부모의 `transform`).
- 보이는 영역보다 큰 대상(긴 프레임)의 캡처와 2× 한 변 최대 길이.
- 앱이 `out`에 쓸 때와 CLI가 바이트를 받을 때의 차이(64 KiB 줄 상한).
- 결과(고른 방법, 측정값)를 이 문서 'PoC 결과'에 적는다.

## 드래프트

`/design-draft board-context-menu`로 새 드래프트 `.doan/canvases/board-context-menu.html`(캔버스 id `board-context-menu`)을 canvas-sort 드래프트의 메뉴 표면 위에 그린다. 프레임:

- `menu`: 요소를 우클릭한 메뉴, 표시된 프레임을 우클릭한 메뉴(Play prototype, Export prototype… 포함), 사용 불가 항목과 이유, 선택 밖을 우클릭해 선택이 바뀐 모습.
- `export`: 저장 패널의 기본 이름, 진행·실패 toast, 투명 배경의 결과 예시(체커 배경 위).

읽을 preset: `clarify`(항목 이름, 이유, toast 문구), `harden`(긴 이름, 큰 대상, 실패).
