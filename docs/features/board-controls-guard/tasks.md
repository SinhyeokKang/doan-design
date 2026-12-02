# 보드 컨트롤 가드 (board-controls-guard) — Tasks

> 순서: 순수 함수 → 캔버스 파서와 check → 스텁 → 에이전트 평가 → 문서 승격. 각 태스크가 커밋 경계다.

## Task 1. 판정 순수 함수 (`/tdd` → 구현)
- `cli/internal/canvas/`에 `isBoardControl`, `handlerAttrs`, `scriptListeners`를 추가하고 표 테스트로 고정한다. 제외 대상(`input type=hidden`, `contenteditable="false"`, 다른 이벤트 이름, 주석 안의 호출)도 테스트에 넣는다.
- **검증**: `go test ./cli/internal/canvas/...` 통과.
- **커밋 경계**: `feat(check): add board control detection helpers`

## Task 2. 캔버스 파서 수집과 `board_click_control` 경고 (`/tdd` → 구현)
- `canvas.go`가 조작 요소, 인라인 핸들러, 인라인·로컬 스크립트의 리스너를 프레임 조상 정보와 함께 모은다. 로컬 스크립트는 로컬 CSS와 같은 서빙 범위 규칙으로만 읽는다.
- `check.go`가 design.md '경고 코드'의 세 경우를 warning으로 보고한다.
- 픽스처: 이 세션의 사례(프레임 밖 `data-preview` 버튼과 document 클릭 리스너, 재생 가능 프레임 있음)가 1번 경우로 경고를 받는다. 재생 가능 프레임 안의 핸들러와 프레임 안 목업 버튼은 경고를 받지 않는다. 재생 가능 프레임이 없는 캔버스의 클릭 리스너 스크립트는 3번 경우로 경고를 받는다.
- 경고가 종료 코드와 `ok`를 바꾸지 않는 것을 테스트로 고정한다.
- **검증**: `go test ./...`, `go vet ./...` 통과. `go run ./cli/cmd/doan check --json --repo <임시 저장소>`에서 픽스처 캔버스가 `board_click_control` warning을 보고한다.
- **커밋 경계**: `feat(check): warn about click-operated controls on the board`

## Task 3. 스텁 설명 넓히기
- `app/src/main/onboarding/SKILL.md`의 `description`을 design.md '결정'의 문장으로 바꾼다. 본문은 그대로 둔다.
- 스텁 바이트를 읽는 테스트(설치·agent-auth 사본·eval 기준 커밋)가 있으면 함께 갱신한다.
- **검증**: `npm --prefix app test`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(skill): load the doan guide for any .doan edit`

## Task 4. 에이전트 평가 (`/agent-eval`)
- 새 시나리오를 추가한다: 시드 저장소에 캔버스 드래프트를 그리는 저장소 자체 스킬이 있고, 요청은 그 스킬로 "상태 여러 개를 보여 주는 드래프트"를 그리게 한다. 통과 조건은 에이전트가 `doan skill`을 읽고, 보드에 클릭 컨트롤을 넣지 않는 것(`doan check`에 `board_click_control` 없음)이다. pass·fail 픽스처를 함께 만든다.
- `npm --prefix app run package` 뒤 `node eval/run.ts --scenarios W15,W16,<새 시나리오> --agents claude,codex`로 돌린다.
- `node eval/run.ts --self-test --scenarios <새 시나리오>`가 `self-test PASS`로 끝난다.
- 회차를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 기록하고, 발견한 문제는 `docs/USABILITY-EVAL.md`에 남긴다.
- **검증**: self-test PASS, 세 시나리오가 두 에이전트에서 통과(실패하면 원인과 조치를 회차 기록에 남긴다).
- **커밋 경계**: `test(eval): add a scenario for a repository skill drawing a canvas`, `docs(usability-eval): record board-controls-guard round`

## Task 5. 전체 게이트
- **검증**: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/ARCHITECTURE.md` §1 check 규칙 표에 `board_click_control`(warning) 행을 추가하고, 규칙 F 문장에 check 경고를 언급한다. §6 'Stub'에 스텁 설명이 다른 워크플로가 이끄는 `.doan/` 편집도 대상으로 한다는 점을 적는다.
- `docs/PRODUCT.md`에 에이전트 안내 범위가 바뀐 부분이 있으면 현재 규칙으로 고친다.
- `docs/features/board-controls-guard/`를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과, `git status` 확인.
- **커밋 경계**: `docs: promote board-controls-guard and remove feature docs`
