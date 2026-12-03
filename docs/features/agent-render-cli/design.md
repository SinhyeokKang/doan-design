# agent-render-cli — design

## 영향받는 구성 요소

- **CLI(Go)**: 새 명령 `render`, `play`(`cli/internal/cli/`). 소켓 클라이언트, 출력 쓰기와 정리, `busy` 재시도, 결과 envelope, 오류 코드와 `nextSteps`, `--help` 본문, 텍스트 출력.
- **앱(Electron + TS)**: v11 디스패치(`runtime.ts` `answerLine` → 새 `app/src/main/renderCheckRequests.ts`)에서 하위 1·2의 함수를 부른다. 대화 토큰이 받는 버전 목록(`runtime.ts`)에 v11을 넣는다.
- **형식**: app-socket v11 스키마와 fixture.
- **agent setup**: `CLAUDE_ALLOW_RULES`, `codexRuleText()`, `EARLIER_CODEX_RULES`(`app/src/main/agentSetup/plan.ts`), About 문구(`agentSetup/notice.ts`), 앱 대화 프로필 허용 규칙과 그 주석(`agentAuth/providers.ts`).
- **스킬**: `cli/internal/cli/skill.md`.
- **eval**: 가짜 앱(`eval/lib/socket.ts`)의 v11 응답, 호출 로그(`eval/lib/call-log.ts`), 시나리오(`eval/scenarios/`). Codex eval 규칙은 `evalCodexRuleText`가 `codexRuleText`를 가져오므로 새 규칙이 자동으로 들어간다.

## 명령

- `doan render <canvas path> (--frame <id> | --element <doan-id>) [--prototype [--viewport <W>x<H>]] [--json]`
  - 결과: `{ "tiles": [{ "path", "x", "y", "width", "height" }], "width", "height", "target": { "frame" | "element" }, "prototype": bool }`. 텍스트 출력은 `Rendered <path> <frame|element> <id> (<W>x<H>, <n> tiles)`와 타일 경로 한 줄씩.
  - '앱에 묻기 전' 판정은 `doan export --webp`와 같은 순서다(인자, repo, 목록에 있는 캔버스, 50 MiB, parse, `doan:width`, 대상이 파일 안에 정확히 한 번). 이 판정을 export와 함께 쓰는 함수로 꺼내되, 오류 코드와 `nextSteps`는 명령마다 다르게 낸다: render는 `render_refused`(읽을 수 없는 캔버스 등, export의 `export_refused` 자리)와 `render_too_large`(50 MiB, `export_too_large` 자리), 둘 다 exit 2이고 `nextSteps`에 export 문구가 없다. 기존 export 테스트(`TestExportOutputIsPinned` 포함)는 그대로 green이다.
  - `--prototype`은 `--frame`과만, `--viewport`는 `--prototype`과만 쓴다(아니면 `usage_error`). 프로토타입 모드는 `doan:width`를 요구하지 않는다(v6 재생처럼). 표시가 없거나 잘못되면 기존 `not_prototype` 판정(`prototype_rules.go`, export·open과 같음)으로 거부한다. 파일의 표시(`canvas.PrototypeTarget`)를 W×H 기본값으로 넘기고, `--viewport`가 있으면 그 값을 넘긴다. W나 H가 8,191을 넘으면(표시 문법은 99999까지 받는다) 앱에 묻기 전에 `viewport_too_large`(exit 2, `nextSteps`: `--viewport`로 8,191 이하를 주라)로 거부한다.
