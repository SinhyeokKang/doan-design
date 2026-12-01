# Antigravity MCP 설정 재사용 — 오케스트레이션 계획

- **원본 문서**: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- **시작 해시**: `5a614f740` (T0 PoC 완료 및 기록 반영 상태)
- **통합 브랜치**: `feat/antigravity-mcp-reuse` (이미 체크아웃됨, 브랜치 생성·전환 금지)
- **모델 교차 허용 범위**: 사용자 명시 승인 — Codex 워커는 `gpt-6.2-sol` (`low`/`medium`/`high`, Astra·`xhigh`/`max` 금지), Antigravity 워커는 `gemini-4-hydrogen-low|medium|high` 또는 `gemini-4-neon-medium`만 허용(Neon `high`/`xhigh` 금지).

## 결정 로그

1. **T0 PoC 결과 반영** — 확정 (`design.md` §7, `tasks.md` T0): `fence.ts`의 `AGENT_WRITES.antigravity.dirs`에 `antigravity-cli/mcp`만 추가하고 `mcp_oauth_tokens.json`은 `files`에 추가하지 않는다. 백그라운드 `agy` 프로세스의 `stdio` 서버 기동은 `fencedEverywhere("antigravity")`로 격리됨을 T7 `ARCHITECTURE.md`에 기록한다.
2. **UI 드래프트 확정** — 확정 (`design.md` §4): `.doan/canvases/antigravity-mcp-reuse.html` (`with-other-agents`, `antigravity-only`, `config-states`, `unavailable-and-errors`) 기준으로 T5 구현 후 `/design-sync`를 수행한다.
3. **B1·B2 병렬 실행용 공용 DTO 계약** — 지휘자 판단 (`tasks.md` T1·T2 파일 무겹침): B1(`antigravityConfig.ts`)과 B2(`preferences.ts`, `mcpConnectorsView.ts`)를 병렬로 실행하기 위해 아래 타입 형태를 공통 계약으로 고정한다. T4(`service.ts`)에서 `McpSnapshot`에 동일 형태의 `antigravity` 필드를 연결한다.
   - `AntigravityMcpConfigState = "ok" | "missing" | "empty" | "invalid"`
   - `AntigravityMcpTransport = "http" | "stdio"`
   - `AntigravityMcpServerInfo = { name: string; transport: AntigravityMcpTransport; target: string }`
   - `AntigravityMcpSnapshot = { enabled: boolean; configState: AntigravityMcpConfigState | null; servers: AntigravityMcpServerInfo[]; configPath: string }`

## 배치 표

