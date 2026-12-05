# 작업 순서와 검증

각 커밋은 자기 검증을 통과해야 한다. typecheck는 `*.test.ts(x)`도 검사하므로 테스트는 그것을 통과시키는 구현과 같은 커밋에 두고, red는 커밋 전에 로컬에서 확인해 PR에 적는다.

0. **draft (`/design-draft`, `/tdd` 전) — 완료(2026-12-05 사용자 확인, `.doan/canvases/00-upcoming/sidebar-projects-actions.html`).** design.md 'draft'의 네 frame을 그린다. clarify preset을 읽고 문구를 정한다. 작성자가 아닌 리뷰어가 출시 코드·`docs/DESIGN.md`·이 문서 기준으로 검토해 통과한 뒤 사용자가 앱에서 확인한다. 확인 결과(아이콘 포함)를 design.md에 적는다.
   - 검증 — 독립 리뷰 통과, 사용자 확인, `doan check --json`에 이 canvas의 error 없음, `doan ls --json`의 frame id가 요청과 같다.
1. **순수 함수 커밋.** `collapseTargets`, `isCollapseShortcut`, `menuState`의 "Collapse All Projects" 활성. 테스트:
   - 남길 경로와 대상: 캔버스 화면은 열린 캔버스까지의 경로(프로젝트·group·폴더 체인)만 남기고 같은 프로젝트의 다른 group·폴더도 접는다(비-main worktree를 불러온 묶음 포함). Overview는 불러온 프로젝트 행만 남기고 그 안을 접는다. Home·Add Projects·Project Settings는 모두 접는다. 문제·Missing·읽는 중 프로젝트 제외. 남길 경로 밖이 모두 접혔으면 빈 목록.
   - ⌥L: ⌥L만 참, ⌘⌥L·⇧⌥L·⌃⌥L 거짓, 편집 가능한 대상·IME 조합(`isComposing`, `keyCode 229`)·`defaultPrevented`·열린 overlay·modal·first run·Settings 페이지에서 거짓, `repeat` 참.
   - 메뉴: 대상 없음·Settings 페이지·modal·first run·`prototypeFocused`에서 꺼짐, 캔버스·Project Settings·사이드바 숨김·페이지 잠금에서 켜짐.
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
2. **App과 메뉴 커밋.** App의 전체 접기 실행(`touchFold` 포함, 불러온 프로젝트는 `collapsed` 경로), ⌥L keydown(`preventDefault`), 메뉴 명령(`MenuCommand`, `menuCommand()` `to`), 메뉴 입력 `collapsible`(`MenuInputs`, `MENU_FLAGS`, 같음 비교, App effect deps), View 메뉴 항목(Hide Sidebar 바로 아래, 단축키 없음), 드래그 중 취소 후 접기. 테스트: `App.test.ts`의 `menuCommand`, `index.test.ts`의 View 서브메뉴 단언과 `menu:state` 검증, 복원 전에 온 접기가 덮이지 않음, 사이드바 숨김에서 접기.
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
3. **사이드바 UI 커밋.** heading wrapper와 두 버튼, 표시 조건, tooltip(kbd chip), 잠금 이유, 포커스 이동("+"로, 접힌 프로젝트 행으로), status 알림, Tab 순서. 테스트(`ShellSidebar.test.tsx`·`.interaction.test.tsx` 패턴): 버튼 표시·숨김, 누르면 대상만 접힘, 포커스 이동 두 경우, 열린 행 메뉴 닫힘, "+"가 `openAddProjects`를 부름, 잠금에서 "+"만 꺼지고 이유가 연결됨, Settings 사이드바 heading이 그대로임.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.
4. **`/design-sync`.** draft와 구현의 heading 줄을 비교해 맞추고 `docs/design/shell.md`에 측정값을 적는다(heading 24px, 첫 블록 4px 유지 확인). 회귀 테스트가 생기면 이 커밋에 둔다.
   - 검증 — `/design-sync` 리뷰 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과.
5. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 프로젝트 넷(하나 불러옴, 둘 펼침, 하나 문제 행, 하나에 펼친 폴더, 비-main worktree 묶음 포함)에서 확인한다. 메뉴는 `app/runtime/windows.ts`의 `clickMenu`로 누른다.
   - 캔버스에서 버튼·⌥L·View 메뉴로 접으면 열린 캔버스까지의 경로만 남고 다른 폴더·group·프로젝트가 접힌다. Overview에서는 불러온 프로젝트 행만 남는다. Home에서는 모든 깊이가 접힌다. 재시작 뒤 접힘이 남는다.
   - Add Projects에서 "+"와 메뉴, Settings에서 메뉴 꺼짐, 페이지 잠금에서 접기 동작과 "+" 꺼짐.
   - 드래그 중 heading 버튼의 hover 잔상 없음, 드래그 중 ⌥L이 드래그를 취소하고 접음.
   - 키보드만으로 Tab → 버튼 → Enter, 포커스 이동, VoiceOver 없이 status 텍스트 확인.
   - 캔버스 iframe 포커스와 프로토타입 창 포커스에서 ⌥L이 동작하지 않음(한계 확인).
   - composer와 검색란에서 ⌥L이 "¬"로 들어가고 접히지 않음, 한국어 IME 조합 중 ⌥L: Playwright 합성 키로는 증명할 수 없으므로 포그라운드 native 입력(computer-use)으로 확인하고, 못 하면 미검증으로 보고한다.
   - 검증 — 위 항목 통과와 `app/runtime/real-state.ts` 전후 비교 통과. 결과를 PR에 적는다.
6. **문서 승격 커밋.** design.md '관례·결정 영향'대로 PRODUCT·ARCHITECTURE를 영문 현재 규칙으로 고친다(문서마다 커밋, 날짜·결정자 없이). design.md '한계'의 항목은 PRODUCT(제품 동작)나 BACKLOG(미결)로 옮긴다. draft를 `01-shell/`로 옮긴다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `doan ls --json`에서 옮긴 canvas·frame id 유지, `doan check --json`에 error 없음, `test ! -d docs/features/sidebar-projects-actions`.
