# DS 마커의 형식과 검사

명세의 예: 화면 `checkout`의 저장 버튼이 DS 캔버스 `controls`의 `button-primary`이고, 그 DS 컴포넌트는 `.doan/sources/web/src/ui/Button.tsx`에 구현되어 있다.

```html
<!-- .doan/ds/controls.html (doan:canvas = controls) -->
<button class="btn btn-primary" data-doan-id="button-primary"
        data-doan-implements=".doan/sources/web/src/ui/Button.tsx">Label</button>

<!-- .doan/canvases/checkout.html -->
<button class="btn btn-primary" data-doan-component="controls/button-primary">저장</button>
```

## 형식

- **DS 마커**: `data-doan-component="<canvas id>/<data-doan-id>"`. 값은 첫 `/`에서 나눈다. 캔버스 ID 문법(convention 2)에는 `/`가 없으므로, 뒤쪽 요소 ID에 `/`가 있어도 모호하지 않다. 채팅 칩의 `doan:<canvas-id>/…`과 같은 방식이다.
- 값은 convention 15처럼 문자열 그대로 비교한다. 앞뒤 공백을 자르지 않고 정규화하지 않으므로 대소문자, NBSP, NFC/NFD가 다르면 다른 값이다. 요소의 첫 속성만 세고, `<template>` 안의 마커는 세지 않는다.
- 마커는 어느 캔버스의 어느 요소에도 붙일 수 있다. DS 캔버스 안에서 다른 DS 컴포넌트를 가리켜도 된다. 대상은 `.doan/ds/` 아래 캔버스여야 한다.
- **요소의 구현 파일**: convention 6의 `data-doan-implements`를 프레임이 아닌 요소에도 쓴다. 경로 규칙, 연결된 소스의 가상 경로, 판정은 프레임과 같다. convention 1(두 디렉터리가 모든 검사 규칙을 공유한다)을 지키기 위해 DS 캔버스로 한정하지 않는다. 프레임 요소는 지금처럼 프레임으로 한 번만 판정한다.
- HTML 규약만 추가하므로 스키마, `v`, 설정 JSON 변경은 없다. 앱은 이 속성을 읽지 않으므로 TS 구현과 TS·Go 공통 사례도 없다. Go만 판정한다.

## 검사 (`doan check`)

- 수집(`cli/internal/canvas`): `Canvas`에 마커 목록(값, 마커가 붙은 요소의 `data-doan-id`)과 요소별 `data-doan-implements` 목록을 더한다. `Gotos` 옆의 같은 파서 패스에서 모은다.
- 판정(`cli/internal/check`): 목록에 있는 캔버스 전체에서 대상을 찾는다.
  - `component_not_found`(오류): 값이 `""`이거나, `/`가 없거나, 그 ID의 캔버스가 없거나, 그 캔버스가 `.doan/ds/` 아래가 아니거나, 그 캔버스에 해당 `data-doan-id`가 없다. 메시지가 이 다섯 가지 이유를 구분한다.
  - `component_shared`(오류): 대상 캔버스 ID를 두 파일이 가지거나(`duplicate_canvas_id`도 함께 보고), 대상 캔버스 안에서 `data-doan-id`가 반복된다(`duplicate_doan_id`도 함께 보고). 마커 하나에는 두 코드 중 하나만 붙는다.
  - 대상 캔버스가 `unparsable_canvas`이거나 유효한 캔버스 ID가 없으면 목록에서 빠지므로 `component_not_found`가 된다.
  - 요소의 `data-doan-implements`: 프레임과 같은 `implements_not_found` · `path_outside_repo`를 쓰고, 발견의 `element`에 요소의 `data-doan-id`(있을 때)를 담는다.
- 귀속: 마커 발견은 마커가 있는 화면 파일로 간다. 그 화면이 고칠 파일이기 때문이다(§1 'Attribution').
- 경로 범위: 경로를 넘긴 실행에서, 넘긴 `.doan/ds/` 캔버스의 ID를 가리키는 마커가 있는 캔버스는 그 마커의 발견만 범위에 더한다. 그 캔버스의 다른 발견은 더하지 않는다(In scope 4 'another canvas's errors never fail its work'). 넘긴 `.doan/ds/` 경로가 지워졌으면 ID를 알 수 없으므로, `component_not_found`인 마커를 가진 캔버스의 그 발견을 더한다. 삭제된 스타일시트가 그것을 링크한 캔버스에 닿는 규칙(§12)과 같은 방식이다.

## 가이드

`cli/internal/cli/skill.md` 규칙 6 옆에 두 줄을 더한다.
1. 화면 요소를 DS 컴포넌트로 그리면 마커를 붙이고, DS 컴포넌트에는 구현 파일을 적는다. 둘 다 권장 사항이다.
2. 프레임을 구현할 때 마커를 따라 DS 컴포넌트의 `data-doan-implements`를 읽고, 그 코드 컴포넌트를 재사용한다.

가이드 길이 예산 테스트를 넘지 않게 한다(POSTMORTEM 2026-11-30 'The guide budget test passed while a user-folder install's guide was over budget').

## 바뀌지 않는 것

앱 렌더링, 썸네일, 프로토타입, 인스펙터, 칩, `doan active`, HTML·WebP export는 바뀌지 않는다. 마커는 마크업에 그대로 남아 `doan active`의 `html`로 에이전트에게 전달된다. 앱 동작이 바뀌지 않으므로 `/design-draft`와 `/runtime-test`는 필요 없다.
