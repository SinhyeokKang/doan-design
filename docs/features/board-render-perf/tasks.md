# board-render-perf — tasks

## 커밋 1: B. `drawnAt` 재스타일 거르기 (릴리스 차단, 먼저)
1. `/tdd`: real DOM 회귀 — 시트 채택 횟수(상자 밖 0회), 대상 불변, 넘친 자손. 확인: `npm --prefix app test` 새 테스트 red.
2. `/implement` + `node app/scripts/viewerInspect.mjs`. 확인: `npm --prefix app test` green, `node app/scripts/viewerInspect.mjs --check` 통과.
3. 전후 측정 `perf.mjs hover,select`(CPU×1, ×4), `/postmortem`(#565 성능 회귀). 확인: 캔버스 스타일 재계산이 전의 10% 이하.

## 커밋 2: A. 리로드 이중 버퍼
4. `/tdd`: `canvasView.test.ts`에 `heightSettled`, `CanvasController.test.ts`에 리로드 중 옛 iframe 유지·inert·확정 layout에서 제거·타임아웃에서 제거·fresh 로드에서 즉시 제거·연속 리로드에서 처음 것 유지. 확인: 새 테스트 red.
5. `/implement`. 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` green.
6. `/runtime-test`: 리로드 시나리오 screencast(메뉴·쓰기·쓰기 4연속·에셋, CPU×1/×4), 화면 밖 iframe 리로드(POSTMORTEM 2026-10-26), 100vh 캔버스 링크 이동(2026-10-22), 리로드 중 호버·클릭·휠이 옛 문서에 닿지 않음. 확인: 빈 프레임 0, 높이 정상, 옛 문서 입력 0.

## 조사: C
7. 시점 점프 공백 완화책 프로토타입(`.scratch`). 효과가 있으면 리드에 새 항목 제안, 없으면 BACKLOG 기록(마지막 문서 작업에 포함).

## 마무리
8. `/code-review` → `/refactor` → `/verify`.
9. 문서: ARCHITECTURE §3 'Canvas view'에 리로드 중 옛 iframe 유지 규칙(inert, 제거 시점), §3 'Selection'에 `drawnAt` 상자 확인을 현재 규칙으로 적고, 필요하면 BACKLOG에 C 한계를 남긴 뒤 `docs/features/board-render-perf/`를 지운다. 확인: `node .agents/skills/verify/scripts/verify.mjs` green.
