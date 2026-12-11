# frame-hierarchy — frame 계층 보이기

PRODUCT §3 In scope 1(Show)을 넓힌다. 계층은 이미 있는 `data-doan-frame`의 DOM 중첩에서 읽으므로 Out of scope 2(최소 규약)를 지킨다. 새 속성이나 제목 문법은 없고, guide 안내는 권고다.

## 사용자

- **에이전트(그리는 쪽)**: 관련 화면 frame들을 그룹 frame 안에 넣는다(예: `설문조사 › 응답` frame 안에 설문 폼, 설문 정보, 이탈 확인). guide가 이 방법을 권한다. 그룹 frame도 평범한 `data-doan-frame`이다.
- **에이전트(읽는 쪽)**: `doan ls --json`과 앱 제어 `doan_list_canvases`에서 frame마다 상위 frame과 계층 번호를 읽는다. 사람이 "2.1.3 고쳐줘"라고 말하면 번호로 frame을 찾는다.
- **사람**: frame drawer, frame 라벨, Quick Open, 프로토타입 창에서 계층을 본다. 그룹 frame 안의 화면도 보드에서 라벨로 찾는다.

## 문제 (지금 관찰되는 것)

- 에이전트는 이미 frame을 중첩한다. 그런데 계층이 보이지 않아 제목에도 경로를 넣는다. 예: skillflo-b2e의 `platform-survey-guide`는 최상위 frame이 3개(`user-journey-map`, `template-guide`, `layout-guide`)이고, `template-guide` 안에 화면 frame 8개가 중첩돼 있다. 그 8개의 제목은 `홈 › 설문 배너`, `설문조사 › 응답 › 설문 폼`처럼 경로를 담는다.
- 중첩 frame은 보드에서 라벨이 없다. frame 라벨은 최상위 frame에만 붙는다.
- frame drawer는 문서 순서의 평평한 목록이고, 번호는 중첩 frame까지 한 줄로 센다. 그래서 위 캔버스의 최상위 라벨 번호는 1, 2, 11로 건너뛴다.
- `doan ls`의 frame 목록에는 상위 frame 정보가 없다.

## 완료 조건

1. **계층의 기준**: frame의 상위 frame은 DOM에서 가장 가까운 조상 `data-doan-frame`이다(`<template>` 안은 frame이 아니다).
2. **번호**: frame 번호는 계층 번호다. 최상위 frame은 문서 순서로 `1`, `2`, `3`…이고, 그 안의 frame은 `2.1`, `2.2`, 그 안은 `2.1.1`이다. drawer와 그 버튼, frame 라벨, Quick Open, 메인 창의 Play drawer, 프로토타입 창의 drawer, export viewer의 drawer와 라벨, 내보낸 파일의 player drawer, `doan ls`, `doan_list_canvases`, `doan_get_prototype`이 같은 번호를 쓴다.
3. **회귀**: 중첩 frame이 없는 캔버스는 번호, 라벨, drawer, Quick Open 설명 줄이 지금과 같다.
4. **frame drawer**: 메인 창과 export viewer의 drawer가 중첩을 들여쓰기로 보인다. 접고 펴기는 없다.
   - 행은 지금처럼 목록(listbox)의 항목이고, 접근성 이름이 계층 번호로 시작한다(예: "2.1 설문 폼"). ←/→는 아무것도 하지 않는다. ↑/↓, Home/End는 보이는 순서를 따르고, typeahead는 이름에만 반응한다.
   - drawer 버튼과 Eye 표시는 화면 가운데를 담은 가장 안쪽 frame을 가리킨다. 가운데가 그룹 안의 빈 틈에 오면 그룹을 가리킨다.
   - drawer가 열린 채 reload로 중첩이 바뀌면 포커스는 frame id를 따라가고, 번호와 들여쓰기만 바뀐다.
   - 1,000개 상한은 그대로이고 문서 순서로 센다.
