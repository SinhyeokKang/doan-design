# 턴 종료 카드 (turn-end-card) — Design

## 결정

- 기존 캔버스 카드(`canvas.drawn`)는 그대로 둔다. 핸드오프와 send 상태를 보여 주는 별도 역할이라서다. 턴 종료 카드는 같은 턴의 캔버스 카드 위에 두고, 새 캔버스 행도 그대로 나열한다.
- 실패하거나 멈춘 턴(failed, stopped, interrupted)에도 카드를 보여 준다. 이미 적용된 편집은 파일에 남아 있기 때문이다.
- 프레임 행은 넣지 않는다. 그래서 대화 기록 형식도 바뀌지 않고, 카드는 이미 저장된 `activity`와 `activity.result`만으로 만든다.
- Open 버튼은 두지 않는다. 캔버스 행 전체가 누르는 대상이고, 캔버스가 아닌 파일 행은 누를 수 없고 hover 표시도 없다. 파일 행의 글자는 선택할 수 있어서, 앱 전체의 우클릭 Copy(PRODUCT §5 'Text edit menu')로 복사한다. 눌러서 복사하는 동작은 두지 않는다.
- 캔버스 행은 기존 캔버스 칩 이벤트(`canvasChip`)를 그대로 쓴다. 사라지거나 이름이 바뀐 캔버스의 안내도 그 이벤트가 하던 그대로다.
- 행이 되는 편집: 완료된 편집만. 거부되거나 실패한 편집은 빼고, Stop 때 아직 돌던 편집은 숫자 없이 넣는다.
- 개수 일부만 아는 파일은 아는 것만 더한다(접힌 활동 행 머리의 합계 규칙과 같다).
- 모양: 회색 inset 카드를 아코디언으로 쓴다(드래프트 C). 카드 머리 한 줄("N files changed · +A −R")이 펼치기 버튼이다. 행마다 출시된 아이콘(캔버스, 파일)을 둔다.
- 처음에는 접힌 상태로 나온다. 펼치면 모든 행을 보여 주고 "Show all"은 없다. 펼친 상태는 그 카드가 화면에 있는 동안만 유지하고 저장하지 않는다.
- 스레드의 모든 diff 개수는 caption 크기(12/16)로 통일한다. 카드 머리와 행, 활동 단계, 그리고 지금 body-sm(14/20)인 접힌 활동 행 머리의 합계(`.activity-head .lines`)도 caption으로 바꾼다.
- 카드에는 최대 높이와 내부 스크롤이 없다. 펼치면 모든 행이 스레드 스크롤 안에서 읽힌다.
- 머리: 쉐브론은 오른쪽 끝, 합계는 "N files changed ·" 바로 뒤에 행 숫자와 같은 글씨 크기로 둔다. 행: 숫자를 오른쪽 한 열(tabular)로 정렬하고, 파일 이름은 남은 폭을 쓰며 가운데를 줄인다. 숫자 색과 표기는 출시된 초록·빨강 `+N −M` 그대로다.

- 드래프트 `.doan/canvases/turn-end-card.html`(11개 프레임)을 사용자가 확정했다.

## 영향받는 구성 요소

- **앱 렌더러만**:
  - `app/src/renderer/threadItems.ts`: 턴의 끝에 새 아이템 `turnChanges`를 만든다(순수 규칙은 아래).
  - `app/src/renderer/ConversationThread.tsx`: 카드 컴포넌트. 캔버스 행은 `onOpenCanvas`/`canvasChip`으로 보낸다.
  - 세 표면(캔버스 패널, Overview, 프로토타입 창)이 `ConversationThread`를 함께 쓰므로 한 번에 적용된다.
- **앱 main, CLI, 포맷**: 바뀌지 않는다.

## 순수 함수로 떼어 낼 부분 (`/tdd` 대상)

- `turnChanges(events, root) → { files: [{ path, display, canvas, added?, removed? }], total: { added, removed, known } } | null`
  - 입력은 한 턴의 `activity`(편집)와 `activity.result` 이벤트.
  - 행이 되는 편집은 '결정'대로 완료된 편집과 Stop 때 돌던 편집이다.
  - `activityPath`/`rootRelative`(`threadItems.ts`)로 경로를 정규화해서 묶는다.
  - 파일 행 순서는 그 경로가 턴에서 처음 나온 순서.
  - 개수를 아는 결과만 더하고, 하나도 없으면 `added`/`removed`를 비운다.
  - 행이 하나도 없으면 `null`(카드 없음).
- `isCanvasPath(display)`: 캔버스 행 판정. `app/src/formats/canvasPath.ts` 규칙을 재사용한다.

## 포맷 변경

- 없음.

## 카드의 위치와 모양 (드래프트에서 확정)

- 위치: 턴이 끝난 뒤, 그 턴의 답변과 끝 알림(failed, stopped 등) 아래, 같은 턴의 캔버스 카드 위.
- 회색 inset 카드 아코디언. 머리: 파일 수와 합계, 펼침 표시. 펼친 행: 아이콘, 파일 이름(가운데를 줄이고 확장자 유지, 전체 경로는 툴팁), 합계 `+N −M`. 캔버스 행은 행 전체가 버튼이다.
- 카드 높이는 시간이 지나도 바뀌지 않는다(2026-11-25 포스트모템). 움직임 없이 바로 바뀐다.
- 문구는 `clarify` 프리셋으로 정했다(드래프트 `copy` 프레임).

## 접근성

- 머리 버튼과 캔버스 행은 네이티브 버튼으로 탭 순서에 들어간다. 머리 버튼은 `aria-expanded`를 갖고, 누른 뒤 포커스는 그대로 둔다.
- 캔버스 행의 접근 가능한 이름은 "Open <file>, +N −M lines"이고, 다른 행은 파일 이름과 변경량을 읽게 한다. 마이너스 기호는 읽히는 문구로 바꾼다. 구체 문구는 드래프트를 따른다.
- 카드는 스크린 리더에 알리지 않는다(캔버스 카드와 같다).

## 컨벤션 영향

- 없음.

## 결정 영향

- PRODUCT §3 범위 밖 4(에이전트를 깨우지 않는다): 카드는 보여 주기만 한다.

## 포스트모템에서 가져온 함정

- 2026-11-27 "A canvas card cut a file name that fit its column", 2026-11-25 "A canvas card's meta line wrapped…": 파일 이름 줄임과 카드 높이 고정.

## 읽은 프리셋

- `shape`, `clarify`, `quieter`.

## 참고 (확인한 출처)

- Orca native chat(https://orca.dev/docs/agents/native-chat): 턴 안에 바뀐 파일과 줄 수 요약, 끝난 턴은 접힌다.
- Zed agent panel(https://zed.dev/docs/ai/agent-panel): 입력창 위 아코디언 바에 파일 수와 줄 수.
- VS Code agent sessions(https://code.visualstudio.com/docs/agents/run/review-code-edits): 입력창 위 알약에 파일 수와 diff 통계.

## PoC 의존

- 없음.
