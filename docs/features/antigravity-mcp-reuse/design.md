# Antigravity MCP 설정 재사용 — 설계

## 영향 범위

- **App (Electron + TypeScript)**
  - `app/src/main/mcpConnectors/antigravityConfig.ts` (신규): 사용자 `mcp_config.json` JSONC 파싱, 활성 서버 필터링, 프로필 설정 생성, 토큰 소스 경로 선택.
  - `app/src/main/mcpConnectors/service.ts` 및 `ipc.ts`: Antigravity 재사용 상태(토글·읽힌 서버 목록·파일 상태) 스냅샷 포함, 토글 변경 전용 IPC 채널(`senderAllowed.ts` 등록), 기존 `logoutForAuth` 내 `provider === "antigravity"` 분기 처리(로그아웃·교체 커밋 시 프로필 링크 정리 및 토글 초기화).
  - `app/src/main/preferences.ts`: `antigravityReuseMcp` 선택적 불리언 필드(기본값 `false`) 읽기·쓰기.
  - `app/src/main/index.ts`: `createPreferencesStore`를 `McpService`보다 먼저 생성해 주입하고, `mcp?.authChanged` 호출에 `"antigravity"`를 포함.
  - `app/src/main/agentAuth/providers.ts`: `.gemini/config/mcp_config.json` 기본 설정을 파일이 없을 때만 빈 파일을 만드는 방식(`SettingMerge`)으로 조정해 백그라운드 `usage`/`check`/`listing`이 활성화된 재사용 설정을 덮어쓰는 레이스를 방지.
  - `app/src/main/agentAuth/fence.ts`: `AGENT_WRITES.antigravity.dirs`에 스키마 캐시(`antigravity-cli/mcp`)만 추가한다. T0 프로브로 `agy`의 토큰 갱신이 심링크 타깃에 대한 in-place 쓰기임이 확인됐으므로 `antigravity-cli/mcp_oauth_tokens.json`은 `AGENT_WRITES.antigravity.files`에 추가하지 않는다(심링크 자체 교체 차단 유지).
  - `app/src/main/conversation/prepare.ts` 및 `app/src/main/conversation/acpRunner.ts`: Antigravity 턴 시작 준비 시점에 최신 사용자 `mcp_config.json`과 `mcp_oauth_tokens.json` 심링크를 프로필에 동기화(실행 중인 턴은 건드리지 않음).
  - `app/src/renderer/mcpConnectorsView.ts`, `SettingsMcpConnectors.tsx`, `SettingsPage.tsx`, `App.tsx`, `settingsSections.ts`: `mcpAvailable`·`MCP_HIDDEN_ANNOUNCEMENT`·`runningNoticeText`·`LEADS.mcp` 갱신, Antigravity 섹션 UI, `Add server by URL` 조건부 노출, 단일 라이브 리전·포커스 복구·`.selectable` 적용.
- **CLI (Go) / Skills / Shared formats**: 변경 없음.

## 핵심 동작 설계

### 1. 파일 경로 매핑 및 동기화 경계 (PoC 확인 사실 기반)

2026-12-01 `agy` 1.5.20 FIFO 프로브로 확인한 경로 차이를 반영한다.

| 항목 | 실제 사용자 경로 (`realHome`) | Doan 프로필 경로 (`profileDir`) | 연결 방식 |
|---|---|---|---|
| 서버 설정 | `~/.gemini/config/mcp_config.json` | `<profile>/.gemini/config/mcp_config.json` | `disabled !== true`인 활성 서버 전체(HTTP·stdio 포함)를 프로필에 기록 — 실제 파일은 읽기 전용 |
| OAuth 토큰 | `~/.gemini/antigravity/mcp_oauth_tokens.json` (없으면 `~/.gemini/antigravity-cli/mcp_oauth_tokens.json`) | `<profile>/.gemini/antigravity-cli/mcp_oauth_tokens.json` | 심링크 연결 (토큰 리프레시 로테이션 시 Antigravity App 인증 유지; 토글 해제·로그아웃·교체 시 심링크만 제거하고 실제 파일 보존) |

- **외부 파일 읽기 안전성**:
  - `realHome`은 `os.homedir()`가 아니라 `app/src/main/index.ts`의 `realHomeDirectory()`(`process.env.HOME` 존중)를 주입받아 `/runtime-test`와 단위 테스트 격리를 유지한다.
  - `~/.gemini/config/mcp_config.json` 읽기는 `app/src/main/regularFile.ts`의 `readRegularFileSync`(FIFO 비차단 + 크기 상한)를 사용한다.
  - 심링크 생성·제거 시 부모 경로(`.gemini`, `.gemini/antigravity-cli`)가 심링크가 아닌지 `storage.ts`의 `working()`과 동일하게 검증하고, 토큰 소스 `realpath`가 `userData` 내부가 아닌지 확인한다.
