# 설계

## 영향 범위

- 앱 렌더러만 바뀐다: `app/src/renderer/CanvasController.ts`와 새 순수 모듈 `app/src/renderer/viewMemory.ts`(테스트 `viewMemory.test.ts`).
- CLI, 스킬, 공유 포맷(`.doan/config.json`, CLI 응답, `runtime.json`, app socket, `sessions.v1`)은 바뀌지 않는다. `ui-state.json`(`UiState`, `lastByRoot`)도 바뀌지 않는다.
- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다. 캔버스 렌더링·샌드박스 등 구조적 결정에도 닿지 않는다.
- 새 UI가 없어 draft는 그리지 않는다.

## 현재 구조

- `CanvasController.workspaceMemory: Map<root, {path, view}>`가 worktree마다 마지막 캔버스 하나의 view를 들고, `memory()`·`remember()`로 `lastByRoot`와 주고받는다. 기록은 `enterWorkspace`(:786), `showOverview`(:804), `openCanvasNow`(:869, 다른 root로 갈 때만)에서 한다.
- `openCanvasNow(folder, row, view?)`: `view`가 없으면 `fitWidth(...)`를 쓰고 `firstFit`으로 표시해 `settleFit()`이 Overview 아래에서 연 캔버스를 한 번 다시 맞춘다(:918-919, :2174). `keepView`(헤더 worktree switch)는 현재 view를 넘긴다(:845).
- `enterWorkspace`는 `openCanvasNow(folder, row)`로 연 뒤 `remembered.path === row.path`일 때만 view를 덮어쓴다(:788-791).
- 프레임·요소 지정은 `pendingFrame`·`pendingLocate`로 첫 layout 뒤에 점프한다. 같은 캔버스가 이미 열려 있으면 `openCanvas`가 일찍 반환한다(:816).
- 진입점: Back/Forward, Quick Open, Overview 카드, 칩 열기, `doan open`은 모두 `openShellCanvas` → `openCanvas`를 거친다(App.tsx:993, 1006, 1026, 1054, 1126, 1133). 프레임 드로어와 프레임 레이블은 열린 캔버스 안의 점프·선택이라 이 기능과 무관하다.
- 렌더러 메모리 선례: `followMemory`(`canvasKey(root, path)`).

## 변경

- **맵 하나로 합친다.** `workspaceMemory`를 `views: Map<root, Map<path, View>>`와 `lastPath: Map<root, path>`로 바꾼다. `memory()`는 이 둘로 `lastByRoot`를 만들고, `remember(root, item)`은 해당 키가 비어 있을 때만 view를 채운다(`remember(root, null)`은 그 root의 둘 다 지운다). 두 맵이 어긋날 일이 없어진다.
- **기록은 한 곳.** `openCanvasNow` 맨 앞에서 이전 캔버스가 있으면 root와 상관없이 기록하고, `showOverview`도 같은 helper를 부른다. `enterWorkspace`는 `openCanvasNow`를 거치므로 따로 기록하지 않는다. 기록 조건: 프레임이 있고 상태가 `noWidth`·`failed`·`loading`이 아니며, `firstFit === this.view`(첫 맞춤이 아직 임시값)가 아니어야 한다. 조건에 맞지 않으면 그 캔버스의 기존 기억을 그대로 둔다.
- **초기 view.** `openCanvasNow`에 넘길 view를 순수 함수가 고른다: `keepView`면 현재 view, 프레임·요소 지정이면 너비 맞춤(점프가 뒤따른다), 기억이 있으면 기억(영역 보정 적용, `firstFit` 없음), 없으면 너비 맞춤(`firstFit`). `enterWorkspace`의 사후 덮어쓰기를 지우고 이 결과를 넘긴다.
- **영역 보정.** 기억할 때 영역 왼쪽 가장자리 위치(`viewportLeft`)를 함께 저장하고, 복원할 때 그 차이만큼 `view.x`를 보정한다. 캔버스를 보는 중의 resize 규칙(ARCHITECTURE §3 'Canvas area resizes')과 같다.
- **빈 화면 방지.** 기억으로 연 캔버스는 첫 측정된 layout에서 기억한 view의 화면 영역에 걸치는 프레임이 하나라도 있는지 확인하고, 없으면 너비 맞춤으로 바꾼다. 한 번만 확인한다(이후 사람이 이동한 빈 화면은 그대로 둔다).
- **정리.** `applyEntries`에서 등록 해제된 root를 지우고, `kind: "list"`인 root에서 목록에 없는 경로를 지운다. 읽는 중·문제 상태 root는 둔다. `reload`의 `idChanged`(:590)는 그 경로의 기억을 지운다. `moved`(:596)는 키를 새 경로로 옮기고, 새 경로에 낡은 기억이 있으면 덮어쓴다.
- **Following.** 복원은 앱의 view 변경(`applyView("app")`)이라 `lastPersonMove`를 갱신하지 않는다. 지금 규칙 그대로다.
- **성능.** `applyView`, 휠, edge pan, rAF 경로에는 쓰기를 넣지 않는다. 기록은 캔버스를 떠날 때 한 번, 값은 `View`와 `viewportLeft`의 얕은 복사다. 맵 크기는 목록에 있는 캔버스 수로 묶인다.

