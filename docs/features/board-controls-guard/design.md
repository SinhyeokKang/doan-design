# 보드 컨트롤 가드 (board-controls-guard) — Design

## 결정

- 경고 범위: '경고 코드'의 세 경우를 모두 넣는다.
- 로컬 스크립트: 경우 3은 인라인 스크립트와 서빙 범위 안의 로컬 스크립트를 모두 읽는다.
- 이벤트: 클릭·포인터 이벤트만 본다(`click`, `pointerdown`, `pointerup`, `mousedown`, `mouseup`). 키·입력 이벤트는 보드에서 실제로 발생할 수 있고 경고 문구("보드 클릭은 선택만 한다")와 맞지 않아 뺀다.
- eval 판정기와의 관계: Go check는 모든 사용자에게 도는 오탐 적은 경고로 좁게 둔다. eval W15·W16의 `no_board_click_trigger`(popovertarget, details, CSS 클릭 상태, 리스너 대상 추적 등)는 더 엄한 채점용으로 남기고 포팅하지 않는다.
- 스텁 `description`: "Create and revise design canvases with the doan CLI and app. Use it whenever you create or edit files under .doan/ (canvases, design systems, assets), even when another skill or workflow drives the work."
- warning으로 두는 이유: 경우 1·2는 정확하지만 경우 3은 정규식 수준이라 오탐이 남는다. 같은 코드 안에서 심각도를 나누지 않고, 캔버스를 막지 않는 안내로 둔다. `goto_outside_prototype`(error)은 링크가 아무 동작도 하지 않는 확실한 오류라 다르다.

## 영향받는 구성 요소

- **스킬**: `app/src/main/onboarding/SKILL.md`(스텁, 한 소스)의 frontmatter `description`만 바꾼다. 패키징 복사본, `~/.local/share/doan/` 링크, agent-auth 프로필의 `?raw` 사본이 모두 이 파일에서 나온다(ARCHITECTURE §6 'Stub').
  - 스텁을 고정하는 테스트: `app/src/main/onboarding/stub.test.ts`(내용, 20줄 상한, `fixtures/SKILL-c994913.md`의 `PRESET_LESS_STUB` 바이트), `app/src/main/agentAuth/providers.test.ts`(사본이 파일과 같은지, 자동으로 따라온다), `appText.test.ts`(브랜드 문구 검사). `eval/run.ts`는 실행할 때 스텁을 읽으므로 고정값이 없다.
- **CLI (Go)**:
  - `cli/internal/canvas/canvas.go`: 파싱하면서 조작 요소, 인라인 핸들러 속성, 인라인 스크립트 본문, 로컬 스크립트 URL을 프레임 조상 정보와 함께 모은다(`Gotos`가 `Frames` 조상 목록을 모으는 방식). `on*` 속성과 `contenteditable` 판정은 `elementsOf`(`canvas.go` 331행 부근)의 기존 판정을 재사용한다. 지금 `canvas.go`는 `script src` URL만 기록한다(228행 부근).
  - `cli/internal/cli/check.go`: **새 I/O**. 로컬 CSS를 읽는 경로(117–160행 부근: `resolver.Resolve`, `Reach`/`CSSRef` 입력, 일반 파일 확인)를 그대로 따라 로컬 스크립트를 읽는 경로를 만든다. 서빙 범위 밖이거나 없거나 일반 파일이 아닌 스크립트는 조용히 건너뛴다(서빙되지 않으니 실행되지도 않는다). `type="module"`과 타입이 없는 스크립트는 읽고, `application/json`, `importmap` 같은 비 JS 타입은 건너뛴다.
  - `cli/internal/check/check.go`: `check.Input`에 스크립트 본문 필드를 더하고(check 패키지는 I/O를 하지 않는다), 새 warning을 보고한다. 재생 가능 판정은 기존 `canvas.Playable`을 쓴다.
- **포맷**: 없음. `doan check --json`의 findings에 코드가 하나 늘 뿐이다.
- **앱**: 없음.

## 경고 코드

- 코드 `board_click_control`(warning). 세 경우를 한 코드로 보고하고, `Value`에 찾은 것(요소 이름, 속성 이름, 스크립트 경로와 이벤트)을 담는다. 같은 메시지와 값은 기존 `add`처럼 한 번만 보고한다.
  1. **프레임 밖 조작 요소**: 모든 `data-doan-frame` 밖에 있는 `button`, `input`(`type=hidden` 제외), `select`, `textarea`, `summary`, `contenteditable`(값이 `false`가 아닌 것), `[role=button]`. 태그와 속성 이름은 대소문자를 가리지 않는다. 프레임 안의 요소는 화면 목업으로 보고 검사하지 않는다.
  2. **재생할 수 없는 위치의 인라인 핸들러**: `onclick`, `onpointerdown`, `onpointerup`, `onmousedown`, `onmouseup`(대소문자 무시). 조상 프레임 가운데 재생할 수 있는 프레임이 없으면 보고한다(`goto_outside_prototype`과 같은 판정, 프레임 밖 포함). 재생할 수 없는 프레임 안의 목업 버튼 자체는 보고하지 않고 핸들러만 보고한다.
  3. **재생할 수 있는 프레임이 없는 캔버스의 리스너 스크립트**: 인라인 `<script>` 본문이나 읽은 로컬 스크립트에서 `addEventListener(` 뒤 첫 인자가 위 다섯 이벤트의 문자열 리터럴인 호출, 또는 `.onclick =` 같은 속성 대입. 캔버스에 재생할 수 있는 프레임이 하나라도 있으면 검사하지 않는다. 남는 오탐은 목업 프레임에만 붙는 클릭 리스너인데, 보드에서는 어차피 동작하지 않으니 경고가 맞다.
