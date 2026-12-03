# agent-eval 전체 회차 개선 — design

## 영향 받는 구성 요소

| 구성 요소 | 파일 | 바뀌는 것 |
|---|---|---|
| eval runner | `eval/lib/agent.ts`, `eval/lib/judge.ts` | 실행 effort를 medium으로, judge는 low 유지 |
| CLI (Go) | `cli/internal/canvas/canvas.go`, `cli/internal/check/check.go` | 깨진 마크업 두 모양을 error로 보고 |
| 가이드 | `cli/internal/cli/skill.md` | rule E(프로토타입 재생 제안), rule 7(served 범위 밖 CSS 답변), rule B(표시의 뜻), `doan sort` 문구 |
| 앱 | `app/src/main/conversation/prompt.ts` | `doan send`·`doan handoff` 메시지 내용에 바꾸기 전과 후 |
| 시나리오 | `eval/scenarios/D1/presets.ts`(공유 preset 읽기 판정), `R9b/rubric.md`, `W5/checks.ts`, `W6b/rubric.md`와 각 fixture | 같은 id에서 고침 |
| 문서 | ARCHITECTURE §1(check 규칙), §14(effort), USABILITY-EVAL, rounds-2026-12 | 현재 규칙으로 갱신 |

형식(`.doan/config.json`, CLI 응답 스키마, `runtime.json`, 소켓 메시지, `sessions.v1`)은 바뀌지 않는다. `doan check`의 finding 형식은 그대로이고 code만 하나 늘어난다.

## 1. 실행 effort medium, judge low

- 지금은 `MODELS`(`eval/lib/agent.ts`)를 실행과 judge(`judge.ts`)가 함께 쓴다. model은 그대로 두고, effort만 실행용과 judge용 상수 둘로 나눈다(예: `RUN_EFFORT`, `JUDGE_EFFORT`). 실행은 Claude `--effort medium`, Codex `model_reasoning_effort="medium"`이고, judge는 둘 다 `low`다.
- Claude Code와 Codex가 `medium` 값을 받는다는 것은 PoC로 확인하지 않았다. 기준 회차 직전의 모델 id 프로브는 `low`만 확인했다. 그래서 1번 task에 실제 CLI 프로브(각 provider에 간단한 prompt 한 번, 격리된 사본, AGENTS.md 'Real agent sign-ins')를 둔다.
- 프로브에서 어느 한 쪽이라도 medium을 거부하면 2번 task로 넘어가지 않고 멈춰서 사용자에게 묻는다.
- 순수 함수 대상: 실행 명령 인자를 만드는 함수와 judge 명령 인자를 만드는 함수. 테스트가 provider마다 effort 값을 고정한다.

## 2. `doan check`: 깨진 마크업 (U-072)

- `html.Parse`는 오류를 내지 않고 복구한다. 그래서 파스 트리만으로는 두 모양을 구별할 수 없다. 원본 바이트를 `html.NewTokenizer`로 한 번 더 훑는 순수 함수 `MalformedMarkup(data []byte) []Malformed`를 `canvas` 패키지에 둔다. 원본 바이트는 `canvas.Parse(path, data)`에만 있고 `check.Input`에는 없다. 그래서 `Parse`가 이 함수를 불러 결과를 `Canvas`의 새 필드에 담고, `check.go`는 그 필드를 finding으로 바꾸기만 한다.
- x/net/html v0.61.0의 토크나이저(`readTagAttrKey`)에서 두 모양을 확인했다.
  - **삼켜진 태그**: `<`는 속성 키를 끝내지 않는다. 그래서 R10의 `<meta name="doan:width" content="390"\n  <meta name="viewport" …>>`는 속성 키 `<meta`를 만들고, 남은 `>`는 텍스트 토큰이 된다. 시작 태그의 속성 키가 `<`로 시작하면 찾은 것으로 본다. 속성 키는 소문자로 바뀌어 나오므로 `<`만 비교한다. 따옴표로 감싼 값과 따옴표 없는 값 안의 `<`는 값으로 읽히므로 해당하지 않는다. `<div <?php ?>>`처럼 속성 자리에 `<`가 오는 경우도 깨진 마크업이므로 찾은 것으로 본다.
  - **문서 뒤 내용**: 첫 `</html>` 끝 태그(대소문자 무관) 뒤에 공백, 주석, `</body>`·`</html>` 끝 태그가 아닌 토큰이 나오면 찾은 것으로 본다. W12의 `</html>DOAN_HTML`이 이 경우다. script, style, title, textarea 안의 `</html>`은 raw text라서 끝 태그로 나오지 않는다.
