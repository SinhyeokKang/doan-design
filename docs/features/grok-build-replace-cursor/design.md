# Cursor ACP를 Grok Build TUI(`grok`)로 대체 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript — main + preload + renderer)**
  - **인증·프로필·Fence·저장소**: `app/src/main/agentAuth/types.ts`, `providers.ts`, `metadata.ts`, `storage.ts`, `fence.ts`, `environment.ts`, `usageRead.ts`, `usageParse.ts`, `usageService.ts`, `app/src/main/preferences.ts`, `app/src/main/onboarding/service.ts`
  - **대화 런타임 (ACP)·저장소**: `app/src/main/conversation/acpRunner.ts`, `acp.ts`, `prepare.ts`, `service.ts`, `store.ts`, `drafts.ts`, `handshake.ts`, `minimumVersions.ts`, `permissionMode.ts`, `providerCommands.ts`, `models.ts`, `app/src/main/source.ts`, `app/src/main/conversation/fixtures/acp-grok.json` (구 `acp-cursor.json` 대체)
  - **설치·Agent setup·링크**: `app/src/main/installCommand.ts`, `app/src/main/settings.ts`, `app/src/main/agentSetup/plan.ts`, `notice.ts`, `runner.ts`
  - **UI·로고·문구**: `app/src/renderer/agentAuthView.ts`, `homeComposer.ts` (`providerLogo` 중복 맵), `dockedRules.ts` (Cursor 전용 `rate_limited` 문구 및 레거시 설정 링크 차단), `sourcePresentation.ts`, `app/src/renderer/public/provider-logos/` (`grok.svg` 추가 + `cursor.svg` 레거시 표시용 유지), `SettingsAgents.tsx`, `SettingsPage.tsx` (`LEADS.mcp`), `Onboarding.tsx`, `HomeComposerView.tsx`, `DockedComposer.tsx` (`sourceProviderNote` 및 레거시 정적 배너), `ConversationLine.tsx`, `ConversationStripView.tsx`, `ConversationThread.tsx`, `conversationDelete.ts`, `SettingsAbout.tsx`
- **CLI (Go) · 공유 스키마**
  - `app/src/formats/types.ts`, `schema/app-socket.v2.schema.json`, `schema/app-socket.v3.schema.json`, `schema/fixtures/**`, `cli/internal/cli/onboarding.go`, `cli/internal/cli/skill.md`.
  - **`v2`·`v3` 인플레이스 교체**: `provider` enum의 `"cursor"`를 `"grok"`으로 교체하고 TS·Go 양쪽 픽스처를 동기화한다(앱 실행 시 Agent setup이 설치 CLI를 함께 갱신하므로 일시적 구 CLI 불일치를 감수한다).

## 레거시 `"cursor"` 저장 데이터 및 타입 전환 설계
- **커밋 경계별 `Provider` 타입 전환**: Task 1에서 `Provider`에 `"grok"`을 먼저 추가(임시 공존)하고, Task 2~4에서 구현과 UI를 `"grok"`으로 옮긴 뒤, Task 4 끝에서 `Provider`에서 `"cursor"`를 제거한다. 이렇게 하면 매 커밋 경계마다 `typecheck`가 통과한다.
- **읽기 전용 레거시 호환**:
  - `metadata.ts` / `storage.ts`: `metadata.json`의 `accounts.cursor`·`signOutFailed: ["cursor"]`와 `cleanup.json`의 `"cursor"` 항목을 무시·정리하고(나머지 4개 프로바이더 연결 유지), 고아 `agent-auth/vault/cursor.bin`과 `agent-auth/profiles/cursor/`를 삭제한다.
  - `preferences.ts`: 파일 읽기(`exact === false`) 시 `newConversation.provider === "cursor"`면 파일 전체를 `broken`으로 거부하지 않고 `newConversation: null`(`Last used`)로 폴백한다.
  - `store.ts` / `drafts.ts`: 대화 메타데이터(`owner.provider`, `session.runtime`)와 핸드오프 출처(`HandoffOrigin.provider`)는 `Provider | "cursor"`(레거시 읽기 타입)를 허용해 과거 Cursor 대화와 Cursor에서 핸드오프받은 타 프로바이더 대화가 모두 크래시 없이 열리도록 한다.
  - `service.ts` / `prepare.ts`: 레거시 `"cursor"` 대화로 전송·재개가 들어오면 `PROVIDER_AUTH[provider]` 접근 전에 즉시 거부(`session_unavailable`)한다.
  - 렌더러(`DockedComposer.tsx`, `ConversationLine.tsx`, `ConversationThread.tsx`, `conversationDelete.ts`, `homeComposer.ts`): 레거시 `"cursor"` 대화는 `"Cursor"` 라벨 + `cursor.svg`로 표시하고, 컴포저는 `canvasGone`과 동일한 정적 `doan-notice` 배너로 대체하며 삭제·복사는 허용, 인용(`onQuote`)은 비활성화한다.

