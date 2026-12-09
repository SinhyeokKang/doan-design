# Grok Build MCP 커넥터 — design

근거: PRODUCT §3 In scope 9 'MCP connectors', §5 item 0 'MCP Connectors'; ARCHITECTURE §7 'MCP connectors', 'Agent authentication'(vault, 'Working copies', 'Fence'), §4 'Built-in in-app control'. 사용자 승인(2026-12-09): 범위를 Grok Build로 넓히고, Grok이 MCP 토큰을 키체인이 아닌 파일에 두는 예외를 둔다.

## 결정 (2026-12-09 사용자 확정)

- **D1 토큰 보관 — vault에 봉인**: `.grok/mcp_credentials.json`을 Grok의 `vault` 목록(`agentAuth/providers.ts`)에 넣는다. `auth.json`처럼 평소에는 safeStorage로 봉인하고, Grok 프로세스가 프로필을 쥔 동안만 평문 working copy로 둔다. 로그아웃과 다시 로그인 때 vault와 함께 사라진다. 프로필과 `config.toml`의 등록은 남는다. ARCHITECTURE 'MCP connectors'의 "Doan never reads, writes or deletes a token"에는 예외 두 가지를 적는다. 하나는 vault가 파일을 통째로 봉인하는 것, 다른 하나는 D2의 항목 제거다.
- **D2 Disconnect — 토큰 항목 하나만 제거**: PoC에서 `grok mcp remove` 후 다시 `add`해도 토큰이 살아 있으면, Doan은 MCP lease를 잡아 working copy를 만들고 `mcp_credentials.json`에서 `doan-<slug>:<url>` 키 하나만 지운 뒤 release에 맡긴다. 마지막 holder가 그 사본을 다시 봉인한다. vault를 직접 고치면 release 때 working copy가 그 수정을 덮어쓴다(`hold`, manager.ts:799-826). `remove`가 토큰도 지운다면 Disconnect는 remove 뒤에 로그인 없이 add한다.
- **D3 fence — 나눠서 연다**: Doan이 직접 돌리는 `grok mcp` 명령(add, login, remove, list, doctor)에만 `config.toml`과 그 tmp·lock 쓰기를 연다. 대화 턴의 fence에는 `mcp_credentials.json`과 `mcp_credentials.lock`만 연다(토큰 갱신용). 이렇게 하면 에이전트가 턴 안에서 `config.toml`에 stdio 서버를 심을 수 없다.
- **D4 턴 중 Disconnect·Remove — 턴이 끝날 때까지 기다린다**: 돌고 있는 Grok 프로세스가 턴 끝에 모든 토큰을 파일에 다시 쓴다고 T1에서 확인되면, 그 동안 누른 Disconnect와 Remove는 Disconnecting·Removing에 머물며 "Waits for Grok Build’s running turn to finish."를 보여 주고, 턴이 끝난 뒤 실행한다. 턴과 턴 사이에는 Grok 프로세스가 없으므로 바로 실행한다. 다시 쓰지 않는다고 확인되면 D4는 없앤다.
- **D5 다시 로그인 — 토큰을 버리고 알린다**: Grok은 `identity: null`이라 같은 계정인지 알 수 없다. 또 D1 때문에 `signInFlow`가 비운 working copy에서 로그인하면(manager.ts:347, 404) MCP 토큰이 함께 사라진다. 그래서 로그아웃과 모든 다시 로그인에서 Grok의 `everConnected`를 비우고, 항목은 Reconnect needed가 아니라 Not connected로 돌아간다. 로그아웃과 Sign in again 확인문에 "Its MCP connectors need connecting again."을 붙인다(`agentAuthView.ts:295`, 지금은 signOut이면서 claude·codex일 때만 붙는다).

## 영향받는 구성요소

