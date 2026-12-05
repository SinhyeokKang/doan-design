# 설계

## 영향 범위

- 앱:
  - `app/src/main/controlTools.ts`(도구 제거), `controlAuthority.ts`·`controlTransport.ts`(자격 증명 수명), `conversation/runners.ts`·`acpRunner.ts`(주입), `conversation/service.ts`(`controlStart`·`controlSend`·interrupt·queue 경로 제거), `conversation/prompt.ts`(`CONTROL_GUIDANCE`), `conversation/store.ts`·`drafts.ts`(형식 되돌림)
  - 렌더러: 제거한 도구가 쓰던 `control:request` 분기, `overviewRun.ts`(Edit and resend 복원)
  - `app/package.json`·lock(zod)
- CLI: `cli/internal/cli/run.go`·`onboarding.go`·`remove.go`(앱 대화 거부 메시지), `skill.md`(앱 대화 도구 절)
- eval: `eval/`에 앱 대화 시나리오(4단계, PoC 뒤 결정)
- 문서: PRODUCT §3(In scope 6·7·9·10, Out of scope 4·7, 'Resume and permissions'의 fence 문장, 'MCP tools'), ARCHITECTURE('Built-in in-app control', §4 대화 자격 증명, §6 'Skills', §7 ACP `mcpServers: []` 서술, 'Usability eval'), BACKLOG

## 도구 정리표

기준은 사용자 결정의 역할 분리다. CLI 명령이 같은 일을 하면 MCP 도구를 지운다. 다만 앱 대화에서 CLI가 거부하는 일, 앱에만 있는 상태(화면, 읽음 증명, 작업 영수증)를 다루는 일은 MCP에 남긴다.

| 단계 | 제거 도구 | 이유 |
|---|---|---|
| 1 | `doan_handoff`, `doan_start_conversation`, `doan_send_message` | `doan handoff`·`doan send`와 같은 결정. 제거하면 control resume 경로와 origin 메시지 형식 확장이 함께 사라진다 |
| 1 | `doan_interrupt_conversations`, `doan_change_queue` | 사용자 결정 |
| 2 | `doan_render`, `doan_play_open`, `doan_play_act`, `doan_play_render`, `doan_play_close`, `doan_read_artifact` | `doan render`·`doan play`. artifact 읽기는 이 도구들만 쓴다 |
| 2 | `doan_navigate`, `doan_open_prototype` | `doan open [--frame] [--prototype]` |
| 2 | `doan_get_sort`, `doan_set_sort` | `doan sort`(같은 `host.sort`) |
| 2 | `doan_get_workflow` | `doan skill`의 내용을 다시 적은 사본 |
| 2 | `doan_read_project_config`, `doan_change_project_config` | `doan config`. MCP 쪽은 picker를 연다는 차이가 있지만, CLI도 권한 모드와 "요청받았을 때만" 규칙을 따른다 |
| 2 | `doan_export`, `doan_reveal_export` | `doan export -o PATH`. Save 대화상자 차이는 위와 같다. reveal은 MCP export 결과만 다룬다 |

유지하는 겹침 후보와 사유:

- `doan_remove_project`, `doan_open_add_projects`, `doan_request_connection`: CLI는 앱 대화에서 이 일을 거부한다. MCP는 사람의 확인 화면을 연다(사용자 결정 '계정·설정').
- `doan_list_canvases`: `doan ls`가 주지 않는 읽음 증명(fingerprint)을 준다. `doan_mark_read`가 이것을 쓴다.
- `doan_get_view`, `doan_get_context`, `doan_read_selection_text`: 화면 조작 도구가 요구하는 문서 세대와 화면 상태를 준다. `doan active`는 선택 하나만 준다.
- `doan_locate`: 선택을 바꾸지 않고 강조한다(사용자 결정 '화면 조작').

결과: 78개 중 20개를 지우고 58개가 남는다.

## control 자격 증명 수명 (1단계)

#525는 턴마다 새 자격 증명을 발급하고, 그것을 provider에 다시 주입한다. Codex는 thread unsubscribe·resume·reload를 하고(postmortem 2026-12-05 'MCP reload retained a Codex thread's previous control connection'), Claude는 `setMcpServers`를 부른다. 회귀 두 건이 모두 여기서 나온다.

바꾸는 방식:

- 자격 증명은 runner 하나에 한 번 발급한다. provider에는 runner를 열 때 한 번만 주입한다.
- 턴 권한은 앱이 호출마다 판정한다. 그 runner에 지금 진행 중인 턴이 있으면 그 턴의 root·대화·provider·권한 모드로 처리한다. 진행 중인 턴이 없으면(Stop 뒤, 턴 종료 뒤) 거절한다.
- runner가 닫히거나 계정이 바뀌면 자격 증명을 폐기한다.

지키는 성질: Stop·턴 종료 뒤의 호출은 거절되고, 이전 턴의 작업 영수증은 같은 대화의 다음 턴만 읽는다. 바뀌는 성질: 같은 runner의 MCP 연결이 다음 턴에도 이어진다. 그 연결의 호출은 다음 턴의 권한으로 판정된다.