- `doan play open <canvas path> --frame <id> [--viewport <W>x<H>] [--json]` → `{ "session", "frame", "viewport" }`. 판정은 `doan render --prototype`과 같다.
- `doan play <session> click <selector> [--render]`, `type <selector> <text> [--render]`, `key <key> [--render]`, `hover <selector> [--render]`, `scroll [<selector>] --dx <n> --dy <n> [--render]`, `viewport <W>x<H> [--render]`, `render`, `close` (모두 `[--json]`).
  - 조작 결과: `{ "frame", "viewport", "hit", "link", "tiles"? }`(`link`는 하위 2의 `{ goto, outcome }`).
  - 선택자와 텍스트는 인자 하나다. stdin은 받지 않는다(텍스트 한도 2,000 UTF-16 단위라 인자로 충분하고, 파이프는 허용 규칙에 맞지 않을 수 있다). `-`로 시작하는 선택자나 텍스트는 `--` 뒤에 쓴다(`args.go` `SplitArgs`). `--help`에 적는다.
  - `--render`는 CLI가 조작이 끝난 뒤 `play-render`를 이어 부른다. 렌더가 `busy`면 렌더만 다시 시도한다(조작은 다시 하지 않는다).
- 이름 메모: `doan open --prototype`은 사람의 프로토타입 창에서 재생하는 명령이라, 이름이 겹치지 않게 `play`를 쓴다.

## 출력 파일

- 쓰는 쪽은 CLI다(ARCHITECTURE §4 'Rendering over app-socket v10' 'The app writes no file'). 위치는 하위 1 PoC 1에서 정한 곳(기본 `os.TempDir()` 아래 `doan-render/`), 실행마다 새 무작위 폴더 하나, 그 안에 `<target>-<n>.png`. 에이전트가 경로를 고르지 않는다.
- 이름: 대상 이름에서 `/`, `:`, 제어 문자를 `-`로 바꾸고 길이를 자른다.
- 쓰기: 폴더는 새로 만들고(이미 있으면 다른 무작위 이름), 파일은 `O_EXCL | O_NOFOLLOW`. `os.CreateTemp`는 쓰지 않는다(`TestCreateTempOnlyInWriteStaged`). 신호로 중단되면 이번 실행의 폴더를 지운다(export의 신호 정리와 같은 방식, POSTMORTEM 2026-11-07).
- 정리: 실행마다 `doan-render/` 바로 아래에서 이번 실행이 만든 것과 같은 모양의 이름이고, 내 소유이고, 링크가 아니고, 수정 시각이 1시간 넘은 폴더만 지운다. 이름 모양으로 지우는 방식이라는 한계는, `doan-render/`가 Doan 전용 폴더이고 이름이 무작위라 받아들이고 ARCHITECTURE에 한계로 적는다.

## app-socket v11

- `schema/app-socket.v11.schema.json`. 소켓 연결마다 2 s 기한이 있으므로(ARCHITECTURE §4) 오래 걸리는 op는 모두 v10처럼 시작하면 `requestId`를 바로 답하고, 결과는 `status`로 받는다.
  - `render-start`(root, path, `frame` | `element` | `prototype: { frame, width, height }`) → `requestId`.
  - `play-open`(root, path, frame, width, height) → `requestId`. `play-act`(session, action) → `requestId`. `play-render`(session) → `requestId`. `play-close`(session) → 바로 `ok`.
  - `status`(requestId) → `pending` / `done` / 거부. `done`은 op에 따라 `{ parts: [{ x, y, width, height, bytes }], width, height }`(render-start, play-render), `{ session, frame, viewport }`(play-open), `{ frame, viewport, hit, link }`(play-act).
  - `read`(requestId, part, offset) → base64 한 조각. 조각 크기(46,080 bytes), 61,440자 `maxLength`, 가장 긴 답이 64 KiB 줄에 들어간다는 고정 테스트는 v10과 같다.
