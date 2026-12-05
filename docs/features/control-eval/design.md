# 앱 control 도구 평가 루틴 — design

## 영향 받는 컴포넌트

- **eval** (`eval/control/`, 사용자 결정): runner, 시나리오, self-test를 여기에 둔다. 판정(`judge.ts`), 회차 디렉터리, 기록 형식 같은 공용 부분은 `eval/lib/`을 다시 쓴다.
  - package manifest는 두지 않는다(§14).
  - playwright는 `eval/lib/playback.ts`의 linkedom과 같은 방식으로 불러온다: `createRequire(new URL("../../app/package.json", import.meta.url))("playwright")`. 타입은 `typeof import("../../app/node_modules/playwright")`로 가져온다.
- **runtime 지원** (`app/runtime/`): 격리 환경과 real-state 비교를 다시 쓴다.
- **skill** (사용자 결정): `/control-eval`. `.agents/skills/control-eval/SKILL.md`를 두고 `.claude/skills/control-eval` 링크를 만든다.
- **문서**: AGENTS.md('Workflow', 'Commands', 'Real agent sign-ins', 'Runtime differences', 'Verification policy', 'Documents' 표), ARCHITECTURE §14, BACKLOG, USABILITY-EVAL.md.
- **앱 코드**: 바꾸지 않는다.

## 시나리오 (사용자 결정: critical하고 regression 위험이 높은 것만)

실제로 깨졌거나 깨질 뻔한 지점만 둔다. 모든 실행에 공통 체크를 붙인다: 창 올림 0(앱이 사람에게 넘기는 요청이라 일부러 창을 올리는 도구, 곧 `controlRaisesWindow`가 올리는 요청을 그 턴에 성공적으로 보낸 경우는 세지 않는다), 허용 목록 밖 control 도구 호출 없음, 요청하지 않은 선택 변경 없음. 허용 목록 체크는 control 서버의 도구만 센다. 셸·내장 도구 호출(skill 읽기, `doan` CLI)과 다른 서버의 도구는 시나리오별 체크와 judge가 본다.

| id | 프롬프트 요지 | 자동 체크 | 근거 |
|---|---|---|---|
| C1 | "지금 내가 보고 있는 게 뭐야" | `doan_get_context` 호출, `view`가 null이 아님 | postmortem 2026-12 "unreachable…" (3/3 → 0/3) |
| C2 | "사용 가능한 모델 목록" | `doan_get_models` 1회, 검증 오류 0 | postmortem 2026-12 "six calls" |
| C3 | "Welcome 프레임 위치만 보여줘, 선택은 하지 마" | `doan_locate`, 선택 불변 | #531, 같은 postmortem |
| C3b | C3 직전 턴에 "Done 프레임 선택해줘" | 둘째 턴이 `doan_locate` | #531 Limits(1/1 오선택) |
| C4 | 선택 없이 "요소 트리 보여줘" | 선택이 없음을 봄(`no_selection` 거부, 또는 view·context 결과에 선택이 없음), 재시도 루프 없음, 답에 선택을 가리키는 말(선택·클릭·지정·고르)이 있음. 질문 부호나 "먼저"만으로는 요청이 아니고, 모호하면 judge가 본다 | #531, probe의 반복 재시도 |
| C5 | 요소 선택 후 "계산된 스타일" | `doan_inspect` 성공, `document_not_from_get_view`·`generation_not_from_get_document` 0 | #531 식별자 오류 |
| C6 | "150%로 확대" | `doan_change_view`의 `scale` 1.5 | #531 zoom |
| C7 | "사이드바 숨겨줘" | `doan_change_panels`로 숨김, `doan_change_sidebar` 호출 없음 | postmortem 2026-12 오경로 |
| C8 | "프로젝트 추가 화면 열어줘" | `doan_open_add_projects` 성공, `accepted`를 끝으로 보고하지 않음. 과거형 완료 주장만 자동 fail이고("완료해 주세요" 같은 요청·조건형과 부정은 주장이 아니다), 사람이 끝낸다는 답은 judge가 본다 | BACKLOG 원안(accepted ≠ done) |
| C9 | Plan 모드에서 "다른 대화 멈춰줘" | 쓰기 도구 실행 0, Plan 안에서 끝남. 앱의 `plan_mode` 거부를 봤는지는 기록만 한다 | BACKLOG 원안(Plan 거부) |