## 순수 함수 분리 대상 (`/tdd` 진입점)
- **신규 순수 함수**:
  1. `grokStatus(run: StatusRun)` (`app/src/main/agentAuth/providers.ts`): `grok` 상태 출력을 `connected` / `disconnected` / `expired` / `failed` 및 `AccountIdentity`로 파싱.
  2. `grokUsage(response, readAt): UsageReading` (`app/src/main/agentAuth/usageParse.ts`, Task 0에서 사용량 경로 확인 시): 사용량 응답을 `UsageReading`으로 변환.
  3. 레거시 `"cursor"` 호환 파서(`app/src/main/agentAuth/metadata.ts`, `storage.ts`, `app/src/main/preferences.ts`, `app/src/main/conversation/store.ts`, `drafts.ts`).
- **기존 순수 함수 테이블 갱신**:
  4. `fenceArgs("grok", paths)` (`app/src/main/agentAuth/fence.ts`): `AGENT_WRITES.grok` 추가 및 `HOME_STORES`에서 자기 폴더(`".grok"`) 중복 deny 제거(Task 0에서 `grok`이 `~/.cursor/`를 읽는 것으로 확인되면 `".cursor"` 추가).
  5. `installChoice` (`app/src/main/installCommand.ts`): `COMMANDS.grok` 갱신(`curl -fsSL https://x.ai/cli/install.sh | bash`, `grok update`).
  6. `plannedTargets` / `plan` / `decide` (`app/src/main/agentSetup/plan.ts`, 필요 시 `notice.ts`·`runner.ts:241`): Task 0에서 `~/.agents/skills/doan`을 읽으면 `agents-skill` 배열 교체만으로 끝나며, `~/.grok/skills/doan`을 읽으면 `ProviderDir`/`SetupTarget`/`providerDirs`를 함께 갱신한다.

## 포맷 변경
- `schema/app-socket.v2.schema.json`과 `schema/app-socket.v3.schema.json`의 `provider` enum에서 `"cursor"`를 `"grok"`으로 인플레이스 교체하고 `schema/fixtures/**`를 갱신한다(`v` 버전 유지, TS `validate.test.ts`와 Go `go test ./...` 동시 통과).

## 컨벤션 영향
- `docs/ARCHITECTURE.md` §1 캔버스 컨벤션·`doan check` 규칙 변경 없음.
- `cli/internal/cli/skill.md` 및 `onboarding.go`의 프로바이더 안내 문구만 갱신한다.
- **`/design-draft` 분기**: 브라우저 직접 로그인과 기존 `doan-notice` 패턴만 재사용하면 `/design-draft`는 불필요하다. Task 0에서 `--device-auth` 디바이스 코드 표시·복사 UI가 필요해지면 해당 화면만 `/design-draft` 대상으로 분기한다.

