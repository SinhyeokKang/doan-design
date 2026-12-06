# handoff-send-control-tools — orch

- 원본: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md). chain: [chain-261206-1](../chain-261206-1/chain.md) 링크 1.
- 시작 hash: `3dfd3b300` (develop, control-eval 병합 뒤)
- 통합 브랜치: `feat/handoff-send-control-tools` (이 워크트리 `handoff-send-control-tools-orch`)
- conductor: Claude Code(Opus). worker도 Claude만 쓴다(chain: 계열 넘나들기 권한 없음).

## 결정 기록

- lead 전달: control-eval이 develop에 병합되었다(`3dfd3b300`). R10, R11, R14–R17의 판단은 `eval/control/scenarios/`의 새 C 시나리오로 옮긴다. design.md의 예전 fake-MCP 계획은 쓰지 않는다.
- lead 전달: U-077..U-079(control 계층 baseline 이슈)는 범위 밖이다.
- lead 전달: preset-read-activity conductor가 병렬로 `conversation/types.ts`, `store.ts`, `transport.ts`, `acp.ts`, renderer `threadItems.ts`, `turnStatus.ts`, `ConversationThread.tsx`를 고친다. 이 링크는 `types.ts`와 `ConversationThread.tsx` 변경을 최소로 한다. 병합 순서는 lead가 정한다.
- conductor's call — 새 C 시나리오 id는 **C11부터** 쓴다. 근거: 링크 2(sort-to-change-sidebar) spec·tasks가 C10을 S1 이전용으로 이미 정했다. PR 본문에 적는다.
- conductor's call — design.md 105행의 §14 도입부 인용을 control-eval 병합 뒤 문장으로 고쳤다(lead 지시).
- conductor's call — T0 baseline과 T12 실제 앱 확인은 같은 probe worker가 맡는다. 근거: 같은 절차·같은 eval 전용 프로필을 쓰고, 기록을 비교해야 한다. probe는 끝나면 프로필을 preflight 조건(프로젝트는 seed 하나, 대화 0개, seed 원상태)으로 되돌린다.
- conductor's call — T11(`/agent-eval` R8e·R9c·R13b, control-eval 옮긴 시나리오)도 probe worker가 T12 앞에 돈다. 근거: 둘 다 패키징한 통합 HEAD에서 실제 provider를 쓰는 측정이고, eval 전용 프로필 lock을 한 세션이 순서대로 잡아야 한다.
- conductor's call — T13 `/verify --eval`과 T14 문서 승격·초안 이동은 conductor가 한다(`/orchestrate` §4·§5).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| P | T0 → (통합 뒤) T11, T12 | `.scratch/` 기록만. 코드 수정 없음 | T0: 없음 / T11·T12: A·D·E 통합 | Opus `medium` — 실제 provider·프로필 격리 판단, 잘못하면 eval 프로필이나 실제 상태가 깨진다 | T0: provider × 흐름 × 모드 카드 수 기록 / T11: rounds 기록 / T12: real-state PASS | T0 대기 |
| A | T1–T6 | `app/src/main/controlTools.ts`, `conversation/service.ts`, `conversation/handoff.ts`, `conversation/prompt.ts`, `agentAuth/providers.ts`(+`fence`), 그 테스트, `conversation/types.ts`(최소), `eval/scenarios/R8e·R9c·R13b`(새 디렉터리), `eval/lib/turn-prompt.ts` | 없음 | Opus `medium` — service 경로·첨부 수명·거부 규칙, 회귀가 많은 핵심 경로 | `npm --prefix app test`, `typecheck`, `lint`, `node --test 'eval/**/*.test.ts'` | 대기 |
| D | T7 → (사용자 확인·A 통합 뒤) T8 | `.doan/canvases/00-upcoming/received-message-attachments.html`(+자산) / renderer 받은 버블 파일, `ConversationThread.tsx`(최소), `docs/design/*.md` | T7: 없음 / T8: 사용자 초안 확인, A 통합 | Opus `medium` — 디자인 판단과 기존 버블 규칙 보존 | T7: `doan check` 0 errors, conductor 리뷰, 사용자 확인 / T8: DOM 테스트, `/design-sync` | 대기 |
| E | T9 → T10 | `eval/lib/*`의 handoff·send 부분, `eval/scenarios/` R8d·R9b·R10·R11·R13–R17 삭제, `eval/control/scenarios/C11+`(+fixture), `cli/internal/cli/*`(handoff·send 삭제, helper 이전), `schema/app-socket.v5·v8`·fixture, `app/src/formats/`·`cli/internal/formats/validate.go` 등록, `app/src/main/runtime.ts`(`answerLine`), `agentAuth/environment.ts`, `conversation/service.ts`(`openRunner` 키·`handoffKeys`), `conversation/handoff.ts`(`not_canvas_conversation`) | A 통합 | Opus `medium` — Go·TS·eval 전반 삭제와 두 언어 pin 이전, 남은 참조 0 확인 | `go test ./...`, `go vet ./...`, `npm --prefix app test`, `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test`, `node eval/control/run.ts --self-test`, tasks T10 grep 0 | 대기 |
| conductor | T13, T14 | `docs/` 승격, 초안 이동, feature 디렉터리 삭제 | 전부 | — | `verify.mjs --eval` PASS, T14 grep | 대기 |