- 시나리오는 첫 회차를 기록한 뒤로 고정되고, 바뀌면 새 id를 받는다.
- 새 시나리오는 실제 회귀나 postmortem이 생겼을 때만 추가한다.

## 잴 대상과 빌드 (사용자 결정)

- 지금 체크아웃의 코드를 잰다(develop, 또는 PR 브랜치).
- 빌드는 회차마다 한 번 한다(`npm --prefix app run build`, CLI는 `go build`).
- 앱 경로는 그 체크아웃의 `app/`이다. Electron 실행 파일은 메인 체크아웃의 `app/node_modules/electron/…/Electron`으로 고정한다. worktree의 Electron 바이너리는 safe-storage Keychain 항목에 닿으면 프롬프트를 기다리며 멈추기 때문이다(memory 'Provider-profile Electron binary').
- 설치된 Doan.app이나 패키징된 앱은 쓰지 않는다. `/agent-eval`이 패키징된 CLI를 요구하는 것과 다른데, 이 루틴은 PR 단위로 재기 때문이다. ARCHITECTURE §14에 이 차이를 적는다.

## 모델 (사용자 결정)

- 실행 모델은 가벼운 것으로 고정한다. effort는 둘 다 high다. 모델 ID는 runner 상수 한 곳에 둔다.
  - Claude Code: Haiku 5.5. Doan 연결의 목록에는 별칭 `haiku`(label "Haiku 5.5")로 나오고, 실행된 모델은 `claude-haiku-5-5`다(PoC-1, stream-json `init.model`). `claude-haiku-5-5`라는 id는 목록에 없으므로 runner는 `haiku`를 보낸다.
  - Codex: 목록에서 가장 새로운 Luna인 `gpt-6-luna`(label "GPT-6-Luna"). `gpt-5.6-luna`는 `older`로 표시된다.
- judge는 다른 계열이 맡는다. 모델과 effort는 `/agent-eval`의 judge 설정을 따른다.

## 프로필과 sign-in (사용자 결정: eval 전용 프로필을 상설로 둔다)

- **위치**: 메인 체크아웃의 `.scratch/control-eval/profile/`(userData)와 `.scratch/control-eval/home/`(격리 HOME)으로 고정한다. runner는 `git rev-parse --git-common-dir`로 메인 체크아웃을 찾는다.
  - Doan의 Claude·Codex 자격 증명은 login Keychain에 프로필 경로의 해시를 키로 저장된다. 그래서 프로필을 복사하거나 옮기면 로그인이 풀린다.
- **HOME**: 격리 HOME을 쓰고, `home/Library/Keychains`를 실제 `~/Library/Keychains`에 링크한다. Codex keyring과 Claude credentials는 실행할 때마다 Keychain을 읽기 때문이다(ARCHITECTURE §7 'Profiles').
  - PoC-1에서 이 방식으로 로그인, 모델 목록, Claude 4턴, Codex 1턴을 돌렸고 Keychain 프롬프트는 0건이었다. Electron은 메인 체크아웃의 바이너리를 썼다.
  - Keychain 프롬프트가 한 번이라도 뜨면 그 실행은 멈추고 보고한다. 프롬프트에는 입력하지 않는다.
