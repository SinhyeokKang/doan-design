# Antigravity MCP 설정 재사용 — 설계

## 영향 범위

- **App (Electron + TypeScript)**
  - `app/src/main/mcpConnectors/`: Antigravity 사용자 설정 파싱, 프로필 동기화(링크/해제), 토글 상태 영속화, IPC 확장.
  - `app/src/main/agentAuth/providers.ts`: Antigravity 프로필 기본 `settings`에 빈 `.gemini/config/mcp_config.json`을 덮어쓰는 동작과 재사용 설정이 충돌하지 않도록 정리.
  - `app/src/main/agentAuth/fence.ts`: Antigravity fence의 쓰기 허용 목록(`AGENT_WRITES.antigravity`)에 스키마 캐시(`antigravity-cli/mcp`)와 토큰 갱신 경로(`antigravity-cli/mcp_oauth_tokens.json`) 검토·반영.
  - `app/src/main/agentAuth/manager.ts`: Antigravity 로그아웃·교체 시 재사용 토글 초기화 및 프로필 내 MCP 링크 정리 훅 연결.
  - `app/src/main/conversation/acpRunner.ts` 및 `service.ts`: 턴 준비 시 Antigravity 재사용 설정에 맞춰 프로필의 MCP 설정·토큰 연결을 동기화하고, 실행 중 턴에 영향 없이 다음 턴부터 반영되도록 처리.
  - `app/src/renderer/SettingsMcpConnectors.tsx`, `mcpConnectorsView.ts`, `SettingsPage.tsx`(카테고리 노출 조건): Antigravity 섹션 UI, 토글, 읽기 전용 서버 목록, 빈/오류/실행 중 안내 상태.
- **CLI (Go) / Skills / Shared formats**: 변경 없음.

## 핵심 동작 설계

### 1. 파일 경로 매핑 (PoC 확인 사실 기반)

2026-12-01 `agy` 1.5.20 FIFO 프로브로 확인한 경로 차이를 반영한다.

| 항목 | 실제 사용자 경로 (`realHome`) | Doan 프로필 경로 (`profileDir`) | 연결 방식 |
|---|---|---|---|
| 서버 설정 | `~/.gemini/config/mcp_config.json` | `<profile>/.gemini/config/mcp_config.json` | 활성 서버만 필터링해 프로필에 기록(또는 원본 복사) — 실제 파일은 읽기 전용 |
| OAuth 토큰 | `~/.gemini/antigravity/mcp_oauth_tokens.json` (없으면 `~/.gemini/antigravity-cli/mcp_oauth_tokens.json`) | `<profile>/.gemini/antigravity-cli/mcp_oauth_tokens.json` | 심링크 연결 (토큰 리프레시 로테이션 시 Antigravity App 인증 유지; 토글 해제·로그아웃 시 심링크만 제거하고 실제 파일은 보존) |

- **`mcp_config.json` 공유 범위 (확정)**: `disabled !== true`인 활성 서버 전체(원격 HTTP와 로컬 stdio 모두 포함)를 Doan 프로필의 `.gemini/config/mcp_config.json`에 기록한다. 실제 사용자 파일은 읽기 전용으로만 접근한다.
- **토글 꺼짐 시**: `<profile>/.gemini/config/mcp_config.json`을 빈 파일(또는 `{"mcpServers":{}}`)로 두고, `<profile>/.gemini/antigravity-cli/mcp_oauth_tokens.json` 링크를 제거한다. 실제 `realHome`의 파일은 절대 건드리지 않는다.
- **JSONC 처리**: `agy` 1.5.x는 `mcp_config.json`의 `//`, `/* */` 주석과 trailing comma, UTF-8 BOM을 허용한다. Doan의 파서도 동일한 완화된 JSON 파싱을 지원해 사용자 파일이 깨진 것으로 오인되지 않게 한다.

### 2. 상태 저장

- `mcp-connectors.json` (`v: 1`)은 현재 `exactKeys(value, ["v", "servers", "everConnected"])`로 엄격 검증하고 있어([files.ts](../../../app/src/main/mcpConnectors/files.ts)), 이 파일의 스키마를 바꾸면 하위 호환(`v` 증가) 영향이 생긴다.
- 따라서 Antigravity 재사용 토글(`antigravityReuseMcp: boolean`, 기본값 `false`)은 기존 앱 환경설정(`app/src/main/preferences.ts`)에 선택적 불리언 필드로 두거나, `mcp-connectors.json`의 `v: 2`로 올린다.
  - **추천**: `preferences.ts`에 저장하면 기존 `mcp-connectors.json` 파일이 깨져 있어도 Antigravity 토글이 독립적으로 동작하고, `mcp-connectors.json` 버전 마이그레이션이 필요 없다. (단, `preferences.ts`가 `newer` 또는 `broken`이면 토글 쓰기 비활성화.)

### 3. 순수 함수 분리 대상 (`/tdd` 진입점)

