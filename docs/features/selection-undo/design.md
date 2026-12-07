# 선택 undo/redo — design

## 영향 받는 구성 요소

- **app (renderer)**: `CanvasController.ts`가 캔버스 키별 선택 기록을 갖는다. 사람이 만든 선택을 기록하고, undo/redo 명령을 받으면 기록 단계의 anchor 목록을 `select-anchor`로 보낸다(빈 단계는 `clear`).
- **app (main)**: `index.ts`의 `editHistory`가 Edit > Undo/Redo의 경로를 정한다. 순서는 다음과 같다.
  1. 칩 필드면 지금처럼 `historyUndo`/`historyRedo` `beforeinput`을 보낸다.
  2. 포커스가 편집 가능한 필드면 `webContents.undo()`/`redo()`를 부른다. 캔버스 iframe과 그 안의 iframe도 포함한다.
  3. 포커스된 창이 메인 창이면 기존 `menu-command` 채널로 `undoSelection`/`redoSelection`을 보낸다.
  4. 그 밖이면 지금처럼 `webContents.undo()`/`redo()`를 부른다.
- **canvas script, `canvasMessage.ts`**: 바뀌지 않는다.
- **CLI, skills, formats**: 바뀌지 않는다. 선택 메시지는 내부 메시지이고 persisted schema, socket, CLI 계약에 없다(ARCHITECTURE §3 'Selection').

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. **`selectionHistory.ts`** (새 파일, renderer). 테스트는 `selectionHistory.test.ts`다.
   - `type SelectionHistory = { entries: AnchorRequest[][]; index: number }`. `entries[0]`은 캔버스를 열었을 때의 선택이고, 빈 목록일 수 있다.
   - `recordPerson(history, anchors)`: 사람이 만든 새 선택을 `index` 뒤에 붙이고 redo 단계를 버린다. `entries[index]`와 같은 목록이면 바꾸지 않는다. 100단계를 넘으면 앞에서 버린다.
   - `undoStep(history, current)`: `current`(지금 선택의 anchor 목록)가 `entries[index]`와 다르면 `entries[index]`를 돌려주고 `index`는 그대로 둔다(spec 4). 같으면 `entries[index - 1]`과 새 `index`를 돌려주고, 없으면 `null`이다.
   - `redoStep(history)`: `entries[index + 1]`과 새 `index`. 없으면 `null`이다.
   - `sameAnchors(a, b)`: 두 anchor 목록이 같은지 비교한다(순서 포함).
2. **`selectionHistoryAllowed(state)`** (`findRules.ts`, 테스트 `findRules.test.ts`): `findAllowed`(캔버스 페이지, problem overlay, modal, 열린 overlay, pick, capture)에 다음을 더한다: Select 도구, Space·텍스트·label·선택 drag 없음, reanchor 대기 없음, 잠긴 페이지 아님.
3. **`editHistoryRoute(input)`** (`editMenu.ts`, 테스트 `editMenu.test.ts`, Electron import 없음): 입력은 `{ chipField, editableFocus, mainWindow }`이고 결과는 `"chip" | "native" | "selection"`이다.
4. **`historyReply(message, pending, current)`** (`selectionHistory.ts`): 대기 중인 undo/redo의 응답을 판정한다. 결과는 다음 셋 중 하나다.
   - `apply`: 찾은 노드를 선택으로 적용한다.
   - `skip`: 전부 사라졌거나 결과가 `current`와 같다. 같은 방향으로 한 단계 더 간다.
   - `ignore`: seq가 다르거나 `kept`, `refused` 응답이다.

## 사람 변경 판단 (응답 필드가 아니라 renderer가 보낸 seq로)

응답의 `answer` 필드로는 사람의 변경을 구분할 수 없다. 응답 경로마다 다음과 같다.

| 동작 | 응답 |
|---|---|
| Esc step | `answer: "select-parent"` (`canvasScript.ts` select-parent) |
| Find ⌘Return, 인스펙터 element menu | `answer: "select-anchor"` (`CanvasController.ts` `selectElement`) |
| frame drawer, frame label pick | `answer` 없음. `pickFrameCommand` seq로 구분한다(`commandReply`) |
| 여러 개 Esc 해제 | renderer의 `escapeNow`가 지우고, 캔버스 `clear`는 응답하지 않는다 |

규칙은 다음과 같다.

- **기록하지 않는 응답**: `kept`, `refused`, 그리고 system seq에 대한 응답이다. system seq는 `reanchorSeq`, `controlSelected.seq`, 새로 두는 `historySeq`(대기 중인 undo/redo)다.
- **기록하는 응답**: 그 밖에 적용한 `select`는 사람의 변경이다.
- **renderer가 직접 지우는 경우**: 응답 없이 renderer가 지우는 곳 중 사람의 동작인 `escapeNow` 전체 해제와 빈 곳 클릭 해제는 그 자리에서 `recordPerson(history, [])`를 부른다. Hand, pick, `anchorLost`, 캔버스 전환으로 지우는 것은 기록하지 않는다.

