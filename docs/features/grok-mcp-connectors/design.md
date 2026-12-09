# Grok Build MCP 커넥터 — design

근거: PRODUCT §3 In scope 9 'MCP connectors', §5 item 0 'MCP Connectors'; ARCHITECTURE §7 'MCP connectors', 'Agent authentication'(vault, 'Working copies', 'Fence'), §4 'Built-in in-app control'. 사용자 승인(2026-12-09): 범위를 Grok Build로 넓히고, Grok이 MCP 토큰을 키체인이 아닌 파일에 두는 예외를 둔다.

## 결정 (2026-12-09 사용자 확정)

- **D1 토큰 보관 — vault에 봉인**: `.grok/mcp_credentials.json`을 Grok의 `vault` 목록(`agentAuth/providers.ts`)에 넣는다. `auth.json`처럼 평소에는 safeStorage로 봉인하고, Grok 프로세스가 프로필을 쥔 동안만 평문 working copy로 둔다. 로그아웃과 다시 로그인 때 vault와 함께 사라진다. 프로필과 `config.toml`의 등록은 남는다. ARCHITECTURE 'MCP connectors'의 "Doan never reads, writes or deletes a token"에는 vault가 파일을 통째로 봉인한다는 예외 하나를 적는다(D2가 remove 분기로 정해져 Doan이 항목을 직접 지우지 않는다).
- **D2 Disconnect — remove 뒤 로그인 없이 add**: T1에서 `grok mcp remove`가 `config.toml` 항목과 `mcp_credentials.json`의 `doan-<slug>:<url>` 키를 함께 지웠다. 그래서 Disconnect는 MCP lease를 잡고 `remove`를 돌린 뒤 같은 이름과 URL로 로그인 없이 `add`한다. 토큰은 Grok이 working copy에서 지우고, 마지막 holder가 그 사본을 다시 봉인한다. credentials 쓰기가 막힌 fence에서는 `remove`가 토큰을 남긴 채 exit 0으로 끝나므로, 명령용 fence가 `mcp_credentials.json`·`.lock` 쓰기를 열어야 한다(T1).
- **D3 fence — 나눠서 연다**: Doan이 직접 돌리는 `grok mcp` 명령(add, login, remove, list, doctor)에만 `config.toml`과 그 tmp·lock 쓰기를 연다. 명령용 fence는 `mcp_credentials.json`·`.lock`도 연다(login, remove). 대화 턴의 fence에는 `mcp_credentials.json`과 `mcp_credentials.lock`만 연다(토큰 갱신용). 이렇게 하면 에이전트가 턴 안에서 `config.toml`에 stdio 서버를 심을 수 없다. 두 fence 모두 프로필 HOME의 `.claude.json` 쓰기도 닫는다(사용자 결정, 2026-12-09). T1에서 Grok이 이 파일의 `mcpServers`를 읽었고, 턴 fence 안에서 심은 stdio 서버가 다음 세션에서 실제로 시작됐다.
  - **토큰 자리의 링크·폴더 (사용자 결정, 2026-12-09)**: 턴 fence는 `mcp_credentials.json`·`.lock` 자리에 `config.toml`로 가는 링크나 폴더를 만들 수 있고, 명령 fence는 그 링크를 따라 `config.toml`에 쓴다. 그래서 Doan은 자기 `grok mcp` 명령을 실행하기 직전에 두 경로를 lstat하고, 링크나 폴더면 먼저 지운다. 일반 파일은 건드리지 않는다. Doan은 토큰 파일의 내용을 읽거나 쓰거나 지우지 않는다. 지우지 못하면 명령을 실행하지 않는다.
  - **토큰 자리에는 일반 파일만 (fence 규칙)**: 턴 fence와 명령 fence 모두 `mcp_credentials.json`·`.lock`의 literal 경로에 일반 파일이 아닌 것(링크, 폴더)을 만드는 쓰기를 거부한다(`file-write-create` + `vnode-type REGULAR-FILE`). 턴 fence에서는 `config.toml`로 가는 하드링크도 막힌다(`config.toml`에 쓸 수 없어서다). 그래서 같은 lease를 쥔 턴이 명령 도중에 링크를 다시 만들 수 없다. 명령 직전 정리는 이전 빌드가 남긴 링크·폴더를 치우는 데 남는다. 일반 파일의 생성과 덮어쓰기, 같은 폴더의 tmp 파일을 그 자리로 옮기는 것은 그대로 열려 있다.
  - **이미 심어진 `.claude.json`**: deny는 앞으로의 쓰기만 막으므로, 이전 빌드의 턴이 써 둔 프로필 HOME의 `.claude.json`은 Grok 프로세스를 띄우기 전마다(`launch`) Codex `.env`처럼 지운다. Grok 자신은 이 파일을 만들지 않는다. T1의 doctor 출력 네 개(로그인, add, 턴, 갱신 뒤)가 모두 `~/.claude.json` `not_found`였고, 빈 HOME에서 `grok mcp add`·`list`·`doctor`·`remove`를 돌려도 HOME에는 `.grok`만 생겼다.
