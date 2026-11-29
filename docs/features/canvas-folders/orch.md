# canvas-folders — orch

- 출처: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md). 체인: [chain-261129-2](../chain-261129-2/chain.md) 링크 1.
- 시작 hash: `76e1441a5` (origin/develop). 통합 브랜치: `feat/canvas-folders`(lead가 만들었다).
- 컨덕터: Claude Code(Opus 5.5).

## 결정 기록

- 사용자에게 물을 결정은 없다. feature 문서에 남은 사용자 결정이 없고(chain '시작 점검'), 아래는 컨덕터 판단이다.
- 컨덕터 판단 — 배치를 셋으로 나눈다(경로·CLI·main / 사이드바 / 가이드·eval). 근거: 파일 소유가 겹치지 않는다. T7(승격)은 컨덕터가 통합 뒤 문서 커밋으로 한다(`/orchestrate` §5).
- 컨덕터 판단 — 워커는 PRODUCT, ARCHITECTURE, BACKLOG, POSTMORTEM을 고치지 않고, 승격할 내용과 postmortem 후보를 handoff에 적는다. 근거: 세 배치가 같은 공유 문서를 고치면 cherry-pick 충돌이 나고, T7이 한 번에 승격한다.
- 컨덕터 판단 — Codex 모델은 models_cache의 최신 `gpt-6.2-astra`를 쓴다(스킬 예시의 `gpt-6-astra`보다 새 버전).
- 컨덕터 판단 — FB의 실기 항목 중 FA가 필요한 것(`doan work start`/`doan open`을 하위 폴더 캔버스에)과 FC의 `/agent-eval`은 FA 통합 뒤 deferred 항목으로 보낸다(§0.4).

## 모델 계열 넘기

- 허락: chain 파일 '상시 권한'(세 링크 모두, effort 상한 `high`).
- 링크 시작 때 Codex 주간 사용량: 57% 사용(window 10080, 리셋 2026-12-05). 리뷰 워커에 Codex를 쓴다.
- 실제로 쓴 범위: (진행하며 적는다)

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| FA 경로·CLI·main | T2, T3 | `cli/internal/cli/*_rules.go`와 테스트(가이드 `skill.md`·`skill_test.go` 제외), `cli/internal/repo/`, `schema/app-socket.v3/v4/v5/v6/v8` 스키마와 `schema/fixtures/app-socket-v*`, `app/src/main/deepLinks.ts`·`runtime.ts`·`workState.ts`와 테스트, `app/src/formats/canvasPath.ts` | 없음 | Claude Opus high — 신뢰 경계(경로 규칙)와 Go·스키마·TS 세 곳의 일치, 예전 앱 호환 | `go test ./...`, `go vet ./...`, `npm --prefix app test`, typecheck, lint, verify | 대기 |
| FB 사이드바 | T4, T5 | `app/src/renderer/sidebarGroups.ts`·`canvasOrder.ts`·`ShellSidebar.tsx`·`App.tsx`·`styles.css`와 테스트, `app/src/restore/uiState.ts`와 테스트, `docs/design/shell.md` | 실기 일부만 FA(deferred) | Claude Opus high — 트리·키보드·포커스·슬롯·ui-state 정리, design-sync와 실기 확인 | `npm --prefix app test`, typecheck, lint, verify, `/design-sync`, `/runtime-test` | 대기 |
| FC 가이드·eval | T6 | `cli/internal/cli/skill.md`·`skill_test.go`, `eval/`(새 시나리오), `docs/usability-eval/`, `docs/USABILITY-EVAL.md` | `/agent-eval`만 FA(deferred) | Claude Opus medium — 예산 안에서 문장 줄이기와 시나리오 판정 설계, 구현량은 적다 | `go test ./...`, `node eval/run.ts --self-test --scenarios <새 id>`, `node --test 'eval/**/*.test.ts'`, verify `--eval` | 대기 |
| 리뷰 FA | — | 보고만 | FA | Codex `gpt-6.2-astra` high — 신뢰 경계라 다른 계열의 독립 판단 | `/code-review` | 대기 |
| 리뷰 FB | — | 보고만 | FB | Codex `gpt-6.2-astra` medium — UI 상태와 접근성, 다른 계열의 독립 판단 | `/code-review` | 대기 |
| 리뷰 FC | — | 보고만 | FC | Claude Sonnet medium — 문장·시나리오 검토 | `/code-review` | 대기 |
| T7 승격 | T7 | PRODUCT, ARCHITECTURE, BACKLOG, `docs/features/canvas-folders/` | 모든 배치 통합 | 컨덕터 | 문서 대상 검사 | 대기 |

### tasks 항목 → 배치

- T1(드래프트): 끝났다(9b9657991).
- T2, T3 → FA. T4, T5 → FB. T6 → FC. T7 → 컨덕터.

## 파일 겹침과 순서

- FA·FB·FC는 파일이 겹치지 않아 병렬로 돈다. `app/src/formats/canvasPath.ts`는 FA만 고치고 FB는 쓰기만 한다. Go 가이드 파일(`skill.md`, `skill_test.go`)은 FC만 고친다.
- FA 통합 뒤: FB의 deferred 실기 항목, FC의 `/agent-eval`(패키지 CLI가 하위 폴더 `work`를 받아야 한다)을 새 Task로 보낸다. 각 워커는 그때 `feat/canvas-folders`를 자기 브랜치에 merge한다.

## 진행 기록

(진행하며 적는다)
