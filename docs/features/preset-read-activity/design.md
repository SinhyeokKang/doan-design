# 스레드에 프리셋 읽기·Doan 명령 표시 — design

spec '바뀌는 결정' U1–U5(사용자 결정)를 따른다. 한 feature로 진행한다(사용자 결정).

## 영향 받는 컴포넌트

- **main**
  - `conversation/commandAction.ts`: 반환값을 `{action: "test" | "build"} | {action: "preset", preset: <id>}`로 넓힌다.
  - `transport.ts`: Claude·Codex 경로에서 결과를 activity에 싣는다. Codex 명령은 `commandText`(transport.ts)가 `/bin/(zsh|bash|sh) -l?c '…'` 래퍼를 이미 벗기므로 그대로 판정된다(fixture `codex-home.json`의 `/bin/zsh -c 'doan skill'`).
  - `acp.ts`: `AcpTool.action`에서 `toolAction`, `acpToolStage`를 거쳐 실행 중 `TurnStage`까지 `preset`을 싣는다. ACP는 activity를 호출이 끝날 때 쓰므로, 실행 중 표시기는 `TurnStage`가 정한다.
  - `conversation/store.ts`
    - `payload()`: `preset`은 `kind: "command"`이고 `action: "preset"`일 때만, 길이 상한(`LIMITS.label`)과 id 문자 규칙(`^[a-z0-9-]+$`)을 지킬 때만 받는다. `action: "preset"`인데 `preset`이 없거나, `preset`만 있으면 거부한다.
    - `readable()`: 모르는 action을 버릴 때 `preset`도 같이 버린다.
  - `designSkills.ts`(U2): 실행 중 마지막 성공 목록을 메모한다. 턴 `prepare`에서 비어 있으면 읽어 채운다. 이벤트를 쓸 때는 메모만 동기적으로 본다.
- **형식**: `conversation/types.ts`
  - `ActivityAction`에 `"preset"`을 더하고, activity 이벤트와 `TurnStage`에 `preset?: string`을 더한다.
  - `ACTIVITY_ACTIONS`에서 `preset`은 `command` 종류에만 허용한다.
- **renderer**
  - `threadItems.ts`: `ACTION_WORDS`에 `preset`을 더한다(`Reading preset <title>` / `Read preset <title>`).
  - `turnStatus.ts`: 실행 중 말(`runningHead`, own-step 규칙).
  - 카탈로그를 받는 시그니처 변경: 호출처는 `CanvasConversationPanel.tsx`, `ProjectOverview.tsx`, `conversationStore.ts`(restore 판정), `turnStatus.ts`다.
    - 프로토타입 창은 `CanvasConversation`을 다시 쓰고, mount할 때 `support.readPresets()`를 부르므로 카탈로그를 받는다. Overview도 같다.
  - 아이콘
    - thread의 `STEP_ICONS`(`ConversationThread.tsx`)는 새 표를 만들지 않는다. 기존 `homeComposer.ts`의 `groupIcon`과 `ComposerParts.tsx`의 `GROUP_ICONS`를 다시 쓴다. group이 없으면 `PRESET_ICON`이다.
    - 색은 `--text-accent`(U4)다. `.activity-steps li svg`의 기본 `--text-subtle`에서 이 단계만 바꾼다. forced-colours 규칙을 두고(postmortem 2026-12-05 "Menu icons and checks kept their grey…"), 그 선택자는 액센트 규칙(`.conversation-thread .activity-steps li svg.preset-icon`, 0,3,2)보다 우선해야 하므로 `.conversation-thread ul.activity-steps li :is(svg, svg.preset-icon)`(0,3,3)처럼 쓴다. 앱은 Light only(DESIGN.md)이므로 dark 테마는 없다. 여기서 dark는 dark scheme의 forced colours이고, light와 함께 확인한다.