- **D4 턴 중 Disconnect·Remove 대기 — 없앤다**: T1에서 돌고 있는 Grok 프로세스는 바깥에서 지운 토큰 키를 턴 끝에도, 다른 서버 토큰을 갱신할 때도 다시 쓰지 않았으므로, 턴 중 Disconnect와 Remove도 기다리지 않고 바로 실행한다.
- **D5 다시 로그인 — 토큰을 버리고 알린다**: Grok은 `identity: null`이라 같은 계정인지 알 수 없다. 또 D1 때문에 `signInFlow`가 비운 working copy에서 로그인하면(manager.ts:347, 404) MCP 토큰이 함께 사라진다. 그래서 로그아웃과 모든 다시 로그인에서 Grok의 `everConnected`를 비우고, 항목은 Reconnect needed가 아니라 Not connected로 돌아간다. 로그아웃과 Sign in again 확인문에 "Its MCP connectors need connecting again."을 붙인다(`agentAuthView.ts:295`, 지금은 signOut이면서 claude·codex일 때만 붙는다).

## 영향받는 구성요소

- **app main**
  - `mcpConnectors/presets.ts`: `MCP_PROVIDERS`에 `grok`.
  - `mcpConnectors/service.ts`: Grok `COMMANDS`(add, login, list, doctor, remove; logout 없음). 아래 '이분 분기' 정리, `run()`의 Grok fence 분기.
  - `mcpConnectors/status.ts`, `plans.ts`, `authLink.ts`, `files.ts`, `store.ts`.
  - `agentAuth/providers.ts`(Grok `vault`), `agentAuth/fence.ts`(D3), `agentAuth/manager.ts`(다시 로그인 때 MCP 기록 정리 경계).
  - `controlTools.ts:292, 294`: `z.enum(MCP_PROVIDERS)`가 grok을 받는다.
  - `mcpConnectors/fixtures/fakeCli.ts`: Grok 명령 응답.
- **app renderer**: `mcpConnectorsView.ts`(연결 중 행 분기, `BOTH`, `MCP_HIDDEN_ANNOUNCEMENT`, `mcpFailureText`), `SettingsMcpConnectors.tsx`, `SettingsPage.tsx` 설명문, `agentAuthView.ts` 확인문.
- **CLI(Go)·skills**: 바뀌지 않는다.

## Grok 명령 대응 (PoC로 확정)

