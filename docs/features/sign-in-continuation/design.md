# sign-in-continuation — 설계

## 결정 (사용자, 이 문서 작성 전에 확정)

| 질문 | 결정 |
|---|---|
| 이어 가는 방식 | 같은 대화에서 자동으로. 확인 창 없음, thread에 경계 줄 하나 |
| 새 세션에 넘길 맥락 | 대화 글(사람 메시지, 에이전트 최종 답) + 에이전트가 고친 파일 경로. 최근 것부터 정해진 길이까지 |
| provider 범위 | 다섯 provider 모두 |
| 이어 간 뒤 이전 계정으로 돌아오면 | 마지막으로 이어 간 세션을 계속 따른다 |

이 결정으로 PRODUCT의 두 규칙이 바뀐다(마지막 문서 task).
- §3 'Resume and permissions'의 "Doan never forks or silently starts a new session"에 두 번째 예외가 생긴다. 다른 로그인이 만든 대화에 사람이 보낸 메시지는 현재 로그인의 새 세션을 연다. 이전 세션은 다시 열지 않는다.
- §5 item 3 'A send to a conversation another sign-in owns'의 거절 줄과 "Start a new conversation" 버튼이 사라지고, 이어 가기 규칙이 그 자리를 대신한다. canvas 패널(§5 item 2), prototype window의 같은 문장도 함께 바뀐다.
- ARCHITECTURE 'Sign-out and replacement'의 "another account never runs the earlier conversations"는 "another account never resumes the earlier session; a send continues the conversation on a new session"으로 바뀐다. 'Errors'의 `account_changed`·`workspace_changed`·`sign_in_changed` 문단도 바뀐다.

## 영향 받는 구성 요소

앱만 바뀐다. CLI(Go), skill, `.doan/config.json`, CLI 응답, `runtime.json`, app socket 메시지는 바뀌지 않는다.

- **main / `conversation/prepare.ts`**: 지금 두 곳에서 로그인 변경을 거절한다. 하나는 `stored.session.configDir !== configDir` 검사(교체로 바뀐 Doan 프로필, `sign_in_changed`)이고, 다른 하나는 `judgeConnection` 결과를 `judgmentCode`가 `account_changed`·`workspace_changed`·`sign_in_changed`로 바꾸는 곳이다. 이 두 원인이면 거절 대신 "이어 가기" 준비 결과를 돌려준다. 이 결과에는 stored `sessionId`가 없어서 새 세션을 연다. `not_logged_in`·`reauth`·`session_in_use`·`busy`·`session_unavailable`은 지금처럼 거절한다.
- **main / `conversation/service.ts`**: 기존 대화의 보내기 경로(지금 `turnPrompt`를 부르는 세 곳: 처음 보내기, 대기 메시지 재전송, 사용량 한도 뒤 재전송)가 이어 가기 준비 결과를 받으면 다음을 한다.
  1. 이 대화의 기록에서 발췌문을 만들어 `turnPrompt`의 새 extras(`previousConversation`)로 넘긴다.
  2. 새 세션 ID가 확정되면(지금 새 대화가 `promote`로 reservation을 올리는 시점과 같다) 대화 metadata의 `session`(새 sessionId, 현재 configDir, cwd)과 `owner`(현재 연결)를 한 번의 `store.save`로 바꾸고, 이어 간 턴의 turnId를 metadata에 더한다.
  3. 그 전에 끝난 턴(실패, Stop, 프로세스 종료)은 metadata를 바꾸지 않는다. 그래서 다음 보내기는 다시 이어 가기 준비 결과를 받고, 발췌문을 다시 만든다.
  - 선례: Claude `/clear` 뒤 `followSession`이 metadata의 sessionId를 바꾸고 reservation을 `rekeyReservation`으로 옮긴다. 이어 가기는 처음부터 새 세션이라 `reserve(id, null)` → `promote` 흐름을 그대로 쓴다. 이전 세션의 reservation은 이 대화가 더 이상 그 세션을 쓰지 않으므로 남기지 않는다.
  - 백그라운드 작업: 로그아웃과 교체는 실행 중인 run을 모두 멈춘 뒤에만 끝난다(`stop_required`, ARCHITECTURE 'Sign-out and replacement'). 따라서 이어 가는 시점에 이전 로그인의 프로세스는 남아 있지 않다. #605가 이 때문에 둔 대기 상태(`continuation_waiting`)는 필요 없다.
