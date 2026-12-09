# Grok Build MCP 커넥터 — tasks

검증 명령은 AGENTS.md 'Commands'에 있는 것만 쓴다. `--` 줄은 커밋 경계다.

## T1. PoC (실제 Grok, 격리 HOME, 코드 변경 없음)

- 로그인: `.scratch/` 아래 임시 HOME에서 `grok login --oauth`를 하고 ego로 승인한다. Doan vault의 Grok 세션은 복제하지 않는다.
- 실제 턴: 가장 가벼운 모델(Grok 4.7만 있으면 그것)에 effort low로 돌린다.
- 정리: 실패해도 반드시 한다. `grok logout`, 임시 HOME 삭제, ego 공간 `finish`. Notion·Atlassian·Figma에 생긴 "Grok" 연결은 지우도록 사용자에게 알린다.
- fence: `profileFencedCommand`가 만드는 sandbox-exec 정책에 D3 허용(명령용: `config.toml`과 tmp·lock, 턴용: `mcp_credentials.json`·`.lock`)을 더한 정책을 `.scratch/` 스크립트로 재현해서 돌린다.

확인할 것:
1. fence 안에서 `mcp add`의 `config.toml` 쓰기, `mcp login`의 credentials·lock 쓰기, 턴 중 토큰 갱신 쓰기가 통과하는지. 막히면 어느 경로인지.
2. `BROWSER=/usr/bin/true`일 때 Grok이 브라우저를 직접 열지 않는지. Atlassian·Figma에서도 redirect가 `127.0.0.1:<port>/callback`인지.
3. `grok mcp list --json`과 `doctor <name> --json`의 모양. 연결됨·미연결·만료·미등록을 가르는 필드.
4. `grok mcp remove` 뒤 `mcp_credentials.json`에 키가 남는지. 같은 이름과 URL로 다시 `add`하면 로그인 없이 연결되는지(D2).
5. 턴이 도는 동안 바깥에서 토큰 키를 지우면, 턴 끝에 Grok이 파일을 다시 써서 되살리는지(D4).
6. 서버를 추가한 뒤 새 `grok agent stdio` 프로세스의 `session/load`가 그 서버를 불러오는지. `doan_control`을 `mcpServers`로 함께 넘겨도 두 서버의 도구가 모두 뜨는지.
7. Atlassian·Figma가 Grok의 동적 클라이언트 등록을 받는지. (T1: 둘 다 받았다. 두 서비스 계정 로그인이 없어 최종 승인, 토큰 저장, 도구 호출은 확인하지 못했다.)

검증: 관찰을 design.md에 기록하고 가설이 틀린 행을 고친다. D1~D4나 D3 fence 가설이 틀리면, 문서를 고치기 전에 사용자에게 결정 질문을 올린다. 출력 모양은 `app/src/main/mcpConnectors/fixtures/`에 `grok-list-connected.json`, `grok-list-needs-auth.json`, `grok-list-unregistered.json`, `grok-doctor-connected.json`, `grok-doctor-expired.json`, `grok-login-notion.txt`로 저장한다. 토큰, 이메일, 계정 ID가 없는지 `grep -rniE "token|@|eyJ" app/src/main/mcpConnectors/fixtures/grok-*`로 확인한다.

--

## T2. 순수 함수, provider 목록, 형식

- `MCP_PROVIDERS`에 `grok`을 넣는다. `files.ts`는 `v: 2`로 쓰고 v1과 v2를 모두 읽는다.
- `grokMcpLink`, `grokMcpStatus`(모르는 모양은 Couldn’t check), `profileConfig`의 Grok `config.toml` 읽기.
- `mcpLogoutPlan`(Grok: signOut·replace 모두 `logout: []`이고 기록만 비운다), `reconcilePlan`의 grok 분기. `unknownRecords`는 Grok을 막지 않는다.
- `fakeCli.ts`에 Grok 명령 응답을 넣는다.

검증: `npm --prefix app test` 통과. 새 테스트는 T1 fixture마다 상태 하나씩, v1 파일 읽기, v2 쓰기, 미래 `v` 보존, Grok pending 기록 없음, broken pending 파일에서 Grok Connect가 막히지 않음을 다룬다. `npm --prefix app run typecheck` 통과.

--

## T3. main 배선

- `service.ts`: Grok `COMMANDS`(add, login, list, doctor, remove). design.md '이분 분기 정리'의 모든 위치에 Grok 분기를 둔다. `run()`에서 Grok은 D3 명령용 fence로 돈다.
- 흐름: Connect는 stderr에서 링크를 읽고, Open again, Cancel, 5분 제한을 둔다. Disconnect는 D2(remove 뒤 로그인 없이 add), Remove는 `remove`다. 턴 중에도 기다리지 않는다(D4 없음).
- `agentAuth/providers.ts`: Grok `vault`에 `.grok/mcp_credentials.json`을 넣는다.
- `agentAuth/fence.ts`: D3. 대화 fence는 `mcp_credentials.json`·`.lock`만, MCP 명령 fence는 여기에 `config.toml`까지 연다. 두 fence 모두 프로필 HOME의 `.claude.json`을 닫는다.
- `agentAuth/manager.ts`와 `logoutForAuth`: Grok 로그아웃과 모든 다시 로그인에서 `everConnected`를 비운다(D5).
- `controlTools.ts`: 스키마가 `MCP_PROVIDERS`를 따라 grok을 받는지 확인한다.

