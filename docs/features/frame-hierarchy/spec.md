# frame-hierarchy — frame 계층 보이기

## 사용자

- **에이전트(그리는 쪽)**: 화면이 많은 캔버스에서 관련 화면 frame들을 그룹 frame 안에 넣는다(예: `설문조사 › 응답` frame 안에 설문 폼, 설문 정보, 이탈 확인). guide가 이 방법을 알려 준다. 새 속성은 없다. 그룹 frame도 평범한 `data-doan-frame`이다.
- **에이전트(읽는 쪽)**: `doan ls --json`과 앱 제어 `doan_list_canvases`에서 frame마다 상위 frame을 알아 계층을 읽는다.
- **사람**: frame drawer, frame 라벨, Quick Open에서 계층을 본다. 그룹 frame 안의 화면도 보드에서 라벨로 찾는다.

## 문제 (지금 관찰되는 것)

- 계층을 보일 방법이 없어 에이전트가 frame 제목에 경로를 넣는다. 예: skillflo-b2e의 `platform-survey-guide`는 frame 11개가 모두 최상위이고, 제목이 `홈 › 설문 배너`, `설문조사 › 응답 › 설문 폼`, `설문조사 › 결과 › 제출 완료`이다.
- Doan은 frame 안의 frame(DOM 중첩)을 선택에서 이미 다룬다. 그런데 frame drawer는 문서 순서의 평평한 목록이고, 번호는 중첩 frame까지 한 줄로 센다(최상위 라벨 번호가 건너뛴다).
- frame 라벨은 최상위 frame에만 붙는다. 화면을 그룹 frame에 넣으면 안의 화면은 보드에서 라벨을 잃는다.
- `doan ls`의 frame 목록에는 상위 frame 정보가 없다.

## 완료 조건

1. **계층의 기준**: frame의 상위 frame은 DOM에서 가장 가까운 조상 `data-doan-frame`이다(`<template>` 안은 frame이 아니다). 새 속성이나 제목 문법은 없다.
2. **번호**: frame 번호는 계층 번호다. 최상위 frame은 문서 순서로 `1`, `2`, `3`…이고, 그 안의 frame은 `2.1`, `2.2`, 그 안은 `2.1.1`이다. drawer, frame 라벨, Quick Open, drawer 버튼, 프로토타입 창의 drawer, export viewer가 같은 번호를 쓴다.
3. **frame drawer**: 메인 창과 export viewer의 drawer가 중첩을 들여쓰기로 보인다. 접고 펴기는 없다. 키보드 이동(↑/↓, Home/End, typeahead)은 지금처럼 보이는 순서를 따른다. 스크린 리더에는 각 행의 단계가 읽힌다. 1,000개 상한은 그대로이고 문서 순서로 센다.
4. **frame 라벨**: 모든 frame에 라벨이 붙는다(중첩 frame 포함). 라벨 규칙(크기, 56 px 미만이면 없음, 색, 쌓임, 눌러서 선택하기)은 지금과 같고, 번호만 계층 번호다. 중첩 frame의 라벨을 누르면 그 frame이 바로 선택된다.
5. **Quick Open**: frame 결과의 설명 줄이 캔버스 이름 뒤에 상위 frame 경로를 보인다(예: `platform-survey-guide › 설문조사 › 응답 · 2.1`). 열지 않은 캔버스도 `doan ls`의 상위 정보로 같게 보인다.
6. **CLI와 앱 제어**: `doan ls --json`의 frame과 `doan_list_canvases`의 frame에 상위 frame(`parent`, 같은 목록 안의 위치)이 붙는다. 최상위 frame에는 없다.
7. **guide**: 화면이 많으면 관련 frame을 그룹 frame으로 묶고 그룹에 `data-doan-title`을 주라고 안내한다. 제목에 `›` 경로를 넣지 말라고 한다. 중첩 frame 위에도 라벨 자리 32 px를 비우라고 한다.
8. 선택 동작은 그대로다. 그룹 안의 화면은 클릭 두 번(그룹 → 화면), 라벨이나 drawer로는 한 번에 고른다.

## 범위 밖

- drawer 트리 접고 펴기.
- 제목의 `›` 경로를 계층으로 읽기, 계층 전용 속성.
- 선택 규칙 변경(그룹을 건너뛰어 화면을 바로 선택하기).
- 사이드바에 frame 계층 보이기.
- 프로토타입 창 Play drawer의 link group 구성 변경(번호만 바뀐다).
