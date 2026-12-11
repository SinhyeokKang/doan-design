# sign-in-continuation — tasks

순서는 순수 함수, main 셸, main→renderer 전달, renderer, 실제 앱 확인, 문서다. 공유 schema 변경은 없다. 디자인 draft는 두지 않는다(design.md '경계 줄 전달').

## 커밋 1 — 순수 함수 (`test:` 뒤 `feat:`)

1. `continuationExcerpt`
   - 범위: 마지막 cleared 경계 뒤의 메시지만 담는다. clear가 없으면 처음부터 담는다.
   - 담는 것:
     - 사람 메시지. `{{n}}`은 `[canvas reference]`로 바꾼다.
     - 다른 대화에서 온 메시지. 출처를 표시한다.
     - 턴마다 마지막 `message.done`. 한 턴에 여러 개면 마지막 것만 담는다.
     - edit 경로. 중복은 하나만 남긴다.
   - 빼는 것: `activity.result`, read·command activity, permission, question, 첨부.
   - 자르기: 최근 것부터 전체 16,000자, 항목당 3,000자. 3,000자를 넘는 메시지 하나도 이 규칙으로 자른다.
   - 비는 경우: 빈 대화, 그리고 clear 뒤에 아무것도 없는 대화는 빈 문자열을 돌려준다.
   - Verify: `npm --prefix app test` (새 `continuation.test.ts` green)
2. `continuationDecision`: 이어 가기 원인 다섯은 `"continue"`를 돌려준다. `reauth`, `sign_out_failed`, `unverified`, `busy`, `session_in_use`와 나머지는 지금 코드와 같다.
   - Verify: `npm --prefix app test` (기존 `judgmentCode` 사례를 이 표로 옮겨 green)
3. `needsExcerpt`
   - 이어 간 턴이 발췌를 담아 답으로 끝났으면 거짓이다.
   - 다음 경우는 참이다:
     - 실패
     - Stop
     - 사용량 한도
     - 명령만 보낸 턴
     - 두 번째로 이어 간 턴
   - Verify: `npm --prefix app test`
4. `withContinuation`과 store 읽기
   - session과 owner를 함께 바꾸고 `continuedTurns`에 추가한다. 상한은 64이고, 넘으면 오래된 것부터 버린다.
   - 다른 필드는 그대로 둔다. 저장된 문서끼리 비교해 확인한다.
   - 형식이 틀린 항목은 버린다.
   - 이전 버전 형식(필드 없음)도 읽는다.
   - Verify: `npm --prefix app test` (store 테스트)
5. `turnPrompt`·`handoffPrompt`의 `previousConversation`: 값이 있으면 필드와 안내 문장이 들어간다. 없으면 출력이 지금과 같다.
   - Verify: `npm --prefix app test` (prompt 테스트)
6. 모델 선택: 저장된 모델이 현재 계정 목록에 있으면 그 모델, 없으면 계정 기본값.
   - Verify: `npm --prefix app test`

## 커밋 2 — main 셸 (`feat:`)

7. `prepare.ts`
   - 거절 지점 두 곳이 `continuationDecision`을 거쳐 `continued` 준비 결과를 돌려준다(stored sessionId 없음).
   - `continued`와 `reusing`이 함께 오면 `session_unavailable`로 거절한다.
   - cwd가 root 밖이면 지금처럼 `outside_root`로 거절한다.
   - 기존 `account.test.ts`의 거절 사례(다른 계정, 다른 조직, 증명 불가, 바뀐 Codex staged profile, Copilot host)를 이어 가기 사례로 옮긴다. 재인증과 점유 사례는 거절로 남긴다.
   - Verify: `npm --prefix app test`
8. `service.ts` `submitOnce`
   - `continued`이면 다음을 처리한다:
     - 세션 ID 검사 예외
     - 예약 `rekeyReservation`
     - `needsExcerpt`에 따른 발췌 주입: 사람 메시지는 `turnPrompt`로, 에이전트 메시지는 `handoffPrompt`로 넣는다. 명령·asIs는 발췌 없이 보낸다.
     - 받아들일 때 한 번의 `store.save`로 `withContinuation`을 저장한다.
     - 그 직후 `boundaryChanged`(`continued`)를 보낸다.
     - 모델 선택(task 6)을 적용한다.
   - provider마다 새 sessionId를 언제 알 수 있는지 확인한다. accepted 뒤에 오는 provider는 그때 한 번 더 저장한다.
   - Verify: `npm --prefix app test`. fake runner로 다음을 확인한다:
     - (a) 진입점 넷(사람, 대기 flush, 사용량 한도 재전송, 에이전트 send)이 모두 이어 간다.
     - (b) 첫 턴 실패나 Stop 뒤 다음 보내기에 발췌가 다시 들어간다.
     - (c) 사용량 한도에 걸리면 자동 재전송이 켜지고(`settleLimit`), 재전송에도 발췌가 들어간다.
     - (d) 첫 턴이 명령이면 발췌가 없고, 다음 메시지에 들어간다.
     - (e) 이어 간 뒤 계정을 또 바꾸면 경계가 둘이 된다.
     - (f) 이어 가기 전에 원래 계정(증명 가능)으로 돌아오면 원래 세션을 resume한다.
     - (g) 이전 Claude 프로세스를 기다리는 동안 계정이 바뀌어도 위 규칙대로 처리한다.
     - (h) 두 창에서 동시에 보내면 한쪽은 `busy`다.
     - (i) `doan_read_conversation` 결과는 이어 가기 전과 같다.
