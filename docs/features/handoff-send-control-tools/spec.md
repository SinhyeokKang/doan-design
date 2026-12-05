# handoff·send를 앱 control 도구로 통일 — spec

선행 feature: `control-eval`. 이 feature가 옮기는 handoff·send 측정은 그 루틴에서 이뤄지므로, control-eval이 먼저 병합되어야 한다.

## 사용자

- **에이전트**(Doan 앱 대화의 Claude Code·Codex·Grok Build·Antigravity·GitHub Copilot): 셸 명령 대신 control 도구 두 개(`doan_start_conversation`, `doan_send_message`)로 일을 넘기거나 메시지를 보낸다. 대상은 이번 턴이 만든 새 canvas, 사람이 지목한 기존 canvas, 다른 canvas의 대화다. 지금 CLI와 control 도구가 따로 하던 기능을 두 도구가 모두 맡는다.
- **사람**:
  - canvas 카드, 받은 handoff·send 버블, 토스트와 화면 이동, chain 한도, Queue, Missed 카드는 지금 규칙을 따른다.
  - 바뀌는 것은 세 가지다.
    - 승인 카드가 권한 모드를 따른다(Default에서는 카드, Plan은 거부, 전체 허용에서는 묻지 않음). 지금은 Claude는 Doan 카드가 없고, Codex는 handoff만 한 번 묻는다.
    - canvas 경로로 보낸 handoff·send에도 anchor와 첨부가 붙을 수 있으므로, 받은 버블이 그것을 보여 준다.
    - control 도구가 없는 턴에는 Missed 카드가 뜨지 않는다.

## 문제 (관찰된 사실)

- 같은 일을 하는 경로가 둘이다. `doan handoff`·`doan send`(CLI, app-socket v5·v8)와 `doan_start_conversation`·`doan_send_message`(control 도구)가 겹친다. ARCHITECTURE §4 'Built-in in-app control'은 이를 "Known exception"으로 적어 두었다.
- `doan handoff`·`doan send`는 터미널 에이전트를 `not_app_conversation`으로 바로 거부한다. 앱 대화에서만 쓰는 기능이므로, §4의 경계 기준으로 보면 control 도구에 속한다.
- 셸 경로라서 생기는 부담이 있다.
  - 메시지를 작은따옴표로 감싼 한 개의 인자로만 넘겨야 한다(heredoc·pipe 금지, `'\''` 이스케이프). USABILITY-EVAL U-024·U-037·U-067이 이 형태에서 생겼다.
  - Codex 샌드박스에서는 `app_not_running` 다음에 escalation 절차를 거쳐야 한다.
- BACKLOG의 이전 결정("control 도구 두 개를 CLI로 옮긴다")과 반대 방향이다. 이번 feature가 그 결정을 대체한다.

## 완료 조건

1. control 도구 두 개만으로 다음 네 가지가 동작한다.
   - 이번 턴이 만든 새 canvas로 handoff
   - 사람이 지목한 기존 canvas로 handoff
   - canvas의 최신 reachable 대화로 send(reachable 대화가 없으면 새 대화 시작)
   - project 대화 시작과 대화 ID를 지정한 send(지금 동작 유지)
2. 1의 canvas 경로 동작마다 아래 규칙이 지금과 같다. 각각 service 회귀 테스트로 고정한다.
   - 거부 코드: `same_canvas`, `already_requested`, `plan_mode`, `chain_one`, `chain_limit`, `chain_return`, `not_running`, `root_mismatch`
   - settle 판정(`settleDeadline`)과 늦게 목록에 오르는 새 canvas
   - 카드 문구: "Hands off when this turn ends", "Sends when this turn ends", "Handed off", "Didn’t hand off.…"
   - 화면 이동과 토스트
   - Queue 처리, Missed 카드, rename된 canvas 거부
   - Stop이 pending 요청을 취소하는 경우
   - 삭제된 대상
   - 막힌 project(unavailable source)
   - 첫 줄 제목
3. canvas 경로 handoff·send에 anchor와 첨부 파일을 붙일 수 있다. 받은 버블은 PRODUCT에 새로 적는 규칙과 `/design-draft`로 정한 모양대로 그것을 보여 준다.
4. 턴 프롬프트의 `HANDOFF_GUIDANCE`와 `RECEIVED_GUIDANCE`는 셸 명령 대신 두 도구를 정확한 이름으로 안내한다. control 도구가 없는 runner의 턴에는 이 안내를 넣지 않는다. 그 턴이 만든 canvas에는 Missed 카드를 띄우지 않는다.
5. 승인 카드는 권한 모드를 따른다. Codex 프로필의 `rules/doan-handoff.rules`는 새로 만들지 않고, 기존 프로필에 남은 파일은 지운다.
6. 다음이 제거되고, 남은 참조를 찾는 grep 결과가 0이다.
   - `doan handoff`·`doan send` 명령
   - app-socket v5·v8 처리
   - `DOAN_HANDOFF` 키
   - 구버전 CLI의 v5·v8 요청은 v1 `bad_request`를 받고, 대화를 시작하지 않는다.
7. eval이 정리된다.
   - control-eval로 옮기는 시나리오: R10, R11, R14, R15, R16, R17이 재던 판단(새 canvas handoff, 지목한 canvas handoff, send, 요청 없음, 받은 턴). 옮긴 뒤 `/agent-eval`의 해당 시나리오는 retire한다.
   - `/agent-eval`에 남기는 시나리오: R8d, R9b, R13은 바뀐 턴 프롬프트로 새 id를 받고(ARCHITECTURE §14 'Scenarios are fixed'), `noHandoff` 체크는 뺀다.
8. Claude Code와 Codex의 실제 앱 대화에서 새 canvas handoff, 기존 canvas handoff, send가 각각 한 번씩 끝까지 동작한다. 받는 쪽 대화가 시작되어 응답한다. 승인 카드 수는 변경 전 baseline과 함께 기록된다.
9. PRODUCT·ARCHITECTURE·BACKLOG·USABILITY-EVAL·README가 현재 규칙으로 고쳐진다(tasks T13의 목록).

## 비목표

- canvas 카드, 토스트, chain 한도, Queue 같은 사람이 보는 동작은 위에 적은 세 가지 말고는 바꾸지 않는다.
- 터미널 에이전트에게 handoff 경로를 새로 주지 않는다(지금도 없다).
- Claude Code report turn에서는 지금처럼 handoff·send를 거부한다(BACKLOG의 기존 한계 유지).
- 승인 카드 문구에 내부 서버 이름이 보이는 문제(BACKLOG 'A Claude Code permission card … names the internal server')는 이번에 풀지 않는다. 노출이 늘어나는 점만 BACKLOG에 적는다.
- Grok Build·Antigravity·Copilot의 실제 계정 확인은 하지 않는다. 지금 `doan handoff`로 확인했던 BACKLOG 항목들은 도구 이름으로 다시 쓰고 "다시 미검증"으로 적는다.
- `doan sort` 은퇴는 별도 feature다(BACKLOG).