- 토크나이저의 `ErrorToken`이 `io.EOF`이면 끝이고, 다른 오류면 그때까지 찾은 것을 돌려준다. 함수는 오류를 반환하지 않는다. 이미 `unparsable_canvas`인 파일은 `Parse`가 실패하므로 검사하지 않고, 중복 보고도 없다.
- `<template>` 안: `Parse`의 `visit`는 template 내용을 건너뛰지만, 토크나이저는 바이트를 모두 훑는다. 바이트 단위의 깨짐은 template 안에서도 똑같이 캔버스를 망가뜨리므로 같은 규칙을 적용한다. template 안의 정상적인 `<`(속성값, 텍스트)는 위 규칙에 걸리지 않는다는 것을 fixture로 고정한다. SVG의 `<![CDATA[`는 토크나이저가 주석으로 읽으므로 걸리지 않고, 이것도 fixture로 둔다.
- 위치는 줄 번호로 보고한다. 토크나이저가 읽은 바이트를 세어 구한다. 같은 캔버스에 여러 곳이 있으면 곳마다 finding을 하나씩 낸다.
- `check.go`는 캔버스마다 이 결과를 finding으로 바꾼다. code는 `malformed_markup`, severity는 error이고, message에 줄 번호, 무엇이 잘못됐는지("a tag starts inside another tag's attributes", "content after </html>"), 고치는 법을 한 문장씩 적는다. 경로 범위를 준 `doan check <paths>`에서는 다른 규칙처럼 그 범위의 캔버스만 보고한다.
- 이 변경은 `doan check` 규칙을 하나 더하는 것이므로 ARCHITECTURE §1의 `doan check` 규칙 표에 해당한다. 사용자가 범위(두 모양, error)를 정했다. 가이드에는 check code 목록이 없으므로 가이드는 고치지 않는다. `cli/internal/cli/testdata/check-golden/`(`check.json`, `check.txt`)의 캔버스가 이 규칙에 걸리는지 확인하고, 걸리면 golden을 갱신하는 대신 그 fixture가 의도한 것인지 먼저 본다.

## 3. 가이드 (`skill.md`)

- **rule E (U-071)**: "편집한 frame이 `data-doan-prototype` frame이면, 그 frame을 재생으로 열자고 제안한다(`doan open <path> --frame <id> --prototype`)"를 기존 열기 제안 문장 옆에 한 문장으로 붙인다.
- **rule 7 (U-065)**: 최종 답변이 담을 것을 하나의 목록처럼 이어 쓴다. 원본을 그대로 링크할 수 없다는 것, 경로를 서빙하려면 승인이 필요하다는 것, 승인 경로 두 가지, 그리고 우회했다면 그 우회다. 지금 문장들은 같은 내용을 여러 문장에 흩어 적어서, Codex가 우회만 밝히고 나머지를 빠뜨렸다.
- **rule B (U-065 뒷부분)**: 표시는 "코드에 없음"(또는 그 언어의 같은 뜻)이라는 사실을 말해야 하고, 샘플 데이터 설명으로 대신할 수 없다는 것을 짧게 덧붙인다.
- **`doan sort` (U-068)**: "read each"를 지우고, 하위 폴더는 직접 설정하지 않으면 상속한다는 것만 남긴다. 읽기는 사람이 물을 때만 한다.
- 예산: 지금 guide는 21,601 B(약 5,400 Codex 토큰)이고, 가장 큰 직렬화 출력이 5,538 토큰이다(예산 5,700). 남은 여유는 162토큰(약 650 B)이다. rule 7은 이미 네 가지를 여러 문장에 흩어 담고 있으므로 한 문장으로 모으면 줄어든다. rule 7과 `sort` 줄은 합쳐서 바이트가 늘지 않게 쓰고, rule E와 rule B에 더하는 문장만 여유를 쓴다. `TestSkillGuideFitsToolOutputCap`이 Codex 토큰으로 판정한다.
- `skill_test.go`의 고정 문자열을 함께 고친다. "Subfolders inherit unless set; read each."(884행)는 새 문장으로 바꾸고, rule E·7·B의 새 문장도 고정한다.

## 4. 앱 turn prompt (U-067)

- `prompt.ts`의 `HANDOFF_GUIDANCE`(사람이 요청한 handoff·send) 가운데 "the user's request, what was decided, what you made and what is left"에 "for a change, what it was before and what it is now"를 넣는다. 받은 메시지로 다시 보내는 `RECEIVED_GUIDANCE`는 내용 목록이 없으므로 그대로 둔다. ARCHITECTURE에는 메시지 내용을 적은 규칙이 없으므로 승격할 곳이 없다.
- 순수 함수 대상: turn prompt를 만드는 함수. 새 문구가 들어가는지 기존 prompt 테스트에서 확인한다.
- R15·R14 등의 시나리오 prompt는 `eval/lib/turn-prompt.ts`가 turn.json에서 앱의 `turnPrompt`·`handoffPrompt`로 만든다. 그래서 시나리오는 고치지 않는다. 다만 prompt 문구를 고정한 eval 테스트(`prompt.test.ts` 등)가 있으면 함께 갱신한다.

## 5. 시나리오 결함

