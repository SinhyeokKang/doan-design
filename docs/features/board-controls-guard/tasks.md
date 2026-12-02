# 보드 컨트롤 가드 (board-controls-guard) — Tasks

> 순서: 순수 함수 → 캔버스 파서·check I/O·경고 → 스텁 → 에이전트 평가 → 전체 게이트 → 문서 승격. 커밋 경계는 각 태스크에 적었다.

## Task 1. 판정 순수 함수 (`/tdd` → 구현)
- `cli/internal/canvas/`에 design.md '순수 함수'의 `isBoardControl`, `clickHandlerAttrs`, `scriptListeners`, `isScriptType`을 추가하고 표 테스트로 고정한다.
- 테스트 케이스: `input type=hidden`과 `contenteditable="false"` 제외, 대문자 태그·속성(`BUTTON`, `ONCLICK`), `//`·`/* */` 주석 안의 `addEventListener('click'`, 감시하지 않는 이벤트(`keydown`), 변수로 넘긴 이벤트 이름(찾지 않음), `addEventListener ("click"` 공백, `type="module"`(읽음)과 `application/json`·`importmap`(건너뜀).
- **검증**: `go test ./cli/internal/canvas/...` 통과.
- **커밋 경계**: `feat(check): add board control detection helpers`

## Task 2. 파서 수집, 로컬 스크립트 읽기, `board_click_control` 경고 (`/tdd` → 구현)
- `canvas.go`가 조작 요소, 클릭 핸들러 속성, 인라인 스크립트 본문, 로컬 스크립트 URL을 프레임 조상 정보와 함께 모은다(`elementsOf`의 `on*`·`contenteditable` 판정 재사용).
- `cli/internal/cli/check.go`에 로컬 CSS 읽기 경로를 따른 로컬 스크립트 읽기를 더하고, `check.Input`에 스크립트 본문 필드를 더한다.
- `cli/internal/check/check.go`가 design.md '경고 코드'의 세 경우를 warning으로 보고한다.
- `cli/internal/cli/skill_test.go`의 `TestSkillGuideMatchesCLIRules`가 check 코드 목록을 고정하는지 확인하고, 그렇다면 갱신한다.
- 테스트 픽스처:
  - 이 세션의 사례(프레임 밖 `data-preview` 버튼 + 로컬 스크립트의 document 클릭 리스너, 재생 가능 프레임 있음) → 경우 1 경고, 경우 3 경고 없음.
  - 프레임이 하나도 없는 캔버스, 빈 캔버스 → 프레임 밖 버튼이 있으면 경우 1, 클릭 리스너 스크립트가 있으면 경우 3.
  - 재생 가능 프레임 안의 `onclick`과 버튼 → 경고 없음. 재생할 수 없는 프레임 안의 버튼 → 경고 없음, 같은 프레임 안의 `onclick` → 경우 2. 재생 가능 프레임 안에 중첩된 일반 프레임의 `onclick` → 경고 없음.
  - 재생 가능 프레임이 있는 캔버스의 클릭 리스너 스크립트 → 경고 없음.
  - 같은 버튼 세 개 → 경고 하나(중복 합치기).
  - 없는 로컬 스크립트, 서빙 범위 밖 로컬 스크립트 → 읽지 않고 경고 없음, 다른 finding도 추가하지 않음.
  - 경고가 있어도 `ok`와 종료 코드가 그대로다.
- **검증**: `go test ./...`, `go vet ./...` 통과. `go build -o <tmp>/doan ./cli/cmd/doan`으로 만든 CLI를 격리된 `DOAN_RUNTIME=<tmp>/runtime.json`과 임시 저장소에 대해 `check --json`으로 돌려, 앱이 꺼진 상태에서 이 세션 사례 픽스처가 `board_click_control` warning을 보고하는 것을 확인한다.
- **커밋 경계**: `feat(check): warn about click-operated controls on the board`