- **JSONC 처리**: `agy` 1.5.x는 `mcp_config.json`의 `//`, `/* */` 주석, trailing comma, UTF-8 BOM을 허용한다. 문자열 리터럴 안의 `https://` 등을 주석으로 오인하지 않도록 문자열 상태를 추적하는 스트리퍼를 둔다.
- **백그라운드 프로세스 덮어쓰기 방지**: `AuthManager.launch()`는 모든 Antigravity 프로세스(`usage`, `listing`, `acpStatus`, `acpSignIn`, `run`)마다 `PROVIDER_AUTH.antigravity.settings`를 쓴다. `.gemini/config/mcp_config.json`을 기존 파일이 없을 때만 빈 파일로 생성하도록 바꾸고, 대화 턴 준비(`prepare.ts`)를 프로필 MCP 동기화의 단일 소유 지점으로 둔다.
- **실행 중 턴 보호**: 실행 중인 Antigravity 턴이 있는 동안 토글이 꺼져도 프로필의 `mcp_config.json`과 토큰 심링크를 즉시 지우지 않고, 다음 턴 시작 시점(`prepare.ts`)에 정리한다. 실행 중인 턴이 없을 때 토글을 끄면 즉시 정리한다.
- **Seatbelt fence와 심링크**: `fence.ts`는 `USERDATA` 바깥 경로에 `(allow default)`이므로, 심링크 타깃인 `~/.gemini/antigravity/mcp_oauth_tokens.json`(또는 `~/.gemini/antigravity-cli/mcp_oauth_tokens.json`)의 in-place 읽기/쓰기는 이미 허용된다. T0 프로브에서 `agy`의 토큰 갱신이 심링크를 유지한 채 타깃 파일에 in-place 쓰기(`linkStillSymlink: true`, `targetInodeChanged: false`)를 수행하고 `AGENT_WRITES.antigravity.files`에 `antigravity-cli/mcp_oauth_tokens.json`을 넣지 않아도 갱신이 성공함을 확인했다. 따라서 `antigravity-cli/mcp`만 `dirs`에 추가하고 `mcp_oauth_tokens.json`은 `files`에 추가하지 않는다.

### 2. 상태 저장 및 IPC 경계

- `antigravityReuseMcp: boolean`(기본값 `false`)은 `app/src/main/preferences.ts`에 저장한다. `mcp-connectors.json`(`v: 1`)의 엄격 스키마(`exactKeys`)를 건드리지 않으므로 하위 호환과 깨진 `mcp-connectors.json`과의 독립성이 유지된다.
- **기존 `Settings storage` 규칙 준수**: `preferences`가 `newer`이거나 아직 로드되지 않았을 때만 스위치를 비활성화한다. `broken`이면 기존 규칙대로 안내를 띄우고 저장은 허용한다(저장 시 깨진 파일을 `.broken-<ts>`로 백업 후 기록).
- **IPC 및 브로드캐스트**: `preferences.ts`는 자체 변경 이벤트가 없으므로, 토글 변경은 `mcp-connectors:*` 전용 IPC 채널을 통해 `McpService`가 `preferences`를 갱신하고 `McpSnapshot`에 Antigravity 재사용 상태를 실어 `mcp-connectors:changed`로 브로드캐스트한다. `index.ts`에서 `createPreferencesStore`를 `McpService`보다 먼저 생성해 주입한다.
- **로그아웃·교체 경계**: `manager.ts`에 새 훅을 추가하지 않고, 이미 모든 프로바이더의 로그아웃·교체 커밋 후 호출되는 `McpService.logoutForAuth` 안에 `provider === "antigravity"` 분기를 둔다. `MCP_PROVIDERS`는 `["claude", "codex"]`로 유지해 기존 Connect/Disconnect/Add/Remove 경로와 섞이지 않게 한다.

### 3. 순수 함수 분리 대상 (`/tdd` 진입점)

1. `app/src/main/mcpConnectors/antigravityConfig.ts` (메인 전용; 렌더러는 `import type`만 참조해 `rendererImports.test.ts` 경계 유지)
   - `parseAntigravityMcpConfig(text: string | null)`: BOM·주석(문자열 내부 `https://` 보존)·trailing comma를 처리해 `mcpServers`를 파싱하고 UI 표시용 활성 서버 목록(`name`, `transport: "http" | "stdio"`, `target`)과 상태 코드(`ok | missing | empty | invalid`)를 반환. 모든 서버가 `disabled: true`이면 `empty`로 분류.
   - `buildProfileMcpConfig(parsed)`: `disabled !== true`인 활성 서버 전체를 Doan 프로필 `.gemini/config/mcp_config.json` 문자열로 직렬화.
   - `pickAntigravityTokenSource(candidates: { app: boolean; cli: boolean })`: App 경로 우선, 없으면 CLI 경로, 둘 다 없으면 `null`.
