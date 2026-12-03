# sidebar-project-order — tasks

드래프트(0)는 lead가 develop에서 `/design-draft`로 먼저 그리고 사용자 확정을 받는다. 1~4는 사용자가 `/deliver bypass`로 돌린다. bypass는 문서의 단계를 한 번에 하나씩 돌리므로, 단계 1~4를 한 PR에 담을지 단계마다 나눌지는 시작할 때 정한다. 형식 변경이 없어 스키마·fixture 단계는 없다. `── commit ──`은 커밋 경계이고, 코드 커밋 앞에는 `/verify`를 돌린다.

## 0. 드래프트 (lead, develop)

1. `/design-draft sidebar-project-order`: 드래그 중 사이드바(흐린 블록, 고스트, 삽입선), 펼친 프로젝트 사이와 첫·끝 자리의 삽입선 위치, 프로젝트 메뉴의 Move Up / Move Down 위치와 separator, 메뉴로 옮긴 뒤 flash를 그린다. 사람이 앱에서 확인한다.
   - 확인: `doan check .doan/canvases/sidebar-project-order.html`이 통과하고, 사용자가 확정했다고 말했고, design.md에 확정 기록(커밋과 정한 값)이 있다.

── commit (`docs(design): draw the sidebar project order draft`, `docs(feature): record the sidebar project order draft`) ──

## 0.5 PoC: 사이드바 위 고스트 블러 (`.scratch/sidebar-project-order/`, 커밋하지 않음)

2. 격리한 앱(AGENTS.md 'Commands'의 dev 실행과 임시 HOME·userData)에서 사이드바 열 위에 드래프트의 고스트 CSS(반투명 채움 + `backdrop-filter: blur(var(--blur-sm))`)를 가진 요소를 띄우고, 아래 행 글자가 흐려지는지 스크린샷으로 본다. 고스트를 사이드바 안에 둔 경우와 창 루트의 고정 레이어에 둔 경우를 모두 본다.
   - 확인: design.md '드래그 표시'에 두 경우의 결과(흐려짐/선명함)와 스크린샷 경로가 있다. 둘 다 안 되면 불투명 행 채움 + 0.8로 정하고 그렇게 적는다(사용자 결정된 대체안). 그 뒤 드래프트 고스트를 결과에 맞게 `--revise`한다.

## 1. 순수 함수

3. 테스트를 먼저 쓴다(`/tdd`). 모두 `app/src/renderer/projectOrder.test.ts`에, `acceptOrder`만 `app/src/main/folders.test.ts`에 둔다.
   - `moveProject`: 맨 앞·맨 뒤·제자리, 숨은 자동 등록 루트가 섞인 카드, `reconcileProjects`가 뺀 숨은 루트가 함께 옮겨짐, 루트가 흩어진 카드, 전부 숨은 카드가 사이에 있을 때 보이는 한 칸 이동, 다른 카드의 상대 순서 유지.
   - `projectDropSlot`: 블록 위·아래 절반, 펼친 큰 블록의 보이는 경계만, 둘 다 안 보이면 `null`, 첫 블록 위(Search·Home 행·제목 위 포함)와 마지막 블록 아래 여백, 제자리 `null`, 사이드바 열 밖 `null`, 블록 하나.
   - `projectDrag`: 4 px 문턱 미만은 클릭, 문턱 넘은 뒤 제자리 드롭과 취소에서 click 억제, 컨트롤 위·우클릭·메뉴 열림에서 시작 안 함, Escape, `lostpointercapture`, blur, 다음 press, `buttons & 1 === 0` move, ⌘B, 잠금 시작, 프로젝트 집합 변경·끄는 프로젝트 사라짐에서 취소, 레이아웃만 바뀌면 유지, 프로젝트 하나·잠금·카드 구성 미정에서 시작 안 함.
   - `cardsSettled`: 읽는 중이고 `lastCommon` 없는 루트가 있으면 거짓.
   - `acceptOrder`: 같은 집합, 빠진 루트, 남는 루트, 중복.
   - 확인: `npm --prefix app test -- projectOrder folders`에서 새 케이스가 모두 기대값 불일치로 red.

── commit (`test:`) ──

4. 3의 구현.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`feat:`) ──

## 2. 셸: main과 저장

5. 테스트 먼저: `app/src/main/shell.test.ts`에 순서 변경 케이스. 받아들이면 `onChange`가 새 순서로 오고 `folders.json`이 그 순서, 집합이 다르면 거부하고 Map과 watcher가 그대로, 쓰기 실패 시 `folders:save-failed`와 메모리 순서 유지, Retry가 바뀐 순서를 씀, 순서를 바꾼 뒤에도 숨은 루트의 자동 등록 표시(`auto-folders.json`)가 남음. IPC 검증(`index.ts` handle의 배열·문자열·중복 검사, `senderAllowed.ts` `mainOnly`)은 해당 테스트 파일에 케이스를 더한다.
   - 확인: `npm --prefix app test -- shell senderAllowed`에서 새 케이스가 red.
