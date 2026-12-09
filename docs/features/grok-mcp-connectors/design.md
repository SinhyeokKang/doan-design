# Grok Build MCP 커넥터 — design

근거: PRODUCT §3 In scope 9 'MCP connectors', §5 item 0 'MCP Connectors'; ARCHITECTURE §7 'MCP connectors', 'Agent authentication'(vault, 'Working copies', 'Fence'), §4 'Built-in in-app control'. 사용자 승인(2026-12-09): 범위를 Grok Build로 넓히고, Grok이 MCP 토큰을 키체인이 아닌 파일에 두는 예외를 둔다.

## 영향받는 구성요소

- **app main**: `mcpConnectors/`(`presets.ts`의 `MCP_PROVIDERS`, `service.ts`의 `COMMANDS`와 흐름, `status.ts`·`statusList.ts`, `plans.ts`, `profileConfig.ts`, `authLink.ts`), `agentAuth/providers.ts`(Grok의 `vault` 목록), `agentAuth/manager.ts`(Grok MCP lease, 로그아웃 경계), `conversation/service.ts`(ACP 러너의 커넥터 generation), `conversation/prepare.ts`(`mcp` 입력).
- **app renderer**: `SettingsPage.tsx` 설명문, MCP Connectors 섹션 순서와 노출 조건, `agentAuthView.ts` 로그아웃 확인문.
- **CLI(Go)·skills·형식**: 바뀌지 않는다. `mcp-connectors.json`의 `everConnected`는 provider 값을 담는데, `grok`이 새 값으로 들어간다. 스키마가 provider를 열거형으로 묶는다면 `v`를 유지한 채 값만 넓힐 수 있는지 T2에서 확인한다(구버전 Doan이 `grok`을 만나면 파일을 unreadable로 볼 위험).

## Grok 명령 대응 (PoC로 확정)

| Doan 동작 | Claude / Codex | Grok Build (가설) |
|---|---|---|
| 등록 + 로그인 | `claude mcp add` + `mcp login` / `codex mcp add` | `grok mcp add doan-<slug> <url>` 후 `grok mcp login doan-<slug>` |
| 링크 | Claude: BROWSER 훅 링크 파일 / Codex: CLI가 직접 연다 | stdout의 "Open this URL to sign in to MCP '<name>':" 다음 줄. `BROWSER` 훅(Claude 방식)이 먹는지 PoC로 확인하고, 먹으면 훅을 쓴다 |
| 상태 | `claude mcp get` / `codex mcp list --json` | `grok mcp list --json` + `grok mcp doctor <name> --json`. 인증 상태를 어느 필드가 알려 주는지 PoC |
| Disconnect | `mcp logout` | **logout 없음**. 결정 D2 |
| Remove | logout → remove | `grok mcp remove doan-<slug>`. 토큰도 지우는지 PoC |
| 로그아웃 | 서버별 logout | vault 범위에 따라 다름. 결정 D1 |