| Doan 동작 | Claude / Codex | Grok Build |
|---|---|---|
| 등록 + 로그인 | `claude mcp add` + `mcp login` / `codex mcp add` | `grok mcp add doan-<slug> <url>` 다음 `grok mcp login doan-<slug>` |
| 링크 | Claude는 BROWSER 훅 링크 파일, Codex는 CLI가 직접 연다 | `BROWSER=/usr/bin/true`로 실행하고, **stderr**에서 "Open this URL to sign in to MCP '<name>':" 다음 줄을 읽는다. 성공하면 stdout에 "MCP '<name>' is ready."가 나오고 0으로 끝난다(T1). Grok은 `BROWSER`도 PATH의 `open`도 부르지 않는다(T1). 유효한 토큰이 이미 있으면 링크 없이 바로 "ready"로 끝나고, 로그인마다 새 동적 클라이언트를 등록한다(T1). 훅 방식은 fence `hooked()`와 AUTH_LINK 경로를 열어야 해서 쓰지 않는다 |
| 상태 | `claude mcp get` / `codex mcp list --json` | `grok mcp list --json`은 등록만 알려 준다(`name`, `url`, `enabled`, `scope`; 인증 필드 없음, 미등록이면 `[]`). 인증은 `grok mcp doctor <name> --json`으로 가른다: `servers[0].healthy`가 true면 연결됨, `checks`에 `label` "handshake failed"이고 `detail`에 "Auth required"(토큰 없음)나 "Auth error"(토큰은 있으나 갱신 실패)가 있으면 인증 필요(exit 1). 미등록이면 stdout이 비고 stderr에 "MCP server '<name>' not found."(exit 1). 이름을 주면 그 서버만 시작한다(T1) |
| Disconnect | `mcp logout` | logout이 없다. D2 |
| Remove | logout → remove `grok mcp remove doan-<slug>`. remove가 `config.toml` 항목과 `mcp_credentials.json`의 `<name>:<url>` 키를 함께 지운다(T1). credentials 쓰기가 막힌 fence에서는 토큰을 남긴 채 exit 0으로 끝나므로, 명령용 fence가 credentials를 열어야 한다 |
| 로그아웃·다시 로그인 | 서버별 logout(pending 기록) | 서버별 명령이 없다. vault가 토큰을 함께 버린다(D1, D5). pending 기록을 만들지 않는다. `grok logout`은 `auth.json`만 비우고 `mcp_credentials.json`은 남긴다(T1) |

- 이름: Doan 프로필의 HOME은 사람의 `~/.grok`과 분리되어 토큰 키 `<name>:<url>`이 터미널과 겹치지 않는다. 그래도 `doan-<slug>` 규칙(`CONNECTOR_NAME`)을 따른다. Grok은 `__`로 시작하는 서버 이름의 도구를 버리지만(POSTMORTEM 2026-12 'controlServerName'), `doan-`은 해당하지 않는다. 도구는 `doan-<slug>__<tool>`로 오고, `acpMcpSummary`(acp.ts:113)가 첫 `__`에서 잘라 labels로 서비스 이름을 찾는다. `MCP_PROVIDERS`에 grok을 넣으면 prepare.ts:208이 `mcp`(generation, labels)를 넘기고, acpRunner.ts:48이 labels를 읽는다.
- 링크 검사: `mcpAuthLink`(authLink.ts)는 https, PKCE, loopback `/callback`을 요구한다. Notion·Atlassian·Figma 모두 Grok의 redirect는 `http://127.0.0.1:<port>/callback`이고, PKCE S256 링크라 이 규칙을 통과한다(T1, `fixtures/grok-login-notion.txt`).
- 프로세스: loopback 리스너는 fence 정책이 `(allow default)`라 막히지 않는다. 막히는 것은 파일 쓰기다(fence.ts:63-64 Grok `AGENT_WRITES`에 `config.toml`, `mcp_credentials.*`가 없다). `McpService.run()`은 지금 Claude에만 fence를 건다(service.ts:924). Grok도 D3의 MCP 명령용 fence로 돌린다.
- 동시성: Grok은 `mcp_credentials.lock`으로 파일을 잠근다. `acquire(…, "mcp")`는 대화 run을 배제하지 않는다. 턴 중 `remove`도 같은 working copy를 쓰고, 돌고 있는 턴은 지운 키를 되살리지 않는다(D4).

## 이분 분기 정리 (service.ts, plans.ts)

