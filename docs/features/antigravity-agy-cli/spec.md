# Antigravity를 설치된 `agy` CLI로 실행 — spec

## 사용자

- **사람**: Setup(첫 실행 Agent step, Settings > Agents)의 Antigravity 행에서 Claude Code·Codex·Cursor처럼 Install·Update로 `agy` CLI를 설치하고 업데이트한다. 그 뒤 Sign in과 대화는 지금처럼 쓴다.
- **에이전트**: 바뀌는 것이 없다. Doan 대화 안의 Antigravity 에이전트는 지금처럼 프로필의 doan 스킬 stub을 읽는다. 터미널 `agy` 세션은 이미 Agent setup의 `~/.gemini/config/skills/doan` 링크를 쓴다.

## 문제 (관찰된 사실)

- Doan은 Antigravity를 사용자의 `agy` CLI로 실행하지 않는다. Google이 IDE 확장용으로 배포하는 ACP 서버 아카이브(1.3.0)를 `dl.google.com`에서 직접 내려받아 실행한다(`app/src/main/agentAuth/antigravity.ts`).
  - Google은 이 아카이브의 URL과 해시를 공개하지 않는다. 그래서 Doan이 Orca 1.4.240에서 가져온 URL과 SHA-256을 고정해 쓴다(ARCHITECTURE §7 'Antigravity server', 승인된 예외).
  - 서버 버전은 Doan 릴리스에 묶여 있다. Google이 서버를 고쳐도 Doan을 새로 릴리스해야 반영된다.
  - 내려받는 크기는 수백 MB다.
- Setup의 Antigravity 행에는 Install·Update가 없다. PRODUCT §5 item 0은 이를 "Antigravity has none: Doan downloads its server"로 정하고 있다. 다른 네 provider는 설치된 CLI를 실행하고, 이 행에서 설치(Copilot을 뺀 셋은 업데이트도)할 수 있다.
- Doan은 처음에 `agy` CLI를 썼다. 그러다 2026-10-28 커밋 `bf5c7c09c`에서 ACP 서버로 바꿨다. 이유는 두 가지였다.
  - dedicated HOME에서 `agy`가 keyring에 저장할 때 macOS Keychain 대화상자가 떴다(`providers.ts`의 Antigravity 주석).
  - 로그인을 expect relay로 처리해야 했다.
- 2026-11-05 provider-usage PoC에서 쓴 `agy`(1.4.9)는 Doan 서버의 토큰을 읽지 않고 자기 로그인을 요구했다(커밋 `016c79295`).
- 2차 자료에 따르면 `agy` 1.5.0부터 `agy acp` 하위 명령이 stdio ACP 서버를 띄운다. Google 공식 문서에서 확인하지 못했고, 이 Mac에는 `agy`가 설치돼 있지 않다.

## 대가

- 사람이 `agy`를 직접 설치해야 한다. 지금은 Sign in만 누르면 Doan이 서버를 내려받는다.
- 확인한 버전 하나로 고정하던 방식이 다른 provider처럼 최소 버전만 두는 방식으로 바뀐다(ARCHITECTURE §7 'Versions', 최대 버전 없음). 사람의 `agy`는 Doan 밖에서 스스로 업데이트될 수 있다. 그래서 Doan이 확인하지 않은 더 높은 버전의 대화 표면이 바뀌면 실행 중에 깨질 수 있다. Doan이 띄우는 프로세스에서는 자동 업데이트를 끄고, 새 버전의 handshake를 읽지 못하면 Runtime compatibility가 `incompatible`을 기록한다. 이 위험은 받아들인다(사람이 결정).
- Doan이 Orca·터미널과 같은 `agy` 바이너리를 쓴다. 자격 증명은 계속 Doan 프로필에만 있다.
- `GEMINI_HOME`과 파일 저장소 스위치가 문서화되지 않은 동작이라는 점은 이 feature 뒤에도 남는다.

## 완료 조건

PoC P1–P5가 모두 통과했을 때만 구현으로 넘어간다. P-호환의 결과는 완료 조건 5의 분기만 정하고, P6은 선택이다. P1–P5 중 하나라도 실패하면 이 feature는 PoC 결과만 BACKLOG에 남기고 끝난다(아래 비목표).

1. Antigravity의 tool facts는 Cursor처럼 로그인 셸 PATH에서 `agy`를 찾고, 그 버전을 최소 버전과 비교한다.
   - `agy`가 없으면 Setup 행에 Install이 보인다.
   - 최소 버전보다 낮고 floor 이상이면 Update가 보인다. Install과 Update는 Terminal 창을 열어 명령을 보여 주고, 사람이 Return을 누를 때만 실행한다.
   - floor 미만이거나 판정할 수 없는 버전이면 Update는 공식 설치 페이지를 연다. P1에서 update가 실제 HOME과 프로필 HOME에서 다른 바이너리를 고른다고 확인되면 Copilot처럼 update 명령을 두지 않는다.
