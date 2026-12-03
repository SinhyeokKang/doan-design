# render-infra — design

## 영향받는 구성 요소

- **앱(Electron + TS) main만**: `app/src/main/renderWindow.ts`, `renderRect.ts`, 프로토타입 쪽은 `app/src/main/prototype/`(표시 해석, 뷰포트)와 `prototypeScript.ts`(재생 첫 상태 주입)를 재사용한다.
- CLI, 스키마, 스킬, agent setup은 바꾸지 않는다.

## 함수 모양 (하위 3이 소켓에 연결할 경계)

`renderTarget(root, path, target, options?)`

- `options` 없음: 지금 그대로, `{ ok, webp, width, height }`.
- `options = { purpose: "check", prototype?: { viewport?: { width, height } } }`: `{ ok: true, images: [{ png: Buffer, width, height }] }` 또는 기존 거부(`canvas_not_found`, `target_not_found`, `target_empty`, `target_too_large`, `render_failed`, `busy`). 프로토타입 모드에서 대상이 프레임이 아니거나 표시가 올바르지 않으면 새 거부 `prototype_unmarked`(export `--prototype`의 CLI 오류 코드와 같은 이름).
- 한 번 호출에 렌더 한 번이다. 하위 3에서는 소켓 요청 하나가 이 호출 하나에 대응한다.

## 렌더

- **헤드리스**: 지금 렌더 창처럼 `show: false`, `offscreen` 창이다. 창 생성이 macOS에서 앱을 활성화하거나 Dock을 튀게 하지 않는지 `/runtime-test`로 확인한다(사람의 포커스된 창을 기록하고 렌더 전후를 비교).
- **배율**: 확인용은 device scale factor 1. 렌더 창은 지금 2×(`RENDER_SCALE`)로 만들어지므로, 확인용은 1×로 따로 만든 창을 쓴다. 창 생성 인자와 CDP `Emulation.setDeviceMetricsOverride`의 배율을 함께 바꾼다(ARCHITECTURE §3 'Frame and element WebP rendering' '2× and transparency'의 이유: CDP만으로는 out-of-process 프레임에 닿지 않는다).
- **배경**: 대상 밖은 투명 대신 캔버스 페이지 배경색으로 채운다. 배경색은 캔버스가 답하는 `html`, 없으면 `body`의 computed `background-color`이고, 둘 다 투명이면 흰색이다. 그 값은 기존 응답(`READ_DOCUMENT`)처럼 짧은 문자열로 받고 main에서 다시 검사한다. host 배경색은 CDP `Emulation.setDefaultBackgroundColorOverride`로 준다.
- **형식**: host 문서의 `OffscreenCanvas`에서 `image/png`로 인코딩한다. main은 PNG 시그니처와 IHDR 크기가 기대값과 같은지 검사한다(`isPng`).
- **이미지 나누기**: 캡처 띠(`BAND_HEIGHT` 1,000 px, 타일이 빠지지 않게 하려는 것)와 별개다. 결과 사각형의 긴 변이 `CHECK_IMAGE_LIMIT`(1,568 CSS px, Claude가 이미지를 줄이는 기준)를 넘으면 위에서부터 높이 1,568 px 이하로 나눠 여러 장을 돌려준다. 너비가 1,568 px를 넘는 대상은 나누지 않고 한 장이다(읽는 쪽에서 줄어드는 한계). 변 제한 8,191 px(`target_too_large`)은 그대로다.
- **프로토타입 모드**: 렌더 창 iframe을 뷰포트 W×H로 만들고, 프로토타입 창과 같은 방식으로 `prototypeScript.ts`를 넣어 재생 첫 상태를 만든다(`--doan-viewport-height`, 프레임 밖 숨김, ancestor paint 판정). 뷰포트 크기는 표시나 호출자가 준 값에서만 정한다. 캡처 대상은 뷰포트 전체이고, 배경은 위 규칙을 따른다. 프로토타입 창의 주입이 기대는 전제(sandbox 속성 `allow-forms`, 로컬 서버 URL, 주입 시점)를 렌더 창에서도 맞추고 테스트로 고정한다.

## 순수 함수 (/tdd 대상)

- `checkImages(rect)` (`renderRect.ts`): 결과 사각형 → 나눈 이미지들의 사각형 목록. 경계: 정확히 1,568, 1,569, 너비 초과, 0.
- `checkBackground(html, body)`: computed 배경 문자열 두 개 → 채울 색(투명, `rgba` 알파 0, 이상한 문자열 처리).
- `isPng(bytes, width, height)`: 시그니처, IHDR, 크기 일치.
- `prototypeRenderViewport(mark, viewport?)`: 표시와 호출자 값 → iframe 크기, 범위 밖 값 거부(`parsePrototypeMark`와 같은 1–99999 범위).
- `renderOptions(options)`: 옵션 조합 검사(프로토타입은 프레임 대상만).

## 형식 변경

없다. 스키마와 fixture는 하위 3에서 바꾼다.

## 규칙과 결정에 주는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바꾸지 않는다.
- sandbox와 서빙 범위(§3 'Canvas rendering'): 같은 렌더 창 구조라 그대로다. 프로토타입 모드의 iframe sandbox는 프로토타입 창과 같은 `allow-scripts allow-forms`이고, 저장 프로세스나 내비게이션 게이트는 렌더 창의 것을 그대로 쓴다.
- '앱은 파일을 쓰지 않는다'(§4 v10): 이 feature는 파일을 쓰지 않고 바이트만 돌려준다. PoC 1이 막히면 이 결정을 다시 봐야 하므로 사용자에게 묻는다.

## postmortem에서 찾은 함정

- 2026-11-17 "The prototype window's conversation panel showed 12-hour times": 새 창은 다른 창의 creation argument와 preload를 물려받지 않는다. 렌더 창에 프로토타입 주입 스크립트를 넣을 때, 프로토타입 창에만 있던 전제를 테스트로 고정한다.
- ARCHITECTURE §3 'Prototype window' 'Rendering in place'(POSTMORTEM 2026-11-01 인용): iframe 크기는 표시나 호출자 값에서만 정한다. 프레임 안에서 잰 값으로 정하지 않는다.

## PoC (작업 0, `.scratch/render-infra/`)

1. **임시 PNG 읽기**: `os.TempDir()` 아래 PNG를 앱 대화의 Claude Code(Ask first, Accept edits, Plan, Full access)와 Codex(`doan`, `doan-workspace` 프로필, Full access), 터미널 두 에이전트가 이미지로 읽는지. CLI가 그 위치에 쓸 수 있는지도 같은 조합에서 본다. 실제 로그인은 AGENTS.md 'Real agent sign-ins'대로 복제본에서만 쓴다.
2. **1× 렌더**: 2× 디스플레이에서 1×로 만든 렌더 창의 PNG 픽셀 크기가 CSS 크기와 같은지, 같은 대상 Export as WebP…를 반으로 줄인 것과 배치가 같은지.
3. **프로토타입 첫 상태**: 렌더 창에서 `--doan-viewport-height`를 쓰는 고정 헤더 프레임이 재생 창 Fit의 첫 화면과 같은 배치인지. 표시와 다른 뷰포트(예: 390×844 표시를 768×1024로)에서도 레이아웃이 그 폭으로 다시 흐르는지.
4. **헤드리스**: 다른 앱이 앞에 있을 때 렌더해도 Doan이 앞으로 오지 않고 Dock이 튀지 않는지.

## 미확인 (PoC로 채움)

- PoC 1~4의 결과.