아래는 `claude ? … : codex`나 `codex ? … : claude`로만 갈린다. 그대로 두면 grok이 다른 provider의 분기를 탄다. 각각 Grok 분기를 둔다.
- `connectFlow`(612), `read`(861), `registered`(878), `prepare`(785), 기본 `baseArgs`(149). `prepare`의 reconcile은 `grok mcp list --json`이 주는 이름과 URL을 쓴다.
- `listForAuth`(588), `profileServers`(595), `facts`(892): 로그아웃 경로에서만 쓴다. Grok은 `logoutForAuth`에서 명령 없이 끝나므로 이곳에 오지 않고, 타입(`LogoutProvider`)에서 Grok을 뺀다. 그래서 Grok `config.toml`을 직접 읽지 않는다.
- `retryPending`(803): grok이 Claude lease 경로로 간다. Grok은 pending 기록이 없으므로 retry 대상이 아니다.
- `unregister`(746): Remove, reconcile, `dropStale`이 모두 `COMMANDS[provider].logout`을 부른다. Grok은 `remove`만 부른다(토큰도 함께 지운다, D2).
- `plans.ts:68` `PLAINTEXT` Record: Grok 값(없음).
- `store.ts:62` `unknownRecords`: pending 파일을 읽지 못하면 모든 provider의 `doan-` 서버가 막힌다. Grok은 pending 기록을 만들지 않으므로 차단 대상에서 뺀다.
- `mcpLogoutPlan`의 grok 분기: signOut과 replace 모두 `logout: []`이고 기록만 비운다(D5).

## 턴 적용

ACP는 턴마다 새 프로세스를 연다(prepare.ts:210 주석; 비 Codex는 `previousExit`→`endAfterTurn`, service.ts:677-681). 그래서 러너를 닫았다 다시 열 필요가 없고, 연결 변화는 다음 턴의 새 `session/load`가 읽는다. T1에서 서버를 추가한 뒤 새 프로세스의 `session/load`가 추가된 서버를 불러왔고(`_x.ai/mcp/servers_updated`, 서버별 `_x.ai/mcp/server_status`), `mcpServers`로 넘긴 `doan_control`의 도구(`doan_control__doan_ping`)와 커넥터 도구(`doan-notion__notion-search`)가 한 턴에서 함께 불렸다. load가 실패하면 기존 ACP load 실패 처리를 그대로 쓴다.

## 순수 함수로 떼어 낼 부분 (/tdd 대상)

- `grokMcpLink(stdout)`: `grok mcp login` 출력에서 링크를 읽고 `mcpAuthLink` 규칙으로 검사한다.
- `grokMcpStatus(listJson, doctorJson)`: 등록·인증 상태를 `status.ts`의 상태로 바꾼다. 모르는 모양은 Couldn’t check가 된다.
- `mcpLogoutPlan`·`reconcilePlan`·`unknownRecords`의 grok 분기.
- renderer: 섹션 순서와 노출 조건, 연결 중 행 분기, 공지 문구, 확인문 조건.

## 형식 변경

- JSON Schema 원본(ARCHITECTURE §11)은 바뀌지 않는다.
- `<userData>/mcp-connectors.json`은 `v: 2`로 올린다. 구버전의 `validConnectors`는 provider를 `MCP_PROVIDERS`로 검사해서(files.ts:35, 56) `grok`이 든 v1 파일을 broken으로 읽는다. 그러면 저장 안내가 뜨고 Add·Remove가 막힌다. v2로 올리면 구버전은 파일을 newer로 보고 건드리지 않는다(URL 서버는 숨긴다). 새 버전은 v1과 v2를 모두 읽고 v2로 쓴다.
- `mcp-connectors-pending.json`은 그대로 둔다(Grok 기록이 생기지 않는다).

## 컨벤션·결정 영향

