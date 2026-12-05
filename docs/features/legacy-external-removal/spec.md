# legacy external 경로 제거

## 사용자

- **사람**
  - 캔버스나 프로토타입 창에서 새 대화를 시작하는 사람. Terminal session 선택지가 사라진다.
  - legacy owner 대화가 목록에 남아 있는 사람. 터미널 세션을 이어받은 대화와, index v1 시절(계정 개념 이전)에 앱에서 시작한 Home·Overview·캔버스 대화가 모두 여기에 든다.
  - 잃는 것: 터미널에서 그리던 세션의 맥락을 앱 대화로 가져오는 길, 사람의 `~/.claude`·`~/.codex` 설정(사용자 skill, hook, 터미널 MCP)으로 앱 대화를 돌리는 길. Doan 연결이 없는 사람은 앱에서 대화하려면 agent sign-in이 필요하다.
  - 남는 길: 터미널 에이전트로 계속하면서 `doan active`와 chip으로 가리키기(PRODUCT §4 Loop 4), Doan 연결로 새 대화 시작.
- **에이전트**: 터미널에서 `doan check`를 실행하는 에이전트. 출력과 종료 코드는 바뀌지 않고, 저장소 밖(사용자 데이터 폴더)에 쓰던 세션 기록만 사라진다.

## 문제

- Doan에는 대화를 실행하는 길이 둘이다. Doan 연결(앱 계정 프로필, fence 안)과 legacy external(설치된 CLI와 사람의 실제 `~/.claude`·`~/.codex`, fence 밖)이다.
- legacy external은 "터미널에서 하던 세션을 앱에서 이어 가기"(PRODUCT §3 In scope 6) 하나를 위해 있다. 그런데 fence, MCP 주입, runner, 사용량, 권한 picker, Capture area, 프로토타입 창, usage limit마다 예외 분기를 만든다.
- 셸 `doan check`는 이 경로를 위해 사용자 데이터 폴더의 `sessions.jsonl`에 세션 기록을 남긴다. 이 기록을 읽는 곳은 legacy 이어받기와, 프로젝트에 다시 들어갈 때 worktree를 고르는 shell activity 둘뿐이다.
- BACKLOG에는 이 경로 때문에만 생긴 미결 항목이 있다(`CLAUDE_CONFIG_DIR` 정규화, terminal마다 다른 profile, 이어받은 세션의 소스 접근 등).

## 사용자 결정 (2026-12-05)

- legacy external 경로를 제거한다(BACKLOG `46b5a2ddd`). PRODUCT §3 In scope 6의 터미널 세션 이어받기 약속을 거둔다.
- 기존 legacy owner 대화는 'Stored Cursor conversations'(PRODUCT §3)와 같은 읽기 전용 규칙을 따른다: composer 자리에 안내(tray·context ring 없음), thread의 보내기 계열 동작 숨김, 복사·삭제 가능, 남은 초안은 디스크에 그대로 두고 대화를 지울 때 함께 지운다.
- 안내 문구: "This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue. Start a new conversation to keep working."
- 셸 `doan check`는 세션 기록을 남기지 않는다. 프로젝트 재진입 때의 worktree 선택은 앱 대화 기록과 저장된 선택만으로 한다.
- Terminal session을 그린 기존 canvas는 그 상태만 지운다.
- 순서: in-app-control-cleanup 다음에 진행한다(둘 다 `runners.ts`·`service.ts`를 건드린다).

## 완료 조건

- 캔버스와 프로토타입 창의 새 대화 상태에 Terminal session 선택지와 "Linked by doan check at …" 줄이 없다. 새 대화는 언제나 Doan 연결로 시작한다.
- legacy owner 대화를 캔버스 패널, Project Overview, 프로토타입 창, Quick Open 어디서 열어도 기록이 보이고 composer 자리에 위 안내가 보인다. 안내에는 버튼이 없다. tray와 context ring이 없고, thread의 Resend·Edit and resend·Quote·restore가 없고, 끝 줄의 아이콘 자리에는 provider mark가 들어간다(Cursor 대화와 같다). 복사와 삭제는 된다.
- owner를 아직 모르는 첫 프레임에는 입력란이 입력을 받지 않는다(Cursor 대화와 같은 처리).
- 열 때 포커스는 thread로 가고, 안내는 읽기 순서에서 thread 다음에 온다. header의 New conversation에 키보드로 닿는다.
- Picker, Capture area, 크기 bubble의 Add to message, Edit > Pick from Canvas는 legacy owner 대화가 보일 때 꺼지고, tooltip은 "This conversation can’t continue."를 쓴다.
- docked buddy는 legacy owner 대화에서 "입력을 받지 않는 card" 규칙을 따른다.
- 메인 프로세스는 legacy owner 대화로 가는 send, queue, send now, take draft, 사용량 한도 대기 send, 에이전트 Send 수신자 선택, in-app control의 대화 메시지를 `session_unavailable`로 거절한다(Cursor 대화를 거절하는 같은 입구). 이때 runner 예약이나 working 상태가 생기지 않는다. IPC start의 `mode: "resume"`은 `bad_request`다.
- legacy owner 대화가 남아 있어도 대화 목록 전체가 읽힌다(`index.json` v1·v3의 legacy owner를 지금처럼 받는다). 그 대화의 `drafts.json` 초안은 열어도, 재시작해도 바뀌지 않고, 대화를 지우면 함께 지워진다.
- 셸 `doan check`는 사용자 데이터 폴더에 쓰지 않는다. 출력과 종료 코드는 지금과 같다. `doan work`는 지금처럼 환경 변수의 세션 ID를 쓴다.
- 앱은 `sessions.jsonl`을 읽지 않는다. 디스크에 남은 파일(이전 CLI가 계속 쓰는 경우 포함)은 지우지 않고 무시한다.
- `schema/sessions.v1.schema.json`과 그 fixture, TS·Go 등록이 없다.
- legacy 실행만 쓰던 코드가 없고, Doan 연결도 쓰는 코드는 남는다(design.md '영향 범위').
- PRODUCT와 ARCHITECTURE에 legacy 실행 경로가 없고, 기존 legacy owner 대화는 'Stored Cursor conversations'와 한 읽기 전용 규칙으로 남는다. 이 경로 때문에만 있던 BACKLOG 항목이 지워진다.

## 범위 밖

- 기존 legacy owner 대화의 삭제나 숨김(사용자 결정: 읽기 전용).
- 디스크의 `sessions.jsonl` 삭제.
- 터미널 에이전트 활동을 다른 방법으로 worktree 선택에 반영하는 일.
- 목록·Quick Open 행에 legacy 표시를 더하는 일(지금처럼 보인다).
- 터미널 에이전트의 대화를 앱 목록에 보이는 일(BACKLOG에 그대로 둔다).
- `doan work` 신호, handoff·send 대상 규칙의 변경.