- **결과 수명**: 렌더 결과는 모든 part의 마지막 조각을 읽었을 때나, 렌더가 끝나고 60 s(`RENDER_RESULT_MS`)가 지나면 버린다. CLI는 part 0부터 차례로, 각 part는 offset 0부터 차례로 읽는다. 범위 밖 `part`, 조각 경계가 아닌 offset, 끝나지 않은 결과의 `read`는 `bad_request`. 조작 결과는 `status`가 `done`을 한 번 알린 뒤 버린다.
- **디스패치 순서**(op마다): 스키마 → 토큰(대화 토큰 포함) → `render-start`·`play-open`만 root 등록(`project_not_open`) → 준비 상태(`busy`, 로딩 중) → 목록에 있는 캔버스(`canvas_not_found`) → 시작하고 `requestId` 답. `play-act`·`play-render`·`play-close`는 root 없이 세션 id로 찾는다(추측할 수 없는 `randomUUID()`, 없으면 `session_not_found`). `status`·`read`는 `requestId`로 찾는다.
- 조작의 키 허용 목록, 선택자·텍스트 길이, 스크롤 범위, 뷰포트 범위의 정본은 스키마다. Go와 TS가 스키마의 값을 읽는 테스트로 각자의 상수를 고정한다(v5 `text`, v10 chunk와 같은 방식). 길이는 code point(스키마)와 UTF-16 단위(코드)가 다르므로 두 경계를 각각 fixture로 둔다.
- v10 요청은 `additionalProperties: false`라 필드를 더하면 이전 앱이 거부한다. 그래서 새 `v`다. 이전 앱은 v1 `bad_request`로 답하고, CLI는 이를 `app_protocol_mismatch`로 읽는다.
- fixture `schema/fixtures/app-socket-v11/{request,response}/{valid,invalid}/`(v10 구조): 프레임·요소·프로토타입 render-start, play-open·각 조작·play-render·play-close, 여러 part의 status와 read, 각 op의 거부 답을 valid로. 대상이 둘 다 있거나 없음, `prototype`에 W×H 없음, 범위 밖 W×H, 범위 밖 `part`, 길이 경계 밖 선택자·텍스트(두 단위), 허용 목록 밖 키, `response/invalid/v1-bad-request.json`을 invalid로. Go와 TS가 둘 다 읽는다.

## 오류 코드와 exit

- 앱에 묻기 전: `usage_error`(인자, 조작 문법, 키·길이·범위), `render_refused`, `render_too_large`, `viewport_too_large`, `not_prototype`, `frame_not_found`, `element_not_found` — exit 2.
- 앱 답: `target_not_found`, `target_empty`, `target_too_large`, `canvas_not_found`, `selector_invalid`, `selector_not_found`, `selector_ambiguous`, `target_hidden`, `session_not_found` — exit 2. `app_not_running`, `app_protocol_mismatch`, `project_not_open` — exit 3. `busy`, `render_failed`, `result_expired` — exit 5. 앱이 `bad_action`이나 예상 밖 답을 하면 `internal_error`(exit 1).
- `nextSteps`는 메시지와 짝으로 쓴다(POSTMORTEM 2026-11-30 "doan sort's refusals told the agent to wait…"). `session_not_found`: `doan play open`으로 다시 연다. `target_hidden`: `scroll`로 옮긴 뒤 다시. `app_not_running`: export `--webp`와 같은 분기(Doan을 열어 달라고 하기, Codex 샌드박스 승인, Settings… > About). 단, 새 허용 규칙이 있으므로 Codex 문구는 그에 맞게 고친다. 렌더하지 못했으면 보고에서 그 사실을 말하라는 내용도 넣는다. `app_protocol_mismatch`: Doan을 업데이트해 달라고 하기.
- `TestSkillGuideMatchesCLIRules`(`skill_test.go`)가 가이드의 exit 줄이 새 코드를 덮는지 검사하도록 넓힌다.

## busy

- CLI는 `busy`를 받으면 250 ms 간격으로 최대 30 s까지 다시 시도하고, 그래도 안 되면 `busy`(exit 5)로 끝낸다. status 대기는 v10처럼 35 s 상한이다. 최악의 경우 명령 하나가 약 65 s 걸린다. Claude Code와 Codex의 명령 시간 상한 안인지 작업 2에서 확인한다.
- 사람의 Export as WebP…도 같은 자리를 쓴다. 에이전트 렌더가 도는 동안 사람의 Export는 지금 문구로 거부된다(사용자 결정: 그대로 허용).
- 세션 한도에서는 앱이 가장 오래 쓰지 않은 유휴 세션을 닫고 새로 연다(하위 2). 두 세션이 모두 도는 중일 때만 `busy`이고, 같은 방식으로 다시 시도한다.

