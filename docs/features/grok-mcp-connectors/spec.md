# Grok Build MCP 커넥터 — spec

## 사용자

- **사람**: Settings > MCP Connectors에서 Grok Build를 Notion·Atlassian·Figma 프리셋과 URL로 추가한 서버에 연결하고, Doan의 Grok Build 대화에서 그 도구를 쓴다.
- **에이전트(Doan 안의 Grok Build)**: 연결된 서버의 도구를 `use_tool`로 부르고, 사람은 권한 카드에서 허용한다. 앱 제어(In scope 10)는 지금처럼 Settings > MCP Connectors 흐름을 열기만 한다.

## 문제 (관찰한 사실)

- PRODUCT §3 In scope 9가 MCP 커넥터를 Claude Code와 Codex로 한정하고 "Grok Build and GitHub Copilot cannot use the servers"라고 적어 두었다. 그래서 Settings 설명문이 "Grok Build and GitHub Copilot can’t use MCP servers yet."이라고 말하고, Grok Build만 로그인한 사람에게는 MCP Connectors 카테고리가 보이지 않는다.
- Grok Build 1.0.98은 원격 MCP를 지원한다. 2026-12-09 격리 HOME probe(계정 ox501501, Notion 프리셋)에서 확인한 것:
  - `grok mcp add <name> <url>`이 `$HOME/.grok/config.toml`의 `[mcp_servers.<name>]`에 등록한다.
  - `BROWSER=/usr/bin/true grok mcp login <name>`이 터미널 없이 "Open this URL to sign in to MCP '<name>':"과 URL을 출력하고, loopback `127.0.0.1` 콜백으로 끝나며 "MCP '<name>' is ready."를 출력한다. Notion은 Grok의 동적 클라이언트 등록(이름 "Grok")을 받아들였다.
  - 토큰은 `$HOME/.grok/mcp_credentials.json`(0600)에 `<name>:<url>` 키로 평문 저장된다.
  - ACP `session/new`에 `mcpServers: []`를 보내도 세션이 등록된 서버를 불러온다(`_x.ai/mcp_initialized` `mcpToolCount: 64`).
  - 도구 호출은 `use_tool`(`rawInput.tool_name: "notion__notion-search"`)로 오고, `session/request_permission`의 선택지는 allow_always / allow_once / reject_once다.
- `grok mcp`에는 `list [--json]`, `add`, `remove`, `enable`, `disable`, `list-tools`, `login`, `doctor [--json]`이 있고 **`logout`이 없다**.

## 완료 조건

1. Grok Build에 Doan 연결이 있으면 Settings > MCP Connectors에 Grok Build 섹션이 Claude Code, Codex 다음, Antigravity 앞에 나온다. 섹션에는 세 프리셋과 URL 서버가 있고, 각 항목은 Connect, Disconnect, Remove를 Claude Code·Codex와 같은 상태 규칙으로 보여 준다.
2. Grok Build만 로그인해 있어도 MCP Connectors 카테고리가 보이고, `Add server by URL`도 보인다.
3. Connect는 Grok의 `mcp login`을 실행해 그 링크를 Doan이 연다. Open again과 Cancel을 제공하고 승인 시간 제한은 5분이다. 끝나면 항목이 Connected가 된다.
4. 연결한 서버의 도구를 Grok Build 대화의 다음 턴부터 쓸 수 있다. 실행 중인 턴은 지금 도구를 유지하고, 섹션은 "Applies from Grok Build’s next turn. The running turn keeps its current tools."를 보여 준다.
5. 권한 카드는 Doan 커넥터를 내부 이름(`doan-<slug>`)이 아니라 서비스 이름으로 보여 주고, 인자는 보여 주지 않는다(기존 `acpMcpSummary`와 labels 규칙).
6. Disconnect는 그 서버의 Grok 토큰을 없애 다음 호출이 인증되지 않게 하고, 등록은 남긴다. Remove는 Grok 등록과 토큰을 모두 없앤다.
7. Doan에서 Grok Build를 로그아웃하거나 다른 계정으로 바꾸면 Grok의 MCP 토큰과 연결 기록이 사라지고, 다음 로그인에서 항목이 Not connected가 된다. 로그아웃 확인문에 "Its MCP connectors need connecting again."이 붙는다.
8. Settings 설명문에서 Grok Build를 "can’t use" 목록에서 뺀다.
9. 사람의 터미널 `~/.grok`의 MCP 등록과 토큰은 어떤 동작에서도 바뀌지 않는다.

## 비목표

- Grok Build의 stdio 서버, 헤더, `bearer_token_file`, 프로젝트 범위 `.grok/config.toml`·`.mcp.json` 등록을 관리하는 것 (Claude Code·Codex와 같은 제외 범위).
- 사람의 `~/.grok/config.toml` MCP 서버를 재사용하는 opt-in (Antigravity식 예외).
- GitHub Copilot MCP 커넥터.
- Grok 사용량 조회 (별도 보류 건: 유료 계정에서 `_x.ai/billing`의 `creditUsagePercent`를 확인해야 한다).
- Grok Build의 최소 버전 상향. 단, PoC에서 1.0.98 미만이 이 표면을 지원하지 않는다고 나오면 결정 질문으로 올린다.