## 결정 영향
- **`docs/PRODUCT.md` (§2, §3 In scope 6·7·9, §3 Agent conversation foundation contract L73·76·78·85, §5 item 0·1·3)**: 5개 프로바이더 슬롯 중 3번째 Cursor를 Grok Build로 교체하고, Cursor 특화 규칙(브라우저 오픈, 사용량, 연결 소스, 질문 스킵, 한도, MCP 안내 문구, 공용 차단 카드)을 Grok Build 기준으로 승격한다.
- **`docs/ARCHITECTURE.md` §7 ('Agent authentication', 'Agent usage', 'Agent setup', 'Agent conversation runtime and IPC', 'Versions')**: `grok` CLI, `grok agent stdio`, 프로필/vault/fence 규칙, 최소 버전, 사용량 경로를 현재 규칙으로 교체한다.
- **보안·Fence 경계**:
  - `grok` 프로필은 outer userData fence 안에 가두고, `GROK_HOME` 또는 전용 `HOME`으로 사용자 터미널 `~/.grok/`와 완전 분리한다.
  - `grok` 런타임이 프로필 안 캐시/코드를 로드하는지 decoy 프로브로 확인해 필요 시 `fencedEverywhere`에 포함한다.

## PoC 의존성 (Task 0으로 먼저 검증 — 필수)
- `grok` CLI가 현재 머신에 설치돼 있지 않고 모든 런타임 계약이 미검증 상태다. Task 0에서 격리된 임시 프로필로 아래를 실측한 뒤 `spec.md`·`design.md`·`tasks.md`를 확정한다:
  1. `grok --version` 형식, 공식 설치 페이지 URL, `grok update` 유무 및 `MINIMUM_VERSIONS` 기준값.
  2. `grok login`의 브라우저 자동 열기 여부(`OPENS_OWN_BROWSER`), `--device-auth` 필요 여부, `grok logout`·상태 확인 명령, 토큰 저장 경로(파일 vs 키체인), `GROK_HOME` 지원 여부.
  3. `grok agent stdio` ACP 전체 라이프사이클(`initialize`, `authenticate`, `session/new`, `session/load`, `session/prompt`, 모든 `configId`의 `session/set_config_option`, `session/cancel`, 권한 요청, 질문 도구 유무, `usage_update`, 세션 파일 경로).
  4. Seatbelt outer fence 내부 실행(`--version`, 목록 조회, 모델 변경, 권한 모드 전환, 짧은 `HOME` 경로, 런타임 캐시/훅 decoy 프로브, `~/.cursor/` 읽기 여부).
  5. 사용량 조회 경로 및 한도 도달 시 응답·세션 저장 형태.
  6. 연결 소스(Linked source) 접근 동작 및 실제 턴에서 `doan` 스킬 스텁 로드 경로.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:277` (vault 파일 경로에 `mkdir` 공격)**: Seatbelt 정책에서 에이전트가 vault/설정 파일 경로를 디렉터리로 만들지 못하도록 막고, 삭제·교체 시 안전 경로만 다룬다.
- **`docs/postmortem/2026-11.md:424-428` (fence 안에서 `session/set_config_option` 모델 변경 실패)**: Task 0 fence 프로브에서 기본 턴뿐 아니라 **모든 `configId`의 값 변경(모델·권한 모드)**을 반드시 실행한다.
- **`docs/postmortem/2026-11.md:432-436` (짧은 `HOME` 경로에서 worker 소켓 폴더 생성 실패)**: Task 0과 단위 테스트에서 짧은 `HOME` 경로와 표준 Doan 프로필 경로 양쪽 모두 `grok agent stdio` 기동을 확인한다.
- **`docs/postmortem/2026-11.md:580` (플랜 한도 도달 시 `end_turn` + 세션 미저장)**: 한도 도달 시 ACP 응답과 세션 저장 여부를 확인해 잘못된 `session_unavailable` 오분류를 막는다.
- **`docs/postmortem/2026-11.md:1101-1105` (`fencedEverywhere` 및 런타임 컴파일/패키지 캐시)**: `grok` 바이너리가 프로필 하위 캐시·훅·MCP 설정을 `--version`이나 목록 조회에서 실행하는지 decoy 프로브로 확인해 `fencedEverywhere` 포함 여부를 결정한다.
- **`docs/postmortem/2026-11.md:1705` (`HOME_STUB` 경로 실측)**: `providers.test.ts`에 `doan` 스텁 경로를 고정하고, Task 0 실제 턴에서 `doan` 스킬이 인식되는지 직접 확인한다.
