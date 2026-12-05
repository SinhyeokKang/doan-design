# 스레드에 프리셋 읽기 표시 — design

## 영향 받는 컴포넌트

- **main**:
  - `conversation/commandAction.ts`: 지금 반환값은 `"test" | "build"`다. 여기에 `{action: "preset", preset: <id>}`를 더한다.
  - `transport.ts`(Claude·Codex)와 `acp.ts`(ACP)는 이 결과를 activity 이벤트에 그대로 싣는다.
- **형식**: `conversation/types.ts`
  - `ActivityAction`에 `"preset"`을 추가한다.
  - activity 이벤트에 `preset?: string`을 추가한다. `kind: "command"`에서 `action: "preset"`일 때만 붙는다.
  - `ACTIVITY_ACTIONS`에서 `preset`은 `command` 종류에만 허용한다.
- **renderer**: `threadItems.ts`
  - `ACTION_WORDS`에 `preset`을 추가한다. 말은 `Reading preset <이름>` / `Read preset <이름>`이다.
  - 이름과 그룹 아이콘은 renderer가 이미 읽는 프리셋 카탈로그(`design-skills:list`)에서 찾는다. 아이콘은 액센트 색이다(컴포저 프리셋 목록과 같은 토큰). 다른 단계의 아이콘은 지금 색 그대로다. 카탈로그에 없거나 아직 읽지 못했으면 "Ran a command"로 읽는다.
  - 턴 표시기는 지금처럼 활동 줄의 말을 쓴다.
- **초안**: 활동 줄 단계와 턴 표시기의 아이콘·말을 그린다.
  - 위치: `.doan/canvases/00-upcoming/preset-read-activity.html`
  - 구현 뒤에는 `04-conversation/`으로 옮긴다.

## 명령 판정

- 지금 `commandAction`의 `PLAIN` 규칙을 그대로 쓴다. 셸 문법이 있으면 아니다.
- 첫 단어는 `doan`이거나, 경로의 마지막 이름이 `doan`인 실행 파일이다. 앱이 넘기는 bundled CLI의 절대 경로도 여기에 해당한다. 둘째 단어는 `design-skill`, 셋째 단어는 id다.
- 그 뒤에는 `--json`만 허용한다. 다른 인자나 `--`가 있으면 아니다.
  - `doan design-skill -- <id>` 형태를 받을지는 리뷰에서 정한다. 앱은 `--`를 쓰지만 에이전트 guide는 쓰지 않는다.
- **id 검증**: main은 이벤트를 쓰기 전에 id가 프리셋 카탈로그에 있는지 확인한다. 카탈로그는 `designSkills.ts`의 `list()` 결과이고, main이 들고 있는 마지막 성공값을 쓴다. 없거나 카탈로그를 아직 읽지 못했으면 `preset`을 붙이지 않는다.
  - 이렇게 하면 기록에는 카탈로그 id만 남는다. "never the command or its arguments" 불변식(types.ts 주석, ARCHITECTURE §7)은 "카탈로그 id만 예외"로 고친다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- `commandAction` 확장. 다음 경우를 테스트한다.
  - `doan design-skill clarify`
  - 절대 경로의 `doan`
  - `--json`
  - 다른 인자
  - `&&` 결합
  - `doan design-skill`(id 없음)
  - `doan skill`
  - 대소문자
  - 다른 실행 파일 이름(`doan2`)
- id 검증: 카탈로그 → `preset` 붙임 여부
- `step()`의 말 고르기: preset id와 카탈로그 → 말·아이콘, 카탈로그에 없으면 "Ran a command"
- ACP 경로가 원문 없이 제목만 줄 때 `preset`이 붙지 않는지

## 형식 변경

- 대화 이벤트 JSONL v1에 선택 필드 `preset`과 `action` 값 `preset`이 더해진다. v는 그대로다. 대화 이벤트는 TS 내부 형식이고, 모르는 값은 기존 규칙대로 그 종류의 이전 말로 읽힌다(PRODUCT "a step … with one this build does not know, reads with its kind's earlier words").
- 이 규칙 덕분에 이전 빌드가 새 기록을 열어도 "Ran a command"로 읽는다. 테스트로 고정한다.

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- PRODUCT §5 item 3 'Turn indicator' 'Stages'에 프리셋 읽기의 말을 추가한다.
- ARCHITECTURE §7: 활동 이벤트의 "fixed action, never arguments" 문장에 카탈로그 id 예외를 적는다. 'Design preset reads'의 "the app cannot show which preset a request will map to" 문장 옆에, 읽은 뒤에는 보인다는 점을 적는다.

## Postmortem에서 가져온 함정

- 구현할 때 `grep -rn 'commandAction\|ACTIVITY_ACTIONS\|activity' docs/postmortem/`로 활동 줄 관련 함정을 다시 확인한다.

## 위험과 미지수

- **Codex 샌드박스**: Codex의 명령 원문이 `bash -lc '...'`처럼 감싸여 오면 `PLAIN`에 걸리지 않는다. 지금 테스트·빌드 판정이 Codex에서 동작하는 방식(`commandText`)을 따르고, 실제 앱에서 확인한다.
- **카탈로그 미독**: 앱이 시작한 직후나 CLI가 없으면 카탈로그가 비어 있어, 그동안 읽은 프리셋은 "Ran a command"로 기록된다. 받아들일 한계로 적는다.
