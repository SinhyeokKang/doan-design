# Cursor ACP를 Grok Build TUI(`grok`)로 대체 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript — main + preload + renderer)**
  - **인증·프로필·Fence**: `app/src/main/agentAuth/types.ts`, `providers.ts`, `fence.ts`, `environment.ts`, `usageRead.ts`, `usageParse.ts`, `usageService.ts`
  - **대화 런타임 (ACP)**: `app/src/main/conversation/acpRunner.ts`, `acp.ts`, `prepare.ts`, `minimumVersions.ts`, `permissionMode.ts`, `providerCommands.ts`, `models.ts`, `fixtures/acp-cursor.json` (또는 `acp-grok.json`)
  - **설치·Agent setup·링크**: `app/src/main/installCommand.ts`, `app/src/main/settings.ts`, `app/src/main/agentSetup/plan.ts`
  - **UI·로고·문구**: `app/src/renderer/agentAuthView.ts`, `sourcePresentation.ts`, `public/provider-logos/`, `SettingsAgents.tsx`, `Onboarding.tsx`, `HomeComposerView.tsx`, `ProjectSourceNotice.tsx`
- **CLI (Go) · 공유 스키마**
  - 내부 프로바이더 ID를 `"cursor"`에서 `"grok"`으로 교체한다: `schema/app-socket.v2.schema.json`, `schema/app-socket.v3.schema.json`, `schema/fixtures/**`, `cli/internal/cli/onboarding.go`, `cli/internal/cli/skill.md`.
  - 기존 저장된 `"cursor"` 메타데이터·대화 이력은 앱 시작·목록 열기에서 크래시하지 않도록 읽기 전용 호환(과거 대화 열람 가능·재개 불가)으로 처리한다.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `grokStatus(run: StatusRun)` (`app/src/main/agentAuth/providers.ts`): `grok` 상태 확인 출력을 `connected` / `disconnected` / `expired` / `failed` 및 `AccountIdentity`로 파싱.
2. `fenceArgs("grok", paths)` (`app/src/main/agentAuth/fence.ts`): `.grok/` 허용 쓰기 경로(세션·캐시·로그 등 PoC 실측 기반)와 차단 경로(설정·스킬·훅·MCP·타 프로바이더 홈 스토어) 생성.
3. `grokUsageParse(raw)` (`app/src/main/agentAuth/usageParse.ts`, PoC에서 사용량 경로 확인 시): 사용량 응답을 Doan `UsageSnapshot`으로 변환.
4. `installChoice` (`app/src/main/installCommand.ts`): `grok` 미설치 시 `curl -fsSL https://x.ai/cli/install.sh | bash`, 버전 미달 시 `grok update` 선택.
5. `planAgentSetup` (`app/src/main/agentSetup/plan.ts`): 외부 `grok` 세션용 `doan` 스킬 스텁 타깃 계획.
6. 기존 Cursor 저장 메타데이터/세션 이력의 호환 파서(`metadata.ts`, `store.ts` — legacy `"cursor"` 레코드를 안전하게 읽고 재개 불가로 표시).

## 포맷 변경
- `schema/app-socket.v2.schema.json`과 `schema/app-socket.v3.schema.json`의 `provider` enum에서 `"cursor"`를 `"grok"`으로 교체하고 `schema/fixtures/`를 갱신한다(`v` 버전 유지 여부는 기존 CLI 호환 기준에 맞춰 확정하며 TS·Go 양쪽 픽스처 테스트가 동시 통과해야 한다).

## 컨벤션 영향
- `docs/ARCHITECTURE.md` §1 캔버스 컨벤션·`doan check` 규칙 변경 없음.
- `cli/internal/cli/skill.md` 및 `onboarding.go`의 프로바이더 안내 문구만 갱신.

