# render-infra — tasks

`/chain`의 링크로 `/orchestrate`가 돌린다. 순서: PoC → 순수 함수 → 셸(확인용 렌더) → 셸(프로토타입 모드) → 문서 승격. 형식 변경이 없어 스키마·fixture 단계는 없다. `── commit ──`은 커밋 경계다. 코드 커밋 앞에는 `/verify`를 돌린다(AGENTS.md: 문서 커밋만 예외).

## 0. PoC (`.scratch/render-infra/`, 커밋하지 않음)

1. design.md 'PoC' 1~5를 돌리고 '결과'에 재현 절차와 함께 적는다. 타일 한도 `CHECK_TILE`의 값과 출처를 design.md '타일 나누기'에 적는다.
   - 확인: design.md '결과'에 PoC 1의 조합표(통과/막힘)와 2~5의 수치가 있다. 로그인 복제본과 임시 Keychain 항목이 남아 있지 않다. 막힌 조합이 있으면 여기서 멈추고 사용자에게 출력 위치를 묻는다. 위치가 바뀌면 `/feature render-infra`로 spec과 design을 다시 쓴다.

── commit (`docs(feature): render-infra PoC results`) ──

## 1. 순수 함수

2. `checkTiles`, `checkBackgroundAnswer`, `prototypeRenderViewport`(`renderRect.test.ts`), `isPng`, `prototypeReport`(`renderWindow.test.ts`)의 테스트를 먼저 쓴다(`/tdd`). design '순수 함수'의 경계를 모두 케이스로 쓴다. 함수는 빈 껍데기(`throw new Error("todo")`)로 먼저 두어 import 오류가 아니라 기대값 불일치로 실패하게 한다.
   - 확인: `npm --prefix app test -- renderRect renderWindow.test`에서 새 케이스가 모두 기대값 불일치로 red이고, 기존 케이스는 green이다.

── commit (`test:`) ──

3. 2의 구현.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.

## 2. 셸: 확인용 렌더

4. 테스트 먼저: `renderWindow.pixels.test.ts`(실제 Electron에서 번들한 렌더러를 돌리는 기존 테스트)에 `renderCheck` 케이스를 더한다. 프레임과 요소, 배율 1의 PNG 크기, 투명 배경 캔버스의 흰색 채움, 다크 캔버스(oklch 배경)의 배경색 채움, 캔버스 밖으로 나간 그림자 부분의 채움, 타일 한도 경계(정확히, +1 가로, +1 세로), 8,191 px의 `target_too_large`, 빈 대상 `target_empty`, 없는 대상 `target_not_found`, 목록에 없는 캔버스 `canvas_not_found`, 스크립트가 멈춘 캔버스의 30 s `render_failed`와 창 정리와 잠금 해제, `render`와 `renderCheck`를 동시에 불렀을 때 뒤의 것이 `busy`이고 앞의 결과가 바이트 그대로인 것, 렌더 전후로 포커스 창과 앱 활성 상태가 같은 것.
   - 확인: `npm --prefix app test -- renderWindow.pixels`에서 새 케이스가 red(함수 없음이 아닌 기대값 불일치).
5. 구현: 배율 인자, `withRenderLock`, `READ_BACKGROUND`, `captureCheck`(채우기, 타일, PNG), `renderCheck`.
   - 확인: `npm --prefix app test`(기존 `renderWindow.test.ts`, `renderWindow.dom.test.ts`, `renderWindow.pixels.test.ts` 포함) 통과, typecheck와 lint 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`test:`, `feat:`) ──

## 3. 셸: 프로토타입 모드

6. 테스트 먼저: `renderWindow.pixels.test.ts`에 프로토타입 케이스를 더한다. 고정 헤더 프레임이 W×H에서 `--doan-viewport-height`를 받는 것, 표시와 다른 W(390 → 768)에서 `innerWidth`와 미디어 쿼리가 W를 따르는 것, 프레임 밖이 숨겨지는 것, H가 타일 한도를 넘을 때 타일로 나뉘는 것, 늦게 나타나는 프레임(1.5 s 뒤 생성)을 기다리는 것, 스크립트가 만든 프레임이 아니라 없는 프레임은 `target_not_found`, form 제출로 다른 URL로 가려는 시도가 막히는 것, 주입 전제(setAutoAttach → Page.enable → addScript → runIfWaitingForDebugger 순서)를 지키지 않으면 실패하는 것.
   - 확인: `npm --prefix app test -- renderWindow.pixels`에서 새 케이스가 red.
7. 구현: 프로토타입 job 분기(높이 맞추기와 숨김 생략), 주입, 게이트, 준비 대기, 배경 읽기 시점.
   - 확인: `npm --prefix app test`, typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.
8. `/runtime-test`: 위 테스트와 같은 캔버스로 패키징한 앱의 Export as WebP…가 바이트 그대로인지, 프로토타입 창 Fit 캡처와 프로토타입 모드 결과의 고정 헤더 위치 차이가 1 px 이하인지, 다른 앱이 앞에 있을 때 렌더 전후 `lsappinfo front`가 같은지 본다(PoC 5와 같은 방법으로 회귀 확인). 에이전트 로그인은 쓰지 않는다.
   - 확인: 수치와 스크린샷 경로를 `.scratch/runtime-test/render-infra/`에 남기고 PR 본문에 적는다.

── commit (`test:`, `feat:`) ──

## 4. 마무리

9. ARCHITECTURE §3 'Frame and element WebP rendering'에 `renderCheck`(배율, 배경, 타일, 잠금과 캡처 분리)와 프로토타입 모드를 현재 규칙으로 쓴다. PRODUCT와 BACKLOG는 바꾸지 않는다(하위 3이 승격한다). `docs/features/render-infra/`를 지운다.
   - 확인: `grep -n "renderCheck" docs/ARCHITECTURE.md`가 새 문단을 찾고, `git diff --stat origin/develop -- docs/PRODUCT.md`가 비어 있고, `test ! -d docs/features/render-infra`.

── commit (`docs(ARCHITECTURE):`, `docs(feature): remove render-infra`) ──
