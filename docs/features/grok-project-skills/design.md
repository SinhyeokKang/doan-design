# Grok Build 프로젝트 신뢰, 프로젝트 스킬, 내장 커맨드 — design

근거: PRODUCT §5 item 1 'Project skills', 'Built-in commands'; ARCHITECTURE 'Project skills'(`skills.ts`), 'Provider built-in commands', 'Fence', 'Agent authentication'.

## 결정 (2026-12-09 사용자 확정)

- **D1 등록한 프로젝트는 신뢰**: Doan이 띄우는 Grok Build 프로세스는 등록한 프로젝트 폴더를 신뢰한다. Claude Code가 `settingSources: ["user","project","local"]`(runners.ts:436)로 프로젝트 설정과 hook을 불러오는 것과 같은 수준이다. 신뢰는 Grok에서 하나로 묶여 있어 AGENTS.md, 프로젝트 스킬·커맨드, 프로젝트 hook, 프로젝트 MCP 서버(`.grok/config.toml`, `.mcp.json`), 프로젝트 `[env]`가 함께 들어온다. 모두 fence 안에서 돈다.

## 신뢰를 주는 방법 (PoC로 확정)

- (a, 우선) 환경 변수 `GROK_FOLDER_TRUST=0`을 Grok의 `providers.ts` `env`에 넣는다. probe에서 AGENTS.md와 프로젝트 스킬이 모두 불러와졌다. 이 방법은 신뢰를 끄는 스위치라서 linked source(`--add-dir`)와 하위 폴더에도 적용된다. Doan이 Grok에 주는 폴더는 사람이 등록하거나 고른 폴더뿐이라 범위가 넓어지지 않는다.
- (b) 프로필 `.grok/trusted_folders.toml`에 Doan이 root를 적는다. 형식은 문서에 없어 PoC가 필요하다. 이 파일은 fence가 이미 닫아 두므로(`AGENT_WRITES`에 없음) 에이전트가 고칠 수 없다.
- (a)가 ACP의 `session/load`(이어 하기)에서도 같게 동작하는지 T1에서 확인한다. 동작하지 않으면 (b)로 간다.
- `x.ai/folder_trust/request`라는 ACP 요청이 바이너리에 있다. probe에서는 Grok이 이 요청을 보내지 않았다. (a)나 (b)로 신뢰가 있으면 오지 않아야 한다. 만약 오면 지금 runner는 처리하지 않는 요청을 거절하므로, 그 경우의 동작을 T1에서 본다.
- 겹침: grok-mcp-connectors도 `providers.ts`(Grok `vault`)와 `fence.ts`를 고친다. 같은 줄은 아니지만, 나중에 병합하는 PR이 `origin/develop`을 받아 충돌을 해결한다.

## 프로젝트 스킬 목록

- 출처: ACP `available_commands_update`. Antigravity와 달리 Grok은 항목마다 출처(`_meta.scope`, `path`)를 준다. 그래서 파일을 직접 훑지 않고 Grok이 보고한 목록을 쓴다. Grok의 실제 탐색 규칙(네 개 루트 × 상위 폴더, `commands/`, 이름 중복 처리, `[skills] ignore`)을 Doan이 다시 구현하지 않아도 된다.
- `parseGrokSkills(availableCommands, root)`가 다음만 남긴다.
  - `_meta.scope`가 프로젝트를 뜻하는 값인 항목. 확인한 값은 `"local"`이고, 상위 폴더에서 온 항목의 값(문서상 "Repo")은 T1에서 확인한다.
  - `_meta.path`가 `root` 안에 있는 항목.
  - 이름이 `doan`이 아닌 항목.
  - 이름은 `name`을 쓴다. `bareName`과 다르면(`local:x` 같은 충돌 이름) 그 항목은 뺀다. 기존 `skills.ts`의 `ROWS`, `NAME`, `DESCRIPTION` 상한과 이름 규칙을 그대로 쓴다.
- 읽기: 대화 없이 읽을 때(`conversationId` 없음)는 목록용 ACP 세션을 연다. Claude Code의 목록 쿼리처럼 listing lease(`readListing`) 아래에서 `session/new`를 열고, 프로젝트 항목이 담긴 `available_commands_update`를 기다린다. 업데이트는 세 번까지 오고, 프로젝트 스킬은 마지막에 온다(probe에서 13, 13, 33개). 그래서 무엇을 마지막 업데이트로 볼지 정하는 규칙(시간 제한, `response_ready` 단계 이후)이 필요하다. T1에서 정한다. `conversationId`가 있으면 그 runner가 메모리에 가진 마지막 목록을 같은 parser로 읽는다.
- `SkillCatalog`의 캐시 키, 30초 재사용, 실패 처리는 그대로 쓴다.

