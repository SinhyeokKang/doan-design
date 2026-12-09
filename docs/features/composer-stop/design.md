# 컴포저 Stop으로 턴 중단 통일 — design

## 영향 범위

- **앱(렌더러)만**. main의 `interrupt(id, turnId?)`는 백그라운드 멈춤(turnId를 지정)과 턴 멈춤(turnId 없음)을 이미 나눠 처리하고, 백그라운드 분기를 holding 분기보다 먼저 검사한다(`app/src/main/conversation/service.ts` `interrupt`). 렌더러가 슬롯에서 어느 쪽을 부를지만 바꾸면 된다. 턴 Stop의 범위(턴과 백그라운드 작업을 함께 끝냄)는 그대로다.
- CLI, 스킬, 포맷(`.doan/config.json`, CLI 응답, `runtime.json`, 앱 소켓 메시지): 변경 없음.

### 바뀌는 곳

| 파일 | 변경 |
|---|---|
| `app/src/renderer/composerRules.ts` | `composerAction`에 `background: boolean` 입력을 더한다. 백그라운드 작업이 있고 보낼 내용이 없으면 `stop`, 있으면 지금 규칙(idle → send, limited → queue, holding → queue). waiting이면 내용과 상관없이 `stop`이다. `ComposerTurn`은 바꾸지 않는다 |
| `app/src/renderer/DockedComposer.tsx` | 백그라운드 정보(`turnId`, main의 `stopping`, 대기 행 여부)와 `onStopBackground(turnId)`를 받는다. 이 창의 Stopping 상태(대화 id + turnId)를 가진다. 백그라운드 Stop은 `focus({kind:"stopped"})`를 건너뛴다. 실패하면 호스트의 토스트 경로를 쓴다 |
| `app/src/renderer/ComposerParts.tsx` `SendButton` | Stop에 `aria-disabled`(포커스를 유지하는 비활성)와 스피너, 백그라운드 이름·툴팁·설명을 표현할 prop을 더한다. 지금 Stop은 `disabled` 경로만 있다 |
| `app/src/renderer/ConversationThread.tsx` | `.bg-stop` 버튼, `stopLine`, `stoppingTurn`, `mainWasStopping`, 줄 포커스 복구(`lineFocused`)와 `onStopBackground` prop을 지운다. 팝오버로 넘기던 `onStop` prop과 `stop(requestId)`도 지운다. 줄 문장은 Stopping 여부를 받아 바뀐다 |
| `app/src/renderer/turnStatus.ts`, `taskView.ts` | `turnStatus.ts` `backgroundLine`의 `stopping` 입력을 지운다. `taskView.ts` `backgroundText`가 Stopping 문장을 고른다(테스트는 `turnStatus.tasks.test.ts`). `stopBackground`는 그대로 쓴다 |
| `app/src/renderer/AnswerPopover.tsx` | 권한 요청·질문 버튼 줄에서 Stop과 `onStop` prop을 지운다. 전송 중 잠금 규칙에서 "Stop만 살아 있다"는 예외를 지운다. |
| `app/src/renderer/CanvasConversationPanel.tsx`, `ProjectOverview.tsx` | 쓰레드에 넘기던 `onStop`과 `onStopBackground`를 컴포저로 옮긴다. `summary.background`는 두 호스트가 이미 갖고 있다. 쓰레드에는 줄 문장을 위한 Stopping 여부만 넘긴다. 프로토타입 창은 `CanvasConversation`을 쓰므로(`PrototypeConversation.tsx`) 따로 고치지 않는다 |
| CSS | `.bg-stop` 규칙과 줄 grid의 Stop 행을 지운다. 팝오버 CSS는 바꾸지 않는다 |

### Stopping 상태의 출처

지금 Stopping 상태는 두 군데가 나눠 가진다. 하나는 쓰레드의 `stoppingTurn`(이 창에서 누른 것)이고, 다른 하나는 main의 `background.stopping`(다른 창에서 누른 것)이다. `line.stopping`은 줄의 버튼에서만 쓰인다. 줄 버튼이 없어지므로 `stoppingTurn`과 "main의 stopping이 풀리면 이 창의 누름도 푼다"는 규칙을 `DockedComposer`로 옮긴다. 이 창의 누름은 대화 id와 turnId로 묶어서, 대화를 바꾸면 그 대화의 상태를 따른다. 호스트가 두 값을 합친 Stopping 여부를 쓰레드에 넘기고, 쓰레드는 줄 문장에만 쓴다.

