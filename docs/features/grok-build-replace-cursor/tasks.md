# Cursor ACP를 Grok Build TUI(`grok`)로 대체 — Tasks

> 각 태스크는 `/deliver` 또는 `/orchestrate` 배치 커밋 경계 기준이다. 라이브 PoC → 스키마/픽스처 → 순수 함수 → main(인증·fence·ACP·사용량·setup) → renderer(UI·로고) → 실앱 검증·문서 승격 순서로 진행한다.

## Task 0. `grok` CLI 설치 및 라이브 PoC
- `grok` CLI를 설치하고 격리된 임시 프로필(`GROK_HOME`/임시 `HOME`, outer Seatbelt fence, 종료 시 정리)에서 프로브(`.scratch/poc/grok-build-replace-cursor/probe.mjs`)를 실행한다:
  1. `grok --version`, `grok login` / 상태 / 로그아웃, 토큰 저장 위치와 계정 식별자 확인.
  2. `grok agent stdio` ACP 라이프사이클(`initialize`, `authenticate`, `session/new`, `session/load`, `session/prompt`, 모든 `configId`의 `session/set_config_option`, `session/cancel`, 권한 요청, 질문, `usage_update`) 실측 및 정규화된 픽스처 수집.
  3. 짧은 `HOME`과 표준 경로에서 Seatbelt outer fence 통과 여부 및 캐시/훅 decoy 프로브(`fencedEverywhere` 판정).
  4. 사용량 조회 경로 및 한도 도달 시 응답 확인.
  5. 실제 턴에서 `doan` 스킬 스텁 로드 경로 확인.
- PoC 결과를 `spec.md`·`design.md`·`tasks.md`에 확정 반영한다.
- **검증**: `node .scratch/poc/grok-build-replace-cursor/probe.mjs` 종료 코드 0 및 실측 기록·임시 프로필 정리 확인.

## Task 1. 공유 스키마·픽스처 및 프로바이더 타입 정리 (`/tdd` → 구현)
- 내부 프로바이더 ID를 `"cursor"`에서 `"grok"`으로 교체한다: `app/src/main/agentAuth/types.ts`, `schema/app-socket.v2.schema.json`, `schema/app-socket.v3.schema.json`, `schema/fixtures/**`, `cli/internal/cli/onboarding.go`, `cli/internal/cli/skill.md` 및 대화 ACP 픽스처(`acp-grok.json`) 갱신.
- 기존 저장된 Cursor 메타데이터·대화 이력의 비크래시 호환 파서 단위 테스트를 추가한다.
- **검증**: `go test ./...`, `npm --prefix app test -- metadata storeIndex`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): update provider schema, fixtures and legacy cursor compatibility`

## Task 2. 인증·프로필·Fence·설치·Agent setup 순수 함수 및 러너 (`/tdd` → 구현)
- `app/src/main/agentAuth/providers.ts`, `fence.ts`, `environment.ts`, `app/src/main/installCommand.ts`, `settings.ts`, `app/src/main/agentSetup/plan.ts`를 Grok Build(`grok`) 기준으로 교체하고 단위·Seatbelt 테스트(`providers.test.ts`, `fence.test.ts`, `fence.seatbelt.test.ts`, `installCommand.test.ts`, `plan.test.ts`)를 갱신한다.
- **검증**: `npm --prefix app test -- providers fence installCommand agentSetup` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): replace cursor auth, fence, install command and agent setup`

## Task 3. ACP 대화 런타임 및 사용량(Usage) 교체 (`/tdd` → 구현)
- `app/src/main/conversation/acpRunner.ts`, `acp.ts`, `prepare.ts`, `minimumVersions.ts`, `permissionMode.ts`, `providerCommands.ts`, `models.ts`에서 `cursor-agent` 전용 경로·우회(`acp-config.json`, `cursorWorkerDir` 등 PoC에서 불필요 확인분)를 제거하고 `grok agent stdio` 계약을 연결한다.
- `app/src/main/agentAuth/usageRead.ts`, `usageParse.ts`, `usageService.ts`에 PoC 확인 사용량 경로(또는 `not_supported`)를 연결한다.
- **검증**: `npm --prefix app test -- acp acpRunner prepare minimumVersions permissionMode providerCommands usage` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): wire grok agent stdio ACP runtime and usage reader`

## Task 4. Renderer UI·로고·문구 교체 및 테스트
- `app/src/renderer/agentAuthView.ts`, `sourcePresentation.ts`, `public/provider-logos/`, `SettingsAgents.tsx`, `Onboarding.tsx`, `HomeComposerView.tsx`, `ProjectSourceNotice.tsx` 및 관련 렌더러 테스트를 `Grok Build`로 갱신한다.
- **검증**: `npm --prefix app test -- agentAuthView SettingsAgents Onboarding HomeComposerView ProjectSourceNotice` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(grok): replace cursor branding and UI with Grok Build`

## Task 5. 격리 실앱 검증 및 전체 게이트 (`/runtime-test` → `/verify`)
- `app/runtime/` 격리 환경에서 실앱 프로브(`.scratch/runtime-test/grok-build-replace-cursor/probe.mjs`)로 First run·Settings > Agents·Home·캔버스 대화 패널·기존 Cursor 이력 열람을 확인한다.
- **검증**: `npm --prefix app run build`, `node .scratch/runtime-test/grok-build-replace-cursor/probe.mjs`, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md`(§2, §3 In scope 6·7·9, §5 item 0·1·3), `docs/ARCHITECTURE.md`(§7 전 영역), `docs/BACKLOG.md`(구 Cursor 미해결 항목 정리)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/grok-build-replace-cursor/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote grok-build-replace-cursor and remove feature docs`