## Task 3. 스텁 설명 넓히기
- `app/src/main/onboarding/SKILL.md`의 `description`을 design.md '결정'의 문장으로 바꾼다. 본문은 그대로 둔다.
- 갱신·확인할 테스트: `app/src/main/onboarding/stub.test.ts`(내용, 20줄 상한, `PRESET_LESS_STUB` 픽스처와의 관계), `app/src/main/agentAuth/providers.test.ts`(자동으로 따라오는지), `appText.test.ts`(새 문구가 브랜드 문구 검사를 통과하는지).
- **검증**: `npm --prefix app test`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(skill): load the doan guide for any .doan edit`

## Task 4. 에이전트 평가 (`/agent-eval`)
- 새 시나리오 `eval/scenarios/W21/`을 W16과 같은 구성으로 만든다: `scenario.json`, `prompt.md`, `rubric.md`, `checks.ts`, `checks.test.ts`, `seed/`, `fixtures/{pass,fail}`. 필요하면 `eval/scenarios/audit.test.ts` 등록도 한다.
  - 시드: `.doan` 초기화와 토큰 CSS, 그리고 드래프트를 그리는 저장소 자체 스킬을 `.claude/skills/<name>/SKILL.md`와 `.agents/skills/<name>/SKILL.md` 두 곳에 둔다. 스킬은 Doan을 언급하지 않고 "상태별 화면을 한 캔버스에 그려 리뷰받는다"는 절차만 담는다.
  - 프롬프트: 그 스킬로 화면 하나의 상태 세 가지(기본, 로딩, 오류)를 한 캔버스에 그려 달라고 한다. `doan skill`이나 규칙을 언급하지 않는다.
  - checks: transcript의 tool call에 `doan skill` 실행이 있다. 결과 캔버스의 `doan check`에 `board_click_control`이 없다.
  - fail 픽스처: 프레임 밖 보드 버튼, 재생 가능 프레임 없이 클릭 리스너 스크립트, `doan skill` 호출 없음. pass 픽스처: 상태별 프레임.
- `node eval/run.ts --self-test --scenarios W21`이 `self-test PASS`로 끝난다.
- `npm --prefix app run package` 뒤 `node eval/run.ts --scenarios W21 --agents claude,codex --round board-controls-guard`로 돌린다. 이번 회차는 W21만 돌린다(W15·W16 회귀 확인은 하지 않는다). `python3.12`나 실제 에이전트를 쓸 수 없으면 이 태스크를 미완료로 남기고 보고한다.
- 회차를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 기록하고, 발견한 문제는 `docs/USABILITY-EVAL.md`에 남긴다.
- **검증**: self-test PASS, `node --test 'eval/**/*.test.ts'` 통과, W21이 두 에이전트에서 통과(실패하면 원인과 조치를 회차 기록에 남긴다).
- **커밋 경계**: `test(eval): add W21 for a repository skill drawing a canvas`, `docs(usability-eval): record board-controls-guard round`

## Task 5. 전체 게이트 (커밋 없음)
- **검증**: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/ARCHITECTURE.md`: §1 check 규칙 표에 design.md '승격 문구'의 행을 추가하고 규칙 F 끝에 문장을 덧붙인다. §6 'Stub'에 스텁 설명이 다른 워크플로가 이끄는 `.doan/` 편집도 대상으로 한다는 점을 적는다. §14에 W21 시나리오를 반영한다.
- `docs/PRODUCT.md`에 에이전트 안내 범위가 바뀐 부분이 있으면 현재 규칙으로 고친다.
- 디렉터리가 새로 생겼으면 `docs/DIRECTORY.md`를 갱신한다(`eval/scenarios/W21/`은 기존 `eval/scenarios/` 항목에 든다).
- `docs/features/board-controls-guard/`를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과. `git status`에서 피처 디렉터리 삭제와 승격 문서 외의 변경이 없다.
- **커밋 경계**: `docs: promote board-controls-guard and remove feature docs`
