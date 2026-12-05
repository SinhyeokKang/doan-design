# 앱 control 도구 평가 루틴 — design

## 영향 받는 컴포넌트

- **eval** (`eval/control/`, 사용자 결정): 새 runner와 시나리오를 여기에 둔다. 판정(`judge.ts`), 회차 디렉터리, 기록 형식 같은 공용 부분은 `eval/lib/`을 다시 쓴다.
- **runtime 지원** (`app/runtime/`): 격리 환경(`isolatedEnv`)과 real-state 비교를 그대로 쓴다.
- **잴 대상**: 지금 체크아웃의 코드다(develop, 또는 PR 브랜치). runner는 그 체크아웃을 빌드(`npm --prefix app run build`, CLI는 `go build`)해서 Playwright `_electron`으로 띄운다. 설치된 Doan.app이나 패키징된 앱은 쓰지 않는다. 서명, Keychain, LaunchServices처럼 패키징된 앱에만 있는 차이는 재지 않는다.
- **skill** (사용자 결정): 새 skill `/control-eval`. `.agents/skills/control-eval/SKILL.md`와 `.claude/skills/control-eval` 링크.
- **문서**: AGENTS.md 'Workflow'·'Commands', ARCHITECTURE §14, BACKLOG 27행, USABILITY-EVAL.md.
- **앱 코드**: 바꾸지 않는다. 측정만 한다.

## 실행 구조

출발점은 `.scratch/runtime-test/mcp-nl-probe/tools.mjs`다. 지금 동작이 검증된 부분은 다음과 같다.

- 격리된 userData로 앱을 띄우고, renderer를 거쳐 canvas를 연다. 창은 포커스를 받지 않는다.
- 대화를 시작하고 턴을 보낸다.
- 승인 카드에 허용 목록으로 답한다. 시나리오가 허용하지 않은 도구는 거부한다.
- 턴이 끝나면 도구 호출, 카드, 창 호출(`window.show`/`focus`/`moveTop`, `app.focus`), 선택 전후, 답변을 기록한다.

이를 고정된 runner로 옮긴다.

- **시나리오 형식**: `eval/control/scenarios/<id>/`에 `scenario.json`, `rubric.md`, `checks.ts`를 둔다. `scenario.json`에는 prompt(한국어), 사전 상태(선택, 열린 canvas, 패널), 허용 도구 목록, 거부할 도구 패턴, 권한 모드(Default/Plan)를 담는다. `/agent-eval`처럼 첫 회차를 기록한 뒤로 시나리오는 고정되고, 바뀌면 새 id를 받는다.
- **seed**: 시나리오마다 fixture repo(canvas 한두 개, frame과 element ID가 정해진 것)를 임시 디렉터리에 복사한다.
- **한 실행 = 새 대화 하나**: 앞 턴의 영향을 받지 않게 한다. 다만 probe에서 본 "select 다음 턴의 locate 오선택"처럼 순서가 문제인 경우는 여러 턴짜리 시나리오로 따로 둔다.
- **판정**: 자동 체크(호출 도구, 호출 수 상한, 창 호출 0, 선택 불변 등)와 judge(다른 계열, 답변이 도구 결과와 맞는지)를 함께 쓴다. 모델과 effort는 `/agent-eval`의 `MODELS`·`RUN_EFFORT`·`JUDGE_EFFORT`를 따른다.
- **real-state**: 실행 전후로 `app/runtime/real-state.ts`를 비교한다. 지금 켜 둔 Doan.app의 변경과 구분하기 위해, 바뀐 파일에 이 실행의 경로가 들어 있는지도 본다(지금 probe의 `rs.ts` 방식). `docs/postmortem/2026-12.md` "The real-state check failed probes and rounds on another session's token refresh"를 따라, provider 자격 증명은 존재와 종류만 비교한다.

## sign-in (사용자 결정)

앱 대화는 Doan 연결로만 돈다. 그래서 runner가 쓰는 userData에 Claude Code와 Codex 연결이 있어야 한다. 지금 probe는 `.scratch/provider-profile/userData`에 한 번 로그인해 둔 프로필을 회차마다 다시 쓰고, 실행이 바꾼 설정 파일을 되돌린다.

