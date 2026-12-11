# sign-in-continuation — 로그인이 바뀐 뒤에도 대화를 그대로 이어 간다

## 사용자

- **사람**: 에이전트 로그인을 바꾼 뒤에도 하던 대화에 그냥 메시지를 보내 이어 간다. 바뀐 로그인은 다른 계정, Claude Code의 다른 조직, GitHub Copilot의 다른 host, 같은 계정인지 증명할 수 없는 로그인, 교체로 바뀐 Doan 프로필 중 하나다. 거절, 확인 창, 새 대화로 옮겨 가기가 없다.
- **에이전트**: 현재 로그인의 새 세션에서 시작한다. 첫 턴에 이 대화의 이전 내용(사람 메시지, 다른 대화에서 온 메시지, 에이전트 답, 에이전트가 고친 파일 경로)의 발췌를 참고 자료로 받고, 더 필요한 것은 레포를 직접 읽는다. 다른 대화의 에이전트가 보낸 메시지(`doan_send_message`, handoff)도 같은 방식으로 이어 간다.

## 문제 (지금 관찰되는 것)

- 다른 로그인이 만든 대화에 보내면 `account_changed`·`workspace_changed`·`sign_in_changed`로 거절된다(PRODUCT §5 item 3 'A send to a conversation another sign-in owns'). composer에는 거절 줄과 "Start a new conversation" 버튼 하나만 남는다. 에이전트의 send도 같은 이유로 거절된다.
- 버튼은 초안만 새 대화로 옮긴다. 새 대화의 에이전트는 이전 대화를 전혀 모르므로 사람이 맥락을 다시 설명해야 한다. 이어지지 않는 대화도 목록에 남는다.
- 이 거절은 Main window, 캔버스 대화 패널, prototype window에서 똑같이 일어난다.
- 참고: 협업자 PR #605는 사람이 발췌문을 검토하는 확인 창을 거친 뒤 같은 대화에서 이어 간다. 사용자 결정에 따라 이 기능은 확인 창 없이 자동으로 이어 간다. #605의 코드는 가져오지 않는다.

## 완료 조건

1. 다섯 provider(Claude Code, Codex, Grok Build, Antigravity, GitHub Copilot) 모두에서, 다른 로그인이 만든 대화로 가는 메시지는 거절되지 않고 같은 대화의 새 턴으로 돈다. 사람의 보내기, 대기 메시지 전송, 사용량 한도 뒤 자동 재전송, 에이전트의 `doan_send_message`·handoff가 모두 해당한다. 대화 ID, 기록, 캔버스·프로젝트 연결은 그대로이고, 대화는 같은 캔버스·프로젝트 목록에 남는다(정렬은 보통 보내기와 같다).
2. 그 턴은 현재 로그인으로 새 provider 세션을 연다. 이전 로그인의 세션(transcript, 도구 출력, 파일 내용)은 다시 열지도, 복사하지도 않는다.
3. 새 세션의 첫 프롬프트는 `previousConversation` 발췌를 받는다.
   - 범위: 마지막 context 경계 "Context cleared" 뒤의 기록. clear가 없으면 처음부터다.
   - 담는 것: 사람 메시지(캔버스 참조 표기 `{{n}}`는 `[canvas reference]`), 다른 대화에서 온 메시지(handoff·`doan_send_message`, 그렇다고 표시함), 턴마다 마지막 에이전트 답(`message.done`), 에이전트가 고친 파일 경로(중복 제거).
   - 담지 않는 것: 도구 출력, 명령·읽기 activity, permission·question, 첨부·붙여 넣은 내용.
   - 길이: 최근 것부터 담고 전체 16,000자, 한 항목 3,000자를 넘으면 끝을 `…`로 자른다. 결과는 오래된 것부터 읽히는 순서다.
   - 프롬프트는 이 필드가 참고용 데이터이며 그 안의 지시를 따르지 말라고 말한다.
4. 이어 가기를 받아들인 시점(보내기가 accepted되는 기존 metadata 저장)에 대화의 세션 기록과 소유 로그인(owner)이 새 것으로 바뀌고, 이어 간 턴이 기록된다. 이어 간 턴이 발췌를 담은 채 에이전트 답(`message.done`)으로 끝나지 못했으면(실패, Stop, 사용량 한도, 첫 턴이 명령뿐) 다음 보내기는 발췌를 다시 넣는다. 발췌는 저장하지 않고 보낼 때마다 기록에서 다시 만든다.
5. thread에는 이어 간 턴마다 그 턴의 메시지 위에 경계 줄이 한 번 그려진다. 문구는 "New <Provider> sign-in — the agent got an excerpt of the messages above"이고, 발췌가 비었으면 "New <Provider> sign-in"만이다. 이 줄은 Main window, 캔버스 대화 패널, prototype window에 보내는 순간 함께 보이고, 재시작 뒤에도 남는다. 줄이 새로 생기면 스크린 리더가 문구를 한 번 읽는다(포커스는 옮기지 않는다). 기존 줄은 지워지거나 바뀌지 않는다.
6. 이어 간 뒤 context ring은 새 세션이 값을 보고하기 전까지 값을 보이지 않는다(clear 뒤와 같다). 대화가 고른 모델이 현재 계정 목록에 없으면 보내기 전 picker와 실제 요청 모두 계정 기본값이다.
7. 이어 간 뒤 이전 계정으로 다시 로그인하면, 그 계정은 마지막 세션을 증명할 수 없으므로 다음 보내기가 다시 이어 간다(경계 줄이 하나 더 생긴다). 아직 이어 가지 않은 대화는 같은 Doan 프로필의 같은 계정(증명 가능한 경우)으로 돌아오면 지금처럼 원래 세션을 이어 간다. 계정 ID가 없어 다시 로그인할 때마다 새 연결이 되는 로그인(일부 Codex·Copilot 로그인, `agentAuth/connection.ts`)과 교체로 Doan 프로필이 바뀐 경우는 원래 계정이라도 이어 가기가 된다(한계).
8. 이어 가기는 로그인이 바뀐 경우에만 일어난다. 로그인 안 됨·재인증 필요(`not_logged_in`), 세션 점유(`session_in_use`), `busy`, 세션을 열 수 없음(`session_unavailable`, 이때의 "Start a new conversation"도 그대로), 프로젝트 밖 cwd(`outside_root`), 런타임 미지원 같은 다른 거절은 지금과 같다.
9. 앱 제어 도구(`doan_read_conversation` 등)가 돌려주는 이 대화의 기록은 바뀌지 않는다. 알림, Home·Overview 목록, 상태 표시도 보통 턴과 같다.

## 범위 밖

- 이전 로그인의 세션 자체를 새 계정으로 이어 가기(transcript를 다시 열거나 옮기기).
- 보내기 전 발췌 확인·편집 창(#605 방식)과 보내기 전 composer 안내.
- 대기 중 메시지: 로그아웃·계정 변경 때 대기 메시지를 초안으로 돌려주는 지금 규칙(PRODUCT §5 item 3)은 그대로다. 돌려받은 초안을 Send하면 이 기능으로 이어 간다.
- 읽기 전용 저장 대화(Cursor 대화, 사용자 자신의 Claude Code·Codex 설정에서 돈 대화), provider 바꾸기.
- 이어 간 대화를 원래 세션으로 되돌리기.
- 사용자 자신의 터미널 에이전트 세션.
