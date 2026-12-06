# 보드 다중 선택 — tasks

순서: PoC → 초안 → schema·fixture → 순수 함수 → canvas script → main·CLI·eval → renderer UI → 실제 확인 → 리뷰 → 게이트 → 문서. `---`는 commit 경계다. T0과 T9의 증거는 커밋하지 않는 `.scratch/`에 둔다.

## T0. PoC: ⇧-클릭, 그리기 비용, 묶음 inspector 읽기

- `.scratch/runtime-test/board-multi-select-poc/`에서 격리 dev 앱(`app/runtime/`)을 띄우고, canvas script에 시험 코드를 넣어 design.md 'PoC 의존' 1–3을 잰다.
- 검증
  - 측정 JSON을 남긴다.
  - ⇧-클릭이 `shiftKey`를 싣고 들어오고 텍스트 선택 확장이 일어나지 않는다.
  - 32개를 다시 그리는 데 한 프레임(16ms) 이하가 걸린다.
  - 32개 묶음 읽기가 2 s 안에 끝난다.
  - 하나라도 어긋나면 design.md를 고치고 사용자에게 알린다. 초안에 영향을 주는 결과는 T1 앞에 반영한다.

## T1. `/design-draft`

- design.md '초안'의 상태를 모두 그린다. 문구는 `clarify` preset을 읽고 정한다.
- 검증: `doan check` 0 errors, 독립 리뷰 통과, 사용자가 앱에서 확인

---

## T2. schema·fixture·등록

- 다음을 만든다.
  - `schema/app-socket.v14.schema.json`. 먼저 `ls schema`로 최신 번호를 다시 확인한다.
  - `schema/fixtures/app-socket-v14/`(design.md '형식 변경'의 valid·invalid)
  - `schema/embed.go`, `app/src/formats/validate.ts`, `cli/internal/formats/validate.go` 등록
- 검증: `app/src/formats/validate.test.ts`와 `cli/internal/formats/validate_test.go`의 v14 fixture 케이스가 red에서 green이 된다(`npm --prefix app test`, `go test ./...`).

---

## T3. 순수 함수

- design.md '순수 함수' 1–12를 테스트한다.
  - 1·2는 `canvasScript.test.ts`, 3·4·5·8은 `bubbleItems.test.ts`·`boardMenu.test.ts`·`measure.test.ts`·`selection.test.ts`, 6·7은 `inspectorRows.test.ts`, 9·10은 `selection.test.ts`, 11은 `canvasChip.test.ts`, 12는 `runtime.test.ts`에 둔다(모두 있는 파일이다).
- 경계
  - `toggleSelection`: 빈 목록, 1개, 31·32·33개, 대체 후 32개 유지, 부모와 자식이 함께 있는 상태에서 더 가까운 조상을 더함, 같은 노드를 다시 ⇧-클릭
  - id가 빈 frame과 중복 frame id, frame 밖 note
  - `stepBase`: 품은 선택 있음·없음
  - `unionRect`: rect 하나가 0 크기
  - Mixed 판정: token끼리 같음, token과 같은 값, 한쪽만 지정, side 일부만 token, 32종 값
  - 노드 하나만 읽기 실패, 하나만 찾지 못함
  - `inspectKeep`: 1→2, 2→3, 3→2, 2→1
  - `escapeAction`: 1개, 2개
  - `selectionAfterReload`: 잃은 것 없음·일부·모두
  - `chipTargets`: note 섞임, 모두 note, 이미 있는 곳, 남은 자리 0·1·N, 정확히 32곳
  - `activeResult`: 빈 목록, 소유 root 아님, 1개, 32개(마지막만 html)
- 검증: `npm --prefix app test`에서 새 테스트가 red에서 green이 된다.

---

## T4. canvas script와 `canvasMessage.ts`

- 테스트(red → green, `canvasScript.test.ts`, `canvasMessage.test.ts`)
  - ⇧-클릭은 `stepBase` 기준의 일반 클릭 대상을 토글한다. ⇧⌘-클릭은 ⌘ 규칙의 대상을 토글한다. label ⇧-press는 top-level frame을 토글한다.
  - 선택된 노드를 ⇧ 없이 클릭하면 그 노드 하나로 줄인다.
  - Picker의 ⇧-클릭은 지금처럼 point pick이다. Hand에서 ⇧-클릭은 선택하지 않는다.
  - 33번째는 `refused`를 보낸다.
  - ⇧를 누르거나 떼면 hover를 다시 계산한다.
  - ⇧-press는 text drag도 선택 드래그도 시작하지 않는다. ⇧-클릭은 text range를 지운다.
  - 선택된 노드 아무거나에서 드래그를 시작한다.
  - ⇧-클릭도 selection seq를 올리고 hover seq는 그대로 둔다.
  - `select-anchor`가 앵커 목록을 받아 노드마다 reanchor하고, 잃은 것만 뺀다.
  - 상한 32가 canvas script와 `canvasMessage.ts`에서 같다.
