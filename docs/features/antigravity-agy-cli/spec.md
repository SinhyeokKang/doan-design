# Antigravity를 설치된 `agy` CLI로 실행 — spec

## 사용자

- **사람**: Setup(첫 실행 Agent step, Settings > Agents)의 Antigravity 행에서 다른 provider처럼 Install·Update로 `agy` CLI를 설치하거나 업데이트한다. 그 뒤 Sign in과 대화는 지금처럼 쓴다.
- **에이전트**: 바뀌는 것이 없다. Doan 대화 안의 Antigravity 에이전트는 지금처럼 프로필의 doan 스킬 stub을 읽는다. 터미널 `agy` 세션은 이미 Agent setup의 `~/.gemini/config/skills/doan` 링크를 쓴다.

## 문제 (관찰된 사실)

- Doan은 Antigravity를 사용자의 `agy` CLI로 실행하지 않는다. 대신 Google이 IDE 확장용으로 배포하는 ACP 서버 아카이브(1.3.0, darwin-arm64)를 `dl.google.com`에서 내려받아 실행한다(`app/src/main/agentAuth/antigravity.ts`). Google은 이 아카이브의 URL과 해시를 공개하지 않는다. 그래서 Doan이 URL과 SHA-256을 직접 고정하고, Orca 1.4.240에서 가져온 값을 쓴다(ARCHITECTURE §7 'Antigravity server', 승인된 예외).
  - 서버 버전은 Doan 릴리스에 묶여 있다. Google이 서버를 고쳐도 Doan을 새로 릴리스해야 반영된다.
  - 쓰는 스위치 `GEMINI_HOME`과 `AGY_ACP_FORCE_FILE_STORAGE`는 문서화되지 않았다.
  - 다운로드는 수백 MB이고 darwin-arm64만 고정돼 있다.
- Setup의 Antigravity 행에는 Install·Update가 없다. PRODUCT §5 item 0은 이를 "Antigravity has none: Doan downloads its server"로 정하고 있다. 다른 네 provider는 설치된 CLI를 실행하고, 이 행에서 설치와 업데이트를 할 수 있다.
- 처음에는 `agy` CLI를 썼지만 ACP 서버로 바꿨다. 이유는 두 가지였다. dedicated HOME에서 `agy`가 keyring에 저장하면서 macOS Keychain 대화상자가 떴고(`providers.ts`의 Antigravity 주석, 커밋 `bf5c7c09c`), 로그인을 expect relay로 처리해야 했다. 그 무렵 `agy`(1.4.9)에는 ACP 모드가 없었다.
- 2차 자료에 따르면 `agy` 1.5.0부터 `agy acp` 하위 명령이 stdio ACP 서버를 띄운다. Google 공식 문서에서는 확인하지 못했고, 이 Mac에는 `agy`가 설치돼 있지 않다.

## 완료 조건

PoC(tasks P1–P6)가 모두 통과했을 때만 구현으로 넘어간다. 하나라도 실패하면 이 feature는 PoC 결과만 BACKLOG에 남기고 끝난다(아래 비목표).

1. Antigravity의 tool facts는 Cursor처럼 로그인 셸 PATH에서 `agy`를 찾고, 그 버전을 최소 버전과 비교한다. `agy`가 없으면 Setup 행에 Install이 보이고, 최소 버전보다 낮으면 Update가 보인다. 둘 다 Terminal 창을 열어 명령을 보여 주고, 사람이 Return을 누를 때만 실행한다.
2. Sign in, 상태 확인, sign-out과 대화(새 대화, `session/load`로 이어 하기, permission, Antigravity 질문, 모델·모드, Stop, `usage_update`)가 `agy acp`로 동작한다. 동작 범위는 지금 고정 서버로 확인된 것과 같다.
3. `agy acp`가 실행되는 동안 실제 `~/.gemini`, 실제 `gemini | antigravity` Keychain 항목, 다른 프로필에 쓰지 않는다. Keychain 대화상자도 뜨지 않는다. 이는 process watch와 재귀 listing으로 확인한다(POSTMORTEM 2026-11-09의 방법).
4. Doan은 Antigravity 서버를 더 이상 내려받지 않는다. 고정 URL·해시, `cli_install_failed`의 Antigravity 문구, `agent-runtimes/antigravity-acp/` 설치 코드가 없어진다.
5. 기존 Antigravity 연결과 대화는 Q2의 결정대로 처리된다.
6. Antigravity 프로세스는 모두 outer fence 안에서 실행된다(`fencedEverywhere`). `agy`가 프로필 아래의 코드(자동 업데이트, 캐시)를 읽는지는 PoC로 확인한다.
7. PRODUCT §5 item 0과 ARCHITECTURE §7('Antigravity server', 'Install and Update commands', 'Versions', 'Fence', 'Agent usage')이 새 규칙으로 바뀌어 있다.

## 비목표

- Doan 대화를 사용자의 `agy` 로그인(실제 `~/.gemini`)으로 실행하는 것. Doan의 연결은 계속 Doan 프로필에만 있다(ARCHITECTURE §7 'Agent authentication').
- 터미널 `agy` 세션을 Doan에서 이어 하는 것. PRODUCT §3 In scope 6은 Claude Code와 Codex만 정해 두었다.
- Antigravity 사용량 표시. PoC P6에서 `agy`의 사용량 조회가 Doan 연결로 되는지만 기록하고, 표시는 별도 feature로 한다.
- MCP 커넥터, `/plan` 승인, Edit line counts 같은 Antigravity의 다른 BACKLOG 항목.
- PoC가 실패한 경우의 대안. 고정 서버를 그대로 유지하고 결과만 BACKLOG에 적는다.