5. **frame 라벨**: 모든 frame에 라벨이 붙는다(중첩 frame 포함). 크기, 56 px 미만이면 없음, 색, 쌓임은 지금 규칙과 같고 번호만 계층 번호다. 다만 중첩 frame의 라벨은 다음 경우에 그리지 않는다:
   - 그 라벨이 조상 frame의 라벨과 겹칠 때(바깥 라벨이 남는다)
   - 32 board px가 라벨 높이를 담지 못하는 zoom일 때(약 69 % 미만)
   - 최상위 frame 라벨은 지금과 같다.
6. **라벨 누르기**: 중첩 frame의 라벨을 누르면 drawer에서 고른 것과 같다. 그 frame이 바로 선택되고, 다음 클릭은 한 단계 안으로, Esc는 바깥 frame으로 간다. Shift·⌘·오른쪽 클릭·Option 측정·드래그 chip도 그 라벨의 frame을 대상으로 한다. Shift-click은 조상과 자손을 함께 두지 않는 지금 규칙을 따른다. 포인터가 중첩 frame 안에 있으면, 캔버스가 hover 윤곽을 그리는 frame(다음 클릭이 고를 frame)의 라벨이 강조된다.
7. **Quick Open**:
   - frame 결과의 설명 줄은 `<캔버스> › <상위 frame 이름 › …> › <번호>`다(예: `platform-survey-guide › 설문조사 › 응답 › 2.1.1`). 최상위 frame은 지금과 같은 `<캔버스> › <번호>`다. 잘리면 지금 tooltip 규칙으로 전체를 보인다.
   - 상위 frame 이름으로도 찾는다. 자기 이름(title, id) 일치보다 낮게 순위를 매긴다.
   - 열지 않은 캔버스도 `doan ls`의 정보로 같게 동작한다.
8. **CLI와 앱 제어**: `doan ls --json`과 `doan_list_canvases`의 frame에 `parent`(같은 목록 안의 위치, 최상위는 없음)와 `number`(계층 번호 문자열)가 붙는다. `doan_get_prototype`의 frame `number`는 계층 번호 문자열이 된다.
9. **guide**: 제목에 경로를 넣고 싶어지면 관련 frame을 그룹 frame으로 묶고, 그룹에 `data-doan-title`을 주라고 권한다. 화면을 배치하는 래퍼를 그룹 frame으로 바꾸는 방법을 알려 주고, 그룹은 한 단계로 두기를 권한다. 중첩 frame 위에도 라벨 자리 32 px를 비우라고 한다. 사람이 계층 번호로 frame을 말하면 `ls`의 `number`로 찾으라고 한다.
   - 확인: 새 `/agent-eval` 시나리오(화면 여러 개를 그리게 하고 그룹 frame을 쓰는지, 제목에 `›` 경로를 넣지 않는지)가 통과한다.
10. **선택**: 선택 규칙은 그대로다. 그룹 안의 화면을 클릭으로 고르려면 그룹 깊이마다 한 번씩 더 누른다. ⌘-click, 라벨, drawer로는 한 번에 고른다. 화면을 배치하는 래퍼가 그룹 frame이 되면, 화면 사이 빈 틈을 클릭했을 때 선택 해제 대신 그 그룹이 선택된다.

## 출시 뒤 바로 바뀌는 것

- 중첩 frame이 있는 기존 캔버스는 번호가 바뀐다. 예시 캔버스는 drawer 번호 3–10이 `2.1`–`2.8`로, 11이 `3`으로 바뀌고, `template-guide` 안에 라벨 8개가 새로 생긴다.
- 첫 최상위 frame이 그룹이면 Overview와 thread의 썸네일은 그룹 전체를 보인다(지금 "first top-level frame" 규칙).

## 범위 밖

- drawer 트리 접고 펴기.
- 제목의 `›` 경로를 계층으로 읽기, 계층 전용 속성, 제목 경로를 막는 `doan check` 규칙.
- 선택 규칙 변경(그룹을 건너뛰어 화면을 바로 선택하기).
- 사이드바에 frame 계층 보이기.
- 프로토타입 Play drawer의 link group 구성 변경(번호만 바뀐다).
