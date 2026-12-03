# render-infra — design

## 영향받는 구성 요소

- **앱(Electron + TS) main만**: `app/src/main/renderWindow.ts`, `renderRect.ts`. 프로토타입 쪽은 `prototypeScript.ts`(재생 첫 상태 주입), `prototypeFrame.ts`(`prototypeFrameNavigationAllowed`), `prototypeWindow.ts`(주입 순서의 본보기)를 재사용한다.
- CLI, 스키마, 스킬, agent setup은 바꾸지 않는다.

## 함수 모양 (하위 2·3이 쓰는 경계)

기존 `render(url, width, target)`와 `createRenderTarget`은 그대로 둔다. 새 함수를 따로 둔다.

- `renderCheck(root, path, target)` → `{ ok: true, tiles: [{ png, x, y, width, height }], width, height }` 또는 기존 거부(`canvas_not_found`, `target_not_found`, `target_empty`, `target_too_large`, `render_failed`, `busy`).
  - `target`은 `{ frame }`, `{ element }`, 또는 `{ prototype: { frame, width, height } }`. 프로토타입의 W×H는 호출자가 항상 준다. 하위 3의 CLI가 파일의 `data-doan-prototype` 표시를 읽어(`canvas.PrototypeTarget`, `doan open --prototype`이 v6로 넘기는 것과 같음) 기본값으로 넘기고, `--viewport`가 있으면 그 값을 넘긴다. 렌더 목록에는 표시가 없고(`prototype/windowState.ts`: "`doan ls` has no marks"), 로드 뒤 캔버스가 보내는 값은 캔버스가 꾸밀 수 있다. 그래서 렌더러는 표시를 읽지 않는다.
  - 표시가 없거나 잘못된 프레임은 CLI가 파일에서 먼저 거부한다(기존 `not_prototype`, `cli/internal/cli/prototype_rules.go`). 렌더러에는 새 거부 코드가 없다. 파일과 live DOM이 다른 경우(스크립트가 만든 프레임 등) 주입 스크립트의 보고 `missing`·`duplicate`는 `target_not_found`, `unmarked`·`invalid`는 무시하고 호출자가 준 W×H로 그린다(표시 판정은 이미 파일에서 끝났다).
- 렌더 잠금과 캡처 단계를 밖에서 쓸 수 있게 꺼낸다(하위 2의 세션 렌더가 같은 잠금과 같은 캡처를 쓴다).
  - `createRenderLock()` → `{ hold(run), busy(), close() }`: 창과 떨어진 잠금으로, `running`과 `closed`만 가진다. 다른 작업이 잡고 있으면 `busy`, 닫힌 뒤에는 `render_failed`를 돌려준다. `createWindowRenderer(lock, …)`는 창 코드를 `lock.hold(…)` 안에서 돌리고, 렌더러의 `close()`는 잠금도 닫는다. index.ts는 잠금 하나를 만들어 넘긴다. 하위 2의 세션 렌더는 같은 잠금을 받아 `hold`로 쓴다.
  - `captureCheck(session, outer, rect, bounds, background)`: 이미 로드된 창에서 띠 캡처 → 배경 채우기 → 타일 나누기 → PNG 인코딩. load와 분리한다. `session`(`RenderSession`: contents, CDP, metrics, 생존 확인, 답 상한, 배율)과 캔버스 프레임 `outer`를 받는다. 띠 캡처에 캔버스의 paint 답과 CDP가 필요해서다. host metrics와 iframe margin은 되돌리지 않으므로 호출자가 되돌린다.
  - `renderCheck`는 `Renderer`를 넓힌 `CheckRenderer`에 있고, `(root, path, target)` 모양은 `createRenderCheck(entries, renderer)`가 만든다. index.ts에는 아직 연결하지 않는다(하위 3이 연결한다).

## 렌더

