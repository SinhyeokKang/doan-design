# 앱 control 도구 평가 루틴 — spec

## 사용자

- **메인테이너**(사용자 결정): 개발용 도구이며 배포되지 않는다. control 도구, 앱 대화의 cue, 도구 설명을 바꾼 PR에서 실제 에이전트가 맞는 도구를 골라 끝까지 쓰는지 같은 시나리오로 다시 잰다. 이 루틴은 메인테이너 Mac의 eval 전용 프로필과 실제 계정이 필요하다. 그래서 기여자 PR은 메인테이너나 lead가 대신 돌린다.
- **에이전트**(Doan 앱 대화의 Claude Code와 Codex): 측정 대상이다. 이 feature는 에이전트가 받는 화면이나 동작을 바꾸지 않는다.

## 문제 (관찰된 사실)

- `/agent-eval`은 셸 CLI만 잰다. eval 실행은 `DOAN_APP_CONVERSATION`을 지우고 control 서버를 주지 않으므로, control 도구는 평가 대상이 아니다(ARCHITECTURE §14).
- control 도구의 실패는 실제 provider로 돌린 자연어 probe가 잡았고, 단위 테스트는 놓쳤다.
  - `docs/postmortem/2026-12.md` "In-app control was unreachable, mislabelled and misrouted after its prompt guidance left": 프롬프트에서 도구 이름이 빠지자 Claude가 deferred tool을 찾지 못했다(3/3 → 0/3).
  - 같은 파일 "App-control tools took six calls, raised the window…": 모델 목록 한 번에 6회 호출, 창 올림, 잘못된 식별자.
- 그 probe(`.scratch/runtime-test/mcp-nl-probe/tools.mjs`)는 일회용이다. 시나리오, 판정, 기록 방식이 정해져 있지 않아 회차끼리 비교할 수 없다.
- BACKLOG "A separate evaluation routine for in-app control tools"가 메인테이너 결정으로 올라 있다. 다만 그 항목의 "start/send 이동 뒤"라는 순서는 이번에 바뀐다. 이 루틴을 먼저 만들고, `handoff-send-control-tools` feature가 그 위에서 handoff·send 시나리오를 옮긴다.

## 바뀌는 결정 (메인테이너 승인)

- AGENTS.md 'Real agent sign-ins'의 "임시로 복제한 뒤 지운다" 규칙에 상설 예외를 둔다. eval 전용 프로필은 한 번 로그인해 두고 회차마다 다시 쓴다.
- AGENTS.md 'Real agent sign-ins'의 "가장 가벼운 모델, 최저 effort" 규칙에 예외를 둔다. 실행은 가장 가벼운 모델로 고정하되 effort는 high로 둔다(아래 '모델').
- AGENTS.md 'Runtime differences'의 모델 경계 예외("`/agent-eval` always runs both…")를 이 루틴으로 넓힌다. 다른 계열이 judge한다.
- AGENTS.md 'Verification policy'의 "no screen e2e scripts"와의 관계를 적는다. 이 루틴은 측정용 회차이며 gate나 e2e 테스트가 아니다.
- ARCHITECTURE §14의 "control tools are not evaluated"를 바꾼다.
- BACKLOG "A separate evaluation routine…"의 순서 조건을 바꾸고, 이 feature가 끝나면 그 항목을 지운다.
- USABILITY-EVAL.md 'Loop'에 `/control-eval`을 추가한다. 원인 layer 목록에는 `control`(도구 설명·cue)을 추가한다.

## 모델 (사용자 결정)

- 실행: Claude Code는 Haiku 5.5, Codex는 그 시점 가장 가벼운 모델(지금 GPT-5.6-Luna)을 쓴다. 둘 다 effort high다. control 도구 과제는 어렵지 않으므로 가벼운 모델로 고정한다. 모델 ID는 runner 상수 한 곳에 둔다.
- judge: 다른 계열 모델이 판정한다(Claude 실행은 Codex가, Codex 실행은 Claude가). judge 모델과 effort는 `/agent-eval`의 judge 설정을 따른다.

