# 사이드바 정렬 — tasks

시작 조건: canvas-folders가 develop에 머지됐다(`git ls-tree origin/develop docs/features/canvas-folders`가 비어 있다).

순서: 드래프트 → 순수 함수 → 사이드바 UI → 측정과 실기 확인 → 승격. `[commit]`은 커밋 경계다. `/agent-eval`은 필요 없다(가이드, CLI 출력, `doan check`, 스킬 stub이 바뀌지 않는다).

## T1. 드래프트

- `/design-draft canvas-sort`로 design.md '드래프트 요청'의 프레임을 그린다. 사용자가 앱에서 확정한다.
- 검증: `doan check .doan/canvases/canvas-sort.html --json`이 통과하고, `doan ls --json`의 프레임 id가 `menu`, `name-order`다. 확정한 메뉴 문구와 모양, 부모에게서 받은 정렬의 표시 여부가 design.md에 적혀 있다.
- `[commit]` 드래프트와 design.md

## T2. 순수 함수

- `sortedEntries`(`sortedCanvases` 확장), `effectiveOrder`, `chooseOrder`, `uiState` 정렬 읽기·쓰기(design.md '순수 함수').
- 검증: `npm --prefix app test`에서 표 테스트가 먼저 red를 보이고 나서 green이 된다. 경우:
  - 이름순: #433의 숫자 접두사 이름(`000-010-signin` < `010-050a-members` < `020-010b-products-detail`), `2` < `10`, 대소문자 무시, 같은 이름의 폴더와 캔버스(`inputs/`와 `inputs.html`)는 경로 순서, 공백과 한글 이름, 파일 수정 시각이 바뀌어도 순서 그대로
  - 최근 수정순: canvas-folders의 기본 규칙 그대로(기존 테스트가 그대로 통과)
  - 상속: 그룹만 이름순 → 모든 폴더 이름순, 중간 폴더만 최근 수정순 → 그 아래만 최근 수정순, 부모와 같은 선택 → 저장값 지워짐, 바뀐 폴더 아래 저장값은 그대로
  - ui-state: 모르는 값, 그룹 밖 경로, `.` 세그먼트를 버림, 사라진 폴더 정리, 저장값이 없으면 필드도 없음
- `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T3. 사이드바 UI

- 그룹 머리와 폴더 행의 메뉴 버튼과 우클릭 메뉴, "Sort by" 항목, 저장 경로(`App.tsx`), `styles.css`.
- 검증:
  - DOM 테스트: 메뉴 버튼의 접근성 이름(`<그룹 이름> menu`, `<폴더 이름> menu`), 상태 슬롯 자리 차지와 슬롯 이름 유지, Tab·Enter·Space·Esc, 잠금 중 동작, 정렬을 바꾼 뒤 포커스와 현재 캔버스와 열림 상태가 그대로이고 포커스된 행이 보이는 자리에 있음.
  - `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T4. 측정과 실기 확인

- `/design-sync`: 메뉴 버튼(그룹 머리, 폴더 행)과 열린 메뉴를 드래프트와 computed style로 맞추고 `docs/design/shell.md`('Sidebar')에 적는다. 정렬을 바꾸지 않은 사이드바의 측정값이 전과 같다.
- `/runtime-test`(격리된 실제 앱):
  - #433처럼 숫자 접두사 이름의 캔버스가 많은 프로젝트에서 Design system을 이름순으로 바꾸면 그 아래 폴더도 이름순이 되고, 한 폴더만 최근 수정순으로 따로 정할 수 있다.
  - 셸에서 캔버스를 고쳐도 이름순 폴더의 순서가 그대로다.
  - 재시작 뒤 정렬이 남는다. 시작 복원 중 다른 곳으로 이동한 뒤에도 남는다(postmortem 2026-11-26).
  - 다크 모드와 에뮬레이션한 forced colors에서 메뉴 버튼과 적용 중 표시가 보인다.
  - 검증: 항목마다 기대값, 관측값, 스크린샷이 `.scratch/`에 있다. 확인하지 못한 항목은 T5에서 BACKLOG에 적는다.
- `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.
- `[commit]` `docs(design): …`, 필요하면 `fix:`·`test:`

## T5. 승격과 정리

- PRODUCT §5 item 1: 폴더별 정렬, 상속, 그룹 머리와 폴더 행의 메뉴(design.md '형식, 규약, 결정에 미치는 영향').
- ARCHITECTURE §7 ui-state의 정렬 저장값.
- BACKLOG: T4에서 확인하지 못한 항목.
- PR 본문에 `Closes #433`.
- `docs/features/canvas-sort/`를 지운다.
- `[commit]` 문서마다: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`, `docs(feature): remove canvas-sort after promotion`