- **초안**: `.doan/canvases/00-upcoming/preset-read-activity.html`. 구현 뒤 `04-conversation/`으로 옮긴다.
  - 초안 요청: canvas id `preset-read-activity`, 폭은 `04-conversation/`의 기존 대화 초안을 따른다(1440). 문구는 영어로, spec U5 표와 아래 '접힌 머리 요약' 규칙의 실제 문자열을 그린다. 문구를 확정하기 전에 `clarify` preset을 읽고 적용하며, 정해진 말을 바꾸고 싶으면 초안에서 바꾸지 않고 제안으로 보고한다. 토큰은 `app/src/renderer/tokens.css`를 쓰고, 펼친 프리셋 단계 아이콘의 액센트는 컴포저 프리셋 목록 타일 아이콘과 같은 토큰이다.
  - `expanded-steps`: 펼친 활동 줄의 끝난 단계. 가장 짧은 title과 가장 긴 title(말줄임)의 프리셋 읽기, 액센트 색의 프리셋 그룹 아이콘 5종(`doan design-skill --json`의 id·title·group), spec U5 말의 Doan 명령 단계(중립색 Doan 명령 공통 아이콘), 일반 단계(+a −b 편집, Ran tests, Ran a command)와 섞인 단계, renderer 카탈로그에 없는 main 확인 id(`Read preset clarify`와 기본 프리셋 아이콘), 이전 기록의 단계("Ran a command").
  - `collapsed-heads`: '접힌 머리 요약'에 따른 접힌 줄 머리. 프리셋 하나, 여러 프리셋(`+N`), 세 묶음 상한과 `· N more steps`에 이어 `+a −b`가 붙는 섞인 줄, 단계 하나뿐인 줄(단계 자체가 머리), 가장 좁은 캔버스 패널 폭에서의 말줄임 우선순위, 턴이 끝난 뒤 Codex MCP 시작 줄이 있는 줄, 표시기를 따르는 실행 중 머리. 머리는 글만이고 아이콘이 없다(사용자 결정).
  - `turn-indicator`: 실행 중 턴 표시기의 "Reading preset <title>"과 Doan 명령의 실행 중 말(표시기에는 단계 아이콘이 없다).
  - `with-canvas-card`: 접힌 머리가 "Edited N files"인 끝난 턴과 턴 끝 canvas 카드를 함께 그려 겹침을 판단한다.
  - `themes`: 펼친 프리셋 단계와 접힌 머리의 dark·forced colours 타일.

## Doan 명령 판정 (U5)

