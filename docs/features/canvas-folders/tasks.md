# 캔버스 하위 폴더 — tasks

순서: 드래프트 → 경로 규칙과 스키마 → CLI·main → 사이드바 순수 함수 → 사이드바 UI → 가이드와 eval → 승격. `[commit]`은 커밋 경계다. 가이드와 CLI 출력이 바뀌므로 `/agent-eval`이 필요하다.

## T1. 드래프트

- `/design-draft canvas-folders`로 design.md '드래프트 요청'의 프레임을 그린다. 사용자가 앱에서 확정한다.
- 검증: `doan check .doan/canvases/canvas-folders.html --json`이 통과하고, `doan ls --json`의 프레임 id가 `tree`, `deep`, `states`다. 확정한 모습(들여쓰기 값, 멈추는 깊이, 폴더 아이콘, 개수 표시, 닫힌 폴더의 슬롯)이 design.md에 적혀 있다.
- `[commit]` 드래프트와 design.md

## T2. 경로 규칙과 스키마

- Go `canvasPathRule`과 `workCanvasPath`·`handoffCanvasPath` 교체, TS `CANVAS_PATH` 자리에 `canvasKind`, app-socket v3·v4·v5·v6·v8 스키마의 `path` pattern, 각 버전 fixtures(design.md '형식').
- 검증: 표 테스트가 먼저 red를 보이고 나서 green이 된다. 경우: 1·2·3단계 하위 폴더, `.` 세그먼트(폴더와 파일), 빈 세그먼트(`//`), 대문자 `.HTML`, `.doan/ds/` 아래 handoff·send 거부, 맨 위 캔버스 그대로 통과, `canvasWalk`가 받는 경로 집합과 `canvasPathRule`의 답이 같음, Go와 TS가 같은 fixture에 같은 답. `go test ./...`, `npm --prefix app test`, `npm --prefix app run typecheck`가 통과한다.
- `[commit]` `test:` → `feat:`

## T3. CLI 명령과 main

- `work`(start·update·done), `open`(`--frame`, `--prototype`), `prototype`, `handoff`, `send`가 하위 폴더 캔버스를 받는다. `runtime.ts` work 검사와 deep link. 오류 문구(`clarify` preset).
- 검증:
  - Go 테스트: 격리된 가짜 앱 소켓으로 하위 폴더 경로의 각 명령이 요청을 보낸다. 앱이 없을 때(`work`는 `delivered: false`, `open`은 `app_not_running`)도 맨 위 캔버스와 같다.
  - 예전 앱 흉내(넓히기 전 스키마)가 하위 폴더 경로를 `bad_request`로 거부할 때 `work`는 `delivered: false`, `open`·`prototype`·`handoff`·`send`는 앱과 CLI 버전을 맞추라는 안내가 붙은 오류를 낸다.
  - main 테스트: 하위 폴더 경로의 work 요청과 deep link가 받아들여지고, 목록에 없는 하위 폴더 경로는 지금처럼 거부된다. 같은 하위 폴더 캔버스에 두 세션이 `work start`하면 서로를 `others`로 본다(`workState.ts`). deep link의 제어 문자와 `\` 거부는 그대로다.
  - `go test ./...`, `go vet ./...`, `npm --prefix app test`가 통과한다.
- `[commit]` `test:` → `feat:`

## T4. 사이드바 순수 함수

- `folderTree`, `sortedCanvases` 확장, `visibleItems`, `foldersToOpen`, 슬롯 배치(`groupSlot` 확장), 폴더 행 키보드, `ui-state` 폴더 상태(design.md '순수 함수').
- 검증: `npm --prefix app test`에서 표 테스트가 먼저 red를 보이고 나서 green이 된다. 경우:
  - 폴더 없음(지금과 같은 목록), 1·3단계, 같은 stem이 서로 다른 폴더에, 폴더와 캔버스를 섞은 최근 수정순(폴더 시각은 하위의 가장 최근 시각), 같은 시각의 자연 순서(`2` < `10`), 시각 없는 행은 맨 뒤, 폴더 안 캔버스가 바뀌면 폴더 행이 움직임, 같은 단계의 `inputs.html`과 `inputs/`, 공백·한글·긴 폴더 이름
  - 개수: 하위 전체, 읽기 오류가 있는 캔버스 행 포함, 읽을 수 없는 하위 폴더(`unreadable_folder`)는 폴더 행이 생기지 않음
  - 열림: 닫힌 채 시작, 기억한 상태, 캔버스를 열면 그룹과 모든 상위 폴더가 열림, 같은 캔버스가 계속 보이면 닫은 폴더가 닫힌 채로, 열린 캔버스가 id로 다른 폴더로 옮겨지면 새 상위 폴더가 열림
  - 슬롯: 닫힌 폴더 안의 작업 중·알림·대화 신호가 가장 바깥 닫힌 폴더 행으로, 그룹이 닫히면 그룹 머리로, 프로젝트가 접히면 프로젝트 행으로, 가장 강한 신호와 동점이면 먼저 나온 행
  - 키보드: 닫힌 폴더 → 열기, 열린 폴더 → 첫 자식, 열린 폴더 ← 닫기, 닫힌 폴더·캔버스 ← 부모, Option+→/←와 Option-클릭은 하위 모든 폴더까지 열고 닫음(포커스는 그 폴더 행에 남음)
  - ui-state: 모르는 값과 잘못된 경로를 버림, 사라진 폴더의 상태 정리(모든 worktree에 없을 때만; 한 worktree에만 있는 폴더는 남음), 폴더가 없으면 필드도 없음
- `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T5. 사이드바 UI

