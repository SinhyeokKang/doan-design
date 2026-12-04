# 설계

## 영향 범위

- 앱 렌더러만 바뀐다: `app/src/renderer/CanvasController.ts`와 새 순수 모듈 하나.
- CLI, 스킬, 공유 포맷(`.doan/config.json`, CLI 응답, `runtime.json`, app socket, `sessions.v1`)은 바뀌지 않는다. `ui-state.json`(`UiState`)도 바뀌지 않는다.
- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다. 캔버스 렌더링·샌드박스 등 구조적 결정에도 닿지 않는다.
- 새 UI가 없어 draft는 그리지 않는다.

## 현재 구조

- `CanvasController`는 `workspaceMemory: Map<root, {path, view}>`로 worktree마다 마지막 캔버스 하나의 view를 들고 있다. 캔버스를 떠나는 순간(`enterWorkspace`, `showOverview`) 한 번 기록하고, `memory()`·`remember()`로 `ui-state.json`의 `lastByRoot`와 주고받는다.
- 캔버스를 여는 경로는 `openCanvas` → `transition` → `openCanvasNow(folder, row, view?)`다. `view`가 없으면 `fitWidth(row.width, viewportSize(), FIT_INSET)`를 쓰고 `firstFit`으로 표시해 `settleFit()`이 한 번 다시 맞출 수 있게 한다. `keepView`(worktree switch)는 현재 view를 넘긴다.
- 프레임·요소 지정은 `pendingFrame`·`pendingLocate`로 첫 layout 뒤에 점프한다.
- 같은 키 규칙의 렌더러 메모리 선례: `followMemory`(`canvasKey(root, path)`, 렌더러 메모리 전용).

## 변경

- `CanvasController`에 `viewMemory: Map<canvasKey(root, path), View>`를 둔다. `workspaceMemory`를 기록하는 같은 자리(캔버스를 떠나는 순간)에서 함께 기록한다: 다른 캔버스를 열 때(`openCanvas`의 transition 안, `openCanvasNow` 전), `enterWorkspace`, `showOverview`.
- `openCanvasNow`에 넘길 초기 view를 순수 함수가 고른다. 순서:
  1. `keepView`면 현재 view.
  2. 프레임·요소 지정(`to`)이 있으면 지금처럼 너비 맞춤 후 점프(기억 무시).
  3. 기억이 있으면 그 view(`firstFit` 없음, `settleFit` 대상 아님).
  4. 없으면 너비 맞춤.
- `enterWorkspace`의 `workspaceMemory` 복원은 같은 view를 주므로 유지하되, `viewMemory`와 값이 같도록 한 곳에서 꺼낸다.
- 정리: `applyEntries`에서 등록 해제된 루트의 키를 지우고, 목록(`kind: "list"`)에 없는 경로의 키를 지운다. 목록을 아직 읽는 중이거나 문제 상태인 루트의 키는 두어서, 일시적인 읽기 실패로 기억을 잃지 않게 한다.
- 이동: `canvasViewUpdate`가 `moved`를 내면 `workspaceMemory`처럼 `viewMemory`의 키도 새 경로로 옮긴다.
- 성능: pan·zoom·rAF 경로(`applyView`, edge pan, 휠)에서는 맵에 쓰지 않는다. 기록은 캔버스를 떠날 때 한 번, 값은 `View`의 얕은 복사다. 맵 크기는 목록에 있는 캔버스 수로 묶인다.

## 순수 함수 (`/tdd` 대상)

- `initialView({ keepView, target, remembered, fit })` → `{ view, firstFit }`: 위 우선순위.
- `prunedViewMemory(memory, entries)` → 지울 키 목록 또는 새 맵: 등록 해제 루트와 목록에서 사라진 경로를 지우고, 읽는 중·문제 루트는 둔다.
- `movedViewMemory(memory, root, from, to)`: 이동한 캔버스의 키를 옮긴다.

## 회고에서 가져온 함정

- [2026-10-25 'Delayed startup restoration replaced newer navigation'](../../postmortem/2026-10.md): 지연된 시작 복원이 더 최근의 탐색을 덮었다. `lastByRoot`에서 채우는 `remember()`가 사람이 이미 연 캔버스의 `viewMemory`를 덮지 않게, 시작 복원은 비어 있는 키만 채운다(`App.tsx`의 `canvasMemoryRemoved`·`remembered` 확인과 같은 규칙).
- [2026-12-05 'An edge pan test failed on CI while the pan was still running'](../../postmortem/2026-12.md): 확대·이동 테스트는 실제 시간이 아니라 프레임 기준으로 기다린다.

## PoC 의존

없다. 기존 `workspaceMemory`·`keepView` 경로가 같은 view 복원을 이미 하고 있다.

## 확정한 결정

- 키는 worktree 루트 + 캔버스 경로다. worktree switch는 현재 view를 가져가는 지금 동작을 유지한다.
- 프레임·요소를 지정한 진입이 기억보다 우선한다.
- live reload와 프레임 삭제는 기억한 좌표를 그대로 쓴다(지금 reload도 view를 유지한다).
- 메모리 전용이고 `ui-state.json`은 바꾸지 않는다.
- 프레임 없는 `doan open`도 기억한 위치로 연다. 특정 위치를 보여 주려면 에이전트가 `--frame`을 쓴다(사용자 확인).
