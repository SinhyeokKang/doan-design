# 앱 제어 MCP 후속 정리

## 사용자

- **에이전트**: 앱 대화 안에서 Doan을 다루는 에이전트다. 같은 일을 하는 길이 CLI와 MCP 두 갈래로 갈리지 않고, 가이드 하나로 어느 쪽을 쓸지 알 수 있어야 한다.
- **사람**: 앱 제어 도구를 한 번도 쓰지 않는 사람도 포함한다. 도구가 생겼다고 해서 평소 대화가 느려지거나 실패하거나, 요청하지 않은 승인 카드가 뜨면 안 된다.

## 문제

#525(`714f8bbcb`)가 앱 대화에 내장 MCP 서버와 `doan_*` 도구 78개를 넣었다. 머지 전 감사에서 다음을 관찰했다.

- **CLI와 겹치는 도구 21개.** render·play·sort·open·handoff·send 등 CLI 명령과 같은 일을 MCP로도 한다. 가이드의 "요청받았을 때만" 같은 규칙은 MCP 쪽에 없다.
- **도구를 안 써도 겪는 회귀.**
  - Codex 대화는 두 번째 턴부터 매 턴 thread를 다시 열고 MCP 서버를 전부 다시 불러온다. 그 reload가 거절되면 일반 턴이 실패한다.
  - 재사용되는 Claude 프로세스는 MCP 서버 교체가 실패하면 send가 `session_unavailable`로 끝난다.
  - `CONTROL_GUIDANCE`가 사람이 보내는 모든 프롬프트에 붙어 도구 호출을 시킨다.
- **경계 문제.** control에서 시작한 resume은 앱 계정 프로필이 아니라 사람의 터미널 프로필에서 세션을 재개한다.
- **형식 문제.** 에이전트가 보낸 메시지(origin)에 anchor와 첨부를 허용하면서 history와 `drafts.json`의 형식 버전은 그대로 뒀다. 이 형식으로 쓰인 대화는 이전 빌드가 읽지 못한다.
- **문서 모순.** PRODUCT의 fence 문장(다른 대화를 읽지 못한다), In scope 7·9(대화는 sign-in을 제공하지 않는다), CLI의 onboarding·remove 거부, ARCHITECTURE의 `mcpServers: []`와 셸 전용 서술이 #525의 동작과 어긋난다.
- **검증 공백.** `controlTools.ts`와 runner 주입 경로에 테스트가 없다. `/agent-eval`은 터미널 에이전트를 MCP 없이 돌리므로 이 도구를 평가하지 못한다.

## 사용자 결정 (2026-12-05)

- **역할 분리**: CLI가 하는 일은 CLI로만 한다. MCP에는 CLI가 못 하는 일만 둔다.
- **대화 읽기**: 다른 대화의 기록·검색·큐·초안 읽기는 #525대로 등록된 모든 프로젝트에 허용한다. PRODUCT의 fence 문장을 이에 맞춘다.
- **대화 조작**: `doan_interrupt_conversations`와 `doan_change_queue`는 제거한다. 확인을 거치는 일괄 삭제는 유지한다.
- **계정·설정 도구**: #525대로 유지한다. PRODUCT In scope 7·9와 CLI 거부 규칙을 이에 맞춘다.
- **화면 조작 도구**: #525대로 유지하고, 사용 규칙을 가이드에 둔다.
- **순서**: 1단계가 develop에 들어가기 전에는 tester build와 `/release`를 하지 않는다.

## 완료 조건

### 1단계 — 도구를 안 써도 겪는 문제 (머지 직후, 릴리스 차단)

- Codex 대화의 두 번째 이후 턴은 thread를 다시 열거나 MCP reload를 하지 않는다. 커넥터 세대가 바뀔 때만 지금처럼 reload한다. reload 거절은 지금처럼 턴을 실패시키지 않는다.
- 재사용되는 Claude 프로세스는 턴마다 MCP 서버를 교체하지 않는다. control 서버를 띄우지 못해도 send는 실패하지 않고, 그 턴은 control 도구 없이 진행한다.
- Stop 뒤나 턴이 끝난 뒤의 control 호출은 지금처럼 거절된다. 다음 턴의 호출은 다음 턴의 권한으로만 처리된다.
- `doan_handoff`, `doan_start_conversation`, `doan_send_message`가 없다. 대화 시작과 전송은 `doan handoff`·`doan send`로만 한다. 그래서 control에서 시작하는 resume 경로가 없다.
- 에이전트 메시지(origin)의 anchor·첨부 허용을 되돌려, history와 `drafts.json`이 develop `d7fa924a7`의 형식과 같다.
- `CONTROL_GUIDANCE`가 사람의 프롬프트와 handoff 프롬프트에 붙지 않는다.
- `doan_interrupt_conversations`와 `doan_change_queue`가 없다.
- 감사에서 찾은 문서에 없는 동작 변경(Edit and resend 중 다른 대화로 옮길 때의 draft 복원)이 develop `d7fa924a7`의 동작으로 돌아간다.
- hoist된 `zod`가 develop `d7fa924a7`의 4.6.7로 돌아가거나, 4.4.0이어야 하는 이유가 확인된다.

### 2단계 — CLI와 겹치는 MCP 도구 제거

- design.md '도구 정리표'의 제거 대상이 `controlTools.ts`에 없다. 남은 도구는 같은 표의 유지 사유 중 하나를 가진다.

### 3단계 — CLI 정책과 가이드

- 앱 대화에서 `doan onboarding`과 `doan remove`는 지금처럼 거부된다. 거부 메시지는 같은 일을 사람의 확인 화면으로 여는 MCP 도구를 가리킨다.
- `doan skill`의 가이드에 "앱 대화에서만 있는 도구" 절이 있다. 이 절은 도구를 묶음별로 언제 쓰는지와 화면 조작 도구의 "사람이 요청했을 때만" 규칙을 적는다. 터미널 에이전트에게는 이 도구가 없다는 것도 적는다.
- 가이드 크기 예산 테스트가 통과한다.

### 4단계 — 평가와 문서

- `/agent-eval`이 앱 대화에서 MCP 도구를 쓰는 시나리오를 하나 이상 돌릴 수 있다. Claude Code와 Codex에서 통과한다.
- PRODUCT와 ARCHITECTURE가 남은 도구와 정책을 현재 규칙으로 적는다. 모순되는 옛 문장은 지운다.
- 확인하지 못한 항목(Grok·Antigravity·Copilot의 control 서버, 패키징·서명)이 BACKLOG에 있다.

## 범위 밖

- 남는 도구의 기능 추가나 이름 변경.
- 계정·설정·화면 조작 도구의 정책 재검토(사용자 결정으로 유지).
- control 자격 증명을 전달하는 방식의 강화. 별도로 다룬다.
- 일괄 삭제 확인창의 디자인 변경.
