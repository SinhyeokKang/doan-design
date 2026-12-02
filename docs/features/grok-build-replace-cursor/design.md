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

## Task 0 실측 계약 (Grok Build stable `1.0.98`, macOS arm64)

- **인증·상태**. `grok models`는 연결된 상태에서 모델 목록에 앞서 `You are logged in with grok.com.`를 출력한다. 빈 프로필, 깨진 JSON, 만료·실패를 모사한 OIDC 파일은 모두 종료 코드 0과 `You are not authenticated.`를 반환한다. 연결 계정의 `user_id`, `team_id`, `email`, `first_name`, `last_name`은 `.grok/auth.json`의 issuer/client 범위 항목에 있다. 실제 갱신 성공과 네트워크 오류의 상태 분류는 미확인이다.
- **브라우저 로그인**. 빈 프로필의 `grok login`은 디바이스 코드 안내를 보냈고 `grok login --oauth`는 `http://127.0.0.1:<port>/callback`을 발급했다. 브라우저를 열지 못하게 한 관측에서 두 명령 모두 열기 실패를 기록했다. 보관된 격리 디바이스 로그인 기록에는 브라우저 열기 실패 없이 인증 완료가 남아 있다. 기본 전송 방식은 원격 설정에도 영향을 받으므로 Doan에서 로컬 콜백을 요청하려면 `--oauth`를 명시한다. 앱에서의 브라우저 실행과 콜백 완료는 Task 5 검증에 남겨 둔다. [공식 로그인 소스](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/codegen/xai-grok-login/src/flow.rs)
- **ACP 시작·저장**. `grok agent stdio`의 `initialize`는 `protocolVersion: 1`, `loadSession: true`, 이미지·내장 컨텍스트 지원 및 `cached_token`, `grok.com` 인증 방법을 반환한다. 저장된 인증으로 두 `authenticate` 요청이 성공했고 명시 인증 없이 `session/new`도 성공했다. `session/new`는 `sessionId`, `models`, `configOptions`, `_meta`를 반환했다. 턴의 `end_turn`과 Stop 후의 `cancelled`, `.grok/sessions/<cwd-key>/<session-id>/`의 `chat_history.jsonl`, `updates.jsonl`, `usage.json`을 확인했다. 새 프로세스의 `session/load`는 같은 세션의 대화 업데이트를 재생했고 `session/list`에도 같은 ID가 있었다.
- **모델·권한**. `configOptions`에는 `model`과 `reasoning_effort`가 있다. 계정에 나온 모델은 `grok-4.7` 하나였고 같은 값 재설정은 성공했다. `reasoning_effort`의 `xhigh`, `high`, `medium`, `low`는 모두 반영됐다. `session/set_config_option`의 `permission_mode`는 `-32602`를 반환했다. `session/set_mode`와 목록에 없는 `session/set_config_option`의 `mode` 모두 `plan`과 `default` 전환을 `current_mode_update`로 보고했다. `mode: "ask"`는 성공 응답만 반환했다. `acceptEdits`와 `bypassPermissions`는 양쪽 요청에서 `-32602`를 반환했다. 별도 모델과 두 권한의 다른 전환 경로는 미확인이다.
- **승인·질문·편집**. `session/request_permission`은 `sessionId`, `toolCall`, `options`를 보냈다. 명령에 `allow_once`로 답하면 명령이 실행됐다. 편집의 `tool_call`에는 `content[].type: "diff"`가 왔고, `reject_once` 뒤 파일은 그대로였으며 턴은 `cancelled`를 반환했다. 질문의 `_x.ai/ask_user_question`에는 `sessionId`, `toolCallId`, `mode`, `questions`가 왔다. `{ "outcome": "cancelled" }`로 답하면 질문을 건너뛰고 턴이 `end_turn`으로 끝났다.
- **Seatbelt**. 상속된 `fenceArgs("grok", …)` 정책으로 49바이트 HOME과 80바이트 표준 Doan 프로필 형태를 확인했다. 두 경로에서 버전·모델 목록과 ACP 생성·턴·재개, 위 모델·reasoning·mode 설정이 동작했다. 다른 userData 경로와 프로필 스킬에는 쓰기를 거부하고 세션 경로에는 허용했다. `session/new`가 프로필의 SessionStart hook과 `.grok/config.toml`, `.cursor/mcp.json`의 MCP 테스트 프로세스를 실행했다. 이 자식들의 다른 userData 경로 쓰기도 거부됐다. `--version`, `models`, `inspect --json`은 해당 테스트 프로세스를 실행하지 않았다. 테스트한 실행 파일 캐시 경로에서도 실행을 관측하지 못했다. `inspect --json`과 ACP가 모두 `.cursor` 스킬을 읽었다.
- **사용량**. 관측한 턴에는 표준 `usage_update`가 없었다. `_x.ai/session_notification`의 `params.update`에는 `response_completed`의 snake_case 사용량과 `turn_completed`의 camelCase 사용량이 왔다. `_x.ai/session/usage`는 `{ usage }`를, `grok usage <session-id>`는 `{ sessionId, updatedAt, session, turns }`를 반환했다. 계정 단위 `grok usage --json`은 종료 코드 1과 TUI 안내를 반환했다. 구독 한도 도달 시의 동작은 이 계정에서 관측하지 못했다.
- **연결 소스·스킬**. `additionalDirectories`를 생략한 Ask first 세션이 외부 절대 경로를 읽고 실제 내용을 반환했다. `session/new`에 `additionalDirectories`를 넣으면 `-32602`를 반환했다. `available_commands_update`는 `.grok/skills/doan/SKILL.md`와 `.agents/skills/`, `.cursor/skills/`의 테스트 스킬 경로를 보고했다. `/doan` 턴이 실제 `doan skill`을 호출했다. 외부 파일 쓰기와 다른 모드의 경로 접근은 미확인이다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:277` (vault 파일 경로에 `mkdir` 공격)**: Seatbelt 정책에서 에이전트가 vault/설정 파일 경로를 디렉터리로 만들지 못하도록 막고, 삭제·교체 시 안전 경로만 다룬다.
- **`docs/postmortem/2026-11.md:424-428` (fence 안에서 `session/set_config_option` 모델 변경 실패)**: Task 0 fence 프로브에서 기본 턴뿐 아니라 **모든 `configId`의 값 변경(모델·권한 모드)**을 반드시 실행한다.
- **`docs/postmortem/2026-11.md:432-436` (짧은 `HOME` 경로에서 worker 소켓 폴더 생성 실패)**: Task 0과 단위 테스트에서 짧은 `HOME` 경로와 표준 Doan 프로필 경로 양쪽 모두 `grok agent stdio` 기동을 확인한다.
- **`docs/postmortem/2026-11.md:580` (플랜 한도 도달 시 `end_turn` + 세션 미저장)**: 한도 도달 시 ACP 응답과 세션 저장 여부를 확인해 잘못된 `session_unavailable` 오분류를 막는다.
- **`docs/postmortem/2026-11.md:1101-1105` (`fencedEverywhere` 및 런타임 컴파일/패키지 캐시)**: `grok` 바이너리가 프로필 하위 캐시·훅·MCP 설정을 `--version`이나 목록 조회에서 실행하는지 decoy 프로브로 확인해 `fencedEverywhere` 포함 여부를 결정한다.
- **`docs/postmortem/2026-11.md:1705` (`HOME_STUB` 경로 실측)**: `providers.test.ts`에 `doan` 스텁 경로를 고정하고, Task 0 실제 턴에서 `doan` 스킬이 인식되는지 직접 확인한다.
