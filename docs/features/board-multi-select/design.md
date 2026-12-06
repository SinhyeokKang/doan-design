# 보드 다중 선택 — design

## 근거 (Figma)

2026-12-06에 Figma Help Center를 읽고 확인한 것과 확인하지 못한 것이다.

- 확인했다
  - ⇧-클릭으로 추가한다: "Hold Shift and click on another object."
    (https://help.figma.com/hc/en-us/articles/360040449873-Select-layers-and-objects)
  - 고른 것을 다시 ⇧-클릭하면 뺀다: "Click an object a second time while holding Shift to remove it from the current selection."
    (같은 문서)
  - 다른 container에 있는 것도 함께 고른다: "Select multiple layers across frames, groups, and sections"
    (https://help.figma.com/hc/en-us/articles/21635177948567)
  - Esc는 선택을 모두 지운다: "To clear your selection entirely: … Esc" (첫 문서)
  - Measuring은 bounds 기준이다(https://help.figma.com/hc/en-us/articles/360039956974-Measure-distances-between-layers).
- 문서에 없다
  - ⇧-클릭이 일반 클릭의 부모 우선 규칙을 따르는지, 부모와 자식을 함께 고를 때 어떻게 하는지
  - 여러 개를 골랐을 때 묶음 박스와 W×H 표시
  - 속성 패널의 'Mixed' 표시
  - 여러 개를 골랐을 때 Measuring의 기준

  이 항목은 사용자가 spec '결정'에서 정했다. Figma 실제 앱의 동작이라고 단정하지 않는다.

## 영향받는 구성 요소

- **canvas script** (`app/src/main/canvasScript.ts`)
  - ⇧-클릭과 ⇧⌘-클릭을 받는다. 지금 Select의 ⇧-클릭은 일반 클릭과 같고, Picker의 ⇧-클릭은 point pick이다(`pickAt`). Picker 쪽은 바꾸지 않는다.
  - 선택 노드를 목록으로 둔다. 다음 클릭의 frame 단계(`frameStep`)는 마지막으로 더한 노드를 기준으로 계산한다.
  - hover는 ⇧-클릭이 고를 대상을 보여 준다.
  - 선택 드래그는 선택된 노드 아무거나에서 시작한다.
  - reload 때 노드마다 reanchor한다.
  - `select` 메시지는 목록(최대 32)을 싣는다.
- **renderer**
  - `selection.ts`: `SelectionView` 목록과 마지막 선택, reload 뒤 남은 목록을 계산한다.
  - `CanvasController.ts`: outline을 여러 개 그리고 묶음 박스의 rect를 계산한다.
  - `bubbleItems.ts`·`BubbleAdd.tsx`: 여러 개일 때 bubble의 내용을 정한다.
  - `measure.ts` 호출부: 묶음 박스를 기준으로 재고, 박스 안의 대상은 재지 않는다.
  - `boardMenu.ts`: 여러 개일 때 항목과 비활성 사유를 정한다.
  - `inspectorRows.ts`·`inspectorReads.ts`·`InspectorPanel.tsx`: 여러 노드를 읽고 Mixed로 합친다.
  - `canvasChip.ts`·`canvasChipDrag.ts`: chip 여러 개를 한 번에 넣고, 한 번의 ⌘Z로 되돌린다.
  - Esc 처리: 여러 개면 clear를 보낸다.
  - 토스트: 33번째 ⇧-클릭을 알린다.
- **main**
  - `runtime.ts`·`index.ts`: 선택 목록을 들고 있다가 `doan active` 응답에 싣는다.
  - `inspect.ts`: 노드마다 CDP 읽기를 그대로 쓰고, 32번 읽을 수 있게 한다.
  - `controlTools.ts`·`controlOperations.ts`: `doan_get_view`의 selection에 목록을 싣는다. `doan_change_selection`은 지금처럼 하나만 고르고, 결과는 단일 선택이다. 지금 여러 개가 선택돼 있어도 같은 결과가 나온다.
- **CLI** (`cli/internal/cli/active.go`): 새 socket version으로 요청하고 `selections`를 출력한다.
- **skill**: `cli/internal/cli/skill.md`의 `doan active` 설명에 목록 읽는 법을 한 줄 더한다(agent rule A: "이것들"은 `selections` 전체).
- **conversation prompt** (`app/src/main/conversation/prompt.ts`): `doan active` 문구에 목록이 있는지 확인하고, 필요하면 같은 한 줄을 반영한다.
- **viewer**: 바꾸지 않는다(spec 비목표). PRODUCT에 viewer가 하나만 고른다고 적는다.

## 순수 함수 (`/tdd` 대상)

1. `toggleSelection(list, target, { contains, cap: 32 })` → `{ list } | { refused: "cap" }`
   - 이미 있으면 뺀다.
   - 없으면 조상이나 자손을 빼고 맨 뒤에 더한다.
   - 32개가 찬 상태에서 더하면 refused를 돌려준다. 단, 대체로 개수가 줄어드는 경우는 받는다.
   - `contains`는 DOM 관계를 주입받는다. canvas script와 테스트가 같은 함수를 쓰게 canvas script 쪽에 둔다(`frameStep`이 테스트되는 방식을 따른다).
2. `unionRect(rects)` → 묶음 박스. clip 반영이 끝난 rect를 받는다.
3. `bubbleItems({ count, … })`: 여러 개면 `[count, size, add, inspect]`이고 play는 없다.
4. `boardMenuItems(targets, state)`: 여러 개면 add·zoom은 두고 play·webp·prototype은 비활성하며 사유를 단다. 사유 문구는 `/design-draft`에서 `clarify` preset을 읽고 정한다.
5. `mergeInspectRows(rowsPerNode)` → 행 목록과 `mixed` 표시, tooltip에 넣을 값별 개수
   - 합집합 순서는 기존 그룹·행 순서를 따른다.
   - side·corner로 나뉜 행은 지금의 token 판정을 거친 표시값끼리 비교한다.
   - 한 노드라도 읽기에 실패하면 전체를 실패로 처리하고 Retry를 보인다.
6. `measureTarget(selectionRects, union, hover)`: 박스 안에 있는 hover 대상, 그리고 선택된 노드 자체이면 null을 돌려준다.
7. `escapeAction(list)`: 2개 이상이면 clear이고, 1개면 지금의 `escapeTarget`을 쓴다.
8. `selectionAfterReload(list, found)`: 찾은 것만 남긴다. 하나라도 잃으면 지금의 "The selection is no longer in the canvas." 토스트를 띄운다. 문구를 여러 개용으로 바꿀지는 draft에서 정한다.
9. `activeResult(list)` → `{ selection: last, selections: list }`: 소유 root가 아니거나 비어 있으면 `{}`를 돌려준다.
10. `addChipsCapacity(composer, targets)`: 32곳에서 이미 쓴 곳과 중복을 빼고 남은 자리를 계산해, 다 들어가지 않으면 사유를 돌려준다. 지금의 단일 Add to message 판정을 일반화한다.

## 형식 변경

- `schema/app-socket.v14.schema.json`을 새로 만든다. 지금 최신은 v13이다.
  - `active` 요청과 응답만 담는다. 응답 `result`는 `selection`(v1과 같은 모양)과 `selections`(최대 32개, 같은 모양의 배열)다.
  - v1 응답은 `additionalProperties: false`라서 v1에 필드를 더하면 예전 CLI가 깨진다. 그래서 버전을 올린다. app은 v1 요청에 지금처럼 단일 `selection`으로 답한다.
  - 진행 중인 feature가 같은 번호를 쓰면 병합 순서대로 번호를 다시 매긴다.
- 64 KiB 응답 한도: `html`이 2,000 code point이고 32개면 한도를 넘을 수 있다. 실측(T0)에서 넘으면 `selections` 항목의 `html`을 줄이거나 빼고, 그 결정을 ARCHITECTURE에 적는다.
- fixture: `schema/fixtures/app-socket-v14/`의 valid(0·1·2·32개)와 invalid(33개, `selection`이 없는 `selections`). TS와 Go가 모두 읽는다.
- CLI envelope: `doan active --json`의 `result`에 `selections`가 더해진다. 기존 키는 그대로다.
- `.doan/config.json`과 `runtime.json`은 바뀌지 않는다.

## 규칙·결정 영향

- ARCHITECTURE §1 Conventions의 agent rule A에 `selections`를 더한다. `doan check` 규칙은 없다.
- ARCHITECTURE §3 'Selection'
  - "one app-wide, memory-only selection"이 "selection list"로 바뀐다. lifetime 규칙(root 전환, 다른 canvas, Hand, pick에서 clear)은 목록 전체에 그대로 적용한다.
  - seq 규칙도 그대로다. 목록이 바뀌는 ⇧-클릭도 selection seq를 올린다.
- PRODUCT §5 item 4: 'Not offered: the values of several elements at once'를 지운다. viewer는 하나만 고른다는 문장을 더한다.
- serving scope, sandbox iframe, 토큰, git에는 영향이 없다.
- **agent-eval**: skill 문구와 CLI 출력이 바뀌므로 `doan active`를 쓰는 시나리오를 돈다(AGENTS.md 'Workflow').
- **control-eval**: `doan_get_view`의 출력과 tool 설명이 바뀌므로 selection 관련 시나리오를 돈다.

## PoC 의존

- T0에서 다음을 확인한다.
  1. ⇧-클릭이 canvas iframe 안에서 trusted click으로 `shiftKey`를 싣고 들어오는지, macOS의 ⇧-클릭 텍스트 선택 확장과 충돌하지 않는지 본다. 지금 Select의 press는 canvas로 가지 않는다.
  2. 32개 선택에서 outline·묶음 박스를 다시 그리는 비용(pan·zoom·reload)을 본다.
  3. 32개 inspector 읽기의 시간을 본다. 지금 단일 읽기는 300ms 안에 "Reading styles"를 띄운다.
  4. 32개 `active` 응답의 크기를 본다.

## 피해야 할 함정 (postmortem)

- 2026-12-02 "A review finding to add the canvas scroll to selection drag points would have moved the ghost chip by that scroll": 여러 개 드래그에서도 ghost 좌표에 canvas scroll을 더하지 않는다.
- 2026-12-03 "A selected heading, paragraph or button label could not be dragged as a chip at all": 드래그 시작 판정은 선택된 노드 아무거나에서 같은 규칙으로 한다.
- 2026-11-26 "A canvas that reloaded its own document ignored clicks and kept the old selection until the next command"와 2026-10-23 "Hover commands discarded pending selection replies": ⇧-클릭 응답도 selection seq 채널을 쓰고 hover와 섞지 않는다.
- 2026-10-23 "Anchor measurement preceded selected-node recovery": reload 때 모든 노드의 reanchor가 끝난 뒤 rect를 잰다.
- 2026-11-19 "Hover and selection outlines of a clipped element reached across neighbouring frames": 묶음 박스는 clip이 반영된 rect로 계산한다.
- 2026-11-18 "A timed-out inspector read's late cleanup turned the DOM agent off under the next read": 여러 노드 읽기를 한 번의 읽기 단위로 묶고, 늦게 끝난 정리가 다음 읽기를 끄지 않게 한다.
- 2026-10-25 "Locating a project kept the old root's selection"과 2026-12 root-dropping 항목: root를 떠나는 경로에서 목록 전체를 지운다.
- 2026-12 "Renderer-reported state in main is reset by hand in each window listener": main의 선택 목록 reset을 기존 선택 reset과 같은 곳에 묶는다.

## 초안

- `.doan/canvases/00-upcoming/board-multi-select.html`(`/design-draft`)
  - 여러 outline과 묶음 박스, 여러 개일 때 bubble, inspector의 'N selected'와 Mixed 행·tooltip, Measuring, board menu의 비활성 사유, 33번째 토스트, 하나만 잃은 reload 토스트를 그린다.
- 구현 뒤에는 `03-canvas/`로 옮긴다(docs/DIRECTORY.md).
- canvas ID와 frame ID는 초안을 그린 뒤 여기에 적는다.

## 한계

- 키보드로 다중 선택하는 방법은 없다. board menu(Shift+F10)는 지금 선택에 대해 열린다.
