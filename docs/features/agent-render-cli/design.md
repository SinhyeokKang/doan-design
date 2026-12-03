# agent-render-cli — design

## 영향받는 구성 요소

- **CLI(Go)**: 새 명령 `render`, `play`(`cli/internal/cli/`). 소켓 클라이언트, 출력 쓰기와 정리, `busy` 재시도, 결과 envelope, `--help` 본문.
- **앱(Electron + TS)**: 소켓 디스패치(`runtime.ts` `answerLine`, 새 요청 모듈)에서 하위 1·2의 함수를 부른다.
- **형식**: app-socket v11 스키마와 fixture.
- **agent setup**: `CLAUDE_ALLOW_RULES`, `codexRuleText()`(`app/src/main/agentSetup/plan.ts`), 앱 대화 프로필 허용 규칙(`agentAuth` `settings`).
- **스킬**: `cli/internal/cli/skill.md`.
- **eval**: `eval/scenarios/`.

## 명령

- `doan render <canvas path> (--frame <id> | --element <doan-id>) [--prototype [--viewport <W>x<H>]] --json`
  - 결과: `{ "tiles": [{ "path", "x", "y", "width", "height" }], "width", "height", "target": { "frame" | "element" }, "prototype": bool }`. 타일은 하위 1의 격자 규칙을 따른다.
  - '앱에 묻기 전' 판정은 `doan export --webp`와 같은 순서와 코드다(인자, repo, 목록에 있는 캔버스, 50 MiB, parse, `doan:width`, 파일 안에 정확히 한 번). 이 판정 코드를 export와 함께 쓰는 함수로 꺼낸다. 기존 export 테스트(`TestExportOutputIsPinned` 포함)가 그대로 green이어야 한다.
  - `--prototype`은 `--frame`과만 쓴다. 표시가 없거나 잘못되면 기존 `not_prototype` 판정(`prototype_rules.go`, export·open과 같음)으로 앱에 묻기 전에 거부한다. 파일의 표시(`canvas.PrototypeTarget`)를 W×H 기본값으로 앱에 넘기고, `--viewport`가 있으면 그 값을 넘긴다. `--viewport`는 `--prototype`과만 쓴다. `doan play open`도 같다.
- `doan play open <canvas path> --frame <id> [--viewport <W>x<H>] --json` → `{ "session", "frame", "viewport" }`.
- `doan play <session> click <selector> [--render]`, `type <selector> <text|-> [--render]`, `key <key> [--render]`, `hover <selector> [--render]`, `scroll [<selector>] --dx <n> --dy <n> [--render]`, `viewport <W>x<H> [--render]`, `render`, `close` (모두 `--json`).
  - 조작 결과: `{ "frame", "viewport", "hit", "link", "tiles"? }`(`link`는 하위 2의 `{ goto, outcome }`).
  - 선택자와 텍스트는 인자 하나로 받는다. 텍스트는 `-`면 stdin에서 읽는다(`handoff --message -`와 같음).
- 이름 메모: `doan open --prototype`은 사람의 프로토타입 창에서 재생하는 명령이라 이름을 겹치지 않게 `play`를 쓴다.

## 출력 파일

- 쓰는 쪽은 CLI다(ARCHITECTURE §4 'Rendering over app-socket v10' 'The app writes no file'). 위치는 `os.TempDir()` 아래 `doan-render/<random>/<target>-<n>.png`. 에이전트가 경로를 고르지 않는다. 하위 1 PoC 1의 결과를 따르고, 거기서 위치가 바뀌었으면 그 결정을 따른다.
- 이름: 대상 이름에서 `/`, `:`, 제어 문자를 `-`로 바꾸고 길이를 자른다.
- 쓰기: `O_EXCL | O_NOFOLLOW`로 만든 폴더와 파일. 실행할 때마다 `doan-render/` 아래 1시간 넘은 폴더를 지운다(자기 접두사만, 링크는 따라가지 않음).

## app-socket v11

- `schema/app-socket.v11.schema.json`. 요청 `op`:
  - `render-start`(root, path, `frame` 또는 `element`, `prototype`, `viewport`) → `requestId`. `render-status` → `pending` / `done`(`parts`: 이미지마다 바이트 수와 크기) / 거부. `render-read`(`requestId`, `part`, `offset`) → base64 한 조각. 조각 크기와 줄 길이 규칙은 v10과 같다.
  - `play-open`, `play-act`, `play-close`. `play-act`의 `render: true`는 조작 뒤 렌더를 `requestId`로 시작해 돌려주고, 바이트는 `render-status`·`render-read`로 읽는다.
- v10 요청은 `additionalProperties: false`라 필드를 더하면 이전 앱이 거부한다. 그래서 새 `v`다. 이전 앱은 v1 `bad_request`로 답하고, CLI는 이를 `app_protocol_mismatch`로 읽는다.
- credential: 대화 토큰을 받는다(앱 대화의 에이전트가 쓰는 기능, v10과 같음). `play-act`·`play-close`는 root 없이 세션 id로 찾는다(추측할 수 없는 `randomUUID()`).
- fixture `schema/fixtures/app-socket-v11/{valid,invalid}`: 프레임·요소·프로토타입·뷰포트 render-start, 여러 part의 status와 read, play-open과 각 조작, 거부 답을 valid로. 둘 다 있거나 없는 대상, `viewport`만 있고 `prototype` 없음, 범위 밖 `part`, 너무 긴 선택자와 텍스트, 허용 목록 밖 키, 이전 앱의 v1 `bad_request`를 invalid로. Go와 TS가 둘 다 읽는다.