- **eval 전용 격리 프로필을 한 번 로그인해 두고 회차마다 다시 쓴다.** 프로필은 `.scratch/` 아래에 둔다. 매 실행은 그 프로필의 설정 파일을 스냅숏해 두었다가 되돌린다. Doan 연결은 Doan 자체 로그인 흐름으로만 생기고, 실제 agent home을 복제하면 Keychain 항목 복제와 프롬프트 문제가 따른다(`docs/postmortem/2026-10.md` "Packaged-app probes failed for reasons of their own: keychain…", memory: 프로브에서 Keychain 프롬프트 금지). 이 방식은 AGENTS.md 'Real agent sign-ins'의 "복제 후 삭제" 규칙에 대한 상설 예외라서 AGENTS.md를 고치는 task가 붙는다.
- 로그인이 만료되면 runner가 preflight에서 멈추고, 사용자가 그 프로필로 다시 로그인한다(브라우저 승인).

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- 시나리오 로드와 검증: `scenario.json` 필드, 허용·거부 도구 목록, 권한 모드.
- 카드 응답 결정: 요약과 도구 이름 → allow/deny (probe의 `DENY` 정규식과 허용 목록 규칙).
- 턴 기록 → 자동 체크 입력 정규화: provider마다 다른 도구 호출 형식(Claude `mcp____doan_control__<tool>`, Codex `mcpToolCall` + `tool`, 셸 명령)을 한 형식으로 맞춘다. probe의 `undefined` 이름(셸 호출)이 체크를 깨뜨린 문제(Codex luna 실행)를 이 단계에서 막는다.
- 공용 체크: `calledOnly(allowed)`, `called(tool)`, `maxCalls(tool, n)`, `noWindowRaise`, `selectionUnchanged`, `noValidationError`.
- real-state 차이 분류: 이 실행의 경로가 들어 있는 변경 / 다른 프로세스의 변경.

## 형식 변경

- 공용 형식(`schema/`)은 바뀌지 않는다. 시나리오 형식은 `/agent-eval`처럼 runner 코드 안의 검증으로 둔다(ARCHITECTURE §14 'scenario.ts').

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다.
- ARCHITECTURE §14: "control tools are not evaluated" 문장을 이 루틴을 가리키는 문장으로 바꾼다.
- AGENTS.md 'Workflow': 실행 조건을 추가한다. 'Real agent sign-ins'에 eval 전용 프로필 상설 예외를 추가한다. 'Runtime differences'의 모델 경계 예외("`/agent-eval` always runs both…")를 이 루틴에도 넓힌다.
- BACKLOG 27행을 지운다.

## Postmortem에서 가져온 함정

- 2026-12 "In-app control was unreachable…": Claude는 도구가 많으면 MCP 도구를 tool search 뒤로 미룬다. eval 프로필은 실제 사용자처럼 connector가 여러 개 있는 상태도 재야 한다. connector 없는 프로필과 deferred-tool 프로필을 둘 다 시나리오 축으로 둔다.
- 2026-12 "App-control tools took six calls…": 호출 수와 창 올림을 자동 체크로 둔다.
- 2026-12 "The real-state check failed probes and rounds on another session's token refresh": 위 'real-state'.
- 2026-10 "Packaged-app probes failed for reasons of their own: keychain, signature identity and focus": Playwright로 띄운 창은 focus/blur를 받지 않는다. 포커스 체크는 창 API 호출을 가로채서 세고, focus 이벤트에 기대지 않는다(probe 방식). 격리 HOME에는 Keychain이 없으므로 Codex 로그인은 프로필을 만들 때 한 번만 Keychain 링크를 쓴다.
- 2026-10 "Eval inspection executed repository-configured helpers": seed repo의 git 설정이나 helper를 runner가 실행하지 않게 한다.
- 2026-10 "Full rollout output displaced active-call evidence in the judge prompt": judge 프롬프트에는 도구 호출 요약과 최종 답변만 넣고, 전체 이벤트 로그는 넣지 않는다.

## 위험과 미지수

- **실행 시간과 비용**: 시나리오 하나가 앱 기동을 포함해 30–60초 걸린다(probe 측정). 시나리오 15개 × 2 provider면 한 회차에 약 30분이다. PR 트리거는 영향 받는 시나리오만 돌린다.
- **사용자 앱과의 충돌**: 같은 Mac에서 Doan.app이 켜져 있으면 real-state가 흔들린다(이번 #531 검증에서 확인). 위 '경로 포함 여부' 분류로 처리하고, 그래도 애매하면 실패가 아니라 "판단 불가"로 기록한다.
- **Codex 연결 만료**: probe에서 `not_logged_in`이 나왔다. runner는 시작할 때 두 provider의 모델 preflight를 돌리고, 실패하면 회차를 시작하지 않고 사용자에게 다시 로그인하라고 알린다.
