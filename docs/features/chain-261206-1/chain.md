# chain-261206-1

## 규칙

- 진행 방식은 [/chain](../../../.agents/skills/chain/SKILL.md)과 AGENTS.md 'Workflow'를 따른다.

## 순서

직렬로 진행한다. 두 링크 모두 `app/src/main/controlTools.ts`, `app/src/main/runtime.ts`(`answerLine`), `eval/lib/`(`socket.ts`, `workspace.ts`, `codex-rule.ts`, `transcript.ts`), `cli/internal/cli/run.go`, `cli/internal/formats/validate.go`, `app/src/formats/`, `eval/control/`를 고친다.

선행 조건: 진행 중인 `control-eval`(conductor `control-eval` 워크트리, `feat/control-eval`)이 develop에 병합되어야 링크 1을 시작한다. 두 링크 모두 control-eval의 시나리오 형식과 eval 전용 프로필을 쓴다.

1. **handoff-send-control-tools** — [spec](../handoff-send-control-tools/spec.md) · [design](../handoff-send-control-tools/design.md) · [tasks](../handoff-send-control-tools/tasks.md)
   - 리뷰: `/feature-review` 완료(product·tech·qa·uxui).
   - 초안: T7에서 `/design-draft`(받은 버블의 anchor·첨부)를 그린다. 사용자가 앱에서 확인해야 한다.
   - 순서 이유: control 도구의 진입점과 턴 프롬프트를 크게 바꾸고 app-socket v5·v8을 지운다. 링크 2는 같은 파일 위에서 v9·v12를 지우므로 그 뒤에 온다.
2. **sort-to-change-sidebar** — [spec](../sort-to-change-sidebar/spec.md) · [design](../sort-to-change-sidebar/design.md) · [tasks](../sort-to-change-sidebar/tasks.md)
   - 리뷰: `/feature-review` 완료(product·tech·qa, 사람이 보는 화면이 바뀌지 않아 uxui 생략).
   - 초안: 없다.
   - 순서 이유: 링크 1이 정리한 `controlTools.ts`·`runtime.ts`·eval 위에서 시작한다.

## 시작 점검

링크 1을 시작하기 전에 lead가 사용자와 한 번에 정하고, 승인 내용을 `인계 기록`에 적는다.

- control-eval이 병합되었다.
- control-eval의 eval 전용 프로필이 로그인된 상태다(Claude Code, Codex). 만료되었으면 메인테이너가 다시 로그인한다.
- 링크 1 T7 초안을 사용자가 앱에서 확인하는 시점: conductor가 초안을 리뷰한 뒤 사용자에게 묻는다.
- 링크 1 T11과 링크 2 T7의 `/agent-eval` 범위: 각 tasks.md가 정한 시나리오만 돈다.
- 열린 '확인 필요' 항목은 두 feature 모두 없다. 링크 2 T0(Settings 화면의 사이드바 확인)은 conductor가 `/runtime-test`로 확인하고 정한다.

승인 뒤에 conductor가 routine 사항은 스스로 정한다. 사용자에게 묻는 것은 새 제품·범위 결정과 실제 사용자 상태를 건드리는 결정뿐이다.

## 상시 권한

- lead는 링크 PR을 리뷰와 gate 통과 뒤 링크 순서대로 develop에 병합하고, 다음 링크를 시작한다.
- conductor 런타임은 Claude Code다(lead와 같은 계열). 모델 계열을 넘나드는 권한은 없다.

## 로그인

- 실제 provider 확인(링크 1 T0·T12, 링크 2 T8)과 control-eval 실행은 control-eval의 eval 전용 프로필을 쓴다. 위치는 메인 체크아웃 `/Users/sinhyeok/code/doan-design/.scratch/control-eval/`(profile, home)이고, Electron은 메인 체크아웃의 것을 쓴다.
- 이 프로필은 control-eval 결정에 따라 상설이다. 링크마다 로그아웃하지 않고, 체인이 끝나도 지우지 않는다(AGENTS.md 'Real agent sign-ins'의 상설 예외). 프로필을 바꾸는 파괴적 확인이 필요하면 복사본을 쓴다.
- 새 로그인이 필요하면 먼저 프로필 상태를 확인하고, 그래도 필요할 때만 사용자에게 묻는다. Keychain 프롬프트가 뜨면 입력하지 않고 멈춘다.

