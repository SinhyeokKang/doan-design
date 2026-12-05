# 앱 제어 MCP 후속 정리

## 사용자

- **에이전트**: 앱 대화 안에서 Doan을 다루는 에이전트다. 같은 일을 하는 길이 CLI와 MCP 두 갈래로 갈리지 않고, 가이드 하나로 어느 쪽을 쓸지 알 수 있어야 한다. 터미널 에이전트도 같은 가이드를 읽으므로, 늘어나는 가이드 절은 크기 예산 안에 있어야 한다.
- **사람**: 앱 제어 도구를 한 번도 쓰지 않는 사람도 포함한다. 도구가 생겼다고 해서 평소 대화가 실패하거나, 요청하지 않은 승인 카드나 "Waiting for Doan" 같은 줄이 뜨면 안 된다.

## 문제

#525(`714f8bbcb`)가 앱 대화에 내장 MCP 서버와 `doan_*` 도구 78개를 넣었다. 머지 전 감사에서 다음을 관찰했다.

- **CLI가 완전히 덮는 도구가 있다.** render·play·open·sort·handoff 등이다. 가이드의 "요청받았을 때만" 같은 규칙은 MCP 쪽에 없다.
- **도구를 안 써도 겪는 회귀.**
  - Codex 대화는 두 번째 턴부터 매 턴 thread를 다시 열고 MCP 서버를 전부 다시 불러온다. 그 reload가 거절되면 일반 턴이 실패한다.
  - 재사용되는 Claude 프로세스는 MCP 서버 교체가 실패하면 send가 `session_unavailable`로 끝난다.
  - `CONTROL_GUIDANCE`가 사람이 보내는 모든 프롬프트에 붙어 도구 호출을 시킨다.
  - Codex는 내장 서버를 커넥터와 같은 시작 대기에 넣어, thread에 "Waiting for Doan"이 뜬다.
  - legacy external 대화에도 control 서버가 붙어, 사람의 실제 Codex 설정 서버까지 매 턴 다시 뜬다.
  - Edit and resend 중 다른 대화로 옮기면 복원이 버려진다(Overview와 canvas 패널). Replace 뒤 아무 일도 일어나지 않는 경우도 있다.
- **경계 문제.** 에이전트가 시작한 resume은 사람의 터미널 프로필에서 fence 없이 세션을 재개한다. 다른 대화를 중단하거나 대기열을 바꾸는 도구는 Plan 검사가 없고, 중단은 사람의 Stop과 같게 기록된다.
- **형식 문제.** 에이전트 메시지(origin)의 anchor(history)와 anchor·첨부(`drafts.json` agent row) 허용이 ARCHITECTURE에 기록되지 않은 채 판정이 넓어졌다.
- **문서 모순.** PRODUCT의 fence 문장, In scope 6·7·9, CLI의 onboarding·remove 거부 문구, ARCHITECTURE의 턴 단위 자격 증명·`mcpServers: []`·셸 전용 서술이 #525 또는 이 feature의 결정과 어긋난다.
- **검증 공백.** `controlTools.ts`와 runner 주입 경로에 테스트가 없다.

## 사용자 결정 (2026-12-05)

- **원칙**: 정책을 넓혀 #525를 최대한 받는다. 결함은 고치고, 제거는 아래 기준에만 쓴다.
- **제거 기준**: 현재 CLI가 MCP 도구의 기능을 완전히 덮을 때만 그 MCP 도구를 지운다. 사람의 picker·Save 대화상자를 여는 도구, CLI가 앱 대화에서 거부하는 일을 사람 화면으로 여는 도구, CLI에 없는 기능을 가진 도구는 남긴다.
- **대화 읽기**: 다른 대화의 기록·검색·큐·초안 읽기는 등록된 모든 프로젝트에 허용한다. PRODUCT의 fence 문장을 이에 맞춘다.
- **start·send 유지**: `doan_start_conversation`과 `doan_send_message`는 남긴다. resume 모드는 뺀다(legacy external 경로는 BACKLOG의 제거 대상이다). 에이전트 메시지의 anchor·첨부는 허용하고 형식 확장으로 기록한다.
- **interrupt·큐 유지(조건부)**: `doan_interrupt_conversations`와 `doan_change_queue`는 남기되 Plan에서 거절하고, 에이전트가 멈춘 중단은 history의 중단 기록에 멈추게 한 대화 ID(`by`)를 더해 사람의 Stop과 구분하고, 가이드의 "사람이 요청했을 때만" 규칙에 넣는다.
- **일괄 삭제·계정·설정·화면 조작 도구**: #525대로 유지한다. PRODUCT In scope 7·9와 CLI 거부 문구를 이에 맞춘다.
- **자격 증명 수명**: control 자격 증명을 runner마다 한 번 발급하고 턴 권한은 앱이 판정한다(ARCHITECTURE 'a connection cannot inherit a later turn' 변경 승인). 이전 턴의 background 작업 때문에 재사용된 Claude 프로세스가 다음 턴 권한으로 도구를 부르는 경우는 한계로 둔다.
- **legacy external**: control 서버는 앱 계정 대화에만 붙인다.
- **Edit and resend**: 사람이 누른 경우와 `doan_restore_failed_request` 모두 develop `d7fa924a7`의 동작으로 되돌린다.
- **평가**: MCP 도구는 `/agent-eval`로 평가하지 않는다. eval은 앞으로도 CLI만 잰다.
- **순서**: 3단계가 develop에 들어가기 전에는 tester build와 `/release`를 하지 않는다. PRODUCT·ARCHITECTURE는 각 단계 PR이 자기 변경분을 고친다.

