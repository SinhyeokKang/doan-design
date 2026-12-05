# handoff·send를 앱 control 도구로 통일 — design

## 영향 받는 컴포넌트

- **앱 main**
  - `controlTools.ts`: 도구 형태는 아래 '도구 형태'를 따른다.
  - `conversation/service.ts`: `requestHandoff`/`requestSend`(socket 진입)와 `controlStart`/`controlSend`(control 진입)를 한 경로로 합친다. 판정, settle deadline, Missed, 카드, 화면 이동·토스트는 지금의 handoff 경로(`takeRequest` → 판정)를 그대로 쓴다. 바뀌는 것은 진입점뿐이다.
  - `runtime.ts` `answerLine`: v5·v8 분기를 제거한다.
  - `openRunner`: `DOAN_HANDOFF` 키 발급과 `handoffKeys`를 제거한다. 요청한 대화는 control caller(`conversationId`, `turnId`)로 식별한다.
- **턴 프롬프트** `conversation/prompt.ts`: `HANDOFF_GUIDANCE`와 chain 안내 문구를 도구 호출로 바꾼다. 메시지 내용 요구(요청, 결정 사항, 만든 것, 남은 것)와 "하지 말 것" 조건은 그대로 둔다. 셸 인용 규칙은 필요 없어지므로 뺀다.
- **CLI**: `handoff.go`, `handoff_rules.go`, `send.go`, `send_rules.go`와 각 테스트, `run.go`의 `DOAN_HANDOFF` 읽기, help·명령 목록을 제거한다. `messageCommand` 공용 intake도 함께 없앤다.
- **형식**: `schema/app-socket.v5.schema.json`, `schema/app-socket.v8.schema.json`과 fixture, TS·Go 등록을 제거한다.
- **eval**: `eval/lib/socket.ts`의 v5·v8 fake, `scenario.ts`의 `DOAN_HANDOFF` 주입, handoff 시나리오의 checks를 바꾼다('평가' 참고).
- **skill**: `cli/internal/cli/skill.md`(가이드)에는 handoff 명령이 없으므로 바뀌지 않는다. 확인만 한다.

## 도구 형태 (사용자 결정)

**기존 두 도구를 넓힌다.** 도구 수가 늘지 않고, §4의 겹침이 사라진다.

- `doan_start_conversation`: `canvas.path`로 새 canvas(턴이 끝날 때 아직 목록에 없을 수 있음)와 기존 canvas를 모두 받는다. 판정은 지금의 handoff 판정 그대로다. 정확히 한 canvas로 목록에 오르고 source의 canvas가 아니어야 하며, settle deadline은 10초다. `mode: "project"`(project 대화 시작)는 그대로 둔다.
- `doan_send_message`: `conversationId` 대신 `canvas.path`도 받는다. 그러면 지금 `doan send`처럼 그 canvas의 최신 reachable 대화로 보내고, 없으면 새 대화를 시작한다. `conversationId`를 주면 지금처럼 그 대화로 고정한다.
- 두 도구의 기존 기능(project 대화 시작, `conversationId`로 고정한 send, anchor, 첨부 파일)은 그대로 남는다. anchor와 첨부 파일은 canvas 경로로 보내는 handoff·send에도 붙일 수 있다. 결과적으로 CLI 두 명령과 control 도구 두 개의 기능을 모두 이 두 도구가 맡는다.
- 두 도구 모두 지금처럼 턴이 정상으로 끝난 뒤 실행되고(`afterTurn`), receipt를 돌려준다. 카드("Hands off when this turn ends"/"Sends when this turn ends")는 요청을 받은 순간부터 보인다. 지금 socket 요청과 같다.
- 거부 코드(`same_canvas`, `already_requested`, `plan_mode`, `chain_one`, `chain_limit`, `chain_return`, `root_mismatch`, `not_running`)는 `blocked` 결과 데이터로 돌려준다. `not_app_conversation`은 control 도구에서는 생길 수 없으므로 사라진다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- `handoffEligibility`(`conversation/handoff.ts`): 이미 순수 함수다. 진입점이 control caller로 바뀌어도 같은 입력·같은 순서를 받는지 테스트로 고정한다.
- control 인자 → handoff 요청 변환: `canvas.path`/`conversationId`/`mode` 조합이 handoff·send·explicit send·project start 중 어디로 가는지와 잘못된 조합(`bad_request`)을 고른다. 새 순수 함수다.
- 거부 코드 → 도구 결과 매핑: socket 응답의 `nextSteps`와 같은 뜻을 담는다(`chain_one`·`chain_limit`는 "이번 턴에 다시 묻지 말 것").
- 턴 프롬프트 문구: 단계(step 0, step 1–4, step 5)와 대화 종류(canvas, project)별 안내 문자열을 snapshot 테스트로 고정한다.

## 형식 변경

