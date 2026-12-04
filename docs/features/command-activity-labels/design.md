# 동작 정보가 남는 위치

메인 프로세스의 `app/src/main/conversation/transport.ts`에서 `codexReadStage`는 단일 read, listFiles, search를 식별한다. 같은 파일의 `codexActivities`는 commandExecution을 모두 같은 command 이벤트로 만든다. 렌더러의 `threadItems.ts`도 command 단계에 고정 문구를 붙인다. 렌더러 문구만 고치면 재생할 정보가 없다.

## 동작 판별과 기록

- 프로바이더 어댑터는 해당 셸 호출 자체의 입력을 메모리에서 판별한다. 순수 함수는 확인한 단일 테스트·빌드 호출에서 동작 종류만 반환한다. 검증의 기본 예시는 `npm test`와 `npm run build`다. 명령 안에 test나 build라는 단어가 등장하는 것만으로 분류하지 않는다. 복합 명령, 해석할 수 없는 래퍼, 제목·설명만 있는 호출은 일반 명령으로 처리한다.
- Codex의 단일 read·listFiles·search 판별은 실행 중 상태와 activity가 공유한다. read만 기존 경로 표시 규칙을 쓴다. commandActions에 여러 항목이 있으면 한 항목을 전체 호출의 동작으로 표시하지 않는다.
- 앱 내부 activity에 선택적인 동작 종류를 담는다. 저장 시 허용 값을 검사하고 과거 기록에서 필드가 없으면 기존 표시를 쓴다. 새 필드와 실행 중 상태에는 동작 식별에 사용한 원문을 복사하지 않는다. 기존 Claude Glob·Grep와 ACP 검색 이벤트의 summary는 기존 규칙을 따른다.
- 렌더러는 동작 종류와 같은 호출의 진행 상태로 문구를 고른다. 테스트는 `Running tests`와 `Ran tests`, 빌드는 `Running a build`와 `Ran a build`, Codex의 목록·검색은 `Listing files`와 `Listed files`, `Searching files`와 `Searched files`로 대응한다. 단일 파일은 기존 경로 표시를 사용한다. `threadItems.ts`의 기록 행과 `turnStatus.ts`의 진행 표시 양쪽을 검증한다.
- Claude와 Codex는 시작에 기록한 단계와 해당 호출의 실행 상태를 연결한다. ACP는 진행 중인 호출을 기존 상태 표시로 알리고 완료 이벤트가 왔을 때만 단계를 남긴다. 실패·취소된 ACP 호출에 완료 단계를 새로 만들지 않는다. 뒤따른 호출의 시작이나 다른 호출의 완료로 앞 단계가 다시 실행 중으로 보이지 않아야 한다.
- PRODUCT §3 Conversation 범위다. 구현 후 PRODUCT와 ARCHITECTURE의 채팅 표시 규칙을 갱신한다. 앱 내부 이벤트 변경이며 CLI, 공유 JSON 스키마, 포맷 버전, 캔버스 규칙은 변경 대상이 아니다.

## 회귀 근거

[11월 회고](../../postmortem/2026-11.md)의 “although that command had already completed” 사례처럼 다음 도구의 실행 상태가 앞 단계에 붙지 않는지 확인한다. transport.test.ts의 비밀값 fixture로 저장·발행되는 activity에 원문이나 설명이 섞이지 않는지도 확인한다. 문구와 범위 검토에는 clarify와 shape 프리셋을 사용했다.

## 프로바이더별 입력과 표시 경계

다섯 프로바이더 모두 렌더러의 `threadItems.ts`에서 command가 같은 문구가 된다. 아래는 앱 코드와 저장소 fixture에서 확인한 범위다.

