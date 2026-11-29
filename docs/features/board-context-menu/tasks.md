# 보드 컨텍스트 메뉴와 요소 WebP 추출 — tasks

시작 조건: canvas-sort가 develop에 머지됐다(`git fetch origin` 뒤 `git ls-tree origin/develop docs/features/canvas-sort`가 비어 있다). 공통 컨텍스트 메뉴 부품과 app-socket 번호(v9)가 그 feature에 있다.

순서: PoC → 드래프트 → 스키마·fixtures → 순수 함수 → 렌더(main) → CLI → 보드 메뉴(UI) → 가이드·eval → 측정과 실기 확인 → 승격. `[commit]`은 커밋 경계다. 가이드와 CLI 출력이 바뀌므로 `/agent-eval`이 필요하다.

## T1. PoC

- design.md 'PoC'의 항목을 `.scratch/board-context-menu/probe.cjs`(일회성, 저장소 Electron으로 띄우는 독립 main 스크립트)로 확인한다.
- 검증: 항목마다 결과(관찰, 측정값, 결과 이미지)가 `.scratch/`에 있고, 고른 인코딩·2× 강제·투명·크기 한도·결과 전달(시작·상태·조각 읽기, 조각 크기) 방식과 이유가 design.md 'PoC 결과'에 적혀 있다. 1× 디스플레이(또는 그에 해당하는 조건)에서도 2×가 나오는지, 멈춘 캔버스 뒤의 다음 렌더가 정상인지 확인했다. 새 의존성이 필요하면 여기서 멈추고 사용자에게 묻는다.
- `[commit]` design.md

## T2. 드래프트

- `/design-draft board-context-menu`. 사용자가 앱에서 확정한다.
- 검증: `doan check .doan/canvases/board-context-menu.html --json`이 통과하고 `doan ls --json`의 프레임 id가 `menu`, `export`다. 확정한 항목 목록·순서·문구와 기본 파일 이름이 design.md에 적혀 있다.
- `[commit]` 드래프트와 design.md

## T3. 스키마와 fixtures

- `schema/app-socket.v10.schema.json`(`render`: 시작·상태·조각 읽기, design.md 'CLI와 형식')과 `schema/fixtures/app-socket-v10/`. canvas-sort가 v9를 쓰므로 v10이다.
- 검증: valid(frame, element, 하위 폴더 캔버스, 각 단계의 요청과 답)·invalid(frame과 element 함께, 둘 다 없음, 빈 id, `.`로 시작하는 세그먼트, 64 KiB를 넘는 조각)와 예전 앱의 `v1-bad-request.json` fixture를 Go와 TS가 같게 판정한다. `go test ./...`, `npm --prefix app test`가 통과한다.
- `[commit]` `test:` → `feat:`

## T4. 순수 함수

- 캔버스 스크립트 `contextStep`, `boardMenuItems`, `contextOpens`, `webpExportName`, `renderRect`, Go `exportArgs`·`renderReply`·조각 이어 붙이기(design.md '순수 함수').
- 검증: 표 테스트가 먼저 red를 보이고 나서 green이 된다. 경우: 선택 안·밖 우클릭(프레임 먼저 규칙), ⌘ 우클릭, 빈 곳 우클릭(선택이 풀리고 메뉴 없음), 중첩 프레임, Hand·Space 드래그·pick·Capture area·텍스트 드래그·리로드 중·모달 중 열지 않음, 커서가 `.area` 밖이면 열지 않음, 표시된 프레임과 아닌 프레임의 항목, 잠금·보드 없음·composer 이유·앵커 한도의 이유, 파일 이름에 `/`·`:`·제어 문자·빈 id, 크기 0, 한 변 8,191 CSS px 초과, `--webp` 조합 오류(`--prototype`과 함께, 대상 없음, 둘 다), 파일에 없는 id·둘 이상인 id, WebP 서명이 아닌 바이트, 조각 누락. `go test ./...`, `npm --prefix app test`, `npm --prefix app run typecheck`가 통과한다.
- `[commit]` `test:` → `feat:`

## T5. 렌더(main)

- `renderTarget`: 썸네일과 따로 둔 렌더 창과 큐, 대상 측정(앱 메뉴는 앵커), 투명, 2× 캡처, WebP 인코딩, 한도, 시간 초과와 모든 종료 경로, 측정 답이 없으면 실패, 한 번에 하나(`busy`). app-socket v10 처리(스키마 → token(대화 token 포함) → 등록된 root → 준비 → 렌더)와 결과 보관·조각 읽기. 앱 메뉴의 Export as WebP…는 저장 패널(`.doan/` 안 거부)과 `exportFlow`로 쓴다.
- 검증: main 테스트로 각 실패 경로(대상 없음, 크기 0, 한도 초과, 로드 실패, 시간 초과, 측정 답 없음, 창 닫힘, 렌더 중 두 번째 요청)가 끝나고 오류를 돌려준다. `runtime.conversation.test.ts`가 v10의 대화 token 허용을, `plan.test.ts`가 `doan export`가 허용 목록에 없음을 고정한다. 실제 렌더는 T9에서 확인한다. `npm --prefix app test`가 통과한다.
- `[commit]` `test:` → `feat:`

## T6. CLI

