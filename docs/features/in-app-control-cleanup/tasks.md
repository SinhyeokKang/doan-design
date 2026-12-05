# 작업 순서와 검증

단계마다 PR 하나로 develop에 들어간다(`/deliver bypass`는 한 단계씩 진행한다). 3단계가 머지되기 전에는 tester build와 `/release`를 하지 않는다. 각 단계 PR은 design.md '문서 갱신'의 자기 줄을 같은 PR에서 고친다.

실제 provider를 쓰는 단계는 AGENTS 'Real agent sign-ins'를 따른다: 복제한 sign-in으로 임시 격리 홈에서 돌리고, 가장 가벼운 모델·최저 effort를 쓰고, 끝나면 실패해도 복제본을 지운다. 격리 앱은 `app/runtime/` 지원과 별도 `DOAN_RUNTIME`을 쓰고 `app/runtime/real-state.ts`의 전후 비교를 통과해야 한다.

## 1단계 — 회귀와 경계

1. **PoC: 연결 유지 (커밋 없음).** `.scratch/`에서 design.md 'PoC 의존'의 (1)~(5)를 Codex app-server와 Claude SDK로 확인한다.
   - 검증 — (1)~(4)가 성립하고 (5)의 동작을 적는다. 결과를 design.md 'PoC 의존'에 적는다. 하나라도 성립하지 않으면 멈추고 사용자에게 묻는다.
2. **zod 커밋.** `npm --prefix app install --save-exact zod@4.6.7`.
   - 검증 — `app/package.json`의 `"zod"`가 `"4.6.7"`, `app/package-lock.json`의 `node_modules/zod`가 4.6.7이고 중첩된 `node_modules/*/node_modules/zod`가 없다. `npm --prefix app test` 통과.
3. **테스트 커밋 A (red): 형식과 순수 함수.** design.md '순수 함수'의 경우 전부: `controlGrant`, 턴 진행 판정(턴 시작 신호 전에는 진행 중 아님), Codex 턴 시작 판단(control 때문에 thread 재개·reload 없음, 커넥터 세대 변경 시 다음 턴 시작에 reload, reload 거절 시 턴 계속), MCP 대기 대상에서 내장 서버 제외, `turnPrompt`·`handoffPrompt` 두 함수에 `CONTROL_GUIDANCE` 없음, history·drafts의 확장 판정(origin anchor, drafts agent row의 anchor·첨부, `interrupted`의 `by`), 중단 기록의 `by`.
   - 형식 fixture: 확장 값이 든 history 한 대화와 평범한 대화 한 개, `drafts.json` 하나(확장 agent row를 가진 대화 A와 그 대화의 사람 대기 메시지·returned 초안, 평범한 대화 B, `starts`)를 커밋하고, 현재 `ConversationStore`·`DraftStore`가 모두 읽는다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
4. **구현 커밋 A.** 3의 순수 함수와 형식 판정.
   - 검증 — 3의 테스트 통과, `npm --prefix app run typecheck`.
5. **테스트 커밋 B (red): 셸.**
   - `controlTools.ts` 첫 테스트: fake McpServer로 모은 등록 도구 이름이 남는 77개의 정렬된 목록과 정확히 같다. `doan_start_conversation`의 `mode`에 `resume`이 없다. interrupt·queue가 Plan에서 `plan_mode`.
   - runner 테스트(`runners.test.ts`): Codex 두 번째 턴에 `thread/unsubscribe`·`thread/resume`·`config/mcpServer/reload`가 없다. 턴 중 Connect는 다음 턴 시작에 reload 한 번이고 control 도구가 남는다. Claude 재사용 턴에 `setMcpServers`가 없다. control socket이 없으면 자격 증명을 발급하지 않고 첫 턴과 두 번째 턴의 send가 성공한다. legacy external(Codex·Claude)에는 control 서버가 없다. runner가 턴 시작 신호를 service로 알린다.
   - 서비스 테스트: 턴 종료 경로(done, failed, Stop, 저장 실패, runner close)마다 지연 작업이 정리된다. runner exit에서 그 runner의 자격 증명이 폐기되고(runnerId 기준) 옛 자격 증명 호출이 거절된다. 재로그인·교체·sign-out의 `drain`이 runner를 닫고 폐기한다. 앱 종료 때 대기 중인 작업이 cancelled가 되고 control stdio 프로세스가 남지 않는다. 이전 턴 영수증은 같은 대화의 다음 턴만 읽는다. 턴 사이 호출은 자격 증명을 폐기하지 않고 거절된다. Claude done 턴 뒤 background가 부른 호출은 진행 중인 턴이 없으면 거절된다. 에이전트 중단의 `interrupted`에 `by`가 붙는다.
   - `acpRunner.test.ts`의 control 서버 주입은 #525에 이미 있으므로 red가 아닌 고정 테스트로 둔다.
   - 검증 — `npm --prefix app test`에서 새 테스트(고정 테스트 제외)만 실패한다.
