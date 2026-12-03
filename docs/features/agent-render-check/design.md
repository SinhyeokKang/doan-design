# 에이전트 렌더 셀프 체크 — design

## 명령

`doan render <canvas path> (--frame <id> | --element <doan-id>) [--prototype] --json`

- 결과: `{ "images": [{ "path", "width", "height" }], "target", "prototype" }`. 경로는 절대 경로다. 키가 큰 대상은 여러 장으로 나뉜다(아래 '띠 나누기').
- `doan export --webp`와 별도 명령으로 둔다. 둘은 계약이 다르다. export는 사람이 고른 경로(`-o`)에 2× WebP 파일 하나를 쓰고 사람이 요청할 때만 실행한다. render는 Doan이 고른 임시 위치에 1× PNG를 쓰고 에이전트가 스스로 실행한다.
- `--prototype`은 `--frame`과만 쓴다. 대상 프레임에 올바른 `data-doan-prototype` 표시가 있어야 한다. 없으면 `prototype_unmarked`로 거부한다(export `--prototype`의 판정을 재사용).

## 영향받는 구성 요소

- **CLI(Go)**: 새 명령 `render`. 인자 검사, `.doan/` 대상 검사, 대상 판정(export의 '앱에 묻기 전' 순서와 같은 코드: 목록에 있는 캔버스, 50 MiB, parse, `doan:width`, 프레임이나 `data-doan-id`가 정확히 한 번)은 `export_webp.go`의 것을 함수로 꺼내 함께 쓴다. 출력 파일 쓰기, `busy` 재시도, 결과 envelope.
- **앱(Electron + TS)**: `renderTarget`에 출력 형태 옵션(1× PNG, 띠 나누기, 배경)과 프로토타입 뷰포트 모드를 더한다. 소켓 디스패치에 새 버전 요청을 받는다.
- **형식**: app-socket v11 새 스키마와 fixture(아래).
- **스킬**: `cli/internal/cli/skill.md`에 한 줄. `doan skill --json`의 출력 예산(ARCHITECTURE §6) 안에 들어가야 한다.
- **agent setup / 프로필 허용 규칙**: Claude `CLAUDE_ALLOW_RULES`와 Codex `codexRuleText()`에 `doan render`를 넣는다(아래 '결정').

## 렌더

- 렌더 창, fresh load, 대상 밖 숨김, 띠 캡처, 신뢰하지 않는 응답 처리, 30 s 작업 제한, 한 번에 하나(`busy`)는 ARCHITECTURE §3 'Frame and element WebP rendering'을 그대로 쓴다.
- **배율**: device scale factor 1. 에이전트의 이미지 읽기는 큰 이미지를 줄이므로 2×는 토큰만 쓰고 정보가 늘지 않는다. 1×에서도 렌더 창이 화면 배율에 끌려가지 않도록 2×와 같은 CDP 경로로 고정한다.
- **배경**: 대상 밖은 투명 대신 캔버스 페이지의 배경색(`html`, 없으면 `body`의 computed `background-color`, 둘 다 투명이면 흰색)으로 채운다. 투명 PNG는 이미지 뷰어마다 다른 배경 위에 보여서, 어두운 글자가 사라지거나 반대로 보일 수 있다.
- **형식**: PNG. host 문서의 `OffscreenCanvas`가 `image/png`로 인코딩한다. CLI는 PNG 시그니처와 IHDR 크기를 검사한다.
- **띠 나누기**: 긴 변이 `RENDER_CHECK_BAND`(1,568 CSS px, Claude의 이미지 축소 기준)를 넘는 대상은 위에서부터 높이 1,568 px 이하의 띠로 나눠 여러 장으로 돌려준다. 너비가 1,568 px를 넘는 대상은 나누지 않고 한 장으로 두되, 결과가 읽는 쪽에서 줄어든다는 한계를 남긴다. 변 제한 8,191 px(`target_too_large`)은 그대로다.
- **프로토타입 모드**: iframe을 표시된 W×H 크기로 두고, 프로토타입 창의 주입 스크립트(`prototypeScript.ts`)를 넣어 재생 첫 상태를 만든다(`--doan-viewport-height`, 프레임 밖 숨김, ancestor paint). 캡처 대상은 W×H 뷰포트 전체다. 프레임 높이가 H보다 크면 문서 스크롤 없이 첫 화면만 찍는다(사람이 재생 창을 처음 열었을 때와 같다). 이 경로는 PoC로 먼저 확인한다.

