# 프리셋 갱신 (preset-refresh) — Tasks

> 순서: 문구 고정 테스트 → 프리셋 본문 → 출처·고지 → 에이전트 평가 → 승격. 원문 비교 자료는 `.scratch/preset-refresh/`에 있다(gitignore, 메인 체크아웃 기준 절대 경로로 읽는다).

## Task 1. 반영 문장 고정 테스트 (`/tdd`)
- `designskill_test.go`에 design.md '반영 목록'의 각 항목을 프리셋별 짧은 개념 문구 1~2개(공백 정규화, 문장 전체가 아님)로 고정하는 테스트를 추가한다(`TestPresetsKeepAgentEvalFixes`와 같은 방식). 레드를 확인한다. 문구는 Task 2에서 Doan의 말로 쓸 여지를 남기도록 고른다.
- **검증**: `go test ./cli/internal/designskill/...`가 새 테스트에서만 실패한다.
- **커밋 경계**: `test(presets): pin the refreshed design guidance`

## Task 2. 프리셋 본문 반영 (구현)
- 먼저 20개 본문과 `catalog.json` 출처 53개의 커밋을 `b5394650`으로 옮기는 기계적인 커밋을 따로 만든다(커밋 경계 `chore(presets): re-pin every preset to Impeccable b5394650`). 고치지 않는 프리셋은 두 커밋의 원문이 같은지 `.scratch/preset-refresh/imp/`로 확인한다.
- '반영 목록'대로 `presets/*.md`를 고친다. 기존 eval 수정 문장과 Doan 규칙(엔진·MCP 금지, 보드 클릭 규칙, `.doan/ds` 분할)은 유지한다. 출력 예산을 넘으면 같은 프리셋의 기존 문장을 줄인다. `catalog.json` 설명은 뜻이 바뀌는 경우만 고친다.
- **검증**: `go test ./cli/internal/designskill/... ./cli/internal/cli/...`(예산 테스트 포함), `go vet ./...` 통과. `document`의 `--json` 출력이 22,000 B 아래이고 여유가 300 B 이상이다(`go run ./cli/cmd/doan design-skill document --json | wc -c`).
- **커밋 경계**: `feat(presets): fold in Impeccable b5394650 and stitch-skills guidance`

## Task 3. 출처와 고지
- `SOURCES.md`: upstream 커밋을 `b5394650`으로 바꾸고 검토 날짜를 적는다. 새 파일 다섯 개의 반영 여부와 이유, 반영한 변경의 프리셋 매핑(`critique-rubric.md`는 `critique`의 기존 내용 이동으로 매핑), stitch-skills 절(라이선스 Apache-2.0 포함)(저장소, 커밋 `347cd502`, 파일, Doan의 말로 새로 썼다는 사실)을 추가한다.
- `notices/MODIFICATIONS.md`: 커밋을 바꾼다. `notices/NOTICE.md`는 새 upstream 파일을 바이트 그대로 싣고, `MODIFICATIONS.md`에 무관한 절이 Doan에 적용되지 않는다고 적는다.
- **검증**: `go test ./cli/internal/designskill/...`(고지 임베드 테스트 포함) 통과. `git hash-object cli/internal/designskill/notices/NOTICE.md`가 upstream blob `03538a22d990f52223c976eba9d80dc1ff9e422f`와 같다.
- **커밋 경계**: `docs(presets): re-pin sources to Impeccable b5394650`

## Task 4. 에이전트 평가 (`/agent-eval`, 부분 회차)
- 바뀐 프리셋에 닿는 시나리오만 돌린다: D5, D10g, D1, W16. 이 회차는 회귀 안전망이다(design.md '결정'). 전제: Task 3까지 커밋한 HEAD에서 `npm --prefix app run package`, `python3.12`, 로그인된 `claude`·`codex`. 회차 이름 `preset-refresh`가 이미 있으면 거부되니 다른 이름을 쓴다. `eval/` 파일을 바꾸지 않으므로 `--eval` 게이트는 필요 없다. 패키징 후 `node eval/run.ts --scenarios D5,D10g,D1,W16 --agents claude,codex --round preset-refresh`.
- 회차를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 기록하고, 문제는 `docs/USABILITY-EVAL.md`에 남긴다. `python3.12`나 실제 에이전트를 쓸 수 없으면 미완료로 보고한다.
- **검증**: 목록의 시나리오가 두 에이전트에서 통과(실패하면 원인과 조치를 회차 기록에 남긴다).
- **커밋 경계**: `docs(usability-eval): record preset-refresh round`

## Task 5. 전체 게이트와 승격 (마지막 태스크)
- `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.
- `docs/PRODUCT.md` §5 'Skills'의 Design presets 항목("The CLI bundles 20 presets adapted from Impeccable")에 stitch-skills에서 가져온 생각이 있다는 점을, `docs/ARCHITECTURE.md` §9 'Notices'의 프리셋 고지 항목에 `MODIFICATIONS.md`의 무관한 절 안내를 현재 규칙으로 적는다.
- `docs/features/preset-refresh/`를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과, `git status`에서 승격 문서와 피처 디렉터리 삭제 외의 변경이 없고, `git ls-files docs/features/preset-refresh`가 비어 있다.
- **커밋 경계**: `docs: promote preset-refresh and remove feature docs`