- **app main**
  - `mcpConnectors/presets.ts`: `MCP_PROVIDERS`에 `grok`.
  - `mcpConnectors/service.ts`: Grok `COMMANDS`(add, login, list, doctor, remove; logout 없음). 아래 '이분 분기' 정리, `run()`의 Grok fence 분기.
  - `mcpConnectors/status.ts`, `plans.ts`, `profileConfig.ts`, `authLink.ts`, `files.ts`, `store.ts`.
  - `agentAuth/providers.ts`(Grok `vault`), `agentAuth/fence.ts`(D3), `agentAuth/manager.ts`(다시 로그인 때 MCP 기록 정리 경계).
  - `controlTools.ts:292, 294`: `z.enum(MCP_PROVIDERS)`가 grok을 받는다.
  - `mcpConnectors/fixtures/fakeCli.ts`: Grok 명령 응답.
- **app renderer**: `mcpConnectorsView.ts`(연결 중 행 분기, `BOTH`, `MCP_HIDDEN_ANNOUNCEMENT`, `mcpFailureText`), `SettingsMcpConnectors.tsx`, `SettingsPage.tsx` 설명문, `agentAuthView.ts` 확인문.
- **CLI(Go)·skills**: 바뀌지 않는다.

## Grok 명령 대응 (PoC로 확정)

| Doan 동작 | Claude / Codex | Grok Build |
|---|---|---|
| 등록 + 로그인 | `claude mcp add` + `mcp login` / `codex mcp add` | `grok mcp add doan-<slug> <url>` 다음 `grok mcp login doan-<slug>` |
| 링크 | Claude는 BROWSER 훅 링크 파일, Codex는 CLI가 직접 연다 | `BROWSER=/usr/bin/true`로 실행하고, stdout에서 "Open this URL to sign in to MCP '<name>':" 다음 줄을 읽는다(probe로 확인). 훅 방식은 fence `hooked()`와 AUTH_LINK 경로를 열어야 해서 쓰지 않는다 |
| 상태 | `claude mcp get` / `codex mcp list --json` | `grok mcp list --json` + `grok mcp doctor <name> --json`. 인증 상태 필드는 PoC로 찾는다 |
| Disconnect | `mcp logout` | logout이 없다. D2 |
| Remove | logout → remove | (D2가 필요하면 토큰 항목 제거) → `grok mcp remove doan-<slug>` |
| 로그아웃·다시 로그인 | 서버별 logout(pending 기록) | 서버별 명령이 없다. vault가 토큰을 함께 버린다(D1, D5). pending 기록을 만들지 않는다 |

- 이름: Doan 프로필의 HOME은 사람의 `~/.grok`과 분리되어 토큰 키 `<name>:<url>`이 터미널과 겹치지 않는다. 그래도 `doan-<slug>` 규칙(`CONNECTOR_NAME`)을 따른다. Grok은 `__`로 시작하는 서버 이름의 도구를 버리지만(POSTMORTEM 2026-12 'controlServerName'), `doan-`은 해당하지 않는다. 도구는 `doan-<slug>__<tool>`로 오고, `acpMcpSummary`(acp.ts:113)가 첫 `__`에서 잘라 labels로 서비스 이름을 찾는다. `MCP_PROVIDERS`에 grok을 넣으면 prepare.ts:208이 `mcp`(generation, labels)를 넘기고, acpRunner.ts:48이 labels를 읽는다.
- 링크 검사: `mcpAuthLink`(authLink.ts)는 https, PKCE, loopback `/callback`을 요구한다. probe에서 Grok의 redirect는 `http://127.0.0.1:<port>/callback`이었다. Atlassian·Figma에서도 같은지 T1에서 본다.
- 프로세스: loopback 리스너는 fence 정책이 `(allow default)`라 막히지 않는다. 막히는 것은 파일 쓰기다(fence.ts:63-64 Grok `AGENT_WRITES`에 `config.toml`, `mcp_credentials.*`가 없다). `McpService.run()`은 지금 Claude에만 fence를 건다(service.ts:924). Grok도 D3의 MCP 명령용 fence로 돌린다.
- 동시성: Grok은 `mcp_credentials.lock`으로 파일을 잠근다. `acquire(…, "mcp")`는 대화 run을 배제하지 않으므로, Doan의 D2 수정은 working copy를 거치고 턴 중이면 D4를 따른다.