- 검증: `npm --prefix app test`

---

## T5. main·CLI·eval: 선택 목록, `doan active` v14, inspector 묶음, control tool

- 테스트
  - `selection:set`이 목록을 받는다. 잘못된 입력이 오면 목록 전체를 지운다.
  - root를 떠나거나, worktree를 바꾸거나, 다른 canvas로 가거나, Hand로 바꾸거나, Picker를 시작하면 목록이 비워진다.
  - v1 요청에는 단일 `selection`으로, v14 요청에는 `selections`로 답한다. 둘 다 runtime token과 conversation token을 받는다(`runtime.test.ts`, `runtime.conversation.test.ts`).
  - 상한 입력의 v14 응답이 64 KiB 이하다.
  - CLI가 v14로 요청하고 `--json`에 `selection`(마지막)과 `selections`를 출력한다. mismatch를 받으면 v1로 다시 요청한다. app이 꺼져 있으면 오류가 지금과 같다(`active_test.go`).
  - `inspect:get` 묶음 요청(1–32)은 DOM/CSS enable·disable을 한 번 하고, 늦게 끝난 정리가 다음 묶음을 끄지 않는다(`inspector.test.ts`, `senderAllowed.test.ts`).
  - `doan_get_view`는 목록을 싣는다. 여러 개일 때 `doan_change_selection` `parent`는 clear다. `doan_get_element_tree`는 마지막 선택의 frame을 읽는다(`controlTools.test.ts`).
  - eval fake app이 v14를 검증하고 답한다(`eval/lib/socket.test.ts`).
- skill.md와 `prompt.ts`의 `doan active` 문구에 목록 한 줄을 더한다.
- 검증
  - `go test ./...`, `go vet ./...`
  - `npm --prefix app test`
  - `node --test 'eval/**/*.test.ts'`
  - `node eval/run.ts --self-test`가 `self-test PASS`를 출력한다.

---

## T6. renderer: outline·묶음 박스·bubble·Measuring·board menu·Zoom·Play·Esc·알림·토스트

- 초안대로 만든다.
  - `CanvasController`가 outline을 여러 개 그리고, 묶음 박스 아래에 bubble을 둔다.
  - bubble·board menu 항목과 우클릭 판정, Shift+F10 위치
  - Measuring 대상, ⇧2와 Zoom 메뉴의 묶음 박스, toolbar Play·⇧Space의 drawer
  - Esc와 focus(board area), polite status 'N selected'
  - 토스트: 33번째 거절, reload로 일부·모두 잃음
- 검증
  - `npm --prefix app test`(`BoardContextMenu.dom.test.ts`, `App.toolbarPlay.test.tsx`, `zoomControl.test.ts`, `CanvasController.test.ts`)
  - `npm --prefix app run typecheck`, `npm --prefix app run lint`

---

## T7. renderer: Add to message와 드래그로 chip 여러 개 넣기

- 고른 순서대로 chip을 넣는다. chip이 될 수 없는 대상은 건너뛰고 토스트로 알린다. 남은 자리가 모자라면 사유를 보이며 비활성한다. ⌘Z 한 번으로 되돌린다. 드래그 ghost는 'N items'다.
- 테스트: note 섞임, 모두 note(비활성), 이미 있는 곳, 정확히 32곳 채움, 자리 부족(비활성과 사유), IME 조합 중 Add to message·드래그 놓기(지금 단일 규칙과 같은 거절)
- 검증: `npm --prefix app test`(`App.bubbleAdd.test.tsx`, `App.canvasChips.test.tsx`, `canvasChipDrag.test.ts`, `selectionDrag.test.ts`)

---

## T8. inspector: 묶음 읽기와 Mixed

