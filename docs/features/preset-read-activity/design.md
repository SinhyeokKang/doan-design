# 스레드에 프리셋 읽기 표시 — design

spec '바뀌는 결정' U1–U4(사용자 결정)를 따른다.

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
    - 색은 `--text-accent`(U4)다. `.activity-steps li svg`의 기본 `--text-subtle`에서 이 단계만 바꾼다. forced-colours 규칙을 두고(postmortem 2026-12-05 "Menu icons and checks kept their grey…"), dark에서도 확인한다.
- **초안**: `.doan/canvases/00-upcoming/preset-read-activity.html`. 구현 뒤 `04-conversation/`으로 옮긴다.

## Doan 명령 판정 (U5)

- `commandAction`이 맨 `doan <명령>`(첫 단어 `doan`, 절대 경로 아님)을 표의 action으로 바꾼다: `doan-check`, `doan-ls`, `doan-active`, `doan-render`, `doan-export`, `doan-open`, `doan-play`, `doan-work`, `doan-presets`. 뒤 인자는 `PLAIN`을 만족하면 무엇이든 받되 기록하지 않는다.
- `ActivityAction`과 `ACTIVITY_ACTIONS`(command 종류)에 이 값을 더한다. 이전 빌드는 모르는 action을 버리므로 "Ran a command"로 읽는다.
- renderer `ACTION_WORDS`에 말(spec U5 표)을 더하고, 단계 아이콘은 Doan 명령 공통 아이콘(중립)이다.
- 체인 링크(handoff·send·sort 은퇴)가 병합되면 그 명령은 CLI에서 사라지므로 표에 넣지 않는다.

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
- 접힌 활동 줄 머리(U3): 줄의 단계를 종류별로 묶어 요약한다. 프리셋 읽기는 첫 이름과 `+N`, 편집은 파일 수(`Edited N files`), 읽기는 `Read N files`, 테스트·빌드는 한 번(`Ran tests`, `Ran a build`), 목록·검색은 `Listed files`·`Searched files`, 그 밖의 명령은 `Ran N commands`, MCP·기타는 개수로 적는다. 뒤에는 지금의 줄 수(`+a −b`)가 온다. 순서(시안: 프리셋 → 편집 → 테스트·빌드 → 명령 → 읽기·목록·검색 → 기타), 보일 항목 수의 상한과 나머지를 `· N more`로 접는 규칙, 좁은 폭의 말줄임은 초안에서 정하고 `/design-sync`로 맞춘다. 요약은 순수 함수(`collapsedSummary`)로 뗀다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- `commandAction`(Doan 명령): 표의 명령마다 맨 호출, 인자 있는 호출(`doan render a.html --frame x`), 셸 문법 섞임, 절대 경로, 표에 없는 명령(`doan init`, `doan skill`)
- `commandAction`(프리셋)
  - 받는 경우: 받는 형태 3가지, Codex 래퍼(`/bin/zsh -c '…'`, `-lc`)
  - 받지 않는 경우: 절대 경로 `doan`, `--`, 다른 인자, `&&`, 리다이렉트(`> /tmp/x`, `2>&1`), `$(…)`, 앞의 `env`·`timeout`, 줄 이음, `doan design-skill`(id 없음), `doan skill`, 다른 실행 파일 이름(`doan2`), 대문자
- id 검증: 메모 있음·없음·빈 메모
- `codexCommandActivity({command: "/bin/zsh -c 'doan design-skill clarify --json'", commandActions: [{type: "unknown", …}]})`
- ACP: `rawInput.command`, Antigravity의 `rawInput.CommandLine`, 제목만 있는 경우, 업데이트 사이에 명령이 바뀌는 경우(`inputAction`은 마지막 `rawInput`을 따른다), 실행 중 `TurnStage.preset`
- store: append 검증 경계, `readable()`가 모르는 action과 함께 `preset`도 버림
- 말·아이콘 고르기: 카탈로그 있음 / renderer 카탈로그 없음 / 기록에 action 없음 / group 없음
- `collapsedSummary`: 단계 종류별 묶음과 개수, 프리셋 0·1·여러 개(같은 프리셋 두 번은 한 번), 같은 파일을 여러 번 편집(파일 수로 센다), 상한을 넘는 항목의 `N more`, 단계 하나뿐인 줄, 이전 기록(action 없음), 접근 이름

## 형식 변경

- 대화 이벤트 JSONL v1에 activity와 `TurnStage`의 선택 필드 `preset`과 action 값 `preset`이 더해진다. v는 그대로다.
- 이전 빌드 호환의 근거는 코드에 있다. `store.ts`의 읽기 경로는 모르는 키를 막지 않고(ARCHITECTURE §7 "unknown keys are not refused"), `readable()`은 모르는 action을 버린다. 그래서 이전 빌드는 새 기록을 "Ran a command"로 읽는다.

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- **PRODUCT**: 아래 네 곳을 고친다.
  - §5 item 3 'Stages': 단계 말 목록에 "Reading preset <name>"·"Read preset <name>"과 Doan 명령의 말(U5)을 더한다.
  - 같은 절의 "every other call … reads as a command" 문장: 프리셋 읽기를 예외로 둔다.
  - 같은 절의 "no command text … is shown" 문장: 카탈로그 title은 명령 텍스트가 아니라는 점을 적는다.
  - §3 'Turn stages': provider가 명령 원문을 알려 줄 때만 프리셋 읽기를 보인다고 적는다.
  - §5 item 3 활동 줄의 접힌 머리 규칙: "N steps · +a −b"를 종류별 요약으로 바꾼다(U3).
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

- 셸 문법이 섞인 프리셋 읽기는 "Ran a command"로 남는다.
- 앱 실행 직후 CLI가 실패하면 그동안 읽은 프리셋은 "Ran a command"로 기록된다.
- 제목만 보고하는 ACP provider는 표시되지 않는다. ACP는 실제 계정으로 확인하지 않고 fixture replay 테스트로만 확인한다. vault의 sign-in은 복제하지 않는다.
- Claude 하위 에이전트의 읽기는 보이지 않는다.