6. 구현: shell 메서드(`acceptOrder` → `reorder` → `onChange` → `store.replace`), IPC 채널, `senderAllowed.ts`, preload. `onChange`에 순서만 바뀐 목록이 올 때 `folderRefreshes`·썸네일·프로토타입에 부작용이 없는지 확인한다.
   - 확인: 4와 같은 명령 통과.

── commit (`test:`, `feat:`) ──

## 3. UI

7. 테스트 먼저(jsdom): `app/src/renderer/ShellSidebar.interaction.test.tsx` 또는 `App.sidebarGroups.test.tsx`에 다음을 더한다.
   - 드래그로 순서가 바뀜(main push 뒤 반영), 거부되면 그대로.
   - Home composer 선택기 목록 순서와 `defaultProject` 마지막 대안이 따라감, 이미 보이는 선택은 유지, Quick Open 빈 검색 프로젝트 순서.
   - 4 px 미만은 `toggleProject`, 4 px 넘긴 뒤 제자리 드롭은 클릭 없음, 사이드바 밖 드롭은 취소.
   - Escape가 드래그만 취소하고 Add Projects·Project Settings를 떠나지 않음.
   - chevron·worktree switch·메뉴 버튼 위에서 시작 안 함, 드래그 중 우클릭이 메뉴를 열지 않음.
   - Move Up / Move Down: 행 메뉴 버튼과 우클릭 두 경로, 맨 위·맨 아래·하나·잠금·카드 미정에서 비활성, 옮긴 뒤 메뉴 버튼 포커스, status 알림 문장, flash.
   - 옮긴 뒤 ↑↓ 탐색이 새 순서, 드래그 뒤 chevron·hover가 남지 않음.
   - 캔버스 행 칩 드래그와 사이드바 폭 조절이 그대로, 프로젝트 행을 composer에 놓아도 칩이 생기지 않음.
   - 확인: `npm --prefix app test -- ShellSidebar sidebarGroups`에서 새 케이스가 red.
8. 구현: 드래그, 삽입선, 고스트, 흐린 블록, 드래그 덮개, 가장자리 자동 스크롤(rAF), Escape·contextmenu 처리, 메뉴 항목, status 알림, flash, 포커스 복원(`sortKey` effect 재사용). DESIGN.md 'Accent places'와 `app/src/renderer/ds/checks.test.ts` `violetAllowed`에 삽입선 선택자를 더한다.
   - 확인: 4와 같은 명령 통과.
9. `/design-sync`: 드래프트와 구현을 실제 앱에서 맞추고 `docs/design/shell.md`에 잰 값을 적는다. 동작 줄이기 에뮬레이션에서 고스트가 남고 애니메이션이 없음, forced colors에서 삽입선이 `Highlight` 단색임도 잰다.
   - 확인: `docs/design/shell.md`에 삽입선·고스트·흐린 블록의 잰 값과 두 에뮬레이션 결과가 있다.
10. `/runtime-test`: 격리한 앱에서 프로젝트 12개쯤(하나는 worktree 둘, 하나는 펼친 상태, 하나는 문제 행)으로 사이드바에 스크롤이 생긴 상태를 만든다. native `CGEvent` 입력으로 본다:
   - 드래그와 4 px 문턱, 가장자리 자동 스크롤과 스크롤 뒤 놓일 자리.
   - 위·아래 양방향 드롭과 Move Up / Move Down 뒤 `document.activeElement`(페이지로 떨어지지 않음).
   - 놓은 뒤 hover·chevron 잔상 없음, Escape 취소, 드래그 중 창 blur.
   - Home·워크스페이스·Settings 화면에서 한 번씩.
   - 재시작 뒤 순서 유지, 저장 실패(쓰기 막은 userData) 토스트와 Retry.
   - 드래그 중 터미널 `doan work start`의 자동 등록이나 제거가 일어나면 취소됨.
   - 확인: 항목마다 통과 여부와 스크린샷 경로가 PR 본문에 있고, 보지 못한 항목은 BACKLOG 'Not verified in the real app'에 있다.

── commit (`test:`, `feat:`, `docs(design):`) ──

## 4. 마무리

11. PRODUCT §5 item 1에 프로젝트 순서 규칙(등록 순서가 기본, 새 프로젝트는 끝, 끌기와 Move Up / Move Down으로 바꿈, 숨은 worktree도 함께, 이 기기에만 저장, 잠금과 카드 미정 중에는 막힘)을 적는다. Home 'Composer'의 "sidebar order"와 Quick Open 항목(지금 "projects ordered by their latest conversation" 주변)이 그 순서를 가리키게 한다. ARCHITECTURE의 `folders.json` 항목에 사람이 순서를 바꾸고 `folders:reorder`가 같은 집합일 때만 받는다는 점을 적는다. 남은 미검증 면을 BACKLOG에 적는다. `docs/features/sidebar-project-order/`를 지운다.
    - 확인: `grep -n "Move Up" docs/PRODUCT.md`와 `grep -n "folders:reorder" docs/ARCHITECTURE.md`가 결과를 내고, `test ! -d docs/features/sidebar-project-order`.

── commit (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(BACKLOG):`, `docs(feature): remove sidebar-project-order`) ──
