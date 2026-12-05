# 작업 순서와 검증

단계마다 PR 하나로 develop에 들어간다(`/deliver bypass`는 한 단계씩 진행한다). 1단계가 머지되기 전에는 tester build와 `/release`를 하지 않는다.

## 1단계 — 도구를 안 써도 겪는 문제

1. **PoC: 연결 유지 (커밋 없음).** `.scratch/`에서 Codex app-server와 Claude SDK에 stdio MCP 서버를 한 번 주입하고, 세 턴 동안 같은 서버 프로세스·연결로 도구가 불리는지, 턴 사이 호출이 앱 판정으로 거절되는지 확인한다. 실제 provider는 복제한 sign-in과 가장 가벼운 모델·최저 effort로 돌리고 끝나면 복제본을 지운다(AGENTS 'Real agent sign-ins').
   - 검증 — 세 턴의 서버 PID·연결 ID가 같다. 결과를 design.md 'PoC 의존'에 적는다. 성립하지 않으면 멈추고 사용자에게 묻는다.
2. **테스트 커밋 (red).**
   - 순수 함수: `controlGrant`(진행 중인 턴/없음/폐기/다른 runner), 등록 도구 이름 목록(1단계 제거 5개 없음), 프롬프트에 `CONTROL_GUIDANCE` 없음, origin `user.message`와 agent row의 anchor·첨부 거절, Codex 턴 시작 판단(control 때문에 reload 없음, 커넥터 세대 변경 시 reload, reload 거절 시 턴 계속).
   - runner 테스트(`runners.test.ts`): Codex 두 번째 턴에 `thread/unsubscribe`·`thread/resume`·`config/mcpServer/reload`가 없다. Claude 재사용 턴에 `setMcpServers`가 없다. control 서버를 못 띄운 첫 턴도 send가 성공한다.
   - `overviewRun.test.ts`: Edit and resend 중 다른 대화로 옮겼을 때 develop `d7fa924a7`의 복원 동작.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
3. **구현 커밋.** runner당 자격 증명과 호출마다의 턴 판정, Codex·Claude·ACP 주입을 runner 열기 한 번으로, 1단계 제거 도구 5개와 그 서비스·렌더러 경로, origin 형식 되돌림, `CONTROL_GUIDANCE` 제거, Edit and resend 복원, zod 정리(develop `d7fa924a7`의 4.6.7로 되돌리고 `@modelcontextprotocol/server`와 맞는지 확인).
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과. `npm --prefix app ls zod`에 hoist 버전이 하나다.
4. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 격리 앱에서 Codex·Claude 앱 대화를 세 턴씩 돌린다: 두 번째 턴부터 MCP 재시작 없음, Figma 같은 커넥터가 있어도 도구 유지, 도구 호출 한 번이 턴 caller로 판정, Stop 뒤 호출 거절, Ask first에서 도구를 요청하지 않은 턴에 승인 카드 없음.
   - 검증 — 위 항목 통과와 `app/runtime/real-state.ts` 전후 비교 통과. 결과를 PR에 적는다.

## 2단계 — CLI와 겹치는 MCP 도구 제거

5. **테스트 커밋 (red).** 등록 도구 이름 목록에서 design.md 정리표의 2단계 제거 15개가 없고, 유지 도구 58개가 있다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
6. **구현 커밋.** 2단계 제거 도구 15개와 그것만 쓰던 서비스·렌더러·artifact 코드를 지운다. 고아가 된 코드만 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.

## 3단계 — CLI 정책과 가이드

7. **테스트 커밋 (red).** CLI(`onboarding_test.go`, `remove_test.go` 패턴): 앱 대화의 `conversation_refused` 메시지가 `doan_open_add_projects`·`doan_request_connection`·`doan_remove_project`를 가리키고, 터미널 메시지는 그대로다. 가이드 테스트: `doan skill` 출력에 '앱 대화 도구' 절과 화면 조작 "요청했을 때만" 규칙이 있다.
   - 검증 — `go test ./...`에서 새 테스트만 실패한다.
8. **구현 커밋.** 거부 메시지와 `skill.md` 절. 도구 설명(`controlTools.ts`)이 가이드와 같은 규칙을 말하는지 맞춘다.
   - 검증 — `go test ./...`, `node .agents/skills/verify/scripts/verify.mjs` 통과, 실제 설치 경로 가이드 크기 확인(postmortem 2026-11-30).
9. **`/agent-eval`.** 가이드와 CLI 메시지가 바뀌었으므로 영향 시나리오를 고른다(가이드 전체를 읽는 시나리오와 onboarding·remove 거부를 다루는 시나리오). `node eval/run.ts --self-test`가 `self-test PASS`를 낸 뒤 `node eval/run.ts --scenarios <ids> --agents claude,codex`.
   - 검증 — self-test PASS, 고른 시나리오에서 Claude Code와 Codex가 통과한다.

## 4단계 — 평가와 문서

10. **PoC: 앱 대화 eval (커밋 없음).** eval runner가 격리 패키지 앱에서 앱 대화를 시작하고 그 대화의 MCP 도구 호출을 증거로 읽을 수 있는지 `.scratch/`에서 확인한다.
    - 검증 — 한 번의 앱 대화에서 도구 호출 기록을 얻는다. 안 되면 11은 사용자에게 다시 묻는다.
11. **eval 시나리오 커밋.** 앱 대화에서 화면 읽기 도구(`doan_get_view`·`doan_inspect`)를 쓰는 시나리오 하나와 그 fixture를 더한다.
    - 검증 — `node eval/run.ts --self-test`가 PASS, `node eval/run.ts --scenarios <새 id> --agents claude,codex`에서 둘 다 통과한다.
12. **문서 승격 커밋.** design.md '관례·결정 영향'의 항목을 PRODUCT와 ARCHITECTURE에 영문 현재 규칙으로 적는다(In scope 6·7·9·10, Out of scope 4, fence 문장, 'MCP tools', 'Built-in in-app control'의 자격 증명 수명, §4, §6 'Skills', §7의 ACP `mcpServers: []` 서술, 'Usability eval'). 확인하지 못한 항목(Grok·Antigravity·Copilot control 서버, 패키징·서명, 일괄 삭제 확인창 canvas의 사용자 확인)을 BACKLOG에 적는다. 이 디렉터리를 지운다.
    - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/in-app-control-cleanup`.
