# prototype-play-render — orch

- 원본: [spec](spec.md) · [design](design.md) · [tasks](tasks.md). chain: [chain-261203-1](../chain-261203-1/chain.md) 링크 2.
- 시작 hash: `1d2c941b1`. 통합 브랜치: `feat/prototype-play-render` (이 worktree, lead가 만듦).
- 컨덕터 runtime: Claude Code. 워커·리뷰 워커: Claude 모델만(chain '상시 권한'). 모델 계열 넘기기 없음.
- 시작 확인: `grep -n "createRenderLock" app/src/main/renderWindow.ts` → 494행.

## 결정 기록

- 남은 사용자 결정 없음: 리뷰 결정은 문서에 반영됨(chain '시작 점검', 승인 2026-12-03 인계 기록).
- 컨덕터 판단 — 링크 1에서 바뀐 이름을 따른다: `withRenderLock` → `createRenderLock()`의 `lock.hold(run)`, `createWindowRenderer(lock)`, `captureCheck(session, outer, rect, bounds, background)`와 export된 `RenderSession`, `CHECK_SCALE` 1, `CHECK_TILE` 1,932. index.ts가 `createWindowRenderer(createRenderLock())`로 잠금을 안에서 만들므로 변수로 꺼내 재생 세션에 같은 잠금을 넘긴다. `captureCheck`는 host metrics와 iframe margin을 되돌리지 않으므로 `renderPlay`가 되돌린다(design '세션' 'host 뷰포트'와 같음). 근거: lead 인계, 동작은 문서 그대로.
- 컨덕터 판단 — 세션은 index.ts에 만들어 두기만 하고 소켓에는 연결하지 않는다(하위 3). 앱 종료 때 닫기와 캔버스 목록 변경 알림은 이 링크가 index.ts에 연결한다(spec 완료 조건 10).
- 컨덕터 판단 — PoC(작업 1)와 순수 함수(작업 2–3)를 병렬로 돌린다. 순수 함수는 입력 방식과 무관하다. 작업 4–8은 PoC 통합 뒤 같은 워커에 새 Task로 보낸다.
- 컨덕터 판단 — PoC 1·2는 막히지 않았다. 숨은 offscreen 창에서 host 세션의 CDP 입력은 out-of-process iframe에 닿지 않지만, 같은 좌표를 현재 iframe의 CDP target 세션에 넣으면 실제 입력(`isTrusted: true`)으로 닿고 포커스 에뮬레이션 없이 글자와 Enter가 들어간다. iframe이 (0,0)이라 좌표는 design과 같고, 실제 입력·포커스 없음·가림 판정은 바뀌지 않으므로 입력을 보내는 CDP 세션만 바꾸는 구현 세부로 본다. 근거: design.md '결과' 1·2, 멈춤 지점은 '막힘'에만 걸린다.
- 컨덕터 판단 — `PLAY_SESSION_LIMIT` 2와 `PLAY_IDLE_MS` 5분은 그대로다(세션 하나 약 175–195 MB, design.md '결과' 4).
- 컨덕터 판단 — 작업 2–3에서 워커가 더한 것: `judgeGoto`의 `gone`(캔버스 없음 또는 루트 읽는 중). 세션에서는 캔버스 없음이면 그 요청이 `target_not_found`이고 세션을 닫고(spec 완료 조건 10), 읽는 중이면 `stale`처럼 버린다. 종료 뒤 열기(`quitting`)는 `openPlay`가 `render_failed`로 답한다(design의 거부 목록 안, 소켓 코드는 하위 3). 답 문자열 형식과 열 때 `running: 1`은 워커 안대로 둔다.
- 컨덕터 판단 — 작업 9(ARCHITECTURE 승격, feature 디렉터리 삭제)는 컨덕터가 한다(/orchestrate §5).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| P | 작업 1 (PoC 1–4) | `.scratch/prototype-play-render/`, design.md '결과' | — | Opus medium (숨은 창의 CDP 입력·포커스 실험, 멈춤 지점 판단) | 네 항목 통과/막힘, 재현 절차, 메모리 값, `lsappinfo front` 전후 | 통합 `d419f4cfc` |
| I | 작업 2–8 | `app/src/main/playSession/`, `app/src/main/prototype/windowState.ts`와 테스트, `app/src/main/index.ts`(잠금 변수, 세션 연결), `app/runtime/windows.ts`, 필요하면 `renderWindow.ts`·`prototypeScript.ts`·`prototypeFrame.ts`의 export만 | 작업 2–3: 없음 / 작업 4–8: P 통합 | Opus medium (세션 수명·잠금·CDP 입력·헤드리스, 잘못되면 Export와 사람 창 회귀) | 각 작업의 tasks 확인 항목, `/verify`, 작업 8 `/runtime-test` | 통합 `d646b9e99`..`c6844e144`, 리뷰 대기 |
| R | I의 `/code-review` | 보고만 | I | Opus medium (동시성·격리 경계 리뷰) | 🔴 0 | 1회차 진행(`ctx_b74a726336bd`, worktree `ppr-review`) |
| 문서 | 작업 9 | `docs/ARCHITECTURE.md`, `docs/features/prototype-play-render/` 삭제 | I, R | 컨덕터 | tasks 9 확인 항목 | 대기 |

## 파일 겹침과 순서

- P와 I(작업 2–3)는 병렬. P는 `.scratch/`와 design.md '결과'만, I는 앱 코드만 고친다.
- I 작업 4–8은 P 통합 뒤. R은 I 뒤. 문서는 맨 끝.
- 실제 Electron 테스트(`*.pixels.test.ts`)는 부하에 민감하다. P의 Electron 실험과 I의 pixels 테스트가 겹치면 따로 다시 돌려 확인한다.

## 진행 기록

- P: `ctx_a98eaf232121`(worktree `ppr-poc`) 완료, `f2724f382` → `d419f4cfc`. 증거 사본 `.scratch/handoff-P.md`, `.scratch/prototype-play-render/`.
- I: `ctx_1fd4e1a0596f`(worktree `ppr-impl`) 작업 2–3 완료, `/verify` PASS. 작업 4–8은 후속 Task `ctx_12bf858e6c27`로 보냄, 시작 확인.
- I 작업 4–8 완료(`ctx_12bf858e6c27`): `/verify` PASS, `playSession.pixels` 24/24, 작업 8 프로브에서 사람 창과 단계별 0 px 차이, `lsappinfo front` 동일. 남은 것: 종료 테스트가 부하(load average 60–72)에서 약 30회 중 2회 실패(원인 모름, 리뷰에서 봄). 패키징 앱 안 실행은 창이 떠서 하지 못했다(빌드한 `app/`과 같은 Electron으로 대신함). 뷰포트 변경은 사람 창에 임의 뷰포트가 없어 pixels 테스트로만 확인. 증거 `.scratch/handoff-I2.md`(ppr-impl).
- lead 알림: `renderWindow.pixels.test.ts` 'an element near the bottom of a prototype frame is intersecting during the run's load' flake는 sidebar-project-order 컨덕터가 고친다. 이 브랜치에서 고치지 않고, 실패하면 다시 돌려 PR 본문에 적는다. sidebar PR 머지 뒤 origin/develop을 병합해 받는다.
