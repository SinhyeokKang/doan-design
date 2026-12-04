# 작업 순서와 검증

1. **PoC (커밋 없음, `.scratch/`).** 격리한 앱에서 프로젝트 하나에 캔버스 1000개(폴더 24개)를 두고 폴더를 모두 펼친다. 같은 시나리오를 세 상태에서 잰다: 지금 develop, A(`content-visibility` 시험 적용), B(보이는 행만 그리는 최소 시험 구현). 잴 것: 펼칠 때 long task 최대, 스크롤 중 가장 긴 프레임, DOM 노드 수, renderer 메모리. 펼침 long task를 React 렌더와 레이아웃·스타일로 나눈 CPU 프로파일도 남긴다. A에서는 화면 밖 행으로 키보드 이동, 프로젝트 드래그의 삽입선 위치, 썸네일 가시성을 함께 본다. 측정 스크립트는 `.scratch/perf-many-canvases/`의 것을 다시 쓴다.
   - 검증 — command undecided, needs user confirmation(측정은 AGENTS.md 'Commands'에 없다). 결과 표와 추천 방식, 목표값을 사용자에게 보고하고 확인을 받는다. 확인 전에는 2번으로 넘어가지 않는다.
2. **design.md 확정 커밋.** 고른 방식만 남기고 다른 방식을 지운다. 목표값을 spec.md 완료 조건에 적는다.
   - 검증 — 문서만 바뀐다. 사용자가 고른 방식과 목표값이 spec·design에 있다.
3. **회귀 테스트 커밋.** 순수 함수(`rowOffsets`, B라면 `visibleRange`, `pinnedRows`, `ariaPosition`)와 지금 동작을 고정한다: 키보드 이동 전체, 화면 밖 행으로 이동할 때의 스크롤, Tab 진입점, 열린 메뉴와 드래그 중 행 유지, 드롭 위치(`projectOrder.test.ts`), 보고 있는 캔버스의 대화 목록, 행 상태 표시, 썸네일 가시성. A라면 CSS 규칙을 테스트로 고정한다(`forcedColors.test.ts`처럼 규칙 문자열 확인).
   - 검증 — `npm --prefix app test`에서 새 요구만 실패한다. 지금 동작을 고정한 테스트는 통과한다.
4. **구현 커밋.** 고른 방식을 구현한다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs`.
5. **격리 앱 확인.** `/runtime-test`로 행이 수십 개인 프로젝트와 1000개인 프로젝트를 확인한다. 수십 행에서는 계산된 스타일과 위치가 구현 전과 같은지, 1000행에서는 키보드, Tab, 메뉴, 드래그, 대화 목록, 썸네일, 스크린 리더 이름(CDP 접근성 트리)이 같은지 본다. 1번의 측정 시나리오를 한 번 돌려 목표값과 비교한다.
   - 검증 — `/runtime-test`가 위 항목을 통과하고 실제 상태 보호 검사가 통과한다. 목표값은 한 번 측정으로 판정한다.
6. **문서 승격 커밋.** 사이드바 렌더 방식을 ARCHITECTURE(사이드바 서술)와 `docs/design/shell.md`에 반영하고, 측정 근거는 커밋 메시지에 둔다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs`, `test ! -d docs/features/sidebar-virtualization`.