## 순수 함수 (`/tdd` 대상, `viewMemory.ts`)

- `initialView({ keepView, target, remembered, fit, viewportLeft })` → `{ view, firstFit, checkEmpty }`: 위 우선순위와 영역 보정.
- `shouldRecord({ hasFrame, status, firstFitPending })`: 기록 조건.
- `showsAnyFrame(view, frames, viewport)`: 빈 화면 판정.
- `prunedViewMemory(memory, entries)`: 등록 해제 root와 목록에서 사라진 경로를 지우고, 읽는 중·문제 root는 둔다.
- `movedViewMemory(memory, root, from, to)`, `forgetPath(memory, root, path)`.

## 회고에서 가져온 함정

- [2026-10-25 'Delayed startup restoration replaced newer navigation'](../../postmortem/2026-10.md): 지연된 시작 복원이 더 최근의 탐색을 덮었다. App.tsx:855의 root 단위 확인(`!(root in remembered)`, `canvasMemoryRemoved`)에 더해 `remember()`도 키가 비어 있을 때만 채운다. 두 층을 모두 테스트한다.
- [2026-12-05 'An edge pan test failed on CI while the pan was still running'](../../postmortem/2026-12.md): 확대·이동 테스트는 실제 시간이 아니라 프레임 기준으로 기다린다.

## 한계

- 열려 있지 않은 캔버스의 이름이 바뀌면 `moved`가 나지 않아 기억을 잃고, 새 경로는 너비 맞춤으로 열린다.
- 떠난 사이 캔버스 너비가 바뀌면 기억한 확대 비율이 새 너비에 맞지 않을 수 있다. 프레임이 하나라도 보이면 그대로 쓴다.

## PoC 의존

없다. 기존 `workspaceMemory`·`keepView` 경로가 같은 view 복원을 이미 하고 있다.

## 확정한 결정

- 키는 worktree 루트 + 캔버스 경로다. 헤더 worktree switch는 현재 view를 가져가는 지금 동작을 유지한다.
- 프레임·요소 id가 넘어오는 진입이 기억보다 우선한다. 프레임 없는 `doan open`은 기억한 위치로 연다(사용자 확인).
- 기억한 위치에 프레임이 하나도 걸치지 않으면 너비 맞춤으로 연다(사용자 확인).
- 영역 크기 변화는 보드 화면 위치를 유지하도록 보정한다(사용자 확인).
- 성능은 "확대·이동 중 쓰기 0회" 구조 테스트로 검증한다(사용자 확인).
- 메모리 전용이고 `ui-state.json`은 바꾸지 않는다.