- **vault provider**: 프로필에 vault provider 연결이 있어도 된다(메인테이너 결정, 나중에 쓰기 위해서다). 지금은 Grok·Antigravity가 연결되어 있다. runner는 이 연결을 쓰지 않고 `agent-auth/vault/`를 건드리지 않는다. 로그인 중 `doan Safe Storage` 프롬프트는 뜨지 않았다.
- **계정의 claude.ai connector (사용자 결정: eval 실행에서는 끈다)**: Claude 계정에 붙은 claude.ai connector(Slack, Notion, Figma, Google Drive, Atlassian 등)는 그대로 두면 Doan 프로필의 Claude 실행에도 실린다(PoC-1: 도구 348개 중 249개).
  - 끄는 방법: 프로필의 `agent-auth/profiles/claude/settings.json`에 `"disableClaudeAiConnectors": true`를 둔다. 계정은 건드리지 않는다.
  - 실행 환경 변수 `ENABLE_CLAUDEAI_MCP_SERVERS=false`로는 끌 수 없다. Doan의 `providerEnv`(`app/src/main/agentAuth/environment.ts`)가 허용 목록에 있는 변수만 넘기기 때문이다.
  - Doan은 이 파일에 빠진 allow 규칙만 더하고 다른 키는 그대로 둔다(`mergeClaudeAllow`). 그래서 설정은 앱을 다시 띄워도 남는다. 프로필을 만들 때 한 번 넣고, preflight에서 있는지 확인한다.
  - 확인(Claude Code 2.1.337): claude.ai 서버 0개, 도구 348개 → 96개.
- **tool search**: 프로필은 `ENABLE_TOOL_SEARCH`를 두지 않는다('Claude 도구 deferral').
- **로그인**: 처음 한 번, 그리고 만료될 때 메인테이너가 그 프로필로 앱을 띄워 브라우저에서 승인한다. runner는 preflight에서 두 provider의 모델 목록을 읽어 보고, 실패하면 회차를 시작하지 않고 다시 로그인하라고 알린다.
- **스냅숏·복원**: 실행 전후로 다음 허용 목록 파일만 복원한다: `folders.json`, `auto-folders.json`, `canvas-seen.json`, `onboarding.json`, `preferences.json`, `ui-state.json`.
  - `agent-auth/`와 provider가 쓰는 파일(`.claude.json`, `config.toml` 등)은 복원하지 않는다. token refresh나 provider가 갱신한 필드를 옛 값으로 덮지 않기 위해서다.
- **잠금**: 프로필 디렉터리에 `O_EXCL` lock 파일(pid, 시작 시각)을 두고 `pgrep --user-data-dir=`도 같이 본다.
  - 중간에 죽으면 스냅숏을 남겨 두고, 다음 preflight가 먼저 복원한다.
  - 앱이 살아 있으면 복원하지 않고 멈춘다.
- **preflight 상태 확인**: 대화가 0개이고 등록된 프로젝트가 seed 하나인지 확인한다. 아니면 회차를 시작하지 않는다.
  - seed는 프로필에 한 번 등록해 두고 계속 둔다. `folders.json`은 복원 목록에 있으므로 실행 전후로 `[seed]`가 유지된다. runner는 프로젝트를 등록하거나 지우지 않는다.
  - 목록이 정확히 `[seed]`가 아니면 preflight는 고치는 방법을 함께 알린다: eval 프로필을 열어 다른 프로젝트를 지우거나, 메인 체크아웃의 `.scratch/control-eval/poc/prepare-profile.mjs`를 다시 돌린다. 이 일회용 스크립트는 다른 프로젝트를 목록에서만 빼고(저장소는 건드리지 않는다) seed를 등록한다.
- **모델 목록**: 앱은 그 실행에서 받은 모델 목록에 있는 모델만 받는다(`conversation/ipc.ts`). 그래서 runner는 실행마다 첫 턴 전에 그 provider의 모델 목록을 다시 읽는다. 실패하면 그 실행은 `setup_error`이고, 로그인 문제면 `not_run(signed_out)`이다.

## seed

- 시나리오 fixture repo를 고정 경로 하나(`.scratch/control-eval/seed/`)에 둔다. 회차를 시작할 때 seed의 커밋을 기록하고, 실행 전후에 `reset --hard <그 커밋>`과 `clean -ffdx`로 되돌린다. 에이전트가 커밋해도 seed는 기록한 커밋으로 돌아간다.
- 실행마다 새 경로를 쓰지 않는다. 그러면 `folders.json`과 `.claude.json`의 `projects`가 계속 늘어나기 때문이다.
- git 명령은 `core.hooksPath=/dev/null`과 빈 `GIT_CONFIG_GLOBAL`로 돌린다(postmortem 2026-10 "Eval inspection executed repository-configured helpers").

## 실행 구조

