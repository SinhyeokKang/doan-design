# 에이전트 렌더 셀프 체크 — tasks

순서: PoC → 스키마와 fixture → 순수 함수 → 셸(I/O) → 스킬과 eval → 문서 승격. `── commit ──`은 커밋 경계다.

## 0. PoC (`.scratch/agent-render-check/`, 커밋하지 않음)

1. 임시 경로 쓰기와 읽기: `go build`한 CLI로 `os.TempDir()` 아래에 PNG를 쓴다. 앱 대화(Claude Code 네 권한 모드, Codex `doan`·`doan-workspace`·Full access)와 터미널 두 에이전트가 그 파일을 이미지로 읽는지 본다. 실제 로그인은 AGENTS.md 'Real agent sign-ins'대로 복제본에서만 쓴다.
   - 확인: 각 조합에서 에이전트가 이미지 속 글자를 읽어 답한다. 막힌 조합과 오류 문구를 design.md에 적는다. 막히면 출력 위치를 사용자에게 다시 묻는다.
2. 1× 렌더: 2× 디스플레이에서 렌더 창을 device scale factor 1로 고정해 PNG를 뽑는다.
   - 확인: PNG 픽셀 크기가 CSS 크기와 같고, 같은 대상의 Export as WebP…를 반으로 줄인 이미지와 배치가 같다.
3. 프로토타입 모드: 렌더 창 iframe을 W×H로 두고 `prototypeScript.ts`를 넣는다.
   - 확인: `--doan-viewport-height`를 쓰는 고정 헤더 프레임이 재생 창의 Fit 첫 화면과 같은 배치로 찍힌다.

PoC 결과로 design.md의 '미확인'과 'PoC 의존'을 고친다. ── commit (`docs(feature): agent-render-check PoC results`) ──

## 1. 스키마와 fixture

4. `schema/app-socket.v11.schema.json`과 `schema/fixtures/app-socket-v11/{valid,invalid}`를 만든다(design.md '형식 변경').
   - 확인: `go test ./...`와 `npm --prefix app test`가 v11 fixture를 읽고 통과한다.

── commit (`test:` 또는 `feat(schema):`) ──

## 2. 순수 함수

5. Go `renderArgs`, `renderOutputPath`, `pruneRenderDirs`, `busyRetry`, `checkPNG`의 테스트를 먼저 쓴다(`/tdd`).
   - 확인: `go test ./cli/...`가 red로 실패한다.
6. Go `renderTargetCheck`: export의 '앱에 묻기 전' 판정을 꺼내서 함께 쓴다.
   - 확인: 기존 export 테스트(`TestExportOutputIsPinned` 포함)가 그대로 green이다.
7. TS `renderBands`, `renderBackground`, 프로토타입 렌더 뷰포트의 테스트를 먼저 쓴다.
   - 확인: `npm --prefix app test`가 red로 실패한다.

── commit (`test:`) ──

8. 5~7의 구현.
   - 확인: `go test ./...`, `go vet ./...`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.

── commit (`feat:`) ──

## 3. 셸

9. 앱: `renderTarget`에 1×, PNG, 배경, 띠, 프로토타입 모드를 더하고, `renderRequests.ts`에서 v11을 디스패치한다(credential은 대화 토큰도 받음).
   - 확인: 단위 테스트 green. `/runtime-test`로 프레임, 요소, 키 큰 프레임(띠 여러 장), 프로토타입 프레임을 실제 앱에서 렌더해 스크린샷과 비교한다.
10. CLI: `doan render` 명령, 출력 쓰기, 오래된 폴더 정리, `busy` 재시도, 앱이 꺼졌을 때 `app_*`와 `nextSteps`, 이전 앱일 때 `app_protocol_mismatch`.
   - 확인: `go test ./...`. 앱을 켠 상태와 끈 상태에서 `go run ./cli/cmd/doan render … --repo <tmp> --json`(격리된 `DOAN_RUNTIME`).
11. agent setup `CLAUDE_ALLOW_RULES`, `codexRuleText()`, 프로필 허용 규칙에 `doan render`를 넣는다.
   - 확인: `plan.test.ts`, `runner.test.ts` green.

── commit (`feat:`) ──

## 4. 스킬과 eval

12. `cli/internal/cli/skill.md`에 사용 규칙 한 줄을 더한다(새 프레임은 보고 전에 웬만하면 렌더, 고친 프레임은 에이전트 판단, 앱이 꺼져 있으면 사람에게 켜 달라고 한다). 출력 예산 테스트를 확인한다.
   - 확인: `go test ./cli/internal/cli/` (`skill_test.go`) green.
13. `/agent-eval` 시나리오: 새 프레임을 만드는 시나리오에서 보고 전에 `doan render`를 실행하고, 렌더에서 보이는 결함(예: 넘친 글자)을 고치는지 본다. 고친 프레임은 렌더를 요구하지 않는다.
   - 확인: `node eval/run.ts --self-test`가 `self-test PASS`. 영향받는 시나리오를 `node eval/run.ts --scenarios <ids>`로 실제 실행한다.

── commit (`feat(eval):`, `docs(usability-eval):`) ──

## 5. 마무리

14. `/verify`.
   - 확인: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과.
15. 결론을 `docs/PRODUCT.md`(§5 item 12 옆에 `doan render`, 'Deferred'에서 셀프 체크 부분 제거, BACKLOG의 프로토타입 재생 확인 항목 정리)와 `docs/ARCHITECTURE.md`(§3 렌더러 옵션, §4 v11, §6 스킬, §7 허용 규칙, §11 fixture, §12 결과)에 현재 규칙으로 옮기고 `docs/features/agent-render-check/`를 지운다.
   - 확인: 문서 참조 대조(`/doc-check` 범위 안에서 targeted check).

── commit (`docs(PRODUCT)`, `docs(ARCHITECTURE)`, `docs(BACKLOG)` 각각) ──
