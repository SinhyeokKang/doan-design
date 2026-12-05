# 작업 순서와 검증

각 커밋은 자기 검증을 통과해야 한다. 테스트는 그것을 통과시키는 구현과 같은 커밋에 두고, red는 커밋 전에 로컬에서 확인해 PR에 적는다.

0. **draft (feature-review 뒤, `/design-draft`).** design.md 'draft'의 세 frame을 그리고 사용자가 앱에서 확인한다. 확인 결과(아이콘 포함)를 design.md에 적는다.
   - 검증 — `doan check --json`에 이 canvas의 error가 없고, `doan ls --json`의 frame id가 요청과 같다.
1. **순수 함수 커밋.** `collapseTargets`, `canCollapseAll`, `isCollapseShortcut`, `menuState`의 "Collapse All Projects" 활성. 테스트: 불러온 프로젝트 제외, 폴더 무시, 모두 접혔을 때 빈 목록, ⌥L·⌘⌥L·⇧⌥L·입력란 포커스 판정, Settings·잠금에서 메뉴 꺼짐, 사이드바 숨김에서 켜짐.
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck` 통과.
2. **메뉴와 명령 커밋.** View 메뉴 항목(`registerAccelerator: false`, ⌥L 표시)과 렌더러 명령 연결, 렌더러의 ⌥L keydown 처리. 테스트: 메뉴 항목 라벨·활성·단축키 표시, 명령이 전체 접기를 부른다, 입력란 포커스 중 ⌥L이 접지 않는다.
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck` 통과.
3. **사이드바 UI 커밋.** heading 줄의 두 버튼, 표시 조건, 포커스 이동, tooltip, `aria-disabled`, 드래그 중 hover 상태. 테스트(`ShellSidebar.test.tsx`·`.interaction.test.tsx` 패턴): 버튼 표시·숨김, 누르면 대상만 접힘, 포커스가 "+"로 이동, "+"가 Add Projects를 연다, 잠금에서 꺼짐.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.
4. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 프로젝트 세 개(하나 불러옴, 둘 펼침, 하나에 펼친 폴더)에서 버튼·⌥L·View 메뉴로 접고, composer와 검색란에서 ⌥L이 "¬"로 입력되는지, 재시작 뒤 접힘이 남는지, "+"가 Add Projects를 여는지, 사이드바 숨김에서 ⌥L이 동작하는지 확인한다.
   - 검증 — 위 항목 통과와 `app/runtime/real-state.ts` 전후 비교 통과. 결과를 PR에 적는다.
5. **`/design-sync`.** draft와 구현의 heading 줄을 비교해 맞추고 `docs/design/shell.md`에 측정값을 적는다.
   - 검증 — `/design-sync`의 리뷰 통과.
6. **문서 승격 커밋.** PRODUCT §5 item 1의 접기 규칙(전체 접기와 불러온 프로젝트 예외), View 메뉴와 단축키 목록(⌥L, 입력란에서 동작 안 함)을 영문 현재 규칙으로 고친다. ARCHITECTURE에는 메뉴 단축키를 등록하지 않고 렌더러가 처리하는 이유를 한 줄 적는다(입력란의 ⌥ 문자 보호). draft를 `01-shell/`로 옮기고 `doan ls`·`doan check`로 확인한다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/sidebar-projects-actions`.