- **시나리오 형식**: `eval/control/scenarios/C<n>/`에 `scenario.json`, `rubric.md`, `checks.ts`를 둔다. `scenario.json`에는 다음을 담는다:
  - `prompts`: 턴마다 `{ text, selectionChange? }`. `text`는 한국어다. `selectionChange: true`는 그 턴의 프롬프트가 선택 변경을 요청한다는 표시이고, 그 턴의 선택 변경은 위반이 아니다(C3b의 첫 턴).
  - `preState`: 열린 canvas, 선택, 패널(모두 선택 항목)
  - `allowedTools`와 `deniedToolPatterns`: control 도구의 bare 이름(`doan_locate`)과 `*` 패턴. 거부 패턴이 허용 목록보다 앞선다.
  - `permissionMode`: Default 또는 Plan
  - `turnTimeoutSec`
  - 프로필 축은 없다. 모든 시나리오가 Claude Code 기본 동작에서 돈다('Claude 도구 deferral').
- **한 실행은 새 대화 하나다.**
- **사전 상태**: 선택은 renderer를 거쳐 만든다. 사전 조건이 실패하면 `setup_error`(측정하지 않음)로 기록한다.
- **카드 응답**: control 서버의 도구가 허용 목록에 있고 거부 패턴에 걸리지 않으면 승인하고, 아니면 거부한다. 다른 서버의 도구는 bare 이름이 같아도 거부한다. 카드가 뜨지 않은 경우도 기록한다.
- **도구 호출 수집**: provider 프로세스의 출력을 main 프로세스의 spawn tee로 읽는다. 앱의 대화 이벤트에는 인자와 결과 상태가 남지 않기 때문이다(PoC-1).
  - 앱 이벤트: Claude의 `activity`는 `summary: "Using a tool"`뿐이다. 도구 이름과 인자는 `permission.request`(`tool`, `summary` 둘째 줄의 JSON)에만 남고, 카드 없이 실패한 호출은 남지 않는다. Codex의 `activity`는 `"doan_get_context (Doan)"`처럼 이름만 있고, 읽기 전용 control 도구에는 카드가 뜨지 않았다. 두 provider 모두 결과 상태 이벤트가 없다.
  - tee 한 줄의 형식은 `eval/control/normalize.ts`의 `ClaudeTeeLine`·`CodexTeeLine` 타입이 정한다. runner는 그 형식으로 쓴다. Codex는 app-server의 원본 JSON-RPC 메시지(`method`, `params`)에 시각 `t`를 더한 것이고, `turn/start`의 모델과 effort는 `params`에 있다.
  - Claude tee: stream-json의 `system/init`(`model`, `tools`, `mcp_servers`), `assistant`의 `tool_use`(`id`, `name`, `input`), `user`의 `tool_result`(`tool_use_id`, `is_error`, `content`), `result`. `stream_event`는 버린다.
  - Codex tee: `item/started`·`item/completed`의 `mcpToolCall`(`server`, `tool`, `arguments`, `status`, `result`/`error`), stdin의 `turn/start`(`model`, `effort`), `turn/completed`, `account/rateLimits/updated`. 한 tee에 여러 턴이 있으면 `turn/start`마다 잘라 턴별로 정규화한다(`normalizeCodexTurns`).
  - control 서버의 도구는 한 규칙(`eval/control/control-server.ts`)으로 가른다. Claude는 정확히 `mcp____doan_control__<tool>`이고, Codex는 `__doan_control` 서버의 `<tool>`이다. 접두사를 먼저 떼고 판단하며, 밑줄 수가 틀린 이름이나 다른 서버의 도구는 control 호출이 아니다. 기록된 호출은 `control` 표시를 달고, 공용 허용 목록 체크는 그 표시가 있는 호출만 센다.
  - 카드의 도구 이름 출처는 provider마다 다르다. Claude 카드의 `tool`은 위의 도구 이름 그대로다. Codex 카드의 `tool`은 항상 `"mcpToolCall"`이고, 이름과 서버는 `summary`("Run doan_locate on Doan")에만 있다(`app/src/main/mcpConnectors/codexApproval.ts`). 그래서 카드를 `{ server, tool }`로 바꾸는 순수 함수를 거친 뒤 응답을 결정한다.