| 프로바이더 | transport에서 확인한 입력 | 설계에 반영할 점 |
|---|---|---|
| Codex | commandActions의 단일 read·listFiles·search | 단일 읽기·목록·검색을 단계에 남기고, 전체 명령으로 확인한 테스트·빌드를 구분한다. |
| Claude Code | transport.ts가 Read·Glob·Grep를 모두 read로, Bash를 command로 변환한다. Bash 설명은 자유 형식이다. | Bash의 input.command에서 확인한 테스트·빌드만 구분한다. Read·Glob·Grep는 기존 표시·저장 규칙을 따른다. |
| GitHub Copilot | acp-copilot-parallel.json에서 내용 검색은 other, 파일 찾기는 read, 셸은 execute다. 셸 title에 명령 또는 설명이 올 수 있다. | execute의 rawInput.command에서 테스트·빌드를 판별한다. 기존 검색 단계를 재분류하거나 title에서 명령을 추측하지 않는다. |
| Antigravity | acp-antigravity-edits.json에서 파일 읽기·편집은 read·edit와 locations로 구분된다. acp.test.ts의 승인 테스트에는 CommandLine이 있다. | 구현 전 실제 tool_call과 update에서 명령 필드와 도착 시점을 확인한다. 확인 가능한 단계부터 테스트·빌드 문구를 쓰고, 입력이 없으면 일반 문구를 쓴다. |
| Grok Build | acp-grok.json의 예시는 edit에 위치, execute에 일반 title과 command가 있다. 초기 연결 정보와 달리 도구 대화는 합성한 것이다. | 구현 전 실제 tool_call과 update에서 명령 필드와 도착 시점을 확인한다. 확인 가능한 단계부터 테스트·빌드 문구를 쓰고, 입력이 없으면 일반 문구를 쓴다. |

ACP 세 프로바이더는 acp.ts에서 같은 toolCallId의 갱신을 합친다. 완료된 호출만 단계로 남기므로, 병렬 호출의 title이나 경로를 다른 단계와 결합하지 않는다.

## 한계

- Claude·Codex 병렬 호출에서 뒤 호출이 먼저 끝나면 진행 표시는 마지막 단계를 가리킨다. 그래서 끝난 단계가 실행 중으로, 아직 도는 앞 단계가 완료형(`Ran tests` 등)으로 보인다. 출하된 `Running a command`와 같은 동작이며, 고치려면 호출별 실행 상태를 렌더러로 보내도록 이벤트 구조를 바꿔야 해서 이번 범위에서 제외한다(사용자 결정).
- Codex 연속 호출에서 앞 호출이 끝나고 바로 다음 호출이 시작되면 약 300 ms 동안 머리는 앞 호출의 진행형, 새 마지막 단계는 완료형으로 보인다. 출하된 동작과 같다.
- Codex 목록·검색 단계의 summary는 완료형(`Listed files`, `Searched files`)이라 진행 중에도 대화 목록 미리보기와 conversation strip에 완료형이 보인다.
- Grok은 첫 `tool_call`에 `kind`가 없어 `_meta`의 `x.ai/tool` kind로 빈 kind를 채운다. 셸이 아닌 Grok 도구도 첫 프레임부터 이 kind로 진행 문구가 정해지며, 그 도구들의 `_meta` kind는 캡처하지 않았다.
- ACP 입력에 `command`와 `CommandLine`이 함께 오면 `command`를 쓴다. 실제 캡처에서는 두 필드가 함께 온 적이 없다.

## 시안 요청

- 캔버스: `.doan/canvases/00-upcoming/command-activity-labels.html`, id `command-activity-labels`, 폭 1440. 구현 PR의 문서 정리에서 `.doan/canvases/04-conversation/`로 옮긴다.
- 프레임: `running`(진행 중 표시: 펼친 단계, 접힌 머리, 턴 표시줄), `expanded`(끝난 턴의 펼친 단계, 병렬·연속 호출 순서와 너비), `history`(다시 연 대화: 새 기록, 과거 기록, 둘이 섞인 대화), `copy`(새 문구 전체). `/design-sync`는 `running`·`expanded`·`history`를 비교하고 `copy`는 문구 기준이다.
- 제약: activity row, 접힌 머리, 턴 표시줄의 스타일과 단계 수 문구는 출하된 그대로 둔다. 바뀌는 것은 단계 문구와 Codex 읽기·목록·검색 단계의 아이콘뿐이다. 스크린 리더 안내(`turnAnnouncement`)는 바꾸지 않는다.
- 아이콘: Codex의 단일 읽기·목록·검색 단계는 Claude의 Read·Glob·Grep처럼 Eye를 쓴다. 테스트·빌드·일반 명령은 Terminal을 유지한다.
- 확정: 사용자가 2026-12-04에 시안을 확정했다. 스크린 리더 안내는 출하된 문구를 유지한다.