## 완료 조건

### 1단계 — 회귀와 경계

- Codex 앱 계정 대화의 두 번째 이후 턴은 thread를 다시 열거나 MCP reload를 하지 않는다. 커넥터 세대가 바뀔 때만 지금처럼 다음 턴 시작에 reload하고, control 도구는 reload 뒤에도 남는다. reload 거절은 턴을 실패시키지 않는다.
- 재사용되는 Claude 프로세스는 턴마다 MCP 서버를 교체하지 않는다. control 서버를 띄우지 못하면 그 runner는 control 도구 없이 진행하고 send는 실패하지 않는다.
- control 호출은 호출을 시작한 턴의 권한으로만 처리된다. 그 턴이 끝났거나 Stop된 뒤에 확인되는 호출은 거절된다. 턴 N에 시작한 호출이 턴 N+1의 권한을 얻지 못한다.
- legacy external 대화에는 control 서버가 붙지 않는다.
- 내장 control 서버는 thread의 MCP 시작 대기·미준비 줄에 나오지 않는다.
- `CONTROL_GUIDANCE`가 사람의 프롬프트와 handoff 프롬프트에 붙지 않는다. Ask first 대화에서 앱 제어가 필요 없는 요청의 턴에는 Doan 도구 승인 카드가 뜨지 않는다.
- `doan_handoff`가 없다.
- `doan_start_conversation`에 resume 모드가 없다. 남은 모드(새 대화)는 지금처럼 동작한다.
- `doan_interrupt_conversations`와 `doan_change_queue`는 Plan에서 `plan_mode`로 거절된다. 에이전트가 멈춘 턴은 history의 중단 기록에 멈추게 한 대화 ID와 함께 남고, thread와 대화 strip에서 사람의 Stop과 구분해 보인다. 이전 빌드는 이 기록을 사람의 Stop으로 읽는다.
- 에이전트 메시지의 anchor·첨부는 history·`drafts.json`의 형식 확장으로 ARCHITECTURE에 기록되고, 이전 빌드(`v0.1.39`)에서의 결과가 함께 적힌다: history 확장 값을 담은 대화는 읽지 못하는 행이 되고, drafts 확장 값을 담은 대화는 그 대화의 대기 메시지·returned draft(사람 것 포함)가 숨겨지며 그 대화에서 give-back이나 held send가 일어나면 사람 메시지를 잃을 수 있다. 다른 대화와 start 초안은 영향이 없다.
- Edit and resend(사람과 `doan_restore_failed_request` 모두)는 develop `d7fa924a7`처럼 결정 뒤의 draft 기준으로 복원하고, 다른 대화로 옮겨도 원래 대화의 draft에 복원하며 focus만 주지 않는다. Overview와 canvas 패널이 같다.
- `app/package-lock.json`의 `zod`는 4.6.7 하나이고 `@modelcontextprotocol/server`의 범위를 만족한다.
- PRODUCT와 ARCHITECTURE가 1단계의 결정(자격 증명 수명, legacy external, resume 모드 제거, interrupt·큐 조건, 형식 확장, 프롬프트에 control 지침을 두지 않음)을 현재 규칙으로 적는다.

### 2단계 — CLI가 완전히 덮는 MCP 도구 제거

- design.md '도구 정리표'의 2단계 제거 도구 11개가 `controlTools.ts`와 가이드·도구 설명 어디에도 없다. 남은 도구는 66개다.
- PRODUCT In scope 10의 도구 목록이 남은 도구와 맞는다.

### 3단계 — CLI 정책과 가이드

- 앱 대화에서 `doan onboarding`과 `doan remove`는 지금처럼 거부된다. 거부 메시지는 하위 명령별로 대응하는 앱 제어 도구를 가리키고, 그 도구가 없으면 사람에게 앱의 해당 화면이나 터미널을 부탁하라고 말한다. 메시지에 "MCP"라는 낱말은 쓰지 않는다.
- `doan skill` 가이드에 "앱 대화 도구" 절이 있다. 이 절은 앱 대화에만 있는 도구라는 점, "사람이 요청했을 때만" 규칙과 그 대상 묶음, "작업 수락은 완료가 아니다" 규칙을 적는다. 도구별 세부는 도구 설명에 둔다.
- 가이드 크기 예산 테스트가 통과한다.
- 가이드·CLI 메시지 변경에 따른 `/agent-eval`이 Claude Code와 Codex에서 통과한다.
- PRODUCT와 ARCHITECTURE가 CLI 거부 문구와 가이드 규칙을 현재 규칙으로 적는다.

### 4단계 — 마무리

- 확인하지 못한 항목(Grok·Antigravity·Copilot의 control 서버, 패키징·서명, 일괄 삭제 확인창 canvas의 사용자 확인)이 BACKLOG에 있다.
- ARCHITECTURE §14가 MCP 도구는 평가 대상이 아니라고 적는다.
- 이 디렉터리가 지워진다.

## 범위 밖

- 남는 도구의 기능 추가나 이름 변경.
- 계정·설정·화면 조작 도구의 정책 재검토(사용자 결정으로 유지).
- MCP 도구의 `/agent-eval` 평가(사용자 결정).
- control 자격 증명 처리 강화. 별도 작업으로 다룬다.
- 일괄 삭제 확인창의 디자인 변경. 확인한 draft canvas가 없다는 점은 BACKLOG로 넘긴다.
