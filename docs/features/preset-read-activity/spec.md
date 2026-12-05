# 스레드에 프리셋 읽기·Doan 명령 표시 — spec

## 사용자

- **사람**(앱 대화 스레드를 보는 사람): 에이전트가 어떤 Doan 디자인 프리셋을 읽었는지, 어떤 Doan 명령을 실행했는지 활동 줄에서 바로 본다. 접힌 줄 머리만 봐도 그 줄에서 무슨 일이 있었는지 종류별로 안다. 지금은 셸 명령이 모두 "Ran a command"이고 접힌 머리는 "N steps"뿐이다.
- **에이전트**: 바뀌는 것이 없다. 지금처럼 `doan design-skill <id>`로 읽는다(`PRESET_GUIDANCE`).

## 문제 (관찰된 사실)

- 에이전트는 프리셋을 셸 명령 `doan design-skill <id>`로 읽는다(`app/src/main/conversation/prompt.ts` `PRESET_GUIDANCE`).
- 스레드는 셸 명령의 원문을 보여 주지 않는다. 그래서 테스트·빌드(`commandAction`)가 아니면 "Running a command"/"Ran a command"로만 나온다(PRODUCT §5 item 3 'Turn indicator' 'Stages').
- 그래서 사람은 에이전트가 프리셋을 골랐는지, 어떤 것을 골랐는지 스레드에서 알 수 없다.

## 완료 조건

1. Doan CLI의 `doan design-skill <id>` 한 번만 있는 셸 호출은 활동 줄에서 "Reading preset <이름>"(실행 중)과 "Read preset <이름>"(끝남)으로 읽힌다(사용자 결정).
   - <이름>은 컴포저 프리셋 목록이 쓰는 카탈로그 title이다(예: "Read preset Clarify copy"). 따옴표 없이 쓰고, 긴 title은 말줄임한다.
   - 아이콘은 그 프리셋 그룹의 아이콘이고, 액센트 색으로 칠한다(사용자 결정). 컴포저 프리셋 목록의 액센트 아이콘 타일과 같은 색이다. 그룹이 없는 프리셋(오래된 CLI)은 컴포저처럼 기본 프리셋 아이콘이다.
   - 아이콘은 장식(`aria-hidden`)이고, 접근 이름은 말 그대로다. 색은 정보를 더하지 않는다. forced colours에서는 다른 단계 아이콘과 같은 시스템 색이다.
   - 조건은 `commandAction`의 테스트·빌드 규칙과 같다. 다른 명령과 섞인 호출(`&&`, `|`, `;`, 리다이렉트, `$(…)`, 환경 변수 접두어, 반복문)은 지금처럼 "Ran a command"다. postmortem과 eval 기록에 따르면 실제 읽기 중 일부는 이런 형태라 "Ran a command"로 남는다. 이것은 받아들인 한계다.
   - 받는 형태: 맨 `doan`(절대 경로 아님), `design-skill`, id, 그리고 앞이나 뒤의 `--json`. `--`나 다른 인자가 있으면 아니다.
2. 턴 표시기는 실행 중 "Reading preset <이름>"을 쓴다(다른 도구 단계와 같이 `<Provider> is` 접두 없음). 표시기에는 단계 아이콘이 없다(provider 로고, 말, 시간). 프리셋 읽기는 CLI 한 번이라 금방 끝나므로, 주된 표시는 끝난 단계의 "Read preset <이름>"이다.
3. 카탈로그에 없는 id는 "Ran a command"다. id 없는 목록 호출은 U5에 따라 "Listed presets"다.
4. 명령이 실패해도(거부, CLI 오류, `app_not_running`) 말은 "Read preset <이름>"이고, U5의 Doan 명령도 같다. 지금 "Ran tests"가 통과 여부를 말하지 않는 규칙과 같다. 이 말은 읽기를 시도했다는 기록이지, 읽기에 성공했다는 보증이 아니다.
5. 다시 연 대화와 재시작 뒤에도 같은 말로 읽힌다. 이 기능 전에 기록된 단계는 지금처럼 "Ran a command"로 읽힌다.
6. 명령 원문은 스레드에 보이지 않는다. 기록에 남는 것은 카탈로그에 있는 프리셋 id뿐이다.
7. 같은 결과가 Claude Code, Codex, 그리고 명령 원문을 보고하는 ACP provider에서 나온다. ACP의 실행 중 표시기도 같은 말을 쓴다. ACP provider가 원문 없이 제목만 보고하면 지금처럼 "Ran a command"다. PRODUCT에 "provider가 명령 원문을 알려 줄 때만"이라고 적는다.
   - main이 확인한 id인데 renderer가 카탈로그를 읽지 못했으면 "Read preset <id>"와 기본 프리셋 아이콘으로 읽는다.
8. 캔버스 패널, Overview, 프로토타입 창의 스레드가 모두 같은 규칙을 따른다.
9. 접힌 활동 줄의 머리는 줄 안의 단계를 종류별로 요약한다(U3). 규칙은 design.md '접힌 머리 요약'을 따른다. 머리는 글만이고 아이콘을 두지 않는다(사용자 결정). 프리셋 액센트 아이콘은 펼친 단계에만 있다. 실행 중에 줄이 스피너로 돌며 표시기를 따르는 규칙은 그대로다.
10. 화면 낭독기의 단계 알림("is running a command")은 지금처럼 종류 단위로 남는다.

