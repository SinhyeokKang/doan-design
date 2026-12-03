# agent-eval-round-fixes — orch

- 계획: [tasks.md](./tasks.md) (근거 [spec.md](./spec.md), [design.md](./design.md))
- 시작 hash: `3481f81bb`
- 통합 브랜치: `feat/agent-eval-round-fixes` (리드가 만들었고, PR은 develop 대상)

## 결정 기록

- 워커는 Claude 모델만 쓴다. Codex는 1번 프로브와 9번 재측정(repeat, Not-measured 채움 포함)에만 쓴다 — 사용자 지시.
- 1번 프로브: 두 CLI 모두 medium을 받았다(design.md 'PoC 의존'). 2번으로 넘어간다 — conductor 판단, tasks.md 1번의 검증 기준.
- 1번 프로브와 8–11번(최종 게이트, 재측정, 기록, 승격·삭제)은 conductor가 직접 한다. 배치 코드가 아니고, 재측정은 Codex 사용을 conductor 한 곳에서 통제해야 한다 — conductor 판단.
- 기준 회차 증거 디렉터리 `.scratch/agent-eval/agent-eval-trim-full/`가 남아 있지 않다. R10·W12 fixture(B)와 W5 pass fixture(D)는 USABILITY-EVAL과 rounds 파일의 인용·문서화된 모양으로 재구성하고, 재구성이라고 기록한다 — 사용자 결정.
- C·D 리뷰(Opus medium, `.scratch/review-CD.md`): 🔴 0, 🟡 2. 🟡1(`doan sort`에서 "read each"를 지워 U-052가 재발할 수 있음) → 재측정에 S1 Claude를 더해 24쌍을 잰다 — 사용자 결정. 🟡2(PRODUCT의 handoff 메시지 내용) → 11번에서 고친다. ARCHITECTURE §1 agent rules B·E 요약에도 이번 가이드 변경을 반영한다 — 사용자 결정.
- A는 17줄짜리 상수 분리라 리뷰 워커 없이 conductor가 diff를 읽었다. B는 워커가 띄운 독립 리뷰(Sonnet high)에서 🔴·🟡 0 — conductor 판단.
- 9번 전에 실제 `/Applications/Doan.app`을 꺼 달라고 사용자에게 묻고 확인을 받는다 — 사용자 지시.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| — | 1 | 없음 (design.md 'PoC 의존') | — | conductor | 두 명령 exit 0 | 완료 |
| A | 2 | `eval/lib/agent.ts`, `eval/lib/judge.ts`와 테스트 | 1 | Sonnet medium (상수 분리와 인자 테스트, 기계적) | `node --test 'eval/**/*.test.ts'`, typecheck | 통합 `174ca5f7e`, `ab567064f` |
| B | 3, 4 | `cli/internal/canvas/`, `cli/internal/check/`, `cli/internal/cli/testdata/check-golden/` | — | Opus medium (토크나이저 경계 사례, 오탐이 모든 사용자 캔버스를 막는다) | `go test ./...`, `go vet ./...`, 이 저장소 check 0건 | 통합 `946b88002`, `336b8b72b`, `fd028f8c4` |
| C | 5, 6 | `cli/internal/cli/skill.md`, `cli/internal/cli/skill_test.go`, `app/src/main/conversation/prompt.ts`와 테스트, 문구를 고정한 eval 테스트 | — | Sonnet high (토큰 예산 안의 문구, 판단보다 단계) | `go test ./...`, `npm --prefix app test`, typecheck, eval 테스트 | 통합 `210daa6bb`, `e4b25c3ad` |
| D | 7 | `eval/scenarios/D1/presets.ts`·`presets.test.ts`, `eval/scenarios/{D4b,R9b,W5,W6b}/` | — | Sonnet high (fixture와 판정, 기존 판정 유지 확인) | eval 테스트, 해당 self-test | 통합 `835f8e173`, `aeb926d7e` |
| — | 8 | 없음 | A–D 통합 | conductor | `verify.mjs --eval` PASS | 완료 (`aeb926d7e`에서 PASS) |
| — | 9, 10 | `docs/usability-eval/rounds-2026-12.md`, `docs/USABILITY-EVAL.md` | 8 | conductor | 24쌍 판정(S1 Claude 추가), 비교표 | 대기 |
| — | 11 | `docs/ARCHITECTURE.md`, 이 디렉터리 삭제 | 10 | conductor | tasks.md 11번 검증 | 대기 |

## 파일 겹침과 순서

- A, B, C, D는 파일이 겹치지 않으므로 병렬로 돌린다. C가 eval의 turn prompt 테스트를 고치면 `eval/lib/`의 prompt 관련 테스트만 만지고, A의 `agent.test.ts`·`judge.test.ts`는 건드리지 않는다.
- 8은 A–D 통합 뒤, 9–11은 차례로.
