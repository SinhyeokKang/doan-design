# handoff·send를 앱 control 도구로 통일 — design

## 형태별 경로 (사용자 결정: 기존 두 도구를 넓힌다)

| 도구 호출 | 경로 | 결과 |
|---|---|---|
| `doan_start_conversation` + `canvas.path` | handoff 경로(`takeRequest` → 판정 → `startHandoff`) | 호출 시점에 동기로 요청을 받고 `{requested, canvas}`를 돌려준다. operation은 만들지 않는다 |
| `doan_send_message` + `canvas.path` | send 경로(`takeRequest` → 판정 → `deliverSend`) | 위와 같다 |
| `doan_send_message` + `conversationId` | control 경로(`controlSend`, `afterTurn`) | 지금과 같다: operation receipt |
| `doan_start_conversation` + `mode: "project"` | control 경로(`controlStart`, `afterTurn`) | 지금과 같다 |

- 경로는 계속 둘이다. canvas 형태는 기록, 카드, chain 거부 기록, source queue 처리, `handedOff`(토스트·화면 이동), settle 판정, `defaultEffort`를 갖춘 handoff 경로를 그대로 탄다. explicit send와 project start는 control 경로에 남는다.
- canvas 형태가 받는 것은 `canvas.path`뿐이다. `canvas.id`는 받지 않는다. 판정이 path만 보기 때문이다.
- `conversationId`와 `canvas.path`를 같이 주거나, 하나도 주지 않으면 `bad_request`다.
- 요청자 식별: socket의 `DOAN_HANDOFF` 키 대신 control caller(`conversationId`, `turnId`)로 `takeRequest`를 부른다. 키가 "지금 runner의 것인지" 확인하던 일은 caller의 turn 확인(`caller_expired`)이 맡는다.
- report turn: `takeRequest`는 `handoffTurns`가 있어야 하므로 지금처럼 `not_running`이 된다(사용자 결정: 거부 유지). 테스트로 고정한다.

## anchor·첨부 (사용자 결정: canvas 경로에도 붙인다)

- `HandoffRequest`가 anchor와 첨부 참조를 가진다. 첨부는 호출 시점에 `ControlAttachments.read`로 읽어 판정 시점(턴 끝 뒤 settle까지)까지 들고 있다. 요청이 시작되거나 거부되거나 취소되면 dispose한다. 수명 규칙은 순수 함수로 떼어 테스트한다.
- `startHandoff`와 `deliverSend`는 content를 받아 `start`·`deliverMessage`에 넘긴다.
- 받은 handoff·send 버블은 지금 "agent Markdown, no anchor chips"다. anchor chip과 첨부를 어떻게 보여 줄지는 `/design-draft`로 그리고, PRODUCT §5 item 2 'Handoff'의 버블 문장을 고친다.
  - 초안 경로: `.doan/canvases/00-upcoming/received-message-attachments.html`. 구현 뒤에는 `04-conversation/`으로 옮긴다(docs/DIRECTORY.md).

## 턴 프롬프트 (사용자 결정: handoff·send만 예외)

- `HANDOFF_GUIDANCE`와 `RECEIVED_GUIDANCE`는 두 도구를 정확한 이름(`doan_start_conversation`, `doan_send_message`)과 인자로 안내한다. Claude는 도구가 많으면 MCP 도구를 deferred tool search 뒤로 미루고, 이름으로만 찾는다(postmortem 2026-12-05 "In-app control was unreachable…").
- 셸 인용 규칙은 뺀다. 메시지 내용 요구(요청, 결정, 만든 것, 남은 것)와 "하지 말 것" 조건은 그대로 둔다.
- PRODUCT In scope 10과 ARCHITECTURE §4의 "the prompt never tells a turn to call the tools"에 handoff·send 예외를 적는다.

## control 도구가 없는 runner (사용자 결정)

