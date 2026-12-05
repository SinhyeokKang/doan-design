# 작업 순서와 검증

단계마다 PR 하나로 develop에 들어간다(`/deliver bypass`는 한 단계씩 진행한다). 3단계가 머지되기 전에는 tester build와 `/release`를 하지 않는다. 각 단계 PR은 design.md '문서 갱신'의 자기 줄을 같은 PR에서 고친다.

실제 provider를 쓰는 단계는 AGENTS 'Real agent sign-ins'를 따른다: 복제한 sign-in으로 임시 격리 홈에서 돌리고, 가장 가벼운 모델·최저 effort를 쓰고, 끝나면 실패해도 복제본을 지운다. 격리 앱은 `app/runtime/` 지원과 별도 `DOAN_RUNTIME`을 쓰고 `app/runtime/real-state.ts`의 전후 비교를 통과해야 한다.

## 1단계 — 회귀와 경계

1. **PoC: 연결 유지 (커밋 없음).** `.scratch/`에서 design.md 'PoC 의존'의 (1)~(5)를 Codex app-server와 Claude SDK로 확인한다.
   - 검증 — (1)~(4)가 성립하고 (5)의 동작을 적는다. 결과를 design.md 'PoC 의존'에 적는다. 하나라도 성립하지 않으면 멈추고 사용자에게 묻는다.
2. **zod 커밋.** `npm --prefix app install --save-exact zod@4.6.7`.
   - 검증 — `app/package-lock.json`의 `node_modules/zod`가 4.6.7이고 중첩된 `node_modules/*/node_modules/zod`가 없다. `npm --prefix app test` 통과.
3. **테스트 커밋 (red).**
   - 순수 함수: `controlGrant`(design.md '순수 함수'의 경우 전부), Codex 턴 시작 판단, MCP 대기 대상에서 내장 서버 제외, 프롬프트에 `CONTROL_GUIDANCE` 없음, history·drafts의 에이전트 메시지 anchor·첨부와 에이전트 중단 사유 허용.
   - `controlTools.ts` 첫 테스트: fake McpServer로 등록 도구 이름을 모아 `doan_handoff`가 없고 나머지 77개가 있다. interrupt·queue가 Plan에서 `plan_mode`. resume 요청이 바로 시작하지 않고 확인 대기 영수증을 돌려준다.
   - runner 테스트(`runners.test.ts`): Codex 두 번째 턴에 `thread/unsubscribe`·`thread/resume`·`config/mcpServer/reload`가 없다. 같은 턴의 Connect는 다음 턴 시작에 reload 한 번이고 control 도구가 남는다. Claude 재사용 턴에 `setMcpServers`가 없다. control 서버를 못 띄운 runner도 첫 턴과 두 번째 턴의 send가 성공한다. legacy external(Codex·Claude)에는 control 서버가 없다.
   - `acpRunner.test.ts`: `session/new`·`session/load`에 control 서버가 들어가고 턴 종료 때 자격 증명이 폐기된다.
   - 서비스 테스트: 턴 종료 경로(done, failed, Stop, 저장 실패, runner close)마다 지연 작업이 정리된다. 계정 교체는 runner를 닫고 옛 자격 증명 호출을 거절한다. 같은 계정 재로그인은 자격 증명을 유지한다. 앱 종료 때 대기 중인 작업이 cancelled가 되고 control stdio 프로세스가 남지 않는다. 이전 턴 영수증은 같은 대화의 다음 턴만 읽는다. Claude done 턴 뒤 background가 부른 호출은 진행 중인 턴이 없으면 거절된다. 에이전트 중단이 history에 새 사유와 멈춘 쪽 대화 ID로 남는다.
   - 렌더러: Edit and resend가 Overview와 canvas 패널에서 develop `d7fa924a7`처럼 복원한다(다른 대화로 옮김, Replace 뒤 draft 변경, `doan_restore_failed_request`). thread가 에이전트 중단을 사람의 Stop과 다른 문구로 보인다.
   - 형식 fixture: 확장 값이 든 history 한 대화와 drafts agent row. 확장 이전 판정(develop `d7fa924a7`의 함수)으로 읽으면 그 대화만 실패하고 다른 대화와 사람의 초안은 읽힌다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
4. **구현 커밋 A: 형식과 도구.** history·drafts 형식 확장, 에이전트 중단 사유, `doan_handoff`와 `controlHandoff` 제거, interrupt·queue의 Plan 거절, resume 확인 흐름.
   - 검증 — 3의 해당 테스트 통과, `npm --prefix app run typecheck`.
5. **구현 커밋 B: 자격 증명 수명과 주입.** runner당 발급, 호출 시작 시 턴 고정, `turnEnded`와 폐기 분리, Codex·Claude·ACP 주입 한 번, legacy external 제외, 내장 서버의 대기 줄 제외.
   - 검증 — 3의 해당 테스트 통과, `npm --prefix app run typecheck`.
