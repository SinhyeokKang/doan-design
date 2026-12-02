# 턴 종료 카드 (turn-end-card) — Design

## 결정

- 기존 캔버스 카드(`canvas.drawn`)는 그대로 둔다. 핸드오프와 send 상태를 보여 주는 별도 역할이라서다. 턴 종료 카드는 같은 턴의 캔버스 카드 위에 두고, 새 캔버스 행도 그대로 나열한다.
- 실패하거나 멈춘 턴(failed, stopped, interrupted)에도 카드를 보여 준다. 이미 적용된 편집은 파일에 남아 있기 때문이다.
- 프레임 칩은 넣지 않는다. 그래서 대화 기록 형식도 바뀌지 않고, 카드는 이미 저장된 `activity`와 `activity.result`만으로 만든다.
- 행은 정보만 보여 주고, 캔버스 행에만 Open 버튼을 둔다. 나중에 diff 보기나 되돌리기가 붙어도 탭 순서와 이름이 바뀌지 않는다.
- 캔버스 Open은 기존 캔버스 칩 이벤트(`canvasChip`)를 그대로 쓴다. 사라지거나 이름이 바뀐 캔버스의 안내도 그 이벤트가 하던 그대로다.
- 행이 되는 편집: 완료된 편집만. 거부되거나 실패한 편집은 빼고, Stop 때 아직 돌던 편집은 숫자 없이 넣는다.
- 개수 일부만 아는 파일은 아는 것만 더한다(접힌 활동 행 머리의 합계 규칙과 같다).
- 모양: 회색 inset 카드를 아코디언으로 쓴다(드래프트 C). 카드 머리 한 줄("N files changed · +A −R")이 펼치기 버튼이다.

## 영향받는 구성 요소

- **앱 렌더러만**:
  - `app/src/renderer/threadItems.ts`: 턴의 끝에 새 아이템 `turnChanges`를 만든다(순수 규칙은 아래).
  - `app/src/renderer/ConversationThread.tsx`: 카드 컴포넌트. Open은 `onOpenCanvas`/`canvasChip`으로 보낸다.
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
- 회색 inset 카드 아코디언. 머리: 파일 수와 합계, 펼침 표시. 펼친 행: 파일 이름(가운데를 줄이고 확장자 유지, 전체 경로는 툴팁), 합계 `+N −M`, 캔버스 행의 Open 버튼.
- 처음 접힌 상태로 둘지, 행이 많을 때 어떻게 줄일지는 드래프트에서 정한다.
- 카드 높이는 시간이 지나도 바뀌지 않는다(2026-11-25 포스트모템). 움직임 없이 바로 바뀐다.
- 문구는 `clarify` 프리셋으로 정했다(드래프트 `copy` 프레임).

## 접근성

- 머리 버튼, Open 버튼, (있다면) Show all은 네이티브 버튼으로 탭 순서에 들어간다. 머리 버튼과 Show all은 `aria-expanded`를 갖고, 누른 뒤 포커스는 그대로 둔다.
- 카드는 그룹으로 이름을 갖고, 행은 파일 이름과 변경량을 읽게 한다. 마이너스 기호는 `aria-label`로 읽히게 한다. 구체 문구는 드래프트를 따른다.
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