- 이름: Doan 프로필의 HOME은 사람의 `~/.grok`과 분리되어 있어 토큰 키 `<name>:<url>`이 터미널과 겹치지 않는다. 그래도 `doan-<slug>` 규칙(`CONNECTOR_NAME`)을 그대로 따른다. Grok은 서버 이름이 `__`로 시작하면 도구를 버리는데(POSTMORTEM 2026-12 'controlServerName'), `doan-`은 해당하지 않는다. 도구는 `doan-<slug>__<tool>`로 오고, `acpMcpSummary`가 첫 `__`에서 잘라 labels로 서비스 이름을 찾는다. 이미 구현되어 있어 runner에 labels만 이어지면 된다(`acpRunner.ts:48`이 `input.mcp?.labels()`를 읽는다).
- 프로세스: Grok의 모든 프로세스는 `fencedEverywhere`로 프로필 fence 안에서 돈다. `grok mcp login`의 loopback 리스너가 fence 안에서 포트를 열 수 있는지 PoC로 확인한다. 링크 파일은 `<userData>/agent-auth/tmp` 아래에 둔다(POSTMORTEM 2026-12 'browser hook's link file').
- 동시성: Grok은 `mcp_credentials.lock`으로 파일을 잠근다. Doan이 이 파일을 고칠 때(D2)는 실행 중인 Grok 프로세스가 없을 때만 고친다. vault provider의 working copy는 프로필을 쥔 마지막 프로세스가 되쓰므로, lease로 막는다.

## 턴 적용

- Claude는 턴마다 프로세스를 새로 띄워서 generation을 따질 필요가 없고, Codex는 `config/mcpServer/reload`를 쓴다. Grok ACP 러너는 대화가 살아 있는 동안 하나의 `grok agent stdio`를 유지한다. 문서(07-mcp-servers.md:223)상 "a `grok agent stdio` session reads the change when it restarts"이므로, generation이 바뀌면 다음 턴 전에 러너를 닫고 새 프로세스에서 `session/load`한다. `service.ts`는 generation 변화 때 이미 `defer`하므로(1390, 2449, 2459행) 그 경로에서 ACP 러너를 다시 여는지 확인하고, 다시 열지 않으면 reopen을 추가한다.
- 새 프로세스의 `session/load`가 새 서버를 불러오는지는 PoC로 확인한다.

## 결정 (2026-12-09 사용자 확정)

- **D1 토큰 보관 — vault에 봉인**: `.grok/mcp_credentials.json`을 Grok의 `vault` 목록에 넣는다. `auth.json`처럼 평소에는 safeStorage로 봉인하고, Grok 프로세스가 도는 동안만 평문 working copy로 둔다. 로그아웃과 계정 교체 때 프로필과 함께 사라진다. ARCHITECTURE 'MCP connectors'의 "Doan never reads, writes or deletes a token"에는 'vault가 파일을 통째로 봉인하는 것과 D2의 항목 제거는 예외'를 적는다.
- **D2 Disconnect — Doan이 토큰 항목 하나만 제거**: PoC에서 `grok mcp remove` 후 다시 `add`해도 토큰이 살아 있다면, Doan이 Grok 프로세스가 없을 때(MCP lease로 프로필을 쥐고) `mcp_credentials.json`에서 `doan-<slug>:<url>` 키 하나만 지우고 나머지는 그대로 둔다. D1 때문에 이 파일은 평소 vault 안에 있으므로, 제거는 봉인된 사본을 풀고 고쳐 다시 봉인하는 vault 경로로 한다. `remove`가 토큰도 지운다면 Disconnect는 remove 뒤 로그인 없는 add로 구현한다.

## 순수 함수로 떼어 낼 부분 (/tdd 대상)

- `grokMcpLink(stdout)`: `grok mcp login` 출력에서 링크를 읽는다. 검사 규칙은 `mcpAuthLink`(https, PKCE, loopback `/callback`)를 공유한다.
- `grokMcpStatus(listJson, doctorJson)`: 등록·인증 상태를 `status.ts`의 상태로 바꾼다.
- `grokServerToml` 혹은 등록 비교: `profileConfig.ts`가 `$HOME/.grok/config.toml`의 `[mcp_servers.doan-*]`에서 이름과 URL을 읽는다(로그아웃 대상 합집합에 쓴다).
- `dropGrokCredential(json, name, url)`(D2, remove가 토큰을 남길 때): 그 키 하나만 빼고 나머지 항목을 보존한다.
- `mcpLogoutPlan`·`reconcilePlan`에 `grok` 분기 추가.
- renderer: 섹션 순서와 노출 조건(`claude`, `codex`, `grok`, `antigravity`), 로그아웃 확인문 조건.

## 형식 변경

- JSON Schema 원본(ARCHITECTURE §11)은 바뀌지 않는다. `mcp-connectors.json`은 app 내부 파일이고, `everConnected`의 provider 값만 넓어진다. 구버전 Doan이 읽을 때의 동작은 T2에서 테스트로 고정한다.

## 컨벤션·결정 영향

- PRODUCT §3 In scope 9: 대상에 Grok Build를 넣고 "Grok Build and GitHub Copilot cannot use the servers"를 Copilot만으로 줄인다. 토큰 보관 문장에 Grok 예외(D1)를 넣는다.
- PRODUCT §5 item 0 'MCP Connectors': 카테고리 노출 조건, 섹션 순서, 설명문, Connect 링크 동작, 로그아웃 확인문.
- ARCHITECTURE §7 'MCP connectors': `MCP_PROVIDERS`, Grok 명령, 토큰 보관(D1), Disconnect(D2), ACP 러너 reopen. 'Agent authentication'의 Grok `vault` 목록(D1).
- `doan check` 규칙과 canvas 컨벤션은 영향이 없다.

## PoC 의존

T1이 먼저다. 확정되지 않은 가정: `BROWSER` 훅 동작, fence 안 loopback 로그인, 상태 판정 필드, `remove`가 토큰을 지우는지, 새 프로세스의 `session/load`가 바뀐 서버를 불러오는지, `doan_control`과 함께 뜨는지, Atlassian·Figma OAuth, vault working copy 되쓰기와 Grok의 토큰 갱신 쓰기가 충돌하지 않는지.

## 참고한 postmortem

- 2026-12 'controlServerName': Grok은 `__`로 시작하는 서버 이름의 도구를 버린다. `doan-` 이름은 해당하지 않지만 실제 Grok 턴으로 확인한다.
- 2026-12-07 'Removing a URL MCP server failed until an agent with an expired sign-in was signed in again': Grok 분기도 `readyKey` 조건으로 건너뛴다.
- 2026-12-07 'browser hook's link file': 링크 파일은 `agent-auth/tmp`에 둔다.
- 2026-12-07 'A quit during a committed replacement's MCP logout step': 교체 뒤 작업은 대상을 먼저 기록한다. D1에 따라 vault가 프로필과 함께 토큰을 버려 이 경로가 단순해진다.
- 2026-12 'A loop that feeds a service per provider iterates the list the service itself serves': renderer와 main 모두 `MCP_PROVIDERS`를 기준으로 돈다.
- 2026-10-30 'Doan opened a second Codex sign-in page': Grok이 브라우저를 직접 여는지 확인하고 Doan이 한 번만 연다.

## UI

새 화면은 없다. 기존 MCP Connectors 섹션 패턴에 Grok Build 섹션을 하나 더 두고 문구만 바꾸므로 draft는 그리지 않는다(`clarify` 프리셋을 읽고 문구를 정했다). 측정값은 docs/design/shell.md 'Settings › MCP Connectors'를 따른다.