6. **구현 커밋 C: 프롬프트와 Edit and resend.** `CONTROL_GUIDANCE` 제거, Edit and resend 복원, thread의 에이전트 중단 문구.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.
7. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 Codex·Claude 앱 대화를 세 턴씩 돌린다.
   - 두 번째 턴부터 MCP 서버 재시작이 없다(로컬 stdio 더미 커넥터 하나를 붙인 상태).
   - 턴 2의 `doan_get_context`가 돌려준 turn id가 history의 턴 2 id와 같다.
   - 턴 중 Connect 뒤 다음 턴에 reload가 한 번이고 control 도구가 남는다.
   - Stop 뒤 호출이 거절된다.
   - Ask first에서 앱 제어를 요청하지 않은 턴에 승인 카드와 "Waiting for Doan" 줄이 없다.
   - resume 요청은 턴이 끝난 뒤 확인 화면을 띄우고, 거절하면 시작하지 않는다.
   - 일괄 삭제·resume 확인창이 떠 있는 동안 요청한 대화를 지우거나 다른 프로젝트로 옮겼을 때의 동작을 기록한다.
   - 검증 — 위 항목 통과와 real-state 전후 비교 통과. 결과를 PR에 적고, 확인창 동작은 design.md '한계'에 반영한다.
8. **문서 커밋.** design.md '문서 갱신'의 1단계 줄을 PRODUCT·ARCHITECTURE에 영문 현재 규칙으로 적는다(문서마다 커밋).
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 2단계 — CLI가 완전히 덮는 MCP 도구 제거

9. **테스트 커밋 (red).** 등록 도구 테스트에서 2단계 제거 11개가 없고 66개가 남는다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
10. **구현 커밋.** 2단계 제거 도구 11개와 그것만 쓰던 서비스·렌더러·`controlMedia.ts`·ControlHost 구현을 지운다. 고아가 된 코드만 지운다.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과. 제거한 12개 이름으로 `rg`를 돌려 `app/src`와 `cli/internal/cli/skill.md`에서 0건.
11. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 Codex·Claude 앱 대화 한 번씩 돌려 도구 목록이 66개이고 남은 도구 하나(`doan_get_view`)가 동작한다.
    - 검증 — 위 항목 통과와 real-state 전후 비교 통과.
12. **문서 커밋.** design.md '문서 갱신'의 2단계 줄.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 3단계 — CLI 정책과 가이드

13. **테스트 커밋 (red).**
    - CLI(`run_test.go`, `onboarding_test.go`, `remove_test.go` 패턴): 앱 대화의 `conversation_refused` 메시지가 design.md 'CLI 거부 메시지' 표대로 하위 명령마다 도구와 대안을 가리키고 "MCP"라는 낱말이 없다. 터미널에서는 거부하지 않는다. `TestCLISourcesNameNoMCP`의 설명을 새 의도로 고친다.
    - 가이드: `doan skill` 출력에 '앱 대화 도구' 절, "사람이 요청했을 때만" 묶음, "작업 수락은 완료가 아니다" 규칙이 있다.
    - 검증 — `go test ./...`에서 새 테스트만 실패한다.
14. **구현 커밋.** 거부 메시지, `skill.md` 절, 도구 설명의 한 줄 요약.
    - 검증 — `go test ./...`(`TestSkillGuideFitsToolOutputCap` 포함) 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과.
15. **`/agent-eval`.** `npm --prefix app run package` 뒤 `node eval/run.ts --self-test`가 `self-test PASS`를 내고, `node eval/run.ts --scenarios W14,W21,W7,W6b,R10,R14,R15,S1,S2,X1,X4,O3,O6 --agents claude,codex --round in-app-control-cleanup-<날짜>`를 돌린다.
    - W7 rubric은 가이드 항목을 번호로 가리키므로, 절 추가로 번호가 밀리면 rubric을 먼저 맞춘다.
    - 앱 대화의 거부 메시지는 eval이 `DOAN_APP_CONVERSATION`을 지우므로 측정하지 않는다. round 기록에 제외로 적는다.
    - 검증 — self-test PASS, 위 시나리오에서 Claude Code와 Codex가 통과하고 round를 `docs/usability-eval/rounds-2026-12.md`에 기록해 커밋한다.
16. **문서 커밋.** design.md '문서 갱신'의 3단계 줄.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 4단계 — 마무리

17. **문서 승격 커밋.** design.md '문서 갱신'의 4단계 줄. 확인하지 못한 항목(Grok·Antigravity·Copilot control 서버, 패키징·서명, 일괄 삭제 확인창 canvas의 사용자 확인)을 BACKLOG에 적는다. 이 디렉터리를 지운다.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/in-app-control-cleanup`.
