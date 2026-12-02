# Cursor ACP를 Grok Build TUI(`grok`)로 대체 — Tasks

> 각 태스크는 `/deliver` 또는 `/orchestrate` 배치 커밋 경계 기준이다. 라이브 PoC → 스키마/픽스처·임시 공존 타입 → main(인증·fence·설치·setup) → main(ACP·사용량) → renderer(UI·로고·`"cursor"` 제거) → 실앱 검증·문서 승격 순서로 진행한다.

## Task 0. `grok` CLI 설치 및 라이브 PoC
- `grok` CLI를 설치하고 격리된 임시 프로필(`GROK_HOME`/임시 `HOME`, outer Seatbelt fence, 종료 시 정리)에서 프로브(`.scratch/poc/grok-build-replace-cursor/probe.mjs`)를 실행한다:
  1. `grok --version`, 공식 설치 페이지 URL, `grok update` 유무, `grok login` 브라우저 자동 열기(`OPENS_OWN_BROWSER`) / `--device-auth` 필요 여부, 상태·로그아웃 명령, 토큰 저장 위치와 계정 식별자 확인.
  2. `grok agent stdio` ACP 라이프사이클(`initialize`, `authenticate`, `session/new`, `session/load`, `session/prompt`, 모든 `configId`의 `session/set_config_option`, `session/cancel`, 권한 요청, 질문 도구 유무, `usage_update`) 실측 및 정규화된 픽스처 수집.
  3. 짧은 `HOME`과 표준 경로에서 Seatbelt outer fence 통과 여부, 캐시·훅 decoy 프로브(`fencedEverywhere` 판정), `~/.cursor/` 읽기 여부 확인.
  4. 사용량 조회 경로 및 한도 도달 시 응답·세션 저장 형태 확인.
  5. 연결 소스(Linked source) 접근 동작 및 실제 턴에서 `doan` 스킬 스텁 로드 경로 확인.
- PoC 결과를 `spec.md`·`design.md`·`tasks.md`에 확정 반영한다(`--device-auth` UI가 필요하면 `/design-draft` 단계를 추가).
- **검증**: `node .scratch/poc/grok-build-replace-cursor/probe.mjs` 종료 코드 0, 실측 기록 및 임시 프로필 정리 확인.
- **실측 기록**. stable `1.0.98`의 ACP·CLI·도구 통합 프로브가 종료 코드 0을 반환했다. 관측 항목과 한계는 [spec.md](spec.md#task-0-관측-결과), [design.md](design.md#task-0-실측-계약-grok-build-stable-1098-macos-arm64)에 있다. 정규화한 실측 자료와 재실행 명령은 `.scratch/handoff-P0.md`에 적었다.
- **남은 검증**. 한 계정이 모델을 하나만 제공해 다른 모델로 전환하지 못했다. 앱의 브라우저 열기와 콜백 완료, 계정 사용량의 구조화된 반환값, 실제 구독 한도에 도달한 턴과 세션 저장, 실제 갱신에 따른 인증 상태 전이는 후속 실측이 필요하다. 프로브 종료 코드 0은 이러한 미확인 항목을 통과했다는 뜻이 아니다.

## Task 1. 공유 스키마·픽스처, `"grok"` 타입 추가 및 레거시 `"cursor"` 호환 파서 (`/tdd` → 구현)
- `app/src/main/agentAuth/types.ts`와 `app/src/formats/types.ts`에 `"grok"`을 추가(Task 4 완료 전까지 `"cursor"`와 임시 공존해 매 커밋 `typecheck` 통과)한다.
- `schema/app-socket.v2.schema.json`, `schema/app-socket.v3.schema.json`의 `provider` enum에서 `"cursor"`를 `"grok"`으로 인플레이스 교체하고 `schema/fixtures/**`, `cli/internal/cli/onboarding.go`, `cli/internal/cli/skill.md`, `app/src/main/agentAuth/fixtures/metadata-v1*.json`, `app/src/main/conversation/fixtures/{acp-grok.json,fake-acp-server.cjs,index-v2.json,index-v3.json,models-older.json}`을 갱신한다.
- 레거시 `"cursor"` 저장 데이터 호환 파서와 단위 테스트 추가:
  - `metadata.ts` / `storage.ts`: `accounts.cursor`·`signOutFailed: ["cursor"]` 및 `cleanup.json`의 `"cursor"` 항목만 정리(나머지 4개 연결 보존)하고 고아 `vault/cursor.bin`·`profiles/cursor/` 삭제.
  - `preferences.ts`: `newConversation.provider: "cursor"` 시 `Last used`(`null`) 폴백(파일 전체 `broken` 방지).
  - `store.ts` / `drafts.ts`: 과거 Cursor 대화(`owner.provider`, `session.runtime`) 및 Cursor에서 핸드오프받은 타 프로바이더 대화(`HandoffOrigin.provider: "cursor"`) 읽기 호환.
  - `uiState.test.ts`: 레거시 `"cursor"` 키 안전 드롭 회귀 확인.
- **검증**: `go test ./...`, `go vet ./...`, `npm --prefix app test -- validate workOthers metadata storage preferences storeIndex drafts uiState`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): update app-socket schemas, fixtures and legacy cursor compatibility`

## Task 2. 인증·프로필·Fence·설치·Agent setup (`/tdd` → 구현)
- `app/src/main/agentAuth/providers.ts` (`grokStatus` 4상태: `connected`/`disconnected`/`expired`/`failed`, `PROVIDER_AUTH.grok`), `fence.ts` (`AGENT_WRITES.grok`, `HOME_STORES`에서 `".grok"` 중복 제거 및 필요 시 `".cursor"` 추가), `environment.ts`, `app/src/main/onboarding/service.ts`, `app/src/main/installCommand.ts`, `settings.ts`, `app/src/main/agentSetup/{plan,notice,runner}.ts`를 Grok Build(`grok`) 기준으로 구현한다.
- 단위 및 Seatbelt 테스트(`providers.test.ts`, `fence.test.ts`, `fence.seatbelt.test.ts` — vault `mkdir` 방어·캐시/훅 decoy·짧은 `HOME` 포함, `environment.test.ts`, `installCommand.test.ts`, `settings.test.ts`, `agentSetup/{plan,notice,runner}.test.ts`)를 추가·갱신한다.
- **검증**: `npm --prefix app test -- providers fence environment installCommand settings agentSetup` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): wire grok auth, fence, install command and agent setup`

