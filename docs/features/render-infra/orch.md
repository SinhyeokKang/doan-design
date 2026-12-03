# render-infra — orch

- 원본: [spec](spec.md) · [design](design.md) · [tasks](tasks.md). chain: [chain-261203-1](../chain-261203-1/chain.md) 링크 1.
- 시작 hash: `b93b8e49b`. 통합 브랜치: `feat/render-infra` (이 worktree, lead가 만듦).
- 컨덕터 runtime: Claude Code. 워커·리뷰 워커: Claude 모델만(chain '상시 권한'). 모델 계열 넘기기 없음.

## 결정 기록

- 남은 사용자 결정 없음: 세 링크의 리뷰 결정은 문서에 반영됨(chain '시작 점검', 승인 2026-12-03 인계 기록).
- 컨덕터 판단 — PoC 1의 "앱 대화의 각 권한 모드"는 앱 창을 띄우지 않고, 앱이 그 모드에서 에이전트를 띄우는 인자·sandbox 프로필을 코드에서 찾아 같은 조건으로 터미널에서 재현한다. 근거: 헤드리스 원칙(상위 spec), 실제 사용자 상태를 건드리지 않음(AGENTS 'Real agent sign-ins'). 재현이 앱과 다를 수 있는 점은 결과에 한계로 적는다.
- 컨덕터 판단 — PoC 1과 PoC 2–5를 나눠 병렬로 돌린다. design.md '결과'에 하위 절(`### PoC 1`, `### PoC 2–5`)을 미리 만들어 충돌을 피한다.
- 컨덕터 판단 — 구현 배치 I는 작업 2–3(순수 함수)부터 시작한다. 작업 4–8은 PoC 결과(`CHECK_TILE`, PoC 4 배경 읽기 시점)에 기대므로 PoC 통합 뒤 새 Task로 보낸다.
- 컨덕터 판단 — 작업 9(ARCHITECTURE 승격, feature 디렉터리 삭제)는 컨덕터가 한다(/orchestrate §5 문서 승격).

- 사용자 결정(PoC 1 멈춤 지점) — 9개 조합 중 앱 Codex `doan` 프로필(read-only, 임시 폴더 쓰기 거부)과 앱 Claude Plan(파일을 쓴다며 실행 거부)이 막혔다. 사용자가 "CLI가 임시 폴더 유지"를 골랐다. ARCHITECTURE §4 v10 'The app writes no file'은 그대로다. Codex read-only 모드에서는 `doan render`가 쓰기 실패를 알리고, Claude Plan 거부는 링크 3 가이드 문장으로 푼다.
- 컨덕터 판단 — PoC 4: 준비 대기를 ready + iframe load + `RENDER_SETTLE_MS` + 두 rAF로, 프로토타입 모드 배경 읽기를 캡처 시점에 `data-doan-proto-clear`를 잠시 떼고 읽는 방식으로 바꾼다. 근거: 링크 스타일시트가 늦으면 DOMContentLoaded 기준 캡처와 배경 읽기가 틀린다(P2 실측 5건). design의 의도 안의 구현 세부다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| P1 | 작업 1 중 PoC 1 | `.scratch/render-infra/poc1/`, design.md `### PoC 1`과 '타일 나누기'의 `CHECK_TILE` 줄 | — | Opus medium (실제 에이전트 로그인 복제와 멈춤 지점 판단) | 조합표, 축소 기준과 출처 링크, 복제 홈·Keychain 정리 확인 | 통합 |
| P2 | 작업 1 중 PoC 2–5 | `.scratch/render-infra/poc2-5/`, design.md `### PoC 2–5` | — | Opus medium (offscreen 배율, CDP 주입 순서 실험) | 수치와 재현 절차, `lsappinfo front` 전후 | 통합 |
| I | 작업 2–8 | `app/src/main/renderWindow.ts`, `renderRect.ts`, 그 테스트들(`renderWindow.test.ts`, `renderWindow.dom.test.ts`, `renderWindow.pixels.test.ts`, `renderRect.test.ts`), 필요하면 `prototypeScript.ts`·`prototypeFrame.ts`의 export만 | 작업 2–3: 없음 / 작업 4–8: P1, P2 통합 | Opus medium (잠금·CDP 주입 순서·헤드리스, 잘못되면 Export 회귀) | 각 작업의 tasks 확인 항목, `/verify`, 작업 8 `/runtime-test` | 2–3 통합, 4–8 진행 |
| R | I의 `/code-review` | 보고만 | I | Opus medium (동시성·주입 경계 리뷰) | 🔴 0 | 대기 |
| 문서 | 작업 9 | `docs/ARCHITECTURE.md`, `docs/features/render-infra/` 삭제 | I, R | 컨덕터 | tasks 9 확인 항목 | 대기 |

## 파일 겹침과 순서

- P1·P2·I(작업 2–3)는 병렬. P1과 P2는 design.md의 서로 다른 하위 절만 고친다. I는 앱 코드만.
- I 작업 4–8은 P1·P2 통합 뒤. R은 I 뒤. 문서는 맨 끝.
- 실제 Electron 테스트(`renderWindow.pixels.test.ts`)는 부하에 민감하다. P2의 Electron 실험과 I의 pixels 테스트가 겹치면 따로 다시 돌려 확인한다.

## 진행 기록

- Run `run_49e69b374a6b`. P1 `ctx_36988e0c906e`(render-infra-p1), P2 `ctx_49b9665c3c3f`(render-infra-p2), I `ctx_8c281e31c922`(render-infra-i) 시작. 모두 claude/claude-opus-5-5 medium, base `93f20dbaf`.
- P1 완료: 워커 `9a75b30d2` → 통합 `c2e74ad8e`. 9개 조합 중 7개 통과, `CHECK_TILE` 1,932 px. 확인 못 함: 앱 Codex Ask first의 권한 상승 승인 경로(`codex exec`가 approval을 never로 고정).
- P2 완료: 워커 `0cee5d22a` → 통합 `e838b4bbf`(문맥만 달라 cherry가 `+`로 보였다. 내용 diff 동일 확인). PoC 2·3·5 통과, PoC 4로 준비 대기와 배경 읽기 설계를 바꿨다. 남은 것: 첫 cold 실행에서 render_failed 2/4(이후 36회 재현 안 됨), PoC 3은 Fit 재현 창과 비교, PoC 5는 bare Electron.
- I 작업 2–3: 워커 `74fcbca7c`·`b9b86a9c7` → 통합 `260b4478c`·`8ea4ac8af`. 작업 4–8을 follow-up `ctx_dbbf8717471d`로 보냈다. 컨덕터 판단: unmarked/invalid 보고는 설계대로 ready로 그리고 design.md에 한계로 적는다(파일과 live DOM이 다를 때만 생김).
- P1·P2 워커 해제, worktree 삭제(브랜치 `SinhyeokKang/render-infra-p1`·`-p2` 유지). handoff와 PoC 스크립트는 `.scratch/handoffs/`, `.scratch/render-infra/`에 복사.
