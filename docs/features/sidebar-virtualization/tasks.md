# 작업 순서와 검증

1. **PoC — 끝남.** 결과와 고른 방식은 design.md 'PoC 결과'에 있다(B + 시계 tick 수정, 사용자 확인).
2. **design.md 확정 커밋 — 끝남.**
3. **변경 전 캡처 (커밋 없음, `.scratch/runtime-test/sidebar-virtualization/`).** 구현 전 develop에서 행이 수십 개인 프로젝트의 표본 행들의 계산된 스타일, `getBoundingClientRect`, 스크린샷, CDP 접근성 트리를 저장한다. 사이드바 폭 220px, 180px, 360px에서 각각 남긴다.
   - 검증 — 캡처 파일이 있다. 8번이 이 파일과 비교한다.
4. **현재 동작 고정 테스트 커밋.** 이미 있는 `ShellSidebar.interaction.test.tsx`(키보드·글자 찾기), `ShellSidebar.test.tsx`(대화 목록, 폴더, 상태 표시), `projectOrder.test.ts`(드롭 위치)에서 빠진 것을 더한다: 화면 밖 행으로 이동할 때의 스크롤 호출, Tab 진입점, 메뉴가 열린 채 행이 사라질 때, 포커스가 든 폴더 닫기, 정렬·파일 변경 중 포커스 행 유지, Option+→/←, 빈 그룹·잠긴 페이지·문제 프로젝트·읽는 중 행·worktree 둘인 프로젝트·프로젝트 하나뿐일 때. jsdom은 레이아웃이 없으므로 실제 스크롤 위치와 보이는 범위는 8번에서만 확인한다.
   - 검증 — `npm --prefix app test`가 develop에서 모두 통과한다.
5. **시계 tick 수정: 테스트 커밋 → 수정 커밋.** `scheduledOf`가 `scheduledAt` 없는 대화에서 `Intl.DateTimeFormat`을 만들지 않는다는 테스트를 먼저 커밋하고(red), `conversationList.ts`를 고친다. 예약된 대화의 slot은 지금과 같다.
   - 검증 — 테스트 커밋에서 `npm --prefix app test`의 새 테스트만 실패하고, 수정 커밋에서 모두 통과한다.
6. **B 새 요구 테스트 커밋.** `rowOffsets`, `visibleRange`, `pinnedRows`, `ariaPosition`을 고정한다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다(함수가 아직 없어 import 단계에서 실패하는 것도 red로 본다).
7. **B 구현 커밋 두 개.** 순수 함수, 그리고 `ShellSidebar`·`useProjectDrag` 연결.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs`가 모두 통과한다.
8. **격리 앱 확인.** `/runtime-test`로 확인한다.
   - 수십 행 프로젝트: 3번 캡처와 비교해 계산된 스타일, 위치, 스크린샷, 접근성 트리가 같다(폭 220/180/360px).
   - 1000행 프로젝트: spec 완료 조건의 사이드바 규칙(키보드, Tab, 메뉴, 드래그와 그 취소, 대화 목록, 상태 표시, 스크린 리더 이름과 위치)이 지금과 같다. 강제 색상(CDP 에뮬레이션), 줌 125%, 창 크기 변경, 빠른 관성 스크롤에서 행이 어긋나거나 빈 영역이 보이지 않는다.
   - PoC 측정 시나리오(design.md 'PoC 결과'의 조건)를 잠금을 푼 화면에서 3회 돌려 목표값과 비교한다. 스크롤 최장 프레임이 50ms를 넘으면 범위를 넓히지 말고 멈춰서 사용자에게 보고한다.
   - 검증 — `/runtime-test`가 위 항목을 통과하고, `app/runtime/`의 실제 상태 보호 검사(전후 비교)가 통과한다.
9. **문서 승격 커밋.** 사이드바 렌더 방식을 ARCHITECTURE(사이드바 서술)에 반영하고, 바뀐 측정값이 있으면 `docs/design/shell.md`에 적는다. 측정 근거는 커밋 메시지에 둔다. 이 디렉터리를 지운다.
   - 검증 — ARCHITECTURE 사이드바 문단을 다시 읽어 B와 맞는지 확인하고, `node .agents/skills/verify/scripts/verify.mjs`가 통과하며, `test ! -d docs/features/sidebar-virtualization`.