main은 다른 창이 이미 누른 작업이면 즉시 돌아온다(`interrupt`의 `background.stopping` 검사). 그래서 `mainWasStopping` 규칙만 옮기면 여러 창의 Stopping은 지금처럼 맞는다.

### 대기 메시지

- 지금 슬롯 Stop은 holding이면서 대기 행이 있을 때 `interrupt(id)`를 turnId 없이 부른다. 백그라운드 작업이 없으면 main은 대기열을 초안으로 돌려준다. 새 프로세스를 기다리는 메시지만 있으면 hold가 이미 풀려 있어서 `!live.busy` 경로의 `giveBack`을 탄다.
- 줄의 Stop은 `interrupt(id, turnId)`로 작업을 멈춘다. 대기 메시지는 프로세스가 끝난 뒤 `exited()` → `flushDeferred`로 나간다. `reusing.stopped`는 이미 들어가던 send만 미룬다.
- 사용자 결정: 백그라운드 작업이 있으면 슬롯은 줄의 경로(`interrupt(id, background.turnId)`)를 부른다. 백그라운드 작업이 없는 holding(핸드오프 대기 등)은 지금처럼 대기열을 초안으로 돌려준다.
- 대기열의 명령 행도 `flushDeferred` 규칙 그대로 나간다.

### 검토하고 넣지 않은 것

작업 행마다 stop 아이콘을 두는 개별 중단을 검토했다. Claude Code SDK의 `stopTask(taskId)`와 `perTaskStopAffordance` 선언(선언하면 interrupt가 백그라운드 에이전트를 남긴다, `sdk.d.ts`)으로 가능하다. 그러나 Stop이 늘 일괄로 멈추면 꼭 필요하지 않아서 뺐다.

Claude Code CLI는 세 가지를 따로 둔다: `/tasks`에서 작업별 중지, `Ctrl+X Ctrl+K`로 백그라운드 subagent 전체 중지, Esc로 현재 응답 중지(code.claude.com/docs/en/interactive-mode, /agents, /sub-agents).

권한 요청 선택지를 질문 팝오버처럼 나누는 배치(deny 왼쪽, `allowAlways`·`allow` 오른쪽 끝)와 레이블 단축(범위에 따라 "Always allow"/"Allow for session")도 검토했다. 347에서 Claude Code·Codex 선택지가 두세 줄로 갈라져 이번에는 넣지 않았다.

턴이 도는 동안 글을 쓰면 Stop이 Queue로 바뀌는 지금 규칙은 다른 도구와 같은 방식이라 그대로 둔다. Cursor는 Enter로 큐에 넣고 Cmd+Enter로 바로 보낸다(cursor.com/docs/agent/overview). FlutterFlow는 빈 필드에서 Send 자리에 Stop을 보인다(docs.flutterflow.io/ffx/stop-or-steer).

## 순수 함수로 분리할 부분 (/tdd 대상)


- `composerAction(turn, request, queueRows, limited, background)`:
  - 백그라운드이고 보낼 내용이 없으면 `stop`(대기 행이 있어도, limited여도).
  - 보낼 내용이 있으면 지금 결과.
  - waiting이면 내용과 상관없이 `stop`.
- 슬롯 Stop의 대상·표시 결정(새 함수, 예: `slotStop`): 입력은 백그라운드 정보, 이 창의 누름(대화 id + turnId), main의 `stopping`, 그 프로세스가 못 받는 대기 행의 유무다. 돌려주는 값은 다음과 같다.
  - 대상: 백그라운드 작업이 있으면 `{ background: turnId }`, 없으면 턴 Stop.
  - 상태: Stopping 여부. main의 stopping이 풀리면 이 창의 누름도 푼다.
  - 문구: 이름과 툴팁(대기 메시지 문구 포함).
- `backgroundText(count, provider, stopping)` (`taskView.ts`): Stopping 문장을 고른다. 멈추는 동안 항목 높이를 유지하는 규칙은 `ConversationThread.background.test.tsx`에서 고정한다.
- `backgroundLine`: `stopping` 입력을 지운다.

