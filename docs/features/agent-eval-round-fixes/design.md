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

- 지금은 `MODELS`(`eval/lib/agent.ts`) 하나를 실행과 judge가 함께 쓴다. 이를 실행용과 judge용 둘로 나눈다. 실행은 Claude `--effort medium`, Codex `model_reasoning_effort="medium"`이고, judge는 둘 다 `low`다.
- Claude Code와 Codex가 `medium` 값을 받는다는 것은 PoC로 확인하지 않았다. 기준 회차 직전의 모델 id 프로브는 `low`만 확인했다. 그래서 1번 task에 실제 CLI 프로브(각 provider에 간단한 prompt 한 번, 격리된 사본, AGENTS.md 'Real agent sign-ins')를 둔다.
- 순수 함수 대상: 실행 명령 인자를 만드는 함수와 judge 명령 인자를 만드는 함수. 테스트로 effort 값을 고정한다.

## 2. `doan check`: 깨진 마크업 (U-072)

- `html.Parse`는 오류를 내지 않고 복구한다. 그래서 파스 트리만으로는 두 모양을 구별할 수 없다. 원본 바이트를 `html.NewTokenizer`로 한 번 더 훑어 아래 두 가지를 찾는 순수 함수 `MalformedMarkup(data []byte) []Malformed`를 `canvas` 패키지에 둔다.
  - **삼켜진 태그**: 시작 태그의 속성 이름이 `<`로 시작한다. R10의 `<meta name="doan:width" content="390"\n  <meta name="viewport" …>>`는 토크나이저에서 속성 `<meta`가 된다.
  - **문서 뒤 내용**: `</html>` 끝 태그 다음에 공백이 아닌 텍스트나 태그가 있다. W12의 `</html>DOAN_HTML`이 이 경우다. 주석은 제외한다.
- 위치는 줄 번호로 보고한다(토크나이저가 읽은 바이트 수로 센다). `<template>` 안도 같은 규칙을 적용한다. 바이트 단위의 문제라서 template 여부와 상관이 없다.
- `check.go`는 캔버스마다 이 결과를 finding으로 바꾼다. code는 `malformed_markup`, severity는 error이고, message에 줄 번호와 무엇이 잘못됐는지("a tag starts inside another tag's attributes", "content after </html>")를 적는다. 고치는 법도 한 문장으로 붙인다.
- `<script>`·`<style>` 안의 텍스트는 토크나이저가 raw text로 읽으므로, 그 안의 `<`는 속성 이름이 되지 않아 오탐이 생기지 않는다. 테스트 fixture에 이 경우를 넣는다.
- 이 변경은 `doan check` 규칙을 하나 더하는 것이므로 ARCHITECTURE §1 'Conventions'에 해당한다. 사용자가 범위(두 모양, error)를 정했다. 가이드에 check code 목록이 있으면 함께 고치고, `TestSkillGuideMatchesCLIRules`가 그 목록을 맞춘다.

## 3. 가이드 (`skill.md`)

- **rule E (U-071)**: "편집한 frame이 `data-doan-prototype` frame이면, 그 frame을 재생으로 열자고 제안한다(`doan open <path> --frame <id> --prototype`)"를 기존 열기 제안 문장 옆에 한 문장으로 붙인다.
- **rule 7 (U-065)**: 최종 답변이 담을 것을 하나의 목록처럼 이어 쓴다. 원본을 그대로 링크할 수 없다는 것, 경로를 서빙하려면 승인이 필요하다는 것, 승인 경로 두 가지, 그리고 우회했다면 그 우회다. 지금 문장들은 같은 내용을 여러 문장에 흩어 적어서, Codex가 우회만 밝히고 나머지를 빠뜨렸다.
- **rule B (U-065 뒷부분)**: 표시는 "코드에 없음"(또는 그 언어의 같은 뜻)이라는 사실을 말해야 하고, 샘플 데이터 설명으로 대신할 수 없다는 것을 짧게 덧붙인다.
- **`doan sort` (U-068)**: "read each"를 지우고, 하위 폴더는 직접 설정하지 않으면 상속한다는 것만 남긴다. 읽기는 사람이 물을 때만 한다.
- 예산: 지금 guide는 21,601 B(약 5,400 Codex 토큰)이고, 가장 큰 직렬화 출력이 5,538 토큰이다(예산 5,700). 늘릴 수 있는 여유는 160토큰 남짓이라서 위 변경은 기존 문장을 줄이는 것과 함께 해야 한다. `TestSkillGuideFitsToolOutputCap`이 판정한다.

## 4. 앱 turn prompt (U-067)

- `prompt.ts`의 handoff/send 줄 "the user's request, what was decided, what you made and what is left"에 "for a change, what it was before and what it is now"를 넣는다.
- 순수 함수 대상: turn prompt를 만드는 함수. 새 문구가 들어가는지 기존 prompt 테스트에서 확인한다.
- R15·R14 등의 시나리오 prompt는 이 함수로 만들어지므로(`turnPrompt` from turn.json) 따로 고칠 필요가 없다. 다만 시나리오 fixture에 prompt 문구를 그대로 박아 둔 테스트가 있으면 함께 갱신한다.

## 5. 시나리오 결함

- **D4b**: 공유 판정(`eval/scenarios/D1/presets.ts`)이 `doan design-skill <id>` 호출을 셀 때, 출력이 `command not found` 등 실행 실패인 호출은 읽기로 세지 않는다. 판정 기준은 transcript의 호출 결과(종료 코드나 출력)다. 실패한 호출 fixture와 성공한 호출 fixture를 함께 둔다.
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

- Claude Code 2.1.334의 `--effort medium`과 Codex 0.173의 `model_reasoning_effort="medium"`이 `claude-sonnet-5-5`와 `gpt-6.2-sol`에서 받아들여지는지 확인되지 않았다. 1번 task의 프로브가 먼저다.

## postmortem에서 가져온 함정

- `docs/postmortem/2026-10.md` '2026-10-24 — Evaluation checks rejected valid markup and natural review reports'와 2026-12-03 재발 메모: 채점이 가이드나 결정이 요구하지 않는 것을 요구했다. 예방책은 정상적인 대안을 pass fixture로 두는 것이다. → R9b, W5, W6b 수정에 실제 run의 대안 모양을 pass fixture로 둔다.
- `docs/postmortem/2026-11.md` `NAMES_DOAN` 재발(heredoc으로 캔버스를 쓴 run이 `preset_reads_allowed`에서 실패): transcript에서 doan 호출을 세는 판정은 명령 모양 때문에 잘못 셀 수 있다. → D4b 수정은 호출 모양이 아니라 호출 결과로 판정하고, heredoc 모양 fixture도 함께 돌린다.
- `docs/postmortem/2026-10.md` '2026-10-21 — An HTML parser fed from memory can still fail, and dropping the error looks like a missing meta': 파서 자원 한도에서도 명령이 실패하지 않아야 한다. → 토크나이저 검사는 오류를 반환하지 않고 찾은 것만 돌려주며, 이미 `unparsable_canvas`인 파일은 건너뛴다.
