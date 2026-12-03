# prototype-play-render — design

## 영향받는 구성 요소

- **앱(Electron + TS) main만**: 새 모듈 `app/src/main/playSession/`(세션 표, 조작, 링크 판정, 수명). 재사용: 하위 1의 `withRenderLock`, `captureCheck`, 프로토타입 주입 순서와 준비 대기(`renderWindow.ts`), `prototypeFrameNavigationAllowed`(`prototypeFrame.ts`), 재생 보고 모양(`prototype/reports.ts`), 캔버스 판정(`prototype/targets.ts` `resolveTarget`).
- 사람 창의 링크 판정 `goto`(`prototype/windowState.ts`)에서 판정 부분을 순수 함수로 꺼내 사람 창과 세션이 함께 쓴다. 사람 창의 동작은 바뀌지 않는다.
- `app/runtime/windows.ts`: 세션 창 제목 `Doan play`를 렌더·캡처 창처럼 건너뛴다.
- CLI, 스키마, 스킬, agent setup은 바꾸지 않는다.

## 함수 모양 (하위 3이 소켓에 연결할 경계)

모두 main 안의 함수다. 요청 하나가 호출 하나에 대응한다.

- `openPlay(root, path, frame, viewport)` → `{ session, frame, viewport }` 또는 거부(`canvas_not_found`, `target_not_found`, `busy`, `render_failed`). `viewport`(W×H, 1–8,191)는 호출자가 항상 준다. 하위 3의 CLI가 파일의 표시를 읽어 기본값으로 넘기고, 표시가 없거나 잘못된 프레임은 CLI가 먼저 `not_prototype`으로 거부한다(하위 1 design '함수 모양'과 같은 이유).
- `actPlay(session, action)` → `{ frame, viewport, hit, link }`.
  - `hit`: 입력 직전에 입력 지점에 있던 요소의 짧은 설명 `{ tag, id, text }`(아래 '`hit`') 또는 null(`key`, `viewport`, 선택자 없는 `scroll`).
  - `link`: 이 조작이나 조작 전후에 처리한 링크가 있으면 `{ goto, outcome }`(`moved` / `restarted` / `not_listed` / `empty`), 없으면 null.
  - 거부: `session_not_found`, `selector_invalid`, `selector_not_found`, `selector_ambiguous`, `target_hidden`, `bad_action`, `render_failed`(시간 상한, 세션은 닫힘).
- `renderPlay(session)` → 하위 1 `renderCheck`와 같은 `{ tiles: [{ png, x, y, width, height }], width, height }`. 하위 1의 `withRenderLock`과 `captureCheck`를 세션 창에 쓴다.
- `closePlay(session)`.

`action`의 종류: `click { selector }`, `type { selector, text }`, `key { key }`, `hover { selector }`, `scroll { selector?, dx, dy }`, `viewport { width, height }`.

## 세션

