# Grok Build MCP 커넥터 — spec

## 사용자

- **사람**: Settings > MCP Connectors에서 Grok Build를 Notion·Atlassian·Figma 프리셋과 URL로 추가한 서버에 연결하고, Doan의 Grok Build 대화에서 그 도구를 쓴다.
- **에이전트(Doan 안의 Grok Build)**: 연결된 서버의 도구를 `use_tool`로 부르고, 사람은 권한 카드에서 허용한다.
- **에이전트(앱 제어, In scope 10)**: `doan_inspect_connector`와 `doan_connector_action`이 provider로 `grok`을 받는다. 그래서 다른 provider와 마찬가지로 Grok의 Connect·Disconnect·링크 다시 열기를 요청할 수 있다. 로그인 자체는 사람이 Settings 흐름에서 한다.

## 문제 (관찰한 사실)

- PRODUCT §3 In scope 9는 MCP 커넥터를 Claude Code와 Codex로 한정하고 "Grok Build and GitHub Copilot cannot use the servers"라고 적어 두었다. 그래서 Settings 설명문이 "Grok Build and GitHub Copilot can’t use MCP servers yet."이라고 말하고, Grok Build만 로그인한 사람에게는 MCP Connectors 카테고리가 보이지 않는다.
- Grok Build 1.0.98(Doan의 최소 버전)은 원격 MCP를 지원한다. 2026-12-09 격리 HOME probe(x.ai 테스트 계정, Notion 프리셋)에서 확인한 것:
  - `grok mcp add <name> <url>`이 `$HOME/.grok/config.toml`의 `[mcp_servers.<name>]`에 등록한다.
  - `BROWSER=/usr/bin/true grok mcp login <name>`은 터미널 없이 "Open this URL to sign in to MCP '<name>':"과 URL을 출력하고, loopback `127.0.0.1` 콜백을 받으면 "MCP '<name>' is ready."를 출력한다. Notion은 Grok의 동적 클라이언트 등록(이름 "Grok")을 받아들였다.
  - 토큰은 `$HOME/.grok/mcp_credentials.json`(0600)에 `<name>:<url>` 키로 평문 저장된다.
  - ACP `session/new`에 `mcpServers: []`를 보내도 세션이 등록된 서버를 불러온다(`_x.ai/mcp_initialized` `mcpToolCount: 64`).
  - 도구 호출은 `use_tool`(`rawInput.tool_name: "notion__notion-search"`)로 오고, `session/request_permission`의 선택지는 allow_always / allow_once / reject_once다.
- `grok mcp`에는 `list [--json]`, `add`, `remove`, `enable`, `disable`, `list-tools`, `login`, `doctor [--json]`이 있다. **`logout`은 없다**.

## 완료 조건