- 제거만 한다. app-socket v5·v8 스키마와 fixture를 지운다. v1–v4, v6, v7과 그 뒤 버전은 그대로이며, 새 버전 번호는 쓰지 않는다.
- 대화 기록 형식(`handoff.requested`와 origin, chain)은 바꾸지 않는다. 기존 기록은 그대로 읽힌다.
- CLI와 앱은 같은 번들로 배포되므로, 구버전 CLI가 새 앱에 v5·v8을 보내는 경우는 v1 `bad_request` → `app_protocol_mismatch`로 끝난다(지금의 미지원 버전 처리와 같다).

## Conventions 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다.

## Decision 영향 (사용자 승인 필요)

- ARCHITECTURE §4 'Built-in in-app control' 경계: CLI 목록에서 "handoff and send"를 빼고, control 도구 목록에 넣는다. "Known exception" 줄을 지운다.
- ARCHITECTURE 'Handoff over app-socket v5'와 'Sending over app-socket v8' 절을 지우고, §7 'Agent conversation runtime and IPC' 'Handoff'의 진입점 설명을 control 도구로 바꾼다.
- PRODUCT §3 Out of scope 4와 §5 item 2 'Handoff': `doan handoff`/`doan send` 이름을 도구 이름으로 바꾼다. "Terminal agents cannot hand off or send" 문장은 "터미널 에이전트에는 이 도구가 없다"로 고친다. 사람이 보는 규칙은 그대로다.
- BACKLOG 26행("control 도구 두 개를 CLI로 옮긴다")을 지운다. 27행(control 도구 평가 루틴)의 "after the start/send move" 조건을 고친다.
- ARCHITECTURE §14: handoff·send를 측정하는 방식이 바뀌므로 'Handoff scenarios' 절을 고친다.

## 평가 (사용자 결정)

**eval에 fake control MCP 서버를 두고, handoff·send 도구 두 개만 노출한다.** 지금 fake app이 v5·v8에 답하는 일을 MCP로 옮기는 것이라, 9개 시나리오의 판단 측정(R14/R15의 도구 선택, R16의 요청 없음, R17의 받은 턴)이 끊기지 않는다.

- `eval/lib/`에 stdio MCP 서버를 추가한다. 시나리오 설정(`handoff: {canvas, received}`)에 따라 지금 fake와 같은 순서로 답하고, 거부(`already_requested`, `chain_one`, `chain_limit`)도 같다. 호출은 `work.jsonl`처럼 기록한다.
- Claude Code에는 `--mcp-config`로, Codex에는 config로 등록한다. 등록 방식이 provider마다 다르므로 첫 task를 PoC로 둔다.
- §14 "control tools are not evaluated"는 "handoff·send 두 도구만 fake 서버로 잰다"로 바뀐다.

## Postmortem에서 가져온 함정

- `docs/postmortem/2026-12.md` "A handoff or doan send started a conversation in a project blocked by an unavailable source": 새 대화를 막는 규칙은 IPC 한 분기가 아니라 service의 admit callback에 둔다. 진입점을 합칠 때 control 경로도 같은 admit을 지나야 하고, 막힌 project로 control handoff를 보내는 service 테스트로 고정한다.
- `docs/postmortem/2026-11.md` "A new handoff conversation's title included later message lines": 제목은 첫 줄만 쓴다. control 경로로 시작한 대화도 같은 테스트로 덮는다.
- `docs/postmortem/2026-10.md` 919행(U+FEFF만 있는 `--message`): CLI의 trim 규칙과 앱 ajv의 `/\S/u`가 달라 생긴 문제였다. control 경로에서는 앱 한 곳에서만 검증하므로 이 문제는 사라진다. 빈 메시지 판정이 `/\S/u`와 같은지는 테스트로 고정한다.
- `docs/postmortem/2026-12.md` "App-control tools took six calls, raised the window…": 도구 설명에 인자의 출처와 기본값을 적는다. `canvas.path`는 `doan_list_canvases`나 이번 턴이 쓴 경로에서 온다는 것을 명시한다.

## 위험과 미지수

- **승인 카드**: Default 모드에서 control 도구 호출마다 카드가 뜬다(`readOnlyHint: false`). 지금 셸 `doan handoff`에도 카드가 뜨는지는 provider마다 다르다. 실제 앱 probe에서 카드 수를 전후로 비교한다.
- **턴 끝 직전 호출**: 지금 안내는 handoff를 "마지막 단계"로 두고 셸 명령이 즉시 돌아온다. control 도구는 receipt를 돌려주고 턴이 끝난 뒤 실행되므로(`afterTurn`) 같은 위치에 둘 수 있다. 다만 에이전트가 `doan_get_operation`으로 결과를 기다리려 할 수 있으니, 설명에 "결과를 기다리지 말고 턴을 끝낼 것"을 적는다(지금 도구 설명과 같다).
- **Claude Code report turn**: BACKLOG 285행처럼 report turn에서는 handoff가 거부된다. control 경로에서도 같은지 확인하고, 바뀌면 BACKLOG를 고친다.
- **PoC 의존**: eval fake MCP 등록(Claude `--mcp-config`, Codex config)은 아직 확인되지 않았다. 첫 task로 둔다.
