# Antigravity(`agy`) 프로젝트 스킬 및 프로바이더 커맨드 지원 — Spec

## 사용자
- **사람**: Doan 앱(Home, Project Overview, 캔버스 대화 패널, 프로토타입 창 대화 패널)에서 Antigravity(`agy`) 연결로 대화하면서 프로젝트 스킬(`/skill`)과 `agy` 빌트인 커맨드(`/compact` 등)를 사용하려는 사용자.

## 문제
- 현재 Doan의 **프로젝트 스킬**(Presets 팝오버 `Project` 탭, `/` 목록, 입력창·버블 하이라이트, `"Use the project skill \`<name>\`."` 고정 줄 전송)은 **Claude Code와 Codex만** 지원한다(`app/src/main/conversation/skills.ts:100`, `docs/PRODUCT.md` §5 item 1 'Project skills'). Antigravity를 선택하면 레포지토리에 `.agents/skills/` 스킬이 있어도 목록·하이라이트가 전혀 보이지 않는다.
- 현재 **프로바이더 빌트인 커맨드**의 `COMMAND_ALLOWLIST.antigravity`가 비어 있고(`app/src/main/conversation/providerCommands.ts:24`), `/compact`와 `/plan` 등이 `UNSUPPORTED_COMMANDS.antigravity` 카드로 막혀 있다(`docs/PRODUCT.md` §5 item 1 'Built-in commands'). `agy acp`가 `available_commands_update`로 보고하는 커맨드 중 허용 목록에도 차단 목록에도 없는 항목은 passthrough로만 넘어간다.

## 선행 게이트 (Task 0 라이브 PoC)
- 구현 전에 설치된 `agy` (`1.5.21` 이상, fenced 임시 프로필 + 클론된 로그인)로 다음을 실측·기록하고, 그 결과를 아래 완료 조건의 확정 목록·최소 버전·카드 목록·`/compact` 라이브 boundary 신호 유무에 고정한다:
  - `agy` CLI 또는 `agy acp` `session/new`의 `available_commands_update`가 프로젝트 스킬을 노출하는 방식과 글로벌/빌트인 스킬(`doan`, `antigravity-guide`, `agy-customizations`, `run-workflow`, `swarm` 등)과의 구분 가능 여부. **Doan은 레포지토리의 `.agents/skills/`를 직접 읽지 않으므로(`docs/PRODUCT.md` §3 In scope 6), `agy`가 출처 구분 또는 프로젝트 전용 목록을 제공하지 못하면 Task 0에서 중단하고 재결정한다.**
  - `agy acp`가 보고하는 빌트인 커맨드(`/compact`, `/goal`, `/grill-me`, `/learn`, `/plan`, `/schedule`, `/browser`, `/swarm` 등) 중 Doan의 턴당 1 프로세스 + fence 환경에서 정상 동작하는 목록, `/compact` 실행 시 실제 ACP 프레임 신호·`usage_update`·재개 턴 컨텍스트 압축 여부.
  - `"Use the project skill \`<name>\`."` 고정 줄이 `agy acp` 턴에서 실제로 해당 프로젝트 스킬을 적용하는지 여부.

## 완료 조건 (Done when)
1. **Antigravity 프로젝트 스킬 지원**
   - Antigravity를 선택한 4개 컴포저(Home, Project Overview, 캔버스 대화 패널, 프로토타입 창 대화 패널)에서 첫 턴 이전(`conversationId === null`)과 기존 대화 모두 해당 레포지토리의 프로젝트 스킬이 Presets 팝오버 `Project` 탭과 `/` 목록에 표시된다(`doan` 스텁, 글로벌 `~/.gemini/config/` 스킬, 빌트인 스킬 제외).
   - Claude Code·Codex와 동일한 규칙으로 `/<name>` 하이라이트, 선택 시 `/<name> ` 삽입, 전송 시 `"Use the project skill \`<name>\`."` 고정 줄 추가(버블·제목·큐 행에서는 숨김), 30초 캐시(`SkillCatalog`), 실패 시 기존 목록 유지/재시도가 동작하며 별도 로딩 표시는 두지 않는다.
   - 새 대화(`conversationId === null`)에서 기존 대화(`conversationId`)로 전환될 때 같은 레포지토리의 프로젝트 스킬 탭과 입력창 하이라이트가 깜빡이며 사라지지 않는다.
