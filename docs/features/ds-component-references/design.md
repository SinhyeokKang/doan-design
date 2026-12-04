# DS 마커의 형식과 검사

명세의 예시다. 화면 `checkout`의 저장 버튼은 DS 캔버스 `controls`의 `button` 프레임이다. 그 프레임은 `.doan/sources/web/src/ui/Button.tsx`를 구현 파일로 가진다.

```html
<!-- .doan/ds/controls.html (doan:canvas = controls) -->
<section data-doan-frame="button" data-doan-title="Button"
         data-doan-implements=".doan/sources/web/src/ui/Button.tsx">…variants and states…</section>

<!-- .doan/canvases/checkout.html -->
<button class="btn btn-primary" data-doan-component="controls/button">저장</button>
```

## 형식

- **DS 마커**: `data-doan-component="<canvas id>/<frame id>"`.
  - 값은 첫 `/`에서 나눈다. convention 2의 캔버스 ID 문법에는 `/`가 없으므로, 프레임 ID에 `/`가 있어도 뜻이 갈리지 않는다.
  - 값은 convention 15처럼 문자열 그대로 비교한다. 아무것도 자르거나 정규화하지 않으므로 대소문자, NBSP, NFC/NFD가 다르면 다른 값이다.
  - 요소의 첫 속성만 센다. `<template>` 안의 마커는 세지 않는다. 대상 캔버스의 `<template>` 안 프레임도 프레임이 아니다. `Parse`가 `<template>` 하위 트리를 건너뛰므로 지금 코드와 맞는다.
- 마커는 어느 캔버스의 어느 요소에도 붙일 수 있다. 프레임 요소와 DS 캔버스 안의 요소도 된다. 막으려면 규칙이 하나 더 필요해서 막지 않는다. 가이드는 화면에서 DS로 가는 방향만 안내한다.
- 대상은 `.doan/ds/` 아래 캔버스(하위 폴더 포함)의 프레임이어야 한다. 이것은 convention 1("both share every ID and check rule")의 예외다. 승격할 때 convention 1에 예외 한 구절을 넣는다.
- 구현 파일은 대상 프레임의 기존 `data-doan-implements`다. 프레임이 아닌 요소의 `data-doan-implements`는 지금처럼 읽지 않는다.
- HTML 규약만 추가하므로 스키마, `v`, 설정 JSON은 바뀌지 않는다. `cli-envelope` 스키마는 check `result`의 코드를 고정하지 않는다.
- 앱은 마커를 읽지 않는다. 앱이 읽는 것은 프레임의 `data-doan-implements`(`canvasScript.ts`)뿐이고, 마커는 선택한 요소의 `html`에 담겨 에이전트에게 간다. 그래서 TS 구현도, TS·Go 공통 사례도 없다.

## 검사 (`doan check`)

- **수집**(`cli/internal/canvas`): `Canvas`에 마커 목록을 더한다. 각 항목은 값, 마커 요소의 `data-doan-id`, 가장 가까운 감싼 프레임이다. `Gotos`와 같은 파서 패스에서 모은다.
- **판정**(`cli/internal/check`): 목록에 있는 캔버스 전체에서 대상을 찾는다. 마커마다 아래 순서로 처음 걸리는 이유 하나만 보고한다.
  1. 형식: 값이 `""`이거나 `/`가 없거나 `/` 뒤가 비었다 → `component_not_found`
  2. 그 ID의 캔버스가 없다 → `component_not_found`. 메시지에 "또는 그 캔버스를 파싱할 수 없거나 캔버스 ID가 틀렸다"를 덧붙인다. `unparsable_canvas`이거나 ID가 유효하지 않은 캔버스는 목록에서 빠지기 때문이다.
  3. 그 ID를 두 파일 이상이 가진다 → `component_shared`
  4. 캔버스가 `.doan/ds/` 아래가 아니다 → `component_not_found`
  5. 그 프레임이 없다 → `component_not_found`
  6. 그 프레임 ID가 대상 캔버스에서 반복된다 → `component_shared`
- 경로 없는 실행이나 대상 캔버스가 범위 안인 실행에서는 `duplicate_canvas_id`와 `duplicate_frame_id`도 함께 보고된다. 대상이 범위 밖이면 함께 보고되지 않을 수 있다.
- **Finding 필드**: `value`에 마커 값을, `element`에 마커 요소의 `data-doan-id`(있을 때)를, `frame`에 감싼 프레임을 담는다. goto와 같은 방식이다. 마커 발견은 마커가 있는 화면 파일로 간다. 고칠 파일이 그 화면이기 때문이다(§1 'Attribution').
- **경로 범위**: `checkScope`는 넘긴 경로가 가리키는 목록 캔버스들의 유효한 캔버스 ID를 `Input.ComponentTargets`에 담는다. `.doan/ds/`로 한정하지 않는다. 그래야 DS 캔버스를 `.doan/canvases/`로 옮긴 경우도 잡힌다.
  - `Run`은 범위 밖 캔버스에서 캔버스 부분이 이 집합에 든 마커만 판정해 보고한다. 그 캔버스의 다른 발견은 보고하지 않는다(In scope 4).
  - 이런 마커 발견이 있는 캔버스는 `summary.canvases`와 텍스트 요약 "N canvases in scope"에 센다.
  - 지운 경로는 지금처럼 `canvas_not_found`다(spec '한계').

## 가이드

`cli/internal/cli/skill.md`의 규칙 6을 고쳐 쓰고 한 줄을 더한다. 늘어나는 양은 합계 약 350바이트 이내다. `TestSkillGuideFitsToolOutputCap`(`skillOutputBudget`)으로 확인한다(POSTMORTEM 2026-11-30 'The guide budget test passed while a user-folder install's guide was over budget'). 담을 내용:
1. 화면 요소를 DS 컴포넌트로 그리면 `data-doan-component="<ds canvas id>/<frame id>"`를 붙인다(권장). 프레임을 구현할 때는 마커를 따라 DS 프레임의 `data-doan-implements`를 읽고, 그 코드 컴포넌트를 재사용한다.
2. DS를 고친 뒤 `doan check`가 다른 화면의 마커 오류를 돌려주면, 그 화면의 마커만 고친다. 그 화면에도 rule D(`doan work start`, `others` 확인)를 적용한다. DS 캔버스를 지우거나 캔버스 ID를 바꿨으면 경로 없는 `doan check`를 실행한다.

A–H 규칙 문자를 고정하는 테스트(`TestSkillGuideAgentRulesAreAToH`)가 있으므로, 새 문자 규칙을 만들지 않고 규칙 6 자리에 둔다.

## 바뀌지 않는 것

앱 렌더링, 썸네일, 프로토타입, 인스펙터, 칩, `doan active`, HTML·WebP export는 바뀌지 않는다. `document` 프리셋도 이미 컴포넌트 프레임에 `data-doan-implements`를 달게 하므로 바뀌지 않는다. 앱 동작이 바뀌지 않으므로 `/design-draft`와 `/runtime-test`는 필요 없다.
