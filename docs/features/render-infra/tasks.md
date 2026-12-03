# render-infra — tasks

순서: PoC → 순수 함수 → 셸 → 문서 승격. `── commit ──`은 커밋 경계다.

## 0. PoC (`.scratch/render-infra/`, 커밋하지 않음)

1. design.md 'PoC' 1~4를 돌린다.
   - 확인: 각 항목의 결과와 막힌 조합, 오류 문구를 design.md '미확인'에 적는다. PoC 1에서 막힌 조합이 있으면 멈추고 사용자에게 출력 위치를 묻는다.

── commit (`docs(feature): render-infra PoC results`) ──

## 1. 순수 함수

2. `checkImages`, `checkBackground`, `isPng`, `prototypeRenderViewport`, `renderOptions`의 테스트를 먼저 쓴다(`/tdd`).
   - 확인: `npm --prefix app test`가 새 테스트에서 red로 실패한다.

── commit (`test:`) ──

3. 2의 구현.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.

## 2. 셸

4. `renderTarget`에 확인용 옵션을 더한다: 1× 렌더 창, 배경 응답과 채우기, PNG 인코딩, 이미지 나누기.
   - 확인: 단위 테스트 green. 기존 WebP 테스트와 고정값이 그대로 green.
5. 프로토타입 모드: W×H iframe, 프로토타입 주입, 뷰포트 지정.
   - 확인: 단위 테스트 green. 렌더 창의 생성 인자와 주입 전제를 고정한 테스트 green.
6. `/runtime-test`: 프레임, 요소, 키 큰 프레임(여러 장), 투명 배경 캔버스, 다크 캔버스, 프로토타입 표시 크기와 다른 뷰포트를 실제 앱에서 렌더한다. 다른 앱이 앞에 있을 때 Doan이 앞으로 오지 않는지 본다.
   - 확인: 결과 PNG와 재생 창 Fit 캡처, Export as WebP…를 반으로 줄인 이미지를 나란히 비교한 기록.

── commit (`feat:`) ──

## 3. 마무리

7. `/verify`.
   - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과.
8. ARCHITECTURE §3 'Frame and element WebP rendering'에 확인용 옵션과 프로토타입 모드를 현재 규칙으로 쓴다. PRODUCT는 바꾸지 않는다(상위 design '하위끼리의 약속'). `docs/features/render-infra/`를 지운다.
   - 확인: `grep -n "purpose" docs/ARCHITECTURE.md`가 새 문단을 찾고, `test ! -d docs/features/render-infra`.

── commit (`docs(ARCHITECTURE):`, `docs(feature): remove render-infra`) ──