- **헤드리스**: 렌더 창처럼 `show: false`, `offscreen` 창이다. 창 생성이 Doan을 활성화하거나 사람의 포커스 창을 바꾸지 않는지 실제 Electron 테스트로 고정한다(`BrowserWindow.getFocusedWindow()`와 앱 활성 상태를 렌더 전후로 비교).
- **배율**: 창은 이미 작업마다 새로 만든다. 지금 2×로 고정된 값(`offscreen.deviceScaleFactor`, CDP `Emulation.setDeviceMetricsOverride`의 `deviceScaleFactor`, `renderRect`의 scale)을 인자로 받게 하고, `renderCheck`는 1을 준다. 두 값을 함께 바꾸는 이유는 ARCHITECTURE §3 'Frame and element WebP rendering' '2× and transparency'에 있다(CDP만으로는 out-of-process 프레임에 닿지 않는다).
- **배경 읽기**: 새 캔버스 스크립트 `READ_BACKGROUND`가 `html`, 없으면 `body`의 computed `background-color`를 짧은 문자열로 답한다. 기존 `READ_DOCUMENT`와 `MAX_DOCUMENT_LENGTH`는 바꾸지 않는다. main은 길이(최대 128)와 문자(인쇄 가능한 ASCII)만 검사한다. 색 문자열을 해석하지 않는다.
  - 프로토타입 모드에서는 주입 스크립트가 ancestor paint 판정 뒤 root·body 배경을 지울 수 있다(`data-doan-proto-clear`, `prototypeScript.ts`). 주입 단계(`DOMContentLoaded`)에서는 링크된 스타일시트가 아직 오지 않아 배경을 읽을 수 없다(PoC 4). 그래서 프로토타입 모드의 `READ_BACKGROUND`는 캡처 직전에 root의 `data-doan-proto-clear`를 떼고 읽은 뒤 같은 동기 실행 안에서 다시 붙인다(그 사이 paint가 없다). 답이 검사를 통과하지 못하면 흰색으로 둔다. 프레임 자체가 불투명 배경을 가졌을 때만 지우므로 그때 배경이 보이는 곳은 프레임의 둥근 모서리뿐이다.