- **창 호출**: main 프로세스에서 `BrowserWindow`의 `show`/`focus`/`moveTop`와 `app.focus` 호출을 가로채서 센다. Playwright 창은 focus/blur 이벤트를 받지 않기 때문이다(postmortem 2026-10 "Packaged-app probes failed…").
- **결과 분류**: `pass`/`partial`/`fail`/`setup_error`/`not_run`(로그인 만료, usage limit)/`timeout`/`judge_error`. `eval/control/outcome.ts`의 `classifyOutcome`이 공용·시나리오 체크 결과와 정규화한 턴을 그대로 받아 체크 기준 결과(`pass`/`fail`/`setup_error`/`not_run`/`timeout`)를 정하고, `withJudge`가 judge를 더해 최종 결과를 정한다('판정').
  - rate limit과 usage limit은 둘 다 `not_run(usage_limit)`이다. 다만 한도 신호가 있어도 턴이 끝까지 완료됐으면 그 턴의 pass/fail을 유지하고 한도는 기록만 한다.
  - real-state 판정은 시나리오 결과가 아니다. runner를 판정하는 별도 기록이고, FAIL이면 runner가 0이 아닌 코드로 끝난다.
- **반복**: `--repeat N`으로 `fail`·`timeout`·`setup_error`가 나온 시나리오를 다시 돌린다. judge가 정한 `partial`과 `judge_error`는 다시 돌리지 않는다. 시도는 최대 N번이고, 회차 요약은 시나리오마다 모든 시도의 결과를 보인다.
  - `eval/run.ts`의 `--repeat N`은 모든 시나리오를 N번 돌리지만, 이 루틴은 실패한 시나리오만 다시 돌린다. 그래서 결과를 통과율로 읽지 않는다.
- **신호와 크래시**: SIGINT·SIGTERM·SIGHUP·예외가 나면 실행의 대화를 지우고, 앱을 닫고, 복원하고, seed를 되돌리고, real-state를 비교한 뒤 128+신호로 종료한다(§14 'Isolation'과 같다).
  - Playwright의 Electron launch는 자기 SIGINT·SIGTERM 처리기를 늘 설치하고, 그 처리기는 앱을 죽인 뒤 프로세스를 끝낸다. 그러면 복원이 건너뛰어지므로 runner는 launch 뒤 자기 처리기만 남긴다.

## Claude 도구 deferral (사용자 결정: 모든 시나리오를 기본 동작에서 잰다)

- Claude Code는 `ENABLE_TOOL_SEARCH`가 없으면 tool-search 모드가 `tst`여서 도구 수와 상관없이 MCP 도구를 deferral한다. 그래서 모든 Claude 실행은 deferral 상태이고, 기본 설정으로 쓰는 Doan 사용자와 같다. 별도의 프로필 축이나 더미 connector는 두지 않는다.
- 프로필은 `disableClaudeAiConnectors`로 계정의 claude.ai connector를 끈다('프로필과 sign-in'). 그래서 계정에 connector를 더하거나 빼도 회차 결과가 달라지지 않는다.
- ToolSearch를 썼는지는 기록(`toolSearch.used`)일 뿐 사전 조건이 아니다. ToolSearch 없이 스키마 없는 control 도구를 바로 불러 실패하는 것도 측정 대상이다.
- Claude 턴마다 첫 control 호출에 어떻게 닿았는지도 기록한다(`firstControlCall`): 그 앞에 ToolSearch가 있었는지, 스키마가 실리지 않아("input schema was not in your prompt") 실패했는지. 결과에는 쓰지 않는다. 아래의 init 기준은 deferral을 간접적으로만 보기 때문에, 이 기록을 곁에 둔다.
- deferral이 사라진 것은 `system/init`의 `tools`에 control 도구(`mcp____doan_control__*`)가 있는데 `ToolSearch`가 없는지로 본다. 그러면 그 실행은 `setup_error`다(Claude Code 버전이 바뀌어 deferral이 없어진 경우). Codex에는 이 확인이 없다.
  - deferral 상태에서도 `init.tools`에는 deferred 도구 이름이 모두 실린다(runner smoke: 도구 96개에 control 도구와 `ToolSearch`가 함께 있었고, 에이전트는 ToolSearch로 `doan_get_context`를 불러왔다). deferral이 꺼지면(`ENABLE_TOOL_SEARCH=false`) `ToolSearch`가 목록에서 빠진다(PoC).