## 이분 분기 정리 (service.ts, plans.ts)

아래는 `claude ? … : codex`나 `codex ? … : claude`로만 갈린다. 그대로 두면 grok이 다른 provider의 분기를 탄다. 각각 Grok 분기를 둔다.
- `connectFlow`(612), `read`(861), `registered`(878), `facts`(892), `prepare`(785), `listForAuth`(588), `profileServers`(595), 기본 `baseArgs`(149).
- `retryPending`(803): grok이 Claude lease 경로로 간다. Grok은 pending 기록이 없으므로 retry 대상이 아니다.
- `unregister`(746): Remove, reconcile, `dropStale`이 모두 `COMMANDS[provider].logout`을 부른다. Grok은 D2 항목 제거 뒤 `remove`를 부른다.
- `plans.ts:68` `PLAINTEXT` Record: Grok 값(없음).
- `store.ts:62` `unknownRecords`: pending 파일을 읽지 못하면 모든 provider의 `doan-` 서버가 막힌다. Grok은 pending 기록을 만들지 않으므로 차단 대상에서 뺀다.
- `mcpLogoutPlan`의 grok 분기: signOut과 replace 모두 `logout: []`이고 기록만 비운다(D5).

## 턴 적용

ACP는 턴마다 새 프로세스를 연다(prepare.ts:210 주석; 비 Codex는 `previousExit`→`endAfterTurn`, service.ts:677-681). 그래서 러너를 닫았다 다시 열 필요가 없고, 연결 변화는 다음 턴의 새 `session/load`가 읽는다. 새 `session/load`가 바뀐 서버를 실제로 불러오는지와 `doan_control`과 함께 뜨는지는 T1에서 확인한다. load가 실패하면 기존 ACP load 실패 처리를 그대로 쓴다.

## 순수 함수로 떼어 낼 부분 (/tdd 대상)

- `grokMcpLink(stdout)`: `grok mcp login` 출력에서 링크를 읽고 `mcpAuthLink` 규칙으로 검사한다.
- `grokMcpStatus(listJson, doctorJson)`: 등록·인증 상태를 `status.ts`의 상태로 바꾼다. 모르는 모양은 Couldn’t check가 된다.
- `profileConfig.ts`: `$HOME/.grok/config.toml`의 `[mcp_servers.doan-*]`에서 이름과 URL을 읽는다(reconcile에 쓴다).
- `dropGrokCredential(json, name, url)`(D2): 그 키 하나만 빼고 나머지 항목을 보존한다.
- `mcpLogoutPlan`·`reconcilePlan`·`unknownRecords`의 grok 분기.
- renderer: 섹션 순서와 노출 조건, 연결 중 행 분기, 공지 문구, 확인문 조건.

## 형식 변경

- JSON Schema 원본(ARCHITECTURE §11)은 바뀌지 않는다.
- `<userData>/mcp-connectors.json`은 `v: 2`로 올린다. 구버전의 `validConnectors`는 provider를 `MCP_PROVIDERS`로 검사해서(files.ts:35, 56) `grok`이 든 v1 파일을 broken으로 읽는다. 그러면 저장 안내가 뜨고 Add·Remove가 막힌다. v2로 올리면 구버전은 파일을 newer로 보고 건드리지 않는다(URL 서버는 숨긴다). 새 버전은 v1과 v2를 모두 읽고 v2로 쓴다.
- `mcp-connectors-pending.json`은 그대로 둔다(Grok 기록이 생기지 않는다).

## 컨벤션·결정 영향

