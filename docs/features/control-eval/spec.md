# 앱 control 도구 평가 루틴 — spec

## 사용자

- **개발자(메인테이너와 기여자)**: 개발용 도구이며 배포되지 않는다. control 도구, 앱 대화의 cue, 도구 설명을 바꾼 PR에서 실제 에이전트가 맞는 도구를 골라 끝까지 쓰는지 같은 시나리오로 다시 잰다.
- **에이전트**(Doan 앱 대화 안의 Claude Code와 Codex): 측정 대상이다. 에이전트가 받는 화면이나 동작은 바뀌지 않는다.

## 문제 (관찰된 사실)

- `/agent-eval`은 셸 CLI만 잰다. eval 실행은 `DOAN_APP_CONVERSATION`을 지우고 control 서버를 주지 않으므로, control 도구는 평가 대상이 아니다(ARCHITECTURE §14).
- control 도구의 실패는 실제 provider로 돌린 자연어 probe가 잡았고, 단위 테스트는 놓쳤다.
  - `docs/postmortem/2026-12.md` "In-app control was unreachable, mislabelled and misrouted after its prompt guidance left": 프롬프트에서 도구 이름이 빠지자 Claude가 deferred tool을 찾지 못했다(3/3 → 0/3).
  - 같은 파일 "App-control tools took six calls, raised the window…": 모델 목록 한 번에 6회 호출, 창 올림, 잘못된 식별자.
- 그 probe(`.scratch/runtime-test/mcp-nl-probe/tools.mjs`)는 일회용이다. 시나리오, 판정, 기록 방식이 정해져 있지 않고, 회차끼리 비교할 수 없다.
- BACKLOG 27행에 이 루틴이 메인테이너 결정으로 올라 있다. 다만 "start/send 이동 뒤"라는 순서는 이번 결정으로 바뀐다. 이 루틴을 먼저 만들고, `handoff-send-control-tools` feature가 그 위에서 handoff·send 시나리오를 옮긴다.

## 완료 조건

1. 한 명령으로 고정된 한국어 자연어 시나리오가 실제 Doan 앱 대화(Claude Code, Codex)에서 돈다. 결과는 `.scratch/` 아래 회차 디렉터리에 남는다.
2. 시나리오는 도구 계열마다 하나 이상 있다: 화면 읽기, inspect, 선택이 있을 때와 없을 때의 요소 트리, locate 대 선택, 패널, 확대, 카탈로그 읽기(모델·skill), 대화(읽기·검색·시작·보내기), 사람이 끝내는 흐름(Add Projects: accepted는 끝이 아님), CLI 경계(render는 `doan render`로), 요청하지 않은 화면 변경 없음, Plan 거부.
3. 각 실행에서 자동으로 기록되는 것: 호출한 도구와 인자와 상태, 승인 카드 수, 창 포커스·올림 호출 수, 선택 변경 여부, 최종 답변.
4. 각 시나리오에는 자동 체크가 있고, 다른 계열 모델의 judge가 답변을 도구 결과와 대조해 판정한다(Claude 실행은 Codex가, Codex 실행은 Claude가 판정).
5. 각 실행은 사용자의 실제 Doan 상태(userData, 대화, 프로젝트, sign-in)를 바꾸지 않는다. real-state 비교가 PASS여야 한다. 지금 켜 둔 Doan.app이 바꾼 것은 실행 실패로 세지 않는다.
6. 가짜 에이전트로 모든 시나리오의 체크와 판정 경로를 확인하는 self-test가 있고, PASS한다.
7. 회차 기록과 사용성 이슈는 `/agent-eval`과 같은 문서(`docs/usability-eval/rounds-<YYYY-MM>.md`, `docs/USABILITY-EVAL.md`)에 구분 표시를 달아 남는다.
8. AGENTS.md 'Workflow'에 실행 조건이 적힌다: control 도구, cue, 도구 설명을 바꾼 PR은 영향 받는 시나리오만 돌린다. control 변경이 있는 release 전에도 돈다. 전체 회차는 사용자만 시작한다.
9. ARCHITECTURE §14의 "control tools are not evaluated"가 현재 규칙으로 고쳐지고, BACKLOG 27행이 지워진다.

## 비목표

- handoff·send 시나리오는 이번에 넣지 않는다. `handoff-send-control-tools` feature가 넣고, 그때 `/agent-eval`의 R10, R11, R14–R17을 retire한다.
- Grok Build, Antigravity, GitHub Copilot은 재지 않는다(`/agent-eval`과 같다).
- 사람이 보는 앱 UI는 바뀌지 않는다.
- 회차를 CI에서 자동으로 돌리지 않는다. 실제 계정과 실제 앱이 필요하다.
- 측정 결과에 따른 control 도구 수정은 이번 범위가 아니다. `/deliver`나 `/feature`로 따로 한다.
