# Cursor ACP를 Grok Build TUI(`grok`)로 대체 — Spec

## 사용자
- **사람**: Doan 앱(First run, Settings > Agents, Home, Project Overview, 캔버스 대화 패널, 프로토타입 창)에서 기존 Cursor(`cursor-agent`) 대신 **Grok Build TUI**(`grok` CLI, 통합 X 구독 / 레거시 Cursor 구독 포함)로 로그인·대화·사용량 확인을 하려는 사용자.
- **에이전트**: 외부 터미널의 `grok` 세션에서 Doan이 자동 설정한 `doan` CLI와 `doan` 스킬을 사용하는 에이전트.

## 문제
- Cursor가 xAI **Grok Build**로 통합·리브랜딩됐고, 기존 `cursor-agent`(`agent acp`)는 Grok Build TUI(`grok`, ACP `grok agent stdio`)로 대체됐다.
- 현재 Doan의 5개 프로바이더 슬롯 중 `cursor`는 구 `cursor-agent` 바이너리, `.cursor/` 프로필·vault·fence, `cursor.com` 설치·업데이트·사용량 경로(`app/src/main/agentAuth/providers.ts:147`, `app/src/main/installCommand.ts:17`, `app/src/main/agentAuth/fence.ts:58`)에 묶여 있어 Grok Build TUI로 로그인하거나 대화할 수 없다.

