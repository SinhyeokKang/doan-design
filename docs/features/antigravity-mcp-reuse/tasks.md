# Antigravity MCP 설정 재사용 — 작업 순서

## 0. 선행 PoC (구현 전 필수)

- [ ] **T0. 실제 Antigravity App OAuth 토큰 및 ACP 턴 프로브**
  - Antigravity App에서 OAuth 원격 MCP 서버 1개를 인증해 `~/.gemini/antigravity/mcp_oauth_tokens.json`을 만든 뒤, 격리된 임시 프로필(`.gemini/antigravity-cli/mcp_oauth_tokens.json` 심링크 + `mcp_config.json`)과 Doan의 Antigravity Seatbelt fence로 `agy acp` 실제 턴을 실행해 도구 호출·권한 승인 요청·토큰 갱신 동작을 확인한다.
  - 검증: 격리된 프로브 스크립트에서 MCP 도구 호출 응답 및 ACP `permission.request` 수신 확인, 실제 `~/.gemini/config/mcp_config.json` 무변경 확인.

--- (커밋 경계: PoC는 `.scratch/`에서만 실행, 커밋 없음) ---

## 1. 순수 함수 및 상태 모델 (`/tdd` → `/implement`)

- [ ] **T1. Antigravity `mcp_config.json` 파서·필터·토큰 소스 선택 순수 모듈**
  - `app/src/main/mcpConnectors/antigravityConfig.ts` + `antigravityConfig.test.ts`
  - BOM, `//`/`/* */` 주석, trailing comma, `disabled: true`, `http`/`stdio` 항목, 빈/누락/손상 파일, App vs CLI 토큰 경로 우선순위를 테스트로 고정.
  - 검증: `npm --prefix app test -- antigravityConfig`
- [ ] **T2. 설정 저장 (`preferences.ts`) 및 렌더러 뷰 모델 (`mcpConnectorsView.ts`) 확장**
  - `antigravityReuseMcp` 불리언 설정 읽기/쓰기 및 `mcpConnectorsAvailable`·Antigravity 섹션 뷰 상태 파생 함수와 단위 테스트 추가.
  - 검증: `npm --prefix app test -- preferences mcpConnectorsView`

--- (커밋 경계: `feat(mcp): parse Antigravity MCP config and reuse view state`) ---

## 2. Main 프로세스 I/O, Fence, 프로필 동기화, IPC

- [ ] **T3. Antigravity 프로필 MCP 동기화 및 fence 규칙 반영**
  - 토글 켜짐 시 프로필의 `.gemini/config/mcp_config.json` 기록 및 `.gemini/antigravity-cli/mcp_oauth_tokens.json` 심링크(또는 해제) 구현; 파일 자리에 디렉토리가 심어진 경우 안전 제거.
  - `app/src/main/agentAuth/fence.ts`의 `AGENT_WRITES.antigravity`에 필요한 경로(`antigravity-cli/mcp`, `antigravity-cli/mcp_oauth_tokens.json`) 반영 및 `fence.test.ts` 보강.
  - `app/src/main/agentAuth/providers.ts`의 기본 빈 `mcp_config.json` 초기화가 활성화된 재사용 설정을 덮어쓰지 않도록 조정.
  - 검증: `npm --prefix app test -- fence providers`
- [ ] **T4. `McpService`, `AuthManager`, `acpRunner` 연결 및 IPC 노출**
  - `McpService` 스냅샷에 Antigravity 재사용 상태(토글, 읽힌 서버 목록, 파일 상태) 추가, 토글 변경 IPC 채널 등록(`senderAllowed.ts` 포함).
  - Antigravity 턴 준비 시 최신 사용자 설정·토큰 링크 재동기화, 로그아웃·교체 시 프로필 링크만 정리하고 토글 초기화(실제 사용자 파일 비파괴).
  - 검증: `npm --prefix app test -- mcpConnectors authWiring`

--- (커밋 경계: `feat(mcp): sync Antigravity user MCP config into Doan profile`) ---

## 3. UI (`Settings > MCP Connectors`)

- [ ] **T5. Settings 카테고리 노출 조건 및 Antigravity 섹션 UI 구현**
  - Antigravity 로그인 시 `Settings > MCP Connectors` 카테고리 노출 및 로그아웃 시 `Agents` 전환·라이브 리전 안내 반영.
  - `app/src/renderer/SettingsMcpConnectors.tsx`에 Antigravity 섹션(opt-in 스위치, 읽기 전용 서버 목록, 빈/오류 안내, 실행 중 턴 다음 턴 적용 안내) 구현 및 컴포넌트 테스트 추가.
  - 검증: `npm --prefix app test -- SettingsMcpConnectors`

--- (커밋 경계: `feat(ui): add Antigravity MCP reuse toggle in Settings`) ---

## 4. 통합 검증 및 문서 승격

- [ ] **T6. 정적·유닛·빌드 게이트 및 실앱 프로브**
  - `node .agents/skills/verify/scripts/verify.mjs` 실행 및 격리된 실앱(`/runtime-test`)에서 Settings > MCP Connectors Antigravity 섹션 토글·목록 표시 확인.
  - 검증: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 실앱 스크린샷 확인.
- [ ] **T7. 결정 문서 승격 및 피처 디렉토리 삭제**
  - 결론을 영어 현재 규칙으로 `docs/PRODUCT.md` (§3 In scope 9, §5 item 0 'MCP Connectors'), `docs/ARCHITECTURE.md` (§7 'Fence', §7 'MCP connectors'), `docs/BACKLOG.md`(Antigravity 항목 갱신)에 반영하고 `docs/features/antigravity-mcp-reuse/` 삭제.
  - 검증: `git status`에 `docs/features/antigravity-mcp-reuse/` 미존재 및 `node .agents/skills/verify/scripts/verify.mjs` 통과.

--- (커밋 경계: `docs: promote Antigravity MCP reuse rules`) ---