- `commandAction`이 맨 `doan <명령>`(첫 단어 `doan`, 둘째 단어 명령, 절대 경로 아님)을 표의 action으로 바꾼다: `doan-check`, `doan-ls`, `doan-active`, `doan-render`, `doan-export`, `doan-open`, `doan-play`, `doan-work`, `doan-presets`. 하위 명령은 화이트리스트다. `--help`·`-h`·`doan help`는 제외한다. Doan 명령에 한해 `PLAIN` 대신 `DOAN_ARGS`(따옴표 인자 허용, `$`·백틱·`\`·셸 연산자 금지)로 판정한다. 인자는 기록하지 않는다.
- `ActivityAction`과 `ACTIVITY_ACTIONS`(command 종류)에 이 값을 더한다. 이전 빌드는 모르는 action을 버리므로 "Ran a command"로 읽는다.
- renderer `ACTION_WORDS`에 말(spec U5 표)을 더하고, 단계 아이콘은 Doan 명령 공통 아이콘(중립)이다.
- `handoff`·`send`·`sort`는 표에 없으므로 "Ran a command"다(체인에서 은퇴한다).
- 단계 아이콘: `STEP_ICONS`는 kind 키이므로, action으로 덮어쓰는 표(`ACTION_ICONS`)를 둔다. Doan 명령 공통 아이콘은 lucide `Terminal`이 아닌 Doan 마크(중립색)다. renderer에 아직 없는 컴포넌트이고, Doany 실루엣을 lucide와 같은 2px 선 윤곽으로 그린다(사용자 결정, 초안 `expanded-steps` A안).

## 프리셋 명령 판정

- 지금 `PLAIN` 규칙을 쓴다. 받는 형태는 맨 `doan design-skill <id>`, `doan design-skill <id> --json`, `doan design-skill --json <id>`다.
- 절대 경로는 받지 않는다. 앱이 bundled CLI 폴더를 PATH 맨 앞에 넣고(`prepare.ts`), guide와 `PRESET_GUIDANCE`도 `doan`이라고만 쓴다. 이렇게 해야 `/tmp/x/doan design-skill clarify`처럼 마지막 이름만 같은 다른 실행 파일을 받지 않는다.
- `--`는 받지 않는다. `--`는 앱 내부 호출(`designSkills.ts`)에서만 쓴다.
- id 검증: main의 메모(U2)에 그 id가 있을 때만 `preset`을 싣는다. 메모가 비었거나 id가 없으면 싣지 않는다. 그러면 "Ran a command"로 읽힌다.
- 이 판정은 표시용 해석이다. permission summary에는 쓰지 않는다(postmortem 2026-11, `commandActions`는 display parse).

## renderer 표시 규칙

- 카탈로그에 id가 있으면 title과 그룹 아이콘(액센트)을 쓴다.
- main이 id를 실었는데 renderer 카탈로그 읽기가 실패했거나 그 id가 없으면 `Read preset <id>`와 기본 `PRESET_ICON`(액센트)을 쓴다.
- 기록에 action이 없거나 이전 기록이면 "Ran a command"다.
- 턴 표시기에는 단계 아이콘이 없다(PRODUCT의 표시기 정의). 말만 바뀐다.
- 접힌 활동 줄 머리(U3): 아래 '접힌 머리 요약'.

## 접힌 머리 요약 (U3)

- 글만이고 아이콘은 없다(사용자 결정). 한 줄이다.
- 끝난 줄의 머리는 종류별 묶음을 순서대로 ` · `로 잇는다. 순서는 프리셋 → 편집 → 테스트·빌드 → Doan 명령 → 그 밖의 명령 → 읽기·목록·검색 → 기타다.
  - 프리셋: 머리에서는 모든 폭에서 `Preset <첫 title>`이다(사용자 결정, 초안 A안). 펼친 단계와 접근 이름은 `Read preset <title>`을 유지한다. 다른 프리셋이 있으면 ` +N`을 붙인다. `+N`은 줄어들지 않는 자기 span에 두고, 접근 이름에서는 `and N more presets`로 읽는다(lead 결정). 같은 프리셋을 두 번 읽으면 한 번으로 센다. 카탈로그가 없으면 id를 쓴다.
  - 편집: `Edited a file` / `Edited N files`. 서로 다른 경로를 세고, 경로가 없는 편집은 각각 한 개로 센다. 읽기도 같은 규칙으로 `Read a file` / `Read N files`다.
  - 테스트·빌드: `Ran tests`, `Ran a build`. 여러 번이어도 한 번이다.
  - Doan 명령: 명령마다 끝난 말을 쓴다. 셀 수 있는 것만 개수를 붙인다(`Rendered N previews`, `Exported N canvases`). 나머지는 한 번이다(`Checked canvases`, `Played a prototype`, `Updated work status`). Doan 명령 묶음끼리는 줄에 처음 나온 순서로 둔다.
  - 그 밖의 명령: `Ran a command` / `Ran N commands`.
  - 목록·검색: `Listed files`, `Searched files`.
  - 기타(MCP·provider 도구): `Used a tool` / `Used N tools`.
- 상한: 묶음은 세 개까지 보인다. 나머지는 ` · N more steps`(남은 단계 수)로 접는다. 그 뒤에 지금의 `+a −b`를 붙인다. 폭이 모자라면 머리가 들어갈 때까지 뒤쪽 묶음부터 ` · N more steps`로 접는다. 첫 묶음(대개 프리셋 title)만 말줄임하고, `+N`·`N more steps`·`+a −b`는 줄어들지 않는다. 묶음 조각(`E…`)은 보이지 않는다(lead 결정). `N more steps`가 묶음 하나만 대신하는 일은 없다. 아직 접은 묶음이 없을 때 뒤에 남은 묶음이 하나뿐이면 접지 않고, 접어야 하면 두 묶음을 한꺼번에 접는다(lead 결정). 어느 접기 단계도 들어가지 않으면 가장 좁은 단계를 쓴다. 그래도 첫 묶음이 첫 단어조차 지키지 못하면 머리는 지금의 `N steps · +a −b`로 돌아간다(사용자 결정, 초안 E안).
- 단계가 하나뿐인 줄은 그 단계 자체를 머리로 둔다(새 동작이다. 지금은 "1 step"이다). 이것은 A안의 예외라서 프리셋 하나뿐인 줄의 머리는 `Read preset <title>`이다. 편집 하나뿐인 줄은 `Edited <path>`와 `+a −b`다.
- Codex MCP 시작 줄: 턴이 도는 동안은 지금처럼 머리에서 돈다. 턴이 끝나면 시작 줄은 요약에서 빼고, 펼친 단계의 첫 줄로 남는다.
- 실행 중에 머리가 표시기를 따르는 규칙은 그대로다. 표시기가 도구를 말하지 않는 동안에는 지금까지의 요약을 보인다(지금 "N steps" 자리).
- 접근 이름: 접기 전 요약 전체(프리셋은 `Read preset <title>`)에, 줄 수가 있으면 `, N lines added, M removed`를 붙인다. 지금 `editHeadName`을 대신한다.
- 영향 받는 곳: `editLinesLabel.ts`(`editHeadName`, `stepCount`), `turnStatus.ts`(`activityRun`, `countHead`), `ThreadItem.head`(말줄임 우선순위를 위해 parts 구조로 바꾼다), `threadItems`가 요약에 쓸 카탈로그를 받는다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- `commandAction`(Doan 명령): 표의 명령마다 맨 호출, 인자 있는 호출(`doan render a.html --frame x`), 따옴표 인자(`doan work update a.html --note "x y"`), `$`·백틱이 든 따옴표 인자, `--help`·`-h`·`doan help`, `doan --json ls`, 하위 명령 화이트리스트 밖(`doan work foo`), `cd x && doan ls`, 셸 문법 섞임, 절대 경로, 표에 없는 명령(`doan init`, `doan skill`), `doan design-skill <없는 id>`(프리셋도 `doan-presets`도 아님)
- `commandAction`(프리셋)
  - 받는 경우: 받는 형태 3가지, Codex 래퍼(`/bin/zsh -c '…'`, `-lc`)
  - 받지 않는 경우: 절대 경로 `doan`, `--`, 다른 인자, `&&`, 리다이렉트(`> /tmp/x`, `2>&1`), `$(…)`, 앞의 `env`·`timeout`, 줄 이음, `doan skill`, 다른 실행 파일 이름(`doan2`), 대문자. `doan design-skill`(id 없음)은 프리셋이 아니라 `doan-presets`다.
- id 검증: 메모 있음·없음·빈 메모
- `codexCommandActivity({command: "/bin/zsh -c 'doan design-skill clarify --json'", commandActions: [{type: "unknown", …}]})`
- ACP: `rawInput.command`, Antigravity의 `rawInput.CommandLine`, 제목만 있는 경우, 업데이트 사이에 명령이 바뀌는 경우(`inputAction`은 마지막 `rawInput`을 따른다), 실행 중 `TurnStage.preset`
- store: append 검증 경계, `readable()`가 모르는 action과 함께 `preset`도 버림
- 말·아이콘 고르기: 카탈로그 있음 / renderer 카탈로그 없음 / 기록에 action 없음 / group 없음
- `collapsedSummary`: 위 '접힌 머리 요약'의 모든 규칙(단수·복수, 경로 없는 편집, 같은 프리셋 두 번, 세 묶음 상한과 `N more steps`, 단계 하나뿐인 줄, MCP 시작 줄, 실행 중 요약, 이전 기록, 접근 이름, 말줄임 우선순위)

## 형식 변경

- 대화 이벤트 JSONL v1에 activity와 `TurnStage`의 선택 필드 `preset`과 action 값 `preset`이 더해진다. v는 그대로다.
- 이전 빌드 호환의 근거는 코드에 있다. `store.ts`의 읽기 경로는 모르는 키를 막지 않고(ARCHITECTURE §7 "unknown keys are not refused"), `readable()`은 모르는 action을 버린다. 그래서 이전 빌드는 새 기록을 "Ran a command"로 읽는다.

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- **PRODUCT**: 아래 곳을 고친다.
  - §5 item 3 'Stages': 단계 말 목록에 "Reading preset <name>"·"Read preset <name>"과 Doan 명령의 말(U5)을 더한다.
  - 같은 절의 "every other call … reads as a command" 문장: 프리셋 읽기를 예외로 둔다.
  - 같은 절의 "no command text … is shown" 문장: 카탈로그 title은 명령 텍스트가 아니라는 점을 적는다.
  - §3 'Turn stages': provider가 명령 원문을 알려 줄 때만 프리셋 읽기를 보인다고 적는다.
  - §5 item 3 활동 줄의 접힌 머리 규칙: "N steps · +a −b"를 종류별 요약으로 바꾼다(U3). "otherwise shows its step count" 문장과 접근 이름 "6 steps, 42 lines added, 10 removed" 문장도 함께 고친다.
- **ARCHITECTURE**: 아래 네 절을 고친다.
  - §7 'Summaries': "never carry shell command text"에 카탈로그 id 예외를 적는다(U1).
  - 'Command actions': `ActivityAction` 목록(Doan 명령 action 포함)과 "Only a single known test or build command counts" 문장.
  - 'Design preset reads' 'Execution': "no cache"를 실행 중 메모로 바꾼다(U2). 'Conversations'의 "the app cannot show which preset a request will map to" 문장 옆에, 읽은 뒤에는 보인다고 적는다.
  - "unknown keys are not refused" 예외 목록에 `activity.preset`을 더한다.
- **DESIGN.md**: 'Accent places'와 Icon colour 행에 스레드 프리셋 단계 아이콘을 더한다(U4). `checks.test.ts`의 `violetAllowed`에 선택자를 더한다.

## Postmortem에서 가져온 함정

- 2026-12-05 "After Allow, an ACP turn indicator…": recorded ACP 순서를 `threadItems`와 `turnStatus`에 함께 넣어 테스트한다.
- 2026-12-05 "Menu icons and checks kept their grey…": `color`를 직접 지정한 SVG는 forced colours에서 그 색을 유지한다. 액센트 아이콘에 forced-colours 규칙을 두고 `forcedColors.test.ts`로 고정한다.
- 2026-11 `commandActions`는 display parse다. permission summary에 쓰지 않는다.
- 2026-11-16·17(실제 호출 형태): heredoc, `$(…)`, 반복문, 리다이렉트로 읽는 경우가 많다. 이런 호출은 "Ran a command"로 남는다(spec의 받아들인 한계).

## 한계

- `#`이나 그 밖의 셸 문자가 든 Doan 명령(예: `play` 셀렉터)은 "Ran a command"로 남는다.
- 활동 줄이 하나뿐인 턴에서는 접힌 머리의 "Edited N files"와 턴 끝 카드의 "N files changed"가 같은 개수를 겹쳐 보인다. 머리는 줄의 단계를, 카드는 턴의 파일을 세므로 둘 다 둔다(lead 결정).

- 셸 문법이 섞인 프리셋 읽기는 "Ran a command"로 남는다.
- 앱 실행 직후 CLI가 실패하면 그동안 읽은 프리셋은 "Ran a command"로 기록된다.
- 제목만 보고하는 ACP provider는 표시되지 않는다. ACP는 실제 계정으로 확인하지 않고 fixture replay 테스트로만 확인한다. vault의 sign-in은 복제하지 않는다.
- Claude 하위 에이전트의 읽기는 보이지 않는다.

## 초안 확인

- 2026-12-06 사용자가 초안(`.doan/canvases/00-upcoming/preset-read-activity.html`, develop `972919e5e`)을 확정했다. Doan 명령 아이콘은 중립색으로 둔다. 독립 리뷰를 두 번 받았고 두 번째에 통과했다.