- PRODUCT 변경은 spec.md 'PRODUCT 변경' 목록이다.
- ARCHITECTURE §7 'MCP connectors': `MCP_PROVIDERS`(1093행의 "`MCP_PROVIDERS` stays `["claude","codex"]`" 포함), Grok 명령과 링크, 토큰 보관(D1)과 예외, Disconnect(D2), 다시 로그인(D5), `v: 2`.
- ARCHITECTURE 'Agent authentication': Grok `vault` 목록, 'Fence'(976행 "Grok Build's settings … closed")에 D3.
- `doan check` 규칙과 canvas 컨벤션은 영향이 없다.

## PoC 결과 (T1, Grok Build 1.0.98, grok-4.7 effort low)

증거: 작업 checkout의 `.scratch/grok-poc-evidence/`(커밋하지 않음), 인계는 `.scratch/handoff-A.md`.
- fence: `profileFencedCommand`의 Grok 정책을 `.scratch/` 스크립트로 재현했다. D3 명령용 허용을 literal 경로 `config.toml`, `mcp_credentials.json`, `mcp_credentials.lock` 셋으로만 주어도 `mcp add`·`remove`(config.toml), `mcp login`(credentials·lock, config.toml 쓰기 없음)이 통과했다. 지금 정책 그대로면 `mcp add`가 "failed to write …/.grok/config.toml: Operation not permitted"로 실패한다. 턴용 허용(`mcp_credentials.json`·`.lock`)만으로 `doctor`와 실제 턴 안의 토큰 갱신 쓰기가 통과했고(access·refresh 토큰이 바뀜), 턴 fence는 `config.toml` 쓰기를 거부했다. `config.toml`의 tmp 이름은 따로 필요하지 않았다(기존 `GROK_REPLACE` `.<pid>.<n>.tmp` 규칙이 함께 걸려 있다). 거부는 unified log에 남지 않아 오류 문구와 허용 목록을 좁혀 가며 확인했다.
- `list`·`doctor`는 기존 Grok fence 그대로(D3 허용 없이) 돈다. 단 토큰이 만료 직전이면 `doctor`도 갱신을 쓴다.
- 턴 중 바깥에서 `mcp_credentials.json`의 키를 지우면 Grok은 턴 끝에도, 프로세스가 끝난 뒤에도 그 키를 다시 쓰지 않았다. 같은 턴 안에서 다른 서버의 토큰을 갱신해 파일을 다시 써도 지운 키는 돌아오지 않았다. 지운 뒤 그 서버의 다음 호출은 같은 턴 안에서도 "Auth required"로 실패했다(Grok이 호출 때 파일을 다시 읽는다).
- `remove`는 토큰을 지우므로 같은 이름과 URL로 다시 `add`하면 로그인 없이 연결되지 않는다. 토큰이 남아 있으면 다시 `add`만으로 연결된다(credentials 쓰기를 막고 remove한 뒤 확인).
- Atlassian(`/v1/mcp`)과 Figma는 Grok의 동적 클라이언트 등록("Grok")을 받고 loopback redirect로 승인 화면까지 갔다. 두 서비스 계정 로그인이 ego에 없어서 최종 승인과 토큰 저장은 확인하지 못했다. Atlassian 승인 화면은 `/v1` 엔드포인트가 2027년 3월에 지원 종료된다고 알린다.
- 토큰 키는 `<name>:<url>`이고 값은 `client_id`, `token_response`(access·refresh 토큰, Notion은 workspace·user 정보 포함), `granted_scopes`, `token_received_at`, `issuer`다. 갱신 뒤에는 `token_response`가 토큰 필드만 남도록 줄어든다.
- vault working copy 되쓰기와 Grok의 토큰 갱신의 충돌은 이 PoC에서 확인하지 않았다(앱 없이 돌렸다). T5에서 본다.

## 한계 (T1 결과)

