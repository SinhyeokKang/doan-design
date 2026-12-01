# Antigravity(`agy`) 프로젝트 스킬 및 프로바이더 커맨드 지원 — Spec

## 사용자
- **사람**: Doan 앱(Home, Project Overview, 캔버스 대화 패널, 프로토타입 창 대화 패널)에서 Antigravity(`agy`) 연결로 대화하면서 프로젝트 스킬(`/skill`)과 `agy` 빌트인 커맨드(`/compact` 등)를 사용하려는 사용자.

## 문제
- 현재 Doan의 **프로젝트 스킬**(Presets 팝오버 `Project` 탭, `/` 목록, 입력창·버블 하이라이트, `"Use the project skill \`<name>\`."` 고정 줄 전송)은 **Claude Code와 Codex만** 지원한다(`skills.ts:100`, `docs/PRODUCT.md` §5 item 1 'Project skills'). Antigravity를 선택하면 레포지토리에 `.agents/skills/` 스킬이 있어도 목록·하이라이트가 전혀 보이지 않는다.
- 현재 **프로바이더 빌트인 커맨드**의 `COMMAND_ALLOWLIST.antigravity`가 비어 있고(`providerCommands.ts:24`), `/compact`와 `/plan` 등이 `UNSUPPORTED_COMMANDS.antigravity` 카드로 막혀 있다(`docs/PRODUCT.md` §5 item 1 'Built-in commands'). `agy acp`가 `available_commands_update`로 보고하는 커맨드도 Doan의 Commands 탭이나 `/` 목록에 표시되지 않고 passthrough로만 넘어간다.

## 완료 조건 (Done when)
1. **라이브 PoC 선행 검증 (Task 0)**
   - 설치된 `agy` (`1.5.21` 이상, fenced 임시 프로필 + 클론된 로그인)를 대상으로 다음을 실측·기록한다:
     - `agy acp`가 프로젝트 스킬(`.agents/skills/*/SKILL.md` 등)을 `available_commands_update` 또는 별도 명령으로 어떻게 노출하는지, 그리고 글로벌/빌트인 스킬(`doan`, `antigravity-guide`, `agy-customizations`, `run-workflow`, `swarm` 등)과 프로젝트 스킬을 구분할 수 있는지.
     - `agy acp`가 보고하는 빌트인 커맨드(`/compact`, `/goal`, `/grill-me`, `/learn`, `/plan`, `/schedule`, `/browser`, `/swarm` 등) 중 Doan의 턴당 1 프로세스 + fence 환경에서 실제로 정상 동작하는 목록과 `/compact` 실행 시 컨텍스트 압축·`usage_update`·boundary 동작 여부.
2. **Antigravity 프로젝트 스킬 지원**
   - Antigravity를 선택한 컴포저(Home, Project Overview, 캔버스 대화 패널, 프로토타입 창 대화 패널)에서 해당 레포지토리의 프로젝트 스킬이 Presets 팝오버 `Project` 탭과 `/` 목록에 표시된다(`doan` 스텁, 글로벌 `~/.gemini/config/` 스킬, 빌트인 스킬 제외).
   - Claude Code·Codex와 동일한 규칙으로 `/<name>` 하이라이트, 선택 시 `/<name> ` 삽입, 전송 시 `"Use the project skill \`<name>\`."` 고정 줄 추가(버블·제목·큐 행에서는 숨김), 30초 캐시(`SkillCatalog`) 및 실패 시 기존 목록 유지/재시도가 동작한다.
3. **Antigravity 프로바이더 빌트인 커맨드 지원**
   - 라이브 PoC에서 정상 동작이 확인된 커맨드만 `COMMAND_ALLOWLIST.antigravity`에 확인된 최소 `agy` 버전과 함께 등록한다(`ARCHITECTURE.md` §7 'Provider built-in commands' 규칙 준수).
   - 등록된 커맨드는 Presets 팝오버 `Commands` 탭과 `/` 목록에 터미널 아이콘 행으로 표시되며, 첫 단어 하이라이트, 단독 전송(프리셋/스킬 줄·첨부 제외, `"Presets don’t apply to commands"` 표시), 큐 단독 행 처리, 확인된 경우 실행 라벨(`Compacting…`) 및 완료 boundary(`Context compacted — the agent keeps a summary of messages above`)가 동작한다.
   - Doan 대화에서 실행할 수 없는 커맨드(터미널 전용 `/config`, `/login`, `/logout`, `/model`, `/permissions`, `/theme` 및 PoC에서 미지원으로 확인된 `/plan` 등)는 전송하지 않고 기존 안내 카드를 표시한다.
   - 같은 이름의 프로젝트 스킬이 있으면 스킬이 커맨드보다 우선한다.
4. **기존 프로바이더 비회귀**
   - Claude Code, Codex, Cursor, GitHub Copilot의 스킬·커맨드·passthrough·카드 동작에 변화가 없다.

## 비목표 (Non-goals)
- Antigravity의 글로벌/빌트인 스킬(`~/.gemini/config/`, `antigravity-guide`, `agy-customizations`, `doan` 스텁 등)을 `Project` 탭에 노출하는 것(레포지토리 프로젝트 스킬만 대상).
- 라이브 PoC에서 동작이 검증되지 않은 `agy` 커맨드를 추측으로 `COMMAND_ALLOWLIST`에 올리는 것.
- Doan의 턴당 1 프로세스 모델을 바꾸는 기능(예: 턴 종료 후 프로세스를 살려둬야 하는 `/schedule` 등)이나 새 플랜 승인 UI 신설(`/plan`은 PoC에서 기존 한계가 남아 있으면 카드 유지).
- Doan이 프로젝트 스킬 파일을 직접 실행·편집·설치하는 것(`docs/PRODUCT.md` §3 In scope 6 유지).
- Cursor, GitHub Copilot의 프로젝트 스킬 추가.
