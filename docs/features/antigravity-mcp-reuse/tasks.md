# Antigravity MCP 설정 재사용 — 작업 순서

## 0. 선행 PoC (구현 전 필수)

- [x] **T0. 실제 Antigravity OAuth 토큰·ACP 턴·백그라운드 프로세스 프로브** (2026-12-01 완료, `agy` 1.5.20, `.scratch/antigravity-mcp-reuse/probe.mjs`)
  - 격리된 임시 `HOME`·`userData`·`DOAN_RUNTIME`과 Doan의 Antigravity Seatbelt fence로 실행해 3개 항목 모두 확정(실제 `~/.gemini/config/mcp_config.json`·`mcp_oauth_tokens.json` 무변경 확인):
    1. 실제 Figma OAuth 토큰 심링크 + `antigravity-cli/mcp` dirs 허용 상태에서 `agy acp` 턴이 스키마 캐시 기록, ACP `session/request_permission`(`MCP Tool whoami`), 도구 호출 성공까지 확인.
    2. 로컬 mock OAuth 서버로 만료 토큰 갱신 유발 시 `antigravity-cli/mcp_oauth_tokens.json`을 `AGENT_WRITES.antigravity.files`에 추가하지 않아도 심링크 유지 + 타깃 in-place 쓰기(`linkStillSymlink: true`, `targetInodeChanged: false`)로 갱신 성공 → `fence.ts`에는 `antigravity-cli/mcp`만 `dirs`에 추가 확정.
    3. 프로필 `mcp_config.json`에 `stdio` 서버가 있으면 `agy -p /usage`와 `agy acp` `authenticate` 모두 `stdio` 서버를 기동(`spawnedCount: 1`) → 모든 `agy` 프로세스에 적용되는 `fencedEverywhere` fence로 격리됨을 확인하고 T7 `ARCHITECTURE.md`에 기록.

--- (커밋 경계: PoC는 `.scratch/`에서만 실행, 커밋 없음) ---

## 1. 순수 함수 및 상태 모델 (`/tdd` → `/implement`)

- [ ] **T1. Antigravity `mcp_config.json` 파서·필터·토큰 소스 선택 순수 모듈**
  - `app/src/main/mcpConnectors/antigravityConfig.ts` + `app/src/main/mcpConnectors/antigravityConfig.test.ts`
  - 필수 테스트: UTF-8 BOM, `//`·`/* */` 주석(**문자열 내부 `https://` 보존**), trailing comma, `disabled: true` 제외, 모든 서버가 `disabled: true`인 경우 `empty`, `{"mcpServers":{}}`, `url`/`command` 누락 항목, 파일 누락·손상·디렉토리·`EACCES`, App vs CLI 토큰 경로 우선순위.
  - 검증: `npm --prefix app test -- antigravityConfig`
- [ ] **T2. 설정 저장 (`app/src/main/preferences.ts`) 및 렌더러 뷰 모델 (`app/src/renderer/mcpConnectorsView.ts`) 확장**
  - `app/src/main/preferences.ts` + `preferences.test.ts`: `antigravityReuseMcp` 불리언 읽기/쓰기, 비불리언 값 거부, `newer` 쓰기 거부 및 `broken` 백업 후 쓰기 허용.
  - `app/src/renderer/mcpConnectorsView.ts` + `mcpConnectorsView.test.ts`: `mcpAvailable`, `MCP_HIDDEN_ANNOUNCEMENT`, `runningNoticeText`, Antigravity 섹션 상태(`off`/`ready`/`missing`/`empty`/`invalid`/`readiness` 불가/`newer`/저장 실패), 공식 호스트(`mcp.notion.com`·`mcp.atlassian.com`·`mcp.figma.com`) 기반 로고 매칭 및 폴백.
  - 검증: `npm --prefix app test -- preferences mcpConnectorsView rendererImports`

--- (커밋 경계: `feat(mcp): parse Antigravity MCP config and reuse view state`) ---

## 2. Main 프로세스 I/O, Fence, 프로필 동기화, IPC

- [ ] **T3. Antigravity 프로필 MCP 동기화, `providers.ts` 레이스 방지 및 fence 규칙 반영**
  - 프로필 `.gemini/config/mcp_config.json` 기록 및 `.gemini/antigravity-cli/mcp_oauth_tokens.json` 심링크/해제 구현(`readRegularFileSync`, `realHomeDirectory()` 주입, 부모 경로·`userData` 바깥 검증).
  - 포스트모템 회귀 테스트: 프로필 파일 자리에 **내용이 들어 있는 디렉토리**가 심어진 경우 fence 밖 rename 후 안전 제거, 토큰 파일 지연 생성·삭제(dangling)·CLI→App 우선순위 전환 시 재동기화.
  - `app/src/main/agentAuth/providers.ts`의 `.gemini/config/mcp_config.json`을 기존 파일 미존재 시에만 생성하도록 조정.
  - `app/src/main/agentAuth/fence.ts`의 `AGENT_WRITES.antigravity.dirs`에 `antigravity-cli/mcp`만 추가(`mcp_oauth_tokens.json`은 T0 결과대로 `files`에 추가하지 않음), `fence.test.ts`·`fence.seatbelt.test.ts`에 `.gemini/config/mcp_config.json` 및 `.gemini/antigravity-cli/mcp_oauth_tokens.json` 심링크 자체 쓰기 차단과 `antigravity-cli/mcp` 허용 검증 추가.
  - 검증: `npm --prefix app test -- antigravityConfig fence providers`