## 출력 파일

- 쓰는 쪽: **CLI**. ARCHITECTURE §4 'Rendering over app-socket v10' 'The app writes no file'의 이유(앱이 소켓 요청의 경로에 쓰면 에이전트 권한 밖 쓰기가 된다)는 그대로 지킨다.
- 위치: `os.TempDir()` 아래 `doan-render/<random>/<target>-<n>.png`. 에이전트가 경로를 고르지 않는다. 저장소와 `.doan/`에는 쓰지 않는다.
- 정리: 실행할 때마다 `doan-render/` 아래에서 1시간 넘은 폴더를 지운다(no-follow, 자기 접두사만).
- 미확인: Codex의 `doan` 권한 프로필(Ask first, Plan)이 sandbox 안에서 `TMPDIR` 쓰기를 허용하는지, Claude Code와 Codex가 그 경로의 이미지를 읽을 수 있는지. 1번 PoC로 확인한다. 막히면 대안(앱이 자기 임시 폴더에 쓰고 경로만 돌려주기)을 사용자에게 다시 묻는다.

## busy

렌더는 앱 전체에서 한 번에 하나다. CLI는 `busy`를 받으면 250 ms 간격으로 최대 30 s까지 다시 `start`한다. 그래도 안 되면 `busy`(exit 5)로 끝낸다. 에이전트 렌더가 도는 동안 사람의 Export as WebP…는 지금처럼 "Another export is running"으로 거부된다. 한 작업이 최대 30 s라 허용한다.

## 순수 함수 (/tdd 대상)

- Go `renderArgs`: 인자 조합(`--frame`/`--element` 중 하나, `--prototype`은 `--frame`과만, `-o` 없음) → usage_error.
- Go `renderTargetCheck`: export와 함께 쓰는 '앱에 묻기 전' 판정. 기존 export 테스트가 그대로 통과해야 한다.
- Go `renderOutputPath`: 대상 이름에서 파일 이름 만들기(`/`, `:`, 제어 문자 → `-`, 길이 제한), 띠 번호.
- Go `pruneRenderDirs`: 남길 폴더와 지울 폴더 판정(나이, 접두사, 링크 제외).
- Go `busyRetry`: 재시도 일정과 마감.
- Go `checkPNG`: 시그니처, IHDR, 크기 일치.
- TS `renderBands`(`renderRect.ts`): 대상 사각형 → 띠 목록.
- TS `renderBackground`: computed 배경 문자열들 → 채울 색.
- TS 프로토타입 렌더 뷰포트: 표시 → iframe 크기(`prototype/fit.ts`의 표시 해석 재사용).

## 형식 변경