캔버스가 선택 메시지를 위조할 수 있으므로(ARCHITECTURE 'Untrusted messages') 응답에 출처 태그를 붙이지 않는다. renderer가 보낸 seq만 믿는다.

## 흐름

1. **사람의 변경**: 사람이 선택을 바꾼다 → 응답을 적용한 뒤 위 규칙으로 사람의 변경이면 `recordPerson(history, anchorRequests(selections))`를 부른다.
2. **⌘Z 입력**: main 메뉴 click → `editHistoryRoute` → `selection`이면 `menu-command` `undoSelection`을 보낸다. renderer는 `selectionHistoryAllowed`가 거짓이면 버린다. 참이면 요청 횟수를 큐에 쌓는다(spec 5).
3. **큐 처리**: 대기 중인 history 명령이 없을 때 큐에서 하나를 꺼낸다.
   - `undoStep`/`redoStep`으로 대상 단계를 정한다.
   - 대상이 빈 목록이면 `clear`를 보내고 바로 적용한다. `clear`는 응답이 없으므로 `index`도 바로 옮긴다.
   - 그 밖이면 `select-anchor {anchors}`를 보내고 `historySeq`를 기록한다. `transition()`과 `personActive(true)`를 부르므로 Following이 멈춘다(spec 9).
4. **응답 처리**: 응답이 `historySeq`의 것이면 기존 lost 분기(`CanvasController.ts` `anchorLost`, 토스트)보다 먼저 `historyReply`로 판정한다. reanchor 분기를 먼저 처리하는 것과 같은 방식이다.
   - `apply`: 선택을 적용하고 `index`를 옮긴다. 단계의 anchor는 그대로 둔다.
   - `skip`: 다음 단계로 다시 보낸다. 더 갈 단계가 없으면 ⌘Z 이전 선택을 다시 보내 복원한다. 캔버스가 이미 `drop()`했기 때문이다. `index`는 그대로 둔다.
   - `ignore`: 버린다.
5. **알림**: 적용이 끝나면 status를 "N selected" 또는 "Nothing selected"로 알린다(spec 7).
6. **대기 무효화**: history 응답 전에 사람이 다른 선택을 만들면 대기 중인 history 명령과 큐를 버린다. reload의 새 문서 토큰이나 seq 초기화가 오면 대기 중인 명령과 큐를 버리고 기록은 유지한다.

## 기록 수명

- 키는 `findHostKey(state.open)`이다. 캔버스 ID가 있으면 ID, 없으면 경로를 쓴다.
- 이 키가 바뀌면 기록을 지운다. 다른 캔버스, 다른 root, 같은 경로의 다른 ID가 해당한다. load 실패도 지운다.
- 키가 같으면 유지한다. 같은 ID의 이동과 reload, Overview·Home·Settings에 갔다가 같은 캔버스로 돌아오는 경우가 해당한다.
- 선택 목록을 지우는 다른 규칙(Hand, pick, `anchorLost`, `clear` 이유; `selection.ts` `selectionAfter`)은 기록을 지우지 않는다.

## 형식 변경

없다. 캔버스 script와 `canvasMessage.ts`가 바뀌지 않는다. `MenuCommand` 유니온(`index.ts`)과 preload의 같은 목록에 값 둘을 더하는 것은 앱 내부 IPC다.

## Conventions 영향

없다. ARCHITECTURE §1 'Conventions'와 `doan check` 규칙을 바꾸지 않는다.

## 결정 영향

- ARCHITECTURE §7 App menu의 'Undo/Redo' 규칙을 바꾼다. 경로는 칩 필드 → 편집 가능한 필드(포커스된 frame 포함) → 메인 창 선택 기록 → 그 밖의 `webContents.undo()` 순이다. 메뉴는 여전히 click 항목이고 role이 아니다.
- PRODUCT §5 item 4 'Selection'에 undo/redo 규칙을 추가한다. "There is no marquee, ⌘A or keyboard way to select several."는 undo/redo 예외를 넣어 고친다(예: "…other than Undo and Redo of an earlier selection").
- **포커스 판단**: 캔버스 iframe은 sandbox OOPIF다(ARCHITECTURE §3 'Canvas rendering'). top 문서의 `activeElement`는 iframe 요소이므로 main이 판단한다. 방법은 다음과 같다.
  - Electron 45의 `webContents.focusedFrame`이 top frame이 아니면, 그 frame에서 `executeJavaScript`로 `activeElement`가 편집 가능한지 확인한다. 실패와 timeout은 catch한다.
  - 판단 규칙은 `selection.ts` `editableTarget`과 같다.
  - main은 이미 캔버스 frame에 스크립트를 넣고 있다(`index.ts` canvas frame 주입). nested iframe도 같은 방법으로 덮는다.

