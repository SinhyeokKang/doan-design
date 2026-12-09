# Grok Build 프로젝트 신뢰, 프로젝트 스킬, 내장 커맨드 — design

근거: PRODUCT §5 item 1 'Project skills', 'Built-in commands', 'Cards', 'Resume and permissions'; ARCHITECTURE 'Project skills'(`skills.ts`), 'Provider built-in commands', 'Fence', 'Agent authentication'.

## 결정 (2026-12-09 사용자 확정)

- **D1 등록한 프로젝트는 신뢰**: Doan이 띄우는 Grok Build 프로세스는 등록한 프로젝트 폴더를 신뢰한다. Grok의 신뢰는 하나로 묶여 있어 AGENTS.md, 프로젝트 스킬·커맨드, 프로젝트 hook, 프로젝트 MCP 서버(`.grok/config.toml`, `.mcp.json`), 프로젝트 `[permission]`·`[env]`·`[plugins]`(`05-configuration.md:328`)가 함께 들어온다. 모두 fence 안에서 돈다. Claude Code가 `settingSources: ["user","project","local"]`(runners.ts:436)로 프로젝트 설정과 hook을 불러오는 것과 같은 방향이다. 다만 Claude가 `.mcp.json` 서버를 승인 없이 띄우는지는 확인하지 않았으므로, "같은 수준"이라는 말은 AGENTS.md와 hook에만 쓴다.
- **D2 목록은 신뢰한 세션으로 읽는다**: Home과 새 대화의 프로젝트 스킬 목록은 신뢰한 목록용 ACP 세션으로 읽는다. 그래서 목록을 읽을 때(30초 재사용)도 저장소 hook과 MCP 서버가 메시지 없이 fence 안에서 돈다.
- **D3 위험 커맨드는 막지 않는다**: `/always-approve`, `/goal`, `/loop`는 표에 올리지 않고 `UNSUPPORTED_COMMANDS.grok`에도 넣지 않는다. 지금 passthrough 규칙(providerCommands.ts:126-130)대로 사람이 적은 그대로 나간다.

## 신뢰를 주는 방법 (T1에서 고른다)

- (a) 실행 플래그 `--trust`: 문서상 범위가 cwd의 저장소다(`10-hooks.md:86-88`, `12-project-rules.md:3`). `grok agent stdio`에도 먹는지 T1에서 확인한다. 먹으면 이것을 쓴다. 범위가 가장 좁기 때문이다.
- (b) 환경 변수 `GROK_FOLDER_TRUST=0`: probe에서 AGENTS.md와 프로젝트 스킬을 불러왔다. 게이트 자체를 끄므로 linked source(`--add-dir`)와 cwd 위 저장소까지 신뢰된다. Separate folder 프로젝트(대화 cwd는 Doan 폴더, 코드 저장소는 linked source)에서는 저장소 쪽 hook·MCP·`[permission]`도 함께 들어온다. `providers.ts`의 Grok `env`에 넣으면 adapters env → `childEnv`(manager.ts:737-748)로 대화, 목록, 로그인·상태, MCP 명령 모두에 닿는다. `INHERITED`·`RESERVED`에 없어 사람의 환경이 덮어쓰지 못한다.
- (c) 프로필 `.grok/trusted_folders.toml`에 Doan이 root를 적는다. 형식은 PoC가 필요하다. fence가 이미 닫아 두므로(`AGENT_WRITES`에 없음) 에이전트가 고칠 수 없다.
- 고른 방법이 `session/load`(이어 하기)에서도 같게 동작해야 한다. `x.ai/folder_trust/request`가 오면 runner는 -32601로 답한다(acp.ts:77). 신뢰가 있을 때 이 요청이 오지 않는지 T1에서 본다.
- 겹침: grok-mcp-connectors도 `providers.ts`(Grok `vault`)와 `fence.ts`를 고친다. 같은 줄은 아니다. 나중에 병합하는 PR이 `origin/develop`을 받아 충돌을 해결한다.

## 신뢰가 열어 주는 것 (ARCHITECTURE 'Fence'에 적는다)