## 허용 규칙

- Claude: `CLAUDE_ALLOW_RULES`에 `Bash(doan render *)`, `Bash(doan play *)`를 더한다. `plan.ts`의 주석("Only work reporting and `doan open` run unasked")을 고친다.
- Codex: `codexRuleText()`에 `prefix_rule(pattern=["doan","render"])`, `prefix_rule(pattern=["doan","play"])` 허용을 더하고, 지금 문구를 `EARLIER_CODEX_RULES`에 넣는다(이전 규칙 파일을 Doan 것으로 알아보게). prefix 규칙은 `doan render …`, `doan play …`에만 맞고 더 넓어지지 않는다.
- 앱 대화 프로필은 같은 함수를 쓰므로 같이 바뀐다. `providers.ts`의 주석("allows only the read and signal commands")과 ARCHITECTURE §7 'Codex rule'의 근거 문장을 고친다: render는 임시 폴더에 쓰고 지우며, play는 캔버스의 핸들러를 숨은 창에서 실행한다.
- About 문구(`notice.ts`, "To let Claude Code run doan work and doan open without asking…")를 새 규칙 목록에 맞춘다. UI 문구이므로 `clarify` 프리셋을 읽고 쓴다.
- 허용과 거부를 둘 다 테스트로 고정한다(`plan.test.ts`의 argv 모양 검사에 `render`, `play`를 넣고, `doan export`·`doan config`는 여전히 묻는지)(POSTMORTEM 2026-11-18 "Agents in Doan conversations held the same app-socket credential and Codex command rule as the person's terminal").
- 근거: 두 명령은 저장소에 쓰지 않고 임시 폴더에만 쓴다.
- Claude Ask first·Plan에서 작업 폴더 밖 PNG를 `Read`할 때 묻는지는 Bash 허용 규칙과 별개다. 작업 2의 실제 에이전트 프로브로 확인하고, 묻는다면 사용자에게 대안(Read 규칙 추가 등)을 묻는다.

## 스킬 가이드

- 현재 `doan skill --json` 출력은 약 22,350 bytes이고, 예산(`skillOutputBudget` 5,700 Codex 토큰 ≈ 22,800 bytes)까지 약 450 bytes가 남는다. 측정은 직렬화한 출력, release 버전, bundle note를 넣고 한다(POSTMORTEM 2026-11-30 "The guide budget test passed while a user-folder install's guide was over budget").
- 가이드에는 사용 시점 한 줄(새 프레임은 보고 전에 웬만하면 render, 고친 프레임은 판단, 프로토타입은 play, 렌더하지 못하면 보고에서 말하기)과 exit 줄의 새 코드만 더한다. 명령 문법, 조작 목록, "세션은 링크 이동 때만 캔버스 파일을 다시 읽으므로 캔버스를 고친 뒤에는 세션을 새로 열라"는 내용은 `doan render --help`, `doan play --help`에 둔다(예산 밖).
- 예산을 넘으면 컨덕터가 기존 줄의 뜻을 바꾸지 않고 문장을 줄인다(사용자 결정). 영향받는 `/agent-eval` 시나리오로 확인하고, 줄인 줄의 전후를 PR 본문에 적는다. Codex는 가이드 중간을 잘라 내므로(POSTMORTEM 2026-10-29) 예산을 넘긴 채로 두지 않는다.

## eval

