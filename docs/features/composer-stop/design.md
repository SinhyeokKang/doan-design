# 컴포저 Stop으로 턴 중단 통일 — design

## 영향 범위

- **앱(렌더러)만**. main의 `interrupt(id, turnId?)`는 이미 백그라운드 멈춤(turnId를 지정)과 턴 멈춤(turnId 없음)을 나눠 처리한다(`app/src/main/conversation/service.ts`). 렌더러가 슬롯에서 어느 쪽을 부를지만 바꾼다. 턴 Stop의 범위(턴과 백그라운드 작업을 함께 끝냄)는 그대로다.
- CLI, 스킬, 포맷(`.doan/config.json`, CLI 응답, `runtime.json`, 앱 소켓 메시지): 변경 없음.

### 바뀌는 곳

| 파일 | 변경 |
|---|---|
| `app/src/renderer/composerRules.ts` | `ComposerTurn`에 백그라운드 상태 추가, `composerAction`이 그 상태에서 보낼 내용이 없으면 `stop`, 있으면 `send` |
| `app/src/renderer/dockedRules.ts` `composerTurn` | `summary.background`가 있고 턴이 끝난 상태면 백그라운드 상태를 돌려준다 |
| `app/src/renderer/DockedComposer.tsx`, `ComposerParts.tsx` `SendButton` | 백그라운드 Stop의 이름·툴팁, Stopping(스피너, `aria-disabled`) 표시, 누를 때 `onStopBackground(turnId)` 호출 |
| `app/src/renderer/ConversationThread.tsx` | `.bg-stop` 버튼, `stopLine`, `stoppingTurn`, 줄 포커스 복구(`lineFocused`) 제거. 줄의 Stopping 여부는 컴포저 쪽 상태가 가진다 |
| `app/src/renderer/AnswerPopover.tsx` | 권한 요청·질문 버튼 줄에서 Stop 제거, `onStop` prop 제거 |
| `app/src/renderer/CanvasConversationPanel.tsx`, `ProjectOverview.tsx` | `onStopBackground`를 쓰레드 대신 컴포저로 전달하고, 백그라운드 정보를 컴포저에 넘긴다. 프로토타입 창은 `CanvasConversationPanel`을 쓰므로 따로 고치지 않는다 |
| CSS | `.bg-stop` 규칙, 줄 grid의 Stop 행 정리. 팝오버 `.ap-actions` 그룹 배치 확인 |

### 백그라운드 Stop 상태의 출처

지금 Stopping 상태는 두 군데가 나눠 가진다. 하나는 쓰레드의 `stoppingTurn`(이 창에서 누른 것)이고, 다른 하나는 main의 `background.stopping`(다른 창에서 누른 것)이다. 줄의 버튼이 없어지므로 `stoppingTurn`과 "main의 stopping이 풀리면 이 창의 누름도 푼다"는 규칙(`ConversationThread.tsx`의 `mainWasStopping`)을 컴포저 호스트로 옮긴다. 쓰레드는 줄의 문장과 상태 안내(sr-only status)에만 이 값을 읽는다.

### 대기 메시지

지금 슬롯 Stop은 holding이면서 대기 행이 있을 때 `interrupt(id)`를 turnId 없이 부르고, main은 `live.holding && !busy` 경로에서 대기열을 초안으로 돌려준다(`giveBack`). 줄의 Stop은 `interrupt(id, turnId)`로 작업을 멈추고, `reusing.stopped`로 대기 메시지를 새 프로세스로 보낸다. 사용자 결정: 백그라운드 작업이 있으면 슬롯은 줄의 경로(`interrupt(id, background.turnId)`)를 부른다. 백그라운드 작업이 없는 holding(핸드오프 대기 등)은 지금처럼 대기열을 초안으로 돌려준다.

### 검토하고 넣지 않은 것

작업 행마다 stop 아이콘을 두는 개별 중단을 검토했다. Claude Code SDK의 `stopTask(taskId)`와 `perTaskStopAffordance` 선언(선언하면 interrupt가 백그라운드 에이전트를 남긴다, `sdk.d.ts`)으로 가능하다. 그러나 Stop이 늘 일괄로 멈추면 꼭 필요하지 않아서 뺐다. Claude Code CLI는 `/tasks`에서 작업별 중지, `Ctrl+X Ctrl+K`로 백그라운드 subagent 전체 중지, Esc로 현재 응답 중지를 따로 둔다(code.claude.com/docs/en/interactive-mode, /agents, /sub-agents). 턴이 도는 동안 텍스트를 입력하면 Stop이 Queue로 바뀌는 지금 규칙은 Cursor(Enter 큐, Cmd+Enter 즉시 전송; cursor.com/docs/agent/overview)와 FlutterFlow(빈 필드에서 Stop이 Send 자리; docs.flutterflow.io/ffx/stop-or-steer)와 같은 방식이라 그대로 둔다.

## 순수 함수로 분리할 부분 (/tdd 대상)