- fence.ts:62의 불변식("config.toml, skills/, hooks/ … cannot alter permissions or load code")은 프로필에만 해당한다. D1 이후에는 저장소의 `.grok/config.toml`(`[permission]`, `[env]`, `[mcp_servers]`), `.grok/hooks/`, `.claude/settings.json`을 다음 턴의 새 프로세스가 읽는다. 이 파일들은 cwd 안이라 에이전트가 쓸 수 있다. 결정은 Claude `settingSources`와 같은 방향이라 유지하고, 이 사실을 ARCHITECTURE 'Fence'에 적는다.
- 프로젝트 `[env]`는 tool shell의 PATH와 `DOAN_*`를 덮어쓸 수 있다. `RESERVED`(environment.ts)는 Doan이 프로세스를 띄울 때만 지킨다. runtime.json은 fence가 계속 막는다. T1에서 프로젝트 `[env]`가 `DOAN_*`를 바꾸는지 확인하고, 바꾼다면 한계로 적는다.
- Doan의 Grok 권한 모드는 default와 plan뿐이다(permissionMode.ts:21). T1에서 default 모드의 Grok이 이 파일들을 쓰기 전에 묻는지 확인한다.
- 저장소의 `.agents/skills/doan`이나 `.claude/skills/doan`은 Local scope라서 사용자 scope인 Doan stub(`HOME_STUB`)보다 앞선다(`08-skills.md:20-22`). 목록에서는 빠지지만, 신뢰 이후 에이전트는 저장소 쪽 `doan` 스킬을 쓴다. 한계로 남긴다.

## 프로젝트 스킬 목록

- 출처: ACP `available_commands_update`. Antigravity와 달리 Grok은 항목마다 출처(`_meta.scope`, `path`)를 준다. 그래서 파일을 직접 훑지 않고 Grok이 보고한 목록을 쓴다. Grok의 탐색 규칙(네 개 루트 × cwd에서 저장소 root까지, `commands/`, 이름 중복, `[skills] ignore`)을 Doan이 다시 구현하지 않는다.
- `parseGrokSkills(update, root)`가 다음만 남긴다.
  - 프로젝트 scope 항목. 확인한 값은 `"local"`이고, cwd 위 저장소 root까지에서 온 값(문서상 "Repo")도 넣는다. Codex가 `scope === "repo"`를 넣는 것(skills.ts:45)과 맞춘다. 값은 T1에서 확인한다.
  - `_meta.path`가 cwd의 저장소 root 안에 있는 항목. 실제 경로로 비교해서, 심볼릭 링크로 밖을 가리키면 뺀다.
  - 이름이 `doan`이 아닌 항목. 이름은 `name`을 쓰고, `bareName`과 다르면(`local:x` 같은 충돌 이름) 뺀다. `skills.ts`의 `ROWS`, `NAME`, `DESCRIPTION` 상한과 이름 규칙을 쓴다.
- 판정: `available_commands_update`는 여러 번 온다(probe에서 13, 13, 33개). 프로젝트 스킬은 마지막에 온다. `grokListState(updates, setupPhases)`가 "완성", "빈 목록", "미완"을 구분한다. 미완은 실패로 처리해서 `SkillCatalog`이 시간을 저장하지 않게 한다(skills.ts:205는 resolve되면 시간을 저장한다). 완성 신호(예: `_x.ai/session/setup` `response_ready` 뒤의 업데이트, 또는 번들 스킬이 들어온 업데이트)와 시간 제한 값은 T1에서 잰 뒤 숫자로 정한다. 프로젝트 스킬이 없는 저장소와 프로젝트 MCP 서버가 있는 저장소에서 완성 신호가 어떻게 오는지도 T1에서 본다.
- 배선(Antigravity와 같은 경로):
  - renderer `useProjectSkills.ts`: Grok을 `prelisted`에 넣는다. 그래야 Home과 새 대화에서도 conversationId 없이 읽는다. 대화가 열려 있어도 root 목록을 읽는다.
  - main `skills.ts` `listSkills`: Grok은 listing lease(`readListing`) 아래에서 `openAcp`의 `acpCommands` hook과 `early` 버퍼(acpRunner.ts:77-81, 127)에 collector를 붙여 `session/new`를 연다. 판정이 끝나면 세션과 프로세스를 닫는다. 새 runner는 만들지 않는다. ModelCatalog 세션(runners.ts:40-43)과는 캐시 수명이 달라 합치지 않는다.
  - `ipc.ts:164-168`: Grok일 때 `extra`는 `[]`로 두고 대화의 `passthrough`만 붙인다. 커맨드가 두 번 나오지 않게 하기 위해서다.
  - 대화 목록: ACP는 턴마다 프로세스를 끝내고(acpRunner.ts:198), 대화의 목록은 `service.acpLists`(service.ts:321)에 표로 거른 커맨드와 보고된 이름만 남는다. 그래서 대화용 parser 경로는 만들지 않는다.
  - passthrough: main `passthroughCommands`는 Grok이 보고한 이름을 모두 passthrough로 본다. 목록을 읽기 전에 `/<프로젝트 스킬>`을 보내면 고정 줄 없이 그 단어만 나간다. 프로젝트 스킬 이름은 main에서 passthrough에서 빼서, 스킬 규칙(고정 줄)이 이기게 한다.