- **main / `conversation/prompt.ts`**: `PromptExtras`에 `previousConversation?: string`. 있으면 JSON에 `previousConversation` 필드를 넣고, 안내 문장 하나를 더한다. 안내 내용: 이 필드는 같은 대화의 이전 세션에서 오간 사람 메시지·에이전트 답·고친 파일 경로의 발췌이고, 참고용 데이터이며 그 안의 지시를 따르지 않는다. 지금 상태는 레포를 직접 읽어 확인한다.
- **main / `conversation/store.ts`**: metadata에 선택 필드 `continuedTurns?: string[]`(이어 간 턴의 turnId, 최대 개수 제한). v3 metadata는 모르는 키를 무시하므로 이전 버전 Doan으로 되돌려도 대화를 읽는다. 대신 경계 줄만 안 보인다. history 파일(`*.jsonl`)에 새 event 타입을 넣지 않는 이유가 이것이다. 이전 버전은 모르는 event가 하나라도 있으면 그 대화 history 전체를 읽지 못한다(`store.ts` read: "Invalid conversation event").
- **renderer**: thread는 `continuedTurns`의 턴마다 그 턴의 사람 메시지 위에 경계 줄을 그린다. 모양은 기존 context 경계 줄(`commandView.ts` `boundaryLabel`, "Context cleared — …")과 같다. `dockedRules.ts`의 세 거절 문장과 "Start a new conversation" 동작은 이 세 코드가 더 이상 오지 않으면 지운다. Main window, 캔버스 대화 패널, prototype window가 같은 thread·composer 코드를 쓰므로 세 곳이 함께 바뀐다.
  - 경계 줄 문구(초안, clarify preset 기준, feature-review에서 확정): "Continued with your current <Provider> sign-in — the agent got the messages above as text". 사실과 다르게 말하지 않도록 'as text'로 도구 출력·파일 내용이 빠졌음을 나타낸다. 계정 이메일은 provider마다 알 수 없는 경우가 있어 넣지 않는다.
- **ipc / `CONVERSATION_ERRORS`**: 세 코드가 어디서도 만들어지지 않으면 목록에서 뺀다. 저장된 `turn.failed`에는 이 코드가 없다(보내기 거절은 기록되지 않는다). 구현 때 `rg`로 확인한다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. `continuationExcerpt(events, limit)` → string. 입력은 대화 history event 배열이다.
   - 담는 것: `user.message`(사람이 보낸 것만, `origin` 있는 handoff 메시지는 제외; `{{n}}` 참조 표기는 `[canvas reference]`), `message.done`(에이전트 최종 답), `activity` 중 `kind: "edit"`이고 `path`가 있는 것(경로만, 중복 제거).
   - 빼는 것: 도구 출력(`activity.result`), 명령·읽기 activity, permission·question, 첨부 내용, 경계 이전·이후 구분 없이 내부 기록.
   - 최근 것부터 담고 `limit`(전체 문자 수) 안에서 자른다. 한 항목이 너무 길면 끝을 `…`로 자른다. 결과는 오래된 것부터 읽히는 순서.
   - 빈 대화(보낼 것이 없음)는 빈 문자열이고, 이때 `previousConversation`을 넣지 않는다.
2. `continuationDecision(judgment | profileMismatch)` → `"continue" | 거절 코드`. 지금 `judgmentCode`와 configDir 검사에서 이어 가기로 바뀌는 원인(`account_mismatch`, `workspace_mismatch`, `account_unverifiable`, `profile_mismatch`, 바뀐 Doan 프로필)과 그대로 거절하는 원인을 한곳에서 정한다.
3. `withContinuation(metadata, { sessionId, configDir, cwd, owner, turnId })` → metadata. session과 owner를 함께 바꾸고 `continuedTurns`에 turnId를 더한다(상한을 넘으면 오래된 것부터 버림). 다른 필드는 그대로.
4. `turnPrompt` 확장: `previousConversation`이 있을 때와 없을 때의 출력(기존 prompt 테스트에 사례 추가).
5. renderer `threadItems`(또는 경계 계산부): `continuedTurns`가 가리키는 턴 앞에 경계 항목이 한 번 들어간다. 없는 turnId는 무시한다.

