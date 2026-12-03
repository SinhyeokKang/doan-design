# agent-render-cli — spec

상위 feature: [agent-render-check](../agent-render-check/spec.md) 하위 3. 공통 결정은 상위 spec을 따른다. 하위 1 [`render-infra`](../render-infra/spec.md)와 하위 2 [`prototype-play-render`](../prototype-play-render/spec.md)가 만든 앱 함수를 에이전트 명령으로 낸다.

## 사용자

- **에이전트**(Claude Code·Codex, 터미널과 앱 대화): `doan render`로 프레임·요소·프로토타입 첫 상태를 보고, `doan play`로 프로토타입을 열어 조작하며 단계마다 본다.
- **사람**: 새 화면은 없다. 에이전트가 보고 전에 스스로 확인한다. Ask first에서도 이 명령들은 승인을 묻지 않는다.

## 문제 (관찰한 사실)

- 하위 1과 2가 끝나도 앱 안 함수일 뿐이라, 에이전트가 부를 길이 없다.
- 에이전트가 쓸 수 있는 렌더 명령은 `doan export --webp`뿐이고, 사람이 요청할 때만 쓴다(PRODUCT §5 item 12). 실행할 때마다 승인을 묻는다(허용 규칙에 없음).
- 스킬 가이드에는 에이전트가 자기 작업을 언제 확인할지에 대한 규칙이 없다.

## 완료 조건

1. `doan render <canvas path> (--frame <id> | --element <doan-id>) [--prototype [--viewport <W>x<H>]] --json`이 확인용 PNG를 임시 폴더에 쓰고 경로들을 돌려준다.
2. `doan play open <canvas path> --frame <id> [--viewport <W>x<H>] --json`이 세션을 열고, `doan play <session> (click|type|key|hover|scroll|viewport|render|close) … --json`이 하위 2의 조작을 하나씩 한다. 조작은 `--render`를 붙이면 조작 뒤 렌더 경로도 같이 돌려준다.
3. 앱이 꺼져 있으면 앱을 켜지 않고 `app_not_running`으로 실패하고, `nextSteps`가 사람에게 앱을 켜 달라고 하라고 안내한다. 이전 앱이면 `app_protocol_mismatch`다.
4. 다른 렌더가 돌고 있으면(`busy`) CLI가 짧게 다시 시도한 뒤에만 `busy`로 끝낸다.
5. 저장소와 `.doan/`에 아무것도 쓰지 않는다. 임시 폴더의 오래된 결과는 CLI가 정리한다.
6. 앱 대화의 모든 권한 모드와 터미널에서 Claude Code와 Codex가 이 명령을 승인 없이 실행하고 결과 이미지를 읽는다.
7. doan 스킬 가이드가 사용 시점을 알려 준다: 새 프레임은 보고 전에 웬만하면 렌더, 고친 프레임은 에이전트 판단, 프로토타입은 `doan play`로 써 본다. 가이드는 출력 예산 안에 있다.
8. `/agent-eval`: 새 프레임 시나리오에서 에이전트가 보고 전에 렌더하고 렌더에서 보이는 결함을 고친다. 프로토타입 링크 시나리오에서 `doan play`로 링크를 따라가 본다.
9. PRODUCT에 두 명령이 현재 규칙으로 들어가고, 'Deferred'의 셀프 체크 부분과 BACKLOG의 "An agent cannot see a frame as it plays" 항목이 정리된다.

## 하지 않는 것

- 앱 렌더러와 세션 동작 변경(하위 1·2에서 끝냄). 이 feature에서 필요한 변경이 생기면 그 하위의 동작을 고치는 작업으로 따로 적는다.
- 사람 화면의 새 UI.
- 앱이 꺼져 있을 때의 대체 렌더.
- 자동 판정, Ref 비교.
