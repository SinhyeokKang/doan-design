# 턴 종료 카드 (turn-end-card) — Tasks

> 순서: 이벤트 포맷 → 순수 함수 → main 기록 → 렌더러 UI → 실앱 확인 → 문서 승격. `/design-draft`는 `/feature-review` 뒤, `/tdd` 전에 그린다.

## Task 1. `work.frame` 이벤트 타입과 검증 (`/tdd` → 구현)
- `app/src/main/conversation/types.ts`에 이벤트를 추가하고 `store.ts`의 검증에 넣는다. 경로·프레임 문자열은 `storableText`를 거친다.
- `seenEvents.ts`(`toSee`에서 제외)와 `turnStatus.ts`(`lastSeq`에서 제외)에 반영하고, main과 렌더러가 같은 판정을 쓰는지 테스트로 고정한다.
- **검증**: `npm --prefix app test -- store seenEvents turnStatus`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(conversation): store the frames a turn's work updates name`

## Task 2. 순수 함수 (`/tdd` → 구현)
- design.md의 `turnChanges`, `isCanvasPath`(기존 `canvasPath.ts` 재사용), `recordFrame`을 추가한다.
- 테스트 케이스: 같은 파일의 절대·상대 경로 혼합, 일부 편집만 개수가 있음, 개수가 하나도 없음(Grok·Antigravity), 프레임만 있는 캔버스, 프레임 중복, 상한 50, 편집도 프레임도 없는 턴(`null`), 루트 밖 파일과 링크된 소스 경로.
- **검증**: `npm --prefix app test -- turnChanges threadItems` 통과.
- **커밋 경계**: `feat(thread): build a turn's changed files`

## Task 3. main 기록 (`/tdd` → 구현)
- 대화의 `update`를 받아들일 때 `recordFrame`을 거쳐 `work.frame`을 그 턴 id로 기록한다. 돌고 있는 턴이 없으면 기록하지 않는다. 턴이 끝난 뒤 늦게 온 `update`는 다음 턴에 섞이지 않는다.
- **검증**: `npm --prefix app test -- conversationWork service runtime` 통과.
- **커밋 경계**: `feat(conversation): record frame updates per turn`

## Task 4. 렌더러 카드 (`/tdd` → 구현, 드래프트 기준)
- `threadItems.ts`가 턴 끝에 `turnChanges` 아이템을 만들고, `ConversationThread.tsx`가 확정된 드래프트대로 그린다. 캔버스 행 열기와 프레임 칩 이동은 기존 경로를 쓴다.
- **검증**: `npm --prefix app test -- threadItems ConversationThread`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
- **커밋 경계**: `feat(thread): show a turn-end card of changed files`

## Task 5. 실앱 확인 (`/runtime-test` → `/design-sync` → `/verify`)
- 격리된 실앱에서 실제 에이전트 턴(또는 기록된 대화 픽스처)으로 카드, 캔버스 열기, 프레임 칩 이동, 앱 재시작 뒤 유지, 세 표면을 확인한다. 드래프트와 계산된 스타일로 대조한다.
- **검증**: `.scratch/runtime-test/turn-end-card/` 프로브 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` §5 item 3에 'Turn-end card' 규칙을 추가하고, 'Edit line counts'에서 카드와의 관계를 적는다. `docs/ARCHITECTURE.md` §7 'Device-local storage and limits'에 `work.frame`과 하위 호환 제약을, §4 'Conversation state'에 턴별 프레임 기록을 적는다. `docs/design/conversation.md`에 측정값을 적는다. `docs/BACKLOG.md`의 해당 항목에서 턴 종료 카드를 뺀다.
- `docs/features/turn-end-card/`를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과, `git status` 확인.
- **커밋 경계**: `docs: promote turn-end-card and remove feature docs`