## 내장 커맨드

- 후보: `/compact`, `/context`, `/session-info`. 실제 Doan 대화에서 확인한 것만 `providerCommands.ts` 표에 Grok 버전과 함께 올린다. 확인은 PRODUCT 'Built-in commands'의 기준(실제 대화에서 동작, 그 버전 이상)을 따른다.
- 제외: `/always-approve`(권한 모드를 우회), `/goal`·`/loop`(스스로 반복, Out of scope 4), `/memory`·`/flush`·`/dream`·`/feedback`·`/deep-research`·`/workflow`(확인하지 않음).
- 지금 규칙("Grok Build and GitHub Copilot list only the table's commands their server last reported")은 그대로 둔다. 표에 항목이 생기면 그 규칙대로 보인다. Home과 새 대화에서도 목록을 보여 줄지는 다른 provider와 같게 목록 읽기(위)에서 함께 얻는다.

## 영향받는 구성요소

- app main: `agentAuth/providers.ts`(Grok `env` 또는 trusted_folders 쓰기), `agentAuth/fence.ts`(b일 때 `trusted_folders.toml`은 계속 닫힘), `conversation/skills.ts`(`parseGrokSkills`, Grok 읽기), `conversation/providerCommands.ts`(표), Grok listing runner.
- renderer: 바뀌지 않거나, provider 조건(`useProjectSkills.ts`, Project 탭 노출)에 Grok을 넣는 정도다.
- CLI(Go), skills, 형식: 바뀌지 않는다.

## 순수 함수로 떼어 낼 부분 (/tdd 대상)

- `parseGrokSkills(availableCommands, root)`: scope, path, `doan`, 이름 충돌, 상한 처리.
- 마지막 목록 판정(어떤 업데이트를 완성된 목록으로 볼지).
- `providerCommands` 표의 Grok 행과 버전 비교.
- (b일 때) `trusted_folders.toml` 내용 만들기.

## 형식 변경

없다. JSON Schema와 Doan 파일 형식은 바뀌지 않는다.

## 컨벤션·결정 영향

- 새 결정: Grok Build의 폴더 신뢰(D1). ARCHITECTURE 'Fence'나 'Agent authentication'에 신뢰를 주는 방법과, 그 결과 프로젝트 hook과 MCP가 fence 안에서 돈다는 것을 적는다. ARCHITECTURE 'Project skills'의 "for Grok Build and GitHub Copilot `{skills: []}` without a read"를 고친다.
- `doan check` 규칙과 canvas 컨벤션은 영향이 없다.

## PoC 의존

T1이 먼저다. 확인할 것:
- (a) 환경 변수가 `session/load`에서도 신뢰를 주는지. Doan의 fence 안에서도 그런지.
- 상위 폴더 스킬의 scope 값, 이름 충돌 때의 `name`.
- 마지막 `available_commands_update`를 판정할 규칙.
- 후보 내장 커맨드 세 개가 실제 대화에서 동작하는지.
- "Use the project skill `<name>`." 줄을 받은 턴이 스킬을 실제로 쓰는지.
- 신뢰가 있을 때 `x.ai/folder_trust/request`가 오지 않는지.

## 참고한 postmortem

- 2026-11 'Antigravity canvas conversation answered that it had no doan skill' (`HOME_STUB`): 빠진 스킬은 실패로 드러나지 않는다. 에이전트가 무엇을 불러왔는지는 실제 턴에 물어 확인한다. 이번 AGENTS.md 누락도 같은 종류다. 그래서 T1과 실제 앱 확인에서 실제 턴으로 AGENTS.md와 스킬 사용을 확인한다.
- 2026-11 'readRegular' 재발(2026-12-02, `scanAntigravityProjectSkills`): 읽기 오류를 "스킬 없음"으로 저장하지 않는다. Grok 목록 읽기 실패는 `SkillCatalog`에 시간을 저장하지 않는다.

## UI

새 화면은 없다. 기존 Project 탭과 `/` 목록에 Grok을 더하므로 draft는 그리지 않는다.