- `composerAction(turn, request, queueRows, limited)`: 백그라운드 상태와 보낼 내용 유무 → `stop`/`send`. 대기 행이 있으면 보낼 내용이 없을 때 `stop`이다.
- 슬롯 Stop의 대상 결정(새 함수): 백그라운드 작업이 있으면 `{ background: turnId }`, 없으면 턴 Stop. holding + 대기 행 + 백그라운드 작업에서도 백그라운드 쪽이다.
- `composerTurn(events, summary, live)`: done/failed/interrupted 뒤 `summary.background` → 백그라운드 상태. 보고 턴이나 사람 턴이 돌면 running이 우선한다.
- 슬롯 표시 결정(새 함수, 예: `slotStop`): 일반 Stop과 백그라운드 Stop, Stopping 여부(이 창의 누름 + main의 `stopping`) → 이름·툴팁·비활성. 지금 `backgroundLine`의 stopping 합성 규칙과 `mainWasStopping` 해제 규칙을 여기로 옮긴다.
- `backgroundLine`: `stopping`을 계속 줄 문장에 쓸지 확인하고, 안 쓰면 입력에서 뺀다.

## 포맷 변경

없음. `ConversationSummary.background`는 이미 렌더러에 온다.

## 컨벤션 영향

없음. ARCHITECTURE §1 컨벤션이나 `doan check` 규칙과 무관하다.

## 결정 영향

- PRODUCT §5의 결정을 바꾼다. 사용자는 이미 범위(팝오버 + 백그라운드 작업 줄)를 승인했다.
  - item 3 'Answer popover': 버튼 줄의 Stop, 전송 중 "Stop만 살아 있다" 문장.
  - 'Background work line': Stop 버튼, 그 접근성, Shift+Tab으로 닿는 경로, 줄이 사라질 때 포커스.
  - 'Task rows': "the turn's Stop and the line's Stop are the only ones".
  - item 1의 슬롯 규칙에 백그라운드 상태 추가.
- ARCHITECTURE §7의 'Agent indicator'와 'The board notice has no Stop'은 그대로 둔다. 쓰레드의 Stop을 설명하는 문장이 있으면 함께 고친다.
- `docs/design/conversation.md`: 'Answer popover' 버튼 표, 'Background work line' 표(Stop, Stopping, 접근성), 'Task rows'의 줄과 Stop 배치를 다시 잰다(/design-sync).

## PoC 의존

없음. main의 백그라운드 멈춤은 이미 출시된 경로를 그대로 쓴다.

## 드래프트

- 경로: `.doan/canvases/00-upcoming/composer-stop.html` (`/design-draft`에서 작성. 캔버스·프레임 ID는 그때 기록한다)
- 그릴 상태: 권한 요청 팝오버(Stop 없음), 질문 팝오버(Skip만 있는 왼쪽 그룹), 백그라운드 작업 줄(버튼 없음) + 슬롯 Stop, Stopping, 텍스트를 입력했을 때의 Send, 대기 메시지가 있을 때.
- 기존 드래프트 `04-conversation/answer-popover.html`, `claude-turn-end.html`, `subagent-progress.html`은 고치지 않는다(재설계는 새 드래프트).
- 구현 후 이동할 곳: `.doan/canvases/04-conversation/`.

## 과거 함정 (docs/postmortem)

- **2026-11-14 — 프로토타입 컴포저가 빈 필드에서 Stop 대신 비활성 Queue를 보였다**: 슬롯 동작은 사람이 쓴 필드의 메시지(`dockedMessage`)로 판단한다. 호스트가 붙이는 칩(재생 중 프레임)은 세지 않는다. 백그라운드 상태의 "보낼 내용 없음"도 같은 입력으로 판단하고, 재생 중 프레임 칩이 있는 프로토타입 창에서 빈 필드 테스트를 한다.
- **2026-10-24 (DockedComposer.tsx 주석) — 포커스된 Stop이 비활성 Send로 바뀌면 포커스가 페이지로 떨어진다**: 백그라운드 작업이 끝나 슬롯이 Stop→Send(비활성)로 바뀔 때도 같은 복구가 걸리는지 테스트한다. Stopping 동안은 `aria-disabled`로 포커스를 유지한다.
- **2026-11-17 — 창이 백그라운드일 때 포커스 복구**: 작업이 창 밖에서 끝날 수 있으므로 슬롯의 포커스 복구는 `useActivationFocus`(활성화 시 재시도)를 따른다.
- **2026-11-13 — 전송 준비 중 누른 Stop이 멈추지 않았다**: 슬롯이 Send→Stop으로 바뀌는 순간 누른 경우는 기존 main 규칙(누름이 새 전송 뒤에 도착하면 아무 일도 하지 않음, `turnId` 비교)에 맡긴다. 렌더러는 줄의 `turnId`를 그대로 넘긴다.
- **2026-11-14 — flush 중에 돌려받은 대기열이 그래도 전송됐다**: 슬롯이 백그라운드 경로를 부르므로 대기열을 돌려주는 경로는 새로 생기지 않는다. 백그라운드 작업이 없는 holding의 초안 반환은 지금 main 경로 그대로다.

## 읽은 프리셋

`shape`(이미 있는 표면을 넓히는 경우: 시각 체계를 물려받고 상태와 상호작용만 정한다), `distill`(같은 효과의 컨트롤 중복은 승인 없이 합치고, 효과가 다르면 승인을 받는다 → 팝오버 Stop은 중복, 대기 메시지 경우는 효과가 달라 사용자에게 물었다).

## 한계

- Antigravity가 다음 메시지로 답받는 질문(`reply`)이 기다리는 동안 `composerTurn`은 waiting이라 슬롯이 Stop이다. 이미 끝난 턴이라 무엇을 멈추는지는 이 기능에서 바꾸지 않는다. 팝오버에는 원래 이 질문의 Stop이 없다.