## 바뀌는 결정 (사용자 결정)

- U1. 기록에는 카탈로그로 확인한 프리셋 id만 남긴다. ARCHITECTURE §7 "activity와 stage summary에는 셸 명령 텍스트를 싣지 않는다" 불변식에 이 예외를 둔다.
- U2. main은 앱이 실행되는 동안 프리셋 카탈로그를 메모한다. 턴을 준비할 때 메모가 비어 있으면 읽어 채운다. ARCHITECTURE 'Design preset reads'의 "no cache"를 바꾼다.
- U3. 접힌 활동 줄 머리는 프리셋만이 아니라 줄 안의 단계를 종류별로 요약한다(사용자 결정, 접힌 줄 다양화). 대상은 지금 있는 단계 종류다: 프리셋 읽기, 편집, 읽기, 테스트, 빌드, 목록, 검색, 그 밖의 명령, MCP·기타. 머리 예는 `Preset Clarify copy · Edited 3 files · Ran tests · +12 −3`이다(머리에서는 `Preset <title>`, 펼친 단계는 `Read preset <title>`, 사용자 결정). 순서, 개수 상한, 말줄임 규칙은 초안(T1)에서 정한다. PRODUCT의 접힌 머리 규칙("N steps · +a −b")이 바뀐다. 일반 개발 명령(git, lint 등)의 추가 인식은 이번 범위가 아니다(사용자 결정).
- U5. Doan CLI 명령도 "Ran a command" 대신 자기 말로 읽는다(사용자 결정). 판정은 프리셋과 같다: 맨 `doan <명령>` 단독 호출만, 셸 문법 없음. 기록에는 고정된 action 값만 남고, 경로·frame id 같은 인자는 남기지 않는다. 그래서 U1의 예외는 프리셋 id 하나뿐이다. 대상과 말(시안, 초안과 `clarify` preset으로 확정):

  | 명령 | 실행 중 | 끝남 |
  |---|---|---|
  | `doan check` | Checking canvases | Checked canvases |
  | `doan ls` | Listing canvases | Listed canvases |
  | `doan active` | Reading the selection | Read the selection |
  | `doan render` | Rendering a preview | Rendered a preview |
  | `doan export` | Exporting a canvas | Exported a canvas |
  | `doan open` | Opening a canvas in Doan | Opened a canvas in Doan |
  | `doan play open`, `doan play <session> …` | Playing a prototype | Played a prototype |
  | `doan work start·update·done` | Updating work status | Updated work status |
  | `doan design-skill`(id 없음) | Listing presets | Listed presets |

  판정(사용자 결정 포함): 맨 `doan`이 첫 단어이고 명령이 둘째 단어여야 한다(`doan --json ls`처럼 CLI가 거부하는 형태는 아니다). 하위 명령은 화이트리스트(`work start|update|done`, `play open|<session>`)다. `--help`·`-h`가 있거나 `doan help`면 아니다. Doan 명령에 한해 `$`·백틱·`\`가 없는 따옴표 인자(`--note "…"`)를 받는다(사용자 결정). 인자는 기록하지 않는다. `#`이 든 `play` 셀렉터처럼 그 밖의 형태는 받아들인 한계다. 말은 시도의 기록이다(완료 조건 4). 최종 말은 초안에서 `clarify` preset으로 확정한다.

  `doan skill`(guide), `doan init`·`config`·`remove`·`onboarding`·`help`는 지금처럼 "Ran a command"다. 아이콘은 Doan 명령 공통 아이콘(중립색)이고, 액센트는 프리셋에만 쓴다. 공통 아이콘은 Doan 마크를 lucide 아이콘과 같은 2px 선 윤곽으로 다시 그린 것이다(사용자 결정, 초안 A안). `doan play`의 말은 제품이 프로토타입에 쓰는 동사 "play"에 맞춰 "Playing a prototype"·"Played a prototype"이다(사용자 결정). 접힌 머리 요약(U3)에서 Doan 명령은 design.md 규칙으로 센다.
- U4. DESIGN.md 'Accent places'와 Icon colour 행에 스레드의 프리셋 단계 아이콘을 더한다.

## 비목표

- `doan skill`(Doan guide) 읽기는 표시하지 않는다(사용자 결정).
- 별도 칩이나 카드는 만들지 않는다(사용자 결정).
- 에이전트가 프리셋을 실제로 적용했는지는 표시하지 않는다. 앱은 그것을 알 수 없다.
- 컴포저의 프리셋 선택 UI는 바꾸지 않는다.
- 사이드바 대화 미리보기의 "Running a command"는 그대로다(test·build와 같다).
- Claude 하위 에이전트가 읽은 프리셋은 보이지 않는다(하위 에이전트 프레임은 무시한다).
- guide와 `PRESET_GUIDANCE`는 바뀌지 않으므로 `/agent-eval` 대상이 아니다.