## 파일 겹침과 순서

- 병렬 1단계: P(T0), A, D(T7). 셋은 파일이 겹치지 않는다. P의 T0는 A 변경 전 코드(시작 hash)를 잰다.
- A와 E는 `service.ts`, `handoff.ts`가 겹친다 → E는 A 통합 뒤.
- D(T8)는 A가 정한 `HandoffRequest` content가 받은 메시지에 어떻게 실리는지에 의존한다 → A 통합과 사용자 초안 확인 뒤.
- P의 T11·T12는 A·D·E 통합 뒤.
- GUI: P는 eval 전용 프로필의 Electron만 쓴다. D의 초안 확인은 사용자 앱에서 한다. 둘은 겹치지 않는다.

## 진행 기록

- Run `run_fdc51f2bbf66`. 1단계 시작(Opus `medium`, base `0480e14f7`):
  - P: dispatch `ctx_7e72fcfd99df`, 워크트리 `hsct-probe`(브랜치 `SinhyeokKang/hsct-probe`), T0
  - A: dispatch `ctx_be8365ee8521`, 워크트리 `hsct-app`(브랜치 `SinhyeokKang/hsct-app`), T1–T6
  - D: dispatch `ctx_cc1dadb35cde`, 워크트리 `hsct-draft`(브랜치 `SinhyeokKang/hsct-draft`), T7