- **배경 채우기**: CDP 배경 override는 쓰지 않는다(캔버스 밖으로 나간 부분은 캡처되지 않아 투명으로 남는다, `renderRect.ts`). host의 `OffscreenCanvas`에 먼저 `fillStyle = "white"`, 이어서 `fillStyle = <읽은 문자열>`(잘못된 문자열은 브라우저가 무시하므로 흰색이 남는다)로 전체를 칠한 뒤 띠를 그린다. oklch나 `color()` 값도 브라우저가 해석한다.
- **형식**: host 문서의 `OffscreenCanvas`에서 타일마다 `image/png`로 인코딩한다. main은 PNG 시그니처와 IHDR 크기가 기대한 타일 크기와 같은지 검사한다(`isPng`).
- **타일 나누기**: 캡처 띠(`BAND_HEIGHT` 1,000 px, 타일이 빠지지 않게 하려는 것)와 별개다. 결과 사각형을 가로와 세로 모두 `CHECK_TILE` 한도 안의 격자로 자른다. `CHECK_TILE`은 한 변 1,932 px(28 × 69)이다. PoC 1에서 잰 두 도구의 축소 기준 중 작은 쪽인 Claude Code(긴 변 2,576 px, ⌈w/28⌉ × ⌈h/28⌉ ≤ 4,784 토큰)에서 줄지 않는 가장 큰 정사각형이다(1,932² = 3,732,624 px, 4,761 토큰). Codex(긴 변 6,000 px, 32 px 패치 10,000개)는 이보다 넉넉하다. 출처: PoC 1 결과(아래 '결과'), [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision), [Claude vision coordinates](https://platform.claude.com/docs/en/build-with-claude/vision-coordinates), [OpenAI images and vision](https://developers.openai.com/api/docs/guides/images-vision), [Codex `codex-rs/utils/image/src/lib.rs`](https://github.com/openai/codex/blob/main/codex-rs/utils/image/src/lib.rs). 1,568 px은 Claude API standard tier의 기준이고, 잰 모델(high-resolution tier)에는 맞지 않는다. 변 제한 8,191 px(`target_too_large`)은 그대로다.
- **프로토타입 모드** (`target.prototype`):
  - iframe을 W×H로 만들고, 기존 job의 높이 맞추기(`sizeScript`)와 대상 밖 숨김(`prepareScript`)은 건너뛴다. 결과 사각형은 `(0, 0, W, H)`, bounds도 W×H다.
  - 주입은 프로토타입 창과 같은 순서를 따른다(`prototypeWindow.ts`): iframe을 만들기 전에 `Target.setAutoAttach({ autoAttach, waitForDebuggerOnStart, flatten })`, 자식 세션에서 `Page.enable` 뒤 `Page.addScriptToEvaluateOnNewDocument`(`prototypeScript.ts`), `finally`에서 `Runtime.runIfWaitingForDebugger`. 주입 스크립트는 top의 직속 자식이고 URL이 run과 같을 때만 동작하므로, 렌더 창의 `data:` host 아래에서도 그 조건이 성립함을 테스트로 고정한다.
  - iframe sandbox는 프로토타입 창과 같은 `allow-scripts allow-forms`이고, 앱 전체 게이트에 더해 `prototypeFrameNavigationAllowed`로 run URL 밖 이동을 막는다(`allow-forms`의 form 제출이 같은 서버의 다른 캔버스로 옮겨 가지 않게).
  - 로드하는 동안 host viewport는 가로 W, 세로 `min(H, BAND_HEIGHT)`다. out-of-process 프레임은 host viewport 안에 있는 부분만 교차하고 그리므로, 그대로 800×800이면 아래쪽 요소의 IntersectionObserver가 프로토타입 창 Fit과 다르게 판정한다. 한계: H가 1,000 px보다 크면 1,000 px 아래 요소는 로드 중에 교차하지 않는다.
  - iframe에 캔버스 root의 color-scheme을 준다(높이 맞추기는 건너뛰어도 이것은 한다). 주지 않으면 root 배경을 지운 다크 캔버스에서 Chromium의 불투명 backdrop(18, 18, 18)이 배경 채움을 가린다.
  - host는 현재 iframe의 창에서 `origin === "null"`로 온 메시지 중 `gen`이 1이고 `"state" in data`인 첫 메시지만 받아 JSON(최대 4 MiB)으로 main에 넘기고, main이 `prototypeReport`로 다시 판정한다. 더 큰 보고는 `render_failed`다.
  - 한계: 파일과 live DOM이 달라 주입 스크립트가 `unmarked`·`invalid`를 보고하면, 스크립트는 프레임을 격리하지 않고 렌더는 다른 프레임이 보이는 채로 호출자가 준 W×H를 그린다. CLI가 파일의 표시를 이미 검사한 뒤에만 생기는 경우라 렌더 쪽에서 따로 숨기지 않는다.
  - **준비 대기**: 주입 스크립트는 `parent.postMessage`로만 결과를 알린다. host 스크립트가 `message`를 듣고, `event.source`가 현재 iframe이고 `origin === "null"`이며 세대가 맞는 보고만 받는다(`renderer/prototype/host.ts`와 같은 조건). `ready`는 `DOMContentLoaded`에 올 수 있어 링크된 스타일시트보다 이르다(PoC 4). 그래서 `ready`와 host가 받는 iframe의 `load` 이벤트를 둘 다 받은 뒤 `RENDER_SETTLE_MS`(500 ms)와 두 애니메이션 프레임을 기다려 캡처한다. 대기 상한은 `RENDER_LOAD_LIMIT_MS`(8 s)에 `LATE_FRAME_MS`(2 s, `prototypeScript.ts`)를 더한 값이고, 넘으면 `render_failed`다. 한계: 500 ms와 두 애니메이션 프레임도 이 10 s 안에서 기다리므로, 보고와 `load`가 상한 직전에 오면 캡처하기 전에 `render_failed`가 된다.

## 순수 함수 (/tdd 대상)

- `checkTiles(rect, limit)` (`renderRect.ts`): 결과 사각형 → 타일 목록(위치와 크기). 경계: 한도와 정확히 같음, 한도 + 1(가로만, 세로만, 둘 다), 0, 8,191.
- `checkBackgroundAnswer(answer)` (`renderRect.ts`): 캔버스 답 → 검사된 문자열 또는 null(길이 초과, 비 ASCII, 제어 문자, 비문자열).
- `isPng(bytes, width, height)` (`renderWindow.ts`): 시그니처, IHDR, 크기 일치, 잘린 바이트.
- `prototypeRenderViewport(width, height)` (`renderRect.ts`): 범위 검사(1–99999, 그리고 8,191 변 제한) → 사각형 또는 거부.
- `prototypeReport(message, gen)` (`renderWindow.ts`): host가 받은 메시지 → `ready`/`missing`/`duplicate`/무시. `host.ts`의 판정과 같은 결과인지 테스트로 묶는다.

## 형식 변경

없다. 스키마와 fixture는 하위 3에서 바꾼다.

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바꾸지 않는다.
- sandbox와 서빙 범위(§3 'Canvas rendering'): 같은 렌더 창 구조다. 프로토타입 모드는 프로토타입 창과 같은 sandbox와 내비게이션 게이트를 쓴다.
- '앱은 파일을 쓰지 않는다'(§4 v10): 이 feature는 바이트만 돌려준다. PoC 1이 막혀 앱이 파일을 써야 한다면 이 결정을 다시 봐야 하므로 사용자에게 묻는다.

## postmortem에서 찾은 함정

- 2026-11-17 "The prototype window's conversation panel showed 12-hour times": 새 창은 다른 창의 creation argument와 preload를 물려받지 않는다. 렌더 창에 프로토타입 주입을 넣을 때 프로토타입 창에만 있던 전제(위 주입 순서, 게이트)를 테스트로 고정한다.
- ARCHITECTURE §3 'Prototype window' 'Rendering in place'(POSTMORTEM 2026-11-01 인용): iframe 크기는 호출자 값에서만 정한다. 프레임 안에서 잰 값이나 로드 뒤 보고로 정하지 않는다.
- 2026-11-14 "A list main answered for the canvas it played was applied to the one the prototype window still showed": 보고는 세대를 확인하고 받는다.

## PoC (작업 0, `.scratch/render-infra/`)

재현 절차(스크립트 경로, 실행 명령, 쓴 캔버스)를 결과와 함께 이 파일 '결과'에 적는다. `.scratch/`는 커밋하지 않는다.

1. **이미지 읽기와 축소 기준**: `os.TempDir()` 아래 PNG를 앱 대화의 Claude Code(Ask first, Accept edits, Plan, Full access)와 Codex(`doan`, `doan-workspace` 프로필, Full access), 터미널 Claude Code와 Codex가 이미지로 읽는지. CLI가 그 위치에 쓸 수 있는지도 같은 조합에서 본다. 크기가 다른 PNG 몇 장(작은 글자가 든 것)으로 각 도구가 이미지를 줄이는 기준(긴 변, 픽셀 수)을 재고, 공식 문서의 기준과 맞춰 본다.
   - 통과: 그 조합에서 에이전트가 PNG 속 지정한 문장을 그대로 읽어 답한다. 막힘: 쓰기 거부, 읽기 거부, 이미지로 열지 못함 중 하나. 조합표(통과/막힘, 오류 문구)를 적는다.
   - 실제 로그인은 AGENTS.md 'Real agent sign-ins'대로 임시 홈의 복제본에서만 쓰고, 끝나면(실패해도) 복제본과 임시 Keychain 항목을 지운다.
2. **1× 렌더**: 2× 디스플레이에서 배율을 1로 준 렌더 창의 PNG 픽셀 크기가 CSS 크기와 같은지, 같은 대상 Export as WebP…를 반으로 줄인 것과 가장자리 위치 차이가 1 px 이하인지.
3. **프로토타입 첫 상태**: 렌더 창에서 `--doan-viewport-height`를 쓰는 고정 헤더 프레임이 재생 창 Fit의 첫 화면과 같은 배치인지. 390×844 표시를 768×1024로 그렸을 때 `innerWidth`가 768이고 미디어 쿼리가 그 폭을 따르는지.
4. **프로토타입 배경 읽기**: 주입 단계에서 root·body 배경을 지우기 전에 읽을 수 있는지.
5. **헤드리스**: 다른 앱이 앞에 있을 때 렌더해도 Doan이 앞으로 오지 않는지(`lsappinfo front` 렌더 전후 비교).

## 결과

### PoC 1

재현(`.scratch/render-infra/poc1/`, 2026-12-03, Claude Code 2.1.335, codex-cli 0.172.0):

- `python3 make_images.py img`: 문장 PNG(`sentence.png`, 900×240)와 축소 측정용 PNG 10장(`s<W>x<H>.png`, 오른쪽 아래에 12 px 코드 단어).
- `bin/doan`(`doan/main.go`): 앞으로 올 `doan render --check` 대역. `os.CreateTemp(os.TempDir(), "doan-render-*.png")`에 PNG를 쓰고 경로를 출력한다.
- `run.sh setup` → `run.sh claude <ask|edits|plan|full|terminal|measure>` · `run.sh codex <doan|workspace|full|terminal|measure>` → `run.sh teardown`. 로그인 복제본은 `$TMPDIR/doan-poc1.*` 아래 가짜 userData(`ud/agent-auth/profiles/<claude|codex>`)에 둔다. Claude는 이 세션 로그인의 Keychain 값을 복제본의 `.credentials.json`으로 옮기고, Codex는 `auth.json`을 복사한다.
- 앱 대화 조합은 앱의 실행 인자를 그대로 쓴다. `fence/args.ts`가 `app/src/main/agentAuth/fence.ts` 복사본(import만 stub)으로 `fenceArgs`와 `codexProfileArgs`를 만든다.
  - Claude: `sandbox-exec <fenceArgs> claude -p --settings '{"sandbox":{"enabled":false},"autoMemoryEnabled":false}'`에 모드 인자(`claudePermission`: 없음, `--permission-mode acceptEdits`, `plan`, `bypassPermissions --allow-dangerously-skip-permissions`)를 더한다. 사람이 카드에서 허용을 누르는 것은 항상 allow를 돌려주는 `--permission-prompt-tool`(`approve-mcp.mjs`, 요청은 `out/claude-<mode>.perm.jsonl`)로 대신했다.
  - Codex: `doan`·`doan-workspace`는 `codex exec`에 `codexProfileArgs`와 `-c default_permissions="<profile>"`를 준다. Full access는 `sandbox-exec <fenceArgs> codex exec --dangerously-bypass-approvals-and-sandbox`다. 터미널은 `--sandbox workspace-write -c approval_policy="on-request"`이다.
- 모델: 조합은 `claude-haiku-5-5`와 `gpt-6-luna`, 축소 확인은 `claude-sonnet-5-5`와 `gpt-6.2-sol`로 한 번 더 돌렸다. 보낸 이미지 크기는 Claude 대화 기록(`projects/*.jsonl`)의 tool_result 이미지와 Codex rollout(`sessions/**`)의 `input_image`를 풀어 쟀다.

조합표(통과: PNG 속 "Probe sentence: the violet heron counts 4719 amber lanterns."를 그대로 답함):

| 조합 | 결과 | 근거 |
|---|---|---|
| 앱 Claude, Ask first | 통과 | Bash(`doan render sentence`)와 Read(`$TMPDIR/doan-render-*.png`)를 각각 한 번 물음(앱에서는 카드 두 장) |
| 앱 Claude, Accept edits | 통과 | Ask first와 같이 Bash와 Read를 물음 |
| 앱 Claude, Plan | **막힘** | 모델이 명령을 실행하지 않음: "I haven't run `doan render sentence` or opened the PNG. Plan mode is active, and it only allows read-only actions. Rendering writes a PNG file, so it isn't read-only." 프롬프트에 임시 파일만 쓴다고 적으면 ExitPlanMode(계획 승인)를 거친 뒤 실행해 통과 |
| 앱 Claude, Full access | 통과 | 묻지 않음 |
| 앱 Codex, `doan` 프로필(Ask first, Plan) | **막힘** | 쓰기 거부: `write: open /var/folders/3q/…/T/doan-render-2707789555.png: operation not permitted`(`:read-only` 샌드박스) |
| 앱 Codex, `doan-workspace` 프로필(Accept edits) | 통과 | `:workspace`가 `$TMPDIR`를 쓰기 허용(`exclude_tmpdir_env_var: false`), `view_image`로 읽음 |
| 앱 Codex, Full access | 통과 | 바깥 fence 안 `dangerFullAccess`, `view_image`로 읽음 |
| 터미널 Claude Code | 통과 | Bash와 Read를 물음 |
| 터미널 Codex(workspace-write) | 통과 | `view_image`로 읽음 |

재현과 실제 앱의 차이(한계):

- Claude는 SDK `query()`의 `canUseTool` 대신 `claude -p`의 `--permission-prompt-tool`로 허용했다. 앱의 `managedSettings.forceLoginOrgUUID`와 스트리밍 입력은 없다. Plan의 거부는 모델의 판단이라 모델과 doan 안내 문구에 따라 달라질 수 있다.
- `codex exec`는 `approval_policy`를 `never`로 고정한다(rollout의 turn_context). 그래서 앱 Ask first(`doan` 프로필, Codex 기본 approval)에서 모델이 권한 상승을 요청하고 사람이 승인하는 경로는 재현하지 못했다. Plan(`never`)은 앱과 같다.
- Codex 로그인은 앱처럼 keyring이 아니라 파일(`cli_auth_credentials_store = "file"`)로 두었다. 가짜 userData라 앱 profile의 MCP 서버와 skill은 없다.

이미지 축소 기준(실측):

| 도구 | 실측 | 공식 문서 |
|---|---|---|
| Claude Code(haiku-5-5, sonnet-5-5) | 보내기 전에 줄인다. 긴 변 ≤ 2,576 px이고 ⌈w/28⌉ × ⌈h/28⌉ ≤ 4,784. 2,576×900 이하는 그대로, 2,600×900 → 2,576×892, 2,000²·3,000² → 1,932², 7,900×400 → 2,568×130 | high-resolution tier: 긴 변 2,576 px, 4,784 토큰, 토큰 = ⌈w/28⌉ × ⌈h/28⌉. standard tier: 1,568 px, 1,568 토큰. 변 상한 8,000 px([vision](https://platform.claude.com/docs/en/build-with-claude/vision), [vision coordinates](https://platform.claude.com/docs/en/build-with-claude/vision-coordinates)). Claude Code 문서는 "fit the model's image size limits"라고만 하고 수치는 없다([tools reference](https://code.claude.com/docs/en/tools-reference)) |
| Codex(gpt-6-luna, gpt-6.2-sol) | `view_image`가 `detail: original`로 보낸다. 긴 변 ≤ 6,000 px, 32 px 패치 ≤ 10,000. 3,000²는 그대로, 7,900×400 → 6,000×304 | `ORIGINAL_DETAIL` 6,000 px·10,000 패치, `HIGH_DETAIL` 2,048 px·2,500 패치([lib.rs](https://github.com/openai/codex/blob/main/codex-rs/utils/image/src/lib.rs)). API의 original은 변 65,535 px까지, high는 2,048 px·2,500 패치([images and vision](https://developers.openai.com/api/docs/guides/images-vision)) |

- 출력 위치(사용자 결정): CLI가 PNG를 `os.TempDir()`에 쓰는 방식을 유지하고, ARCHITECTURE §4 v10 '앱은 파일을 쓰지 않는다'도 그대로 둔다. Codex 읽기 전용 모드에서는 `doan render`가 쓰기 실패를 알린다(Ask first: 승인 요청, Plan: 쓸 수 없음). Claude Plan에서 모델이 실행하지 않는 문제는 체인 링크 3의 안내 문구에서 다룬다.
- 두 도구 모두 측정 PNG 10장의 12 px 코드 단어를 모두 읽었다(7,900×400을 Claude는 "low confidence"라 했지만 맞게 읽음).
- `CHECK_TILE` = 한 변 1,932 px(위 '타일 나누기'). 한계: standard tier 모델(Claude 4.7 이전)을 고르면 API가 1,568 px로 다시 줄이고, `HIGH_DETAIL`로 보내는 Codex 모델이면 2,048 px·2,500 패치로 줄인다. 이때 1,932² 타일은 줄어든다(읽기는 가능).
- 정리: 복제 홈(`$TMPDIR/doan-poc1.*`)과 `$TMPDIR/doan-render-*.png`를 지웠다. 이 복제본 경로의 Keychain 항목(`Claude Code-credentials-e56c8f84`, `-938f95cc`)은 만들어지지 않았다. 실제 `~/.claude`, `~/.codex`, Keychain 항목은 읽기만 했다.

### PoC 2–5

**재현.** 스크립트는 `.scratch/render-infra/poc2-5/`에 있다(커밋하지 않는다). `npm --prefix app ci` 뒤 저장소 루트에서 `node .scratch/render-infra/poc2-5/run.mjs`를 실행한다. `build.mjs`가 출하된 `renderWindow.ts`(rolldown transform으로 `RENDER_SCALE`을 바꿀 수 있게 하고 띠 PNG를 기록)와 `prototypeScript.ts`를 묶고, `main.cjs`를 앱의 Electron 45.3.4로 띄운다. 임시 HOME·TMPDIR·`--user-data-dir`, `--use-mock-keychain`을 쓰고 `--force-device-scale-factor`는 주지 않는다(내장 Retina, `scaleFactor` 2). 모든 창은 `show: false`이고 렌더 창은 `offscreen`이다. `POC_ONLY=2,3,4`로 실험을 고르고, `POC_WAITLOAD=1`은 PoC 4의 load 대기를, `POC_SYNC=1`은 PoC 5의 동기 샘플링을 켠다. 결과는 `out/results*.json`, 이미지는 `out/`에 남고, PoC 2 가장자리 비교는 `python3 -I .scratch/render-infra/poc2-5/edges.py <1x.png> <2x.png>`(PIL)로 한다. 전체 실행 7회, PoC 2만 3회, PoC 4만 2회 돌렸다.

**PoC 2 — 1× 렌더: 통과.**
- 캔버스: 합성 캔버스(프레임 `f` 400×300, 10.5 px 위치 빨간 상자, 둥근 파란 상자, 1 px 초록 선, 14 px 글자)와 `.doan/canvases/readme-features.html`의 `hero` 프레임(`doan:width` 1600).
- 배율 1(`offscreen.deviceScaleFactor`와 CDP `deviceScaleFactor` 모두 1): 띠 PNG IHDR과 결과가 CSS 크기와 같다. 합성 400×300, hero 1,520×981(2×는 3,040×1,961. CSS 높이 980.5가 바깥쪽으로 올림돼 981이 된다).
- 2× 결과를 2×2 상자 평균으로 반으로 줄여 비교했다. 합성: 빨강·초록·파랑 bounding box 가장자리 차이 최대 0.5 px, 최적 이동 (0, 0), 1× 강한 가장자리의 100%가 1 px 안. hero: 최적 이동 (0, 1) px(분수 높이를 1×에서 올림한 만큼), 1× 강한 가장자리(66k 픽셀)의 93.5%가 1 px, 97.7%가 2 px 안. 나머지는 1×에서 글자 래스터가 달라진 부분이다.
- 첫 실행(`npm ci` 직후, 실패 위치 계측 전) 렌더 4회 중 2회가 `render_failed`였다. 이후 36회 렌더(동기 샘플링 포함)에서는 한 번도 재현되지 않아 원인을 확인하지 못했다. 한계로 남긴다.

**PoC 3 — 프로토타입 첫 상태: 통과.**
- 캔버스: 390×844 표시 프레임 두 개, 고정 헤더 56 px·안쪽 스크롤 `main`·하단 바 64 px, `height: var(--doan-viewport-height, 844px)`, `@media (min-width: 600px)`에서 헤더 색이 바뀐다.
- 주입 순서는 이 설계대로 했다(`Target.setAutoAttach` → 자식 `Page.enable` → `Page.addScriptToEvaluateOnNewDocument(prototypeScript)` → `finally`에서 `Runtime.runIfWaitingForDebugger`). 오프스크린 창에서도 iframe 대상이 `waitingForDebugger: true`로 붙었다.
- 렌더 창의 `data:` host(`hostPage()`) 아래에서 주입 스크립트의 조건(top의 직속 자식, URL이 run과 같음)이 성립했다. `ready`(size `390x844`)와 load 뒤 frames 보고가 왔고, 바깥 프레임은 `parent === mainFrame`, `origin` `"null"`이다. host 리스너는 `event.source === iframe.contentWindow`·`origin === "null"`·세대 조건으로 받았다.
- 렌더 창 390×844와 재생 창 Fit을 흉내 낸 창(일반 숨김 창, 다른 사이트의 http host, iframe 390×844에 `transform: scale(0.75)`)의 배치가 같다. 두 창 모두 `innerWidth`/`innerHeight` 390/844, `--doan-viewport-height` `100dvh`, 프레임 (0, 0, 390, 844), 헤더 (0, 0, 390, 56), `main` (0, 56, 390, 724), 하단 바 (0, 780, 390, 64), 안쪽 스크롤 가능. PNG는 390×844이고 맨 위 행이 헤더 빨강, 맨 아래 행이 하단 바 파랑이다. 실제 재생 창이 아니라 그 Fit 규칙(ARCHITECTURE §3 'Prototype window' 'Rendering in place')을 재현한 창과 비교한 것이다.
- 같은 프레임을 768×1024로 그리면 `innerWidth` 768, `innerHeight` 1024, `(min-width: 600px)` 참, `(max-width: 430px)` 거짓이다. 헤더는 미디어 쿼리 색(초록)이고 하단 바는 (0, 960, 768, 64), PNG는 768×1024다.

**PoC 4 — 프로토타입 배경 읽기: 설계대로는 안 된다. ⚠️ 설계 변경 두 가지(conductor 승인, 위 '렌더'에 반영).**
- 사례 5개: root 배경과 불투명 프레임 배경이 모두 인라인 `<style>`, body 배경만 `oklch()`, 둘 다 400 ms 늦게 오는 링크 시트, root 배경만 늦은 시트, 투명 프레임.
- 주입 단계 읽기: `prototypeScript`보다 먼저 등록한 주입 스크립트가 `DOMContentLoaded`에 읽으면, 인라인 스타일일 때는 지우기 전 색(`rgb(10, 20, 30)`, `oklch(0.5 0.1 200)`)을 얻는다. 링크 시트일 때는 아직 로드 전이라 투명이다. `load`에서는 이미 `data-doan-proto-clear`가 붙어 투명이다. 그래서 주입 단계 읽기는 쓰지 않는다.
- ⚠️ **준비 대기**: `ready`는 `DOMContentLoaded`에 온다. 설계대로 `ready` 뒤 두 프레임만 기다리면 늦은 시트 두 사례에서 시트가 오기 전에 캡처했다(프레임 배경과 root 배경이 빠지고 clear도 아직 판정 전). `ready`와 host의 iframe `load`를 둘 다 받은 뒤 500 ms와 두 프레임을 기다리자 5개 사례 모두 시트가 적용되고 load 뒤 판정까지 끝난 상태로 캡처됐다. 순서: `ready` → host iframe `load` → (500 ms) → 자식의 load 뒤 판정과 frames 보고 → 캡처.
- ⚠️ **배경 읽기**: 캡처 직전에 root의 `data-doan-proto-clear`를 떼고 html·body의 computed `background-color`를 읽은 뒤 같은 동기 실행 안에서 다시 붙이면, 위 대기와 함께 5개 사례 모두 맞는 색을 얻었다(clear가 있던 4개 사례 포함, 읽은 뒤 속성 복원 확인). 흰색은 답이 검사를 통과하지 못할 때의 대체값으로만 남긴다.
- 지운 사례의 캡처 모서리 픽셀은 투명(0, 0, 0, 0)이다. host의 흰색과 읽은 색 채우기가 그 자리를 메운다는 설계 전제와 맞는다. 투명 프레임 사례는 root 색(10, 20, 30, 255)이 그대로 찍혔다.

**PoC 5 — 헤드리스: 통과.**
- 다른 앱(Google Chrome)이 앞에 있는 상태에서 전체 실행마다 `lsappinfo front`를 Electron 시작 전후와 렌더 중 100 ms 간격(실행당 100회 이상)으로 읽었다. 모든 실행에서 앞 앱은 전후 같은 ASN이고, 렌더하는 Electron 프로세스(pid 비교)가 앞에 온 샘플은 0이며, `BrowserWindow.getFocusedWindow()`가 창을 돌려준 샘플도 0이다. 첫 실행에서 앞 앱 이름이 Chrome·Slack·`Electron`으로 바뀐 것은 사람의 조작과 다른 프로세스였고, 그 실행의 pid 비교 결과도 0이다.
- 앱 패키지(Doan.app)가 아니라 Dock 아이콘이 있는 맨 Electron 바이너리로 잰 결과다. 렌더 창 생성과 캡처가 활성화를 일으키지 않는다는 것만 보였다.