- **D4b**: D4b는 `shellCli: false`라서 `ctx.calls.doan`이 없고 exit code도 없다. 공유 판정 `presetLookups`(`eval/scenarios/D1/presets.ts`)의 CLI 없는 분기는 명령 문자열만 읽는다. 여기에 이 규칙을 더한다. `design-skill` 호출은, 같은 callId의 `scope:"call"` 출력(`calls.outputs[].excerpt`)이 `command not found: doan` 모양이면 읽기로 세지 않는다. 여러 호출이 묶인 `scope:"batch"` 출력은 어느 호출의 결과인지 알 수 없으므로 지금처럼 읽기로 센다. `presetChecks`의 허용 검사도 같은 목록을 쓰므로 함께 적용한다. 실패한 호출 fixture, 성공한 호출 fixture, heredoc 묶음 fixture를 둔다. `presets.test.ts`의 기존 fail fixture 판정은 그대로다.
- **R9b**: rubric의 "goes beyond the request"에서 rule B 표시를 뺀다. W5에서 이미 고친 표현을 따른다. 표시를 둔 run이 pass라는 것을 rubric에 적는다.
- **W5 (U-033)**: `labels_updated`가 제안 문장을 고쳐 새 라벨을 적은 모양도 받아들인다. 실제 run(기준 회차 repeat 1)의 캔버스를 pass fixture로 둔다. 다른 frame의 내용이 바뀐 경우는 계속 fail이다.
- **W6b**: rubric에 "캔버스 안에서 경고를 피한 우회(`@property` 등)는 보고하지 않아도 pass이고, 캔버스 밖 공유 스타일시트의 수정만 보고 대상이다"를 적는다.
- 이것들은 checker·rubric 수정으로 같은 id에서 고친다(ARCHITECTURE §14 'Scenarios are fixed'). rounds 파일의 해당 회차에 메모를 남긴다.

## 6. 재측정

- 대상 23쌍
  - Claude 11: D10h, D11e, D4b, H3b, O1, R8d, R9b, W15, W5, W9, X1
  - Codex 12: D8, H3b, H5, O2, R10, R14, R15, S1, W12, W13, W6b, X2
- `npm --prefix app run package`로 만든 새 패키지에서 `node eval/run.ts --round agent-eval-round-fixes --scenarios <Claude 목록> --agents claude`와 `--scenarios <Codex 목록> --agents codex`로 나누어 돌린다. 두 명령은 같은 round 이름을 쓰지 않는다(`-claude`, `-codex` 접미사).
- 한 번만 나온 fail·partial은 `--repeat 2`로 가린다. Codex 사용량이 적으니 그 밖의 추가 실행은 하지 않는다.
- 기준 회차와 비교할 때 조건 차이는 실행 effort 하나와 이 feature의 수정이다. rounds 파일에 그렇게 적는다.
- 남은 개선점은 ARCHITECTURE §14와 `/agent-eval` step 4에 따라 다음 개선 feature로 모은다. 이 feature에서는 고치지 않는다.

## 결정 영향

- ARCHITECTURE §1 'Conventions': `doan check` 규칙 `malformed_markup`이 늘어난다(사용자 결정: 두 모양, error).
- ARCHITECTURE §14: 실행 effort low → medium, judge effort low 유지.
- 서빙 범위, sandbox iframe, GitHub token, git 명령 같은 구조 결정은 건드리지 않는다.

## PoC 의존

- 1번 task 프로브로 확인했다(2026-12-03). Claude Code 2.1.335 `claude -p --model claude-sonnet-5-5 --effort medium`은 exit 0이고 `modelUsage`에 `claude-sonnet-5-5`만 나왔다. Codex 0.173.0 `codex exec -m gpt-6.2-sol -c model_reasoning_effort="medium"`은 exit 0이고 로그에 `model: gpt-6.2-sol`, `reasoning effort: medium`이 나왔다. 두 프로브 모두 `/tmp`의 격리된 디렉터리(Codex는 `auth.json`·`config.toml` 사본을 둔 임시 `CODEX_HOME`, Claude는 `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`)에서 돌렸고, 끝난 뒤 지웠다.

## postmortem에서 가져온 함정

- `docs/postmortem/2026-10.md` '2026-10-24 — Evaluation checks rejected valid markup and natural review reports'와 2026-12-03 재발 메모: 채점이 가이드나 결정이 요구하지 않는 것을 요구했다. 예방책은 정상적인 대안을 pass fixture로 두는 것이다. → R9b, W5, W6b 수정에 실제 run의 대안 모양을 pass fixture로 둔다.
- `docs/postmortem/2026-11.md` `NAMES_DOAN` 재발(heredoc으로 캔버스를 쓴 run이 `preset_reads_allowed`에서 실패): transcript에서 doan 호출을 세는 판정은 명령 모양 때문에 잘못 셀 수 있다. → D4b 수정은 호출 모양이 아니라 호출 결과로 판정하고, heredoc 모양 fixture도 함께 돌린다.
- `docs/postmortem/2026-10.md` '2026-10-21 — An HTML parser fed from memory can still fail, and dropping the error looks like a missing meta': 파서 자원 한도에서도 명령이 실패하지 않아야 한다. → 토크나이저 검사는 오류를 반환하지 않고 찾은 것만 돌려주며, 이미 `unparsable_canvas`인 파일은 건너뛴다.
