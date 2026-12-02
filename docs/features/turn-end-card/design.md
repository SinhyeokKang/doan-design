# 턴 종료 카드 (turn-end-card) — Design

## 결정

- 기존 캔버스 카드(`canvas.drawn`)는 그대로 둔다. 핸드오프와 send 상태를 보여 주는 별도 역할이라서다. 턴 종료 카드는 같은 턴의 캔버스 카드 위에 두고, 새 캔버스 행도 그대로 나열한다.
- 실패하거나 멈춘 턴(failed, stopped, interrupted)에도 카드를 보여 준다. 이미 적용된 편집은 파일에 남아 있기 때문이다.
- 프레임 칩은 이번에 넣는다. 이를 위해 대화 기록에 새 이벤트를 추가한다(아래 '포맷 변경'). 예전 버전 앱은 이 이벤트가 든 대화 기록을 읽지 못한다. 같은 제약을 이미 받아들인 선례가 `canvas.drawn`과 `activity.result`다(ARCHITECTURE §7 'Device-local storage and limits').
- 행은 정보만 보여 주고, 캔버스 행에만 Open 버튼을 둔다(캔버스 카드와 같다). 나중에 diff 보기나 되돌리기가 붙어도 탭 순서와 이름이 바뀌지 않는다.
- 캔버스 Open과 프레임 칩은 기존 칩 이벤트(`canvasChip`, `replyChip`)를 그대로 쓴다. 사라지거나 이름이 바뀐 캔버스, 사라진 프레임의 안내도 그 이벤트가 하던 그대로이고 새 규칙을 만들지 않는다.
- 행이 되는 편집: 완료된 편집만. 거부되거나 실패한 편집은 빼고, Stop 때 아직 돌던 편집은 숫자 없이 넣는다.
- 개수 일부만 아는 파일은 아는 것만 더한다(접힌 활동 행 머리의 합계 규칙과 같다).

## 영향받는 구성 요소

- **앱 main**:
  - `app/src/main/conversation/types.ts`: 새 이벤트 타입 `work.frame`.
  - `app/src/main/conversation/store.ts` `payload`/`parse`: 새 이벤트 검증. 에이전트가 보낸 문자열(경로, 프레임 id)은 `storableText`를 거친다.
  - `app/src/main/conversation/service.ts`: 새 메서드(예: `recordFrame(id, root, path, frame)`). 지금의 가드(`liveTurns()`의 running 턴과 같은 root)를 다시 확인하고, `judgeDrawn`과 같은 네 가지 방어 조건(종료 중, 대화 없음, `failedPersistence`, 교체된 감시)을 건 뒤 `this.append`로 쓴다. `store.append`는 지운 기록을 다시 만들 수 있어서 이 조건이 필요하다.
  - 턴별 중복·상한 상태는 서비스 안에 턴 id를 키로 두고, `drawWatches`를 지우는 시점(`dropDrawn`, 종료, 삭제)에 함께 지운다. `conversationWork`(대화별로 지운다)에는 두지 않는다.
  - `app/src/main/index.ts`(대화 업데이트 배선)와 `app/src/main/conversationWork.ts`: `applyConversationWork`는 같은 업데이트에서 일찍 반환하므로(`conversationWork.ts` 22–24행 부근), 기록은 그 반환보다 먼저 한다.
  - `app/src/main/conversation/seenEvents.ts` `toSee`: `work.frame`은 턴 도중의 신호라 안 읽음 점을 켜지 않는다. main과 렌더러가 이 한 목록을 함께 쓴다.
- **앱 렌더러**:
  - `app/src/renderer/turnStatus.ts`: `lastSeq` 제외 목록(`canvas.drawn`, `activity.result`, `task.done`)에 `work.frame`을 더한다.
  - `app/src/renderer/threadItems.ts`: 턴의 끝에 새 아이템 `turnChanges`를 만들고, `work.frame` 자체는 스레드 아이템으로 그리지 않는다.
  - `app/src/renderer/ConversationThread.tsx`: 카드 컴포넌트. Open은 `onOpenCanvas`/`canvasChip`, 칩은 `onReplyChip`(`replyChipTarget`)으로 보낸다.
  - 세 표면(캔버스 패널, Overview, 프로토타입 창)이 `ConversationThread`를 함께 쓰므로 한 번에 적용된다.
- **CLI**: 없음. `doan work update`의 인자와 요청은 그대로다.

## 순수 함수로 떼어 낼 부분 (`/tdd` 대상)

- `turnChanges(events, root) → { files: [{ path, display, canvas?, added?, removed?, frames: string[] }], total: { added, removed, known } } | null`
  - 입력은 한 턴의 `activity`(편집), `activity.result`, `work.frame` 이벤트.
  - 행이 되는 편집은 '결정'대로 완료된 편집과 Stop 때 돌던 편집이다.
  - `activityPath`/`rootRelative`(`threadItems.ts`)로 경로를 정규화해서 묶는다. `work.frame`의 경로는 CLI `workTarget`이 정규화한 루트 기준 경로라 루트 안 캔버스는 편집 경로와 같아진다.
  - 파일 행 순서는 그 경로가 턴에서 처음 나온 순서.
  - 개수를 아는 결과만 더하고, 하나도 없으면 `added`/`removed`를 비운다.
  - 프레임은 같은 캔버스 경로 행에, 처음 알린 순서대로 중복 없이 붙인다. 편집 활동이 없는 캔버스에 프레임만 있으면 그 캔버스 행을 숫자 없이 만든다.
  - 행이 하나도 없으면 `null`(카드 없음).
