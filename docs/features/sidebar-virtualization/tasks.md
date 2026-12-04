# 작업 순서와 검증

1. **PoC (커밋 없음, `.scratch/`).** 측정 조건은 spec 완료 조건과 같다: 프로젝트 3개 × 캔버스 1000개(폴더 24개), 캔버스마다 대화 1개, 폴더 전부 펼침, 3회 중앙값. `.scratch/perf-many-canvases/`의 생성·측정 스크립트를 다시 쓰고, 측정 전에 설치된 Doan이 꺼져 있는지 확인한다(켜져 있으면 실제 상태 보호 검사가 실패한다). 창은 보이게 띄운다(숨긴 창의 프레임 시간은 믿지 않는다).
   - 순서: develop 기준 → A → C → A+C. 이 중 목표(스크롤 최장 프레임 50ms 이하, 펼침 long task 200ms 이하)를 채운 것이 있으면 B는 재지 않는다. 없을 때만 B의 최소 시험 구현을 잰다.
   - 잴 것: 펼칠 때 long task 최대, 스크롤 중 가장 긴 프레임, DOM 노드 수. 펼침 long task를 React 렌더, 레이아웃, style recalc로 나눈 CPU 프로파일을 남긴다.
   - A에서는 design.md의 위험(페인트 잘림, rect 추정치와 드롭 위치, 접근성 트리, style recalc)을 CDP로 확인한다.
   - 판정 규칙: 목표를 채운 방식 중 가장 작은 변경을 고른다(A < C < A+C < B). 결과 표와 고른 방식을 사용자에게 보고하고 확인을 받는다. 확인 전에는 2번으로 넘어가지 않는다.
   - 검증 — command undecided, needs user confirmation(측정은 AGENTS.md 'Commands'에 없다). 위 판정 규칙과 사용자 확인으로 판정한다.
2. **design.md 확정 커밋.** 고른 방식만 남기고 다른 방식을 지운다. PoC 결과 표와 고른 이유는 커밋 메시지에 둔다.
   - 검증 — 문서만 바뀐다. 고른 방식이 spec·design에 있다.
3. **변경 전 캡처 (커밋 없음, `.scratch/runtime-test/sidebar-virtualization/`).** 구현 전 develop에서 행이 수십 개인 프로젝트의 표본 행들의 계산된 스타일, `getBoundingClientRect`, 스크린샷, CDP 접근성 트리를 저장한다. 사이드바 폭 220px, 180px, 360px에서 각각 남긴다.
   - 검증 — 캡처 파일이 있다. 5번이 이 파일과 비교한다.
4. **현재 동작 고정 테스트 커밋.** 이미 있는 `ShellSidebar.interaction.test.tsx`(키보드·글자 찾기), `ShellSidebar.test.tsx`(대화 목록, 폴더, 상태 표시), `projectOrder.test.ts`(드롭 위치)에서 빠진 것을 더한다: 화면 밖 행으로 이동할 때의 스크롤 호출, Tab 진입점, 메뉴가 열린 채 행이 사라질 때, 포커스가 든 폴더 닫기, 정렬·파일 변경 중 포커스 행 유지, Option+→/←, 빈 그룹·잠긴 페이지·문제 프로젝트·읽는 중 행·worktree 둘인 프로젝트·프로젝트 하나뿐일 때. jsdom은 레이아웃이 없으므로 실제 스크롤 위치와 보이는 범위는 5번에서만 확인한다.
   - 검증 — `npm --prefix app test`가 develop에서 모두 통과한다.
5. **새 요구 테스트 커밋.** 고른 방식의 순수 함수(C의 `rowActive`, B의 `rowOffsets`·`visibleRange`·`pinnedRows`·`ariaPosition`)를 고정한다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다(함수가 아직 없어 import 단계에서 실패하는 것도 red로 본다).
6. **구현 커밋.** 고른 방식을 구현한다. B라면 순수 함수와 `ShellSidebar` 연결을 커밋 두 개로 나눈다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs`가 모두 통과한다.
7. **격리 앱 확인.** `/runtime-test`로 확인한다.
   - 수십 행 프로젝트: 3번 캡처와 비교해 계산된 스타일, 위치, 스크린샷, 접근성 트리가 같다(폭 220/180/360px).
   - 1000행 프로젝트: spec 완료 조건의 사이드바 규칙(키보드, Tab, 메뉴, 드래그와 그 취소, 대화 목록, 상태 표시, 스크린 리더 이름과 위치)이 지금과 같다. 강제 색상(CDP 에뮬레이션), 줌 125%, 창 크기 변경에서 행이 어긋나지 않는다.
   - 1번의 측정 시나리오를 한 번 돌려 목표값과 비교한다.
   - 검증 — `/runtime-test`가 위 항목을 통과하고, `app/runtime/`의 실제 상태 보호 검사(전후 비교)가 통과한다.
8. **문서 승격 커밋.** 사이드바 렌더 방식을 ARCHITECTURE(사이드바 서술)에 반영하고, 바뀐 측정값이 있으면 `docs/design/shell.md`에 적는다. 측정 근거는 커밋 메시지에 둔다. 이 디렉터리를 지운다.
   - 검증 — ARCHITECTURE 사이드바 문단을 다시 읽어 고른 방식과 맞는지 확인하고, `node .agents/skills/verify/scripts/verify.mjs`가 통과하며, `test ! -d docs/features/sidebar-virtualization`.
