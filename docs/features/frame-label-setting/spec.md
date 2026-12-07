# frame label 표시 설정 — spec

## 사용자

- **사람**: 캔버스 보드를 보는 사람. 보드 안 주석이 frame label과 겹쳐 보이면 Settings > General에서 frame label을 끈다. 기본값은 켬이다(opt-out).
- **에이전트**: 사람이 요청하면 app control로 이 설정을 읽고 바꾼다(`doan_read_settings` preferences, `doan_change_preferences`).

## 문제

- 앱은 top-level 프레임마다 왼쪽 위 모서리 바로 바깥에 label을 그린다(PRODUCT §5 item 2 'Frame labels'). 에이전트가 같은 자리에 주석을 쓰면 둘이 겹쳐 보인다는 민원이 있다.
- 지금은 label을 끌 방법이 없다. 같이 진행 중인 두 변경이 있다. `fix/frame-label-quieter`는 label을 1px 작고 연하게 하고, `docs/guide-frame-label-space`는 guide에 label 자리를 비우라고 적는다. 그래도 이미 그려진 캔버스나 guide를 따르지 않는 캔버스에서는 겹침이 남는다.

## 완료 조건

1. Settings > General에 frame label 표시 스위치가 있다. 기본값은 켬이고, 이 기기의 preferences에 저장되며 재시작 뒤에도 유지된다.
2. 끄면 메인 창 캔버스 페이지의 모든 frame label이 바로 사라진다. 재시작이나 reload는 필요 없다. 켜면 바로 다시 나타난다. 열린 캔버스와 이후에 여는 캔버스 모두에 적용된다.
3. label이 꺼져 있으면 label로만 할 수 있던 동작이 없다: label 누르기·Shift-click·우클릭, label drag로 칩 넣기, label의 hover·선택·작업 marker 표시. 프레임 선택은 지금처럼 캔버스 클릭, frame drawer, Quick Open으로 할 수 있다. 프레임 자체의 작업 marker(링)와 jump highlight는 그대로다.
4. 스위치를 바꿔도 선택, 뷰, 열린 메뉴는 바뀌지 않는다. 단, label 우클릭으로 연 board menu는 메뉴의 대상인 선택이 남아 있으므로 열린 채로 둔다. label drag 중이면 drag를 취소한다.
5. 에이전트는 `doan_read_settings`의 preferences에서 값을 읽고, 사람이 요청하면 `doan_change_preferences`로 바꾼다. 바꾼 결과는 사람이 스위치를 바꾼 것과 같다.
6. 스위치는 키보드로 닿고 이름이 읽힌다. 다른 General 항목과 같은 shared Switch 컨트롤을 쓴다.
7. buddy 변경 뒤 24시간 동안 Buddy 행을 덮는 overlay는 이 스위치를 덮지 않는다.

## 비목표

- export viewer의 label. 내보낸 파일은 앱 설정을 모르므로 지금처럼 label을 그린다.
- 캔버스별 설정, View 메뉴 항목이나 단축키.
- label이 주석과 겹치는지 앱이 감지해 숨기는 것.
- label의 크기와 색(`fix/frame-label-quieter`에서 다룬다), guide 문구(`docs/guide-frame-label-space`에서 다룬다).
