# 설계

## 영향 범위

- 앱 main:
  - `app/src/main/controlTools.ts`(도구 제거, 설명), `controlAuthority.ts`(턴 판정), `controlTransport.ts`(연결 수명·상한), `controlOperations.ts`(`turnEnded`), `controlMedia.ts`(+test, 2단계 뒤 고아), `controlAttachments.ts`(+test), `attachments.ts`(`attachmentsWithinRoots`)
  - `conversation/runners.ts`(주입 한 번, legacy external 제외, MCP 대기 대상 `names`에서 내장 서버 제외, 턴 시작 신호를 service로 알림)·`acpRunner.ts`, `conversation/service.ts`(`controlHandoff` 제거, `controlStart` resume 분기 제거, interrupt·queue 조건과 중단 기록의 `by`, `revokeTurn`을 runner 단위 폐기와 `turnEnded`로 분리, `accepted`와 턴 진행 판정 분리), `conversation/prompt.ts`(`CONTROL_GUIDANCE`), `conversation/store.ts`·`drafts.ts`(형식 확장 기록, 중단 기록의 선택 필드 `by`)
  - `app/src/main/index.ts`(`ConversationControl.issue/revokeTurn` 배선, 제거 도구의 ControlHost 구현)
- 렌더러: `conversationStore.ts`(`restoreFailedRequest`), `useEditAndResend.tsx`, `ProjectOverview.tsx`, `CanvasConversationPanel.tsx`, `overviewRun.ts`(Edit and resend), 중단 표시(`threadItems.ts`·`ConversationThread.tsx`·`conversationStrip.ts`의 `stripView`·`focusAfterStop`·`state.ts`의 `interruption`), 제거 도구가 쓰던 `control:request` 분기, `app/src/preload/index.ts`
- `app/package.json`·lock(zod)
- CLI: `cli/internal/cli/run.go`(`conversationRefused`), `skill.md`(앱 대화 도구 절), `run_test.go`의 `TestCLISourcesNameNoMCP`(의도 갱신)
- 문서: 단계마다 해당 PRODUCT·ARCHITECTURE 문장('문서 갱신' 절), 4단계에 BACKLOG와 §14

## 도구 정리표

기준(사용자 결정): 현재 CLI가 MCP 도구의 기능을 완전히 덮을 때만 지운다.

| 단계 | 제거 도구 | 덮는 CLI |
|---|---|---|
| 1 | `doan_handoff` | `doan handoff`·`doan send`(같은 도메인 함수, 승인 경로만 다름) |
| 2 | `doan_render` | `doan render`, `doan export --webp`(결과를 파일로 받느냐 base64로 받느냐만 다름) |
| 2 | `doan_play_open`, `doan_play_act`, `doan_play_render`, `doan_play_close` | `doan play` |
| 2 | `doan_read_artifact` | render·play 결과 전용이라 위 도구와 함께 고아가 된다 |
| 2 | `doan_navigate`, `doan_open_prototype` | `doan open [--frame] [--prototype]` |
| 2 | `doan_get_sort`, `doan_set_sort` | `doan sort`(같은 `host.sort`) |
| 2 | `doan_get_workflow` | `doan skill`(가이드 내용의 사본) |

겹쳐 보이지만 남기는 도구:

- `doan_read_project_config`, `doan_change_project_config`, `doan_export`, `doan_reveal_export`: 사람의 picker·Save 대화상자를 연다. CLI `doan export -o PATH`는 에이전트가 경로를 넘기고, workspace 밖이면 Accept edits·Ask first에서 승인을 묻는다.
- `doan_remove_project`, `doan_open_add_projects`, `doan_request_connection`: CLI는 앱 대화에서 이 일을 거부한다.
- `doan_start_conversation`, `doan_send_message`: 캔버스 없는 프로젝트 대화, 대화 지정 전송, anchor·첨부가 CLI에 없다. `doan_start_conversation`의 resume 모드는 1단계에서 뺀다(legacy external은 BACKLOG의 제거 대상).
- `doan_list_canvases`: 읽음 증명(fingerprint)을 준다.
- `doan_get_view`, `doan_get_context`, `doan_read_selection_text`: 화면 조작 도구가 요구하는 문서 세대와 화면 상태를 준다.
- `doan_locate`: 선택을 바꾸지 않고 강조한다.