## busy

- 렌더는 앱 전체에서 한 번에 하나다. CLI는 `busy`를 받으면 250 ms 간격으로 최대 30 s까지 다시 시도하고, 그래도 안 되면 `busy`(exit 5)로 끝낸다. 그동안 사람의 Export as WebP…는 지금처럼 "Another export is running"으로 거부될 수 있다. 한 작업이 최대 30 s라 허용한다.
- 세션 한도(2개)에서는 앱이 가장 오래 쓰지 않은 유휴 세션을 닫고 새로 연다(하위 2). 두 세션이 모두 도는 중일 때만 `busy`이고, CLI는 렌더와 같은 방식으로 다시 시도한다. 밀려난 세션의 다음 조작은 `session_not_found`이고, `nextSteps`가 `doan play open`으로 다시 열라고 안내한다.

## 허용 규칙

- Claude: `CLAUDE_ALLOW_RULES`에 `Bash(doan render *)`, `Bash(doan play *)`를 더한다. `plan.ts`의 주석("Only work reporting and `doan open` run unasked")도 고친다.
- Codex: `codexRuleText()`에 `doan render`, `doan play` 허용 규칙을 더한다.
- 앱 대화 프로필은 같은 함수를 쓰므로 같이 바뀐다. About의 링크 안내 문구가 규칙 수를 말하므로 같이 고친다(ARCHITECTURE §7 'Claude allow rules': "The About line for a link names all four rules").
- 근거: 두 명령은 저장소에 쓰지 않고 임시 폴더에만 쓴다.

## 스킬 가이드

- 현재 `doan skill --json` 출력은 약 22,350 bytes이고, 예산(`skillOutputBudget` 5,700 Codex 토큰 ≈ 22,800 bytes)까지 약 450 bytes가 남는다.
- 가이드에는 짧은 줄만 더한다: 언제 쓰는지(새 프레임은 보고 전에 웬만하면 `doan render`, 고친 프레임은 판단, 프로토타입은 `doan play`, 앱이 꺼져 있으면 사람에게 켜 달라고 함). 세션은 링크 이동 때만 캔버스 파일을 다시 읽으므로, 캔버스를 고친 뒤에는 세션을 새로 열라는 내용은 `doan play --help`에 둔다. 명령 문법과 조작 목록은 `doan render --help`, `doan play --help`에 둔다(예산 밖).
- 예산을 넘으면 다른 줄을 줄이는 결정이 필요하다. 이때는 멈추고 사용자에게 줄일 후보를 보여 준다.

## 순수 함수 (/tdd 대상)

- Go `parseRenderArgs`, `parsePlayArgs`: 인자 조합, `--viewport` 형식과 범위, 선택자·텍스트 길이, 키 허용 목록.
- Go `renderTargetCheck`: export와 함께 쓰는 '앱에 묻기 전' 판정.
- Go `renderOutputName`, `pruneRenderDirs`, `busyRetry`, `checkPNG`.
- Go·TS v11 스키마 읽기(fixture 공통).
- TS v11 요청 → 하위 1·2 함수 호출 인자 변환(`parseRenderCheckRequest`, `parsePlayRequest`).

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바꾸지 않는다.
- PRODUCT §5 item 12 옆에 두 명령의 항목을 새로 쓴다. 'Deferred'의 "Ref comparison and render checks for the agent"에서 셀프 체크 부분을 지운다(Ref 비교는 남김). "Render checks"의 '앱 렌더러, 앱이 꺼지면 실패' 결정은 이 기능이 따른다.
- 허용 규칙을 넓히는 것은 ARCHITECTURE §7 'Agent setup'의 결정을 바꾸는 일이다. 사용자가 확인했다(상위 spec '공통 결정').
- PRODUCT §3 'Out of scope' 4(에이전트를 스스로 깨우지 않음)와는 무관하다. 명령은 에이전트가 실행한다.

## postmortem에서 찾은 함정

- `grep -rniE "socket|v10|bad_request|protocol_mismatch|allow rule" docs/postmortem/`로 다시 확인하고, 맞는 항목을 이 절에 인용한다(작업 1에서).
- 2026-11-02 "Evaluation unit checks inherited the real session-recording runtime": eval과 CLI 테스트는 실제 `DOAN_RUNTIME`을 물려받지 않게 격리한다.

## PoC 의존

- 하위 1 PoC 1(임시 PNG 읽기)의 결과에 기댄다. 그 결과가 design.md '출력 파일'에 반영되어 있어야 시작한다.
- Codex의 이미지 읽기 도구가 PNG 경로를 받아 보여 주는지는 하위 1 PoC 1에서 같이 확인한다.