- **창**: 세션마다 숨은 `BrowserWindow`(`show: false`, `offscreen`, 배율 1) 하나. 제목 `Doan play`. 렌더 창과 같은 격리(no preload, `sandbox`, `contextIsolation`, 권한과 다운로드 거부, 앱 전체 내비게이션과 새 창 게이트)에 더해, 프로토타입 창처럼 메모리 전용 별도 partition을 쓴다. 세션은 몇 분 살아 있고 캔버스 핸들러를 직접 실행시키므로, 캔버스가 멈추거나 죽어도 main 창의 캔버스나 다른 창으로 번지지 않게 한다(ARCHITECTURE §3 'Prototype window' 'Isolation'). partition의 권한·다운로드 거부 규칙은 default session과 같게 건다. `webContents.focus()`는 부르지 않는다(앱이 앞으로 올 수 있다).
- **재생**: 하위 1의 프로토타입 모드와 같은 주입 순서, 내비게이션 게이트, 준비 대기(상한 `RENDER_LOAD_LIMIT_MS` + `LATE_FRAME_MS` = 10 s)로 재생 상태를 만든다. iframe 크기는 호출자 값에서만 정한다(ARCHITECTURE §3 'Prototype window' 'Rendering in place'). 재생마다 세대(`gen`)를 올리고, 이전 세대의 보고와 링크는 버린다.
- **host 뷰포트**: out-of-process iframe은 host 뷰포트 근처만 그리고 입력도 그 안에서만 닿는다. 열 때와 `viewport` 조작 때 CDP `Emulation.setDeviceMetricsOverride`로 host 뷰포트를 W×H로 맞추고 iframe을 (0,0)에 둔다. `renderPlay`가 띠 캡처를 위해 metrics와 margin을 바꾸면 끝난 뒤 되돌린다.
- **직렬화**: 한 세션의 `actPlay`·`renderPlay`·`closePlay`는 차례로 처리한다(세션별 큐). 앞 요청이 도는 동안 온 요청은 기다린다. `renderPlay`는 큐 차례가 온 뒤 전역 렌더 잠금을 잡고, 잠금이 차 있으면 `busy`다(하위 3의 CLI가 다시 시도한다).
- **수명**: 앱 전체 최대 `PLAY_SESSION_LIMIT`(2). 한도에서 새로 열면 큐가 비어 있는 세션 중 마지막 사용(조작과 렌더 모두 갱신)이 가장 오래된 것을 닫는다. 모두 돌고 있으면 `busy`. `PLAY_IDLE_MS`(5분) 동안 쓰지 않으면 닫는다. 큐가 도는 중에는 유휴 만료를 미룬다. 앱 종료가 시작된 뒤에는 `openPlay`를 거부한다(그 뒤 연 창이 종료를 막는다, `renderWindow.ts`의 `closed`와 같은 이유). 캔버스 목록에서 빠짐은 `resolveTarget`의 canvas key로 판정하고, 루트를 읽는 중(unknown)이면 닫지 않는다. 경로만 바뀐 같은 canvas ID는 같은 캔버스다. 세션 id는 `randomUUID()`이고 메모리에만 있다.
- **멈춤과 죽음**: CDP 명령(입력 dispatch는 renderer의 응답을 기다린다), `executeJavaScript`, 애니메이션 프레임 대기마다 상한(`PLAY_STEP_LIMIT_MS`, 2 s, `RENDER_ANSWER_LIMIT_MS`와 같은 값)을 둔다. 넘으면 그 요청은 `render_failed`이고 세션을 닫는다. 화면 밖 iframe에는 애니메이션 프레임이 오지 않을 수 있으므로(POSTMORTEM 2026-10-26) 대기에는 시간 상한이 함께 걸린다. 캔버스 iframe 프로세스만 죽으면 `render-process-gone`이 오지 않을 수 있어, 상한 초과를 죽음으로 보고 닫는다.

## 링크

- **받는 경로**: 세션 창에는 preload가 없고 host는 `data:` 페이지다. main이 host에 `executeJavaScript`로 `message` 리스너를 둔다. 리스너는 `renderer/prototype/host.ts`와 같은 조건(현재 iframe의 `contentWindow`, `origin === "null"`, 정확한 `{ gen, goto }` 모양)으로 거르고, 최대 `PLAY_GOTO_QUEUE`(8)개까지 host에 쌓는다(넘친 것은 버린다). 캔버스 크기의 객체는 main으로 넘기지 않는다(ARCHITECTURE §3 'Prototype window' 'Reports'). main은 조작 직후와, 조작이 없을 때도 짧은 주기로 큐를 가져와 바로 적용한다. 그래서 조작 뒤 늦게 온 링크도 사람의 창처럼 바로 따라간다.
- **판정**: `windowState.ts`의 `goto`에서 판정 부분을 순수 함수 `judgeGoto(run, message, resolve)`로 꺼낸다. 조건은 그대로다: 재생이 ready, `gen`이 현재 것, 값이 null이 아님, 현재 재생의 목록에 있고 표시가 올바름, 캔버스가 아직 있음, 값이 재생 중인 프레임이면 다시 시작. 결과는 `moved` / `restarted` / `not_listed` / `empty` / `stale`(세대가 다르거나 ready가 아님, 결과에 넣지 않고 버림). 사람 창의 `goto`도 이 함수를 쓰게 바꾸고, 기존 `windowState.test.ts`가 그대로 green이어야 한다.
- **이동**: `moved`와 `restarted`는 그 프레임을 새로 재생한다(세대 증가, 같은 W×H). 새 재생은 그 시점의 캔버스 파일을 읽는다(행 URL에 rev가 없다, `prototype/targets.ts`). 새 재생이 `missing`이나 `duplicate`로 끝나면 그 요청은 `target_not_found`이고 세션은 닫는다.
- **게이트**: 내비게이션 게이트가 문서를 붙잡아 두는 것이 링크 메시지를 읽는 전제다(POSTMORTEM 2026-11-19 "An exported prototype lost a followed link when the frame navigated before the viewer read the goto").

## 조작

