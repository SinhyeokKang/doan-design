# 턴 종료 카드 (turn-end-card) — Tasks

> 순서: 드래프트 → 순수 함수 → 렌더러 UI → 실앱 확인 → 문서 승격. 테스트 필터는 새로 만드는 테스트 파일 이름으로 좁힌다(`npm --prefix app test -- <name>`은 부분 일치라 넓은 이름은 무관한 파일까지 돈다).

## Task 0. 드래프트 (`/design-draft`, 구현 전)
- `.doan/canvases/turn-end-card.html`을 사용자가 고른 모양(C 아코디언, 처음 접힘, 캔버스 행 전체가 버튼, 프레임 행 없음)으로 확정한다.
- **검증**: `doan check --json --repo .`에 새 오류가 없고, `doan ls --json --repo .`의 프레임 id가 의도한 목록과 같다. 사용자가 앱에서 확정한다.
- **커밋 경계**: `docs(design): turn-end-card draft revision`

## Task 1. 순수 함수 (`/tdd` → 구현)
- design.md의 `turnChanges`, `isCanvasPath`(`canvasPath.ts` 재사용)를 새 테스트 파일 `turnChanges.test.ts`로 고정한다.
- 케이스: 같은 파일의 절대·상대 경로 혼합, 일부만 개수 있음, 개수가 하나도 없음(Grok·Antigravity), 거부·실패한 편집(행 없음), Stop 때 돌던 편집(숫자 없는 행), 행이 없는 턴(`null`), 루트 밖 파일, 링크된 소스 경로, 이전 기록(개수 없음), 긴 경로와 특수 문자.
- **검증**: `npm --prefix app test -- turnChanges` 통과.
- **커밋 경계**: `feat(thread): build a turn's changed files`

## Task 2. 렌더러 카드 (`/tdd` → 구현, 드래프트 기준)
- `threadItems.ts`가 턴 끝에 `turnChanges` 아이템을 만들고, `ConversationThread.tsx`가 확정된 드래프트대로 그린다. 캔버스 행은 `canvasChip` 경로로 보내고, 캔버스가 아닌 파일 행은 버튼이 아니다.
- 접힌 활동 행 머리의 합계(`.activity-head .lines`)를 caption 크기로 바꿔 스레드의 diff 개수를 통일한다. `docs/design/conversation.md`의 'Folded head' 측정값도 갱신 대상이다.
- 케이스(새 테스트 파일 `TurnChangesCard.test.tsx`): 편집이 없는 턴(카드 없음), 도는 턴(카드 없음), 두 턴이 같은 파일을 고침(턴마다 따로), 다음 턴이 돌 때 앞 턴 카드 유지, 처음 접힌 상태, 머리 펼치기·접기(`aria-expanded`, 포커스 유지), 펼치면 모든 행, 카드 높이가 시간에 따라 바뀌지 않음, 접근 가능한 이름.
- **검증**: `npm --prefix app test -- TurnChangesCard threadItems.test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
- **커밋 경계**: `feat(thread): show a turn-end card of changed files`

## Task 3. 실앱 확인 (`/runtime-test` → `/design-sync` → `/verify`)
- 격리된 실앱(`app/runtime/` 지원, 임시 userData·HOME·SHELL)에서 기록된 대화 픽스처나 실제 에이전트 턴으로 다음을 확인한다: 세 표면에 같은 카드, 앱 재시작 뒤 유지, 실패·멈춘 턴의 카드, 개수 없는 공급자, 캔버스 행 이동, 사라진 캔버스에서 기존 칩 안내.
- `/design-sync`로 드래프트와 계산된 스타일을 대조하고 측정값을 `docs/design/conversation.md`에 적는다(이 피처의 `/deliver` 또는 `/orchestrate` 브랜치 안에서).
- **검증**: `.scratch/runtime-test/turn-end-card/` 프로브가 위 항목을 모두 확인하고, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 4. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` §5 item 3에 'Turn-end card' 규칙을 추가하고, 'Edit line counts'에 카드와의 관계를 적는다.
- `docs/BACKLOG.md`의 'Edit diffs beyond line counts' 항목에서 턴 종료 카드만 빼고 diff 본문, 파일 열기, 되돌리기, 스테이징은 남긴다.
- `docs/features/turn-end-card/`를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과. `git status`에서 승격 문서와 피처 디렉터리 삭제 외의 변경이 없고, `docs/features/turn-end-card/`가 없다.
- **커밋 경계**: `docs: promote turn-end-card and remove feature docs`