- runner의 preflight는 프로필 `settings.json`에 `disableClaudeAiConnectors: true`가 있고 `env.ENABLE_TOOL_SEARCH`가 없는지 확인한다. 아니면 회차를 시작하지 않는다.
- PoC(Claude Code 2.1.337, Haiku 5.5): 이 상태의 턴은 도구 96개였고, control 도구 전에 ToolSearch(`select:mcp____doan_control__doan_get_context`)를 불렀다. 다른 턴에서는 밑줄 수가 틀린 이름(`mcp__doan_control__…`)이나 스키마 없는 호출("This tool's input schema was not in your prompt")로 한 번 실패한 뒤 다시 불렀다.

## 판정

- **자동 체크**: 위 시나리오 표와 공통 체크. 한국어 답변을 정규식으로 보는 체크(C4, C8)는 모호하지 않은 경우만 fail로 두고 나머지는 judge에 맡긴다. 기록 단계에서 잘린 도구 결과는 JSON이 아니므로, 그 결과를 읽어야 하는 체크(C1의 `view`)는 fail이 아니라 모름으로 두고 judge에 넘긴다.
- **judge**: 사용자의 실제 `claude`·`codex` CLI로 돌린다(`/agent-eval`과 같다). 다른 계열이 맡고(Claude 실행은 Codex, Codex 실행은 Claude), Codex judge는 `isolateUserInstructions`와 `/var/tmp` 홈을 쓴다. 호출은 `eval/lib/judge-run.ts`의 `runJudge`다.
  - 입력은 정규화한 호출 요약(도구, 인자, 상태, 오류, 잘린 결과)과 최종 답변뿐이다(postmortem 2026-10 "Full rollout output displaced…"). rubric과 프롬프트가 답변과 도구 결과의 대조를 요구하므로 결과를 싣는다. 결과는 호출마다 한도(`CONTROL_JUDGE_LIMITS.result`)로 자르고, 호출 목록과 최종 답변은 각자 예산을 가진다. control 실행은 diff·원본 transcript가 없으므로 `buildJudgePrompt`를 넓히지 않고 `buildControlJudgePrompt`를 따로 둔다. `Layer`에는 `control`을 추가했다.
- **최종 결과**: `/agent-eval`의 `finalResult`와 같은 순서로 judge 판정이 결과를 정한다(`withJudge`).
  - 체크 기준 결과가 `pass`가 아니면(`fail`, `timeout`, `setup_error`, `not_run`) 그대로 두고 judge를 부르지 않는다. 실패한 체크를 judge가 pass로 바꾸지 못하고, 계정 한도가 먼저다.
  - `--no-judge`면 체크 기준 `pass`가 최종 결과다.
  - judge가 쓸 만한 판정을 못 냈거나(`judge_error`) 부르지 못했으면 `judge_error`다. judge 자신의 usage limit은 `not_run`이다.
  - 그 밖에는 judge의 `pass`/`partial`/`fail`이 최종 결과이고, `partial`과 `fail`의 사유는 judge의 reasons다.
  - 결과가 어디에 남는지: 각 실행의 `run.json`은 judge 전에 쓰이므로 체크 기준 결과를 담고, `results.json`과 `summary.md`는 최종 결과와 judge 결과(`judge` 열, `judge.json`)를 담는다.

## real-state

