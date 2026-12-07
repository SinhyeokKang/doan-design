# board-render-perf — tasks

## 커밋 1: A. 리로드 이중 버퍼
1. `/tdd`: `canvasView.test.ts`에 `heightSettled`(확정, viewport 불일치, `MAX_HEIGHT` 초과 높이, 0×0 layout). `CanvasController.test.ts`에: 리로드 중 옛 iframe 유지·`inert`·새 iframe `inert`, `this.frame`은 새 노드이고 메시지는 그 노드에서만 받음, 확정 layout에서 교체, 첫 layout 뒤 상한에서 교체, 첫 layout 타임아웃(failed)에서 제거, fresh 로드·다른 캔버스 열기에서 즉시 제거, failed 뒤 리로드는 `outgoing` 없음, 리로드 3연속에서 처음 것만 남고 중간 iframe 누수 없음, `dropFrame` 뒤 iframe 0개, `outgoing` 동안 여백 클릭이 선택을 지우지 않음, pick·Capture area·Space 손 도구 중 리로드. 확인: `npm --prefix app test` 새 테스트 red.
2. `/implement`. 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` green.
3. `/runtime-test`: 리로드 시나리오 screencast(메뉴·쓰기·쓰기 4연속·에셋, CPU×1/×4), 화면 밖 iframe 리로드(POSTMORTEM 2026-10-26), 100vh 캔버스 링크 이동(2026-10-22), 리로드 중 두 문서가 받은 pointer·wheel 이벤트 0과 휠의 보드 팬, 투명 배경 캔버스의 겹침. 확인: 명령 미정 — `/runtime-test`의 격리 프로브(`.scratch/board-perf/probe/scenarios.mjs`)가 대신한다. 기준: 마젠타 0.5% 초과 프레임 0, 150 px 접힘 0, 이벤트 0.

## 마무리
4. `/code-review` → `/refactor` → (`/postmortem` 해당 시) → `/verify`(커밋 전).
5. 문서: PRODUCT §5 item 2 'Canvas view'에 리로드 동안 옛 캔버스가 입력을 받지 않은 채 보이다가 새 캔버스로 바뀐다는 문장, ARCHITECTURE §3 'Canvas view'에 교체 규칙(`outgoing`, `inert`, 교체 시점과 상한)을 현재 규칙으로 적는다. BACKLOG에 C(시점 점프 1프레임 공백)와, 보였다면 투명 캔버스 겹침을 남긴다. `docs/features/board-render-perf/`를 지운다. 확인: `node .agents/skills/verify/scripts/verify.mjs` green.
