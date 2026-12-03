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

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| P1 | 작업 1 중 PoC 1 | `.scratch/render-infra/poc1/`, design.md `### PoC 1`과 '타일 나누기'의 `CHECK_TILE` 줄 | — | Opus medium (실제 에이전트 로그인 복제와 멈춤 지점 판단) | 조합표, 축소 기준과 출처 링크, 복제 홈·Keychain 정리 확인 | 대기 |
| P2 | 작업 1 중 PoC 2–5 | `.scratch/render-infra/poc2-5/`, design.md `### PoC 2–5` | — | Opus medium (offscreen 배율, CDP 주입 순서 실험) | 수치와 재현 절차, `lsappinfo front` 전후 | 대기 |
| I | 작업 2–8 | `app/src/main/renderWindow.ts`, `renderRect.ts`, 그 테스트들(`renderWindow.test.ts`, `renderWindow.dom.test.ts`, `renderWindow.pixels.test.ts`, `renderRect.test.ts`), 필요하면 `prototypeScript.ts`·`prototypeFrame.ts`의 export만 | 작업 2–3: 없음 / 작업 4–8: P1, P2 통합 | Opus medium (잠금·CDP 주입 순서·헤드리스, 잘못되면 Export 회귀) | 각 작업의 tasks 확인 항목, `/verify`, 작업 8 `/runtime-test` | 대기 |
| R | I의 `/code-review` | 보고만 | I | Opus medium (동시성·주입 경계 리뷰) | 🔴 0 | 대기 |
| 문서 | 작업 9 | `docs/ARCHITECTURE.md`, `docs/features/render-infra/` 삭제 | I, R | 컨덕터 | tasks 9 확인 항목 | 대기 |

## 파일 겹침과 순서

- P1·P2·I(작업 2–3)는 병렬. P1과 P2는 design.md의 서로 다른 하위 절만 고친다. I는 앱 코드만.
- I 작업 4–8은 P1·P2 통합 뒤. R은 I 뒤. 문서는 맨 끝.
- 실제 Electron 테스트(`renderWindow.pixels.test.ts`)는 부하에 민감하다. P2의 Electron 실험과 I의 pixels 테스트가 겹치면 따로 다시 돌려 확인한다.

## 진행 기록

- (채움)
