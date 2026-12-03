# prototype-play-render — design

## 영향받는 구성 요소

- **앱(Electron + TS) main만**: 새 모듈 `app/src/main/playSession/`(세션 표, 조작, 수명). 재사용: 하위 1의 확인용 렌더(배경, PNG, `isPng`), `app/src/main/prototype/`(표시 해석, 링크 목록 `links.ts`), `prototypeScript.ts`(재생 주입과 링크 클릭 처리).
- CLI, 스키마, 스킬, agent setup은 바꾸지 않는다.

## 함수 모양 (하위 3이 소켓에 연결할 경계)

모두 main 안의 함수다. 요청 하나가 호출 하나에 대응한다.

- `openPlay(root, path, frame, viewport)` → `{ session, frame, viewport }` 또는 거부(`canvas_not_found`, `target_not_found`, `busy`, `render_failed`). `viewport`(W×H)는 호출자가 항상 준다. 하위 3의 CLI가 파일의 표시를 읽어 기본값으로 넘기고, 표시가 없거나 잘못된 프레임은 CLI가 먼저 `not_prototype`으로 거부한다(하위 1 design '함수 모양'과 같은 이유: 렌더 목록에는 표시가 없고, 로드 뒤 보고는 캔버스가 꾸밀 수 있다). 링크 이동 뒤에도 뷰포트는 그대로다(프로토타입 창이 프레임 변경에 창 크기를 유지하는 것과 같다).
- `actPlay(session, action)` → `{ frame, moved, hit }`. `frame`은 조작 뒤 재생 중인 프레임, `moved`는 링크로 프레임이 바뀌었는지, `hit`은 실제로 입력을 받은 요소의 짧은 설명(태그, `data-doan-id`, 앞 24자 텍스트)이다. 거부: `session_not_found`, `selector_invalid`, `selector_not_found`, `selector_ambiguous`, `target_hidden`(뷰포트 안에 보이는 부분이 없음), `bad_action`.
- `renderPlay(session)` → 하위 1 `renderCheck`와 같은 `{ tiles: [{ png, x, y, width, height }], width, height }`(뷰포트 W×H, 하위 1의 타일 규칙). 하위 1이 꺼낸 `withRenderLock`과 `captureCheck`를 세션 창에 그대로 쓴다.
- `closePlay(session)`.

`action`의 종류: `click { selector }`, `type { selector, text }`, `key { key }`, `hover { selector }`, `scroll { selector?, dx, dy }`, `viewport { width, height }`.

## 세션

- **창**: 세션마다 숨은 `BrowserWindow`(`show: false`, `offscreen`, 배율 1) 하나. 렌더 창과 같은 격리(no preload, `sandbox`, `contextIsolation`, 권한과 다운로드 거부, 앱 전체 내비게이션과 새 창 게이트)를 쓰고, iframe은 프로토타입 창과 같은 `sandbox="allow-scripts allow-forms"`, 같은 로컬 서버 URL과 토큰 경로다. 제목은 렌더 창처럼 `app/runtime/windows.ts`가 건너뛰는 이름을 쓴다.
- **재생**: 하위 1의 프로토타입 모드와 같은 주입 순서, 내비게이션 게이트(`prototypeFrameNavigationAllowed`), 준비 대기로 재생 상태를 만든다. iframe 크기는 표시나 호출자가 준 뷰포트에서만 정한다(ARCHITECTURE §3 'Prototype window' 'Rendering in place').
- **링크**: 주입 스크립트의 `goto` 메시지를 세션이 받는다. 프로토타입 창의 main 판정(`parseGotoRequest`의 조건: 현재 세대, 현재 재생의 목록에 있는 값, 캔버스가 아직 목록에 있음)을 같은 함수로 거친 뒤 그 프레임을 새로 재생한다. 목록에 없는 값이나 `null`이면 프레임을 바꾸지 않고 `moved: false`다.
- **수명**: 앱 전체에서 세션은 최대 `PLAY_SESSION_LIMIT`(2)개다. 넘으면 `busy`. 마지막 조작 뒤 `PLAY_IDLE_MS`(5분)가 지나면 닫는다. 앱 종료, 캔버스가 목록에서 빠짐, `render-process-gone`, 창 `closed`에서도 닫는다. 세션 id는 `randomUUID()`이고 메모리에만 있다.
- **렌더 잠금**: `renderPlay`는 하위 1의 `withRenderLock`을 쓴다(렌더는 앱 전체에서 한 번에 하나). 조작(`actPlay`)은 세션마다 한 번에 하나이고, 렌더 잠금은 잡지 않는다.

## 조작

