# 보드 컨텍스트 메뉴와 요소 WebP 추출 — design

## 영향 범위

### 보드 컨텍스트 메뉴 (앱)

- 캔버스 스크립트(`canvasScript.ts`)는 이미 신뢰할 수 있는 모든 `pointerdown`(우클릭·Ctrl 포함)을 `press`로 앱에 보낸다(ARCHITECTURE §3 'Canvas presses'). 하지만 `parseCanvasMessage`는 `press`의 필드를 하나도 남기지 않고, `select`·`clear`는 우클릭·Ctrl-클릭에서 나오지 않는다. 그래서 `press`는 그대로 두고, 캔버스 스크립트가 신뢰할 수 있는(`isTrusted`) `contextmenu`에서 새 메시지 `context`를 보낸다. 캔버스 스크립트는 그 iframe의 기본 `contextmenu`를 막는다(지금은 메뉴가 없으므로 동작이 바뀌지 않는다).
- **대상 판정은 캔버스 스크립트가 한다.** 프레임 먼저 규칙(`frameStep`)과 지금 선택된 노드는 캔버스의 live DOM에만 있다(ARCHITECTURE §3 'Frame entry'). 그래서 `contextmenu`의 대상이 지금 선택된 노드 안(`selected.contains(target)`)이면 선택을 그대로 두고, 밖이면 왼클릭과 같은 `choose(target, metaKey)`를 거쳐 선택을 바꾼다(빈 곳이면 왼클릭처럼 선택이 풀린다). 그 뒤 `context`를 보낸다. `context`는 자신이 따르는 선택 `seq`를 담아, 렌더러가 그 우클릭이 만든 선택을 적용한 뒤에만 메뉴를 열게 한다.
- **신뢰**: `context`도 캔버스 스크립트가 위조할 수 있다(ARCHITECTURE §3 'Untrusted messages'). 메뉴가 열리면 포커스가 메뉴로 가므로, 위조한 `context`가 composer에서 타이핑하던 포커스를 빼앗을 수 있다. 그래서 렌더러는 'Canvas click focus'와 같은 근거로 연다: main이 읽은 OS 커서(`pointer:get`)가 500 ms 안에 `.area` 안에 있을 때만 연다. 메뉴 위치도 그 커서 값(창 좌표)을 쓴다. 그러면 iframe 좌표를 창 좌표로 바꾸는 계산이 필요 없다. 캔버스 메시지는 메뉴를 여는 요청일 뿐 메뉴 항목을 정하지 않는다(항목은 앱 상태로 정한다). 커서가 캔버스 위에 있는 동안의 위조는 여전히 메뉴를 열 수 있다. 이 한계는 'Untrusted messages'에 적는다.
- `CanvasController.ts`: 선택을 적용한 뒤 canvas-sort의 공통 컨텍스트 메뉴 부품을 커서 점에 연다. 다음 상황에서는 열지 않는다: Hand, Space 드래그, pick, Capture area, 텍스트 드래그, 리로드가 선택을 다시 찾는 중, 모달·잠금. Esc나 바깥 클릭으로 닫으면 포커스는 `section.area`로 돌아간다. 항목을 고르면 그 동작의 포커스 규칙을 따른다(Add to message는 size bubble의 Add to message처럼 composer로 간다).
- **대상이 사라질 때**: 메뉴가 열린 동안 리로드가 선택을 잃거나(지금처럼 "The selection is no longer in the canvas." toast) 다른 문서·다른 캔버스로 바뀌면 메뉴를 닫고 포커스를 `section.area`로 보낸다.
- **경계와 한계**: 캔버스 iframe 안의 중첩 iframe(`iframe`, `frame`, `object`, `embed`)에서 일어난 `contextmenu`는 스크립트에 닿지 않으므로 메뉴가 열리지 않는다(지금 'Practical nested iframe limit'과 같은 이유). 우클릭은 primary press가 아니므로 캔버스 텍스트 범위를 지우지 않는다. 보드 여백(iframe 밖, 앱 문서) 우클릭은 왼클릭처럼 선택을 풀고 메뉴를 열지 않는다.
- **프레임 라벨**(canvas-frame-label, PR #439로 develop에 있음): 라벨은 앱 문서의 요소이고, 지금 PRODUCT §5 item 4는 "the right button and Ctrl-click do nothing"이다(`CanvasController.ts`의 라벨 press 처리가 `event.button !== 0 || event.ctrlKey`를 거른다). 라벨 우클릭에서 그 프레임의 메뉴를 열지는 사용자 결정이 필요하다(아래 '미결'). 정해지기 전에는 지금 동작을 유지한다.
- 메뉴 항목(드래프트에서 목록·순서·문구 확정). 사용 불가 이유는 지금 그 동작의 문구를 그대로 쓴다.
  - Add to message: size bubble의 Add to message와 같은 경로와 판단(`bubbleAddAvailability`, `canvasPicker.ts`의 `ADD_TO_MESSAGE_UNAVAILABLE`, composer 이유, 앵커 한도). id 없는 프레임은 칩을 만들지 않는다.
  - Zoom to selection: ⇧2·줌 메뉴와 같은 명령(`zoomControl.ts`의 `zoomSelection`). 줌 메뉴에서는 선택이 없을 때만 꺼지고 이유 문구가 없다. 메뉴가 열린 동안에는 항상 선택이 있으므로 늘 사용할 수 있다.
  - Play prototype: size bubble의 Play와 같은 판단(`prototypePlay.ts`의 `sizeBubblePlay`, 이유는 `playTooltip`·`playability.ts`). 표시된 프레임이 대상일 때.
  - Export as WebP…: 아래 '렌더와 WebP'.
  - Export prototype…(표시된 프레임): 지금 Export prototype은 프로토타입 창 전용 요청(`prototype:export`, `PROTOTYPE_WINDOW_REQUESTS`)이다. 그 창이 그 프레임을 재생 중일 때만 대상이 되고(`createPrototypeExport`의 `target`), 저장 패널도 그 창의 sheet다. 그래서 보드에서는 같은 경로를 쓸 수 없다. 대신 main 창의 새 요청이 같은 CLI 실행(`doan export --frame <id> --prototype`), 같은 기본 이름(`prototypeExportName`), 같은 잠금과 Show in Finder 흐름(`canvasExport.ts`의 `exportFlow`)을 쓰고, 결과는 main 창의 canvas Export toast로 알린다.

### 렌더와 WebP (main)

- 한 경로를 앱 메뉴와 CLI가 같이 쓴다: `renderTarget(root, canvasPath, {frame | element | anchor}) → webp bytes`.
- **렌더 창**: 썸네일 창(`thumbnailWindow.ts`)과 같은 격리를 쓴다: 숨은 창, preload 없음, `sandbox`, `contextIsolation`, 권한·다운로드·탐색·새 창 거부, `data:` host와 매번 새 sandbox iframe. 단, 썸네일 창과 큐는 따로 둔다. 그래야 추출이 썸네일 큐 뒤에서 기다리지 않고, 추출 실패가 썸네일을 막지 않는다. 렌더는 한 번에 하나만 하고, 진행 중에 들어온 요청은 `busy`로 거부한다.
- **대상 찾기**: CLI는 `[data-doan-frame="<id>"]` 또는 `[data-doan-id="<id>"]`로 찾는다. 앱 메뉴는 선택의 앵커로 찾는다. 리로드가 선택을 다시 찾는 순서(유일한 `data-doan-id`, selector, frame id; ARCHITECTURE §3 'Anchors', 'Selection lifetime')와 같다. 찾은 노드의 사각형은 썸네일 측정처럼 짧은 문자열 답으로 받아 main이 범위를 검사한다(캔버스가 답을 위조할 수 있다).
- **렌더하는 상태**: 렌더 창은 캔버스 파일을 새로 띄운다. 그래서 결과는 파일을 처음 연 상태이고, 보드에서 캔버스 스크립트나 Option-클릭으로 바뀐 상태(열린 드롭다운 등)는 담기지 않는다. 앱과 CLI가 같은 결과를 낸다는 결정에서 나오는 결과이며, PRODUCT에 한계로 적는다.
- **2× 고정**: 숨은 일반 창의 `capturePage`는 그 창이 있는 디스플레이의 배율로 찍는다. 그래서 렌더 창은 캔버스를 띄우기 전에 CDP `Emulation.setDeviceMetricsOverride`(`deviceScaleFactor: 2`)로 배율을 강제한다. 1×로 강제한 디스플레이에서도 2×가 나온다('PoC 결과' 2).
- 투명: 대상의 조상과 형제가 그리는 픽셀을 뺀다(사용자 결정: 요소가 그리는 픽셀만). main이 캔버스 frame에서 실행하는 스크립트가 대상 subtree 밖의 모든 요소(조상, 형제, 그 `::before`·`::after`)를 `visibility: hidden !important`로 숨기고 `html`·`body` 배경을 투명하게 한다. 대상 자신이 원래 `visible`이면 `visibility: visible`을 준다. host는 CDP `Emulation.setDefaultBackgroundColorOverride`로 기본 배경을 투명하게 한다. 대상을 복제해 빈 문서에 그리는 방법은 조상 선택자와 상속 스타일을 잃어 쓰지 않는다('PoC 결과' 3).
- WebP 인코딩: Electron 45.3.4의 `nativeImage`에는 WebP 출력이 없다(`app/node_modules/electron/electron.d.ts`: `toPNG`, `toJPEG`, `toBitmap`, `toDataURL`뿐이고 `toDataURL`의 옵션은 `scaleFactor`뿐). 그래서 CDP `Page.captureScreenshot`(`format: "png"`, `clip`)로 대상을 띠 단위로 찍고, 렌더 창 host 문서에서 main이 실행하는 스크립트가 띠들을 `OffscreenCanvas` 하나에 이어 그린 뒤 `convertToBlob({type: "image/webp", quality: 1})`로 인코딩한다. 결과는 무손실(VP8L)이고 알파를 보존한다. 캔버스 iframe 안에서는 인코딩하지 않는다(캔버스가 결과를 바꿀 수 있다). 새 의존성은 없다('PoC 결과' 1, 4).
- 크기 한도: WebP 형식의 한 변 최대 길이는 16,383 px이므로 2× 기준으로 대상 한 변은 8,191 CSS px 이하여야 한다. 띠 단위 캡처로 8,191×8,191 CSS px까지 온전히 찍히므로 이 값이 한도다('PoC 결과' 4). 넘으면 거부한다(`target_too_large`, 한도를 메시지에 적는다). 크기 0이면 `target_empty`.
- 저장(앱): `canvas:export`처럼 main이 저장 패널을 연다. 기본 이름은 `<캔버스 stem>-<frame id 또는 data-doan-id, 없으면 태그>.webp`(드래프트에서 확정)이다. 파일 이름에 쓸 수 없는 글자는 `prototypeExportName`과 같은 규칙(`/`, `:`, 제어 문자 → `-`)으로 바꾼다. `canvasExport.ts`에 이미 `exportName(path)`가 있으므로 새 함수는 다른 이름(`webpExportName`)으로 둔다. `.doan/` 안을 고르면 지금 canvas Export처럼 거부한다(`insideDoan`). 잠금(같은 root·path의 추출은 하나)과 Show in Finder는 `exportFlow`와 같게 한다. 진행·실패는 canvas Export의 toast 부품으로 알린다. 실패 문구(대상 없음, 크기 0, 한도 초과, 렌더 실패·시간 초과, `busy`)는 드래프트에서 정한다.

### CLI와 형식

- `doan export <canvas path> (--frame <id> | --element <doan-id>) --webp -o PATH [--force] --json`. `--webp`는 `--frame`이나 `--element` 중 하나가 필요하고 `--prototype`과 함께 쓸 수 없다. 지금 `exportInput`(`prototype_rules.go`)은 `--prototype` 없는 `--frame`을 "--frame needs --prototype in export; leave both out to export the whole canvas"로 거부하므로, 이 문구와 판정을 `--webp`에 맞게 바꾼다. 경로 규칙과 `-o` 규칙은 지금 `doan export`와 같다(canvas-folders 뒤에는 하위 폴더 캔버스도 받는다).
- **앱에 묻기 전 판정**: `--prototype`처럼 파일에서 먼저 판정한다. 파일에 한 번만 적힌 frame id나 `data-doan-id`여야 하고, 없거나 둘 이상이거나 스크립트가 더하는 id이면 앱에 묻지 않고 거부한다(`frame_not_found`는 지금 코드를 그대로 쓰고, 요소는 새 `element_not_found`). `element_not_found`의 `nextSteps`는 요소에 `data-doan-id`가 없으면 사람에게 묻고 더하라고 안내한다(사람이 요청하지 않은 편집을 하지 않는다, ARCHITECTURE §1 rule A). `doan:width`가 없는 캔버스는 지금 export처럼 거부한다.
- **파일은 CLI가 쓴다.** 지금 `writeExport`(`destination_exists`, `--force`)와 `export.UnderDoan`을 그대로 쓴다. 앱이 소켓으로 받은 경로에 쓰면, 앱 대화의 에이전트가 자기 권한 밖에 파일을 쓸 수 있다. Codex의 Doan permission profile은 앱 소켓을 허용하고 `doan export`는 허용 규칙에 없다(`plan.ts`의 `CODEX_ALLOWED_COMMANDS`, `CLAUDE_ALLOW_RULES`). 그래서 Plan이나 Ask first 모드의 에이전트도 소켓만 거쳐 sandbox 밖에 쓸 수 있게 된다(postmortem 2026-11-18). CLI가 쓰면 그 쓰기는 에이전트의 sandbox와 permission mode를 따른다. 쓰기 전에 받은 바이트의 WebP 서명(`RIFF`…`WEBP`)을 확인한다.
- **app-socket v10 `render`**(canvas-sort가 v9 `sort`를 쓴다; 새 명령은 새 `v`, ARCHITECTURE §4). 연결 계약(ARCHITECTURE §4 'Connection contract')은 한 번의 주고받기마다 2 s deadline(`active.go`의 `activeTimeout`)과 64 KiB 줄 상한이다. 렌더는 2 s 안에 끝나지 않고(썸네일의 `LOAD_LIMIT_MS` 8 s, `JOB_LIMIT_MS` 20 s), 결과는 64 KiB보다 클 수 있다. 그래서 한 번의 요청·응답으로 만들지 않는다. v2 onboarding의 `requestId`·`status`처럼 시작, 상태 조회, 결과 조각 읽기로 나눈다. 앱은 결과를 id로 잠시 메모리에 두고(마지막 조각을 읽거나 시간이 지나면 버린다), CLI는 조각을 이어 붙여 쓴다. 조각은 원본 45 KiB(46,080 B, base64 61,440자)이고, 답 한 줄이 64 KiB 안에 든다('PoC 결과' 5). 메시지 모양과 보관 시간은 T3에서 정한다. 요청의 `path`는 canvas-folders의 경로 규칙을 따른다.
- **자격 증명**(postmortem 2026-11-18: 새 소켓 버전은 대화 자격 증명과 Codex 규칙을 같은 변경에서 정한다): v10은 대화 token도 받는다. 사람이 앱 대화에서 "WebP로 뽑아 줘"라고 할 수 있어야 하고, `render`는 등록된 root의 캔버스를 읽어 바이트를 돌려줄 뿐이며, 파일 쓰기는 CLI가 에이전트의 권한 안에서 한다. Codex 규칙과 Claude 허용 규칙은 바꾸지 않는다(`doan export`는 지금처럼 그 모드의 규칙을 따른다). `runtime.conversation.test.ts`에 v10 허용을, `plan.test.ts`에 `doan export`가 허용 목록에 없음을 고정한다.
- 실패: 앱이 꺼져 있으면 `app_not_running`과 앱을 켜라는 `nextSteps`(PRODUCT §5 'Deferred'의 렌더 검사 메모와 같은 규칙). 앱을 띄우지 않는다. 다른 `v`의 답과 예전 앱의 v1 `bad_request`는 `app_protocol_mismatch`, 등록되지 않은 worktree는 `project_not_open`(자동 등록 없음, v4–v9와 같다), 렌더 중이거나 앱이 준비 중이면 `busy`, 그리고 `target_empty`, `target_too_large`, 로드 실패·시간 초과는 `render_failed`다. 새 코드는 `envelope.go`의 `ExitCode`에 넣는다(빠뜨리면 exit 1). 가이드의 exit code 줄에도 넣는다.
- 스키마 `schema/app-socket.v10.schema.json`과 fixtures `schema/fixtures/app-socket-v10/`(Go와 TS가 같이 읽는다, 예전 앱의 `v1-bad-request.json` 포함).
- 가이드(`cli/internal/cli/skill.md`): `doan export` 줄에 `--webp`와 "앱이 필요하다"를 더한다. "only if asked; PATH theirs, not in `.doan/`" 규칙은 그대로다. 가이드 출력 예산(`skillOutputBudget`, 22,000 B) 안에서 한다. develop의 `doan skill --json`이 21,830 B라 남은 것은 170 B이고, canvas-folders와 canvas-sort가 먼저 문장을 더한다. 그래서 T8은 두 feature가 머지된 뒤 크기를 다시 재고, 더하는 바이트만큼 다른 문장을 줄인다. 줄일 때는 조건과 예외를 잃지 않도록 가이드 계약 테스트를 함께 지킨다(postmortem 2026-10-29와 그 후속). exit code 줄에 더하는 새 코드도 예산에 든다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- 캔버스 스크립트 `lib`의 `contextStep(selected, target, direct)`: 우클릭 대상이 지금 선택 안인지 판단해 선택 유지 또는 왼클릭과 같은 새 선택(`selectTarget`, `frameStep`)을 돌려준다. `frameStep`처럼 `canvasScript.test.ts`에서 테스트한다.
- `boardMenuItems(target, state)`: 대상과 앱 상태(표시된 프레임, 재생 가능, 잠금, 보드 그림 여부, pick 중, composer 이유 등)에서 항목, 순서, 사용 불가 이유.
- `contextOpens(state, cursor)`: 메뉴를 열지 판정한다(도구, pick, Capture area, 텍스트 드래그, 리로드 중, 모달·잠금, 커서가 `.area` 안).
- `webpExportName(canvasPath, target)`: 기본 파일 이름(파일 이름에 쓸 수 없는 글자 처리).
- `renderRect(rect, scale, limit)`: 캡처 사각형과 창 크기, 한도 판정(`target_empty`, `target_too_large`).
- Go `exportArgs`: `--webp`와 `--frame`·`--element`·`--prototype`·`-o` 조합 판정. 파일에서 대상 id 판정(없음, 둘 이상). `renderReply`: v10 응답 한 줄 → 결과·실패. 조각 이어 붙이기와 WebP 서명 확인.

## postmortem과 BACKLOG에서 가져온 주의점

- 2026-11-26 "A thumbnail job that never captured stuck as "Preview unavailable"": 렌더 작업은 모든 경로에서 끝나야 한다(시간 초과, 창 닫힘, 캔버스 로드 실패). CLI는 응답 없이 기다리지 않는다.
- 2026-10-25 "A failed embedded frame suppressed a healthy outer thumbnail": 캔버스 안의 iframe 실패가 대상 렌더를 막지 않게 한다.
- BACKLOG Known defects: 자기 renderer를 영원히 멈추는 캔버스가 같은 세션의 뒤 썸네일을 모두 흰 이미지로 만든다(같은 사이트의 renderer 재사용이 원인으로 보이나 확인되지 않음). 렌더 창이 그 renderer를 공유하면 같은 문제가 추출에도 온다. 성공은 픽셀 내용으로 판단하지 않는다(흰 요소도 정상 결과다). 대상 측정 답이 제한 시간 안에 와야만 성공으로 보고, 답이 없으면 `render_failed`로 끝낸다. 시간 초과 뒤 그 frame의 renderer를 끝낼지, 작업마다 partition을 따로 둘지는 PoC로 정한다.
- 2026-10-27 "Runtime clipboard capture constructed an item with no MIME types": 이번에는 클립보드를 쓰지 않지만, 바이트를 파일로 쓰기 전에 WebP 서명을 확인한다.
- 2026-11-18 "Agents in Doan conversations held the same app-socket credential and Codex command rule as the person's terminal"과 2026-11-19 재발: 새 소켓 버전의 대화 token 허용과 Codex 규칙을 같은 변경에서 정하고 테스트로 고정한다. 앱이 소켓 요청의 경로에 쓰지 않는다(위 'CLI와 형식').
- 2026-11-18 "Space after a click on a canvas toolbar tool pressed the tool instead of panning", 2026-11-20 "The stale-press test opened the drawer during the canvas click": 우클릭 `press`와 `context`가 기존 press 처리(열린 목록 닫기, 포커스)와 순서가 엇갈리지 않게 한다.
- 2026-11-03 "A canvas row menu closed by Esc dropped focus to the page body": 메뉴를 닫은 뒤 포커스가 돌아갈 곳(`section.area`)이 늘 있는지 확인한다.
- 2026-11-20 "CLI recovery named a menu item the user could not find": CLI `nextSteps`나 가이드가 앱 메뉴 항목을 말하면 메뉴 정의의 전체 문구와 맞추고 테스트로 고정한다.

## 형식, 규약, 결정에 미치는 영향

- PRODUCT §3 In scope 8(Export, 지금은 HTML 파일만 말한다)에 요소·프레임 WebP를 더한다. §5 'Deferred': "Screenshots and ref comparison for the agent"를 "요소·프레임 파일 추출은 `doan export --webp`; ref 비교와 렌더 검사는 Deferred"로 고친다. §5 'Text edit menu'의 "inside the canvas iframe … there is no menu"를 보드 컨텍스트 메뉴로 고친다. §5 item 2(보드, 툴바), item 4(우클릭과 선택, 라벨 우클릭 결정), item 10(앱이 필요한 명령에 `doan export --webp`), item 12(CLI `doan export`). 렌더는 파일을 처음 연 상태라는 한계도 적는다.
- ARCHITECTURE: §3 'Canvas presses'(우클릭·Ctrl과 `context`), 'Untrusted messages'(`context`의 근거와 커서 확인), 렌더 경로(렌더 창, 투명, 2×, WebP 인코딩, 한도), §4 첫 문단의 앱이 필요한 명령 목록, 'App-socket credentials'(대화 token이 받는 버전), 'Dispatch'의 버전 범위, 새 v10 `render` 절, §11 fixtures, §12 `doan export --webp` 결과와 실패 코드·exit, §14 eval 가짜 앱의 v10.
- README: CLI 표와 "앱 없이 동작하는 명령" 문장(`doan export --webp`는 앱이 필요하다).
- `doan check` 규칙과 캔버스 규약은 바뀌지 않는다.
- 신뢰 경계: 렌더 창은 썸네일 창과 같은 격리(sandbox, 권한 거부)를 쓴다. 캔버스 메시지는 메뉴를 여는 요청일 뿐 메뉴 항목을 정하지 않고, 메뉴는 OS 커서가 `.area` 안일 때만 열린다. 파일은 CLI가 쓰고 앱은 소켓 요청의 경로에 쓰지 않는다.

## 리뷰 뒤 결정 (사용자)

- 프레임 이름표(canvas-frame-label)를 우클릭·Ctrl-클릭하면 그 프레임을 선택하고 프레임 메뉴를 연다. PRODUCT §5 item 4의 "우클릭은 아무것도 하지 않음"을 승격 때 고친다. 이름표는 앱 문서에 있으므로 캔버스 `context` 메시지가 아니라 앱 쪽 이벤트로 받는다.
- 키보드로도 연다: 캔버스 영역(`section.area`)에 포커스가 있을 때 키보드 `contextmenu`(Shift+F10, VoiceOver VO+Shift+M)가 지금 선택의 메뉴를 선택 사각형 자리에 연다. 선택이 없으면 열지 않는다.
- 추출하는 모습은 파일을 새로 연 상태다(앱과 CLI가 같은 결과). 보드에서 바꾼 상태(누른 탭, 열린 모달, 스크롤)는 담기지 않는다.

## PoC (구현 전, T1)

`.scratch/board-context-menu/`의 probe(저장소 Electron으로 띄운 독립 main 스크립트, 렌더 창은 썸네일 창과 같은 모양)로 확인한다. 패키지된 앱에서의 확인은 T9에 남는다.

- WebP 인코딩 경로(host 문서의 `OffscreenCanvas.convertToBlob`, CDP `Page.captureScreenshot` `format: "webp"`)와 무손실·알파 보존, 결과 크기.
- 2× 강제(1× 디스플레이 포함): device emulation, CDP metrics override, 오프스크린 렌더링 중 무엇이 되는지.
- 투명: 대상 밖 픽셀을 빼는 방법과 그 결과(배경 없는 버튼, 그림자·둥근 모서리, `overflow`로 잘린 자식, 부모의 `transform`).
- 보이는 영역보다 큰 대상(긴 프레임)의 캡처와 2× 한 변 최대 길이(WebP 16,383 px와 캡처 한도 중 작은 값).
- 결과 전달: 시작·상태·조각 읽기의 조각 크기(64 KiB 줄 상한 안), 몇 MB 결과의 전체 시간, 멈춘 캔버스 뒤 다음 렌더가 정상인지.
- 결과(고른 방법, 측정값)를 이 문서 'PoC 결과'에 적는다.

## PoC 결과

2026-11-29, Electron 45.3.4(Chrome 156.0.8078.100), Retina 디스플레이(배율 2) macOS. probe는 Doan 앱이 아니라 저장소의 Electron으로 띄운 독립 main 스크립트다(`.scratch/board-context-menu/probe.cjs`, 생성 캔버스 `gen.cjs`, 사례 캔버스 `canvases/cases.html`, 조각 측정 `chunks.mjs`). 렌더 창은 썸네일 창과 같은 모양(숨은 창, preload 없음, `sandbox`, `data:` host + CSP, 매번 새 `sandbox="allow-scripts"` iframe, 127.0.0.1 서버)이다. 임시 `--user-data-dir`와 `--use-mock-keychain`을 썼다. 결과 이미지·로그·`results.json`은 `.scratch/board-context-menu/out/<suite>-dsf<배율>/`에 있다.

### 확인하지 못한 것

- 패키지된 앱(fuse가 적용된 `Doan.app`)에서 `webContents.debugger.attach`와 CDP 명령이 되는지. probe는 `node_modules`의 Electron으로만 돌렸다. T9에서 확인한다.
- 실제 1× 외장 디스플레이. `--force-device-scale-factor=1`(Electron `screen`이 배율 1을 보고)로만 확인했다.
- 사진이 많은 대상의 결과 크기. 측정한 대상은 UI(글자, 그라데이션, 카드)뿐이다. 무손실이므로 사진이 많으면 수십 MB가 될 수 있고, 결과 바이트 상한을 둘지는 T5에서 정한다.
- 대상 안의 중첩 iframe, `backdrop-filter`, 대상 밖으로 넘치는 자손, `color-scheme: dark` 캔버스의 iframe 배경.
- 띠 사이 OOPIF 그리기 대기(아래 4)는 8,191×8,191에서 2회만 확인했다.

### 1. WebP 인코딩 — CDP PNG 캡처 + host `OffscreenCanvas` 인코딩

- `nativeImage`에는 WebP 출력이 없다(위 'WebP 인코딩').
- CDP `Page.captureScreenshot`의 `format: "webp"`는 `quality`가 없으면 손실(`VP8 ` chunk)이다. PNG와 비교한 최대 채널 차이가 대부분 26–128이었다. `quality: 100`이면 무손실(`VP8L`)이고 PNG와 픽셀이 같다(모든 사례 `maxDiff 0`).
- host 문서의 `OffscreenCanvas.convertToBlob({type: "image/webp", quality: 1})`도 무손실(`VP8X+ICCP+VP8L`)이고 PNG와 픽셀이 같다. 반투명(알파 128)과 완전 투명이 그대로 남는다.
- 모든 결과가 `RIFF`…`WEBP` 서명으로 시작한다(`webpInfo`가 chunk를 읽어 확인).
- 고른 경로: CDP로 PNG를 띠 단위로 찍고 host `OffscreenCanvas`에서 이어 그려 인코딩한다. 긴 대상은 띠로 나눠 찍어야 하는데(4), CDP WebP는 띠를 이어 붙일 수 없기 때문이다. 대가로 파일이 CDP `quality: 100`보다 크다(1440×4000 프레임 3.59 MB 대 2.20 MB, 드래프트 `menu` 프레임 2.02 MB 대 0.72 MB).

### 2. 2× 고정 — CDP `Emulation.setDeviceMetricsOverride`

- 캔버스를 띄우기 전에 `deviceScaleFactor: 2`를 주면 결과가 CSS 크기의 정확히 2배다(390×844 → 780×1,688).
- `--force-device-scale-factor=1`에서도 같은 2× 크기이고, 글자가 확대한 모양이 아니라 2× 해상도로 그려진다(`out/crops/phone-dsf1.png`와 `phone-dsf2.png`). 다만 디스플레이 배율이 다르면 바이트는 같지 않다. 글자 안티앨리어싱이 조금 다르고, 같은 버튼의 그림자 포함 높이가 75와 74 CSS px로 달랐다. 앱과 CLI는 같은 기계에서 같은 렌더 경로를 쓰므로 같은 결과를 낸다.
- `enableDeviceEmulation`과 오프스크린 렌더링은 시험하지 않았다(CDP가 캡처와 같은 연결에서 되므로).

### 3. 투명 — 대상 밖을 `visibility: hidden`으로 숨기기

- 숨기지 않으면 프레임 배경이 그대로 담긴다(`login-none`: 모든 픽셀 알파 255).
- 숨기기(`*-hide`)는 모든 사례에서 대상이 그리는 픽셀만 남겼다. 결과 이미지는 `out/transparency-dsfnative/*-checker.png`(체커 위 합성).
  - 배경 없는 자리의 버튼, 둥근 모서리·그림자: 모서리와 그림자 밖은 투명, 그림자는 반투명으로 남는다. 형제 프레임의 `::before` 무늬와 프레임 배경은 빠진다.
  - 반투명 배경(`rgba(255,0,0,.5)`): 알파가 그대로 남는다.
  - 조상의 `overflow: hidden`으로 잘린 자식: 잘린 모양 그대로 담기고 잘려 나간 부분은 투명하다. 이미지 크기는 자식의 border box(300×200 CSS)이므로 보이는 부분보다 크다.
  - 조상의 `transform`(회전·확대): 변형된 모양이 담기고, 이미지는 `getBoundingClientRect`의 외접 사각형이다(모서리 투명).
  - 조상 선택자로 꾸민 요소(`.ctx span`)와 그 위를 덮는 형제: 조상이 준 스타일이 남고 덮는 형제는 빠진다.
- 대상을 복제해 빈 문서에 그리기(`*-clone`)는 틀린다. `.card .inner` 같은 조상 선택자가 끊겨 크기가 0이 되거나(`clipped-clone`, `rot-clone`) 조상이 준 색과 자간을 잃는다(`ctx-clone`). 쓰지 않는다.
- 캡처 사각형은 대상의 border box에 대상 자신의 바깥 `box-shadow`와 `outline`만큼 넓힌 것이다. border box만 찍으면 그림자가 잘린다(`login-hide-box` 대 `login-hide-ink`).
- 한계: 조상의 `opacity`, `filter`, `clip-path`, `overflow`, `transform`은 그대로 적용된다(보드에서 보이는 모습과 같다). 대상 밖으로 넘치는 자손은 사각형 밖이라 잘린다.

### 4. 보이는 영역보다 큰 대상과 크기 한도 — 띠 단위 캡처

- 캔버스 iframe은 host와 다른 프로세스(OOPIF)다. `captureBeyondViewport: true`로 host 뷰포트보다 큰 영역을 찍으면, iframe은 host 뷰포트 근처만 그리고 나머지는 투명하게 나온다(1440×4000 프레임에서 위쪽 약 1,040 CSS px만 담김, `out/sizes-beyondviewport-dsfnative/long-1440x4000-checker.png`).
- 그래서 iframe을 문서 높이만큼 키우고, 대상이 host 뷰포트 맨 위에 오도록 iframe을 위로 당긴 뒤(`margin-top: -floor(y)`), 뷰포트를 그 띠 크기로 맞춰 찍는다. host의 `html, body`는 `overflow: hidden`이어야 한다(없으면 스크롤바가 띠 경계에 회색 선으로 찍혔다).
- 한 번에 찍는 영역이 크면 tile 메모리를 넘겨 일부가 오류 없이 비어 나온다. 6,000×6,000 CSS(12,000² px)를 한 번에 찍었더니 아래쪽 약 5%가 투명했고 로그에 `tile memory limits exceeded`가 찍혔다. 4,000×4,000(8,000² px)은 온전했다.
- 띠 높이 1,000 CSS px로 나눠 찍어 이어 붙이면 8,191×8,191 CSS(16,382² px, 띠 9개)가 온전히 나온다(네 귀퉁이 표시 확인, 알파 없음, 2.49 MB, 전체 11.6–12.9 s). 390×8,191과 8,191×300도 온전하다.
- 띠마다 host와 캔버스 frame 양쪽에서 `requestAnimationFrame` 두 번을 기다린 뒤 찍는다. host 쪽만 기다린 실행 1회에서 첫 띠가 통째로 비었다. 양쪽을 기다린 2회는 같은 바이트 크기로 온전했다.
- 한 변 8,192 CSS px(16,384 px)를 CDP WebP로 찍으면 오류 없이 빈 데이터가 온다(host 인코딩으로는 시험하지 않았다). 그래서 한도는 형식 한도에서 나온 한 변 8,191 CSS px이고, 렌더 전에 `renderRect`로 거부한다. 결과 바이트는 쓰기 전에 서명과 크기로 확인한다.
- 큰 대상은 메모리를 많이 쓴다(16,382² RGBA 캔버스는 약 1 GB). 썸네일의 `JOB_LIMIT_MS`(20 s)는 8,191²에 빠듯하므로 렌더 작업 한도는 30 s로 둔다.

### 5. 결과 전달 — CLI가 쓰고, 45 KiB 조각으로 읽는다

- 측정한 결과 크기(띠 캡처 + host 인코딩, 무손실): 로그인 버튼 251×150 px 6.4 KB, 390×844 프레임 207 KB, 1440×4000 프레임 3.59 MB, 드래프트 `menu`(1384×2384) 2.02 MB, `export`(1384×926) 265 KB, 8,191² 그라데이션 2.49 MB. 렌더 시간은 0.7–2.8 s(8,191²는 11.6–12.9 s)이므로 한 번의 2 s 주고받기에 들지 않는다.
- 조각 원본 46,080 B는 base64로 61,440자이고, 봉투를 더한 답 한 줄이 최대 61,538 B다(64 KiB 안). 한 연결에 한 요청인 unix socket(Node 서버와 Node 클라이언트, Go CLI가 아닌 추정)으로 3.59 MB를 78번에 32–54 ms, 2.49 MB를 54번에 31 ms에 읽었고 이어 붙인 바이트가 원본과 같았다(`out/chunks.txt`). 전송은 병목이 아니다.
- 그래서 파일은 계획대로 CLI가 쓴다(위 'CLI와 형식').

### 6. 멈춘 캔버스 뒤의 다음 렌더

- 파서를 무한 루프로 멈추는 캔버스는 `load`가 오지 않고 측정 답도 오지 않아 실패로 끝난다(`measure: no answer`). 그 창을 닫으면 그 renderer 프로세스도 사라진다(`app.getAppMetrics`의 Tab 프로세스 0개).
- 다음 렌더는 새 창이면 같은 partition이든 새 partition이든 정상이다(같은 녹색 800×600 px 결과, 520 B). 그래서 작업마다 창을 새로 만들고 끝나면(성공이든 실패든) 닫는다. partition을 따로 둘 필요는 없다. BACKLOG의 흰 썸네일 결함(창 하나를 계속 쓰는 경우)은 이 모양에서 재현되지 않았다.

## 드래프트에서 정한 것 (사용자)

드래프트 `.doan/canvases/board-context-menu.html`(프레임 `menu`, `export`)을 사용자가 앱에서 확정했다(8b9a17406). tasks T2는 끝났다.

- 메뉴 순서: Add to message, Zoom to selection | Play prototype(표시된 프레임) | Export as WebP…, Export prototype…(표시된 프레임). 아이콘: Add to message는 보드의 size bubble과 같은 Crosshair, Zoom to selection은 Focus, Export as WebP…는 ImageDown, Export prototype…은 Download.
- 키보드로 열면 선택의 시작 쪽 가장자리, size bubble 4px 아래에 연다. 선택의 아래쪽이 영역 밖이면 영역 아래쪽에 연다(모든 메뉴처럼 collision padding 8).
- 추출이 진행 중이면 Export as WebP…는 "Exporting" 이유로 사용할 수 없다(canvas row 메뉴의 Export…와 같다).
- toast의 대상 이름은 인스펙터 이름 규칙(프레임은 제목, 없으면 id; 요소는 `data-doan-id`, 없으면 태그와 자기 글자 24자). 새로 연 상태에서 없거나 크기 0인 대상의 실패 문구는 그 이유와 다음 행동(프레임을 추출하거나 에이전트에게 클릭 없이 보이게 해 달라고 하기)을 말한다.

## 드래프트

`/design-draft board-context-menu`로 새 드래프트 `.doan/canvases/board-context-menu.html`(캔버스 id `board-context-menu`)을 canvas-sort 드래프트의 메뉴 표면 위에 그린다. 프레임:

- `menu`: 요소를 우클릭한 메뉴, 표시된 프레임을 우클릭한 메뉴(Play prototype, Export prototype… 포함), 사용 불가 항목과 이유, 선택 밖을 우클릭해 선택이 바뀐 모습.
- `export`: 저장 패널의 기본 이름, 진행·실패 toast(대상 없음, 한도 초과, 렌더 실패, `busy`), 투명 배경의 결과 예시(체커 배경 위).

읽을 preset: `clarify`(항목 이름, 이유, toast 문구), `harden`(긴 이름, 큰 대상, 실패).