## 포맷 변경

없음. `ConversationSummary.background`는 이미 렌더러에 온다.

## 컨벤션 영향

없음. ARCHITECTURE §1 컨벤션이나 `doan check` 규칙과 무관하다.

## 결정 영향

- PRODUCT §5의 결정을 바꾼다. 범위(팝오버 + 백그라운드 작업 줄)는 사용자가 이미 승인했다.
  - item 1: 슬롯 규칙에 백그라운드 상태와 "요청 대기 중에는 항상 Stop"을 더한다. Keyboard 경로도 적는다. 팝오버에서 Esc를 누르면 필드로 가고, 거기서 Tab으로 슬롯에 닿는다.
  - item 3 'Answer popover': 버튼 줄의 Stop, "Stop works", "Stop staying live", "read-only except Stop", "Stop and Skip all act on the whole request" 문장.
  - 'Background work line': Stop 버튼, Stopping 표시(줄 문장으로), 접근성, Shift+Tab 경로, 줄이 사라질 때 포커스, "The line's Stop sends it at once".
  - 'Task rows': "a Task Doan stops (… the line's Stop …)", "the turn's Stop and the line's Stop are the only ones".
- ARCHITECTURE: §7 'Background process groups'(760행 "the line's Stop"), 'Sends while the input is open'(764행 "like the line's Stop"), 'Not running elsewhere'(766행)을 새 규칙으로 고친다. 'Agent indicator'의 "The notice has no Stop"은 그대로다.
- `docs/design/conversation.md`: 'Answer popover' 버튼 표, 'Background work line' 표(Stop, Stopping, 접근성), 'Task rows'의 줄과 Stop 배치를 다시 잰다(/design-sync).

## PoC 의존

없음. main의 백그라운드 멈춤은 이미 출시된 경로를 그대로 쓴다.

## 드래프트

- 경로: `.doan/canvases/00-upcoming/composer-stop.html`, 캔버스 id `composer-stop`, 프레임 `popover-stop`, `background-slot`, `background-stopping`, `copy`. 사용자가 앱에서 확인해 확정했다. `/design-sync`는 앞의 세 프레임을 비교하고, `copy`는 문구와 접근성 기준이다.
- 확정한 문구:
  - 멈추는 중 줄 문장: "N background tasks are stopping. Claude Code won’t report on them." / "1 background task is stopping. Claude Code won’t report on it." / "Background work is stopping. Claude Code won’t report on it."
  - 대기 메시지가 있을 때 슬롯 툴팁: "Stop background work — then sends the queued message"(여러 개면 "messages"). 설명은 "Sends the queued message once the background work stops."(여러 개면 "messages"). 출시된 `limitReset.ts` `queueButtonHint`와 같은 형식이다.
- 높이 규칙: Stop을 눌러도 줄 항목의 높이는 바뀌지 않는다(thread follow가 높이를 본다, `docs/design/conversation.md` 'Turn indicator' Line, 'Background work line' Stop). 347에서는 두 문장의 줄 수가 같지만 280에서는 멈추는 중 문장이 한 줄 적으므로, 구현이 멈추는 동안 실행 중 문장의 높이를 유지한다(예: 그 줄 수만큼의 min-height). 드래프트 `background-stopping` (e)에 잰 값이 있다.
- 그릴 상태:
  - 권한 요청 팝오버(Stop 없음), 질문 팝오버(왼쪽 그룹에 Skip만), 요청 대기 중 필드에 글이 있을 때의 슬롯 Stop.
  - 백그라운드 작업 줄(버튼 없음) + 슬롯 Stop, 다음 메시지 제안 placeholder와 함께 뜬 슬롯 Stop.
  - Stopping(슬롯 스피너 + 줄 문장), Stopping 중에 글을 써서 슬롯이 Send일 때.
  - 실패(슬롯이 Stop으로 돌아오고 토스트), 대기 메시지가 있을 때의 툴팁, 글을 쓰면 나오는 Send.
- 기존 드래프트 `04-conversation/answer-popover.html`, `claude-turn-end.html`, `subagent-progress.html`은 고치지 않는다(재설계는 새 드래프트).
- 구현 후 이동할 곳: `.doan/canvases/04-conversation/`. 바뀌는 세 표면 중 팝오버와 줄이 대화 표면이다.

