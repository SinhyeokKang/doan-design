# prototype-play-render — tasks

하위 1 `render-infra`가 develop에 병합된 뒤 시작한다. 순서: PoC → 순수 함수 → 셸 → 문서 승격. `── commit ──`은 커밋 경계다.

## 0. PoC (`.scratch/prototype-play-render/`, 커밋하지 않음)

1. design.md 'PoC' 1~4를 돌린다.
   - 확인: 결과와 막힌 항목을 design.md '미확인'에 적는다. CDP 입력이 iframe에 닿지 않으면 멈추고 입력 방식을 다시 정한다.

── commit (`docs(feature): prototype-play-render PoC results`) ──

## 1. 순수 함수

2. `parsePlayAction`, `inputPoint`, `parseTargetAnswer`, `playSessions` 상태 전이, `hitLabel`의 테스트를 먼저 쓴다(`/tdd`).
   - 확인: `npm --prefix app test`가 새 테스트에서 red로 실패한다.

── commit (`test:`) ──

3. 2의 구현.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.

## 2. 셸

4. 세션 창 열기와 닫기, 재생 주입, 세대, 수명(한도, 유휴, 목록 변경, 프로세스 중단, 앱 종료).
   - 확인: 단위 테스트 green. 세션 창의 생성 인자와 주입 전제를 고정한 테스트 green.
5. 조작: 선택자 판정, 입력 지점, CDP 입력, `hit`, 링크 이동, 뷰포트 변경. 렌더는 하위 1의 확인용 렌더를 쓴다.
   - 확인: `clicks.json` 케이스를 세션에서 돌린 테스트 green.
6. `/runtime-test`: 실제 앱에서 버튼 클릭 뒤 모달, 입력란 입력과 Enter, 호버 툴팁, 내부 스크롤, 390→768 뷰포트 변경, 링크 두 번 이동을 세션으로 돌리고 단계마다 렌더한다. 다른 앱이 앞에 있을 때 Doan이 앞으로 오지 않는지, 사람의 프로토타입 창이 그대로인지 본다.
   - 확인: 단계별 PNG와 같은 조작을 프로토타입 창에서 한 캡처를 나란히 비교한 기록.

── commit (`feat:`) ──

## 3. 마무리

7. `/verify`.
   - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과.
8. ARCHITECTURE §3에 재생 세션을 현재 규칙으로 쓴다(새 하위 절). PRODUCT는 바꾸지 않는다(상위 design '하위끼리의 약속'). `docs/features/prototype-play-render/`를 지운다.
   - 확인: `grep -n "playSession" docs/ARCHITECTURE.md`가 새 절을 찾고, `test ! -d docs/features/prototype-play-render`.

── commit (`docs(ARCHITECTURE):`, `docs(feature): remove prototype-play-render`) ──
