# 보드 컨텍스트 메뉴와 요소 WebP 추출 — tasks

시작 조건: canvas-sort가 develop에 머지됐다(`git fetch origin` 뒤 `git ls-tree origin/develop docs/features/canvas-sort`가 비어 있다). 공통 컨텍스트 메뉴 부품과 app-socket 번호(v9)가 그 feature에 있다.

순서: PoC → 드래프트 → 스키마·fixtures → 순수 함수 → 렌더(main) → CLI → 보드 메뉴(UI) → 가이드·eval → 측정과 실기 확인 → 승격. `[commit]`은 커밋 경계다. 가이드와 CLI 출력이 바뀌므로 `/agent-eval`이 필요하다.

## T1. PoC

- design.md 'PoC'의 항목을 `node .scratch/board-context-menu/probe.mjs`(일회성)로 격리된 실제 앱에서 확인한다.
- 검증: 항목마다 결과(관찰, 측정값, 결과 이미지)가 `.scratch/`에 있고, 고른 인코딩·투명·크기 한도·파일 쓰기 방식과 이유가 design.md 'PoC 결과'에 적혀 있다. 새 의존성이 필요하면 여기서 멈추고 사용자에게 묻는다.
- `[commit]` design.md

## T2. 드래프트

- `/design-draft board-context-menu`. 사용자가 앱에서 확정한다.
- 검증: `doan check .doan/canvases/board-context-menu.html --json`이 통과하고 `doan ls --json`의 프레임 id가 `menu`, `export`다. 확정한 항목 목록·순서·문구와 기본 파일 이름이 design.md에 적혀 있다.
- `[commit]` 드래프트와 design.md

## T3. 스키마와 fixtures

- `schema/app-socket.v<N>.schema.json`(`render`)과 `schema/fixtures/app-socket-v<N>/`.
- 검증: valid(frame, element, 하위 폴더 캔버스)·invalid(frame과 element 함께, 둘 다 없음, `.doan/` 안 `out`, 빈 id) fixture를 Go와 TS가 같게 판정한다. `go test ./...`, `npm --prefix app test`가 통과한다.
- `[commit]` `test:` → `feat:`

## T4. 순수 함수

- `contextTarget`, `boardMenuItems`, `iframeToWindow`, `exportName`, `renderRect`, Go `exportArgs`·`renderReply`(design.md '순수 함수').
- 검증: 표 테스트가 먼저 red를 보이고 나서 green이 된다. 경우: 선택 안·밖 우클릭(프레임 먼저 규칙), 중첩 프레임, Hand·pick·Capture area 중 열지 않음, 표시된 프레임과 아닌 프레임의 항목, 잠금·보드 없음의 이유, 줌·스크롤에 따른 좌표, 파일 이름에 `/`·`:`·빈 id, 크기 0, 한도 초과, `--webp` 조합 오류. `go test ./...`, `npm --prefix app test`, `npm --prefix app run typecheck`가 통과한다.
- `[commit]` `test:` → `feat:`

## T5. 렌더(main)

- `renderTarget`: 오프스크린 창, 대상 측정, 투명, 2× 캡처, WebP 인코딩, 한도, 시간 초과와 모든 종료 경로, 흰 이미지 거부, `out` 쓰기(`.doan/` 안 거부).
- 검증: main 테스트로 각 실패 경로(대상 없음, 크기 0, 한도 초과, 로드 실패, 시간 초과, 창 닫힘)가 끝나고 오류를 돌려준다. 실제 렌더는 T9에서 확인한다. `npm --prefix app test`가 통과한다.
- `[commit]` `test:` → `feat:`

## T6. CLI

- `doan export --webp`(`--frame`·`--element`), app-socket `render` 요청·응답, 실패 코드와 `nextSteps`.
- 검증: Go 테스트로 격리된 가짜 앱 소켓에 요청이 가고, 앱 없음(`app_not_running`, 앱을 켜라는 안내)·프로토콜 불일치·없는 id·한도 초과를 보고한다. 앱을 띄우지 않는다. `go test ./...`, `go vet ./...`가 통과한다.
- `[commit]` `test:` → `feat:`

## T7. 보드 메뉴(UI)

- 캔버스 스크립트의 우클릭·Ctrl-클릭 전달과 기본 `contextmenu` 막기, `CanvasController.ts`의 대상 판정과 메뉴 열기, 공통 컨텍스트 메뉴에 항목 연결, Export as WebP…의 저장 패널과 toast. 내보낸 viewer용 스크립트를 다시 만들어야 하면 `node app/scripts/viewerInspect.mjs`.
- 검증: DOM 테스트로 선택 안·밖 우클릭, 항목과 이유, 각 항목이 기존 동작과 같은 경로를 부름, Esc 뒤 포커스가 `section.area`, Hand·pick 중 열리지 않음. `node app/scripts/viewerInspect.mjs --check`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T8. 가이드와 eval

- `skill.md`의 `doan export` 줄에 `--webp`(예산 안에서). eval 시나리오(새 id): (a) 사람이 "로그인 버튼을 WebP로 뽑아 줘"라고 하면 그 요소의 `data-doan-id`로 `doan export ... --element <id> --webp -o <사람의 경로>`를 실행한다. (b) 추출 요청이 없는 편집에서는 실행하지 않는다.
- 검증: 가이드 예산 테스트를 포함한 `go test ./...`, `node eval/run.ts --self-test --scenarios <새 id>`가 `self-test PASS`, `node --test 'eval/**/*.test.ts'`가 통과한다. `/agent-eval` 결과를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 적는다. `node .agents/skills/verify/scripts/verify.mjs --eval`이 통과한다.
- `[commit]` `test:` → `feat:`, `docs(usability-eval): …`

## T9. 측정과 실기 확인

- `/design-sync`: 보드 메뉴와 toast를 드래프트와 computed style로 맞추고 `docs/design/canvas.md`에 적는다.
- `/runtime-test`(격리된 실제 앱): 요소·프레임 우클릭과 Ctrl-클릭, 선택 밖 우클릭, 각 항목 동작, Export as WebP…로 저장한 파일이 2× 크기·투명 배경·앱 표시 없음(파일을 열어 픽셀 확인), 보이는 영역보다 긴 프레임, `doan export --webp`(격리 `DOAN_RUNTIME`)가 같은 바이트 크기의 이미지를 씀, 앱이 꺼져 있을 때 CLI 안내, 다크 모드와 forced colors의 메뉴.
- 검증: 항목마다 기대값·관측값·스크린샷과 결과 이미지가 `.scratch/`에 있다. 확인하지 못한 항목은 T10에서 BACKLOG에 적는다. `node .agents/skills/verify/scripts/verify.mjs --eval`이 통과한다.
- `[commit]` `docs(design): …`, 필요하면 `fix:`·`test:`

## T10. 승격과 정리

- PRODUCT: §5 'Deferred'의 에이전트 스크린샷 항목, 'Text edit menu'의 캔버스 iframe 문장, §5 item 2와 item 12(design.md '형식, 규약, 결정에 미치는 영향').
- ARCHITECTURE: §3 'Canvas presses'·'Untrusted messages'·렌더 경로, §4 app-socket `render`, §11 fixtures, §12 `doan export --webp`.
- BACKLOG: T9에서 확인하지 못한 항목.
- `docs/features/board-context-menu/`를 지운다.
- `[commit]` 문서마다: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`, `docs(feature): remove board-context-menu after promotion`