이 방식은 ARCHITECTURE 'Built-in in-app control'의 "a connection cannot inherit a later turn"을 바꾼다. 4단계 문서 승격에서 고친다.

## 순수 함수 (`/tdd` 대상)

- `controlGrant(runnerState, call)` → 허용(그 턴의 caller) | 거절 코드: 진행 중인 턴 없음, 폐기된 runner, 다른 runner.
- 등록 도구 이름 목록: 정리표의 제거 도구가 없고 유지 도구가 있다.
- `prompt.ts`의 사람·handoff 프롬프트 생성: `CONTROL_GUIDANCE`가 없다.
- history `user.message`의 origin 검증과 `drafts.ts`의 agent row 검증: anchor·첨부가 있으면 거절한다(develop `d7fa924a7`과 같은 판정).
- Codex 턴 시작 판단: control 때문에 thread를 다시 열거나 reload하지 않는다. 커넥터 세대 변경에만 reload한다.
- CLI: 앱 대화에서 `onboarding`·`remove`의 거부 메시지가 해당 MCP 도구 이름을 담는다. 터미널에서는 지금 그대로다.

## 형식

- JSON Schema 변경은 없다. `control-auth.v1`은 그대로다.
- history와 `drafts.json`은 develop `d7fa924a7`의 판정으로 되돌리므로 버전을 올리지 않는다.
- 한계: `714f8bbcb`부터 1단계 머지 전까지의 develop 빌드가 anchor·첨부가 든 에이전트 메시지를 썼다면, 그 대화는 1단계 이후 빌드에서 읽히지 않는다. 그 빌드는 배포되지 않았으므로(1단계 전 tester build·릴리스 금지) 개발 기기에만 생긴다.

## 관례·결정 영향

- **셸 전용 서술**: ARCHITECTURE의 "agents reach Doan through the shell CLI"류 서술을 역할 분리로 고친다. CLI는 모든 에이전트의 길이고, MCP는 앱 대화에만 있는 앱 상태·사람 화면용 길이다.
- **fence**: PRODUCT 'Resume and permissions'의 "Doan's conversations … in any permission mode" 문장을 고친다. 파일 접근 fence는 그대로이고, 다른 대화는 앱 제어 도구로만 읽는다(사용자 결정 '대화 읽기').
- **In scope 7·9**: 대화에서 sign-in과 MCP sign-in은 앱 제어 도구로 사람의 화면을 열 때만 가능하다고 고친다.
- **In scope 9 'no MCP servers for terminal sessions'**: legacy external 대화에도 Doan 내장 control 서버가 붙는다. 이 서버는 사람의 커넥터가 아니라고 문장을 구분한다.
- **§6 'Skills'**: 가이드가 유일한 지침 출처라는 규칙을 지킨다. `CONTROL_GUIDANCE`를 없애고, 도구 사용 규칙은 가이드 절과 각 도구 설명에만 둔다.
- `doan check` 규칙 변경은 없다.

## 회고에서 가져온 함정

- 2026-12-05 'MCP reload retained a Codex thread's previous control connection': 턴마다 연결을 바꾸려다 생긴 문제다. 이 설계는 연결을 바꾸지 않는 쪽으로 피한다. 다음 턴의 실제 도구 호출이 다음 턴 caller로 판정되는지 실제 provider로 확인한다.
- 2026-12-05 'A failed source history write left deferred control work pending': handoff 계열 제거 뒤에도 남는 지연 작업(일괄 삭제·Trash·화면 작업)이 모든 턴 종료 경로에서 정리되는지 확인한다.
- 2026-11-26 'A runner refused before spawning kept its session reserved, and a closing Codex server was reused': 자격 증명 발급을 runner 열기로 옮길 때, 발급이 Stop 등록보다 앞서 정리 없이 남지 않게 한다.
- 2026-11-30 'The guide budget test passed while a user-folder install's guide was over budget': 가이드 절 추가 뒤 실제 설치 경로의 가이드 크기를 확인한다.

## PoC 의존

- **연결 유지**: Codex app-server와 Claude SDK에서, runner를 열 때 한 번 주입한 stdio MCP 서버가 여러 턴에 걸쳐 같은 연결로 유지되는지 확인해야 한다. provider가 턴 사이에 서버를 다시 띄우면 자격 증명을 runner마다 한 번 발급하는 설계가 성립하지 않는다. 1단계 첫 task다.
- **앱 대화 eval**: eval이 격리된 패키지 앱에서 앱 대화를 시작하고, 그 대화의 도구 호출을 증거로 읽을 수 있는지 확인해야 한다. 4단계 첫 task다. 안 되면 4단계 eval 항목은 사용자에게 다시 묻는다.

## 한계

- Grok Build·Antigravity·Copilot에서 control 서버가 실제로 뜨는지는 확인하지 않는다(BACKLOG).
- control 자격 증명이 provider 쪽에 어떻게 전달되고 남는지에 대한 강화는 이 feature에서 다루지 않는다.
