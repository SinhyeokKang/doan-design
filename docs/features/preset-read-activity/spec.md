# 스레드에 프리셋 읽기 표시 — spec

## 사용자

- **사람**(앱 대화 스레드를 보는 사람): 에이전트가 어떤 Doan 디자인 프리셋을 읽었는지 활동 줄에서 바로 본다. 지금은 "Ran a command"로만 나와서 프리셋을 읽었는지 알 수 없다.
- **에이전트**: 바뀌는 것이 없다. 지금처럼 `doan design-skill <id>`로 읽는다(`PRESET_GUIDANCE`).

## 문제 (관찰된 사실)

- 에이전트는 프리셋을 셸 명령 `doan design-skill <id>`로 읽는다(`app/src/main/conversation/prompt.ts` `PRESET_GUIDANCE`).
- 스레드는 셸 명령의 원문을 보여 주지 않는다. 그래서 테스트·빌드(`commandAction`)가 아니면 "Running a command"/"Ran a command"로만 나온다(PRODUCT §5 item 3 'Turn indicator' 'Stages').
- 그래서 사람은 에이전트가 프리셋을 골랐는지, 어떤 것을 골랐는지 스레드에서 알 수 없다.

## 완료 조건

1. Doan CLI의 `doan design-skill <id>` 한 번만 있는 셸 호출은 활동 줄에서 "Reading preset <이름>"(실행 중)과 "Read preset <이름>"(끝남)으로 읽힌다(사용자 결정).
   - <이름>은 카탈로그의 프리셋 이름이다(예: Clarify).
   - 아이콘은 그 프리셋 그룹의 아이콘이고, 액센트 색으로 칠한다(사용자 결정). 컴포저 프리셋 목록의 액센트 아이콘 타일과 같은 색이다.
   - 조건은 `commandAction`의 테스트·빌드 규칙과 같다. 다른 명령과 섞인 호출(`&&`, `|`, `;`, 리다이렉트, 환경 변수 접두어)은 지금처럼 "Ran a command"다.
2. 턴 표시기도 같은 말을 쓴다: "<Provider> is reading preset <이름>"이 아니라, 다른 도구처럼 활동 줄의 말을 그대로 쓴다.
3. 카탈로그에 없는 id, 그리고 `doan design-skill`의 목록 호출(id 없음)은 지금처럼 "Ran a command"다.
4. 명령이 실패해도(거부, CLI 오류) 말은 "Read preset <이름>"이다. 지금 "Ran tests"가 통과 여부를 말하지 않는 규칙과 같다.
5. 다시 연 대화와 재시작 뒤에도 같은 말로 읽힌다. 이 기능 전에 기록된 단계는 지금처럼 "Ran a command"로 읽힌다.
6. 명령 원문은 스레드에 보이지 않는다. 기록에 남는 것은 카탈로그에 있는 프리셋 id뿐이다.
7. 같은 결과가 Claude Code, Codex, 그리고 명령 원문을 보고하는 ACP provider에서 나온다. ACP provider가 원문 없이 제목만 보고하면 지금처럼 "Ran a command"다.
8. 캔버스 패널, Overview, 프로토타입 창의 스레드가 모두 같은 규칙을 따른다.

## 비목표

- `doan skill`(Doan guide) 읽기는 표시하지 않는다(사용자 결정).
- 별도 칩이나 카드는 만들지 않는다(사용자 결정).
- 에이전트가 프리셋을 실제로 적용했는지는 표시하지 않는다. 앱은 그것을 알 수 없다.
- 컴포저의 프리셋 선택 UI는 바꾸지 않는다.
