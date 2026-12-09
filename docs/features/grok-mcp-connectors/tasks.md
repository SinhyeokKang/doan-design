# Grok Build MCP 커넥터 — tasks

검증 명령은 AGENTS.md 'Commands'만 쓴다. `--` 줄은 커밋 경계다.

## T1. PoC (실제 Grok, 격리 HOME, 코드 변경 없음)

임시 HOME `.scratch/` 아래에서 ego로 새로 로그인한다(vault 세션은 복제하지 않는다). 프리셋 세 개를 모두 쓰고, 끝나면 `grok logout`과 임시 HOME 삭제, Notion·Atlassian·Figma 쪽 "Grok" 연결 정리를 사용자에게 알린다. 확인할 것:
1. `BROWSER=<훅>`에서 `grok mcp login`이 훅을 부르는지, 브라우저를 직접 열지 않는지.
2. `profileFencedCommand`와 같은 sandbox-exec 정책 안에서 loopback 로그인이 끝나는지.
3. `grok mcp list --json`과 `doctor <name> --json`의 모양, 그리고 연결됨·미연결·만료를 가르는 필드.
4. `grok mcp remove` 뒤 `mcp_credentials.json`에 키가 남는지, 같은 이름과 URL로 다시 `add`하면 로그인 없이 연결되는지(D2).
5. 서버를 추가한 뒤 새 `grok agent stdio` 프로세스의 `session/load`가 그 서버를 불러오는지. `doan_control`을 `mcpServers`로 함께 넘겨도 두 서버의 도구가 모두 뜨는지.
6. Atlassian·Figma가 Grok의 동적 클라이언트 등록을 받는지.
7. (D1) 토큰 갱신이 `mcp_credentials.json`을 다시 쓰는 시점. working copy가 프로세스 종료 때 되써지면 충분한지.

검증: 관찰을 design.md에 기록하고, 가설이 틀린 행을 고친다. D2의 분기(remove가 토큰을 지우는지)를 확정한다. 모양은 `app/src/main/mcpConnectors/fixtures/grok-*.json`으로 저장한다(토큰과 계정 정보 제거).

--

## T2. 순수 함수와 provider 목록

- `MCP_PROVIDERS`에 `grok` 추가. `everConnected`에 `grok`이 들어간 파일을 이전 형식 규칙으로 읽는 테스트를 추가한다.
- `grokMcpLink`, `grokMcpStatus`, `profileConfig`의 Grok `config.toml` 읽기, `mcpLogoutPlan`·`reconcilePlan`의 `grok` 분기, (D2) `dropGrokCredential`.

검증: `npm --prefix app test`가 새 fixture 테스트를 포함해 통과하고, `npm --prefix app run typecheck` 통과.

--

## T3. main 배선

- `service.ts`의 Grok `COMMANDS`(add, login, list, doctor, remove)와 Connect·Disconnect·Remove 흐름. 링크는 T1 결과에 따라 훅 또는 stdout에서 읽고, Open again과 Cancel, 5분 제한을 Claude와 같이 둔다.
- `providers.ts`: (D1) Grok `vault`에 `.grok/mcp_credentials.json` 추가. 로그아웃과 교체의 `logoutForAuth` Grok 분기.
- `conversation/service.ts`·`prepare.ts`: Grok에 `mcp` 입력(generation, labels)을 넘기고, generation이 바뀌면 다음 턴 전에 ACP 러너를 닫고 다시 연다.

검증: `npm --prefix app test`의 `mcpConnectors/service.test.ts`, `conversation/service.test.ts` 새 케이스 통과(Grok Connect 성공·취소·실패, Disconnect, Remove, 로그아웃 후 Not connected, generation 변화 뒤 러너 reopen). `npm --prefix app run lint` 통과.

--

## T4. renderer

- 카테고리 노출 조건과 섹션 순서(Claude Code, Codex, Grok Build, Antigravity), `Add server by URL` 노출 조건, 설명문, 로그아웃 확인문의 "Its MCP connectors need connecting again."에 Grok 포함.
- 설명문 안: "MCP servers that Claude Code, Codex and Grok Build can use in Doan conversations, connected separately from your terminal. Claude Code also uses the servers connected to your claude.ai account. Antigravity can optionally reuse the MCP servers configured in your Antigravity app. GitHub Copilot can’t use MCP servers yet."

검증: `npm --prefix app test`의 renderer 테스트(섹션 순서, Grok만 로그인한 경우 카테고리 노출, 확인문) 통과.

--

## T5. 실제 앱 확인 (`/runtime-test`)

격리 userData와 임시 HOME에서 개발 앱을 띄운다. Grok Build 로그인 → Notion Connect → Grok Build 대화에서 도구 한 번 호출(권한 카드에 "Notion"이 보이는지) → Disconnect 후 다음 턴에서 도구가 실패하거나 사라지는지 → Remove → 로그아웃 후 Not connected. 실제 provider 턴은 가장 가벼운 모델과 effort low로 돌린다.

검증: `/runtime-test` 보고서와 스크린샷. 확인하지 못한 항목은 BACKLOG로 넘긴다.

--

## T6. 문서 승격과 정리

- PRODUCT §3 In scope 9와 §5 item 0 'MCP Connectors', ARCHITECTURE §7 'MCP connectors'와 'Agent authentication'(Grok vault 목록), docs/design/shell.md 'Settings › MCP Connectors'(사이드바 조건 문구)를 현재 규칙으로 고쳐 쓴다(영어, 근거는 커밋 메시지).
- 확인하지 못한 표면은 docs/BACKLOG.md에 적는다.
- `docs/features/grok-mcp-connectors/`를 지운다.

검증: `node .agents/skills/verify/scripts/verify.mjs` 통과.