- `isCanvasPath(display)`: 캔버스 행 판정. `app/src/formats/canvasPath.ts` 규칙을 재사용한다.
- `recordFrame(turnState, path, frame) → boolean`: 같은 턴의 (경로, 프레임) 중복과 상한을 판정한다.

## 포맷 변경

- 대화 기록(`<userData>/conversations/<id>.jsonl`)에 `work.frame { turn, path, frame }` 이벤트를 추가한다. `path`는 `doan work`가 보낸 루트 기준 캔버스 경로, `frame`은 v4의 `frameId` 경계를 따른다.
- 대화 기록 이벤트는 TypeScript 전용이다. `store.ts`가 스키마 역할을 하고, Go 리더·JSON Schema·공유 픽스처가 없다. index와 이벤트 버전도 그대로다.
- 예전 버전 앱은 이 이벤트가 든 기록을 통째로 읽지 못한다(`store.ts` `parse`). 받아들인 제약이며 ARCHITECTURE §7 'Device-local storage and limits'의 이벤트 목록에 더한다.
- 턴당 상한: 같은 턴에 기록하는 `work.frame`은 최대 50개. 넘으면 기록하지 않는다.

## 알려진 한계

- 늦은 업데이트: 턴 N의 `update`가 턴 N+1이 받아들여진 뒤 도착하면 N+1의 것으로 기록된다. 지금 메모리 상태에서도 받아들인 한계(ARCHITECTURE §4 'Conversation state')인데, 이제는 대화 기록에 남는다.
- 링크된 소스 캔버스: 편집 경로는 `source/…`로 표시되고 `work.frame` 경로와 같아지지 않아서, 편집 행과 프레임 칩이 다른 행으로 나뉜다.

## 카드의 위치와 모양 (드래프트에서 확정)

- 위치: 턴이 끝난 뒤, 그 턴의 답변과 끝 알림(failed, stopped 등) 아래, 같은 턴의 캔버스 카드 위. 다음 턴이 시작된 뒤 쓰인 이벤트도 자기 턴의 카드에 들어간다.
- 머리: 파일 수와 합계. 행: 파일 이름(가운데를 줄이고 확장자 유지, 전체 경로는 툴팁), 합계 `+N −M`, 캔버스 행의 Open 버튼, 그 아래 프레임 칩.
- 행이 많을 때 접기: 처음 5개만 보이고 "Show all"로 펼친다. 행 하나의 프레임 칩이 많을 때의 표시도 드래프트에서 정한다.
- 카드 높이는 시간이 지나도 바뀌지 않는다(2026-11-25 포스트모템). 움직임 없이 바로 바뀐다.
- 문구는 `/design-draft`에서 `clarify` 프리셋으로 정한다.

## 접근성

- Open 버튼, 프레임 칩, Show all은 네이티브 버튼으로 탭 순서에 들어간다. Show all은 `aria-expanded`를 갖고, 누른 뒤 포커스는 그대로 둔다.
- 카드는 그룹으로 이름을 갖고(예: 턴이 바꾼 파일), 행은 파일 이름과 변경량을 읽게 한다. 마이너스 기호는 `aria-label`로 "lines removed"처럼 읽힌다. 구체 문구는 드래프트에서 정한다.
- 카드는 스크린 리더에 알리지 않는다(캔버스 카드와 같다).

## 컨벤션 영향

- 없음. ARCHITECTURE §1 규칙과 `doan check`는 바뀌지 않는다. 가이드의 작업 신호 규칙(D)도 그대로다.

## 결정 영향

- PRODUCT §3 범위 밖 4(에이전트를 깨우지 않는다): 카드는 보여 주기만 하고, 기록도 이미 받은 작업 신호를 남길 뿐이다.
- 대화 기록 하위 호환: 위 '포맷 변경'의 제약을 받아들인다.
- 작업 신호의 "메모리 전용" 원칙(ARCHITECTURE §4 'Conversation state'): 라이브 상태는 그대로 메모리에만 두고, 카드용 기록만 대화 기록에 따로 남긴다. "conversation events are unchanged" 문장은 승격 때 고친다.

## 포스트모템에서 가져온 함정

- 2026-11-18 "A handoff line after a turn's end kept the unseen dot": main과 렌더러가 안 읽음 이벤트 목록을 따로 가지면 어긋난다. `work.frame`은 `seenEvents.ts` 한 곳에서만 정한다.
- 2026-10-27 "Awaited conversation work outlived its current turn": 대화에만 묶인 작업이 다음 턴으로 넘어갔다. `work.frame`은 받아들인 시점의 턴 id를 기록하고, 돌고 있는 턴이 없으면 기록하지 않는다.
- 2026-11-26 "U+0000 still failed the turn's write outside activity": 에이전트 문자열은 `storableText`를 거쳐야 턴 전체의 쓰기가 실패하지 않는다.
- 2026-11-27 "A canvas card cut a file name that fit its column", 2026-11-25 "A canvas card's meta line wrapped…": 파일 이름 줄임과 카드 높이 고정.

## 읽은 프리셋

- `shape`: 기존 표면(스레드의 캔버스 카드)을 확장하는 경우라 시각 체계는 그대로 잇고, 내용·상태·상호작용만 새로 정한다.

## PoC 의존

- 없음.