## 선행 게이트 (Task 0 라이브 PoC — 필수)
- macOS arm64에서 격리 설치한 Grok Build stable `1.0.98`(`11c359439e88`)로 실제 계정과 ACP를 검증했다. 공식 설치 명령은 `curl -fsSL https://x.ai/cli/install.sh | bash`다. `grok update`와 `grok update --check --json`은 이미 최신 버전에서 종료 코드 0을 반환했다. `1.0.98`은 PoC 검증 버전이며, 앱 최소 버전과 업데이트 floor는 Task 5 및 ARCHITECTURE의 버전 기준을 따른다. [공식 설치 페이지](https://x.ai/build)
  1. **인증·프로필 격리**: `grok login`의 기본 브라우저 자동 열기 여부(`OPENS_OWN_BROWSER`), `--device-auth` 필요 여부(필요 시에만 디바이스 코드 UI를 `/design-draft` 대상으로 분기), `grok logout`, 상태 확인 명령, `GROK_HOME` 또는 `HOME` 기반 격리 가능 여부, 토큰 저장 위치(`.grok/auth.json` vs OS 키체인), 계정 식별자(`id`·`email`·워크스페이스) 노출 여부.
  2. **ACP 프로토콜 (`grok agent stdio`)**: `initialize` → `authenticate`(필요 여부·메서드명) → `session/new` / `session/load` → `session/prompt` → `session/set_config_option`(모델·권한 모드) → `session/cancel` 실제 프레임, 도구 승인·질문 도구 유무·편집 diff·`usage_update`·세션 저장 디렉터리.
  3. **Seatbelt Fence**: outer userData fence 안에서 `grok --version`, `grok agent stdio`, 모델 변경, 권한 모드 전환, 짧은 `HOME` 경로, 런타임 컴파일/패키지 캐시·훅 로딩 여부(`fencedEverywhere` 판정), 그리고 `grok`이 `~/.cursor/` 설정·스킬을 읽는지 여부.
  4. **사용량(Usage) 및 한도**: 통합 X 구독(또는 레거시 Cursor 구독) 사용량 조회 경로 유무 및 한도 도달 시 ACP 응답·세션 저장 형태.
  5. **연결 소스(Linked source)·스킬 스텁·설치 URL**: Doan 폴더 밖 연결 소스 접근 동작(자동 접근 / 승인 요청 / 불가), 실제 턴에서 `doan` 스킬 스텁을 읽는 정확한 경로(`~/.grok/skills/doan/SKILL.md` vs `~/.agents/skills/doan/SKILL.md`), `grok --version` 형식 및 공식 설치 페이지 URL.

### Task 0 관측 결과

- 독립 HOME의 `.grok/auth.json`에서 권한 `0600`인 OIDC 파일을 확인했다. `GROK_HOME`을 지정하면 해당 경로 바로 아래의 `auth.json`으로도 로그인 상태를 읽었다. CLI는 독립 HOME 안의 `.agents`와 `.cursor`도 읽으므로 Doan 프로필에는 독립 HOME을 쓴다. `grok models`는 로그인 성공과 미인증 상태 모두 종료 코드 0이고, 각각 `You are logged in with grok.com.`과 `You are not authenticated.`를 출력한다. `grok logout`은 격리 복사본의 인증 항목을 제거했다.
- 새 프로필에서 기본 `grok login`은 디바이스 코드를 요청했고, `grok login --oauth`는 로컬 콜백 주소를 사용했다. 두 명령 모두 브라우저 자동 열기를 시도했다. 기본 로그인에서 디바이스 코드가 나온 것만으로 앱의 디바이스 코드 UI가 필요한지는 판단할 수 없다. 앱에서 `--oauth`로 실제 로그인 완료까지 확인하는 검증은 Task 5에 남아 있다.
- ACP는 실제 턴·재개·중단·도구 승인·질문 취소를 지원했다. 질문은 `_x.ai/ask_user_question`으로 들어오며 `{ "outcome": "cancelled" }`을 받으면 모델이 턴을 이어갔다. `reject_once`로 편집을 거부한 턴은 실제 Stop 요청 없이 `cancelled`를 반환했다. Doan의 거부 처리와 사용자 Stop을 구분해야 한다.
- 연결 소스에 해당하는 별도 디렉터리에서, Ask first의 `read_file`이 절대 경로의 파일을 승인 요청 없이 읽었다. `session/new.additionalDirectories`는 `-32602`를 반환했다. 실측 범위는 읽기 한 가지다. 독립 HOME의 `.grok/skills/doan/SKILL.md`를 찾고, 실제 턴에서 그 스텁의 `doan skill`을 실행했다. `.agents/skills/`와 `.cursor/skills/`의 테스트 스킬도 읽었다.
- ACP 턴과 `grok usage <session-id>`에서 세션의 토큰·비용을 확인했다. 이 수치는 구독 한도의 잔여량과 별개다. `grok usage --json`은 계정 사용량이 필요한 호출에서 종료 코드 1로 TUI의 `/usage`를 안내했다. 계정 사용량의 구조화된 반환값과 실제 한도 도달 시의 ACP·세션 저장 동작은 미확인이다.

## 완료 조건 (Done when)
1. **프로바이더 교체 (Cursor → Grok Build)**
   - Doan의 5개 프로바이더 슬롯 중 기존 Cursor 자리(3번째: Claude Code, Codex, **Grok Build**, Antigravity, GitHub Copilot)가 **Grok Build**(내부 ID `"grok"`, 부제 `"xAI"`)로 대체된다.
   - 설치 명령(`curl -fsSL https://x.ai/cli/install.sh | bash`), 업데이트 명령(`grok update` 지원 및 floor는 Task 0에서 확정), 공식 설치 페이지 URL, 프로바이더 로고(`app/src/renderer/public/provider-logos/README.md` 규격 준수), Settings > MCP Connectors의 안내 문구(`app/src/renderer/SettingsPage.tsx:17` — `"Grok Build and GitHub Copilot can’t use MCP servers yet."`)가 Grok Build 기준으로 동작한다.
   - 외부 터미널용 Agent setup 스킬 스텁 경로가 Task 0에서 확인된 경로에 연결된다(기존 Cursor는 `~/.agents/skills/doan`을 썼으므로 레거시 `~/.cursor` 링크 정리 대상은 없으며, `~/.grok/skills/doan`을 쓸 경우 Doan은 `~/.grok` 폴더를 직접 생성하지 않고 이미 존재할 때만 링크하는 기존 규칙을 유지한다).
2. **독립 인증·프로필·Fence**
   - First run과 Settings > Agents에서 Doan 독립 프로필로 `grok` 로그인·상태 확인·로그아웃·계정 교체가 동작하고, 사용자의 터미널 `~/.grok/` 로그인에 영향을 주지 않는다.
   - 자격 증명은 Task 0에서 확인된 저장 방식에 따라 Doan vault(또는 프로필 전용 키체인)로 관리되며, 모든 `grok` 턴과 목록 조회(Task 0에서 `fencedEverywhere` 대상이면 `--version`·상태 확인 포함)가 outer userData fence 안에서 실행된다.
3. **ACP 대화 런타임 (`grok agent stdio`)**
   - Home, Project Overview, 캔버스 대화 패널, 프로토타입 창에서 Grok Build 연결로 새 대화 시작, 앱 재시작 후 세션 재개, 중단(Stop), 모델 선택, 권한 모드, 도구 승인, Task 0에서 확인된 연결 소스 동작 안내(`HomeComposerView.tsx`·`DockedComposer.tsx`)가 동작한다.
   - 공용 차단 커맨드 카드(`/config`, `/login`, `/logout`, `/model`, `/permissions`, `/theme` 등)는 Grok Build에도 적용하고, 질문 도구는 Task 0 관찰 후 기존 Cursor처럼 스킵한다.
   - `cursor-agent` 전용 우회 코드(`acp-config.json` 모델 사전 주입, `cursorWorkerDir` 소켓 폴더 계산 등)는 Task 0에서 불필요함이 확인되면 제거한다.
4. **사용량(Agent usage)**
   - Task 0에서 확인된 공식 사용량 조회 경로가 있으면 **헤더 `AgentUsageButton` 팝오버와 컴포저 `ContextRing` 드로어**에 사용량이 표시되고, 조회 경로가 없으면 `not_supported`로 일관되게 표시한다.
5. **기존 Cursor 저장 데이터 안전 처리 및 정리**
   - `metadata.json`의 `accounts.cursor`·`signOutFailed: ["cursor"]` 및 `agent-auth/cleanup.json`의 `"cursor"` 항목이 있어도 나머지 4개 프로바이더 연결을 유지한 채 조용히 정리되며, 고아 파일(`agent-auth/vault/cursor.bin`, `agent-auth/profiles/cursor/`)도 함께 삭제하고 Grok Build는 `Not connected` 상태로 표시한다.
   - `preferences.json`에 `newConversation.provider: "cursor"`가 저장돼 있어도 파일 전체가 `broken` 처리되지 않고 `Last used`(`null`)로 폴백한다.
   - 과거 `"cursor"` 대화 이력(`conversations/index.json` 및 `.jsonl`)과 과거 Cursor에서 핸드오프/전송을 받은 타 프로바이더 대화(`.jsonl` `origin.provider: "cursor"`, `drafts.json`)가 크래시 없이 열람된다.
   - 과거 `"cursor"` 대화를 열면 컴포저는 `canvasGone`과 같은 정적 `doan-notice` 배너로 대체돼 재개 불가 사유를 안내하고, 메시지 복사·대화 삭제는 허용하며 인용(`onQuote`)은 비활성화한다. 대화 목록·스레드·삭제 확인 다이얼로그에는 레거시 `"Cursor"` 라벨과 `cursor.svg`를 유지해 표시한다.
6. **기존 4개 프로바이더 비회귀**
   - Claude Code, Codex, Antigravity, GitHub Copilot의 인증·대화·사용량·MCP·Agent setup에 변화가 없다.

## 비목표 (Non-goals)
- Cursor(`cursor-agent`)와 Grok Build(`grok`)를 6개 프로바이더로 병행 유지하는 것.
- 기존 `cursor-agent` 세션을 `grok` 세션으로 자동 변환해 이어서 대화하는 것(`/resume-cursor` 자동 호출 제외).
- Grok Build의 Doan 관리형 MCP 커넥터(Connect/Disconnect/Add/Remove) 신규 구현(별도 후속 피처).
- Grok Build의 프로젝트 스킬·빌트인 커맨드 allowlist·질문 도구 답변 UI 신규 지원(별도 후속 피처).
