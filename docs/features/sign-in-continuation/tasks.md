# sign-in-continuation — tasks

순서: 순수 함수 → main 셸 → renderer → 실제 앱 확인 → 문서. 공유 schema 변경은 없다.

## 커밋 1 — 순수 함수 (`test:` 뒤 `feat:`)

1. `continuationExcerpt(events, limit)`: 담는 것(사람 메시지, 에이전트 최종 답, 고친 파일 경로)과 빼는 것(도구 출력, 명령·읽기 activity, 첨부, handoff 메시지), `{{n}}` → `[canvas reference]`, 최근 것부터 자르기, 항목 길이 제한, 빈 대화 → 빈 문자열.
   - Verify: `npm --prefix app test` (새 `continuation.test.ts` green)
2. `continuationDecision`: `account_mismatch`·`workspace_mismatch`(조직 알려짐/모름)·`account_unverifiable`·`profile_mismatch`·바뀐 Doan 프로필은 `"continue"`, `reauth`·`sign_out_failed`·`unverified`·`busy`·`session_in_use`·나머지는 지금 코드 그대로.
   - Verify: `npm --prefix app test` (기존 `judgmentCode` 테스트를 이 표로 옮겨 green)
3. `withContinuation(metadata, …)`: session·owner를 함께 바꾸고 `continuedTurns`에 더한다. 상한, 다른 필드 보존. store 읽기에서 잘못된 `continuedTurns`는 버리고 나머지 metadata는 남는다.
   - Verify: `npm --prefix app test` (store 테스트에 저장 상태 비교 포함)
4. `turnPrompt`의 `previousConversation`: 있을 때 필드와 안내 문장, 없을 때 출력이 지금과 같음.
   - Verify: `npm --prefix app test`

## 커밋 2 — main 셸 (`feat:`)

5. `prepare.ts`: 두 거절 지점이 `continuationDecision`으로 이어 가기 준비 결과(stored session 없음, 이어 가기 표시)를 돌려준다. 다섯 provider 공통.
   - Verify: `npm --prefix app test` (prepare 테스트: 다른 계정·다른 조직·증명 불가·바뀐 프로필 → 새 세션 준비; 재인증·점유 → 지금 거절)
6. `service.ts`: 보내기, 대기 메시지 재전송, 사용량 한도 재전송이 이어 가기 준비 결과를 받으면 발췌문을 넣어 보내고, 세션 ID 확정 때 `withContinuation`을 한 번 저장한다. 확정 전 실패·Stop은 metadata를 바꾸지 않는다.
   - Verify: `npm --prefix app test` (fake runner로: 첫 턴 성공 → metadata 교체와 `continuedTurns`; 첫 턴 실패 → 그대로, 다음 보내기에서 다시 발췌문; 사용량 한도 재전송에도 발췌문; 이어 간 뒤 이전 계정 복귀 → 새 세션 유지)
7. 거절 코드 정리: `account_changed`·`workspace_changed`·`sign_in_changed`가 더 만들어지지 않으면 `CONVERSATION_ERRORS`와 소비처에서 뺀다. 저장된 기록에 남지 않는지 `rg`로 확인한다.
   - Verify: `npm --prefix app run typecheck` · `npm --prefix app run lint`

## 커밋 3 — renderer (`feat:`)

8. thread 경계 줄: `continuedTurns`의 턴 앞에 한 번. Main window, 캔버스 대화 패널, prototype window. `dockedRules.ts`의 세 거절 문장과 "Start a new conversation" 동작 제거.
   - Verify: `npm --prefix app test` (threadItems·docked 테스트) · `npm --prefix app run typecheck`
9. (draft를 두기로 하면) `/design-sync`로 경계 줄을 draft와 맞춘다. 생략하면 기존 context 경계 줄과 계산된 스타일이 같은지 같은 테스트로 고정한다.
   - Verify: `npm --prefix app test`

## 실제 앱 확인

10. `/runtime-test`: isolated userData에서 대화 하나를 만든 뒤 owner·profile 불일치를 만든다(저장된 owner의 계정 ID를 바꾸거나 교체로 프로필을 바꾼다). 그 대화에 보내면 거절 없이 새 세션으로 돌고, 경계 줄이 보이고, 첫 프롬프트에 `previousConversation`이 있고, 재시작 뒤에도 경계 줄이 남는지 본다. Claude Code·Codex는 가장 가벼운 모델·낮은 effort의 real 턴 하나씩, 나머지 provider는 fake runner probe.
    - Verify: probe exit 0과 완료 표시, 스크린샷·로그 경로. 실제 두 계정 전환은 하지 못하면 BACKLOG 'Not verified in the real app'에 남긴다.

## 커밋 4 — 문서 (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, 문서별 커밋)

11. PRODUCT: §3 'Resume and permissions'에 두 번째 예외(다른 로그인의 대화에 보낸 메시지는 현재 로그인의 새 세션으로 이어 가고, 이전 세션은 다시 열지 않으며, 새 세션은 발췌문을 받는다), §5 item 3의 'A send to a conversation another sign-in owns'를 이어 가기 규칙과 경계 줄 문구로 다시 쓴다. canvas 패널(§5 item 2)과 prototype window 문장의 "A send refused because the sign-in changed offers 'Start a new conversation'"도 고친다.
    - Verify: `rg -n "Start a new conversation|another sign-in owns|sign_in_changed|account_changed|workspace_changed" docs/PRODUCT.md docs/ARCHITECTURE.md`가 새 규칙만 가리킨다
12. ARCHITECTURE: 'Sign-out and replacement'(다른 계정은 이전 세션을 재개하지 않고, 보내기는 새 세션으로 이어 간다), 'Errors'의 세 코드 문단, metadata `continuedTurns`와 history event를 늘리지 않은 이유(이전 버전 호환), 발췌 범위와 untrusted data 표시.
    - Verify: 위와 같은 `rg`
13. `docs/features/sign-in-continuation/` 삭제. draft를 그렸다면 `00-upcoming/`에서 docs/DIRECTORY.md의 해당 surface 폴더로 옮기고 `doan ls`·`doan check`.
    - Verify: `node .agents/skills/verify/scripts/verify.mjs`