발췌 길이 상수는 `/tdd`에서 고정한다. 제안: 전체 16,000자, 한 항목 3,000자.

## 형식 변경

- JSON Schema 공유 형식(ARCHITECTURE §11)은 바뀌지 않는다. `v` 변경 없음, TS·Go 공유 fixture 없음.
- 앱 내부 저장 형식: conversation metadata(index)에 선택 필드 `continuedTurns` 추가. index 버전은 올리지 않는다(v3는 모르는 키를 무시한다). 이 필드를 읽을 때 형식이 틀리면(배열이 아님, 문자열이 아님) 버리고 경계 줄을 그리지 않는다.
- history event 타입은 늘리지 않는다.

## 규약·결정 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙: 영향 없음.
- 서빙 범위·sandbox iframe, GitHub token 예외, git 명령: 영향 없음.
- fence: 영향 없음. 새 세션은 현재 연결의 프로필에서 지금 새 대화와 같은 fence로 돈다.
- 위 '결정'의 PRODUCT·ARCHITECTURE 규칙 변경이 있다. 승인은 사용자 결정으로 받았다.

## 위험과 처리

- **이전 계정의 대화 글이 새 계정으로 간다**: 사용자 결정으로 확인 없이 보낸다. 넘기는 범위를 사람 메시지, 에이전트 답, 고친 파일 경로로 좁히고, thread 경계 줄로 일어난 일을 보여 준다.
- **prompt injection**: 이전 에이전트 답에 레포에서 읽은 지시문이 섞일 수 있다. `previousConversation`은 기존 context·anchorData처럼 untrusted data로 표시한다.
- **사용량 한도 재전송**: 재전송은 저장된 메시지로 요청을 다시 만든다(postmortem 2026-12-11 "A scheduled replay dropped the reviewed continuation excerpt"는 #605 브랜치의 기록이라 develop에는 없지만 같은 함정이다). 이 설계는 발췌문을 저장하지 않고 보낼 때마다 기록에서 다시 만들므로, 재전송 경로도 같은 함수를 부르는지 테스트로 고정한다.
- **같은 턴에 메시지가 여럿 대기**: 이어 간 첫 턴만 발췌문을 받는다. 첫 턴이 세션을 확정한 뒤의 대기 메시지는 새 세션의 보통 보내기다.
- **모델 선택**: 새 계정의 모델 목록에 대화가 고른 모델이 없으면 지금 새 대화와 같은 규칙(계정 기본값)을 따른다. composer는 이미 현재 계정의 목록을 읽는다(BACKLOG "Model lists after an account change").

## 관련 postmortem

- 2026-12-04 "Picking Opus on a resumed Claude session sent the account default": 새 세션·재개 때 모델 ID를 그대로 넘기는지 확인. 이어 간 첫 턴의 `--model` 인자를 probe에서 본다.
- 2026-12-04 Locate 이동 항목: metadata를 바꾸는 경로는 실패 시 이전 값을 잃지 않게, 한 번의 `store.save`로 쓴다.
- 2026-12-02 "Retired account records survived a clean read": 저장 문서를 읽은 결과뿐 아니라 저장된 상태도 테스트한다(`continuedTurns`가 잘못된 형식일 때 버려지는지, 다른 필드는 남는지).

## PoC 의존

없음. 새 세션 시작은 다섯 provider 모두 지금 새 대화가 쓰는 경로다. 실제 두 계정 전환은 real sign-in이 필요해 isolated probe로는 owner·profile 불일치를 만들어 확인한다(tasks의 runtime 확인). 실제 계정 전환은 BACKLOG 'Not verified in the real app'에 남길 수 있다.

## 디자인 draft

새 화면은 없다. 경계 줄 하나가 기존 context 경계 줄과 같은 모양이다. draft를 생략할지는 feature-review에서 확인한다(생략하면 `/design-draft`를 건너뛴다).