## 완료 조건

1. `/control-eval` 명령 하나로 고정된 한국어 자연어 시나리오가 실제 Doan 앱 대화(Claude Code, Codex)에서 돈다. 결과는 `.scratch/` 아래 회차 디렉터리에 남는다.
2. critical하고 regression 위험이 높은 시나리오 10개(C1–C9, C3b, 사용자 결정)가 있다. 목록은 design.md '시나리오' 표에 있다. 각 시나리오는 실제로 깨졌거나 깨질 뻔했던 지점(postmortem, #531)에 근거한다. Claude Code 실행은 모두 CLI 기본 동작(도구 deferral)에서 돈다. 새 시나리오는 실제 회귀가 생겼을 때만 추가한다.
3. 각 실행에서 자동으로 기록되는 것: 호출한 도구와 인자와 상태, 승인 카드 수, 창 올림·포커스 API 호출 수, 선택 변경 여부, 최종 답변.
4. 각 시나리오에는 자동 체크가 있고, judge가 답변을 도구 결과와 대조해 판정한다.
5. 각 실행이 사용자의 실제 Doan 상태(userData, 대화, 프로젝트, sign-in)를 바꾸지 않는다. real-state 비교 결과는 PASS이거나, 근거를 적은 "판단 불가"여야 한다. 근거는 실행 중이던 사용자 Doan.app의 pid와, 실행 시간 밖에 바뀐 파일 같은 것이다.
6. 가짜 에이전트(실제 기록에서 계정 정보를 지운 턴 fixture)로 모든 시나리오의 체크와 judge 경로를 확인하는 self-test가 있고, PASS한다.
7. 회차 기록과 사용성 이슈가 `/agent-eval`과 같은 문서(`docs/usability-eval/rounds-<YYYY-MM>.md`, `docs/USABILITY-EVAL.md`)에 남는다. 구분 방식은 이렇다: 회차 제목은 `control-eval`로 시작하고, 시나리오 id는 `C`로 시작하며, 이슈에는 `control` layer를 단다.
8. AGENTS.md에 실행 조건이 적힌다(사용자 결정).
   - control 도구, cue, 도구 설명을 바꾼 PR과 그런 feature의 마지막 통합에서는 영향 받는 시나리오만 돈다.
   - 전체 회차는 사용자만 시작한다.
   - release 전 자동 실행은 없다.
   - 위 '바뀌는 결정'의 예외도 함께 적힌다.
9. ARCHITECTURE §14와 BACKLOG가 현재 규칙으로 고쳐진다.

## 비목표

- 대화 시작·보내기(`doan_start_conversation`, `doan_send_message`)와 handoff·send 시나리오는 이번에 넣지 않는다(사용자 결정). `handoff-send-control-tools` feature가 넣고, 그때 `/agent-eval`의 R10, R11, R14–R17을 retire한다.
- 표에 없는 도구는 이번에 재지 않는다.
  - 예: 카탈로그 중 `doan_get_skills`, 대화 읽기·검색, CLI 경계(render)
  - 쓰기·파괴형: `doan_trash_canvases`, `doan_delete_conversations`, `doan_interrupt_conversations`, `doan_change_queue`
  - 그 밖: `doan_export`, `doan_capture_area`, settings·connector·project config 흐름
  - `doan_change_sidebar`: `doan sort` 은퇴 feature(BACKLOG)가 추가한다.
- Grok Build, Antigravity, GitHub Copilot은 재지 않는다(`/agent-eval`과 같다).
- 패키징·서명된 앱에만 있는 차이는 재지 않는다. BACKLOG "In-app control in a packaged, signed build" 항목은 그대로 둔다.
- 회차를 CI에서 자동으로 돌리지 않는다.
- 측정 결과에 따른 control 도구 수정은 하지 않는다. `/deliver`나 `/feature`로 따로 한다.
- 기여자가 직접 돌리는 절차는 만들지 않는다.