6. **구현 커밋 B.** runner당 발급과 runnerId 폐기, 호출 시작 시 턴 고정, `connection()`·`requireActive` 변경, 턴 시작 신호 배선, `turnEnded` 분리, Codex·Claude 주입 한 번, legacy external 제외, 대기 대상 제외, `doan_handoff`·`controlHandoff`와 resume 분기 제거, interrupt·queue의 Plan 거절과 `by` 기록.
   - 검증 — 5의 테스트 통과, `npm --prefix app run typecheck`.
7. **테스트 커밋 C (red): 렌더러.** Edit and resend가 Overview와 canvas 패널에서 `v0.1.39`처럼 복원한다(다른 대화로 옮김, Replace 뒤 draft 변경, `doan_restore_failed_request`). thread와 strip이 `by`가 있는 중단을 사람의 Stop과 다른 문구로 보이고, `focusAfterStop`은 사람의 Stop에만 동작한다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
8. **구현 커밋 C.** 프롬프트에서 `CONTROL_GUIDANCE` 제거, Edit and resend 복원, 중단 표시.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs --eval` 통과. develop의 eval 프롬프트 미러 테스트(R8d·R9b·R10·R11·R13~R17)가 `CONTROL_GUIDANCE` 제거로 돌아온다. 프롬프트가 #525 이전과 같아지므로 eval round는 돌리지 않는다.
9. **이전 빌드 확인 (커밋 없음).** `.scratch/`에 `v0.1.39`를 체크아웃해 그 Vitest로 3의 형식 fixture를 읽힌다.
   - 검증 — history 확장 대화만 읽지 못하고, drafts는 대화 A의 구획만 숨겨지며, 대화 B와 `starts`는 읽힌다. 결과를 PR에 적는다. 끝나면 체크아웃을 지운다.
10. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 Codex·Claude 앱 대화를 세 턴씩 돌린다.
    - 두 번째 턴부터 MCP 서버 재시작이 없다(로컬 stdio 더미 커넥터 하나를 붙인 상태).
    - 턴 2의 `doan_get_context`가 돌려준 turn id가 history의 턴 2 id와 같다.
    - 턴 중 Connect 뒤 다음 턴에 reload가 한 번이고 control 도구가 남는다.
    - Stop 뒤 호출이 거절된다.
    - Ask first에서 앱 제어를 요청하지 않은 턴에 승인 카드와 "Waiting for Doan" 줄이 없다.
    - 에이전트가 다른 대화를 멈추면 그 대화의 thread·strip이 사람의 Stop과 다른 문구를 보인다.
    - Overview와 canvas 패널에서 Edit and resend 뒤 다른 대화로 옮겨도 원래 대화의 draft에 복원되고 focus는 옮기지 않는다.
    - 일괄 삭제 확인창이 떠 있는 동안 요청한 대화를 지우거나 다른 프로젝트로 옮겼을 때의 동작을 기록한다.
    - 검증 — 위 항목 통과와 real-state 전후 비교 통과. 결과를 PR에 적고, 확인창 동작은 design.md '한계'에 반영한다.
11. **문서 커밋.** design.md '문서 갱신'의 1단계 줄을 PRODUCT·ARCHITECTURE에 영문 현재 규칙으로 적는다(문서마다 커밋).
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 2단계 — CLI가 완전히 덮는 MCP 도구 제거

12. **테스트 커밋 (red).** 등록 도구 테스트가 남는 66개의 정렬된 목록과 정확히 같다.
    - 검증 — `npm --prefix app test`에서 이 테스트만 실패한다.
13. **구현 커밋.** 2단계 제거 도구 11개와 그것만 쓰던 서비스·렌더러·`controlMedia.ts`·ControlHost 구현을 지운다. 고아가 된 코드만 지운다.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n 'doan_handoff|doan_render|doan_play_open|doan_play_act|doan_play_render|doan_play_close|doan_read_artifact|doan_navigate|doan_open_prototype|doan_get_sort|doan_set_sort|doan_get_workflow' app/src cli/internal/cli/skill.md`가 0건.
14. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 Codex·Claude 앱 대화 한 번씩 돌려 도구 목록이 66개이고 `doan_get_view`가 동작한다.
    - 검증 — 위 항목 통과와 real-state 전후 비교 통과.