| 배치 | tasks.md 항목 | 파일 소유권 | 선행 배치 | 모델·노력 및 사유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| **B1** | T1 | `app/src/main/mcpConnectors/antigravityConfig.ts`, `antigravityConfig.test.ts` | 없음 | `codex` `gpt-6.2-sol` `medium` — 사양이 명확한 순수 JSONC 파서·필터·토큰 경로 선택 모듈 | `npm --prefix app test -- antigravityConfig` + `typecheck` | 완료 (`459758744`, 🔴0·🟡1→B3) |
| **B2** | T2 | `app/src/main/preferences.ts`, `preferences.test.ts`, `app/src/renderer/mcpConnectorsView.ts`, `mcpConnectorsView.test.ts` | 없음 | `codex` `gpt-6.2-sol` `medium` — 설정 필드 추가와 순수 뷰 모델 파생 로직 | `npm --prefix app test -- preferences mcpConnectorsView rendererImports` + `typecheck` | 완료 (`2c870a048`, 🔴0·🟡3→B4/B5) |
| **B3** | T3 | `app/src/main/mcpConnectors/antigravityConfig.ts`, `antigravityConfig.test.ts`, `app/src/main/agentAuth/providers.ts`, `providers.test.ts`, `app/src/main/agentAuth/fence.ts`, `fence.test.ts`, `fence.seatbelt.test.ts` | B1 | `codex` `gpt-6.2-sol` `high` (Neon 5h 한도 도달 후 인계) — Seatbelt fence 경계, 심링크·부모 경로 검증, 포스트모템 디렉토리 안전 제거 | `npm --prefix app test -- antigravityConfig fence providers` + `typecheck` | 완료 (`a59e2e0dc`, 2차 수정 후 🔴0·🟡0) |
| **B4** | T4 | `app/src/main/index.ts`, `app/src/main/mcpConnectors/service.ts`, `service.test.ts`, `ipc.ts`, `ipc.test.ts`, `app/src/main/senderAllowed.ts`, `app/src/main/conversation/prepare.ts`, `acpRunner.ts`, `app/src/preload/index.ts`, `app/src/preload/index.d.ts` 및 관련 테스트 | B1, B2, B3 | `codex` `gpt-6.2-sol` `high` — `McpService`·`AuthManager`·`prepare.ts`·`acpRunner.ts` 수명주기, 실행 중 턴 보호, 로그아웃·교체 격리 | `npm --prefix app test -- mcpConnectors senderAllowed manager acpRunner` + `typecheck` | 완료 (`7787cc3ce`, 1차 수정 후 🔴0) |
| **B5** | T5 | `app/src/renderer/App.tsx`, `settingsSections.ts`, `SettingsPage.tsx`, `SettingsMcpConnectors.tsx`, 관련 CSS 및 테스트 | B2, B4 | `codex` `gpt-6.2-sol` `high` — 다수 렌더러 파일 수정, 접근성(단일 라이브 리전·포커스 복구·`.selectable`), 드래프트 기준 UI 구현 | `npm --prefix app test -- SettingsMcpConnectors SettingsPage App.settings` + `typecheck` | 완료 (`ff400eafd`, 🔴0·🟡2→B5-sync) |
| **B5-sync** | T5 (`/design-sync`) | `app/src/renderer/SettingsMcpConnectors.tsx`, 관련 CSS·테스트, `docs/design/*.md`, `docs/DESIGN.md` | B5 | `antigravity` `gemini-4-neon-medium` — 실앱 Playwright `_electron` computed style·CDP AXTree 대조 및 미세 조정 | `.scratch/design-sync/antigravity-mcp-reuse/measure.mjs` 0-mismatch + `npm --prefix app test` | 진행 중 |
| **B6** | T6 | 통합 HEAD 검증(코드 수정 없음) | B5-sync | 지휘자 직접 실행 (결함 시 담당 워커 회송) | `node .agents/skills/verify/scripts/verify.mjs` + `/runtime-test` 실앱 프로브 | 대기 |
| **B7** | T7 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/BACKLOG.md`, `docs/features/antigravity-mcp-reuse/` 삭제 | B6 | 지휘자 직접 실행 | `git status` 확인 + `node .agents/skills/verify/scripts/verify.mjs` | 대기 |

## 파일 겹침 및 병렬·직렬 순서

1. **Wave 1 (병렬)**: B1(T1) ∥ B2(T2) — 파일 소유권 겹침 없음. 완료 후 각각 독립 리뷰 워커(`/code-review`) 검수 → 통합.
2. **Wave 2 (직렬)**: B3(T3) — B1의 `antigravityConfig.ts`를 확장하므로 B1 통합 후 실행. 리뷰 → 통합.
3. **Wave 3 (직렬)**: B4(T4) — B1·B2·B3 산출물을 `McpService`·IPC·preload·`prepare.ts`·`acpRunner.ts`에 연결. 리뷰 → 통합.
4. **Wave 4 (직렬)**: B5(T5) → 리뷰 → 통합 → B5-sync(`/design-sync`) → 리뷰 → 통합.
5. **Wave 5 (직렬)**: B6(T6 정적·유닛·빌드 게이트 + `/runtime-test`) → B7(T7 문서 승격·피처 디렉토리 삭제·최종 게이트·푸시·PR 오픈).

## 체크박스 매핑 확인

- `tasks.md` T0: 선행 완료 (`5a614f740`)
- `tasks.md` T1 → B1
- `tasks.md` T2 → B2
- `tasks.md` T3 → B3
- `tasks.md` T4 → B4
- `tasks.md` T5 → B5 + B5-sync
- `tasks.md` T6 → B6
- `tasks.md` T7 → B7
- 담당 없는 항목: 0개.