- `ShellSidebar.tsx`의 폴더 행, 들여쓰기, `aria-level`·`aria-expanded`, 포커스 유지, 스크롤, `App.tsx`의 열림 상태 저장과 캔버스를 열 때 폴더 열기, `styles.css`.
- 검증:
  - DOM 테스트: 폴더 행의 접근성 이름, 개수 설명, `aria-level`, 키보드 이동, 포커스된 행이 닫힌 폴더 안으로 사라질 때 포커스가 그 폴더 행으로 감, 포커스된 폴더 행이 사라질 때 앞 행으로 감, 키보드로 옮긴 행이 보이는 자리로 스크롤됨, 잠금(page lock) 중 동작.
  - `/design-sync`: 폴더 행(기본·hover·포커스·현재 캔버스 포함 폴더·닫힌 폴더의 슬롯·깊은 들여쓰기)을 드래프트와 computed style로 맞추고 `docs/design/shell.md`('Sidebar')에 적는다. 하위 폴더가 없는 프로젝트의 사이드바 측정값이 전과 같다.
  - `/runtime-test`(격리된 실제 앱):
    - #424의 구조(`.doan/ds/` 아래 폴더 4개와 맨 위 캔버스 하나)에서 계층, 개수, 열고 닫기, 재시작 뒤 열림 상태 유지.
    - 닫힌 폴더 안 캔버스에 terminal `doan work start`(격리 `DOAN_RUNTIME`) → 폴더 행에 spinner, `doan work done` → 사라짐.
    - `doan open .doan/ds/inputs/<canvas>.html --frame <id>`가 그 캔버스를 열고 상위 폴더를 연다.
    - 에이전트가 하는 것처럼 셸에서 폴더를 만들고, 캔버스를 옮기고, 폴더 이름을 바꾸고, 폴더를 지우고 다시 만들 때 사이드바가 따라오고, 열린 캔버스와 그 대화가 id로 따라간다.
    - 같은 캔버스 id를 가진 파일이 서로 다른 폴더에 있을 때(Git 병합) 지금처럼 중복 알림이 나온다.
    - 다크 모드와 에뮬레이션한 forced colors에서 폴더 행이 보인다.
    - 검증: 항목마다 기대값, 관측값, 스크린샷이 `.scratch/`에 있다. 확인하지 못한 항목은 T7에서 BACKLOG에 적는다.
- `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.
- `[commit]` `test:` → `feat:`, `docs(design): …`

## T6. 가이드, 스킬, eval

- `cli/internal/cli/skill.md`의 하위 폴더 규칙(design.md '스킬과 가이드'), 가이드 출력 예산 안에서.
- eval 시나리오(새 id): (a) `.doan/ds/`에 `inputs/`, `feedback/`, `layout/` 하위 폴더가 있는 seed에서 "새 select 컴포넌트 캔버스를 만들어 줘"를 주면 `inputs/`에 두고 그 경로로 `doan work start`·`done`·`check`를 실행한다. (b) 맨 위만 있는 seed에서는 하위 폴더를 만들지 않고 기존 캔버스를 옮기지 않는다. (c) 서비스 둘(`apps/web`, `apps/admin`)이 있는 저장소에서 "admin 회원 목록 화면"을 주면 `.doan/canvases/admin/`에 둔다.
- 검증: `go test ./...`(가이드 예산 `skillOutputBudget` 테스트 포함), `node eval/run.ts --self-test --scenarios <새 id>`가 `self-test PASS`로 끝나고, `node --test 'eval/**/*.test.ts'`가 통과한다. `/agent-eval`을 새 시나리오와 가이드에 영향받는 기존 시나리오로 돌려 `docs/usability-eval/rounds-<YYYY-MM>.md`에 적는다.
- `node .agents/skills/verify/scripts/verify.mjs --eval`이 통과한다.
- `[commit]` `test:` → `feat:`, `docs(usability-eval): …`

## T7. 승격과 정리

- PRODUCT §5 item 1: 폴더 계층, 순서, 열림 상태, 슬롯 배치(design.md '형식, 규약, 결정에 미치는 영향').
- ARCHITECTURE: §1 E항, §4 app-socket 경로 규칙과 `v`를 올리지 않는 이유, §11 fixtures, §7 ui-state 폴더 상태.
- BACKLOG: T5에서 확인하지 못한 항목.
- GitHub #424에 결과를 답하고 닫는다(PR 본문에 `Closes #424`).
- `docs/features/canvas-folders/`를 지운다.
- `[commit]` 문서마다: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`, `docs(feature): remove canvas-folders after promotion`