## PoC 의존

task 1에서 `.scratch/runtime-test/selection-undo-poc/poc.ts`로 격리 앱 프로브를 실행해 통과했다(real-state verification passed). 화면 잠금(`IOConsoleLocked: true`) 환경이라 시스템 HID 대신 격리 `BrowserWindow`의 `RenderWidgetHostViewCocoa` `keyEvent:`에 `CGEventCreateKeyboardEvent` 기반 `NSEvent`(⌘Z: `keyCode=6`, `flags=0x100000`; ⇧⌘Z: `flags=0x120000`)를 직접 보내 Chromium OOPIF → Blink → `UnhandledKeyboardEvent` → `NSMenu` accelerator 경로를 확인했다.

- **accelerator 도착 (통과)**: (a)–(d) 네 상태 모두 ⌘Z와 ⇧⌘Z가 키 한 번당 main의 `Edit > Undo`/`Edit > Redo` click(`triggeredByAccelerator: true`)에 정확히 1회 도착한다. 캔버스 script에서 ⌘Z를 넘기는 별도 경로는 필요 없다.
  - (a) `section.area`: `Undo` 1회, `Redo` 1회
  - (b) Option-click 캔버스 비편집 요소(`button#non-field`, OOPIF): `Undo` 1회, `Redo` 1회
  - (c) Option-click 캔버스 `<input>`(`#canvas-input`, OOPIF): `Undo` 1회, `Redo` 1회
  - (d) Option-click 캔버스 안 nested `<iframe srcdoc>`의 `<input>`(`#nested-input`, `about:srcdoc`): `Undo` 1회, `Redo` 1회
- **포커스 판단 및 입력 undo/redo (통과)**:
  - (a) `focusedFrame === mainFrame`, `SECTION.area` → `editable: false`
  - (b) `focusedFrame` = 캔버스 `poc.html`, `top.activeElement = IFRAME`, `frame.activeElement = BUTTON#non-field` → `editable: false`
  - (c) `focusedFrame` = 캔버스 `poc.html`, `frame.activeElement = INPUT#canvas-input` → `editable: true`. `init` → `initxyz` → ⌘Z(`webContents.undo()`) → `init` → ⇧⌘Z(`webContents.redo()`) → `initxyz`
  - (d) `focusedFrame` = `about:srcdoc`, `frame.activeElement = INPUT#nested-input` → `editable: true`. `ninit` → `ninitabc` → ⌘Z(`webContents.undo()`) → `ninit` → ⇧⌘Z(`webContents.redo()`) → `ninitabc`

## 관련 postmortem

- 2026-10 "Alt or pointer exit between a frame/path pick, reload reanchor or canvas click and its selection reply…": 선택 응답과 hover의 seq를 섞으면 선택 응답을 잃는다. history 명령은 선택 seq로 보낸다.
  - 같은 항목의 Recurrence(comments-ui): 보낸 명령을 응답 수락으로 보지 않는다. `index`는 응답을 적용한 뒤에 옮긴다. 응답이 없는 `clear`만 예외다.
- 2026-11 "a canvas that replaced its own document at the same URL… ignored clicks": 같은 URL의 새 문서 토큰은 seq를 초기화하고 reanchor한다. 이 경우 대기 중인 history 명령과 큐는 버리고 기록은 유지한다.
- 2026-10 "Undo of a removal stayed valid while the next removal was being saved": 대기 중인 undo가 다음 동작에 밀렸으면 그 undo는 무효다. 사람의 새 선택이 대기 중인 history 명령을 버린다.

## 한계 (기록만)

- 같은 anchor가 reload 뒤 다른 노드를 가리킬 수 있다(`data-doan-id` 없이 selector만 있는 요소, 같은 `data-doan-id`가 둘인 경우). reload 재anchor와 같은 한계다(ARCHITECTURE §3 'Selection lifetime').
- 같은 canvas ID를 가진 파일이 둘이면(`duplicate_canvas_id`) 두 파일이 같은 키를 쓴다. 한쪽을 보다가 다른 쪽을 열어도 기록이 남는다.
- 사람이 같은 노드를 Shift-click으로 넣고 빼면 단계가 두 개 생긴다. Figma와 같다.
- 포커스를 옮기지 않고 선택을 바꾸는 경로(composer에 포커스를 둔 채 frame label을 우클릭)에서 누른 ⌘Z는 composer로 간다. 포커스 기준 규칙에 따른 의도된 동작이다.
- 캔버스 자신의 스크립트가 ⌘Z keydown에 `preventDefault`를 부르면 accelerator가 막힐 수 있다.

## UI draft

새 화면이나 시각 요소가 없으므로 `/design-draft`는 건너뛴다. 새 문구는 status 알림 "Nothing selected" 하나다(clarify preset을 읽고 "N selected"와 같은 형식으로 정했다).