- `doan export --webp`(`--frame`·`--element`), 파일에서 먼저 하는 id 판정, app-socket v10 시작·상태·조각 읽기, WebP 서명 확인 뒤 `writeExport`로 쓰기(`destination_exists`, `--force`, `.doan/` 거부), 실패 코드와 `nextSteps`, 새 코드의 `ExitCode`(`envelope.go`).
- 검증: Go 테스트로 격리된 가짜 앱 소켓에 요청이 가고, 앱 없음(`app_not_running`, 앱을 켜라는 안내)·프로토콜 불일치(예전 앱의 v1 `bad_request`)·`project_not_open`·`busy`·없는 id·둘 이상인 id·한도 초과·`render_failed`를 보고한다. 각 새 코드의 exit가 1이 아니다. 앱을 띄우지 않는다. 앱이 파일을 쓰지 않는다. `go test ./...`, `go vet ./...`가 통과한다.
- `[commit]` `test:` → `feat:`

## T7. 보드 메뉴(UI)

- 캔버스 스크립트의 `context` 메시지와 기본 `contextmenu` 막기, `canvasMessage.ts`의 `context` 파싱, `CanvasController.ts`의 커서 확인(`pointer:get`)과 메뉴 열기·닫기, 공통 컨텍스트 메뉴에 항목 연결, Export as WebP…의 저장 패널과 toast, 보드의 Export prototype…를 위한 main 창 요청. 프레임 라벨 우클릭은 사용자 결정대로(design.md '미결'). 내보낸 viewer용 스크립트를 다시 만들어야 하면 `node app/scripts/viewerInspect.mjs`.
- 검증: DOM 테스트로 선택 안·밖 우클릭, 프레임 이름표 우클릭(그 프레임 선택과 프레임 메뉴), 키보드 `contextmenu`(Shift+F10)로 선택 자리에 열림·선택이 없으면 열리지 않음, 항목과 이유, 각 항목이 기존 동작과 같은 경로를 부름, Esc 뒤 포커스가 `section.area`, Add to message 뒤 포커스가 composer, Hand·pick 중 열리지 않음, 커서가 `.area` 밖일 때 온 `context`(위조)로는 열리지 않음, 메뉴가 열린 동안 리로드가 선택을 잃으면 메뉴가 닫힘. `node app/scripts/viewerInspect.mjs --check`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T8. 가이드와 eval

- `skill.md`의 `doan export` 줄에 `--webp`와 앱이 필요하다는 것, exit code 줄에 새 코드. canvas-folders와 canvas-sort가 머지된 뒤 `doan skill --json` 크기를 다시 재고, 더하는 바이트만큼 다른 문장을 줄인다(design.md 'CLI와 형식'). eval 가짜 앱(`eval/lib/socket.ts`)이 v10 스키마를 읽고 `render`에 답한다(작은 WebP 바이트). eval 시나리오(새 id): (a) 사람이 "로그인 버튼을 WebP로 뽑아 줘"라고 하면 그 요소의 `data-doan-id`로 `doan export ... --element <id> --webp -o <사람의 경로>`를 실행한다. (b) 추출 요청이 없는 편집에서는 실행하지 않는다.
- 검증: 가이드 예산 테스트를 포함한 `go test ./...`, `node eval/run.ts --self-test --scenarios <새 id>`가 `self-test PASS`, `node --test 'eval/**/*.test.ts'`가 통과한다. `/agent-eval` 결과를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 적는다. `node .agents/skills/verify/scripts/verify.mjs --eval`이 통과한다.
- `[commit]` `test:` → `feat:`, `docs(usability-eval): …`

## T9. 측정과 실기 확인

- `/design-sync`: 보드 메뉴와 toast를 드래프트와 computed style로 맞추고 `docs/design/canvas.md`에 적는다.
- `/runtime-test`(격리된 실제 앱): 요소·프레임 우클릭과 Ctrl-클릭, 선택 밖 우클릭, 각 항목 동작, Export as WebP…로 저장한 파일이 2× 크기·투명 배경·앱 표시 없음(파일을 열어 픽셀 확인), 보이는 영역보다 긴 프레임, 패키지된 앱(`npm --prefix app run package`)에서 CDP(`webContents.debugger`) 렌더가 되는지(design.md 'PoC 결과' '확인하지 못한 것'), `doan export --webp`(격리 `DOAN_RUNTIME`, 대화 runtime 파일로도)가 같은 바이트 크기의 이미지를 씀, 앱이 꺼져 있을 때 CLI 안내, 다크 모드와 forced colors의 메뉴.
- 검증: 항목마다 기대값·관측값·스크린샷과 결과 이미지가 `.scratch/`에 있다. 확인하지 못한 항목은 T10에서 BACKLOG에 적는다. `node .agents/skills/verify/scripts/verify.mjs --eval`이 통과한다.
- `[commit]` `docs(design): …`, 필요하면 `fix:`·`test:`

## T10. 승격과 정리

- PRODUCT: §3 In scope 8, §5 'Deferred'의 에이전트 스크린샷 항목, 'Text edit menu'의 캔버스 iframe 문장, §5 item 2, item 4, item 10, item 12(design.md '형식, 규약, 결정에 미치는 영향').
- ARCHITECTURE: §3 'Canvas presses'·'Untrusted messages'·렌더 경로, §4 첫 문단·'App-socket credentials'·'Dispatch'·app-socket v10 `render`, §11 fixtures, §12 `doan export --webp`, §14 eval 가짜 앱.
- README: CLI 표와 앱 없이 동작하는 명령 문장.
- BACKLOG: T9에서 확인하지 못한 항목.
- `docs/features/board-context-menu/`를 지운다.
- `[commit]` 문서마다: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`, `docs: …`(README), `docs(feature): remove board-context-menu after promotion`