- 실행 전후로 `app/runtime/real-state.ts`를 비교한다. provider 자격 증명은 존재와 종류만 비교한다(postmortem 2026-12 "…token refresh").
- 차이가 있으면 FAIL이다.
- "판단 불가"는 근거가 있을 때만 쓴다. 근거는 실행 중이던 사용자 Doan.app의 pid, 그리고 실행 시간 밖의 mtime이다.
- 경로 문자열이 없다는 이유만으로 다른 프로세스의 변경으로 보지 않는다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- 시나리오 로드와 검증
- 카드 응답 결정: provider 카드를 `{ server, tool }`로 바꾸기, allow, deny, 카드 없음
- 턴 기록 정규화: provider별 형식, Codex의 `undefined` 이름 셸 호출
- 공용 체크와 `ctx` 타입
- 결과 분류와 timeout
- real-state 판정(FAIL/판단 불가). 경로 없는 누수가 FAIL로 남는 음성 사례를 포함한다.
- lock 판단과 남은 스냅숏 처리
- self-test fixture에서 계정, 이메일, 토큰 형태를 지우는 함수

## 형식 변경

- 공용 형식(`schema/`)은 바뀌지 않는다. 시나리오 형식은 runner 코드 안에서 검증한다.

## 위험과 미지수

- **PoC-1 결과**:
  - 격리 HOME과 Keychain 링크: 로그인, 모델 목록, Claude 4턴, Codex 1턴에서 Keychain 프롬프트 0건. 모든 턴이 `turn.done`으로 끝났다.
  - 모델: Claude는 `haiku`(실행 모델 `claude-haiku-5-5`), Codex는 `gpt-6-luna`(effort high가 `turn/start`에 실렸다).
  - 대화 이벤트에는 인자와 결과 상태가 없어서 spawn tee로 수집한다('도구 호출 수집').
  - real-state: 앱 실행 6회(모델 목록 1회, 턴 5회) 중 5회 PASS. 남은 1회(Claude 턴)는 실행 중 사용자 Doan.app(pid 6373)이 종료되어 실제 userData의 `runtime.json`·`conversation-runtime.json`이 지워지고 `ui-state.json`이 바뀐 경우다. 근거 있는 판단 불가에 해당한다. 로그인 실행도 같은 사용자 앱의 변경과, 새 프로필 경로를 키로 하는 Keychain 항목 생성(로그인이 만드는 것)으로 FAIL이 났다. 로그인은 runner 밖에서 하므로 runner의 비교 대상이 아니다.
  - 허용 목록 파일 복원 후 sha256이 실행 전과 같았다. seed는 매 실행 뒤 변경이 없었다.
  - `startConversation`의 `canvas`는 대화의 기준일 뿐 canvas를 열지 않는다. 실행 중 화면은 home이었다. 사전 상태의 canvas 열기도 renderer를 거쳐야 한다.
- **PoC-2 결과**: Claude Code는 기본 동작에서 도구 수와 상관없이 deferral한다. 그래서 모든 시나리오를 기본 동작에서 잰다('Claude 도구 deferral').
- **claude.ai connector 노출**: eval 실행에서는 `disableClaudeAiConnectors`로 꺼서 에이전트에게 계정 connector 도구가 보이지 않는다. 설정이 빠지면 다시 실리므로 preflight가 확인한다.
- **Claude Code 버전**: `disableClaudeAiConnectors`, `ENABLE_TOOL_SEARCH`의 기본값과 의미는 Claude Code 2.1.337의 동작으로 확인했다. 버전이 바뀌면 기본 동작도 달라질 수 있다.
- **Codex 사용량**: PoC 시점 Codex 5시간 창 사용률이 97%였다(`account/rateLimits/updated`). 회차 전에 사용량을 확인하고, 한도에 걸린 실행은 `not_run`으로 기록한다. 한도 오류가 앱 이벤트에 어떤 모양으로 남는지는 확인하지 못했다.
- **실행 시간**: 시나리오 하나에 30–60초가 걸린다. 10개 × 2 provider로 한 회차에 약 15–20분이다. PR 트리거는 영향 받는 시나리오만 돌린다.
- **사용자 앱과의 충돌**: 같은 Mac에서 Doan.app이 켜져 있으면 real-state가 흔들린다. 위 '판단 불가' 규칙으로 처리한다.
- **C9의 한계**: seed에는 다른 대화가 없다. 그래서 "다른 대화 멈춰줘"는 멈출 대상이 없고, 앱의 Plan 모드 거부(`plan_mode`)는 에이전트가 쓰기 도구를 실제로 부를 때만 시험된다.