- **선택자**: `JSON.stringify`로 넣어(`prepareScript`와 같은 방식) 재생 중인 프레임 요소 안에서 `querySelectorAll`로 찾는다. 정확히 하나여야 한다. 길이 제한 `PLAY_SELECTOR_LIMIT`(1,000 UTF-16 단위)과 문법 오류는 `selector_invalid`. shadow root 안과 중첩 iframe 안은 선택자가 닿지 않는다(한계).
- **입력 지점**: 캔버스가 대상의 개수와 화면 상자(`getBoundingClientRect`)를 짧은 문자열로 답하고, main이 전체 길이(`MAX_MEASURE_LENGTH`와 같은 방식)와 값의 범위를 검사한다. 뷰포트와 겹치는 부분의 가운데에 입력한다. 겹치는 부분이 없거나 상자 크기가 0이면 `target_hidden`. 스크롤해서 보이게 하지 않는다.
- **`hit`**: 입력 직전에 같은 지점에서 `elementFromPoint`로 읽는다(입력 뒤에 읽으면 열린 모달을 보고하게 된다). 답은 캔버스가 꾸밀 수 있으므로 해석 전에 전체 길이를 제한하고, `tag` 64자, `id`(`data-doan-id`) 200자, `text` 24자로 자르며, 제어 문자와 줄바꿈을 지우고, surrogate를 깨지 않게 자른다(`prototypeScript.ts`의 `clip`과 같음).
- **실제 입력**: CDP `Input.dispatchMouseEvent`(클릭, 호버, 휠)와 `Input.dispatchKeyEvent`, `Input.insertText`(텍스트)로 host 좌표에 넣는다. 숨은 창이 포커스 없이도 입력란에 글자를 받는지는 PoC 2에서 본다(`Emulation.setFocusEmulationEnabled` 포함).
- **텍스트**: 대상을 클릭해 포커스를 준 뒤 `insertText`. 길이 제한 `PLAY_TEXT_LIMIT`(2,000 UTF-16 단위).
- **스크롤**: `selector`가 있으면 그 요소 가운데, 없으면 뷰포트 가운데에서 휠을 굴린다. `dx`, `dy`는 ±10,000 px 안.
- **뷰포트**: iframe 크기와 host 뷰포트만 바꾼다. 재생 상태는 그대로다. 범위 1–8,191 px.
- 각 조작 뒤 두 애니메이션 프레임과 `RENDER_SETTLE_MS`(500 ms)를 기다린 뒤 링크 큐를 처리하고 답한다. 링크로 새 재생이 시작되면 준비될 때까지 기다린다(10 s).

## 순수 함수 (/tdd 대상)

- `parsePlayAction(value)` (`playSession/actions.ts`): 조작 모양과 제한 → 조작 또는 `bad_action`.
- `inputPoint(box, viewport)` (`playSession/actions.ts`): 요소 상자와 뷰포트 → 입력 지점 또는 `target_hidden`.
- `parseTargetAnswer(answer)` (`playSession/answers.ts`): 개수와 상자 문자열 → 검사된 값 또는 `selector_*`.
- `parseHitAnswer(answer)` (`playSession/answers.ts`): 맞은 요소 답 → 잘리고 정리된 `{ tag, id, text }`.
- `playSessions` 상태 전이 (`playSession/sessions.ts`): 열기(한도, 가장 오래된 유휴 세션 닫기, 모두 돌면 `busy`), 사용 시각 갱신, 유휴 만료(큐가 돌면 미룸), 캔버스 목록 변경(unknown이면 유지), 종료 시작 뒤 열기 거부, 닫기.
- `judgeGoto(run, message, resolve)` (`prototype/windowState.ts`에서 꺼냄): 위 '링크'의 판정.

## 형식 변경

없다. 소켓 계약은 하위 3에서 정한다.

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바꾸지 않는다. 선택자는 캔버스 규약이 아니라 조작 요청의 값이다.
- sandbox와 서빙 범위: 프로토타입 창과 같은 iframe sandbox, 같은 서버 경로, 같은 내비게이션 게이트를 쓴다.
- 사람의 프로토타입 창 상태(`prototype/controller.ts`의 하나뿐인 상태)는 읽거나 바꾸지 않는다. `judgeGoto`를 함께 쓰는 것뿐이다.
- '앱은 파일을 쓰지 않는다': 지킨다. 렌더 결과는 바이트로만 돌려준다.

## postmortem에서 찾은 함정