- [ ] **T4. `McpService`, `index.ts`, `prepare.ts`/`acpRunner.ts` 연결 및 IPC 노출**
  - `app/src/main/index.ts`: `createPreferencesStore`를 `McpService`보다 먼저 생성하고, `mcp?.authChanged` 호출에 `"antigravity"` 포함.
  - `app/src/main/mcpConnectors/service.ts`·`ipc.ts`·`app/src/main/senderAllowed.ts`: Antigravity 재사용 스냅샷, 토글 변경 IPC 채널, `logoutForAuth` 내 `provider === "antigravity"` 분기(로그아웃·완료된 교체 시 프로필 정리 + 토글 초기화, 오류 시 `try/finally`로 로그아웃 비차단, 취소된 교체는 유지).
  - `app/src/main/conversation/prepare.ts`·`acpRunner.ts`: 매 Antigravity 턴 시작 시 프로필 동기화, 실행 중 턴이 있을 때 토글 OFF 시 다음 턴까지 기존 링크 유지.
  - 회귀 테스트: `mcp-connectors.json` `broken`/`newer` 시 Antigravity 토글 독립 동작, 토글 변경·페이지 진입 시 재읽기 및 `mcp-connectors:changed` 브로드캐스트, 턴 실행 중 로그아웃·교체·토글 변경.
  - 검증: `npm --prefix app test -- mcpConnectors senderAllowed manager acpRunner`

--- (커밋 경계: `feat(mcp): sync Antigravity user MCP config into Doan profile`) ---

## 3. UI (`Settings > MCP Connectors`)

- [ ] **T5. Settings 카테고리 노출 조건 및 Antigravity 섹션 UI 구현**
  - `app/src/renderer/App.tsx`, `app/src/renderer/settingsSections.ts`, `app/src/renderer/SettingsPage.tsx`: Antigravity 로그인 시 카테고리 노출, 모두 로그아웃 시 `Agents` 전환·단일 라이브 리전 안내, `LEADS.mcp` 문구 갱신, Antigravity 단독 로그인 시 `Add server by URL` 숨김.
  - `app/src/renderer/SettingsMcpConnectors.tsx`: Antigravity 섹션(opt-in 스위치, 토글 OFF 시 목록 숨김, ON 시 읽기 전용 목록 및 `missing`/`empty`/`invalid` 안내, `readiness.ready === false` 헤더 사유 + `Open Agents settings`, `preferences` `newer`/저장 실패 `Retry`, 실행 중 턴 안내 `.doan-preference-row-extra`, 포커스 복구, 단일 `.ob-live` + `live={false}`, `.selectable` 범위).
  - 검증: `npm --prefix app test -- SettingsMcpConnectors SettingsPage`

--- (커밋 경계: `feat(ui): add Antigravity MCP reuse toggle in Settings`) ---

## 4. 통합 검증 및 문서 승격

- [ ] **T6. 정적·유닛·빌드 게이트 및 실앱 프로브**
  - 공유 정적·유닛·빌드 게이트 실행 및 격리된 실앱(`/runtime-test`)에서 Settings > MCP Connectors Antigravity 섹션 토글·목록·상태 전환 확인.
  - 검증: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 실앱 프로브 스크린샷 확인.
- [ ] **T7. 결정 문서 승격 및 피처 디렉토리 삭제**
  - 결론을 영어 현재 규칙으로 `docs/PRODUCT.md`(§3 In scope 9, §3 `MCP tools`, §5 item 0 `Settings page`·`MCP Connectors`·`Settings storage`), `docs/ARCHITECTURE.md`(§7 `Fence`, §7 `MCP connectors`, §7 `Preferences`), `docs/BACKLOG.md`(Antigravity 항목 갱신)에 반영하고 `docs/features/antigravity-mcp-reuse/` 삭제.
  - 검증: `git status`에 `docs/features/antigravity-mcp-reuse/` 미존재 및 `node .agents/skills/verify/scripts/verify.mjs` 통과.

--- (커밋 경계: `docs: promote Antigravity MCP reuse rules`) ---
