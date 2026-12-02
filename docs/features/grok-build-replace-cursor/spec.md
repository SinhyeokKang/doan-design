# Cursor ACP를 Grok Build TUI(`grok`)로 대체 — Spec

## 사용자
- **사람**: Doan 앱(First run, Settings > Agents, Home, Project Overview, 캔버스 대화 패널, 프로토타입 창)에서 기존 Cursor(`cursor-agent`) 대신 **Grok Build TUI**(`grok` CLI, 통합 X 구독 / 레거시 Cursor 구독 포함)로 로그인·대화·사용량 확인을 하려는 사용자.
- **에이전트**: 외부 터미널의 `grok` 세션에서 Doan이 자동 설정한 `doan` CLI와 `doan` 스킬을 사용하는 에이전트.

## 문제
- Cursor가 xAI **Grok Build**로 통합·리브랜딩됐고, 기존 `cursor-agent`(`agent acp`)는 Grok Build TUI(`grok`, ACP `grok agent stdio`)로 대체됐다.
- 현재 Doan의 5개 프로바이더 슬롯 중 `cursor`는 구 `cursor-agent` 바이너리, `.cursor/` 프로필·vault·fence, `cursor.com` 설치·업데이트·사용량 경로(`app/src/main/agentAuth/providers.ts:147`, `app/src/main/installCommand.ts:17`, `app/src/main/agentAuth/fence.ts:58`)에 묶여 있어 Grok Build TUI로 로그인하거나 대화할 수 없다.

## 선행 게이트 (Task 0 라이브 PoC — 필수)
- 이 머신에 `grok` CLI가 아직 없고 실측된 프로토콜·인증·fence·사용량 계약이 없으므로, 구현 전에 `grok` CLI(`curl -fsSL https://x.ai/cli/install.sh | bash`)를 설치해 격리된 임시 프로필에서 다음을 실측·기록한다:
  1. **인증·프로필 격리**: `grok login` / `grok login --device-auth` / `grok logout` / 상태 확인 명령, `GROK_HOME` 또는 `HOME` 기반 격리 가능 여부, 토큰 저장 위치(`.grok/auth.json` vs OS 키체인), 계정 식별자(`id`·`email` 등) 노출 여부.
  2. **ACP 프로토콜 (`grok agent stdio`)**: `initialize` → `authenticate`(필요 여부·메서드명) → `session/new` / `session/load` → `session/prompt` → `session/set_config_option`(모델·권한 모드) → `session/cancel` 실제 프레임, 도구 승인·질문·편집 diff·`usage_update`·세션 저장 디렉터리.
  3. **Seatbelt Fence**: outer userData fence 안에서 `grok --version`, `grok agent stdio`, 모델 변경, 권한 모드 전환, 짧은 `HOME` 경로, 런타임 컴파일/패키지 캐시 로딩 여부(`fencedEverywhere` 판정).
  4. **사용량(Usage) 및 한도**: 통합 X 구독(또는 레거시 Cursor 구독) 사용량 조회 경로 유무 및 한도 도달 시 ACP 응답 형태.
  5. **스킬 스텁·외부 설정**: 실제 턴에서 `doan` 스킬 스텁을 읽는 정확한 경로(`~/.grok/skills/doan/SKILL.md` vs `~/.agents/skills/doan/SKILL.md`)와 `grok` 버전 형식(`grok --version`).
- PoC 결과를 `spec.md`·`design.md`의 확정 계약으로 고정한 뒤 구현을 시작한다.

## 완료 조건 (Done when)
1. **프로바이더 교체 (Cursor → Grok Build)**
   - Doan의 5개 프로바이더 슬롯에서 Cursor(`cursor-agent`)가 **Grok Build**(`grok`)로 대체된다.
   - 설치·업데이트 명령(`curl -fsSL https://x.ai/cli/install.sh | bash`, `grok update`), 설치 페이지 링크, 표시 이름(`Grok Build`), 프로바이더 로고, 외부 터미널용 Agent setup 스킬 스텁 경로가 Grok Build 기준으로 동작한다.
2. **독립 인증·프로필·Fence**
   - First run과 Settings > Agents에서 Doan 독립 프로필로 `grok` 로그인·상태 확인·로그아웃·계정 교체가 동작하고, 사용자의 터미널 `~/.grok/` 로그인에 영향을 주지 않는다.
   - 자격 증명은 PoC에서 확인된 저장 방식에 따라 Doan vault(또는 프로필 전용 키체인)로 관리되며, 모든 `grok` 턴과 목록 조회(필요 시 `--version` 포함)가 outer userData fence 안에서 실행된다.
3. **ACP 대화 런타임 (`grok agent stdio`)**
   - Home, Project Overview, 캔버스 대화 패널, 프로토타입 창에서 Grok Build 연결로 새 대화 시작, 앱 재시작 후 세션 재개, 중단(Stop), 모델 선택, 권한 모드, 도구 승인, 연결 소스 동작 안내가 동작한다.
   - `cursor-agent` 전용 우회 코드(`acp-config.json` 모델 사전 주입, `cursorWorkerDir` 소켓 폴더 계산 등)는 PoC에서 불필요함이 확인되면 제거한다.
4. **사용량(Agent usage)**
   - PoC에서 확인된 공식 사용량 조회 경로가 있으면 Settings > Agents와 헤더 사용량 표시가 동작하고, 조회 경로가 없으면 `not_supported`로 일관되게 표시한다.
5. **기존 Cursor 저장 데이터 안전 처리**
   - 기존 Doan 사용자의 저장된 Cursor 연결 메타데이터·대화 이력이 앱 시작·설정·대화 목록 열기에서 크래시하지 않고 안전하게 처리된다(과거 Cursor 대화 이력은 열람 가능하되 재개 불가로 표시).
6. **기존 4개 프로바이더 비회귀**
   - Claude Code, Codex, Antigravity, GitHub Copilot의 인증·대화·사용량·MCP·Agent setup에 변화가 없다.

## 비목표 (Non-goals)
- Cursor(`cursor-agent`)와 Grok Build(`grok`)를 6개 프로바이더로 병행 유지하는 것.
- 기존 `cursor-agent` 세션을 `grok` 세션으로 자동 변환해 이어서 대화하는 것(`/resume-cursor` 자동 호출 제외).
- Grok Build의 Doan 관리형 MCP 커넥터(Connect/Disconnect/Add/Remove) 신규 구현(별도 후속 피처).
- Grok Build의 프로젝트 스킬·프로바이더 빌트인 커맨드 전체 지원(Task 0에서 기본 동작만 확인하고 별도 후속 피처로 분리).