1. Grok Build가 signed in이면 Settings > MCP Connectors에 Grok Build 섹션이 Claude Code, Codex 다음, Antigravity 앞에 나온다. 섹션에는 세 프리셋과 URL 서버가 있다. 각 항목의 상태(Checking, Not connected, Connecting, Connected, Disconnecting, Removing, Reconnect needed, Couldn’t check)와 동작은 Claude Code와 같다. 한 번에 하나만 시도하고, 다른 시도가 도는 동안에는 대기 사유를 툴팁으로 보여 주며, 로그인·로그아웃 중에는 busy 문구를 쓴다.
2. Grok Build만 signed in이어도 MCP Connectors 카테고리와 `Add server by URL`이 보인다. 마지막으로 signed in인 provider(Grok 포함)가 로그아웃하면 Agents로 넘어가고 "MCP Connectors is available while Claude Code, Codex, Grok Build or Antigravity is signed in."을 읽는다.
3. Connect는 `grok mcp login`을 실행하고, Doan이 그 출력의 링크를 한 번 연다. 행은 Claude Code처럼 Open again과 Cancel을 보여 준다. 브라우저를 열지 못하면 "Couldn’t open your browser. Try again." alert를 띄우고, 승인 제한은 5분이다. 성공하면 항목이 Connected가 된다.
4. 연결한 서버의 도구는 Grok Build 대화의 다음 턴부터 쓸 수 있다. 실행 중인 턴은 지금 도구를 그대로 쓰고, 섹션에는 "Applies from Grok Build’s next turn. The running turn keeps its current tools."가 나온다.
5. 권한 카드는 "Run <tool> on <서비스 이름>"으로 읽힌다. Doan 커넥터의 내부 이름(`doan-<slug>`)과 인자는 보여 주지 않는다. 버튼은 기존 ACP 규칙을 따른다(Always allow는 에이전트가 선택을 저장한다고 알린다).
6. Disconnect가 끝나면 그 서버의 Grok 토큰이 없어지고, 다음 도구 호출은 인증 실패가 된다. 등록은 남고 항목은 Not connected로 돌아간다. Remove는 Grok 등록과 토큰을 모두 없앤다. 준비되지 않은(만료, 미확인, 교체 정리 중) Grok은 건너뛰고, 다음에 준비될 때 남은 등록을 정리한다.
7. Grok Build 턴이 도는 동안 누른 Disconnect나 Remove는 그 턴이 끝날 때까지 Disconnecting·Removing으로 머문다. 그동안 "Waits for Grok Build’s running turn to finish."를 보여 주고, 턴이 끝나면 실행한다. 턴이 없으면 바로 실행한다. 이 규칙은 T1에서 돌고 있는 Grok 프로세스가 토큰 파일을 다시 쓴다고 확인될 때만 필요하다.
8. Grok MCP 토큰은 평소 Grok의 vault에 봉인되어 있고, Grok 프로세스가 프로필을 쥔 동안만 평문 working copy로 존재한다.
9. Grok Build에서 로그아웃하거나 다시 로그인하면(같은 계정이든 다른 계정이든, 만료 뒤든) Grok의 MCP 토큰과 연결 기록이 사라지고, 항목은 Not connected로 돌아가 Connect를 보여 준다. 로그아웃과 Sign in again 확인문에는 둘 다 "Its MCP connectors need connecting again."이 붙는다.
10. Settings 설명문에서 Grok Build를 "can’t use" 목록에서 빼고, 섹션을 사용할 수 있는 에이전트 목록에 넣는다.
11. 사람의 실제 `~/.grok/config.toml`과 `~/.grok/mcp_credentials.json`은 Connect, Disconnect, Remove, 로그아웃, 다시 로그인 전후에 해시가 같다(파일이 없으면 계속 없다).

## PRODUCT 변경 (T6에서 반영)

- §3 In scope 9: 대상에 Grok Build를 넣는다. "Grok Build and GitHub Copilot cannot use the servers"를 Copilot만으로 줄인다. "the tokens in the OS keychain"에 Grok의 vault 예외를 넣는다. "For Claude Code and Codex" 두 bullet(터미널 분리, 원격 OAuth 서버만)에 Grok Build를 넣는다.
- §3 'MCP tools': 대상 provider에 Grok Build를 넣는다.
- §5 item 0: 157행 Settings 사이드바 조건, 172행 카테고리 조건과 공지, 173행 섹션 순서·설명·"Claude Code and Codex each list", 175행 Connect(Grok 링크), 176행 Disconnect(턴 대기 예외), 180행 로그아웃·교체(Grok은 다시 로그인할 때마다 토큰을 버린다, Sign in again 확인문), 181행 pending logout(Grok에는 해당하지 않는다).

## 비목표

- Grok Build의 stdio 서버, 헤더, `bearer_token_file`, 프로젝트 범위 `.grok/config.toml`·`.mcp.json` 등록을 관리하는 것 (Claude Code·Codex와 같은 제외 범위).
- 사람의 `~/.grok/config.toml` MCP 서버를 재사용하는 opt-in (Antigravity식 예외).
- 같은 Grok 계정으로 다시 로그인할 때 MCP 토큰을 보존하는 것 (Grok은 계정 ID를 주지 않는다).
- GitHub Copilot MCP 커넥터.