검증: `npm --prefix app test` 통과. 테스트 대상은 `mcpConnectors/service.test.ts`, `authWiring.test.ts`, `agentAuth/providers.test.ts`, `fence.test.ts`, `fence.seatbelt.test.ts`, `conversation/prepareMcp.test.ts`이고, 새 케이스는 다음과 같다.
- Connect 성공, 링크가 오지 않음, 5분 초과, 브라우저에서 취소, 종료하면 취소됨
- vault 봉인이나 되쓰기 실패가 `storage_failed`로 끝남
- Disconnect가 remove 뒤 로그인 없이 add함(D2)
- 대화 fence와 MCP 명령 fence가 프로필 HOME의 `.claude.json` 쓰기를 거부함
- Remove가 준비되지 않은 Grok을 건너뛰고, 준비된 뒤 정리함(`readyKey`)
- 같은 계정과 다른 계정으로 다시 로그인한 뒤 Not connected
- Grok만 signed in일 때 URL 서버를 추가해도 등록하지 않음(첫 Connect에서 등록)
- Claude와 Grok이 같은 서버를 동시에 Connect
- 프로필 `config.toml`에 다른 URL로 등록된 `doan-*` 처리
- 대화 fence가 `config.toml` 쓰기를 거부함
- 대화 `mcp` 입력에 labels가 들어 있음

`npm --prefix app run lint`도 통과해야 한다.

--

## T4. renderer

- 카테고리 노출 조건과 섹션 순서(Claude Code, Codex, Grok Build, Antigravity), `Add server by URL` 노출 조건.
- `MCP_HIDDEN_ANNOUNCEMENT`: "MCP Connectors is available while Claude Code, Codex, Grok Build or Antigravity is signed in."
- 연결 중 행: Grok은 Claude와 같다(Open again, Cancel, `OPEN_FAILED_TEXT` alert).
- `BOTH`를 쓰는 공지와 Retry aria-label을 "Doan’s agents"로 바꾼다.
- `mcpFailureText`의 Grok `storage_failed`와 `no_link` 문구(design.md 'UI').
- 로그아웃과 Sign in again 확인문에 Grok도 "Its MCP connectors need connecting again."을 붙인다.
- 설명문: "MCP servers that Claude Code, Codex and Grok Build can use in Doan conversations, connected separately from your terminal. Claude Code also uses the servers connected to your claude.ai account. Antigravity can optionally reuse the MCP servers configured in your Antigravity app. GitHub Copilot can’t use MCP servers yet."

검증: `npm --prefix app test` 통과. renderer 테스트 대상은 섹션 순서, Grok만 signed in일 때 카테고리 노출, Grok이 마지막으로 로그아웃하면 Agents로 넘어가며 공지를 읽음, Grok 연결 중 행에 Codex 문구가 없음, 두 확인문이다.

--

## T5. 실제 앱 확인 (`/runtime-test`)과 control-eval

- 로그인: 격리 userData와 임시 HOME(`.scratch/` 아래)에서 개발 앱을 띄우고, Grok Build는 ego로 새로 로그인한다. vault는 복제하지 않는다. worktree에서 돌린다면 main checkout의 Electron을 쓴다.
- 흐름: Notion Connect → Grok Build 대화에서 도구 한 번 호출(권한 카드에 "Run … on Notion") → Disconnect → 다음 턴에서 같은 호출이 인증 실패 → Remove → 다시 로그인 뒤 Not connected. 실제 턴은 가장 가벼운 모델에 effort low로 돌린다.
- 시작 전과 끝난 뒤에 사람의 실제 `~/.grok/config.toml`과 `~/.grok/mcp_credentials.json`의 해시(없으면 없음)를 기록한다.
- 정리는 실패해도 한다.
- `/control-eval`: 커넥터 제어 도구 스키마가 바뀌므로 해당 시나리오만 돌린다.

검증: `/runtime-test` 보고서와 스크린샷이 남는다. `~/.grok`의 해시가 전후로 같다. `/control-eval` 해당 시나리오의 결과를 기록한다. 확인하지 못한 항목은 BACKLOG로 넘긴다.

--

## T6. 문서 승격과 정리

- PRODUCT: spec.md 'PRODUCT 변경' 목록 전부.
- ARCHITECTURE: design.md '컨벤션·결정 영향' 전부(§7 'MCP connectors', 'Agent authentication'의 vault 목록과 'Fence').
- docs/design/shell.md: 177행 사이드바, 'Settings › MCP Connectors' 표의 Category 행(352행)과 Agent section 행(354행).
- docs/BACKLOG.md: 62행 "Grok Build … remain unsupported" 항목을 고쳐 쓰고, 확인하지 못한 표면을 적는다.
- `docs/features/grok-mcp-connectors/`를 지운다.

검증: `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n "Grok Build and GitHub Copilot can|MCP_PROVIDERS\` stays" docs/PRODUCT.md docs/ARCHITECTURE.md app/src`의 결과가 비어 있다.