- control socket이 없거나, 발급이 실패했거나, 64개 연결 한도에 걸렸거나, reload 뒤 재연결이 거부되면 runner는 도구 없이 돈다(§4 'Accepted limits'). 이런 턴에는 `HANDOFF_GUIDANCE`·`RECEIVED_GUIDANCE`를 넣지 않는다(`handoffGuidanceFor`에 control 여부를 조건으로 추가).
- Missed 판정은 그 턴을 건너뛴다.
- 한계: 이런 대화는 handoff할 수 없다. BACKLOG에 적는다.
- 한계: control 발급은 성공했지만 transport가 연결을 거부한 runner(64개 연결 한도, reload 뒤 재연결 거부)는 안내와 Missed 판정을 그대로 받는다. transport가 연결을 runner와 묶지 못하기 때문이다. 둘 다 ARCHITECTURE §4 'Accepted limits'의 드문 경우라 신호를 새로 만들지 않고 BACKLOG에 적는다(conductor's call, 리뷰 A 🟡1).
- 한계: canvas 경로 정규화(`canvasRequestPath`)는 root의 별칭을 realpath로 맞추지만, 저장소 안 symlink canvas 경로는 풀지 않는다. 그런 경로는 settle 뒤 `not_listed`로 거부된다(CLI는 실제 파일로 풀었다).

## 승인 (사용자 결정: 모드를 따른다)

- 두 도구는 다른 control 쓰기 도구처럼 `readOnlyHint: false`로 두고, Plan은 `requireAgentMessagePermission`이 거부한다.
- Codex 프로필의 `CODEX_HANDOFF_RULE`(`agentAuth/providers.ts`)과 `rules/doan-handoff.rules`를 없앤다. 이미 만들어진 프로필에 남은 파일은 프로필을 준비할 때 지운다.
- PRODUCT §5 item 1 'Resume and permissions'의 handoff·send 문장을 고친다.

## 거부 코드와 결과

- canvas 형태는 거부를 `{refused: <code>}` 형태의 정상 결과로 돌려준다. `isError`는 쓰지 않는다. provider UI가 거부를 실패처럼 빨갛게 그리지 않게 하기 위해서다.
- 코드의 뜻과 다음 행동("이번 턴에 다시 묻지 말 것" 등)은 도구 설명에 적는다. 지금 `nextSteps`는 Go CLI가 만들던 것이므로 결과 형식에 새 필드를 넣지 않는다.
- 코드 목록: `same_canvas`, `already_requested`, `plan_mode`, `chain_one`, `chain_limit`, `chain_return`, `not_running`, `root_mismatch`, `caller_expired`, `session_unavailable`, `bad_request`.

## 영향 받는 파일

- **앱 main**:
  - `controlTools.ts`(두 도구의 schema·설명)
  - `conversation/service.ts`(`takeRequest`의 caller 진입, `HandoffRequest` content, `startHandoff`·`deliverSend`, Missed 조건, `openRunner`의 키 발급과 `handoffKeys`)
  - `conversation/handoff.ts`(`handoffGuidanceFor`, `HANDOFF_TEXT_LIMIT`, 쓰지 않는 `not_canvas_conversation`)
  - `conversation/prompt.ts`
  - `runtime.ts`(`answerLine`의 v5·v8 분기와 메시지 표)
  - `agentAuth/environment.ts`(RESERVED의 `DOAN_HANDOFF`)
  - `agentAuth/providers.ts`(Codex 규칙)
- **renderer**: 받은 handoff·send 버블(anchor·첨부 표시).
- **CLI**:
  - 지울 파일: `handoff.go`, `handoff_rules.go`, `send.go`, `send_rules.go`와 그 테스트, `run.go`의 `DOAN_HANDOFF`, help.
  - `remove_test.go`, `canvas_subfolder_test.go`, `sort_test.go`가 쓰는 `testHandoffKey`·`runHandoff`는 남는 테스트 helper로 옮기거나 그 테스트를 고친다.
  - `handoff_rules_test.go`의 `LINE_LIMIT`↔`socketLineLimit` 두 언어 pin은 다른 socket 테스트로 옮긴다.
  - `skill_test.go`의 handoff 관련 단언을 고친다.
- **형식**:
  - 지울 것: `schema/app-socket.v5.schema.json`, `schema/app-socket.v8.schema.json`과 fixture(`app-socket-v5`, `app-socket-v8`), TS·Go 등록(`validate.ts`, `validate.go`).
  - 남는 것: v1–v4, v6, v7, v9 이후 버전과 대화 기록 형식(`handoff.requested`, origin, chain)은 그대로다.
- **eval**:
  - 지울 것: `eval/lib/socket.ts`의 v5·v8 fake, `workspace.ts`의 `DOAN_HANDOFF` 주입, `scenario.ts`의 `handoff` 설정과 v5 경로 패턴, `handoff.ts`·`types.ts`·`context.ts`·`agent.ts`의 handoff 부분, `codex-rule.ts`의 `handoff`·`send` 허용.
  - 시나리오: R10, R11, R14–R17은 retire한다. R8d, R9b, R13은 새 id로 바꾼다.
  - control-eval로 옮기는 판단은 `eval/control/scenarios/`에 넣는다.
- **텍스트 길이 pin**: `HANDOFF_TEXT_LIMIT`를 v5 schema 대신 control의 `z.string().max(10000)`과 묶는다. zod는 UTF-16 단위로, schema는 code point로 센다. 이모지 같은 보조 평면 문자는 두 단위를 차지하므로, 한도를 어떤 단위로 둘지 테스트에 적는다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- 도구 인자 → 형태(canvas handoff, canvas send, explicit send, project start, `bad_request`)
- 거부 코드 → 도구 결과(`{refused}`), 빈 메시지 판정(`/\S/u`와 같게, U+FEFF만 있는 메시지 거부)
- 첨부 수명: 요청 접수 → 시작·거부·취소·failedPersistence 각 경우의 dispose
- `handoffGuidanceFor`: control 여부 × 단계(step 0, 1–4, 5) × 대화 종류(canvas, project)의 안내 문자열
- Missed 판정의 control 여부 조건
- `handoffEligibility`: 진입점이 바뀌어도 같은 입력과 순서를 받는지 고정

## 형식 변경

- 제거만 한다. 새 버전 번호는 없다. CLI와 앱은 같은 번들로 배포되지만, 다른 경로에서 설치된 구버전 CLI가 v5·v8을 보낼 수 있다. 앱은 v1 `bad_request`로 답하고 CLI는 `app_protocol_mismatch`로 읽는다. 이를 runtime 테스트로 고정한다.
- ARCHITECTURE 'Handoff over app-socket v5'의 "v5's chain codes" 예외(§4 앞부분)는 v5와 함께 사라진다.

## Conventions 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다.

## Decision 영향 (승인된 결정, 문서는 T13에서 고친다)

- **PRODUCT**:
  - In scope 10(프롬프트 예외)
  - §3 Out of scope 4(명령 이름 → 도구 이름)
  - §5 item 1 'Resume and permissions'(승인)
  - §5 item 2 'Handoff'(명령 이름, 터미널 에이전트 문장, 받은 버블의 anchor·첨부, 도구 없는 턴의 Missed)
  - §5 'CLI `doan`' item 10의 명령 목록
- **ARCHITECTURE**:
  - §4 경계와 "Known exception" 삭제
  - 'Handoff over app-socket v5'와 'Send over app-socket v8' 절 삭제
  - v3–v8 subfolder 문장, §7 보안 경계와 'Key', 'Profiles'의 `doan-handoff.rules`
  - §11 'Shared formats'의 v5·v8과 `handoffTextLimit` pin, §12 종료 코드
  - §14 도입부("It measures how real Claude Code and Codex use Doan through the shell CLI" — handoff·send가 셸 CLI에서 빠지므로 그 측정이 'Control-tool evaluation'으로 옮겨 간다고 고친다), 'Control-tool evaluation'의 시나리오 목록(옮긴 handoff·send 시나리오), 'Isolation'의 Codex 규칙 목록, 'Handoff scenarios', 'Scenarios are fixed'의 id 목록
- **BACKLOG**:
  - 지울 것: 26행(이전 결정), 155행(Codex가 plain 명령을 따르는지)
  - 고칠 것: 59·150–154·285행
  - 추가할 것: 도구 없는 runner의 한계, 승인 카드의 내부 서버 이름 노출 증가
- **USABILITY-EVAL**: U-024·U-037·U-067(셸 인용·명령 형태)을 해결로 정리한다.
- **README** 146–147행 명령 표: 공개 문서이므로 develop에서 고치고 `/publish`로 main에 옮긴다.

## Postmortem에서 가져온 함정

- 2026-12 "A handoff or doan send started a conversation in a project blocked by an unavailable source": 새 대화를 막는 규칙은 service의 admit callback에 둔다. control canvas 형태로 막힌 project에 보내는 service 테스트를 둔다.
- 2026-12 "In-app control was unreachable… after its prompt guidance left": 위 '턴 프롬프트'. 실제 앱 확인은 connector가 여러 개인 프로필로도 돌린다.
- 2026-12 "A failed source history write left deferred control work pending": failedPersistence로 끝날 때 handoff turn 취소와 첨부 dispose가 둘 다 일어나는지 테스트한다.
- 2026-12 "App-control tools took six calls…": 도구 설명에 `canvas.path`의 출처(`doan_list_canvases`, 이번 턴이 쓴 경로)와 "결과를 기다리지 말고 턴을 끝낼 것"을 적는다.
- 2026-11 "A new handoff conversation's title included later message lines": 첫 줄 제목 테스트를 canvas 형태에도 둔다.
- 2026-10 919행(U+FEFF만 있는 메시지): 빈 메시지 판정을 `/\S/u`로 고정한다.

## 위험과 미지수

- **승인 카드 수**: Default 모드에서 카드가 늘 수 있다(Claude는 지금 handoff 카드가 없다). 변경 전 baseline을 먼저 재고(T0), 변경 뒤와 비교해 기록한다. 합격 기준은 "provider별 동작이 PRODUCT에 새로 적은 규칙과 같다"이다.
- **Plan·Ask first에서의 차단 위치**: provider가 `readOnlyHint: false` 도구를 막으면 앱의 `plan_mode`까지 오지 않는다. 실제 앱 확인에서 어느 쪽이 막는지 기록하고 PRODUCT 문장에 반영한다.
- **턴 끝 직전 호출**: canvas 형태는 동기 접수라 셸 명령과 같은 위치(마지막 단계)에 둘 수 있다. `HELD_END_MS` 동안 들어온 호출이 받아들여지는지, 턴이 바뀐 뒤의 호출이 `caller_expired`로 거부되고 카드가 남지 않는지 테스트한다.