- 2026-11-14 "A list main answered for the canvas it played was applied to the one the prototype window still showed": 세대 없이 답을 적용하면 이전 재생의 답이 새 재생에 들어간다. 재생마다 세대를 올리고 이전 세대의 보고와 링크는 버린다.
- 2026-11-15 "The exported prototype followed links the canvas had cancelled, because its own cancel hid the canvas's": 링크 클릭 처리는 주입 스크립트의 기존 판정을 그대로 쓴다.
- 2026-11-17 "The prototype window stayed blank when its first read failed": 첫 재생이 실패하면 세션을 열린 채 두지 않고 `render_failed`로 닫는다.
- 2026-11-17 "The prototype window's conversation panel showed 12-hour times": 새 창은 다른 창의 전제를 물려받지 않는다. 세션 창의 생성 인자, partition, 주입 전제를 테스트로 고정한다.
- 2026-11-19 "An exported prototype lost a followed link when the frame navigated before the viewer read the goto": 게이트가 문서를 붙잡아 두어야 링크 메시지를 읽는다.
- 2026-10-26 "A reloaded canvas stayed 150 px tall when its iframe was off-screen": 화면 밖 iframe의 애니메이션 프레임 대기는 상한과 함께 건다.

## PoC (작업 0, `.scratch/prototype-play-render/`)

재현 절차를 결과와 함께 이 파일 '결과'에 적는다. 에이전트 로그인은 쓰지 않는다.

1. **입력**: 숨은 offscreen 창의 host 좌표로 넣은 CDP 마우스 입력이 out-of-process 캔버스 iframe 안의 버튼에 닿는다(캔버스 핸들러가 `isTrusted: true` 클릭을 받음). 호버 뒤 `:hover` 스타일이 계산값에 나타난다. 휠 뒤 내부 스크롤 영역의 `scrollTop`이 바뀐다.
2. **글자와 키**: 포커스 없는 숨은 창에서 `insertText`로 넣은 "한글 abc 😀"가 입력란 값과 같다. Enter가 form의 `submit` 핸들러를 부른다. 안 되면 `Emulation.setFocusEmulationEnabled`를 켜고 다시 본다.
3. **링크**: 링크 클릭이 host 리스너의 큐에 `{ gen, goto }`로 들어오고, 세션이 다음 프레임을 재생한다.
4. **헤드리스와 메모리**: 세션 창 두 개가 떠 있는 동안 다른 앱이 앞에 있어도 `lsappinfo front`가 전후 같다. 세션 창 하나의 메모리(`app.getAppMetrics()`)를 잰다. 이 값으로 `PLAY_SESSION_LIMIT`(2)와 `PLAY_IDLE_MS`(5분)를 다시 본다.

통과 조건은 각 항목의 문장 그대로다. 1이나 2가 막히면 멈추고 사용자에게 입력 방식을 다시 묻는다(바뀌면 `/feature prototype-play-render`로 다시 쓴다).

## 결과

네 항목 모두 통과했다. 단, 입력은 host 세션이 아니라 캔버스 iframe의 CDP target 세션으로 넣어야 닿는다(아래 1). 포커스 에뮬레이션은 필요 없다.

재현: `npm --prefix app ci` 뒤 저장소 루트에서 `node .scratch/prototype-play-render/run.mjs main.cjs`(PoC 1~4), `node .scratch/prototype-play-render/run.mjs probe-input.cjs`(입력 경로 비교). `run.mjs`가 하위 1의 `hostPage`, `prototypeReport`, `prototypeScriptSource`, `prototypeFrameNavigationAllowed`를 rolldown으로 묶고(`entry.ts`), 앱의 Electron으로 `main.cjs`를 `--user-data-dir=.scratch/prototype-play-render/user-data --use-mock-keychain --force-device-scale-factor=1`로 띄운 뒤, 실행 전후 `lsappinfo front`를 비교한다. 세션 창은 `lib.cjs`의 `openSession`이다: `show: false`, `offscreen: { deviceScaleFactor: 1 }`, 제목 `Doan play`, 메모리 전용 partition(권한·다운로드 거부), `hostPage()`, 디버거 연결, `Target.setAutoAttach`로 iframe target에 `prototypeScriptSource(frame, gen, url)` 주입, 내비게이션 게이트, `Emulation.setDeviceMetricsOverride` 390×844, iframe (0,0). 재생은 `prototypeFrameScript`를 세대 인자로 바꾼 것으로 기존 iframe을 지우고 새로 만든다. 캔버스는 두 프레임(`a`, `b`, 둘 다 `390x844`)과 버튼, 호버 상자, 내부 스크롤 영역, 입력란 하나짜리 form, `data-doan-goto="b"` 버튼을 담는다.