2. Sign in, 상태 확인, sign-out과 대화가 `agy acp`로 동작한다. 대화에는 새 대화, `session/load`로 이어 하기, permission, Antigravity 질문, 모델·모드, Stop, `usage_update`가 들어간다. 동작 범위는 지금 고정 서버로 확인된 것과 같고, 다음 두 가지만 다르다(사람이 결정).
   - Full access 턴은 `agy acp --dangerously-skip-permissions`로 띄운다. `agy`에 대응하는 모드가 없기 때문이다(tasks Q6, P7).
   - Antigravity 질문은 턴이 끝난 뒤 답 popover에 뜨고, 고른 답은 다음 메시지로 간다. `agy`가 질문을 띄운 채 턴을 끝내기 때문이다(tasks Q7).
3. Doan이 띄우는 모든 `agy` 프로세스가 대상이다. tool facts의 `--version`, 실행 전 `--version`, sign-in, status, sign-out, 대화, 모델·스킬 목록 읽기가 모두 포함된다. 이 프로세스들은 실제 `~/.gemini`, 실제 `gemini | antigravity` Keychain 항목, 다른 프로필에 쓰지 않고, Keychain 대화상자도 띄우지 않는다. 확인은 PoC pid 트리의 쓰기를 process watch와 재귀 listing으로 가려내서 한다(POSTMORTEM 2026-11-09).
4. Doan은 Antigravity 서버를 더 이상 내려받지 않는다.
   - 고정 URL·해시와 설치 코드가 없어진다.
   - `cli_install_failed`를 보내는 앱 쪽 경로와 Antigravity 다운로드 문구가 없어진다(`homeComposer.ts:141`, `agentAuthView.ts:60`, `agentAuthView.ts:148`).
   - 앱은 시작할 때 userData의 `agent-runtimes/antigravity-acp/`를 지운다.
5. 앱을 업데이트한 기존 Antigravity 사용자는 기존 상태 화면을 그대로 본다. 전용 상태나 문구는 만들지 않는다(사람이 결정).
   - `agy`가 없으면 연결이 있어도 행은 Install을 보이고, 대화는 `cli_missing`으로 막힌다.
   - P-호환에서 `agy acp`가 1.3.0의 토큰과 세션을 읽으면 연결과 대화가 그대로 이어진다.
   - 읽지 못하면 연결은 기존 재로그인 상태로 보이고, 예전 대화를 이어 하면 `session_unavailable`이 된다. 파일은 옮기지 않는다.
   - 이 경우 "Edit your request and send it again" 안내가 막다른 길이 되는데, 이를 BACKLOG의 알려진 한계로 적는다.
6. Antigravity 프로세스는 모두 outer fence 안에서 실행된다. sign-in·status·sign-out의 `acpExec`와 실행 전 `--version`도 들어간다. 사람의 HOME에서 도는 tool facts의 `--version`은 다른 provider와 같이 fence 밖에 두고, 완료 조건 3으로만 확인한다.
7. 연결의 이메일은 프로필 토큰 파일(`.gemini/antigravity-cli/antigravity-oauth-token`)의 `id_token_email`에서 읽는다. 필드가 없거나 읽을 수 없으면 이메일 없이 Connected로 보인다. Google userinfo 조회와 'Antigravity identity exception'은 없앤다(사람이 결정, tasks Q8).
8. 다음 문서가 새 규칙으로 바뀌어 있다(tasks 9).
   - PRODUCT §5 item 0
   - ARCHITECTURE §7: 'Antigravity server', 'Install and Update commands', 'Versions', 'Runtime compatibility', 'Profiles', 'Fence', 'Browser links', 'Known limits', 'Agent usage', 'Context window usage'
   - P5에서 1.3.0과 다르게 나온 항목이 있으면 그 PRODUCT 규칙(Built-in commands, pasted text, 질문 처리)
   - PRODUCT §5 item 1 'Permission picker'(Antigravity Full access 예외)와 'Questions'(턴 끝 popover)
   - ARCHITECTURE §7 'Antigravity identity exception' 삭제

## 비목표

- Doan 대화를 사용자의 `agy` 로그인(실제 `~/.gemini`)으로 실행하는 것. Doan의 연결은 계속 Doan 프로필에만 있다(ARCHITECTURE §7 'Agent authentication').
- 터미널 `agy` 세션을 Doan에서 이어 하는 것. PRODUCT §3 In scope 6은 Claude Code와 Codex만 정해 두었다.
- 기존 사용자를 위한 전용 상태·문구, 그리고 토큰·세션 파일 이전.
- Antigravity 사용량 표시. P6에서 `agy`의 사용량 조회가 Doan 연결로 되는지만 기록한다.
- MCP 커넥터, `/plan` 승인, Edit line counts 같은 Antigravity의 다른 BACKLOG 항목.
- PoC가 실패한 경우의 대안. 고정 서버를 그대로 유지하고 결과만 BACKLOG에 적는다.