1. `app/src/main/mcpConnectors/antigravityConfig.ts`
   - `parseAntigravityMcpConfig(text: string | null)`: BOM·주석·trailing comma를 처리해 `mcpServers` 맵을 파싱하고, UI 표시용 서버 요약 목록(`name`, `transport: "http" | "stdio"`, `target`, `disabled`)과 오류 코드(`missing | empty | invalid`)를 반환.
   - `buildProfileMcpConfig(parsed)`: `disabled !== true`인 활성 서버(HTTP·stdio 포함)만 추려 Doan 프로필에 기록할 `mcp_config.json` 문자열 생성.
   - `pickAntigravityTokenSource(candidates: { app: boolean; cli: boolean })`: App 경로와 CLI 경로 중 연결할 실제 토큰 파일 경로 선택 규칙.
2. `app/src/renderer/mcpConnectorsView.ts` (기존 순수 뷰 모델 확장)
   - `mcpConnectorsAvailable(authState)`: Claude Code, Codex, Antigravity 중 로그인된 프로바이더가 있는지 판정.
   - Antigravity 섹션의 상태(꺼짐, 켜짐+서버 있음, 켜짐+서버 없음, 설정 파일 파싱 불가, 실행 중 다음 턴 적용 안내) 파생 함수.

### 4. 포맷·규약·결정 영향

- **공유 JSON Schema (`schema/`)**: 변경 없음.
- **Canvas 규약 및 `doan check` (ARCHITECTURE §1)**: 변경 없음.
- **제품 결정 영향 (`docs/PRODUCT.md`)**:
  - §3 In scope 9: "Doan's servers never share a registration or token with the person's terminal setup" 및 "Only remote servers with the provider's OAuth sign-in... Antigravity cannot use the servers"에 Antigravity 옵트인 재사용 예외를 명시하는 업데이트 필요.
  - §5 item 0 'MCP Connectors': 카테고리 노출 조건에 Antigravity 추가 및 Antigravity 섹션(토글, 읽기 전용 목록, 로그아웃 시 동작) 규칙 추가.
- **아키텍처 결정 영향 (`docs/ARCHITECTURE.md`)**:
  - §7 'Fence': `AGENT_WRITES.antigravity`에 `antigravity-cli/mcp` (lazy-load 스키마 캐시)와 `antigravity-cli/mcp_oauth_tokens.json` 허용 여부 및 근거 기록.
  - §7 'MCP connectors': Antigravity 재사용 경로 매핑, 로그아웃/교체 시 비파괴 정리 규칙 기록.

### 5. 과거 포스트모템 교훈 반영

- **에이전트가 설정/토큰 자리에 디렉토리를 심는 문제 (`docs/postmortem/2026-11.md` 277~282줄)**:
  - fence 안의 Antigravity 턴이 프로필 내 파일 자리에 디렉토리를 만들 수 있으므로, 프로필의 `mcp_config.json` 및 `mcp_oauth_tokens.json` 링크를 정리·교체할 때 `existsSync`나 비재귀 `rmSync({ force: true })` 대신 안전한 제거(기존 `removePlaintextFile` / `lstatSync` 기반)를 사용한다.
- **Antigravity 로그아웃·교체 중 예외로 상태가 고착되는 문제 (`docs/postmortem/2026-11.md` 287줄)**:
  - Antigravity 로그아웃 시 MCP 링크 정리가 실패해도 로그아웃 자체를 막지 않고 `try/finally` 안에서 처리한다.
- **`McpService` 상태 변경 후 갱신 누락 (`docs/postmortem/2026-11.md` 1807~1811줄)**:
  - 토글 변경 및 페이지 진입 시 `McpService` 스냅샷이 실제 `~/.gemini/config/mcp_config.json`을 다시 읽고 `mcp-connectors:changed`를 브로드캐스트한다.
- **심링크 타깃 삭제·재생성 (`docs/postmortem/2026-12.md` 29줄)**:
  - 사용자가 Antigravity App에서 나중에 처음으로 OAuth MCP를 인증해 `mcp_oauth_tokens.json`이 뒤늦게 생길 수 있으므로, 매 Antigravity 턴 준비 시점에 실제 토큰 파일 존재 여부를 다시 확인해 링크를 갱신한다.

### 6. PoC 의존성 (구현 전 선행 검증 필수)

아래 두 항목은 아직 실제 실행으로 검증되지 않았으므로 `tasks.md`의 첫 번째 태스크로 배치한다.
1. **실제 Antigravity App OAuth 토큰 호환성**: Antigravity App에서 OAuth MCP 서버 1개(예: Notion 또는 Figma)를 인증해 생성된 `~/.gemini/antigravity/mcp_oauth_tokens.json`을 프로필의 `.gemini/antigravity-cli/mcp_oauth_tokens.json`으로 심링크했을 때, `agy acp`가 동일 포맷으로 토큰을 읽어 인증된 도구 호출에 성공하는지 확인.
2. **Seatbelt fence + ACP 권한 승인**: Doan의 Antigravity fence 안에서 실제 턴이 MCP 도구를 호출할 때 (a) 스키마 캐시(`antigravity-cli/mcp`) 및 토큰 갱신 쓰기가 fence에 막히지 않는지, (b) ACP `session/request_permission`으로 오는 MCP 도구 승인 요청이 Doan의 기존 `acpPermission` 카드로 정상 표시·승인되는지 확인.