## Task 3. ACP 대화 런타임 및 사용량(Usage) (`/tdd` → 구현)
- `app/src/main/conversation/{acpRunner,acp,prepare,service,handshake,minimumVersions,permissionMode,providerCommands,models}.ts`와 `app/src/main/source.ts`에 `grok agent stdio` 계약을 연결하고, PoC에서 불필요함이 확인된 `cursor-agent` 전용 우회(`acp-config.json`, `cursorWorkerDir` 등)를 정리한다.
- `service.ts` / `prepare.ts`에 레거시 `"cursor"` 대화 전송·재개 조기 거부(`session_unavailable`) 방어선을 추가한다.
- `app/src/main/agentAuth/{usageRead,usageParse,usageService}.ts`에 PoC 확인 `grokUsage` (`UsageReading`) 또는 `not_supported` 경로를 연결한다.
- 엣지 케이스 테스트 추가: `grok` 미설치 / 최소 버전 미달 / `--version` 파싱 불가(`unknown`) 3상태(`sessions.test.ts`), 한도 도달(`end_turn` + 세션 미저장) 오분류 방지, 공용 차단 커맨드 카드, 질문 스킵, 레거시 `"cursor"` 재개 거부.
- **검증**: `npm --prefix app test -- acp acpRunner prepare sessions handshake source models permissionMode providerCommands runners service usage` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): wire grok agent stdio ACP runtime and usage reader`

## Task 4. Renderer UI·로고·레거시 배너 교체 및 `Provider`에서 `"cursor"` 제거
- `app/src/renderer/public/provider-logos/grok.svg` 추가(`README.md` 규격: 공식 출처·수집일·상표 고지, 24px bare glyph / 32px slot, 라이트 표면 대비, 외부 리소스·다크모드 스타일 금지) 및 `cursor.svg` 레거시 표시용 유지.
- `app/src/renderer/{agentAuthView,homeComposer,dockedRules,sourcePresentation,conversationDelete}.ts`와 `SettingsAgents.tsx`, `SettingsPage.tsx`(`LEADS.mcp`), `Onboarding.tsx`, `HomeComposerView.tsx`, `DockedComposer.tsx`(`sourceProviderNote` 및 레거시 `"cursor"` 정적 `doan-notice` 배너·복사/삭제 허용·인용 비활성화), `ConversationLine.tsx`, `ConversationStripView.tsx`, `ConversationThread.tsx`, `SettingsAbout.tsx`를 `Grok Build`(3번째 슬롯, 부제 `"xAI"`) 기준으로 갱신한다.
- `Provider` 유니온에서 `"cursor"`를 제거(레거시 대화 읽기 전용 타입만 유지)하고 구 `cursor-agent` dead code를 정리한다.
- **검증**: `npm --prefix app test -- agentAuthView homeComposer dockedRules sourcePresentation agentUsage AgentUsageButton SettingsAgents SettingsPage SettingsAbout Onboarding onboardingScene agentStep HomeComposerView DockedComposer ConversationThread permissionPicker` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): replace cursor UI and branding with Grok Build and drop cursor provider`

## Task 5. 격리 실앱 검증 및 전체 게이트 (`/runtime-test` → `/verify`)
- `app/runtime/` 격리 환경에서 실앱 프로브(`.scratch/runtime-test/grok-build-replace-cursor/probe.mjs`)로 First run·Settings > Agents·Settings > MCP Connectors·헤더 `AgentUsageButton`·Home·캔버스 대화 패널·과거 Cursor 대화 열람/삭제·기존 4개 프로바이더(Claude Code·Codex·Antigravity·Copilot) 정상 표시 및 선택 비회귀를 확인한다.
- **검증**: `npm --prefix app run build`, `node .scratch/runtime-test/grok-build-replace-cursor/probe.mjs` (종료 코드 0 및 격리 디렉터리 정리 확인), `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md`(§2, §3 In scope 6·7·9, §3 Agent conversation foundation contract L73·76·78·85, §5 item 0·1·3), `docs/ARCHITECTURE.md`(§7 전 영역), `docs/BACKLOG.md`(구 Cursor 미해결 항목 정리)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/grok-build-replace-cursor/` 디렉터리를 삭제하고 문서에 구 Cursor 규칙 잔여가 없는지 확인한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과, `git grep -n "cursor-agent" docs/` 잔여 없음 및 `git status` 확인.
- **커밋 경계**: `docs: promote grok-build-replace-cursor and remove feature docs`