- 만료는 실제로 만들 수 없었다. `grok-doctor-expired.json`은 저장된 access·refresh 토큰을 무효 값으로 바꾸고 `token_received_at`을 8시간 앞당겨 만든 근사다(`detail` "Auth error: Internal error: OAuth client not configured"). 실제 만료나 철회의 문구는 다를 수 있다. 토큰 없음과 만료를 가르는 것은 `detail` 문구뿐이므로, Reconnect needed는 Doan의 연결 기록(`everConnected`)과 doctor의 인증 실패를 함께 보고 정한다.
- doctor의 인증 실패 판정은 `detail`의 사람이 읽는 문구에 기댄다. Grok이 문구를 바꾸면 Couldn’t check로 떨어진다.
- Atlassian·Figma의 승인 완료와 도구 호출은 확인하지 못했다(위 'PoC 결과').
- 되쓰기 실패는 MCP 명령이 쥔 lease의 `release()`가 직접 알려 준다(그 해제가 한 되쓰기가 실패했으면 true). 상태에 이미 남은 오류(예: `sign_out_failed`)와 상관없이 판정한다. 다만 vault 되쓰기는 마지막 holder가 lease를 놓을 때 한다. Grok 대화 턴이 lease를 함께 쥐고 있으면 MCP 명령의 해제는 vault에 쓰지 않으므로 false를 돌려주고, 그 턴이 끝날 때 쓴다. 그때 되쓰기가 실패하면 Disconnect·Remove는 이미 성공으로 끝난 뒤라, 실패는 Agents의 storage_failed로만 보인다.
- Remove 뒤 되쓰기가 실패하면 등록은 지워졌는데 토큰은 vault에 남는다. Remove를 다시 하면 서버가 등록되어 있지 않아 성공하고, 토큰은 다음 로그아웃이나 다시 로그인까지 vault에 남는다. Doan은 토큰 항목을 직접 지우지 않는다(D2).

## 참고한 postmortem

- 2026-12 'controlServerName': Grok은 `__`로 시작하는 서버 이름의 도구를 버린다. `doan-` 이름은 해당하지 않지만 실제 Grok 턴으로 확인한다.
- 2026-12-07 'Removing a URL MCP server failed until an agent with an expired sign-in was signed in again': Grok 분기도 `readyKey` 조건으로 건너뛴다.
- 2026-12-07 'browser hook's link file': Grok은 훅 링크 파일을 쓰지 않고 stderr에서 링크를 읽는다.
- 2026-12-07 'A quit during a committed replacement's MCP logout step': Grok은 서버별 logout이 없고 vault가 토큰을 함께 버려서 이 경로가 생기지 않는다. 기록 비우기는 교체 commit과 함께 한다.
- 2026-12 'A loop that feeds a service per provider iterates the list the service itself serves': renderer, main, 제어 도구가 모두 `MCP_PROVIDERS`를 기준으로 돈다.
- 2026-10-30 'Doan opened a second Codex sign-in page': `BROWSER=/usr/bin/true`로 Grok이 직접 열지 못하게 하고 Doan이 한 번만 연다.

## UI

새 화면은 없다. 기존 MCP Connectors 섹션 패턴에 Grok Build 섹션을 하나 더 두고 문구만 바꾸므로 draft는 그리지 않는다. 문구는 `clarify` 프리셋을 읽고 정했다. 측정값은 docs/design/shell.md 'Settings › MCP Connectors'를 따른다.
- 연결 중 행: 지금은 `provider === "claude"`만 Open again과 브라우저 alert를 받고, 나머지는 "Codex opened your default browser…"를 받는다. Grok은 Claude와 같은 분기를 탄다.
- `BOTH = "Claude Code and Codex"`(mcpConnectorsView.ts:54)를 쓰는 URL 서버 공지와 Retry aria-label은 "Doan’s agents"로 통일한다(Remove 대화상자와 `removeFailedText`가 이미 이 표현을 쓴다).
- `mcpFailureText`: Grok의 `storage_failed`는 "Couldn’t save this connection securely. Try again."이다(Keychain 문구가 아니다). `no_link`의 "If a browser is set in Grok Build's settings…"는 Grok에는 맞지 않으므로 "Grok Build didn’t give a sign-in link. Try again."으로 바꾼다.