2. `app/src/renderer/mcpConnectorsView.ts` (기존 순수 뷰 모델 확장)
   - `mcpAvailable(authState)`: Claude Code, Codex, Antigravity 중 하나라도 로그인되어 있으면 `true`.
   - `MCP_HIDDEN_ANNOUNCEMENT`: `"MCP Connectors is available while Claude Code, Codex or Antigravity is signed in."`
   - `runningNoticeText`: `McpProvider | "antigravity"` 지원.
   - Antigravity 섹션 뷰 상태 파생 함수: 꺼짐(`off`), 켜짐+서버 있음(`ready`), 켜짐+파일 없음(`missing`), 켜짐+활성 서버 없음(`empty`), 켜짐+파싱 불가(`invalid`), 실행 불가(`readiness.ready === false`), `preferences` `newer`/저장 실패(`Retry`). 서버 아이콘은 HTTP `target` URL 또는 `stdio` 인자 속 URL의 호스트가 공식 프리셋 호스트(`mcp.notion.com`, `mcp.atlassian.com`, `mcp.figma.com`)와 일치하면 기존 번들 로고를 재사용하고, 아니면 `Server`(HTTP)/`Terminal`(STDIO) 아이콘으로 폴백한다.

### 4. UI 상태·접근성·카피 기준

- **섹션 순서**: Claude Code → Codex → Antigravity.
- **헤더 버튼 및 설명**:
  - `Add server by URL`은 Claude Code 또는 Codex가 로그인된 경우에만 표시한다(Antigravity 단독 로그인 시 숨김).
  - `SettingsPage.tsx` `LEADS.mcp`: Antigravity를 미지원 목록에서 빼고 Cursor·GitHub Copilot만 미지원임을 안내한다.
- **컨트롤·포커스·라이브 리전**:
  - 스위치는 `SettingsNotifications.tsx`와 동일한 `.doan-preference-row` + `button[role="switch"]` 패턴을 사용한다.
  - MCP Connectors 페이지의 단일 라이브 리전(`.ob-live`, `role="status"`)만 사용하며, `preferences` 안내·저장 실패 안내 등 하위 블록에는 `live={false}`를 적용한다.
  - 토글 조작으로 서버 목록·실행 중 안내가 열리고 닫혀도 포커스는 스위치에 유지된다. 스위치가 비활성화(`readiness.ready === false` 또는 `newer`)될 때는 기존 행 그룹(`tabIndex={-1}`) 포커스 복구 규칙을 따른다.
  - 실행 중 턴 안내는 실행 중인 Antigravity 턴이 있을 때 토글 행 아래(`.doan-preference-row-extra`)에 표시하고 턴 종료 시 제거한다(토스트 없음).
  - 서버 URL, `stdio` 커맨드, 설정 파일 경로(`~/.gemini/config/mcp_config.json`)에만 `.selectable`을 적용한다.
- **상태별 영어 카피 및 UI 드래프트 확정**:
  - 드래프트 캔버스 `.doan/canvases/antigravity-mcp-reuse.html` (`with-other-agents`, `antigravity-only`, `config-states`, `unavailable-and-errors`) 사용자 확정 완료.
  - 토글 설명: `Reuse enabled servers from ~/.gemini/config/mcp_config.json.`
  - `missing`: `No Antigravity MCP config found at ~/.gemini/config/mcp_config.json. Add servers in Antigravity.`
  - `empty`: `No enabled MCP servers in ~/.gemini/config/mcp_config.json.`
  - `invalid`: `Couldn’t read ~/.gemini/config/mcp_config.json. Fix the file in Antigravity and reopen this page.`
  - 실행 불가 헤더 사유: 기존 `headerReason`의 "connect or disconnect" 문구 대신 Antigravity 재사용 맥락 문구로 분기.

### 5. 포맷·규약·결정 영향

- **공유 JSON Schema (`schema/`)**: 변경 없음.
- **Canvas 규약 및 `doan check` (ARCHITECTURE §1)**: 변경 없음.
- **제품 결정 영향 (`docs/PRODUCT.md`)**:
  - §3 In scope 9: Antigravity 옵트인 재사용 예외(활성 서버 전체 포함, 토큰 심링크 갱신 허용, 로그아웃·교체 시 비파괴 정리) 추가.
  - §3 'Agent conversation foundation contract' > `MCP tools`: Antigravity 재사용 턴 동작 추가.
  - §5 item 0 `Settings page`, `MCP Connectors`, `Settings storage`: 카테고리 노출 조건, Antigravity 섹션 규칙, `antigravityReuseMcp` 영속 항목 추가.
