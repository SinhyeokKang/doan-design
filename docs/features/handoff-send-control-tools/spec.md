# handoff·send를 앱 control 도구로 통일 — spec

## 사용자

- **에이전트**(Doan 앱 대화 안에서 도는 Claude Code·Codex·Grok Build·Antigravity·GitHub Copilot): 이번 턴이 만든 새 canvas, 사람이 지목한 기존 canvas, 다른 canvas의 대화로 일을 넘기거나 메시지를 보낼 때 셸 명령 대신 앱 내장 control 도구 하나의 경로만 쓴다.
- **사람**: 보이는 동작(canvas 카드, 받은 handoff·send 버블, 토스트와 화면 이동, chain 제한, Missed 카드)은 그대로다. 승인 카드가 셸 명령 카드에서 Doan 도구 카드로 바뀐다.

## 문제 (관찰된 사실)

- 같은 일을 하는 경로가 둘이다. `doan handoff`/`doan send`(CLI, app-socket v5·v8)와 `doan_start_conversation`/`doan_send_message`(control 도구)가 겹치고, ARCHITECTURE §4 'Built-in in-app control'은 이를 "Known exception"으로 적어 두었다.
- `doan handoff`/`doan send`는 터미널 에이전트를 `not_app_conversation`으로 바로 거부한다(ARCHITECTURE 'Handoff over app-socket v5' 'Before the app'). 앱 대화 전용이라, §4 경계 기준("터미널 에이전트도 필요하면 CLI, 실행 중인 앱에 기대면 control 도구")으로 보면 control 도구 쪽 기능이다.
- 셸 경로라서 생기는 부담이 있다. Codex 샌드박스에서는 `app_not_running`이 나면 escalation 절차를 거쳐야 하고, 메시지를 작은따옴표로 감싼 한 개의 인자로만 넘겨야 한다(heredoc·pipe 금지, `'\''` 이스케이프). 실행 키(`DOAN_HANDOFF`)도 환경 변수로 전달된다.
- BACKLOG에 적힌 이전 결정("control 도구 두 개를 CLI로 옮긴다")과 반대 방향이다. 이번 feature가 그 결정을 대체한다.

## 완료 조건

1. 앱 대화의 에이전트가 control 도구만으로 다음을 할 수 있다. 각 동작은 기존 PRODUCT §5 item 2 'Handoff'(Send·Chains·Queue·Missed 포함)와 item 3 'Canvas cards' 규칙을 그대로 지킨다.
   - 이번 턴이 만든 새 canvas로 handoff한다. 턴이 끝난 뒤 canvas가 목록에 올라오면 판정한다.
   - 사람이 지목한 기존 canvas로 handoff한다.
   - canvas의 최신 reachable 대화로 send한다. reachable 대화가 없으면 새 대화를 시작한다.
2. 턴 프롬프트(`HANDOFF_GUIDANCE`와 chain용 안내)가 셸 명령 대신 이 도구를 안내한다.
3. `doan handoff`·`doan send` 명령, app-socket v5·v8 처리, `DOAN_HANDOFF` 키가 제거된다. 남은 참조 grep 결과가 0이다.
4. handoff 판단을 재던 `/agent-eval` 시나리오(R9b, R10, R11, R13–R17, R8d)가 새 경로로 계속 측정된다. 측정 방식은 design.md의 '평가'를 따른다.
5. PRODUCT·ARCHITECTURE·BACKLOG가 현재 규칙으로 고쳐진다. §4의 "Known exception"이 사라지고, Out of scope 4의 예외 문구에서 CLI 명령 이름이 빠진다.
6. 다섯 provider 중 Claude Code와 Codex의 실제 앱 대화에서, 새 canvas handoff·기존 canvas handoff·send가 각각 한 번씩 끝까지 동작한다(`/runtime-test`).

## 비목표

- canvas 카드, 받은 버블, 토스트, chain 한도, Queue 처리 같은 사람이 보는 동작은 바꾸지 않는다.
- control 도구 전체를 재는 별도 평가 루틴(BACKLOG 'A separate evaluation routine for in-app control tools')은 만들지 않는다. 이번에는 handoff·send 측정만 옮긴다.
- 터미널 에이전트에게 handoff 경로를 새로 주지 않는다(지금도 없다).
- Grok Build·Antigravity·Copilot의 실제 계정 확인은 하지 않는다. BACKLOG 'Not verified in the real app'에 남긴다.