9. 거절 코드 정리: `account_changed`, `workspace_changed`, `sign_in_changed`를 `CONVERSATION_ERRORS`와 소비처에서 뺀다. 이 코드를 쓰는 테스트는 `account.test.ts`, `ipc.test.ts`, `drafts.test.ts`, `dockedRules.test.ts`, `canvasConversation.test.ts`, `PrototypeConversation.view.test.tsx`다.
   - Verify: `rg -n "account_changed|workspace_changed|sign_in_changed" app/src`가 아무것도 찾지 않는다. `npm --prefix app run typecheck`, `npm --prefix app run lint`

## 커밋 3 — 경계 줄 전달과 renderer (`feat:`)

10. `BoundaryKind`에 `continued`(빈 발췌 구분 포함)를 더한다.
    - main `read()`가 `continuedTurns`에서 경계를 만든다.
    - 실시간 신호는 기존 `conversation:boundary`, preload `onConversationBoundary`, prototype `conversationScope.ts` 경로로 보낸다.
    - Verify: `npm --prefix app test` (`src/preload/index.test.ts`, conversationStore 테스트)
11. renderer
    - `threadItems`: `continued` 경계를 그 턴의 첫 메시지 앞에 한 번만 넣는다. 없는 turnId는 무시한다.
    - `boundaryLabel`: 두 라벨을 둔다.
    - `threadCommands`: `continued` 뒤에는 `usageStale`이다.
    - 실시간 경계가 생기면 composer status region에서 한 번 알린다.
    - `dockedRules.ts`에서는 `OTHER_SIGN_IN`만 지운다. `startNew`는 `session_unavailable`과 `no_session`에서 그대로 둔다.
    - Main window, 캔버스 대화 패널, prototype window가 같은 코드를 쓰는지 확인한다.
    - Verify: `npm --prefix app test` (threadItems, commandView, dockedRules, canvasConversation, PrototypeConversation 테스트), `npm --prefix app run typecheck`

## 실제 앱 확인

12. `/runtime-test`
    - **환경**: isolated userData, 임시 HOME, fake SHELL을 쓴다. `beginRealStateWindow`/`compare()`로 실제 상태가 바뀌지 않았는지 확인한다.
    - **불일치 만들기**: 앱을 끈 상태에서 저장된 index의 owner 계정 ID를 바꾼다. 또는 교체로 프로필을 바꾼다. 그다음 앱을 띄운다.
    - **확인할 것**:
      - Claude Code와 Codex에서 보내면 거절 없이 새 세션으로 돈다.
        - real 턴을 provider당 하나씩 돌린다(가장 가벼운 모델, 가장 낮은 effort).
        - sign-in은 격리 agent home에 복제해 쓴다. 토큰 만료를 먼저 확인하고, 끝나면 지운다.
      - 경계 줄이 Main window, 캔버스 패널, prototype window에 보인다. 각각 스크린샷을 남긴다.
      - 첫 프롬프트에 `previousConversation`이 있고, `--model` 인자가 맞다.
      - 재시작 뒤에도 경계 줄이 남는다.
    - **ACP 세 provider**: 실제 앱 확인은 하지 않고, 위 task 8의 fake runner 테스트로 대신한다.
    - Verify: probe exit 0과 완료 표시, 스크린샷·로그 경로, real-state 결과. 실제 두 계정 전환을 하지 못하면 BACKLOG 'Not verified in the real app'에 적는다.
13. `/control-eval` 판단
    - `previousConversation` 안내 문장은 이어 간 턴에만 들어간다. 기존 시나리오의 프롬프트를 바꾸는지 `eval/control/` 시나리오를 보고 판단한다.
    - 영향 받는 시나리오가 있으면 그것만 돌리고, 없으면 PR 본문에 이유를 적는다.
    - Verify: PR 본문의 control-eval 항목

## 커밋 4 — 문서 (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, 문서별 커밋)

14. PRODUCT
    - §3 'Resume and permissions'에 두 번째 예외를 적는다. 다른 로그인이 만든 대화로 가는 메시지는 현재 로그인의 새 세션으로 이어 간다. 이전 세션은 다시 열지 않고, 새 세션은 발췌를 받는다.
    - §5 item 3 'A send to a conversation another sign-in owns'를 이어 가기 규칙, 경계 줄 문구, 한계(증명 못 하는 재로그인)로 다시 쓴다.
    - 캔버스 패널(§5 item 2)과 prototype window의 "A send refused because the sign-in changed…"를 고친다.
    - 에이전트 send(§5 item 2 'Handoff', In scope 10)의 거절 조건을 고친다.
    - Verify: `rg -n "Start a new conversation|another sign-in owns|sign_in_changed|account_changed|workspace_changed|sign-in changed" docs/PRODUCT.md docs/ARCHITECTURE.md`가 새 규칙만 가리킨다.
15. ARCHITECTURE
    - 'Sign-out and replacement'
    - 'Errors'
    - metadata `continuedTurns`, 그리고 history event를 늘리지 않은 이유(이전 버전 호환)
    - `BoundaryKind` `continued`
    - 발췌 범위와 untrusted data 표시
    - `submitOnce`의 예약 rekey와 커밋 시점
    - Verify: 위와 같은 `rg`
16. `docs/features/sign-in-continuation/`을 지운다.
    - Verify: `test ! -d docs/features/sign-in-continuation`, `node .agents/skills/verify/scripts/verify.mjs`