- 메시지(영어, 한 문장): "Board clicks only select, so this click control does nothing on the board; move the click behavior into a frame marked with data-doan-prototype or draw each state as its own frame." 형식으로, 찾은 것을 앞에 붙인다.
- 이 세션의 사례: 버튼이 프레임 밖 `.draft-actions`에 있어서 경우 1로 잡힌다. 그 캔버스의 프레임은 재생할 수 있게 표시돼 있어 경우 3으로는 잡히지 않는다.

## ARCHITECTURE §1 승격 문구 (Task 6)

- check 규칙 표 행: `| board_click_control | warning | Outside every frame, a button, a non-hidden input, a select, a textarea, a summary, a contenteditable or a role=button element; outside every playable frame, an onclick, onpointerdown, onpointerup, onmousedown or onmouseup attribute; in a canvas with no playable frame, an inline or served local script that adds one of those listeners with a string literal or assigns its on-property. Scripts are not read for meaning, so a canvas with a playable frame is not checked for listeners |`
- 규칙 F 끝에 덧붙일 문장: "`doan check` warns about click controls it can see on the board (`board_click_control`)."
- `cli/internal/cli/skill_test.go`의 `TestSkillGuideMatchesCLIRules`가 check 코드 목록을 고정하는지 Task 2에서 확인하고, 고정한다면 함께 갱신한다.

## 순수 함수로 떼어 낼 부분 (`/tdd` 대상)

- `isBoardControl(tag, attrs) bool`: 요소가 조작 요소 목록에 드는지 판정(`input type=hidden`, `contenteditable="false"` 제외, 대소문자 무시). `contenteditable` 판정은 `elementsOf`의 것을 재사용한다.
- `clickHandlerAttrs(attrs) []string`: 감시 대상 인라인 핸들러 속성 이름을 돌려준다(대소문자 무시).
- `scriptListeners(src string) []string`: 스크립트 텍스트에서 감시 대상 이벤트의 리스너 등록과 속성 대입을 찾는다. 주석(`//`, `/* */`) 안의 호출, 다른 이벤트 이름, 변수로 넘긴 이벤트 이름은 찾지 않는다(뒤의 둘은 알려진 한계).
- `isScriptType(typeAttr) bool`: 읽을 스크립트 타입인지 판정(없음, `text/javascript`, `module`은 참, `application/json`, `importmap` 등은 거짓).

## 포맷 변경

- 없음. JSON Schema 소스와 `v`는 바뀌지 않는다. check finding은 스키마가 없는 결과다(ARCHITECTURE §12).

## 컨벤션 영향

- `doan check` 규칙이 하나 늘어난다(위 승격 문구). 가이드 본문은 check 규칙을 정의하지 않는다는 원칙(ARCHITECTURE §6 'Guide')을 지키고, 가이드 본문은 바꾸지 않는다.

## 결정 영향

- PRODUCT §5 item 4는 그대로 두고, 그 규칙을 어긴 캔버스에 경고만 더한다.
- 서빙 범위: 로컬 스크립트는 로컬 CSS와 같은 범위 규칙으로만 읽고, 범위 밖이나 저장소 밖 파일은 읽지 않는다.
- 스텁: 한 소스, 두 사본 구조는 그대로다. 이미 설치된 링크는 번들 교체로 새 문구를 보고, agent-auth 프로필 사본은 다음 앱 버전에서 갱신된다(§7 'Agent authentication').

## 포스트모템에서 가져온 함정

- 2026-10, 가이드 출력 예산 항목(`cli/internal/cli/skill.md`, 생성된 `## Design presets` 절): 가이드가 커지면 Codex가 출력 가운데를 잘라 끝 표시로는 손실을 알 수 없다. 이번 변경은 가이드 본문을 건드리지 않는다.
- 2026-10, 스텁 설치 경합 항목들(같은 스텁을 Claude 링크 대상으로 잘못 분류, 마지막 lstat 뒤 끼어든 파일 교체): 스텁 내용만 바꾸므로 설치 경로와 링크 로직은 건드리지 않는다.

## PoC 의존

- 없음. 다만 스텁 설명을 넓혔을 때 에이전트가 실제로 스킬을 불러오는지는 `/agent-eval`(W21)로만 확인할 수 있다.