## 진행 규칙

- [/chain](../../../.agents/skills/chain/SKILL.md) §3을 따른다.

## 운영 메모

- worker가 `worker_done` 없이 멈출 수 있다. conductor는 `/orchestrate` §2의 감시 loop를 둔다.
- `/agent-eval`을 쓰는 링크:
  - 링크 1: R8e, R9c, R13b의 새 baseline과 control-eval로 옮긴 handoff·send 시나리오(T11)
  - 링크 2: guide 변경에 영향 받는 시나리오와 C10(T7)
- README 변경(두 링크 모두)은 develop에서 고치고 `/publish` 대상으로 남긴다.

## 링크 상태

| 링크 | 세션·워크트리 | 시작 | PR·병합 | 상태 |
|---|---|---|---|---|
| 1. handoff-send-control-tools | term_e2246932 · `handoff-send-control-tools-orch` (`feat/handoff-send-control-tools`) | 2026-12-06 | PR #537 · `64e469263` | 병합 |
| 2. sort-to-change-sidebar | term_8b6e14a8 · `sort-to-change-sidebar-orch` (`feat/sort-to-change-sidebar`) | 2026-12-06 | PR #538 · `49f0f082f` | 병합 |

## 인계 기록

- 2026-12-06 lead: 체인 파일 작성. 선행 control-eval 진행 중이다.
- 2026-12-06 사용자: control-eval이 병합되면 lead가 체인을 바로 시작한다(사용자 지시). 시작 점검의 나머지 항목은 위 기본값대로 승인한 것으로 본다: 초안 확인 시점, `/agent-eval` 범위, 링크 2 T0. 예외로, 프로필 로그인이 만료되었으면 그때 사용자에게 다시 로그인을 요청한다.
- 2026-12-06 사용자: 자는 동안 웬만하면 멈추지 않고 진행한다. 링크 conductor는 routine 결정을 스스로 하고 orch.md에 적는다. 사용자가 꼭 필요한 것은 나머지를 모두 끝낸 뒤 PR 본문이나 lead 메일로 남긴다. 링크 1의 초안 확인(T7)처럼 사용자 확인이 필요한 단계는 conductor 리뷰까지 마치고, 그에 의존하지 않는 batch를 먼저 진행한다. 꼭 필요한 것은 만료된 로그인, Keychain 프롬프트, 새 제품·범위 결정이다.
- 2026-12-06 lead: control-eval PR #535를 병합했다(`3dfd3b300`). 링크 1을 시작했다. 브리프로 넘긴 것: control-eval 형식으로 handoff·send C 시나리오를 옮긴다, `design.md`의 §14 인용 문장을 고친다, U-077~079는 범위 밖이다, preset-read-activity가 병렬로 진행 중이다(`types.ts`, `ConversationThread.tsx`가 겹칠 수 있다).
- 2026-12-06 lead: 링크 1 PR #537을 병합했다(`64e469263`). 사용자가 T7 초안을 확정했고, 받은 chip은 누를 수 없는 그대로 두기로 했다. 미검증으로 남은 것: Codex Default에서 새 canvas 쓰기가 한 번 거부된 원인(조사하지 않음), connector가 여러 개인 Codex, Grok·Antigravity·Copilot. README는 `/publish` 대상이다. 링크 2를 시작했고, 링크 1 PR 본문의 'For link 2'를 메일로 넘겼다.
- 2026-12-06 사용자: 링크 2가 병합되면 lead가 develop 체크아웃에서 `/control-eval` 전체 회차를 한 번 돌린다(사용자가 시작한 전체 회차). 이어서 lead.md 6단계로 세 PR(#535·#536·#537)과 링크 2가 남긴 미검증 항목을 확인한다.
- 2026-12-06 lead: lead 세션을 term_9e1bc14e로 넘겼다. 링크 2 PR #538을 병합했다(`49f0f082f`). 체인을 끝낸다. 미검증으로 남은 것: 로컬 `/verify --eval`이 사용자 Doan.app의 ui-state.json 변경과 타이밍 테스트 2개 때문에 깨끗하지 않았다. 프로젝트가 여러 개일 때 slot 이동, Add Projects·Project Settings lock은 실제 앱에서 보지 않았다. C10 Claude는 다시 돌리지 않았다. 이 항목은 control-eval 전체 회차 뒤 lead.md 6단계에서 확인한다.