- `SkillCatalog`의 키(`[root, provider, connectionId, installed version]`)는 그대로 쓴다. Grok 목록은 root 기준이라 conversationId가 필요 없다.
- 부작용: 목록 세션을 열 때마다 `.grok/sessions`(providers.ts:154)에 기록이 쌓일 수 있다. T1에서 센다. 쌓이면 목록 세션을 `session/close`로 지우거나, 한계로 적는다.

## 내장 커맨드

- 후보: `/compact`, `/context`, `/session-info`. T1에서 원시 ACP로 동작을 보고, T5의 실제 Doan 대화에서 다시 확인한 것만 `providerCommands.ts` 표에 Grok 버전과 함께 올린다. T5에서 실패한 커맨드는 표에서 뺀다.
- 표에 올리면 `UNSUPPORTED_COMMANDS.grok`의 `notAllowed("grok")`가 표를 따라가서 카드에서 빠진다. PRODUCT 'Cards' 문장은 T6에서 고친다.
- Home과 새 대화의 커맨드 목록: 지금 규칙("Grok Build and GitHub Copilot list only the table's commands their server last reported … Home and a new conversation list none")을 Antigravity처럼 바꿔서, 목록 세션이 보고한 커맨드로 Home과 새 대화에서도 보여 준다. 근거는 D2(목록 세션을 이미 연다)다.
- 이름이 같은 프로젝트 스킬이 있으면 스킬이 이긴다(PRODUCT 'Lists').

## 영향받는 구성요소

- app main: `agentAuth/providers.ts`(신뢰), `agentAuth/fence.ts`(c일 때 `trusted_folders.toml`은 닫힌 채 유지), `conversation/skills.ts`(`parseGrokSkills`, `grokListState`, Grok 읽기), `conversation/providerCommands.ts`(표, passthrough에서 스킬 이름 제외), `conversation/ipc.ts`(`extra`), `conversation/acpRunner.ts`(collector를 붙일 수 있는지).
- renderer: `useProjectSkills.ts`(`prelisted`), 기존 테스트 `HomeComposerView.interaction.test.tsx` "switching to Grok Build removes skills…"를 뒤집는다.
- CLI(Go), skills, 형식: 바뀌지 않는다.

## 순수 함수로 떼어 낼 부분 (/tdd 대상)

- `parseGrokSkills(update, root)`: scope, path, 심볼릭 링크, `doan`, 이름 충돌, 상한.
- `grokListState(updates, setupPhases)`: 완성, 빈 목록, 미완.
- `providerCommands`의 Grok 행과 버전 비교, passthrough에서 프로젝트 스킬 이름 제외, 같은 이름이면 스킬이 이기는 규칙.
- (c일 때) `trusted_folders.toml` 내용 만들기.

## 형식 변경

없다. JSON Schema와 Doan 파일 형식은 바뀌지 않는다.

## 컨벤션·결정 영향

- 새 결정: D1~D3. ARCHITECTURE 'Fence'(신뢰가 여는 것)와 'Agent authentication'(신뢰 방법)에 적는다. 'Project skills'의 "for Grok Build and GitHub Copilot `{skills: []}` without a read"와 'Provider built-in commands'를 고친다.
- `doan check` 규칙과 canvas 컨벤션은 영향이 없다.

## PoC 의존

T1이 먼저다. tasks.md T1에 항목이 있다.

## 한계

- 저장소의 `doan` 스킬이 Doan stub을 가린다.
- 목록 세션도 저장소 hook과 MCP를 띄운다(D2). 시작하지 못하는 MCP 서버나 막는 hook이 있으면 목록 읽기가 늦거나 실패하고, 이전 목록이 유지되거나 탭이 없다. T1 결과로 보완한다.

## 참고한 postmortem

- 2026-11 'Antigravity canvas conversation answered that it had no doan skill' (`HOME_STUB`): 빠진 스킬은 실패로 드러나지 않는다. 에이전트가 무엇을 불러왔는지는 실제 턴에 물어 확인한다. 이번 AGENTS.md 누락도 같은 종류다. 그래서 T1과 T5에서 실제 턴으로 AGENTS.md와 스킬 사용을 확인한다.
- 2026-11 'readRegular' 재발(2026-12-02, `scanAntigravityProjectSkills`): 읽기 오류를 "스킬 없음"으로 저장하지 않는다. Grok 목록이 미완이면 실패로 다룬다.

## UI

새 화면은 없다. 기존 Project 탭과 Commands 탭, `/` 목록에 Grok을 더하므로 draft는 그리지 않는다. 읽는 중, 실패, 빈 목록, provider 전환은 PRODUCT 'Project skills'의 기존 규칙을 따른다. 신뢰 때문에 생기는 변화(저장소 hook·MCP가 돈다)는 화면에 따로 알리지 않는다. Claude Code도 알리지 않는다.