- PRODUCT 변경은 spec.md 'PRODUCT 변경' 목록이다.
- ARCHITECTURE §7 'MCP connectors': `MCP_PROVIDERS`(1093행의 "`MCP_PROVIDERS` stays `["claude","codex"]`" 포함), Grok 명령과 링크, 토큰 보관(D1)과 예외, Disconnect(D2), 턴 중 대기(D4), 다시 로그인(D5), `v: 2`.
- ARCHITECTURE 'Agent authentication': Grok `vault` 목록, 'Fence'(976행 "Grok Build's settings … closed")에 D3.
- `doan check` 규칙과 canvas 컨벤션은 영향이 없다.

## PoC 의존

T1이 먼저다. 확정되지 않은 가정:
- fence 안에서 `mcp add`(config.toml), `mcp login`(credentials·lock), 턴 중 토큰 갱신 쓰기가 D3 정책으로 통과하는지
- 상태 판정 필드
- `remove`가 토큰을 지우는지(D2)
- 돌고 있는 프로세스가 토큰 파일을 다시 쓰는지(D4)
- 새 `session/load`가 바뀐 서버를 불러오는지, `doan_control`과 함께 뜨는지
- Atlassian·Figma의 동적 등록과 redirect
- vault working copy 되쓰기와 Grok의 토큰 갱신이 부딪치는지

## 한계 (T1 결과에 따라)

- 만료를 가르는 필드를 찾지 못하면 Grok 항목은 Reconnect needed를 보여 주지 못하고, 첫 호출이 실패해야 드러난다.

## 참고한 postmortem

- 2026-12 'controlServerName': Grok은 `__`로 시작하는 서버 이름의 도구를 버린다. `doan-` 이름은 해당하지 않지만 실제 Grok 턴으로 확인한다.
- 2026-12-07 'Removing a URL MCP server failed until an agent with an expired sign-in was signed in again': Grok 분기도 `readyKey` 조건으로 건너뛴다.
- 2026-12-07 'browser hook's link file': Grok은 훅 링크 파일을 쓰지 않고 stdout에서 링크를 읽는다.
- 2026-12-07 'A quit during a committed replacement's MCP logout step': Grok은 서버별 logout이 없고 vault가 토큰을 함께 버려서 이 경로가 생기지 않는다. 기록 비우기는 교체 commit과 함께 한다.
- 2026-12 'A loop that feeds a service per provider iterates the list the service itself serves': renderer, main, 제어 도구가 모두 `MCP_PROVIDERS`를 기준으로 돈다.
- 2026-10-30 'Doan opened a second Codex sign-in page': `BROWSER=/usr/bin/true`로 Grok이 직접 열지 못하게 하고 Doan이 한 번만 연다.

## UI

새 화면은 없다. 기존 MCP Connectors 섹션 패턴에 Grok Build 섹션을 하나 더 두고 문구만 바꾸므로 draft는 그리지 않는다. 문구는 `clarify` 프리셋을 읽고 정했다. 측정값은 docs/design/shell.md 'Settings › MCP Connectors'를 따른다.
- 연결 중 행: 지금은 `provider === "claude"`만 Open again과 브라우저 alert를 받고, 나머지는 "Codex opened your default browser…"를 받는다. Grok은 Claude와 같은 분기를 탄다.
- `BOTH = "Claude Code and Codex"`(mcpConnectorsView.ts:54)를 쓰는 URL 서버 공지와 Retry aria-label은 "Doan’s agents"로 통일한다(Remove 대화상자와 `removeFailedText`가 이미 이 표현을 쓴다).
- `mcpFailureText`: Grok의 `storage_failed`는 "Couldn’t save this connection securely. Try again."이다(Keychain 문구가 아니다). `no_link`의 "If a browser is set in Grok Build's settings…"는 Grok에는 맞지 않으므로 "Grok Build didn’t give a sign-in link. Try again."으로 바꾼다.