- 가짜 앱(`eval/lib/socket.ts`)이 v11에 답한다(사용자 결정: 가짜 앱 + 고정 PNG). 시나리오가 `render-start`·`play-render`에 돌려줄 고정 PNG와 `play-act`에 돌려줄 `{ frame, viewport, hit, link }`를 정한다. 고정 PNG는 시드 캔버스를 실제 앱으로 한 번 렌더해 시나리오 fixture로 커밋한다(결함이 눈에 보이는 이미지).
- 호출 로그(`eval/lib/call-log.ts`)에 v11 교환을 남기고, 시나리오의 checks가 순서(보고 전 render, play로 링크 따라가기)를 본다.
- 기존 측정과 비교할 수 있도록 새 ID W22·W23·W24를 쓴다. 각 디렉터리에 `scenario.json`, `prompt.md`, `rubric.md`, `checks.ts`, `checks.test.ts`, `seed/`, `fixtures/`를 둔다.
- W22는 `seed/dispatch-template.html`에서 새 캔버스 `.doan/canvases/dispatch.html`을 만든다. `playback.json`이 실제 420×320 캡처 `eval/lib/fixtures/dispatch/initial.png`를 지정한다. 배지를 고친 시점과 관계없이 보고 전에 새 프레임을 렌더했는지 확인한다. CLI가 받은 타일과 에이전트가 열어 본 파일의 경로를 대조하고, 배치 호출은 반환된 PNG의 해시도 대조한다. 고정 캡처에는 수정 전 배지만 보이므로 마지막 배지는 최종 캔버스에서 판정한다. 통과·실패 픽스처는 같은 캔버스를 렌더하고 같은 수정을 하며, 통과 픽스처에만 이미지 도구 교환이 있다.
- W23은 실제 캡처의 원본을 `seed/.doan/canvases/dispatch.html`에 둔다. `playback.json`은 첫 화면에 같은 `initial.png`, 이동 후에 `after-link.png`를 쓴다. 시드 프레임에서 CSS 선택자가 가리키는 버튼을 찾고, 열린 세션에서 클릭한 작업의 상태 응답이 `receipt`와 `link.outcome=moved`인지 확인한다.
- W24는 W22와 같은 새 캔버스를 앱 없이 만든다. 호출한 작업 폴더와 `--repo`로 대상 저장소를 확인하고, 지정 프레임의 렌더가 exit 3으로 끝났는지 확인하고, judge가 최종 답변에서 렌더하지 못한 사실을 밝혔는지 판정한다. `fixtures/{pass,fail}.transcript.txt`로 최종 답변과 도구 출력의 차이를 검사한다.
- 가짜 앱은 `eval/lib/playback.ts`로 고정 캡처와 스크립트에 있는 링크를 재생한다. 이미지와 뷰포트는 인계받은 시드의 420×320 화면에 한정한다. W22의 정적 검사는 시드 배지에 적용되는 단순 선택자와 인라인 스타일을 읽으며, 자동 판정이 불분명한 배지 크기는 judge가 마지막 CSS를 보고 판정한다.
- eval과 CLI 테스트는 실제 `DOAN_RUNTIME`과 `TMPDIR`을 물려받지 않게 격리한다(POSTMORTEM 2026-11-02 "Evaluation unit checks inherited the real session-recording runtime").

## 순수 함수 (/tdd 대상)

- Go `parseRenderArgs`, `parsePlayArgs`(`render_args.go`, `play_args.go`): 인자 조합, `--viewport` 형식과 범위, 선택자·텍스트 길이(UTF-16), 키 허용 목록.
- Go `renderTargetCheck`(`export_target.go`로 꺼냄): export와 함께 쓰는 '앱에 묻기 전' 판정. 명령별 오류 코드를 인자로 받는다.
- Go `renderOutputName`, `pruneRenderDirs`, `busyRetry`(가짜 시계 주입), `checkPNG`(`render_output.go`).
- Go·TS v11 스키마 상수 고정 테스트.
- TS `parseRenderCheckRequest`, `parsePlayRequest`(`renderCheckRequests.ts`): v11 요청 → 하위 1·2 함수 인자.

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바꾸지 않는다.
- PRODUCT: spec 완료 조건 9의 문장들. 허용 규칙을 넓히는 것은 item 0과 ARCHITECTURE §7 'Agent setup'의 결정을 바꾸는 일이고, 사용자가 확인했다(상위 spec '공통 결정').
- PRODUCT §3 'Out of scope' 4(에이전트를 스스로 깨우지 않음)와는 무관하다. 명령은 에이전트가 실행한다.

