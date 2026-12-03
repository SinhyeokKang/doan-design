# sidebar-project-order — tasks

`/deliver bypass`로 돌린다. 순서: 드래프트 → 순수 함수 → 셸(main IPC와 저장) → UI → 문서 승격. 형식 변경이 없어 스키마·fixture 단계는 없다. `── commit ──`은 커밋 경계이고, 코드 커밋 앞에는 `/verify`를 돌린다.

## 0. 드래프트

1. `/design-draft sidebar-project-order`: 드래그 중 사이드바(고스트, 흐린 원래 행, 놓일 자리 표시), 펼친 프로젝트 사이에 놓을 때, 프로젝트 메뉴의 키보드 대안을 그린다. 사람이 앱에서 확인한다.
   - 확인: `doan check .doan/canvases/sidebar-project-order.html`이 통과하고, 사용자가 확정했다고 말했다.

── commit (`docs(design): draw the sidebar project order draft`) ──

## 1. 순수 함수

2. 테스트를 먼저 쓴다(`/tdd`).
   - `moveProject`(`renderer/projectOrder.test.ts`): 맨 앞·맨 뒤·제자리, 숨은 자동 등록 루트가 섞인 카드, 루트가 흩어진 카드, 다른 카드의 상대 순서 유지.
   - `projectDropSlot`: 블록 위·아래 절반, 펼친 블록, 첫 블록 위와 마지막 블록 아래, 블록 하나.
   - `projectDrag` 상태: 4 px 문턱 미만은 클릭, Escape, `lostpointercapture`, blur, 목록 변경 시 취소, 프로젝트 하나, 페이지 잠금.
   - `acceptOrder`(`main/folders.test.ts`): 같은 집합, 빠진 루트, 남는 루트, 중복.
   - 확인: `npm --prefix app test -- projectOrder folders`에서 새 케이스가 기대값 불일치로 red.

── commit (`test:`) ──

3. 2의 구현.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`feat:`) ──

## 2. 셸: main과 저장

4. 테스트 먼저: `shell.test.ts`에 `folders:reorder` 케이스(받아들임과 `folders.json` 순서, 집합이 다르면 거부하고 지금 목록 다시 보냄, 쓰기 실패 시 `folders:save-failed`와 메모리 순서 유지, Retry가 바뀐 순서를 씀).
   - 확인: 새 케이스 red.
5. 구현: IPC 채널, preload, `shell.ts`의 `reorder` 경로.
   - 확인: 3과 같은 명령 통과.

── commit (`test:`, `feat:`) ──

## 3. UI

6. 테스트 먼저: `App.sidebarGroups.test.tsx` 또는 새 `ShellSidebar.projectOrder.test.tsx`(jsdom): 드래그로 순서가 바뀌고 Home composer 선택기 순서가 따라감, 4 px 미만은 Overview 열기, Escape 취소, 키보드 대안으로 이동 뒤 포커스가 옮긴 행, 맨 위·맨 아래 비활성, 잠금 중 무동작, 프로젝트 행을 composer에 놓아도 칩이 생기지 않음.
   - 확인: 새 케이스 red.
7. 구현: 드래그, 놓일 자리 표시, 고스트, 가장자리 스크롤, 키보드 대안, reduced motion.
   - 확인: 3과 같은 명령 통과.
8. `/design-sync`: 드래프트와 구현을 실제 앱에서 맞추고 `docs/design/shell.md`에 잰 값을 적는다.
9. `/runtime-test`: 격리한 앱에서 프로젝트 셋(하나는 worktree 둘, 하나는 펼친 상태)으로 실제 마우스 드래그, Escape, 재시작 뒤 순서 유지, 저장 실패(쓰기 막은 userData) 토스트와 Retry를 본다. 스크린샷을 남긴다.
   - 확인: 각 항목의 통과 여부와 스크린샷 경로가 PR 본문에 있다.

── commit (`test:`, `feat:`, `docs(design):`) ──

## 4. 마무리

10. PRODUCT §5 item 1에 프로젝트 순서 규칙(등록 순서 기본, 새 프로젝트는 끝, 끌기와 키보드 대안으로 바꿈, 이 기기에만 저장, Home 선택기와 기본 프로젝트가 따름)을 적고, Home 'Composer'의 "sidebar order"가 이를 가리키게 한다. ARCHITECTURE의 `folders.json` 항목에 사람이 순서를 바꾸고 `folders:reorder`가 집합이 같을 때만 받는다는 점을 적는다. `docs/features/sidebar-project-order/`를 지운다.
    - 확인: `grep -n "folders:reorder" docs/ARCHITECTURE.md`가 결과를 내고, `test ! -d docs/features/sidebar-project-order`.

── commit (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(feature): remove sidebar-project-order`) ──
