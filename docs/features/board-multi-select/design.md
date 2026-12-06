# 보드 다중 선택 — design

## 근거 (Figma)

Figma Help Center를 읽고 확인한 것과 확인하지 못한 것이다. 승격할 때는 출처 링크만 남긴다.

- 확인했다
  - ⇧-클릭으로 추가한다: "Hold Shift and click on another object."
    (https://help.figma.com/hc/en-us/articles/360040449873-Select-layers-and-objects)
  - 고른 것을 다시 ⇧-클릭하면 뺀다: "Click an object a second time while holding Shift to remove it from the current selection." (같은 문서)
  - 다른 container에 있는 것도 함께 고른다: "Select multiple layers across frames, groups, and sections"
    (https://help.figma.com/hc/en-us/articles/21635177948567)
  - Esc는 선택을 모두 지운다: "To clear your selection entirely: … Esc" (첫 문서)
  - Measuring은 bounds 기준이다(https://help.figma.com/hc/en-us/articles/360039956974-Measure-distances-between-layers).
- 문서에 없다
  - ⇧-클릭이 일반 클릭의 부모 우선 규칙을 따르는지, 부모와 자식을 함께 고를 때 어떻게 하는지
  - 여러 개를 골랐을 때의 묶음 박스와 W×H 표시
  - 속성 패널의 'Mixed' 표시
  - 여러 개를 골랐을 때 Measuring의 기준

  이 항목은 사용자가 spec '결정'에서 정했다. Figma 실제 앱의 동작이라고 단정하지 않는다.

## 영향받는 구성 요소

### canvas script (`app/src/main/canvasScript.ts`)

- Select의 click 처리기는 지금 `shiftKey`를 읽지 않는다. Picker만 읽는다(`pickAt`, `:1093`). 키 처리기 하나는 `shiftKey`가 있으면 return한다(`:1604`).
- ⇧-클릭, ⇧⌘-클릭, label ⇧-press를 받아 `toggleSelection`을 부른다. Picker 쪽은 바꾸지 않는다.
- 선택 노드를 목록으로 둔다.
  - 다음 클릭의 frame 단계(`frameStep`)는 클릭 지점을 품은 선택 노드를 기준으로 계산한다. 그런 노드가 없으면 마지막 선택이 기준이다.
  - 선택된 노드를 ⇧ 없이 클릭하면 그 노드 하나로 줄인다.
- hover는 ⇧의 상태를 반영하고, ⇧를 누르거나 뗄 때 다시 계산한다.
- 선택 드래그는 선택된 노드 아무거나에서 시작한다. ⇧-press는 시작하지 않는다.
- `select` 메시지는 목록(최대 32)을 싣는다. 상한은 여기와 `canvasMessage.ts`에 함께 두고, 테스트로 같은 값인지 고정한다(ARCHITECTURE 'Caps', `canvasScript.test.ts:2889`의 방식).

### renderer

- canvas-find(#541)와 같은 `CanvasController.ts`·`canvasMessage.ts`·`App.tsx`를 고친다. find의 seq 채널과 find bar의 Esc 소비는 그대로 두고, ⌘Return 선택은 단일 선택 경로(`select` 하나)로 목록을 바꾼다.

- `canvasMessage.ts`: 목록을 파싱하고 상한 32를 건다.
- `selection.ts`: `SelectionView` 목록과 마지막 선택을 둔다. reload 뒤 남은 목록과 토스트 종류를 계산한다.
- `CanvasController.ts`
  - outline을 여러 개 그리고 묶음 박스의 rect를 계산한다.
  - reload reanchor는 `select-anchor` 명령에 앵커 목록을 싣는다. 지금은 앵커 하나다(`:2077`, `:2112`, `this.reanchor`).
  - Esc는 `escapeAction(count)`가 고른 명령을 보낸다.
- `bubbleItems.ts`·`BubbleAdd.tsx`: 여러 개일 때 bubble의 내용과 접근성 이름을 정한다.
- `measure.ts` 호출부: 묶음 박스를 기준으로 재고, 선택된 노드와 그 자손에서는 재지 않는다.
- `boardMenu.ts`: 여러 개일 때 항목, 비활성 사유, 우클릭 판정(어느 선택 노드든 그 안이면 유지), Shift+F10 위치(묶음 박스)를 정한다.
- `zoomControl.ts`·`prototypePlay.ts`: Zoom to selection은 묶음 박스를 쓰고, toolbar Play는 여러 개면 drawer를 연다.
- `inspectorRows.ts`·`inspectorReads.ts`·`InspectorPanel.tsx`: 묶음 요청을 보내고 Mixed로 합친다. 다중 안 변화와 새 선택을 구분한다. row tooltip을 `align="end"`로 바꾼다(단일 선택 포함, `InspectorPanel.tsx:292`).
- `boardExport.ts`·`BoardContextMenu.tsx`: 여러 개 WebP 내보내기(폴더 선택, 차례로 쓰기, 이름 충돌 `-2`, 진행·결과 토스트). main의 WebP 저장 경로(save panel, 쓰기)에 폴더 선택과 여러 파일 쓰기를 더한다. 한 canvas에 board export는 한 번에 하나라는 규칙은 묶음 전체에 적용한다.
- `canvasChip.ts`·`canvasChipDrag.ts`·`selectionDrag.ts`: chip이 될 수 없는 대상을 건너뛰고 여러 chip을 한 번에 넣는다. ⌘Z 한 번으로 되돌리고, ghost는 'N items'다.
- polite status: 목록이 바뀌면 'N selected'를 읽어 준다.
- 토스트: 33번째 거절, chip 건너뜀, reload로 일부·모두 잃음.

### main

- `index.ts`: `selection:set` IPC가 목록을 받는다. 지금은 `validateSelection(value)`로 하나만 받는다(`:1811-1813`). 잘못된 입력이 오면 목록 전체를 지운다. preload(`app/src/preload/index.ts`)도 같이 바꾼다.
- `runtime.ts`
  - v14 `active` handler를 둔다. v14는 v1처럼 두 token(runtime, conversation)을 모두 받는다(`answerLine`의 conversation 허용 목록).
  - v1 요청에는 지금처럼 단일 `selection`으로 답한다.
- `inspector.ts`(CDP collector)
  - `inspect:get`이 `selectors: string[]`(1–32)를 받는 묶음 요청을 받는다. 지금은 `exactKeys(["selector","canvas","seq"])`로 하나만 받는다(`:29`).
  - 묶음 하나는 DOM/CSS enable·disable을 한 번 하고 2 s 예산 하나 안에서 돈다. 큐 규칙("a queued request that a newer one overtook … answers `unavailable`", `:177-178`)은 묶음 단위로 적용한다.
  - `inspect.ts`는 순수 resolver라서 바꾸지 않는다.
  - `senderAllowed.ts`도 같이 바꾼다.
- `controlTools.ts`·`controlOperations.ts`
  - `doan_get_view`의 selection에 목록을 싣는다.
  - `doan_change_selection`은 하나만 고른다. 여러 개일 때 `parent`는 clear다.
  - `doan_get_element_tree`는 마지막 선택의 frame을 읽는다.

### CLI (`cli/internal/cli/active.go`)

- v14로 요청한다. `selections`를 받아 `selection = selections[last]`를 만들고, envelope에 둘 다 넣는다.
- 예전 app이 v14를 모르면 v1 `bad_request`로 답하고, CLI는 이를 `app_protocol_mismatch`로 읽는다(ARCHITECTURE:312). 이때 v1로 한 번 더 요청해 단일 `selection`만 낸다.
- 사람용 출력은 개수와 목록을 보인다. 형태는 기존 출력의 스타일을 따른다.

### eval

- `eval/lib/socket.ts`의 fake app은 지금 v1 `active`만 검증하고 답한다(`:31`, `:53-71`, `:600`). v14 검증과 답을 더하고 `socket.test.ts`로 고정한다. 없으면 `doan active`를 쓰는 agent-eval 시나리오가 모두 깨진다.

### skill·prompt

- `cli/internal/cli/skill.md`: `doan active` 설명에 한 줄을 더한다. "이것들"은 `selections` 전체이고, 항목에는 html·text가 없다(agent rule A).
- `app/src/main/conversation/prompt.ts`: `doan active` 문구에 같은 한 줄이 필요한지 확인한다.

### viewer

- 바꾸지 않는다(spec 비목표). PRODUCT에 viewer는 하나만 고른다고 적는다.

## 순수 함수 (`/tdd` 대상)

1. `toggleSelection(list, target, { contains, cap: 32 })` → `{ list } | { refused: "cap" }`
   - 이미 있으면 뺀다.
   - 없으면 조상·자손을 빼고 맨 뒤에 더한다. 결과가 32 이하면 받고, 넘으면 refused를 돌려준다.
   - `contains`는 DOM 관계를 주입받는다. `frameStep`·`escapeTarget`처럼 export하고 `canvasScriptSource`의 `lib`으로 주입하며, `canvasScript.test.ts`에서 직접 테스트한다.
2. `stepBase(list, hit, contains)`: 클릭 지점을 품은 선택 노드를 돌려주고, 없으면 마지막 선택을 돌려준다(canvas script `lib`).
3. `unionRect(rects)` → 묶음 박스. clip이 반영된 rect를 받는다.
4. `bubbleItems({ count, … })`: 여러 개면 `[count, size, add, inspect]`이고 play는 없다.
5. `boardMenuItems(targets, state)`·`contextKeeps(targets, hit)`
   - 여러 개면 add·zoom·webp는 쓸 수 있다(webp는 폴더 하나에 대상마다 파일 하나, spec 결정 23).
   - play·prototype은 선택에 prototype으로 표시된 frame이 섞였을 때만 보이고, 그때 사유와 함께 비활성이다.
   - 우클릭 지점이 어느 선택 노드 안이면 선택을 유지한다.
   - 사유 문구는 `/design-draft`에서 `clarify` preset을 읽고 정한다.
6. `mergeInspectRows(rowsPerNode)` → 행 목록, `mixed` 표시, 값별 개수(지정 안 함 포함, 많으면 '+N more')
   - 합집합 순서는 기존 그룹·행 순서를 따른다.
   - side·corner로 나뉜 행은 지금의 token 판정을 거친 표시값끼리 비교한다.
   - 한 노드라도 읽기에 실패하면 전체를 실패로 처리하고 Retry를 보인다. 찾지 못한 노드는 목록에서 빠진 것으로 본다.
7. `inspectKeep(prev, next)`: 다중 안의 변화는 행을 유지하고, 하나↔여러 개로 바뀌면 새 선택으로 본다.
8. `measureTarget(selection, union, hover, contains)`: hover가 선택된 노드이거나 그 자손이면 null을 돌려주고, 아니면 묶음 박스와의 측정 대상을 돌려준다.
9. `escapeAction(count)` → `clear | select-parent`: renderer에 둔다. `escapeTarget`은 canvas script에 그대로 둔다.
10. `selectionAfterReload(list, found)` → 남은 목록과 토스트 종류(`none | some | all`)
11. `chipTargets(list, composer)` → 넣을 대상, 건너뛴 개수, 비활성 사유
    - chip이 될 수 없는 대상은 건너뛴다.
    - 이미 있는 곳은 한 번만 센다.
    - 남은 자리가 모자라면 사유를 돌려준다.
    - 지금의 단일 Add to message 판정을 일반화한다.
12. `activeResult(list, root)` → `{ selections }` 또는 `{}`: 소유 root가 아니거나 비어 있으면 `{}`. 항목에는 root를 싣지 않는다. 마지막 항목만 html·text를 가진다.

13. `webpBatchNames(targets, stem)` → 대상별 파일 이름(겹치면 `-2`, `-3`). `webpBatchSummary(results)` → 진행·결과 토스트 문구와 실패 목록.
## 형식 변경

- `schema/app-socket.v14.schema.json`을 새로 만든다. 지금 최신은 v13이고, 번호는 병합 시점에 `ls schema`로 다시 확인한다.
  - `active` 요청과 응답만 담는다.
  - 응답 `result`는 `selections`(1–32개)만 싣고, 비면 `{}`다. 항목은 v1 `$defs/selection`을 absolute `$id`로 참조하고 `root`를 뺀다. v3가 v4 `frameId`를 참조하는 방식을 따른다(ARCHITECTURE §11).
  - 마지막이 아닌 항목에는 `html`·`text`가 없다.
- v1 응답은 `additionalProperties: false`라서 v1에 필드를 더하면 예전 CLI가 깨진다. 그래서 버전을 올린다. app은 v1 요청에 지금처럼 답한다.
- 64 KiB 응답 한도: 상한은 code point 수라서 한글처럼 여러 byte인 문자나 JSON이 escape하는 제어 문자로 채우면 32개 응답이 64 KiB를 넘는다(71 KB, 311 KB). 사용자 확정: app은 직렬화한 응답(줄바꿈 포함, UTF-8 byte)이 한도를 넘으면 가장 먼저 고른 항목부터 빼고, 마지막 항목(html·text 포함)은 늘 남긴다. 뺀 개수는 `omitted`(1 이상, 뺐을 때만)로 싣는다. CLI는 `--json`에 그대로 내고 사람용 출력에 적는다. 여러 byte 문자와 escape 최악 입력으로 테스트해 고정하고(`runtime.test.ts`), 이 결정을 ARCHITECTURE §4에 적는다.
- 등록: `schema/embed.go`, `app/src/formats/validate.ts`, `cli/internal/formats/validate.go`
- fixture: `schema/fixtures/app-socket-v14/`
  - valid: 1·2·32개, `{}`
  - valid에 `omitted`가 있는 응답, invalid에 33개, 항목의 `root`, 마지막이 아닌 항목의 `html`, `omitted: 0`, `selections` 없는 `omitted`
  - TS와 Go가 모두 읽는다(`app/src/formats/validate.test.ts`, `cli/internal/formats/validate_test.go`).
- CLI envelope: `doan active --json`의 `result`에 `selections`가 더해진다. 기존 `selection`은 그대로다.
- `.doan/config.json`과 `runtime.json`은 바뀌지 않는다.

## 규칙·결정 영향

- ARCHITECTURE §1 Conventions의 agent rule A에 `selections`를 더한다. `doan check` 규칙은 없다.
- ARCHITECTURE §3 'Selection'
  - "one app-wide, memory-only selection"이 "selection list"로 바뀐다. lifetime 규칙(root 전환, 다른 canvas, Hand, pick에서 clear)은 목록 전체에 그대로 적용한다.
  - seq 규칙도 그대로다. 목록을 바꾸는 ⇧-클릭도 selection seq를 올리고, hover seq는 올리지 않는다.
- ARCHITECTURE §4 'App-socket credentials'(v14 conversation 허용), `doan active` 절, 64 KiB 판단, §11 버전 목록·fixture 범위·Exception 문장, §12 `doan active` 출력 줄
- PRODUCT §5 item 4: 'Not offered: the values of several elements at once'를 지우고, viewer는 하나만 고른다는 문장을 더한다. 'Board menu' Export as WebP…에 여러 개 내보내기를, 'Inspector' 'Tooltip'에 오른쪽 끝 정렬을 더한다.
- serving scope, sandbox iframe, 토큰, git에는 영향이 없다. html·text는 계속 untrusted data다.
- **agent-eval**: skill 문구와 CLI 출력이 바뀐다. `doan active`를 쓰는 R8e·R13b를 돈다(AGENTS.md 'Workflow').
- **control-eval**: `doan_get_view` 출력, `doan_change_selection`, `doan_get_element_tree`가 바뀐다. C3·C3b·C4를 돈다(`/control-eval` 표).

## PoC 의존

T0에서 확인한다. 결과가 초안에 영향을 주면 T1 앞에 반영한다.

1. Select의 click 경로에서 ⇧-클릭이 trusted click으로 `shiftKey`를 싣는지 본다. `:1604` 경로나 macOS의 텍스트 선택 확장이 끼어들지 않는지도 본다.
2. 32개 선택에서 outline·묶음 박스를 다시 그리는 비용(pan·zoom·reload)
3. 32개 묶음 inspector 읽기가 2 s 예산 안에서 끝나는지, 300ms 표시 기준과 비교해 어떤지

## 피해야 할 함정 (postmortem)

- 2026-12-02 "A review finding to add the canvas scroll to selection drag points would have moved the ghost chip by that scroll": 여러 개 드래그에서도 ghost 좌표에 canvas scroll을 더하지 않는다.
- 2026-12-03 "A selected heading, paragraph or button label could not be dragged as a chip at all": 드래그 시작 판정은 선택된 노드 아무거나에서 같은 규칙으로 한다.
- 2026-11-26 "A canvas that reloaded its own document ignored clicks and kept the old selection until the next command", 2026-10-23 "Hover commands discarded pending selection replies": ⇧-클릭 응답도 selection seq 채널을 쓰고 hover와 섞지 않는다.
- 2026-10-23 "Anchor measurement preceded selected-node recovery": reload 때 모든 노드의 reanchor가 끝난 뒤 rect를 잰다.
- 2026-11-19 "Hover and selection outlines of a clipped element reached across neighbouring frames": 묶음 박스는 clip이 반영된 rect로 계산한다.
- 2026-11-18 "A timed-out inspector read's late cleanup turned the DOM agent off under the next read": 여러 노드 읽기를 한 묶음 요청으로 하고, 늦게 끝난 정리가 다음 묶음을 끄지 않게 한다.
- 2026-10-25 "Locating a project kept the old root's selection", 2026-12-04 "Locating a moved project hid its conversations": root를 떠나는 경로에서 목록 전체를 지운다.
- 2026-12-06 "The sidebar snapshot outlived a crashed or reloaded renderer": renderer가 알려 준 상태를 main이 listener마다 손으로 reset한다. 선택 목록의 reset은 기존 선택 reset과 같은 곳에 묶는다.

## 초안

- 경로는 `.doan/canvases/00-upcoming/board-multi-select.html`, canvas ID는 `board-multi-select`, 폭은 1600이다. 구현 뒤에는 `03-canvas/`로 옮긴다(docs/DIRECTORY.md).
- frame
  - `multi-selection`: 떨어진 top-level frame 두 개를 고른 상태다. 노드마다 outline을 그리고, 묶음 박스에도 같은 outline을 그리며, 그 아래에 bubble 하나를 둔다. 비교용으로 단일 선택 bubble을 shipped 그대로 그린다.
  - `shift-hover`: ⇧를 누른 채 hover할 때 더할 대상과 뺄 대상을 보여 준다. 부모·자식 대체 전후도 그린다.
  - `bubble-states`: 여러 개일 때 bubble의 기본, Add to message 비활성과 사유, focus ring, inspector가 양보한 상태(Show inspector 비활성)
  - `inspector-mixed`: 'N selected' 헤드, 같은 값과 Mixed 행, Mixed tooltip(값별 개수, 'Not set', '+N more'), Reading styles, 읽기 실패와 Retry. row tooltip은 row 아래 오른쪽 끝에 맞춘다. 단일 선택의 token row tooltip 타일을 shipped와 달라진 점으로 표시해 함께 그린다.
  - `measuring-union`: Option을 누른 채 묶음 박스부터 사이 frame까지 잰다. 선택된 노드 위에서는 재지 않는다.
  - `board-menu-multi`: 여러 개일 때 board menu의 항목과 비활성 사유, 접근성 이름. Export as WebP…는 이름을 그대로 두고 쓸 수 있다. 폴더 sheet 타일(파일 이름 목록, `-2` 충돌)과 토스트 타일(진행 "Exporting 2 of 5", 성공 "Exported 5 as WebP."와 Show in Finder, 일부 실패 "Exported 4 of 5. Couldn’t export “divider”. …"와 Show in Finder, 두 개가 서로 다른 사유로 실패, 모두 같은 사유로 실패 "Couldn’t export 5 as WebP. Doan couldn’t draw the canvas. Try again.")을 함께 그린다. 결과 토스트의 규칙: 실패한 대상은 고른 순서대로 이름과 사유를 적는다. 모두 같은 사유로 실패하면 "Couldn’t export N as WebP. <사유>" 한 문장으로 쓴다. 폴더 sheet에는 파일 목록이 없다(macOS 폴더 패널은 쓸 파일을 보이지 못한다). 초안은 목록을 sheet 옆 설명으로 둔다.
  - `drag-ghost`: 'N items' ghost를 composer로 끈다. 놓은 뒤 chip이 들어간 결과와 건너뜀 토스트를 그린다.
  - `toasts`: 33번째 거절, chip 건너뜀, reload로 일부·모두 잃음, polite status 문구
- 문구의 단수·복수형
  - chip 건너뜀: "1 of 4 selected wasn’t added. Only frames and what’s in them can go in a message." / "2 of 4 selected weren’t added. Only frames and what’s in them can go in a message."
  - reload로 일부 잃음: "2 of 5 selected are no longer in the canvas." / "1 of 5 selected is no longer in the canvas."
- 결정(사용자 확정)
  - 묶음 박스는 Figma를 따른다. 근거는 사용자가 보여 준 Figma 다중 선택 스크린샷이다. 모든 선택 노드를 감싸는 박스에 shipped 선택 outline(`.mark`: 1.5px solid `--text-accent`)을 그대로 쓴다. 노드마다 자기 outline을 유지한다. 크기 조절을 하지 않으므로(PRODUCT §3 Out of scope 1) 모서리 핸들은 없다. size bubble은 shipped 모양 그대로다. Measuring 중에는 이 박스 안쪽에 1px 빨간 inset 선을 더한다.
  - board menu의 Play prototype과 Export prototype…은 prototype으로 표시한 frame이 선택에 하나 이상 있을 때만 보이고, 이때 사유와 함께 비활성이다. 하나도 없으면 menu에 없다.
  - 사용자 확정 (2026-12-06): 초안 확정, 위 두 변경 반영 조건. 두 변경은 row tooltip의 끝 정렬(단일·다중)과 여러 개의 Export as WebP…(폴더 하나, 대상마다 파일 하나)다.
- 토큰이 없는 리터럴: 없다(묶음 박스는 선택 outline의 토큰과 스타일을 그대로 쓴다).
- polite status의 'Selection cleared'처럼 결정에 없는 문구는 그리지 않았다.

## 한계

- 키보드로 다중 선택하는 방법은 없다.
- 조상·자손 대체는 outline으로만 보인다. 빠진 노드가 화면 밖이면 알아채지 못할 수 있다.
- 예전 skill을 쓰는 에이전트는 마지막 선택 하나만 본다.
- `selections` 항목에는 html·text가 없다. 에이전트는 selector나 doanId로 파일에서 읽는다.
- reload 사이에 selector가 다른 노드를 가리켜 두 앵커가 같은 요소나 조상·자손으로 풀리면, 1 s 마감까지 기다린 뒤 답하고 결정 4의 불변식이 잠깐 깨질 수 있다(B1 리뷰 ⚪2).
- 여러 개 WebP 내보내기는 폴더 sheet에서 고르므로, 같은 이름의 파일을 묻지 않고 통째로 바꾼다(spec 결정 23). 단일 export의 저장 sheet처럼 'Replace?'를 묻지 않는다(D 리뷰 🟡4).
- 여러 개 WebP 내보내기 결과 토스트는 실패한 대상을 모두 적으므로, 32개 중 많은 수가 서로 다른 사유로 실패하면 길어진다(D 리뷰 ⚪3).
- 여러 개 중 CDP가 찾지 못한 노드는 inspector에서 빠진 것으로 본다. 그래서 헤드는 'N selected'인데 Mixed tooltip은 그보다 작은 수로 'Mixed across M selected'를 적을 수 있다(C 리뷰 🟡3).