- D T7 완료: `4aef60033`(hsct-draft). 초안 `.doan/canvases/00-upcoming/received-message-attachments.html`, 프레임 6개(received-plain·anchors·files·both·long·send).
- conductor 초안 리뷰(통과):
  - 근거: `doan check` 0 errors(경고 56개는 기존과 같음), `doan ls`에 프레임 6개, `doan render`로 anchors·both·long·send 프레임을 직접 봤다.
  - spec 완료 조건 3의 상태(anchor만, 첨부만, 둘 다, 긴 내용, send)가 모두 프레임에 있다. 새 제품 동작은 없다.
  - 받은 버블은 이미 출시된 `HandoffBubble`(`ConversationThread.tsx` 881–882행)이 `entry.anchors`를 누를 수 없는 chip으로, `entry.attachments`를 파일 chip으로 그리는 모양을 그대로 옮겼다. 그래서 T8은 주로 데이터 연결(A)과 DOM 테스트이고, CSS 변경은 없을 것으로 본다.
  - 발견: 280px 폭에서 긴 파일 chip이 버블 왼쪽 밖으로 나간다(`.msg-files`에 `max-width` 없음). 사람의 메시지도 같은 CSS를 쓰는 출시된 결함이다. 범위 밖이므로 T14에서 BACKLOG에 적는다(conductor's call).
  - 사용자 결정 필요: 받은 chip을 눌러서 위치를 찾게 할지. 권장은 지금처럼 누를 수 없게 두는 것(레이아웃 변경 없음, 새 상태 없음).
- 사용자 확인: 초안 확인과 chip 결정을 lead를 통해 요청했다. T8은 초안이 출시된 모양과 같으므로 A 통합 뒤 진행하고, 사용자 답을 PR 병합 조건으로 둔다.
- develop의 preset-read-activity 병합(`712f8fdbc`)을 feat 브랜치에 merge했다(`ba4c4489d`). A에게 handoff 전에 feat 브랜치를 merge하라고 보냈다.
- P T0 완료(코드 커밋 없음). 기록: `.scratch/runtime-test/handoff-control-baseline/`(conductor 체크아웃에 사본, `probe.ts`로 T12에서 같은 방법으로 다시 잰다).
  - Claude: Default는 `doan handoff`·`send`마다 Bash 카드 1개, 전체 허용은 0개, Plan(계획 거부)은 ExitPlanMode 카드만.
  - Codex: 전체 허용에서 `doan handoff`가 카드 없이 거부된다(`doan-handoff.rules` decision=prompt × approvalPolicy never). 변경 전에도 Default에서 지목한 canvas handoff에 `doan_start_conversation`을 골랐다. Home에서의 send는 대화 ID를 찾다 멈췄다.
  - 받는 쪽: Codex 수신 대화가 handoff 문장을 신뢰할 수 없는 입력으로 보고 따르지 않았다. T12 완료 조건("받는 쪽이 응답한다")과 T11에서 다시 본다.
  - 프로필은 preflight 조건으로 돌아왔다. real-state는 한 세션만 undetermined(사용자의 Doan.app이 같은 시간에 썼다).
- A T1–T6 완료, 통합: `c2c50e9d3..058957770`(cherry-pick 7개, A 브랜치 트리와 diff 없음). A 보고의 게이트: app test 623 파일 통과, typecheck·lint 0, eval test 882 pass(옛 시나리오 9개 skip, E가 지운다), `eval/run.ts --self-test` PASS 66.
  - 계획과 다른 점: zod 4는 code point로 센다(design.md의 UTF-16 서술이 틀렸다, ARCHITECTURE §11에 code point로 적는다). 경로 정규화 `canvasRequestPath` 추가. 거부 코드에 `attachment_missing`·`file_outside_project`·`project_not_open` 추가. `manager.ts` 한 줄(남은 규칙 파일 삭제).
  - T3 서비스 테스트는 구현 뒤에 쓰고 mutation으로 red를 확인했다.
- 리뷰 RA 시작: dispatch `ctx_4ea05193a2d2`, 워크트리 `hsct-review-a`, Opus `medium`(핵심 경로·첨부 수명·경로 이탈 판단).
- D에 T8 follow-up(dispatch `ctx_c3fc1fa81350`): feat merge 뒤 받은 버블 DOM 테스트와 `/design-sync`. chip은 누를 수 없게 둔다(사용자 답이 다르면 follow-up). E는 A 리뷰 수정이 끝난 뒤 시작한다(`service.ts`·`handoff.ts` 겹침).
- 리뷰 A: 🔴0 🟡3 ⚪8(`hsct-review-a/.scratch/review-A.md`). 🟡1(transport가 거부한 runner)은 conductor's call로 한계 기록(design.md). 근거: AGENTS 'rare edge cases → design.md limits', ARCHITECTURE가 이미 받아들인 경우. 🟡2·🟡3·⚪1·2·3·5는 A fix round 1(dispatch `ctx_dc197481bf44`), ⚪6은 E로.
- A fix round 1 통합(`5e4d8832c`, `d1ec7d0ac` cherry-pick): 🟡2·🟡3·⚪1·2·3·5. app test에서 `renderWindow.pixels.test.ts` 1건 실패(앱 포커스에 따라 달라짐, 단독으로 50/50 통과, 이번 변경과 무관). A와 리뷰 RA worker를 release했다(워크트리는 정리 때 지운다).
- E 시작: dispatch `ctx_4a8f35b0b46f`, 워크트리 `hsct-remove`, Opus `medium`, T9→T10과 리뷰 A ⚪6.
- D T8 완료(`c64e066f9` + docs `6c06083fb`·`5424a7a5e`, hsct-draft). 받은 chip 행 글자 크기만 body-sm으로 바꿨다. 리뷰 RD 시작(dispatch `ctx_bbe56fff57ce`, 워크트리 `hsct-review-d`, Opus `medium`): 새 CSS 규칙이 사람의 메시지 chip에도 닿는지 본다.
- E 질문 → conductor 결정: control-eval runner가 받는 대화를 기다리고 기록·삭제하도록 넓힌다(`"received": true` 시나리오만 받은 턴을 기다리고 나머지는 interrupt). 정리는 실패에서도 도는 cleanup 단계에 둔다. R14·R15는 seed를 고치지 않고 2턴 시나리오로 짠다. 근거: R17 판단을 옮기는 것은 spec 완료 조건 7이고, runner 확장은 그 구현이다.
- 리뷰 D: 🔴0 🟡1 ⚪3. 새 CSS 규칙은 받은 anchor 행에만 닿는다(사람의 chip은 버블 안, `.msg-files`의 다른 행은 첨부 chip). 다만 출시된 행의 크기가 13/normal에서 body-sm으로 바뀌므로, "초안 = 출시 모양"이라고 했던 lead 안내를 정정해 보냈다. 초안 확인이 이 변경의 승인이 된다. 🟡(테스트 주석)·⚪는 D fix round 1로 보냈다. RD release.
- D fix round 1(`907b77ada`) 뒤 D 전체 통합: `20a65f701..87e480478`(초안·renderer·docs/design·테스트). develop에서 `00-upcoming/`이 비어 사라져 git이 초안을 `04-conversation/`으로 옮겨 붙였다. conductor가 `00-upcoming/`으로 되돌렸다. `doan check` 0 errors(경고 56), `doan ls`에 초안이 있다. D worker는 사용자 답(chip 누르기)에 따른 후속을 위해 남겨 둔다.
- T14 메모: `docs/design/conversation.md` 216행 Reference 경로를 초안 이동 뒤 고치고, Regression pointers에 `formatExtension.test.ts`를 더한다(리뷰 D ⚪3).
- E 완료, 통합: `f04d28670..5624f5958`(C11–C15와 runner 변경, 옛 agent-eval 시나리오·eval/lib handoff 삭제, CLI·socket 제거). E 보고 게이트: go test·vet, app test 20977, typecheck·lint, eval test 776, 두 self-test PASS, schema grep 0. 텍스트 grep에 남긴 것 4종(녹화된 C1–C8 tee, 옛 Codex 규칙 파일 이름, 부정 단언, types.ts 오탐).
  - 계획과 다른 점: `LINE_LIMIT`↔`socketLineLimit` pin을 옮기지 않고 지웠다. Go에서 줄 길이를 제한하는 곳이 없어졌다(conductor 수용).
  - C 매핑: C11=R10+R11, C12=R14, C13=R15(대화가 있는 canvas로 send), C14=R16, C15=R17(handoff로 받은 턴).
  - runner 변경은 실제 앱에서 한 번도 돌지 않았다(T11에서 처음).
- 리뷰 RE 시작(워크트리 `hsct-review-e`, Opus `medium`). P의 T11·T12는 리뷰 수정 뒤에 보낸다(quota를 아끼기 위해).
- DOC 배치 시작(dispatch `ctx_69a41b4b0d7d`, 워크트리 `hsct-docs`, Opus `medium`): T14 문서 승격(PRODUCT·ARCHITECTURE·BACKLOG·USABILITY-EVAL·control-eval skill·README·DIRECTORY·docs/design). 초안 이동과 feature 디렉터리 삭제는 conductor가 마지막에 한다.
- 리뷰 E: 🔴0 🟡5 ⚪7(`hsct-review-e/.scratch/review-E.md`). conductor 결정:
  - D1: C13은 canvas 형태 send를 요구한다. 명시형(`conversationId`) send는 실패로 보고 rubric에 적는다. 근거: R15가 재던 것은 canvas를 지목해 보내는 판단이다.
  - D2: 64 KiB pin은 지우지 않고 앱 `LINE_LIMIT`을 Go `maxResponseLine`에 묶는 테스트로 되살린다. 근거: ARCHITECTURE 'Connection contract'가 두 언어 일치를 요구한다.
  - 🟡1–5·⚪1–2는 E fix round 1로 보냈다. ⚪4(정리가 root의 모든 대화를 지움), ⚪5(앱이 죽으면 다음 preflight가 거부, 수동 복구), ⚪6(C12 문구 check 오탐 가능), ⚪7(파일 diff 자동 check가 judge로 넘어감, `MAX_SCENARIOS` 12 < 15)는 한계로 적는다(T14). RE release.
- DOC 완료, 통합(cherry-pick 8개). conductor가 PRODUCT diff를 읽었다(In scope 10 예외, 승인은 모드를 따름, 받은 버블 chip 행, 도구 없는 턴의 Missed 없음). 남은 것: PRODUCT 승인 문장은 T12 결과(Accept edits와 Plan의 차단 위치)로 확인하고 고친다. chip은 사용자 답이 오기 전까지 누를 수 없는 것으로 적었다. 64 KiB pin 문장은 E fix의 테스트를 전제로 한다. DOC release.
- E fix round 1 통합(`d70c70cff`, `0742d499b`): tee는 턴 시작이 있는 파일만 받고 턴 사이에 시작한 파일은 뺀다, 시작된 대화 정지는 턴 시작·끝까지 기다리고 abort를 본다, 받은 턴 timeout은 timeout, C12 1턴·C14는 모든 형태를 센다, CLI 고아 코드·주석 제거, `LINE_LIMIT`↔`maxResponseLine` Go 테스트. 🟡1은 최소 수정(renderer IPC가 provider session id를 주지 않는다). E는 T11에서 runner 결함이 나오면 고치도록 남겨 둔다.
- P에 T11·T12 follow-up(dispatch `ctx_f5a9c40b6b4a`). conductor는 통합 HEAD에서 T13 `/verify --eval`을 돈다.
- T13: 통합 HEAD `dc8b3584d`에서 `verify.mjs --eval` PASS(verify-tests, runtime-support, goldens, viewer-inspect, go-test, go-vet, typecheck, lint, app-test, eval-tests, eval-self-test, control-eval-self-test, build). P의 T11 기록과 최종 문서 커밋 뒤 다시 돈다.
- P T11·T12 완료(rounds 기록 `4b5bd495f` 통합, 증거는 `.scratch/runtime-test/handoff-control-after/` 사본).
  - agent-eval R8e·R9c·R13b: exit 0, judge partial만 있다.
  - control-eval C11–C15: runner의 카드 정책이 쓰기 카드를 모두 거부해 아무것도 재지 못했다 → E fix round 2.
  - T12 발견: 상대 경로 첨부가 `attachment_missing`(Codex 9개 중 6개 포기), Codex가 기존 canvas handoff에 send를 고름, anchor 모양 오류, 받은 턴이 다시 handoff, 받는 쪽이 메시지를 신뢰하지 않음(T0부터 있었다 → BACKLOG).
  - Plan은 두 provider 모두 provider가 먼저 막는다. Accept edits는 control 호출마다 카드를 띄운다 → PRODUCT 반영.
  - Codex에서 connector가 여러 개인 경우는 미검증이다(프로필을 바꾸지 않았다).
- conductor 결정: 상대 경로 첨부는 project root 기준으로 받는다(포함 검사 유지). F 배치 시작(dispatch `ctx_8f78dbd10285`, 워크트리 `hsct-fix`, Opus `medium`): 첨부 경로, 도구 선택 문구, anchor 모양, 받은 턴 재전송. E fix round 2(dispatch `ctx_fe77ccd8bc3f`): C11–C15 카드 정책. 둘 다 끝나면 P가 C11–C15와 바뀐 프롬프트에 걸리는 R8e·R9c·R13b, T12의 Codex 흐름을 다시 돈다.
- E fix round 2 통합(`1d275e1bf`): scenario.json `builtinWork`(C11–C15만)가 seed 안 파일 쓰기 카드와 셸 카드를 허용한다. 셸은 내용과 상관없이 허용하므로 범위는 provider의 sandbox·권한과 real-state 비교가 지킨다(T0·T12 probe도 모든 카드를 허용했다, conductor 수용). C1–C9는 그대로 모든 built-in 카드를 거부한다. 받은 대화 추적·interrupt·정리는 여전히 실제로 돈 적이 없다.
- F 통합(`b1edb7419`, `a64035378`, `77d585aba`)과 ARCHITECTURE 한 줄(상대 경로 첨부). P에 재측정 follow-up(C11–C15 실제 round, R8e·R9c·R13b 다시, T12 일부). 리뷰 RF 시작(F와 E fix 2).
- 리뷰 RF: 🔴0 🟡1 ⚪4. 🟡1: `builtinWork` 셸 카드 허용을 sandbox가 묶는다는 주석이 틀렸다(승인된 Codex 명령은 sandbox 밖에서 돈다). conductor 결정: 허용은 유지(P의 C11–C15 round가 이 정책으로 도는 중이고, 첫 기록 round의 정책을 바꾸지 않기 위해), 주석을 사실대로 고친다(E fix round 3). 한계로 ARCHITECTURE §14에 적는다: seed 밖 쓰기는 real-state 비교만 사후에 잡는다.
  - ⚪1(점 anchor의 dy 누락에도 같은 안내), ⚪2(HANDOFF_GUIDANCE 새 문장의 어색함), ⚪4(source 파일은 절대 경로로만): P 재측정 결과를 본 뒤 정한다. 지금 바꾸면 도는 측정의 프롬프트·설명이 달라진다. ⚪3(realpath와 open 사이 경쟁)은 기존 문제라 기록만 한다. RF release.
- E fix round 3 통합(`dd2bbdc6c`, 주석만).
- P 재측정 중 escalation: C11–C15 round `control-eval-hsct-261206-2`에서 받는 대화 provider가 runner의 `endedAt` 기록보다 0.4–2.4초 먼저 떠서 tee가 시간 기준으로 잘못 나뉜다(10개 중 6개, C15는 두 agent 모두 received=[]로 실패). 결과: C12 codex·C14 두 agent pass, C11 codex·C12 claude·C13 partial, C11 claude fail(judge). real-state·정리는 모두 깨끗. E fix round 4: tee를 대화 id로 나누게 한다. P는 agent-eval과 T12 일부를 계속한다.
- E fix round 4 통합(`2f012b727`): tee 파일 이름에 spawn 환경의 `DOAN_CONVERSATION_ID`를 넣고, 호출 턴과 시작된 대화를 id로 고른다. 오프라인 재채점(checks만): C11·C13 그대로, C15 두 agent는 check pass. 새 tee 이름은 실제 앱에서 아직 안 나왔다 → P가 C15(judge 포함)를 다시 돌린다.
- P 재측정 완료, 기록 통합(`b24e00dca`, `693f8ce89`):
  - T12 일부: F 수정이 동작한다. Codex가 기존 canvas handoff에 start를 쓰고, 상대 경로 첨부와 anchor가 첫 시도에 받아들여지고, 받은 턴이 다시 handoff하지 않고, Claude는 요청당 카드 1개다.
  - 예외: Codex Default의 새 canvas 흐름이 "파일 쓰기가 거부되었다"며 멈췄다. tee에 쓰기 항목이나 승인 요청이 없어 원인이 보이지 않는다. 앞선 T12 1차와 control-eval C11 codex(Default)에서는 쓰기가 됐으므로 이번 변경과의 관련은 확인되지 않았다 → PR 본문에 미확인으로 적는다.
  - agent-eval R8e·R9c·R13b 재실행(`agent-eval-hsct-261206-2`): U-080(Claude가 앱 턴에서 canvas 열기를 제안, guide 계층, 범위 밖)을 기록했다.
- P에 C11·C13·C15 재측정 follow-up(fix round 4의 id 기준 tee, judge 포함).
- 리뷰 RF ⚪1·⚪2·⚪4는 반영하지 않는다(conductor 결정). 근거: 재측정에서 F 수정이 목표한 동작을 보였고, 설명·프롬프트를 다시 바꾸면 C11–C15와 R8e·R9c·R13b를 또 돌려야 한다. F worker release.
- P C11·C13·C15 재측정(`control-eval-hsct-261206-3`, 기록 `bda83c533` 통합): tee가 대화 id를 가진다, C15 받은 턴 1개, 호출 기록에 받는 쪽 frame 없음, 정리 깨끗. C13 claude·C15 두 agent pass, C11 codex·C13 codex partial, C11 claude fail(rubric의 폭 서술이 모호, E fix round 5에서 rubric을 고친다). lead에게 초안 답을 물었다.
- T13 최종: HEAD `963129d08`에서 `verify.mjs --eval` PASS. T14 grep: 남은 것은 의도한 것뿐(BACKLOG의 은퇴 근거, U-024·U-037·U-067 원 관찰, ARCHITECTURE의 v5·v8 → v1 bad_request 규칙과 옛 규칙 파일 정리). 초안 확인 답이 없어 초안은 `00-upcoming/`에 두고 PR 병합 조건으로 적는다.
