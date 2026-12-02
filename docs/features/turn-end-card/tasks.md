# 턴 종료 카드 (turn-end-card) — Tasks

> 순서: 드래프트 → 이벤트 포맷 → 순수 함수 → main 기록 → 렌더러 UI → 실앱 확인 → 문서 승격. 테스트 필터는 새로 만드는 테스트 파일 이름으로 좁힌다(`npm --prefix app test -- <name>`은 부분 일치라 넓은 이름은 무관한 파일까지 돈다).

## Task 0. 드래프트 (`/design-draft`, 구현 전)
- `.doan/canvases/turn-end-card.html`에 카드 상태를 그린다: 파일 여러 개(캔버스, CSS, 루트 밖), 개수 없음(Grok·Antigravity), 일부만 개수 있음, 프레임 칩, 프레임만 있는 캔버스, 행 5개 초과와 Show all, 실패·멈춘 턴, 캔버스 카드와 함께 있는 턴. 세 표면(캔버스 패널, Overview, 프로토타입 창)을 그린다. 문구는 `clarify` 프리셋으로 정한다.
- **검증**: `doan check --json --repo .`에 새 오류가 없고, `doan ls --json --repo .`의 프레임 id가 요청한 목록과 같다. 사용자가 앱에서 확정한다.
- **커밋 경계**: `docs(design): turn-end-card draft`

## Task 1. `work.frame` 이벤트 타입과 검증 (`/tdd` → 구현)
- `types.ts`에 이벤트를 추가하고 `store.ts` 검증에 넣는다. 경로·프레임 문자열은 `storableText`를 거친다.
- `seenEvents.ts`(`toSee`에서 제외)와 `app/src/renderer/turnStatus.ts`(`lastSeq` 제외 목록)에 반영한다. main과 렌더러가 `seenEvents.ts` 한 목록을 쓰는지 테스트로 고정한다.
- 이 이벤트가 든 기록은 이 빌드에서 읽히고, NUL 같은 문자는 `storableText`로 저장된다.
- **검증**: `npm --prefix app test -- store.test seenEvents turnStatus`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(conversation): store the frames a turn's work updates name`

## Task 2. 순수 함수 (`/tdd` → 구현)
- design.md의 `turnChanges`, `isCanvasPath`(`canvasPath.ts` 재사용), `recordFrame`을 새 테스트 파일 `turnChanges.test.ts`로 고정한다.
- 케이스: 같은 파일의 절대·상대 경로 혼합, 일부만 개수 있음, 개수가 하나도 없음, 거부·실패한 편집(행 없음), Stop 때 돌던 편집(숫자 없는 행), 프레임만 있는 캔버스, 프레임 중복, 상한 50, 행이 없는 턴(`null`), 루트 밖 파일, 링크된 소스(편집 행과 프레임 행이 나뉨), 이전 기록(프레임 없음), 긴 경로와 특수 문자.
- **검증**: `npm --prefix app test -- turnChanges` 통과.
- **커밋 경계**: `feat(thread): build a turn's changed files`

## Task 3. main 기록 (`/tdd` → 구현)
- design.md의 `service.ts` 새 메서드를 만들고, 대화 업데이트 배선에서 `applyConversationWork`의 일찍 반환보다 먼저 부른다. 턴별 상태는 `drawWatches`와 같은 시점에 지운다.
- 케이스: 돌고 있는 턴이 없을 때(기록 안 함), 다른 root(기록 안 함), 종료 중·삭제된 대화·`failedPersistence`(기록 안 함, 지운 기록을 다시 만들지 않음), 같은 (경로, 프레임) 중복, 상한 50, 같은 업데이트 반복, Codex 서버가 턴을 재사용할 때 새 턴 id로 기록, 늦은 업데이트(문서화한 한계대로 다음 턴에 기록됨).
- **검증**: `npm --prefix app test -- service.frame conversationWork` 통과(새 테스트 파일 `service.frame.test.ts`).
- **커밋 경계**: `feat(conversation): record frame updates per turn`

## Task 4. 렌더러 카드 (`/tdd` → 구현, 드래프트 기준)
- `threadItems.ts`가 턴 끝에 `turnChanges` 아이템을 만들고 `work.frame`은 아이템으로 그리지 않는다. `ConversationThread.tsx`가 확정된 드래프트대로 그린다. Open은 `canvasChip`, 칩은 `replyChip` 경로로 보낸다.
- 케이스(새 테스트 파일 `TurnChangesCard.test.tsx`): 편집이 없는 턴(카드 없음), 도는 턴(카드 없음), 두 턴이 같은 파일을 고침(턴마다 따로), 다음 턴이 돌 때 앞 턴 카드 유지, 행 5개 초과와 Show all(`aria-expanded`, 포커스 유지), 카드 높이가 시간에 따라 바뀌지 않음, 접근 가능한 이름.
- **검증**: `npm --prefix app test -- TurnChangesCard threadItems.test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
- **커밋 경계**: `feat(thread): show a turn-end card of changed files`

## Task 5. 실앱 확인 (`/runtime-test` → `/design-sync` → `/verify`)
- 격리된 실앱(`app/runtime/` 지원, 임시 userData·HOME·SHELL)에서 기록된 대화 픽스처나 실제 에이전트 턴으로 다음을 확인한다: 세 표면에 같은 카드, 앱 재시작 뒤 프레임 칩 유지, 실패·멈춘 턴의 카드, 개수 없는 공급자, Open과 칩 이동, 사라진 캔버스·프레임에서 기존 칩 안내.
- `/design-sync`로 드래프트와 계산된 스타일을 대조하고 측정값을 `docs/design/conversation.md`에 적는다(이 피처의 `/deliver` 또는 `/orchestrate` 브랜치 안에서).
- **검증**: `.scratch/runtime-test/turn-end-card/` 프로브가 위 항목을 모두 확인하고, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` §5 item 3에 'Turn-end card' 규칙을 추가하고, 'Edit line counts'에 카드와의 관계를 적는다.
- `docs/ARCHITECTURE.md` §7 'Device-local storage and limits'의 이벤트 목록에 `work.frame`과 하위 호환 제약을 더하고, §4 'Conversation state'의 "conversation events are unchanged" 문장을 턴별 프레임 기록이 있는 현재 규칙으로 고치며, 알려진 한계 두 가지를 적는다.
- `docs/BACKLOG.md`의 'Edit diffs beyond line counts' 항목에서 턴 종료 카드만 빼고 diff 본문, 파일 열기, 되돌리기, 스테이징은 남긴다.
- `docs/features/turn-end-card/`를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과. `git status`에서 승격 문서와 피처 디렉터리 삭제 외의 변경이 없고, `docs/features/turn-end-card/`가 없다.
- **커밋 경계**: `docs: promote turn-end-card and remove feature docs`