- **아키텍처 결정 영향 (`docs/ARCHITECTURE.md`)**:
  - §7 'Fence', §7 'MCP connectors', §7 'Preferences': Antigravity 재사용 경로 매핑, `SettingMerge`/동기화 경계, fence 규칙, `index.ts` 초기화 순서 기록.

### 6. 과거 포스트모템 교훈 반영

- **에이전트가 설정/토큰 자리에 디렉토리를 심는 문제 (`docs/postmortem/2026-11.md` 277~282줄)**:
  - 프로필의 `.gemini/config/mcp_config.json` 및 `.gemini/antigravity-cli/mcp_oauth_tokens.json` 정리 시, 내용이 들어 있는 디렉토리가 심어져 있어도 안전하게 제거하도록 fence 바깥(예: `agent-auth/` 임시 이름)으로 rename 후 제거하는 기존 안전 제거 경로를 사용한다.
- **Antigravity 로그아웃·교체 중 예외로 상태가 고착되는 문제 (`docs/postmortem/2026-11.md` 287줄)**:
  - `McpService.logoutForAuth`의 Antigravity 분기에서 링크 정리·`preferences` 초기화 실패가 로그아웃 자체를 막지 않도록 `try/finally`로 격리한다.
- **`McpService` 상태 변경 후 갱신 누락 (`docs/postmortem/2026-11.md` 1807~1811줄)**:
  - 토글 변경, 페이지 진입, `authChanged("antigravity")` 시 사용자 `mcp_config.json`을 다시 읽고 `mcp-connectors:changed`를 브로드캐스트한다.
- **심링크 타깃 삭제·재생성 (`docs/postmortem/2026-12.md` 29줄)**:
  - 매 Antigravity 턴 준비(`prepare.ts`)마다 App/CLI 토큰 파일 존재 여부를 다시 확인해 dangling 링크를 정리하거나 새 타깃으로 갱신한다.

### 7. PoC 검증 결과 (T0 완료, 2026-12-01, `agy` 1.5.20, `.scratch/antigravity-mcp-reuse/probe.mjs`)

1. **실제 OAuth MCP 도구 호출·스키마 캐시·ACP 권한 승인**: 실제 Figma OAuth 토큰(`~/.gemini/antigravity-cli/mcp_oauth_tokens.json` 복사본)을 프로필 `.gemini/antigravity-cli/mcp_oauth_tokens.json`으로 심링크하고 Doan의 Antigravity Seatbelt fence(`antigravity-cli/mcp` dirs 허용) 안에서 `agy acp` 실제 턴을 실행한 결과, (a) `.gemini/antigravity-cli/mcp/figma/whoami.json` 스키마 캐시가 정상 기록됐고, (b) ACP `session/request_permission`(`MCP Tool whoami`, `kind: "execute"`)을 수신해 `allow_once` 승인 후 `whoami` 호출이 성공(`stopReason: "end_turn"`)했으며, (c) 토큰 심링크가 유지됐다. (참고: `agy` CLI `/mcp` 로그인 시 토큰은 `~/.gemini/antigravity-cli/mcp_oauth_tokens.json`에 생성되며 키는 서버 URL, 필드는 `auth_style`, `client_id`, `client_secret`, `token`, `token_url`.)
2. **토큰 갱신 쓰기 방식 및 fence 규칙 확정**: 만료된 토큰과 로컬 mock OAuth MCP 서버로 갱신을 유발한 결과, `AGENT_WRITES.antigravity.files`에 `antigravity-cli/mcp_oauth_tokens.json`을 넣지 않은 상태에서도 `agy`가 `/token` 갱신을 수행하고 심링크를 유지한 채 타깃 파일에 in-place 쓰기(`linkStillSymlink: true`, `targetInodeChanged: false`, `refreshedInTarget: true`)로 갱신에 성공했다. 따라서 `fence.ts`는 `AGENT_WRITES.antigravity.dirs`에 `antigravity-cli/mcp`만 추가하고 `mcp_oauth_tokens.json`은 `files`에 넣지 않는다.
3. **백그라운드 프로세스의 `stdio` MCP 기동 여부**: 프로필 `.gemini/config/mcp_config.json`에 로컬 `stdio` 서버가 있으면 `agy -p /usage --output-format json`(`exitCode: 0`, `spawnedCount: 1`)과 `agy acp` `authenticate`(`session/new` 없이도 `spawnedCount: 1`) 모두 시작 시 해당 `stdio` 서버를 기동한다. `usage`·`acpStatus`는 대화 턴과 프로필 디렉토리를 공유하므로 실행 중 턴 보호를 위해 `mcp_config.json`을 덮어쓰지 않고, 모든 Antigravity 프로세스에 적용되는 `fencedEverywhere("antigravity")` Seatbelt fence가 `stdio` 서버도 동일하게 격리한다(T7 `docs/ARCHITECTURE.md` 승격 시 이 동작을 함께 기록).
