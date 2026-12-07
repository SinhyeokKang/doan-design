# frame label 표시 설정 — spec

## 사용자

- **사람**: 캔버스 보드를 보는 사람. 보드 안 주석이 frame label과 겹쳐 보이면 Settings > General에서 frame label을 끈다. 기본값은 켬이다(opt-out).
- **에이전트**: 사람이 요청하면 app control로 이 설정을 읽고 바꾼다. 읽기는 `doan_read_settings` preferences, 바꾸기는 `doan_change_preferences`다.

## 문제

- 앱은 top-level 프레임마다 왼쪽 위 모서리 바로 바깥에 label을 그린다(PRODUCT §5 item 2 'Frame labels'). 에이전트가 같은 자리에 주석을 쓰면 둘이 겹쳐 보인다는 민원이 있다.
- 지금은 label을 끌 방법이 없다. 같이 진행 중인 변경이 둘 있다. `fix/frame-label-quieter`는 label을 1px 작고 연하게 하고, `docs/guide-frame-label-space`는 guide에 label 자리를 비우라고 적는다. 둘이 들어가도 이미 그려진 캔버스와 guide를 따르지 않는 캔버스에서는 겹침이 남는다.

## 완료 조건

1. Settings > General에서 Buddy 그룹 아래에 "Canvas" 그룹이 있고, 그 안에 "Show frame labels" 스위치가 있다. 설명은 "The number and name above each frame on a canvas. Exported canvases still show them."이다. 기본값은 켬이고, 이 기기의 preferences에 저장되며 재시작 뒤에도 유지된다.
2. 끄면 메인 창 캔버스 페이지의 모든 frame label이 바로 사라지고, 켜면 바로 다시 나타난다. 재시작이나 reload는 필요 없다. 열려 있는 캔버스와 이후에 여는 캔버스 모두에 적용된다. Hide UI를 켜 둔 상태에서도 이 설정을 따른다.
3. 꺼 둔 채로 시작하면 label이 한 번도 그려지지 않는다. preferences를 읽지 못하면 label은 기본값(켬)으로 보인다.
4. label이 꺼져 있으면 label로만 하던 동작이 모두 없다. 없어지는 동작은 PRODUCT §5 item 4의 label 항목과 같다.
   - label 누르기, Shift-click, ⌘ 누르기
   - Option 측정
   - 우클릭·Ctrl-click으로 board menu 열기
   - label drag로 칩 넣기
   - label의 hover·선택·작업 marker 표시

   다른 경로는 그대로 남는다.
   - 프레임 선택: 캔버스 클릭, frame drawer, Quick Open
   - 칩: Picker로 프레임을 pick한다
   - board menu: 캔버스 안 프레임을 우클릭한다
   - 프레임 자체의 작업 marker(링)와 jump highlight
5. 캔버스 페이지가 열려 있는 동안 에이전트가 설정을 끄면 다음과 같이 된다. 사람은 Settings 페이지에서만 바꿀 수 있으므로 이 상황은 에이전트가 바꿀 때만 생긴다.
   - 선택, 뷰, 열린 메뉴(label 우클릭으로 연 board menu 포함)는 바뀌지 않는다.
   - 진행 중인 label drag는 취소된다. 놓아도 칩이 들어가지 않는다.
   - reload 중에 기다리던 label press는 아무것도 선택하지 않는다.
   - label hover로 켜진 프레임 hover mark는 사라진다.
6. 저장과 읽기 상태는 General의 Buddy 행과 같은 규칙을 따른다(PRODUCT §5 item 0 'Settings storage').
   - preferences를 아직 읽지 못했거나 새 Doan의 파일이면 스위치는 꺼진 채(disabled) 저장된 값 또는 기본값을 보여 준다.
   - 읽을 수 없는 파일이면 General의 notice가 보이고, 저장은 된다.
   - 저장에 실패하면 스위치는 마지막으로 저장된 값을 유지하고, 행 아래에 오류 문장과 Retry가 나온다. 문장은 "Couldn’t save your frame label choice. Your last saved choice still applies."다.
7. 에이전트는 `doan_read_settings`의 preferences에서 값을 읽는다. 키가 없는 파일에서도 `canvas: { frameLabels: true }`로 읽힌다. 사람이 요청하면 `doan_change_preferences`로 바꾸고, 결과는 사람이 스위치를 바꾼 것과 같다.
8. 스위치는 키보드로 닿고 이름과 상태가 읽힌다. 공유 `.doan-switch`(`role="switch"`)를 쓴다.
9. buddy 변경 뒤 24시간 동안 Buddy 행을 덮는 overlay는 이 스위치를 덮지 않는다. buddy 전환 확인창이 열려 있을 때는 그 창이 다른 입력을 막으므로 스위치도 누를 수 없다.

## 비목표

- export viewer의 label. 내보낸 파일은 앱 설정을 모르므로 지금처럼 label을 그린다. 스위치 설명에 이 점을 적고, 파일에서 label을 끄는 방법은 BACKLOG에 남긴다.
- 캔버스별 설정, View 메뉴 항목이나 단축키.
- label이 주석과 겹치는지 앱이 감지해 숨기는 것.
- label의 크기와 색(`fix/frame-label-quieter`), guide 문구(`docs/guide-frame-label-space`).
- 새 `/control-eval` 시나리오.