- **app-socket v11** (`schema/app-socket.v11.schema.json`): v10의 `start`/`status`/`read` 구조를 그대로 두고, `start`에 `purpose: "check"`와 `prototype`(boolean)을 더한다. `status`의 `done`은 `parts`(띠마다 바이트 수)를 돌려주고, `read`는 `part`를 받는다. v10 요청은 `additionalProperties: false`라 필드를 더하면 이전 앱이 거부한다. 그래서 `v`를 올린다. 이전 앱은 v1 `bad_request`로 답하고, CLI는 이를 `app_protocol_mismatch`로 읽는다(v10과 같은 방식).
- fixture: `schema/fixtures/app-socket-v11/`. 프레임, 요소, 프로토타입 start, 띠 여러 개의 status와 read를 valid로, `--element`와 `prototype` 조합, 범위 밖 `part`, 이전 앱의 v1 `bad_request`를 invalid로 둔다. Go와 TS가 둘 다 읽는다.
- CLI 결과 `render`는 스키마가 없다(§12의 export 등과 같음). 새 오류 코드는 없고 기존 `prototype_unmarked`, `frame_not_found`, `element_not_found`, `target_*`, `busy`, `render_failed`, `app_*`를 쓴다.

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'는 바꾸지 않는다. `doan check` 규칙도 더하지 않는다.
- **sandbox와 서빙 범위**(§3 'Canvas rendering'): 같은 렌더 창과 iframe을 쓰므로 그대로다.
- **앱은 파일을 쓰지 않는다**(§4 v10): 지킨다. CLI가 쓴다.
- **Credential**: v11도 대화 토큰을 받는다. 앱 대화의 에이전트가 쓰는 기능이라서다(v10과 같다).
- **PRODUCT 'Deferred'**: "Ref comparison and render checks for the agent"에서 '자기 작업 확인용 렌더' 부분을 범위로 올린다. "Render checks"의 결정(앱의 Electron 오프스크린 렌더링을 쓰고, 앱이 꺼져 있으면 CLI가 실패하며 앱을 켜라고 안내)은 이 기능이 그대로 따른다.

## postmortem에서 찾은 함정

- `grep -rniE "webp|render window|renderTarget|offscreen|deviceScale|captureScreenshot" docs/postmortem/`: 렌더러를 직접 다룬 항목은 없다.
- ARCHITECTURE §3 'Prototype window' 'Rendering in place'(POSTMORTEM 2026-11-01을 인용함): 프로토타입 iframe 크기는 프레임 안에서 잰 값이 아니라 표시에서만 정한다. 프로토타입 모드도 이 규칙을 따른다. postmortem 파일에서 그 항목의 제목은 찾지 못했다.
- 2026-11-17 "The prototype window's conversation panel showed 12-hour times": 새 창은 다른 창의 creation argument와 preload를 물려받지 않는다. 렌더 창에 프로토타입 주입 스크립트를 넣을 때, 프로토타입 창에만 있던 전제(preload, `webPreferences`)를 테스트로 고정한다.

## PoC 의존

1. 임시 경로: CLI가 `os.TempDir()` 아래에 쓴 PNG를 앱 대화의 Claude Code(네 권한 모드)와 Codex(`doan`, `doan-workspace` 프로필, Full access)가 쓰고 읽을 수 있는지. 터미널 Claude Code와 Codex도 확인한다.
2. 1× 렌더: 화면 배율이 2인 Mac에서도 결과가 1× 픽셀인지, Export as WebP…의 2× 결과를 반으로 줄인 것과 같은 배치인지.
3. 프로토타입 모드: 렌더 창에서 프로토타입 주입 스크립트가 재생 창과 같은 첫 상태를 만드는지(`--doan-viewport-height`, 프레임 밖 숨김).

## 결정 (사용자 확인)

- **명령 형태**: `doan export --webp`를 넓히지 않고 별도 명령 `doan render`를 둔다.
- **프로토타입 모드**: 이번 범위에 넣는다(완료 조건 4, PoC 3 먼저).
- **허용 규칙**: `doan render`를 agent setup의 `CLAUDE_ALLOW_RULES`와 `codexRuleText()`, 앱 대화 프로필 허용 규칙에 넣는다. 그래서 Ask first에서도 묻지 않고 실행된다. 저장소에는 쓰지 않고 임시 폴더에만 쓰기 때문이다.
- **가이드의 사용 시점**: 새 프레임을 만들었을 때는 보고하기 전에 웬만하면 렌더해서 본다. 기존 프레임을 고쳤을 때 렌더할지는 에이전트가 판단한다. `skill.md`에 이 두 가지를 한 줄로 쓰고, eval은 새 프레임 시나리오에서 렌더를 기대한다.