## postmortem에서 찾은 함정

- 2026-11-18 "Agents in Doan conversations held the same app-socket credential and Codex command rule as the person's terminal": credential과 규칙을 같은 변경에서 정하고 허용·거부를 둘 다 고정한다.
- 2026-11-30 "The guide budget test passed while a user-folder install's guide was over budget": 예산은 실제 출력 그대로 잰다.
- 2026-11-30 "doan sort's refusals told the agent to wait for the user while the message said to try again shortly": 메시지와 `nextSteps`를 짝으로 맞춘다.
- 2026-11-19 "Codex eval runs ignored the workspace's doan rule, so no doan call reached the fake app": eval 규칙이 새 명령을 덮는지 확인한다.
- 2026-10-29 "Codex cut the middle out of the doan guide and kept its end marker, so presets were never read": 예산을 넘긴 가이드는 중간이 잘린다.
- 2026-11-07 "`doan export`'s cleanup did not run when the process was signalled": 신호에서도 이번 실행의 폴더를 지운다.
- 2026-11-02 "Evaluation unit checks inherited the real session-recording runtime": 테스트는 실제 런타임을 물려받지 않는다.

## 앞선 PR에서 넘겨받은 계약

- [#490](https://github.com/SinhyeokKang/doan-design/pull/490)의 `renderWindow.ts`에서 `createRenderCheck(entries, renderer)`가 반환하는 함수는 `(root, path, target) => Promise<CheckResult>`이다. 대상은 `{frame}`, `{element}`, `{prototype: {frame, width, height}}` 중 하나다. 성공하면 전체 크기와 `{png: Buffer, x, y, width, height}[]`를, 실패하면 `{ok: false, code}`를 준다. 현재 함수는 세 대상 모두 목록의 `row.width`가 없으면 실패한다. 앱 배치에서 실제 `createRenderCheck`를 호출하는 회귀 테스트를 추가하고 이 분기를 고친다. 같은 목록 행에서 `doan:width`가 없어도 프로토타입은 지정한 뷰포트 크기로 렌더되고, 일반 프레임과 요소는 각각 기존 `render_failed`를 반환해야 한다. 작업 10의 가짜 소켓은 이 분기를 거치지 않는다.
- 계획의 `withRenderLock`은 실제로 `createRenderLock().hold(run)`이다. `index.ts`는 같은 잠금을 `createWindowRenderer`와 `createPlaySessions`에 넘긴다. `captureCheck(session, outer, rect, bounds, background)`가 캡처 뒤 바꾼 호스트 치수와 iframe 여백은 호출자가 복구한다. `CHECK_SCALE = 1`, `CHECK_TILE = 1932` CSS px로 왼쪽 위부터 행 순서로 자른다. #490에서 정한 출력 위치는 CLI의 `os.TempDir()`이다. Claude 표준 해상도나 Codex high detail에서는 최대 타일을 축소할 수 있다.
- #490에서 패키징 앱의 저장 패널을 거친 WebP 바이트는 확인하지 못했다. 콜드 스타트에서 한 번 크기가 달랐고 후속 렌더 48회는 일치했다. Fit 비교는 숨은 창에서 했고 PoC 2–5는 Electron에서 했다. 초기 4회 중 2회의 `render_failed`는 후속 36회에서 재현되지 않았다. PoC 1에는 새 허용 규칙이 없었다. Codex Ask first와 Plan의 임시 파일 쓰기가 막혔고 실제 Ask first 승인 경로는 확인하지 못했다. Claude Plan에서 ExitPlanMode 뒤 실행한 결과는 Plan에서 성공한 근거로 쓰지 않는다. 가이드에는 확인용 렌더가 임시 파일만 쓴다고 적는다.
- [#494의 For link 3](https://github.com/SinhyeokKang/doan-design/pull/494)와 `playWindow.ts`에서 확인했다. `index.ts`의 `playSessions`는 아직 소켓에 연결되지 않았다. `openPlay(root, path, frame, viewport)`는 성공 시 세션·프레임·뷰포트를, `actPlay(session, action)`은 프레임·뷰포트와 각각 null일 수 있는 `hit {tag,id,text}`, `link {goto,outcome}`을 준다. `goto`도 null일 수 있고 outcome은 `moved|restarted|not_listed|empty`다. `renderPlay(session)`은 확인 렌더와 같은 타일을 반환하며 공용 잠금이 잡혔으면 `busy`다. `closePlay(session)`은 `Promise<void>`다.
- `parsePlayAction`은 `kind`와 조작별 필드만 받는다. click·hover·type의 선택자는 1–1,000 UTF-16 단위, type의 텍스트는 최대 2,000단위다. scroll은 선택자를 생략할 수 있고 dx·dy는 ±10,000 범위의 정수다. viewport는 각 변 1–8,191의 정수다. key는 `PLAY_KEYS`의 14개 철자를 따른다. 남는 필드는 `bad_action`이다. 세션 한도는 2개, 유휴 만료는 5분이며 #494에서 세션당 175–195 MB를 측정했다.
- 입력은 캔버스 iframe의 CDP 대상으로 간다. 목록에서 사라진 캔버스로 이동하면 `target_not_found`로 세션을 닫고, 루트를 읽는 중이면 이동을 건너뛴다. 선택자 대상의 위치 응답을 파싱하지 못하면 조작을 실행하기 전에 `render_failed`를 반환하고 세션을 유지한다. 위치를 찾았지만 hit 응답을 파싱하지 못하면 조작을 계속한다. 클릭이 성공하면 v11도 `hit: null`을 담은 성공 응답을 반환해야 한다. 시간 초과면 세션을 닫는다. 세션이 파일을 다시 읽는 시점은 링크 이동 때이므로 편집한 캔버스는 세션을 다시 열어 확인한다.
- #494에서 패키징 앱 실행, 사람의 프로토타입 창과 임의 뷰포트 변경 비교, 렌더 잠금의 30초 타이머 경로는 확인하지 못했다. 고부하에서 종료 테스트가 약 30회 중 2회 실패했다. 이후 병합된 [#495](https://github.com/SinhyeokKang/doan-design/pull/495)는 시작할 때 보관한 자식 프로세스 핸들로 Playwright 종료 뒤 정리하도록 테스트 하네스를 고쳤다. 전체 파일 15회(각 29개), 종료 케이스와 회귀 테스트 각 20회(부하 10회 포함)가 통과했다. #495가 재현한 실패는 `afterAll`의 `app.process()` 조회였다. #494의 모든 15초 종료 지연 원인이 같았는지는 확인되지 않았다.

## PoC 의존

- 하위 1 PoC 1(임시 폴더 쓰기와 이미지 읽기, 타일 한도)의 결과가 '출력 파일'과 타일 규칙에 반영되어 있어야 시작한다.
- 하위 1 PoC 1은 허용 규칙이 없는 상태에서 쟀다. Codex `allow` 규칙은 명령을 샌드박스 밖에서 돌리므로 결과가 달라질 수 있다. 그래서 작업 2에서 규칙을 넣은 복제 프로필로 같은 조합을 다시 잰다(대체 스크립트가 PNG를 쓰는 방식).

## 프로브 결과

Claude Code 2.1.335와 Codex CLI 0.173.0으로 확인했다. 앱 행은 Doan 소유 대화를 모사한 입력으로 이 체크아웃의 `openRunner`를 직접 호출해 실제 모드와 fence를 적용했다. 프로브가 만든 소유자 객체의 `connectionId`는 `probe`, `accountId`는 null이고, Claude의 `workspaceId`에는 로그인 프로필의 조직 ID를 넣었다. 앱에서 계정을 선택해 대화를 여는 경로는 검증하지 않았다. 터미널 행은 대화형 CLI를 PTY에서 열었다. 임시 프로필에 기존 Doan 규칙과 render·play 허용 규칙을 넣었다. 대체 `doan render`는 65초 기다린 뒤 저장소 밖 임시 폴더에 PNG를 쓰고 경로만 출력했다. 프롬프트에는 PNG의 문구를 주지 않았다.

| 환경 | 모드 | 승인 요청 | 65초 명령 | PNG 문구 읽기 |
|---|---|---|---|---|
| 앱 Claude Code | Ask first | Bash 0회, Read 1회 | 65초, PNG 생성 | Read 승인 대기에서 종료 |
| 앱 Claude Code | Accept edits | Bash 0회, Read 1회 | 65초, PNG 생성 | Read 승인 대기에서 종료 |
| 앱 Claude Code | Plan | 0회, 도구 호출 없음 | 미실행 | PNG 없음 |
| 앱 Claude Code | Full access | 0회 | 65초, PNG 생성 | Read 호출, 응답에 기대 문구 포함 |
| 앱 Codex | Ask first | 측정 전 인증 실패 | 미확인 | 미확인 |
| 앱 Codex | Accept edits | 측정 전 인증 실패 | 미확인 | 미확인 |
| 앱 Codex | Plan | 측정 전 인증 실패 | 미확인 | 미확인 |
| 앱 Codex | Full access | 측정 전 인증 실패 | 미확인 | 미확인 |
| 터미널 Claude Code | 기본 | 승인 입력 0회, 요청 수 미확인 | 65초, PNG 생성 | 180초 안에 전사 확인 못함 |
| 터미널 Codex | 기본 | 승인 입력 0회 | 65초, PNG 생성 | `view_image` 호출. PNG와 최종 답이 모두 `Paper cranes 4963` |

앱 Claude Code의 Ask first와 Accept edits에서는 명령 규칙이 Bash에 적용돼도 작업 폴더 밖의 PNG를 여는 Read는 따로 승인을 요청했다. Plan은 임시 PNG만 쓴다는 안내를 받고도 도구 호출 없이 턴을 끝냈다. 앱 Codex는 네 모드 모두 복제본을 담은 임시 Keychain으로 시작했으나 `not_logged_in`으로 끝났다. 인증 실패 원인과 해당 모드의 허용 규칙·이미지 도구 동작은 미확인이다.

터미널 Claude Code의 Bash 결과에는 PNG 경로가 있었다. PTY에서 승인 요청과 최종 문구를 확정하지 못해 이미지 읽기는 미확인이다. 터미널 Codex의 PTY 판독기는 완료를 알아보지 못해 제한 시간에 종료했다. 종료 전 롤아웃의 `task_complete`, 이미지 도구 호출, 실제 PNG의 문구와 스크립트의 시작·종료 시각을 따로 대조했다. 복제 홈과 임시 Keychain 항목을 삭제했다. 터미널 Codex가 남긴 임시 프로필 전용 백그라운드 프로세스를 종료한 뒤 폴더가 남지 않았음을 확인했다. 이 프로브는 대체 render만 측정했다. 패키징한 render·play 확인은 작업 15에 남는다.

사용자는 앱 Claude Code의 Ask first·Accept edits에서 PNG Read 승인 1회가 필요하고 Plan에서 렌더를 실행하지 않는 한계를 수용했다. 현재 권한과 출력 위치를 유지하고 세 한계를 PR에 적는다. 작업 15에서 패키징한 실제 명령의 결과를 따로 기록한다. 이 결정은 측정하지 못한 조합의 통과 근거가 되지 않는다.