2. **Antigravity 프로바이더 빌트인 커맨드 지원**
   - Task 0 PoC에서 정상 동작이 확인된 커맨드만 `COMMAND_ALLOWLIST.antigravity`에 확인된 최소 `agy` 버전과 함께 등록한다(`docs/ARCHITECTURE.md` §7 'Provider built-in commands' 규칙 준수).
   - 등록된 allowlist 커맨드는 Claude Code·Codex와 마찬가지로 **Home과 새 대화(첫 턴 이전)에서도** Presets 팝오버 `Commands` 탭과 `/` 목록에 터미널 아이콘 행으로 표시된다(`docs/PRODUCT.md` §5 item 1 'Built-in commands' 규칙 갱신 대상). 대화가 시작된 뒤 서버가 추가로 보고한 커맨드 중 허용·차단 목록에 없는 항목은 기존대로 passthrough로 처리한다.
   - 등록된 커맨드는 첫 단어 하이라이트, 단독 전송(프리셋/스킬 줄·첨부 제외, `"Presets don’t apply to commands"` 표시, 프로토타입 창에서는 고정된 playing frame 칩을 유지하되 메시지에 포함하지 않음 등 기존 4개 표면 규약 준수), 큐 단독 행 처리가 동작한다.
   - `/compact` 지원이 확인되면 실행 라벨(`Compacting…`), 실시간 턴의 프로바이더 압축 신호 기반 완료 boundary(`Context compacted — the agent keeps a summary of messages above`), `usage_update`에 따른 Context window ring 갱신, 앱 재시작 후 히스토리 기반 boundary 재구성이 일치하게 동작한다. `/compact` 외 allowlist 커맨드는 별도 실행 라벨·boundary 없이 일반 턴 스테이지로 표시한다.
   - 설치된 `agy` 버전이 `COMMAND_ALLOWLIST.antigravity.version`보다 낮으면(`MINIMUM_VERSIONS.antigravity` 이상이라도) allowlist 커맨드를 `Commands` 탭과 `/` 목록에 노출하지 않는다(최소 버전 미달 거부 문구 계약은 기존대로 유지).
   - Doan 대화에서 실행할 수 없는 커맨드 — 터미널 전용 6종(`/config`, `/login`, `/logout`, `/model`, `/permissions`, `/theme`), PoC에서 허용되지 않은 기존 `CANDIDATES`(`/clear`, `/context`, `/cost`, `/init`, `/review`, `/plan` 등), 그리고 PoC에서 Doan 턴 모델·fence와 충돌해 실패하는 `agy` 고유 커맨드 — 는 전송하지 않고 안내 카드(`"Run it in Antigravity in a terminal."` 등 기존 규약)를 표시한다.
   - 같은 이름의 프로젝트 스킬이 있으면 스킬이 커맨드보다 우선한다.
3. **기존 프로바이더 비회귀**
   - Claude Code, Codex, Cursor, GitHub Copilot의 스킬·커맨드·passthrough·카드 동작에 변화가 없다.

## 비목표 (Non-goals)
- Antigravity의 글로벌/빌트인 스킬(`~/.gemini/config/`, `antigravity-guide`, `agy-customizations`, `doan` 스텁 등)을 `Project` 탭에 노출하는 것(레포지토리 프로젝트 스킬만 대상).
- 라이브 PoC에서 동작이 검증되지 않은 `agy` 커맨드를 추측으로 `COMMAND_ALLOWLIST`에 올리는 것.
- Doan의 턴당 1 프로세스 모델을 바꾸는 기능(예: 턴 종료 후 프로세스를 살려둬야 하는 `/schedule` 등)이나 새 플랜 승인 UI 신설(`/plan`은 PoC에서 기존 한계가 남아 있으면 카드 유지).
- Doan이 프로젝트 스킬 파일을 직접 읽기·실행·편집·설치하는 것(`docs/PRODUCT.md` §3 In scope 6 유지).
- 기존 컴포저 인접 결함 수정(`permission === null` 시 `/permissions` 카드 포커스 무반응, Home 프로바이더 전환 시 기존 카드 잔존).
- Cursor, GitHub Copilot의 프로젝트 스킬 추가.