1. **입력 — 통과(입력 대상 조건 있음)**.
   - host 세션에 넣은 `Input.dispatchMouseEvent`는 host 문서의 `IFRAME` 요소까지만 가고 캔버스 안에는 아무 이벤트도 오지 않는다. `webContents.sendInputEvent`도 같다. `startPainting()`과 `setFrameRate(30)`을 해도 같다(`probe-input.cjs` A·B·D). Electron의 offscreen 뷰가 host 입력을 out-of-process iframe으로 보내지 않는 것으로 본다.
   - 같은 좌표를 `Target.attachedToTarget`으로 받은 iframe target 세션(`sendCommand(method, params, sessionId)`)에 넣으면 닿는다(C). 클릭 핸들러가 `isTrusted: true`를 받았고, `mouseMoved` 뒤 `:hover` 배경이 `rgb(0, 0, 255)` → `rgb(255, 0, 0)`이 되고 `matches(":hover")`가 true였으며, 내부 스크롤 영역 가운데의 `mouseWheel` `deltaY: 300` 뒤 `scrollTop`이 0 → 300이었다.
   - 구현이 알아야 할 것: iframe을 (0,0)에 두므로 iframe 좌표가 곧 host 좌표다. 조작은 현재 세대 iframe의 target 세션으로 보낸다. 재생마다 iframe이 새로 붙으므로, 세션은 "마지막으로 붙은 target"이 아니라 host의 직계 자식 프레임(현재 iframe)에 대응하는 target으로 고른다. 실험은 자식 세션에 auto-attach를 걸지 않아 중첩 iframe이 붙지 않았다.
2. **글자와 키 — 통과, 포커스 에뮬레이션 없이**. 창은 `isFocused() === false`, `isVisible() === false`, `BrowserWindow.getFocusedWindow()`는 null이었지만, 입력란 클릭 뒤 캔버스에서 `document.hasFocus()`가 true, `activeElement`가 입력란이었다. iframe target 세션에 넣은 `Input.insertText("한글 abc 😀")` 뒤 값이 정확히 같았고, `Input.dispatchKeyEvent` `keyDown`(`key: "Enter"`, `code: "Enter"`, `windowsVirtualKeyCode: 13`, `text: "\r"`)과 `keyUp` 뒤 form의 `submit` 핸들러가 `isTrusted: true`로 한 번 불렸다. `Emulation.setFocusEmulationEnabled`는 필요 없다(host 세션 입력이 실패하던 첫 실행에서 켜 봤지만 그때도 닿지 않았다. 문제는 포커스가 아니라 입력 경로였다).
3. **링크 — 통과**. `data-doan-goto="b"` 버튼 클릭 뒤 host 리스너 큐(`renderer/prototype/host.ts`와 같은 조건, 상한 8)에 `[{ gen: 1, goto: "b" }]`가 들어왔고, 세대 2로 `b`를 재생하자 보고가 `ready`, 재생 중인 프레임이 `b`, 그 안 제목이 보였다. 이전 세대의 늦은 `goto`는 만들어 보지 않았다(큐에 세대가 함께 오는 것만 확인).
4. **헤드리스와 메모리 — 통과**. Slack이 앞에 있는 동안 `main.cjs`를 다섯 번, `probe-input.cjs`를 한 번 돌렸다. `lsappinfo front`를 실행 전, Electron 안의 시작·세션 1 재생 뒤·세션 2 재생 뒤·두 세션이 뜬 채 1초 간격 5회·종료 전, 실행 뒤에 읽었고, 모두 `ASN:0x0-0x25025:`(Slack)였다. 예외는 첫 실행의 시작 표본 하나로, 창을 만들기 전인데 Chrome(`ASN:0x0-0x45045:`)이었다. Electron이 아니라 앞 앱이 바뀐 것으로 보며, 이후 표본은 모두 Slack이었다. Dock 아이콘도 뜨지 않는다(`app.dock.hide()`, 하네스 한정).
   - 세션 창 하나(작은 캔버스, `app.getAppMetrics()` working set): host renderer 77–85 MB + 캔버스 iframe renderer 91–95 MB = **171–176 MB**. 세션마다 partition이 달라 renderer 둘을 따로 쓴다.
   - 앱 전체 증가: 세션 0개 111–114 MB(Browser만) → 1개 439–442 MB(GPU 80–82 MB, Utility 43 MB가 새로 뜸) → 2개 636–638 MB. 두 번째 세션의 순증가는 약 195 MB다. 실제 앱에는 GPU·Utility 프로세스가 이미 있으므로 세션 하나의 비용은 약 175–195 MB로 본다.
   - 재평가: 한도 2면 최악 약 0.4 GB로, 한 번에 한 에이전트가 화면을 오가는 용도에 맞다. `PLAY_SESSION_LIMIT`(2)와 `PLAY_IDLE_MS`(5분)는 그대로 둔다. 큰 캔버스는 iframe renderer가 더 커질 수 있으나 이번에는 재지 않았다.