15. **문서 커밋.** design.md '문서 갱신'의 2단계 줄.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 3단계 — CLI 정책과 가이드

16. **테스트 커밋 (red).**
    - CLI(`run_test.go`, `onboarding_test.go`, `remove_test.go` 패턴): 앱 대화의 `conversation_refused` 메시지가 design.md 'CLI 거부 메시지' 표대로 하위 명령마다 도구가 있을 때와 없을 때의 두 갈래를 모두 담고 "MCP"라는 낱말이 없다. 터미널에서는 거부하지 않는다. `TestCLISourcesNameNoMCP`의 설명을 새 의도로 고친다.
    - 가이드: `doan skill` 출력에 'Agent rules' 뒤의 독립 '앱 대화 도구' 절, "사람이 요청했을 때만" 묶음, "작업 수락은 완료가 아니다" 규칙이 있다.
    - 검증 — `go test ./...`에서 새 테스트만 실패한다.
17. **구현 커밋.** 거부 메시지, `skill.md` 절, 도구 설명의 한 줄 요약.
    - 검증 — `go test ./...`(`TestSkillGuideFitsToolOutputCap` 포함) 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n "(item|rule) [0-9A-H]\b" eval/scenarios/*/rubric.md`가 가리키는 가이드 항목 문장이 바뀌지 않았다.
18. **eval 시나리오 커밋.** `eval/scenarios/W21`을 복사해 `W21b`를 만들고, rubric에 "터미널 에이전트는 앱 대화 도구를 찾거나 부르지 않고 CLI로 한다" 한 줄을 더한다(사용자 결정 2026-12-05). 기존 id의 의도를 바꾸지 않고 새 id를 쓴다(ARCHITECTURE §14).
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs --eval` 통과(`self-test PASS` 포함).
19. **`/agent-eval`.** `npm --prefix app run package` 뒤 `node eval/run.ts --scenarios W14,W21,W21b,W7,W6b,R10,R14,R15,S1,S2,X1,X4,O3,O6 --agents claude,codex --round in-app-control-cleanup-<날짜>`.
    - 고른 근거: W14·W21·W21b·W7·W6b는 가이드 전체를 읽는다. R10·R14·R15는 새 절과 나란한 handoff·send 안내를 읽는다. S1·S2·X1·X4는 "요청했을 때만" 규칙을 다룬다. O3·O6은 터미널 onboarding이 바뀌지 않았는지 본다.
    - 앱 대화의 거부 메시지는 eval이 `DOAN_APP_CONVERSATION`을 지우므로 측정하지 않는다. round 기록에 제외로 적는다.
    - 실패한 시나리오는 그 에이전트로 `--repeat 2`를 돌려 우연인지 가린다.
    - 검증 — 위 시나리오에서 Claude Code와 Codex가 통과하고 round를 `docs/usability-eval/rounds-2026-12.md`에 기록해 커밋한다.
20. **문서 커밋.** design.md '문서 갱신'의 3단계 줄.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 4단계 — 마무리

21. **문서 승격 커밋.** design.md '문서 갱신'의 4단계 줄. 확인하지 못한 항목(Grok·Antigravity·Copilot control 서버, 패키징·서명, 일괄 삭제 확인창 canvas의 사용자 확인)을 BACKLOG에 적는다. 이 디렉터리를 지운다.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/in-app-control-cleanup`.