결과: 78개 중 12개를 지우고 66개가 남는다. `doan_get_prototype`·`doan_change_prototype`은 `host.prototype`만 쓰므로 2단계 뒤에도 깨지지 않는다.

## control 자격 증명 수명 (1단계)

#525는 턴마다 새 자격 증명을 발급해 provider에 다시 주입한다(Codex thread unsubscribe·resume·reload, Claude `setMcpServers`). 회귀 두 건이 여기서 나온다.

- **발급**: 앱 계정 대화의 runner를 열 때 한 번 발급하고 provider에 한 번 주입한다. legacy external runner에는 발급하지 않는다. control socket이 없으면 발급하지 않고 그 runner는 control 도구 없이 진행한다(다음 턴에도 없다).
- **연결과 목록**: runner가 살아 있는 동안 연결과 tools/list는 허용한다. 첫 턴이 시작되기 전의 목록 조회도 포함한다.
- **호출 판정**: 호출을 시작할 때 그 runner의 진행 중인 턴(turnId 포함)을 caller로 고정한다. 진행 중인 턴이 없으면 자격 증명을 폐기하지 않고 그 호출만 거절한다(지금 `connection()`은 `phase() === "expired"`에서 revoke하므로, "runner 생존"과 "진행 중인 턴"을 나눈다). await 뒤 재확인(`requireActive`)은 caller 객체 동일성 대신 "runner의 현재 turnId가 고정한 turnId와 같다"로 판정하고, 다르면 거절한다. 실행 중인 턴의 권한 모드는 그 턴의 것이고, 턴 중 picker 변경은 판정을 바꾸지 않는다(postmortem 2026-12-05 'Next-send choices changed the executing turn's control permission').
- **턴 시작 시점**: 새 턴은 provider의 턴 시작 신호(Codex `turn/started`, Claude 그 턴의 init) 뒤에만 진행 중으로 본다. 지금 service의 `accepted`는 Claude 재사용 send나 Codex `turn/start` 응답에서 먼저 켜지므로, runner가 턴 시작을 service로 알리는 경로를 새로 낸다. 그래도 남는 늦은 호출의 창은 '한계'에 적는다.
- **턴 종료와 폐기의 분리**: 턴 종료·Stop은 `controlOperations.turnEnded`(지연 작업 정리)만 부른다. 자격 증명 폐기는 runner exit·close에서 runnerId 기준으로 한다(지금 `release`는 `live.turnId`로 폐기하는데 그 시점의 turnId는 발급 때와 다르다). 재로그인·교체·sign-out은 모두 `agentAuth/manager.ts`의 `drain`이 runner를 닫으므로 runner exit에서 폐기된다.
- **Codex reload**: control 때문에 thread를 다시 열거나 reload하지 않는다. 커넥터 세대가 바뀌면 지금처럼 다음 턴 시작에 reload하고, 같은 자격 증명이 다시 인증된다. reload 거절은 지금처럼 `reloadOwed`로 넘긴다.
- **연결 상한**: `controlTransport.ts`의 연결 상한(64)은 idle Codex runner가 연결을 계속 쥐므로 runner 수에 묶인다. 상한을 넘는 연결(커넥터 reload 때의 재연결 포함)은 거절되고 그 runner는 그때부터 control 도구 없이 진행한다. 상한 값은 바꾸지 않고 '한계'에 적는다.
- **ACP**: ACP는 턴마다 runner를 열므로 자격 증명 수명이 턴과 같다. `session/new`·`session/load` 인자 주입은 #525에 이미 있다(`acpRunner.ts`).

지키는 성질: Stop·턴 종료 뒤의 호출은 거절되고, 이전 턴의 작업 영수증은 같은 대화의 다음 턴만 읽는다. 바뀌는 성질(사용자 승인): 같은 runner의 MCP 연결이 다음 턴에도 이어진다.

## resume 모드 제거 (1단계)

`doan_start_conversation`의 `mode` 입력에서 `resume`을 빼고, `service.ts` `controlStart`의 resume 분기를 지운다. 에이전트는 legacy external 실행을 시작할 수 없다. 사람이 New conversation에서 Terminal session을 고르는 길은 legacy external 제거 feature(BACKLOG)까지 그대로다.

## interrupt·큐 조건 (1단계)

- `doan_interrupt_conversations`와 `doan_change_queue`는 `operations.run()` 앞, 호출 시점에 동기로 `requireAgentMessagePermission`(Plan → `plan_mode`)을 부른다(start·send와 같은 위치). 이 함수는 `mode === "plan"`만 보는 순수 검사라 그대로 쓰고, 손대는 주석만 의미에 맞게 고친다.
- 기록: `interrupted` 이벤트의 `reason`은 `"user"` 그대로 두고 선택 필드 `by`(멈추게 한 대화 ID)를 더한다. 중단 사유는 runner가 `stop: "user"`로 만들므로, `interruptInspected`가 호출자를 넘기고 service가 그 턴의 Live에 표시를 둔 뒤 `receive`에서 `interrupted`에 `by`를 붙인다.
- 표시: `threadItems.ts`·`ConversationThread.tsx`·`conversationStrip.ts`(지금 "You stopped the agent.")·`state.ts`의 `interruption`이 `by`를 읽어 사람의 Stop과 다른 문구를 보인다: 사람의 Stop "You stopped the agent.", 다른 대화의 에이전트 "An agent in another conversation stopped this turn.", 자기 대화의 에이전트(`by`가 자기 대화 ID) "The agent stopped itself.". 멈춘 대화의 제목은 넣지 않는다. Stop이 focus를 쥔 채 사라지면 중단 주체와 관계없이 focus를 Dismiss로 넘긴다(`focusAfterStop`).
- background 작업만 도는 대화를 멈추면 `interrupted`가 아니라 task 종료로 남는다. 이 경우는 구분 대상에서 빼고 '한계'에 적는다.
- 가이드 '앱 대화 도구' 절의 "사람이 요청했을 때만" 묶음에 넣는다.

## 형식 확장

- JSON Schema 변경은 없다. `control-auth.v1`은 그대로다.
- history와 `drafts.json`은 TypeScript가 정의한다(`store.ts`, `drafts.ts`, `drafts.test.ts`가 스키마). 확장은 셋이다.
  - history: 에이전트 메시지(origin `user.message`)의 anchor. 첨부는 `v0.1.39`도 이미 받는다.
  - history: `interrupted`의 선택 필드 `by`. `v0.1.39`의 판정은 `reason`만 보고 다른 키를 거르지 않으므로 호환된다.
  - `drafts.json`: agent row의 anchor·첨부.
- `index.json`과 `drafts.json`의 파일 `v`는 올리지 않는다. 올리면 이전 빌드가 모든 대화를 읽지 못한다.
- 이전 빌드(`v0.1.39`, `git diff v0.1.39 d7fa924a7`에서 두 파일 판정이 같다)에서의 결과:
  - history 확장 값(anchor)을 담은 대화는 읽지 못하는 행이 된다. `list()`가 행 단위로 실패를 처리하므로 목록과 다른 대화는 읽힌다.
  - drafts 확장 값을 담은 대화는 행은 읽히지만, 그 대화의 대기 메시지·returned draft(사람 것 포함)가 `unread`로 숨겨진다. 그 대화에 사람이 대기 메시지를 넣으려 하면 실패하고, 그 대화에서 give-back이 일어나면 디스크의 returned draft를 덮어쓰며, 그 대화로 가는 held send는 다음 시작 때 버려진다(postmortem 2026-11-26 'A message queued behind a held send made the conversation's drafts unreadable two starts later').
  - 다른 대화와 start 초안은 영향이 없다.
- 이 결과는 새 빌드를 쓴 뒤 이전 빌드로 내려가는 경우에만 생긴다. ARCHITECTURE 'Device-local storage'에 이 확장과 호환 결과를 적는다.

## 화면에 보이는 것

- **대기 줄**: `runners.ts`가 만드는 MCP 대기 대상(`names`)에서 내장 control 서버를 뺀다. 내장 서버가 늦게 떠도 thread에 줄이 없고, 그 턴은 control 도구 없이 시작할 수 있다.
- **승인 카드**: `CONTROL_GUIDANCE`가 없으므로 앱 제어를 요청하지 않은 턴은 도구를 부르지 않는다.
- **Edit and resend**: 사람과 `doan_restore_failed_request` 모두 develop `d7fa924a7`의 복원 규칙으로 되돌린다. Replace를 고른 뒤에는 결정 시점의 draft 기준으로 복원해, 그사이 첨부 칩 정리나 반환된 큐 때문에 아무 일도 일어나지 않는 경우가 없다.
- **제거된 도구·턴 밖 호출**: 사람에게 보이는 화면은 없다. 에이전트의 도구 실패로만 보인다(PRODUCT 'Resume and permissions'의 차단 접근과 같은 형식).

## CLI 거부 메시지 (3단계)

앱 대화(`DOAN_APP_CONVERSATION`)에서 거부는 하위 명령을 해석하기 전에 일어난다(`run.go`). 메시지는 첫 하위 명령으로 고른다.

| 명령 | 가리키는 도구 | 도구가 없을 때 |
|---|---|---|
| `doan onboarding project inspect/select/clone` | `doan_open_add_projects` | 사람에게 앱의 Add Projects를 부탁한다 |
| `doan onboarding check`, `doan onboarding sign-in` | `doan_request_connection` | 사람에게 앱의 Settings 해당 provider를 부탁한다 |
| `doan onboarding start`·`status`·기타 | 없음 | 사람에게 터미널에서 실행을 부탁한다(지금 문구) |
| `doan remove` | `doan_remove_project` | 사람에게 앱의 Remove from Doan이나 터미널의 `doan remove`를 부탁한다 |

`TestCLISourcesNameNoMCP`는 "에이전트를 MCP로 보내지 않는다"는 셸 전용 결정을 고정한다. 도구 이름에는 "mcp"가 없어 글자로는 통과하지만, 테스트 설명과 의도를 "CLI 메시지는 MCP라는 낱말을 쓰지 않고, 앱 대화 도구는 이름으로만 가리킨다"로 고친다.

## 가이드 절 (3단계)

가이드 크기 여유가 거의 없다(QA 측정: 출력 22,352 B, 예산 5,760 tokens 중 여유 170 tokens 미만). 그래서 가이드 절은 짧게 두고 도구별 세부는 도구 설명에 둔다. 가이드가 원본이고 도구 설명은 한 줄 요약이다.

가이드 절은 'Agent rules' 뒤의 독립 `##` 절로 둔다. Canvas conventions의 1–15와 Agent rules의 A–H 번호를 rubric들(W5·W7·W11·W12·W14·W15·W16·R8d·R9b·S2·X3·X4)이 가리키므로 그 번호를 바꾸지 않는다.

가이드 절에 들어갈 것:

- 앱 대화에만 있는 도구이고 터미널에는 없다는 점, 같은 일을 CLI가 하면 CLI를 쓴다는 점.
- "사람이 요청했을 때만" 묶음: 화면 조작(뷰·선택·패널·사이드바·화면 이동·composer·프로토타입 창·locate), 확인 없이 사람의 상태를 바꾸는 도구(interrupt·큐, 다음 전송 선택, 설정 저장, 읽음 표시, 클립보드, 초안 복원).
- 작업 수락은 완료가 아니다: `operationId`를 받으면 수락을 보고하고, 요청한 턴이 끝나야 진행되는 작업은 그 턴을 끝낸다.

넘치면 '사람이 요청했을 때만' 묶음을 도구 이름 대신 묶음 이름으로 줄인다.

## 순수 함수 (`/tdd` 대상)

- `controlGrant(runner, call)`: 진행 중인 턴 고정, 턴 없음 거절, await 뒤 turnId 불일치 거절, 폐기된 runner 거절, picker 변경 무관, 재사용 턴은 그 턴의 권한 모드.
- Codex 턴 시작 판단: control 때문에 thread 재개·reload 없음, 커넥터 세대 변경 시 다음 턴 시작에 reload, reload 거절 시 턴 계속.
- MCP 대기 대상 목록: 내장 control 서버 제외.
- 턴 진행 판정: provider의 턴 시작 신호 전에는 진행 중이 아니다.
- 중단 기록: 에이전트 중단에 `by`가 붙고 사람의 Stop에는 없다.
- 프롬프트 생성: `turnPrompt`(Home·handoff extras 포함)와 `handoffPrompt`(`via: "send"`와 기본)에 `CONTROL_GUIDANCE`가 없다.
- history·drafts 판정: 에이전트 메시지의 anchor(history)와 anchor·첨부(drafts, 개수 상한) 허용, `interrupted`의 `by` 허용.
- CLI `conversationRefused(command, sub)`: 위 표의 메시지.
- 등록 도구 목록은 순수 함수가 아니다. fake McpServer로 `registerTool` 이름을 모으는 테스트로 고정한다(`controlTools.ts`의 첫 테스트).

## 문서 갱신

| 단계 | PRODUCT | ARCHITECTURE |
|---|---|---|
| 1 | In scope 10(resume 모드 없음, interrupt·큐 조건, 같은 runner 연결), In scope 6(사람이 요청하면 에이전트가 다른 대화를 멈추거나 대기 메시지를 보낼 수 있음), In scope 9(legacy external에는 내장 서버도 없음, Antigravity 재사용을 에이전트도 켤 수 있음), 'Resume and permissions'(fence 문장: 다른 대화는 앱 제어 도구로 읽는다, Doan 자체 확인창), Out of scope 4·7 | 'Built-in in-app control'(자격 증명 수명, 늦은 호출, 연결 상한), §4 대화 자격 증명, §7 ACP `mcpServers: []` 서술, 'Device-local storage'(형식 확장), §6 'Skills'(control 도구 지침은 프롬프트에 두지 않는다) |
| 2 | In scope 10의 도구 목록 | 'Built-in in-app control'의 도구·`controlMedia.ts` 서술 |
| 3 | 'Resume and permissions'와 §5 item 10의 CLI 거부 문구, In scope 7·9(sign-in은 앱 제어 도구로 사람 화면을 열 때만), §5 'About'·'Settings storage'·'Canvas row menu'(설정·재시작·일괄 Trash 도구) | §4 CLI 거부, §6 'Skills'의 가이드 절, 셸 전용 서술을 역할 분리로 |
| 4 | §1에 In scope 10을 가리키는 문제 항목 | §14 Agent evaluation(MCP 도구는 평가하지 않는다) |

## 회고에서 가져온 함정

- 2026-12-05 'MCP reload retained a Codex thread's previous control connection': 턴마다 연결을 바꾸려다 생긴 문제다. 이 설계는 연결을 바꾸지 않는다. 다음 턴의 실제 도구 호출이 다음 턴 caller로 판정되는지 실제 provider로 확인한다.
- 2026-12-05 'Next-send choices changed the executing turn's control permission': 실행 중인 턴의 권한은 저장된 선택과 분리한다.
- 2026-12-05 'A failed source history write left deferred control work pending': 턴 종료 경로(done, failed, Stop, 저장 실패, runner close)마다 `turnEnded`가 지연 작업을 정리한다. 폐기를 runner 수명으로 옮겨도 이 정리는 턴마다 한다.
- 2026-11-26 'A runner refused before spawning kept its session reserved, and a closing Codex server was reused': 발급을 runner 열기로 옮길 때 Stop 등록보다 앞서 발급된 자격 증명이 정리 없이 남지 않게 한다.
- 2026-11-30 'The guide budget test passed while a user-folder install's guide was over budget': 가이드 크기는 `TestSkillGuideFitsToolOutputCap`으로 판정한다.

## PoC 의존

- **연결 유지**: Codex app-server와 Claude SDK에서 runner를 열 때 한 번 주입한 stdio 서버로 다음을 확인한다. (1) 2·3턴의 실제 도구 호출이 그 턴의 caller로 판정된다. (2) 커넥터 reload 뒤에도 control 도구가 남고 같은 자격 증명으로 인증된다. (3) 턴 사이에 몇 분 쉬어도 연결이나 재연결이 유지된다. (4) Stop 직후 바로 다음 턴을 시작해도 이전 턴의 호출이 새 턴으로 승인되지 않는다. (5) Claude가 background 작업 때문에 프로세스를 재사용하는 경우의 실제 동작. 1단계 첫 task다. (1)~(4) 중 하나라도 성립하지 않으면 멈추고 사용자에게 묻는다.

결과(2026-12-05, `.scratch/poc-iacc/`, 커밋 없음): (1)~(4)가 Codex·Claude 모두에서 성립했다.

- **방법**: 실제 `codex app-server`(codex-cli 0.173.0)와 앱의 Agent SDK(0.3.312)로 띄운 실제 Claude Code(2.1.337)에 로컬 가짜 모델 서버(Responses API·Messages API)를 붙였다. 사용자 sign-in을 복제하지 않았다. 원본 sign-in은 Claude가 Keychain에만, Codex가 만료된 access token에 있어 복제본이 refresh하면 실제 세션이 풀릴 수 있었기 때문이다. 가짜 모델은 프롬프트의 지시대로 도구 호출을 낸다. control 서버 대역은 stdio MCP 서버로, 호출 시작에 harness가 쓴 "runner의 진행 중인 턴"을 고정하고 await 뒤 다시 읽어 다르면 거절한다(설계의 `controlGrant`와 같은 판정). 턴은 provider의 턴 시작 신호(Codex `turn/started`, Claude 그 턴의 `system/init`)부터 끝(`turn/completed`·`result`)이나 Stop까지만 진행 중으로 둔다. 자격 증명은 runner를 열 때 한 번 주입했다(Codex `thread/start`의 `config.mcp_servers`, Claude `mcpServers`).
- **(1)** 1·2·3턴의 호출이 모두 그 턴으로 고정됐다. control 서버 프로세스는 runner당 하나(같은 pid·같은 키)였다.
- **(2)** Codex: 턴 사이에 커넥터를 추가하고 `config/mcpServer/reload`를 보내자 새 커넥터만 떴고, control 서버는 다시 뜨지 않고 같은 연결로 남아 다음 턴 호출이 통과했다. Claude: `setMcpServers`로 control 항목을 그대로 둔 채 서버를 더해도 control 서버는 다시 뜨지 않았다.
- **(3)** 턴 사이 240초를 쉰 뒤에도 같은 control 프로세스·연결로 다음 턴 호출이 통과했다(둘 다).
- **(4)** 6초 걸리는 호출 중 Stop하고 곧바로 다음 턴을 시작하면, provider는 진행 중인 MCP 호출을 취소하지 않았고 그 호출은 await 뒤 재확인에서 거절됐다(고정한 턴 ≠ 현재 턴). 새 턴의 호출은 새 턴으로 고정됐다. 모델의 도구 호출이 오기 전에 Stop하면 이전 턴의 늦은 응답 스트림은 버려져 호출이 생기지 않았다. Claude에서 앱처럼 프로세스를 abort하면 그 runner의 control 서버가 함께 끝나고, 다음 runner는 새 키로 떴다.
- **(5)** Claude는 background Bash가 끝나면 사람의 send 없이 `system/init`으로 report 턴을 열고 그 안에서 도구를 부른다. 진행 중인 턴이 없는 runner에서는 이 호출이 거절됐다. 앱이 report 턴을 받아들이면(`reportTurn`) 그 init이 턴 시작 신호가 되므로, 그 호출은 report 턴의 권한으로 처리된다('한계'의 첫 항목).
- **확인하지 못한 것**: 실제 모델이 내는 호출 시점과 실제 계정의 요청. 앱 안의 실제 provider 턴은 task 10(`/runtime-test`)에서 본다.

## 한계

- 이전 턴의 background 작업 때문에 재사용된 Claude 프로세스는 그 background가 다음 턴의 권한으로 도구를 부를 수 있다(사용자 결정).
- provider의 턴 시작 신호 직전·직후에 도착한 늦은 호출의 창은 남는다.
- control 연결 상한(64)을 넘는 idle runner는 control 도구 없이 진행한다.
- 일괄 삭제 확인창이 떠 있는 동안 요청한 대화를 지우면 확인창은 그대로 남고, 사람이 Move to Trash를 누르면 파일이 Trash로 옮겨진다. 요청한 대화가 없어도 작업은 진행된다. 앱이 다른 프로젝트를 보이면(`doan open` 등) 확인창이 닫히고 작업은 `cancelled`로 끝나며 파일은 그대로다. 원래 프로젝트로 돌아와도 확인창은 다시 뜨지 않는다.
- 새 사람 메시지나 턴 경계가 생기면 Edit and resend 복원이 표시 없이 `changed`로 끝난다. 사용량 한도 재큐로 같은 요청이 두 번 나가는 것을 막는 가드다.
- held end 창(`HELD_END_MS`) 동안에는 끝난 턴의 control 호출이 승인된다(#525 이전부터 있던 동작).
- background 작업만 도는 대화를 에이전트가 멈추면 task 종료로 남아 사람의 Stop과 구분되지 않는다.
- 새 빌드를 쓴 뒤 이전 빌드로 내려가면 '형식 확장'의 결과가 생긴다.
- Grok Build·Antigravity·Copilot에서 control 서버가 실제로 뜨는지는 확인하지 않는다(BACKLOG).
- `714f8bbcb`부터 1단계 머지 전까지의 develop 빌드가 쓴 기록은 1단계 판정과 같은 확장이므로 그대로 읽힌다.
