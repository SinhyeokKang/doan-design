# 보드 컨트롤 가드 (board-controls-guard) — Design

## 영향받는 구성 요소

- **스킬**: `app/src/main/onboarding/SKILL.md`(스텁, 한 소스)의 frontmatter `description`. 패키징 복사본, `~/.local/share/doan/` 링크, agent-auth 프로필의 `?raw` 사본이 모두 이 파일에서 나온다(ARCHITECTURE §6 'Stub'). 본문은 바꾸지 않는다.
- **CLI (Go)**:
  - `cli/internal/canvas/canvas.go`: 파싱하면서 조작 요소, 인라인 핸들러 속성, 스크립트 텍스트를 프레임 조상 정보와 함께 모은다(`Gotos`가 `Frames` 조상 목록을 모으는 방식과 같다).
  - `cli/internal/check/check.go`: 새 경고 코드를 보고한다. 재생 가능 판정은 기존 `canvas.Playable`을 쓴다.
  - 캔버스가 불러오는 로컬 스크립트(`<script src>`가 저장소 안 로컬 파일을 가리킬 때)를 읽는 부분. 로컬 CSS를 읽는 기존 경로(`local_css_not_found`)와 같은 서빙 범위 규칙을 따른다.
- **포맷**: 없음. `doan check --json`의 findings에 코드가 하나 늘 뿐이고 envelope 모양은 그대로다.
- **앱**: 없음.

## 결정

- 경고 범위: design.md '경고 코드'의 세 경우를 모두 넣는다(사용자 결정, 2026-12-02).
- 스텁 `description`: "Create and revise design canvases with the doan CLI and app. Use it whenever you create or edit files under .doan/ (canvases, design systems, assets), even when another skill or workflow drives the work." (사용자 결정, 2026-12-02)

## 경고 코드

- 코드: `board_click_control` (warning). 경고 하나에 아래 세 경우를 모두 담고, `Value`로 무엇을 찾았는지 알린다.
  1. **프레임 밖 조작 요소**: 모든 `data-doan-frame` 밖에 있는 `button`, `input`(`type=hidden` 제외), `select`, `textarea`, `summary`, `[contenteditable]`(값이 `false`가 아닌 것), `[role=button]`. 프레임 안의 요소는 화면 목업으로 보고 검사하지 않는다.
  2. **재생할 수 없는 위치의 인라인 핸들러**: `onclick`, `onpointerdown`, `onpointerup`, `onmousedown`, `onmouseup`, `onkeydown`, `onkeyup`, `oninput`, `onchange`, `onsubmit` 속성. 조상 프레임 가운데 재생할 수 있는 프레임이 없을 때 보고한다(`goto_outside_prototype`과 같은 판정).
  3. **재생할 수 있는 프레임이 없는 캔버스의 리스너 스크립트**: 인라인 `<script>` 본문이나 캔버스가 불러오는 로컬 스크립트에서 `addEventListener(` 뒤 첫 인자가 `"click"`, `"pointerdown"`, `"pointerup"`, `"mousedown"`, `"mouseup"`, `"keydown"`, `"keyup"`, `"input"`, `"change"`, `"submit"` 문자열 리터럴인 호출, 또는 `.onclick =`처럼 위 이벤트의 속성 대입. 캔버스에 재생할 수 있는 프레임이 하나라도 있으면 검사하지 않는다(범위를 판별할 수 없어서다).
- 메시지(영어, 한 문장): 보드 클릭은 선택만 하니 클릭 동작은 `data-doan-prototype` 프레임으로 옮기거나 상태마다 프레임을 따로 그리라는 내용. 같은 메시지와 값은 기존 `add`처럼 한 번만 보고한다.
- 이 세션의 사례: 버튼들이 프레임 밖 `.draft-actions`에 있었으므로 1번으로 잡힌다. 그 캔버스의 프레임은 재생할 수 있게 표시돼 있었으므로 3번으로는 잡히지 않는다. 1번이 이 사례의 주 그물이다.

## 순수 함수로 떼어 낼 부분 (`/tdd` 대상)

- `isBoardControl(tag, attrs) bool`: 요소가 조작 요소 목록에 드는지 판정(`input type=hidden`, `contenteditable="false"` 제외 포함).
- `handlerAttrs(attrs) []string`: 감시 대상 인라인 핸들러 속성 이름을 돌려준다(대소문자 무시).
- `scriptListeners(src string) []string`: 스크립트 텍스트에서 감시 대상 이벤트의 리스너 등록과 속성 대입을 찾는다. 주석과 다른 이벤트 이름, 변수로 넘긴 이벤트 이름은 찾지 않는다(알려진 한계).
- 기존 `canvas.Playable`은 그대로 쓴다.

## 포맷 변경

- 없음. JSON Schema 소스와 `v`는 바뀌지 않는다. check finding은 스키마가 없는 결과다(ARCHITECTURE §12).

## 컨벤션 영향

- `doan check` 규칙이 하나 늘어난다. ARCHITECTURE §1 'Conventions'의 check 규칙 표에 `board_click_control`(warning) 행을 추가한다. 규칙 F 문장에 "`doan check`가 경고한다"는 말을 붙인다.
- 가이드(`skill.md`)는 check 규칙을 새로 정의하지 않는다는 원칙(ARCHITECTURE §6 'Guide')을 지킨다. 가이드 본문은 바꾸지 않는다. 바꿔야 한다면 `skillOutputBudget` 22,000 B를 넘지 않는지 확인한다.

## 결정 영향

- PRODUCT §5 item 4(보드 클릭은 선택만 한다)를 그대로 지키고, 그 규칙을 어긴 캔버스에 경고만 더한다.
- 서빙 범위: 로컬 스크립트 읽기는 로컬 CSS와 같은 범위 규칙을 따르고, 범위 밖이나 저장소 밖 파일은 읽지 않는다.
- 스텁: 한 소스, 두 사본 구조는 그대로다. 설명 문구만 바뀐다. 이미 설치된 링크는 번들 교체로 새 문구를 보고, agent-auth 프로필 사본은 다음 앱 버전에서 갱신된다(§7 'Agent authentication').

## 포스트모템에서 가져온 함정

- 2026-10 'skill guide output budget'(`docs/postmortem/2026-10.md` 101–105행): 가이드가 커지면 Codex가 출력 가운데를 잘라 끝 표시로는 손실을 알 수 없다. 이번 변경은 가이드 본문을 건드리지 않는 것이 원칙이고, 손댄다면 예산 테스트를 먼저 돌린다.
- 2026-10 스텁 설치 경합(`docs/postmortem/2026-10.md` 667, 692–695행): 스텁 내용만 바꾸므로 설치 경로와 링크 로직은 건드리지 않는다.

## PoC 의존

- 없음. 다만 스텁 설명을 넓혔을 때 에이전트가 실제로 스킬을 불러오는지는 `/agent-eval`로만 확인할 수 있다(완료 조건 6).
