# legacy external 경로 제거

## 사용자

- **사람**: 캔버스에서 새 대화를 시작하는 사람, 예전에 터미널 세션을 이어받은 대화(legacy external 대화)가 목록에 남아 있는 사람.
- **에이전트**: 터미널에서 `doan check`를 실행하는 에이전트. 결과 출력은 바뀌지 않고, 저장소 밖에 쓰던 세션 기록만 사라진다.

## 문제

- Doan에는 대화를 실행하는 길이 둘이다. Doan 연결(앱 계정 프로필, fence 안)과 legacy external(설치된 CLI와 사람의 실제 `~/.claude`·`~/.codex`, fence 밖)이다.
- legacy external은 "터미널에서 하던 세션을 앱에서 이어 가기" 하나를 위해 있다. 그런데 fence, MCP 주입, runner, 사용량, 권한 picker, Capture area, 프로토타입 창, usage limit마다 예외 분기를 만든다.
- 셸 `doan check`는 이 경로를 위해 사용자 데이터 폴더의 `sessions.jsonl`에 세션 기록을 남긴다. 이 기록을 읽는 곳은 legacy 이어받기와, 프로젝트에 다시 들어갈 때 worktree를 고르는 shell activity 둘뿐이다.
- BACKLOG에는 이 경로 때문에만 생긴 미결 항목이 있다(`CLAUDE_CONFIG_DIR` 정규화, terminal마다 다른 profile, 이어받은 세션의 소스 접근 등).

## 사용자 결정 (2026-12-05)

- legacy external 경로를 제거한다(BACKLOG `46b5a2ddd`).
- 기존 legacy external 대화는 읽기 전용으로 남긴다. 목록, Quick Open, 기록 보기, 삭제는 지금처럼 되고 이어 보낼 수는 없다.
- 셸 `doan check`는 세션 기록을 남기지 않는다. 프로젝트 재진입 때의 worktree 선택은 앱 대화 기록과 저장된 선택만으로 한다.
- 순서: in-app-control-cleanup 다음에 진행한다(둘 다 `runners.ts`·`service.ts`를 건드린다).

## 완료 조건

- 캔버스의 새 대화 상태에 Terminal session 선택지(터미널 세션 이어 가기)가 없다. 새 대화는 언제나 Doan 연결로 시작한다. 프로토타입 창도 같다.
- 기존 legacy external 대화를 열면 기록이 보이고, composer 자리에 이어 보낼 수 없다는 안내가 보인다. 안내는 무엇이 안 되는지, 이유, 남은 길(새 대화 시작)을 말한다. 버튼은 두지 않는다.
- 메인 프로세스는 legacy external 대화로 가는 send·resume 요청을 거절한다. 렌더러를 거치지 않은 요청도 같다.
- legacy external 대화가 남아 있어도 대화 목록 전체가 읽힌다(`index.json` v1·v3의 legacy owner를 지금처럼 받는다).
- 셸 `doan check`는 사용자 데이터 폴더에 쓰지 않는다. 출력과 종료 코드는 지금과 같다. `doan work`는 지금처럼 환경 변수의 세션 ID를 쓴다.
- 앱은 `sessions.jsonl`을 읽지 않는다. 디스크에 남은 파일은 지우지 않고 무시한다.
- `schema/sessions.v1.schema.json`과 그 fixture, TS·Go 등록이 없다.
- legacy 실행만 쓰던 코드(외부 prepare, 세션 tail, Codex 외부 점유 확인, 로그인 셸 probe의 `CLAUDE_CONFIG_DIR`·`CODEX_HOME`, legacy 실행 환경, fixed "Terminal session" trigger, resume 거절 문구)가 없다. Doan 연결도 쓰는 코드(Claude 점유 확인, 세션 존재 확인)는 남는다.
- PRODUCT와 ARCHITECTURE가 legacy external 없이 현재 규칙을 적고, 이 경로 때문에만 있던 BACKLOG 항목이 지워진다.

## 범위 밖

- 기존 legacy external 대화의 삭제나 숨김(사용자 결정: 읽기 전용).
- 디스크의 `sessions.jsonl` 삭제.
- 터미널 에이전트 활동을 다른 방법으로 worktree 선택에 반영하는 일.
- `doan work` 신호, handoff·send 대상 규칙의 변경.