- row tooltip을 row 아래 오른쪽 끝 정렬로 바꾼다(단일 선택 포함). `docs/design/canvas.md`의 inspector tooltip 실측값도 T9에서 갱신한다.
- 헤드는 'N selected'이고 element menu 트리거는 없다. 행은 합집합이고 Mixed를 보인다. tooltip은 사유·값별 개수·'지정 안 함'·'+N more'를 보인다. Mixed 행은 복사하지 않는다.
- 테스트
  - 다중 안 변화는 행과 scroll을 유지한다. 1↔N은 새 선택이다.
  - 한 노드라도 읽기에 실패하면 실패 상태를 보인다.
  - 접힌 상태와 yielding 상태에서는 읽지 않는다. Show inspector로 펼치면 'N selected'로 열린다.
  - 읽는 중에 목록이 바뀌는 경쟁
- 검증: `npm --prefix app test`(`InspectorPanel.test.tsx`, `InspectorPanel.interaction.test.tsx`, `inspectorRows.test.ts`, `inspectorReads.test.ts`), `npm --prefix app run typecheck`

---

## T8b. 여러 개 WebP 내보내기

- 폴더 선택, 대상별 파일 쓰기, 이름 충돌, 진행·결과 토스트, 일부 실패, `.doan/` 안 폴더 거절, 다른 board export가 도는 중의 거절
- 테스트: `webpBatchNames`·`webpBatchSummary`(`boardExport.test.ts`), board menu 항목(`boardMenu.test.ts`), main 저장 경로의 테스트
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

---

## T9. `/runtime-test`·`/design-sync`

- 격리 앱에서 spec '완료 조건' 1–18을 번호별 표로 확인하고 스크린샷을 남긴다. 다음도 표에 넣는다.
  - Hand로 바꾸거나 Picker를 시작할 때의 clear
  - 같은 canvas ID로 옮긴 canvas
  - 앱이 꺼진 상태의 `doan active`
  - app 대화 안 에이전트의 `doan active`
- 초안과 맞지 않으면 `/design-sync`로 맞추고 `docs/design/canvas.md`에 실측값을 적는다. 고친 코드는 T10과 같은 commit에 넣는다.
- 검증: 완료 조건 1–18마다 증거가 있고, 단일 선택 회귀가 없다.

## T10. `/code-review` → `/refactor`

- 검증: 🔴·🟠 지적 0

---

## T11. `/agent-eval`·`/control-eval` (영향받는 시나리오만, 부분 회차)

- agent-eval: R8e, R13b
- control-eval: C3, C3b, C4
- 검증: 같은 시나리오와 에이전트의 직전 회차(`docs/usability-eval/rounds-2026-12.md`)보다 나빠지지 않는다. 회차 기록에 남긴다.

## T12. `/verify`

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval`이 PASS다. T5에서 eval fake app이 바뀌므로 `--eval`을 쓴다.

---

## T13. 문서 승격과 정리

- PRODUCT
  - §3 In scope 2 (단수 표현)
  - §5 item 2 'Toolbar'(Play 표), 'Size bubble'(내용·focus 이동), 'Zoom controller', 'Notices and states'(Esc 순서), 'Frame labels'
  - §5 item 4 'Selection'(⇧-클릭, 그냥 클릭, ⌘), label 문장("⌘ and Shift press it plainly"), 'Dragging the selection', 'Board menu'(우클릭, Shift+F10, 항목·사유, 이름), 'Esc', 'Hover'(⇧ 재계산), 'Measuring', 'Inspector'(헤드, States, Mixed, Tooltip 오른쪽 끝 정렬, Esc, 'Not offered' 삭제), 'Board menu' Export as WebP…(여러 개), "One in-memory selection exists app-wide"
  - §5 item 6 Add to message·Chips(건너뛰기, 자리 수)
  - §5 item 3 viewer(하나만 고른다)
  - §3 In scope 10과 app control의 selection 문장
- ARCHITECTURE
  - §1 agent rule A
  - §3 'Selection'(목록, seq, lifetime), 'Caps'
  - §4 'App-socket credentials'(v14 conversation 허용), `doan active` 절, 64 KiB 판단
  - §3 'Inspector collector'(묶음 요청)
  - §11 버전 목록·fixture 범위·Exception 문장
  - §12 `doan active` 출력 줄
- `docs/BACKLOG.md`에 남는 미검증 항목을 적는다.
- Figma 근거는 출처 링크만 남긴다.
- 초안을 `.doan/canvases/03-canvas/`로 옮기고, canvas·frame ID와 경로 참조를 유지한다.
- `docs/features/board-multi-select/`를 지운다.
- 검증: `doan ls`, `doan check`, `node .agents/skills/verify/scripts/verify.mjs`, `git status`에 feature 디렉터리가 없다.