- **선택자**: 재생 중인 프레임 요소 안에서 `querySelectorAll`로 찾는다. 정확히 하나여야 한다. 길이 제한(`PLAY_SELECTOR_LIMIT`, 1,000 UTF-16 단위)과 문법 오류는 `selector_invalid`. 프레임 밖이나 숨겨진 영역은 대상이 아니다.
- **입력 지점**: 캔버스가 대상 요소의 화면 상자(`getBoundingClientRect`)를 짧은 문자열로 답하고, main이 범위를 검사한다. 뷰포트와 겹치는 부분의 가운데에 입력한다. 겹치는 부분이 없으면 `target_hidden`. 스크롤해서 보이게 하지 않는다(에이전트가 `scroll`로 직접 옮긴다).
- **실제 입력**: CDP `Input.dispatchMouseEvent`(클릭, 호버, 휠)와 `Input.dispatchKeyEvent`, `Input.insertText`(텍스트)로 넣는다. 그래서 `isTrusted` 이벤트이고, 가린 요소가 있으면 그 요소가 받는다. `hit`은 입력 지점에서 `elementFromPoint`로 다시 읽는다.
- **텍스트**: 대상을 클릭해 포커스를 준 뒤 `insertText`. 길이 제한 `PLAY_TEXT_LIMIT`(2,000자).
- **키**: 허용 목록만 받는다(Enter, Escape, Tab, Shift+Tab, Backspace, Space, 방향키 네 개, Home, End, PageUp, PageDown).
- **스크롤**: `selector`가 있으면 그 요소 가운데, 없으면 뷰포트 가운데에서 휠을 굴린다. `dx`, `dy`는 ±10,000 px 안.
- **뷰포트**: iframe 크기만 바꾼다. 재생 상태는 그대로다. 범위는 표시와 같은 1–99999, 그리고 렌더의 변 제한 8,191 px.
- 각 조작 뒤 두 애니메이션 프레임과 `RENDER_SETTLE_MS`(500 ms)를 기다린 뒤 답한다. 링크 이동이면 새 재생이 준비될 때까지 기다린다(최대 8 s, 넘으면 `render_failed`).

## 순수 함수 (/tdd 대상)

- `parsePlayAction(value)`: 조작 모양 검사와 제한(선택자 길이, 텍스트 길이, 키 허용 목록, 스크롤 범위, 뷰포트 범위) → 조작 또는 `bad_action`.
- `inputPoint(box, viewport)`: 요소 상자와 뷰포트 → 입력 지점 또는 `target_hidden`.
- `parseTargetAnswer(answer)`: 캔버스가 답한 상자와 개수 문자열 → 검사된 값(`selector_not_found`, `selector_ambiguous`, `selector_invalid` 포함).
- `playSessions` 상태 전이: 열기(한도), 조작 시각 갱신, 유휴 만료, 캔버스 목록 변경, 닫기.
- `hitLabel(answer)`: 맞은 요소 설명 문자열 만들기와 자르기.
- 링크 판정은 기존 `parseGotoRequest`·`links.ts`를 그대로 쓴다. 세션 쪽 테스트는 `schema/fixtures/prototype-links/clicks.json`의 케이스를 실제 DOM에서 돌려 같은 결과가 나오는지 본다.

## 형식 변경

없다. 소켓 계약은 하위 3에서 정한다.

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바꾸지 않는다. 선택자는 캔버스 규약이 아니라 조작 요청의 값이다.
- sandbox와 서빙 범위: 프로토타입 창과 같은 iframe sandbox, 같은 서버 경로를 쓴다.
- 사람의 프로토타입 창 상태(`prototype/controller.ts`의 하나뿐인 상태)와 섞지 않는다. 세션은 별도 모듈이고 그 상태를 읽거나 바꾸지 않는다.
- '앱은 파일을 쓰지 않는다': 지킨다. 렌더 결과는 바이트로만 돌려준다.

## postmortem에서 찾은 함정

- `grep -rniE "^### .*prototype" docs/postmortem/`: 세션과 관련된 항목.
  - 2026-11-14 "A list main answered for the canvas it played was applied to the one the prototype window still showed": 세대(generation) 없이 답을 적용하면 이전 재생의 답이 새 재생에 들어간다. 세션도 재생마다 세대를 올리고, 이전 세대의 응답과 `goto`는 버린다.
  - 2026-11-15 "The exported prototype followed links the canvas had cancelled, because its own cancel hid the canvas's": 링크 처리는 주입 스크립트의 기존 판정을 그대로 쓰고 세션이 따로 판정하지 않는다.
  - 2026-11-17 "The prototype window stayed blank when its first read failed": 첫 읽기가 실패하면 세션을 열린 채로 두지 말고 `render_failed`로 닫는다.
  - 2026-11-17 12-hour times 항목: 새 창은 다른 창의 전제를 물려받지 않는다. 세션 창의 생성 인자와 주입 전제를 테스트로 고정한다.

## PoC (작업 0, `.scratch/prototype-play-render/`)

1. 숨은 offscreen 창에서 CDP `Input.dispatchMouseEvent`가 out-of-process 캔버스 iframe 안의 요소에 닿는지, `:hover`가 적용되는지, 휠이 내부 스크롤 영역을 움직이는지.
2. `Input.insertText`와 `dispatchKeyEvent`가 sandbox iframe의 입력란에 들어가는지(한글 포함).
3. 링크 클릭이 주입 스크립트의 `goto`로 나와 세션이 다음 프레임을 재생하는지.
4. 세션 창 두 개가 떠 있는 동안 다른 앱이 앞에 있어도 Doan이 앞으로 오지 않는지.

## 미확인 (PoC로 채움)

- PoC 1~4의 결과.
- 상수(`PLAY_SESSION_LIMIT` 2, `PLAY_IDLE_MS` 5분, 텍스트·선택자 제한)는 PoC에서 메모리 사용과 함께 다시 본다.