## 결정 영향
- **`docs/PRODUCT.md` §2, §3 In scope 6·7·9, §5 item 0·1·3**: 5개 프로바이더 목록에서 Cursor를 Grok Build로 교체하는 제품 결정 변경(마지막 승격 태스크에서 영어 현재 규칙으로 반영).
- **`docs/ARCHITECTURE.md` §7 ('Agent authentication', 'Agent usage', 'Agent setup', 'Agent conversation runtime and IPC', 'Versions')**: `grok` CLI, `grok agent stdio`, 프로필/vault/fence 규칙, 최소 버전, 사용량 경로를 현재 규칙으로 교체.
- **보안·Fence 경계**:
  - `grok` 프로필은 outer userData fence 안에 가두고, `GROK_HOME` 또는 전용 `HOME`으로 사용자 터미널 `~/.grok/`와 완전 분리한다.
  - `grok` 런타임이 프로필 안 캐시/코드를 로드하는지 확인해 필요 시 `fencedEverywhere`에 포함한다.

## PoC 의존성 (Task 0으로 먼저 검증 — 필수)
- `grok` CLI가 현재 머신에 설치돼 있지 않고 모든 런타임 계약이 미검증 상태다. Task 0에서 격리된 임시 프로필로 아래를 실측한 뒤 `design.md`와 `tasks.md`를 구체화한다:
  1. `grok --version` 형식 및 `MINIMUM_VERSIONS` 기준값.
  2. `grok login` / `grok login --device-auth` / `grok logout` / 상태 확인 명령과 토큰 저장 경로(파일 vs 키체인), `GROK_HOME` 지원 여부.
  3. `grok agent stdio` ACP 전체 라이프사이클(`initialize`, `authenticate`, `session/new`, `session/load`, `session/prompt`, `session/set_config_option` 모델·모드 변경, `session/cancel`, 권한 요청, 질문, `usage_update`, 세션 파일 경로).
  4. Seatbelt outer fence 내부 실행(`--version`, 목록 조회, 모델 변경, 권한 모드 전환, 짧은 `HOME` 경로, `NODE_COMPILE_CACHE`/런타임 캐시 여부).
  5. 사용량 조회 경로 및 한도 도달 시 응답 형태.
  6. 실제 턴에서 `doan` 스킬 스텁 로드 경로(`~/.grok/skills/doan/SKILL.md` 등).

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:277` (vault 파일 경로에 `mkdir` 공격)**: Seatbelt 정책에서 에이전트가 vault/설정 파일 경로를 디렉터리로 만들지 못하도록 막고, 삭제·교체 시 안전 경로만 다룬다.
- **`docs/postmortem/2026-11.md:424-428` (fence 안에서 `session/set_config_option` 모델 변경 실패)**: Task 0 fence 프로브에서 기본 턴뿐 아니라 **모든 `configId`의 값 변경(모델·권한 모드)**을 반드시 실행한다.
- **`docs/postmortem/2026-11.md:432-436` (짧은 `HOME` 경로에서 worker 소켓 폴더 생성 실패)**: Task 0과 단위 테스트에서 짧은 `HOME` 경로와 표준 Doan 프로필 경로 양쪽 모두 `grok agent stdio` 기동을 확인한다.
- **`docs/postmortem/2026-11.md:580` (플랜 한도 도달 시 `end_turn` + 세션 미저장)**: 한도 도달 시 ACP 응답과 세션 저장 여부를 확인해 잘못된 `session_unavailable` 오분류를 막는다.
- **`docs/postmortem/2026-11.md:1101-1105` (`fencedEverywhere` 및 런타임 컴파일/패키지 캐시)**: `grok` 바이너리가 프로필 하위 캐시·훅·MCP 설정을 `--version`이나 목록 조회에서 실행하는지 decoy 프로브로 확인해 `fencedEverywhere` 포함 여부를 결정한다.
- **`docs/postmortem/2026-11.md:1705` (`HOME_STUB` 경로 실측)**: `providers.test.ts`에 `doan` 스텁 경로를 고정하고, Task 0 실제 턴에서 `doan` 스킬이 인식되는지 직접 확인한다.