## 과거 함정 (docs/postmortem)

- **2026-11-14 — 프로토타입 컴포저가 빈 필드에서 Stop 대신 비활성 Queue를 보였다**: 슬롯 동작은 사람이 쓴 필드의 메시지(`dockedMessage`)로 판단하고, 호스트가 붙이는 칩(재생 중 프레임)은 세지 않는다. 백그라운드 상태의 "보낼 내용 없음"도 같은 입력으로 판단한다. `DockedComposer.playing.test.tsx`에 재생 중 칩 + 빈 필드 + 백그라운드 케이스를 둔다.
- **2026-10-24 (DockedComposer.tsx 주석) — 포커스된 Stop이 비활성 Send로 바뀌면 포커스가 페이지로 떨어진다**: 백그라운드 작업이 끝나 슬롯이 Stop에서 비활성 Send로 바뀔 때도 같은 복구가 걸리는지 테스트한다. Stopping 동안은 `aria-disabled`로 포커스를 유지한다.
- **2026-11-17 — 창이 백그라운드일 때 포커스 복구**: 작업이 창 밖에서 끝날 수 있으므로, 슬롯의 포커스 복구는 `useActivationFocus`(활성화 시 재시도)를 따른다.
- **2026-11-13 — 전송 준비 중 누른 Stop이 멈추지 않았다**: 슬롯이 Send에서 Stop으로 바뀌는 순간 누른 경우는 기존 main 규칙에 맡긴다. 누름이 새 전송 뒤에 도착하면 `turnId` 비교로 아무 일도 하지 않는다. 렌더러가 줄의 `background.turnId`를 그대로 넘기는지 테스트로 고정한다.
- **2026-11-14 — flush 중에 돌려받은 대기열이 그래도 전송됐다**: 슬롯이 백그라운드 경로를 부르므로 대기열을 돌려주는 경로는 새로 생기지 않는다. 백그라운드 작업이 없는 holding의 초안 반환은 지금 main 경로 그대로다.

## 읽은 프리셋

- `shape`: 이미 있는 표면을 넓히는 경우다. 시각 체계는 물려받고 상태와 상호작용만 정한다.
- `distill`: 같은 효과의 컨트롤 중복은 승인 없이 합치고, 효과가 다르면 승인을 받는다. 팝오버 Stop은 중복이다. 대기 메시지 경우는 효과가 달라 사용자에게 물었다.
- UI 문구(Stopping 문장, 대기 메시지 툴팁)는 `/design-draft`에서 `clarify` 프리셋을 읽은 뒤 쓴다.

## 한계

- **Antigravity `reply` 질문**: 다음 메시지로 답받는 질문이 기다리는 동안 `composerTurn`은 waiting이라 슬롯이 Stop이다. 누르면 turnId 없는 `interrupt`가 `giveBack`만 하고 질문은 만료되지 않아서, 아무 일도 하지 않는 Stop이 된다. 이 기능 이전부터 있던 결함이라 고치지 않고 BACKLOG에 올린다. 팝오버에는 원래 이 질문의 Stop이 없다.
- **보고 턴과 줄 상태의 차이**: 그 프로세스가 못 받는 대기 메시지가 있을 때, 보고 턴 중의 슬롯 Stop은 턴 Stop이라 멈춘 턴의 규칙을 따른다. 줄 상태의 슬롯 Stop은 메시지를 새 프로세스로 보낸다. 몇 초 차이로 결과가 다르지만 보고 턴은 도는 턴이라 턴 규칙을 따르게 둔다.
- **보고 턴이 열릴 때의 포커스**: 백그라운드 Stop에 포커스를 둔 채 작업이 저절로 끝나 보고 턴이 열리면, 같은 자리가 턴 Stop이 되고 포커스가 남는다. Return을 다시 누르면 보고 턴이 멈춘다. 결과가 거의 같아 그대로 둔다.
- **다른 창에서 누른 Stop**: 줄은 send가 들어가는 중에 숨지만 `summary.background`는 busy가 되기 전까지 남는다. 같은 창은 `isSending`이 막는다. 다른 창의 누름은 `reusing.stopped`를 거쳐 flush로 처리된다. 테스트 하나로 고정한다.
