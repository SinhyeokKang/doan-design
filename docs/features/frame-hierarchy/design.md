# frame-hierarchy — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 계층 기준 | DOM 중첩. 가장 가까운 조상 `data-doan-frame`이 상위 frame이다. 새 속성·제목 문법 없음 |
| 보일 곳 | frame drawer(메인 창, export viewer), frame 라벨, Quick Open, 프로토타입 drawer들, `doan ls`·`doan_list_canvases`·`doan_get_prototype`, guide |
| drawer 접기 | 없음. 들여쓰기만 |
| 번호 | 계층 번호(`2.1`, `2.1.1`). 모든 표면이 같은 번호. 에이전트 출력에서는 문자열 |
| 라벨 | 모든 frame에 붙는다. 중첩 라벨은 조상 라벨과 겹치거나 약 69 % 미만 zoom이면 그리지 않는다 |
| 선택 | 출시된 규칙 그대로(클릭 한 번에 한 단계) |
| 프로토타입 번호 | 주입 스크립트는 `parent`를 보고하고, 번호는 공유 함수가 만든다 |
| Quick Open 줄 | `<캔버스> › <상위…> › <번호>`. 중첩이 없으면 지금과 같다 |
| Quick Open 검색 | 상위 frame 이름도 찾는다. 자기 이름보다 낮은 순위 |
| `ls` 번호 | frame에 `number` 문자열 |
| eval | 그룹 frame 사용을 보는 `/agent-eval` 시나리오 하나 추가 |
| drawer 모양 | 단계 24 px, 세로선 없음, 깊이별 좁은 고정 번호 열(오른쪽 정렬). 프로토타입 drawer는 평평함 |
| Quick Open 상위 일치 | 설명 줄의 일치한 상위 이름에 밑줄 |

## 범위 게이트

PRODUCT §3 Out of scope 2(최소 규약)에 닿지 않는다. 계층은 이미 있는 `data-doan-frame`의 DOM 중첩에서 읽고, 속성이나 제목 문법을 더하지 않는다. guide 안내는 권고이고 `doan check` 규칙을 더하지 않는다.

## 영향 받는 구성 요소

### 계층과 번호 (공통 규칙)
- 상위 frame: DOM에서 가장 가까운 조상 `data-doan-frame`. `<template>` 안은 frame이 아니다(지금 규칙).
- 번호: 형제 사이의 문서 순서로 1부터 센다. 최상위는 `n`, 그 아래는 `상위번호.n`. 빈 id·같은 id도 번호를 받는다(지금처럼 위치로 센다).
- 1,000개 상한: 지금처럼 문서 순서의 첫 1,000개만 목록에 든다. 조상은 문서 순서상 앞에 오므로 상위가 목록 밖에 있을 수 없다.
- 계산 위치는 둘이다.
  - TS `canvasTree.ts`(DOM 없음): `frameNumbers`, `frameDepths`, `frameAncestors`. 메인 창, 프로토타입 창, export viewer(`app/scripts/viewerInspect.mjs`가 `viewerApp.js`로 번들)가 함께 쓴다. JS 사본은 만들지 않는다.
  - Go `cli/internal/canvas`: `ls`의 `parent`와 `number`.
- 공유 fixture는 두 종류다(ARCHITECTURE §11, `prototype-links` 선례).
  - `schema/fixtures/frame-tree/html-cases.json`: HTML body 조각 → 기대 `parent`. Go 파서와 주입 스크립트(`canvasScript.ts`, `prototypeScript.ts`, electronDom 테스트)가 읽는다.
  - `schema/fixtures/frame-tree/number-cases.json`: `parent` 목록 → 번호·단계·조상. TS와 Go가 읽는다.

### 앱 — renderer
- 캔버스 측정값의 frame에는 이미 `parent`가 있다(`canvasMessage.ts`, `keptIndex`). 새 메시지 필드는 필요 없다.
- 번호를 만드는 곳(지금은 모두 위치 + 1):
  - `canvasTree.ts` `frameLabel(frame, index)`: `quickOpen.ts`와 `frameLabels.ts`가 쓴다.
  - `frameDrawer.ts:73`과 `prototypePlay.ts:97`: `canvasView.frameLabel`(번호 없음)과 함께 자리에서 `index + 1`을 만든다. `prototypePlay.ts`는 메인 창 툴바의 Play drawer다.
  - 번호 타입: `FrameDrawerRow.number`(`frameDrawer.ts:27`), `frameDrawerList.ts`의 `DrawerFrame.number`·`DrawerRow.number`. 정수에서 문자열로 바뀐다.
  - `FrameListBody.tsx`, `CanvasHeader.tsx`는 `row.number`를 보여 줄 뿐이다. 행의 접근성 이름에서 번호와 이름이 붙어 읽히지 않게 한다(`CanvasHeader.tsx:157`은 span 둘이 공백 없이 붙어 있다).
- drawer 행: 단계마다 24 px 들여쓴다. 세로선은 없다. 번호 열은 깊이마다 고정 폭(그 깊이의 보통 번호에 맞춘 좁은 폭)이고 번호를 오른쪽에 붙인다. 프로토타입 drawer와 Play drawer는 들여쓰기와 선이 없다. 들여쓰기는 번호까지 포함해 행 전체를 민다. 단계 폭, 최대 들여쓰기, 번호 열 폭(지금 최소 24 px는 `12.10.3`을 담지 못한다)은 draft에서 정한다. 행은 `listbox`의 `option`이다(`option`은 `aria-level`을 받지 않으므로 단계는 번호로 읽힌다).
- 보고 있는 frame: `currentFrame.ts`가 화면 가운데를 담은 가장 안쪽 frame을 고른다(지금 동작). spec에 적고 바꾸지 않는다.
- frame 라벨(`frameLabels.ts`, `CanvasController.ts`):
  - 대상이 최상위만(`parent === undefined`)에서 모든 frame으로 바뀐다. 이름 `topFrames`(`CanvasController.ts:29`, `:3329`)도 바꾼다.
  - `labelParts`는 `label.index` 하나로 번호를 만든다. 계층 번호에는 목록 전체가 필요하므로 `FrameLabel`이 번호를 들고 다닌다.
  - 중첩 라벨 숨김: 조상 라벨 상자와 겹치거나, zoom × 32 < 라벨 높이일 때. 순수 함수로 판정한다.
  - 라벨 누르기: `CanvasController.ts:3343`이 `frame.parent !== undefined`이면 return한다(reload 중 보류된 누르기 포함). 이 막음을 없애고, 보류된 누르기는 index와 id로 판정한다(ARCHITECTURE §3 "same top-level index" 문장을 고친다).
  - hover 강조: `labelFor(hoverFrame)`(`CanvasController.ts:3378`)이 캔버스가 hover 윤곽을 그리는 frame의 라벨을 고른다.
  - 라벨 DOM은 위치로 재사용된다(`CanvasController.ts:3384-3396`). reload로 중첩이 바뀌어도 번호와 단어가 맞게 바뀌는지 테스트한다.
- Quick Open(`quickOpen.ts`):
  - `resultParts`는 frame 목록을 받지 않는다. `searchIndex`(`:79`)가 항목을 만들 때 번호와 상위 이름 경로를 미리 넣는다.
  - 검색 필드(`:81`)에 상위 이름을 더하고, 자기 이름 일치보다 낮게 순위를 매긴다.
  - 최상위 frame은 지금 형식 그대로다(`:268`).

### 앱 — 프로토타입
- 주입 스크립트 `prototypeScript.ts:50`은 `number: index + 1`을 보고한다. 이 스크립트는 import할 수 없고, 고유·비어 있지 않은·mark가 유효한 frame만 목록에 넣는다.
  - 걸러지기 전 전체 frame에서 조상을 찾아, 걸러진 목록 안의 가장 가까운 조상 위치를 `parent`로 보고한다. 번호는 보고하지 않는다.
  - 번호는 main 또는 renderer가 공유 함수로 만든다. 이때 전체 frame 기준 번호가 필요하므로, 걸러진 frame의 전체 기준 번호를 스크립트가 함께 보고할지 `/tdd`에서 정한다(보드 drawer와 같은 번호여야 한다).
- `prototype/reports.ts:42`의 "앞보다 큰 정수" 검증과 `prototype/ipc.ts:103`의 `number: number`를 새 모양에 맞게 바꾼다.
- 같은 보고가 `doan_get_prototype`(`controlTools.ts:621`), `playSession/playWindow.ts`, 내보낸 player(`player.js:137` `drawerRows`, `viewerApp.prototypeScriptSource`, `parseFramesReport`)로 나간다. 모두 같은 번호를 쓴다.

### 앱 — main
- `main/view.ts` `staticFrames`(`:105-116`)는 id가 문자열이 아닌 항목을 버리는데, 그러면 뒤 frame의 위치가 밀려 `parent`가 틀린다. `canvasMessage.ts` `keptIndex`처럼 위치를 다시 매긴다.
- `frameCap.ts` `capFrames`·`StaticFrame`, `CanvasRow.frames`(`view.ts:19`), `controlTools.ts:192` 타입에 `parent`와 `number`를 더한다. `doan_list_canvases`(`controlTools.ts:580`)가 그대로 내보내고, 도구 설명에 한 줄 더한다.

### CLI (Go)
- `cli/internal/canvas`: `Frame`에 `Parent *int`(같은 `Frames` 안의 위치)와 `Number string`을 더한다. 파서는 이미 열린 frame 스택을 가진다(`canvas.go:154` `frames []string`, `Goto.Frames`). 여기에 위치 스택을 더한다.
- `doan ls --json`: frame 항목에 `parent`(정수, 최상위는 없음)와 `number`. CLI envelope `v`는 그대로다(필드 추가). `ls`의 `result`에는 schema가 없다(ARCHITECTURE §11 예외). 모양은 §12와 Go 통합 테스트(`list_partial_test.go`, `scope_test.go`)가 고정한다.
- guide(`cli/internal/cli/skill.md`): spec 완료 조건 9. `TestSkillGuideShortenedLinesKeepConditions`(`skill_test.go:819`)가 "Leave 32 px above top-level frames…" 문장을 그대로 고정하므로 함께 바꾼다. `TestSkillGuideFitsToolOutputCap` 여유가 작다(canvas-docs와 겹침).

### export viewer (`cli/internal/export/viewer/`)
- viewer는 이미 `parent`를 계산하고(`measure.js:70-122`) 받는다(`lib.js:129`).
- 라벨은 번들된 `frameLabels.ts`가 그린다(`shell.js:1212`, `:1238` → `viewerApp.topFrames`/`labelParts`). renderer 변경을 재생성으로 따른다.
- `lib.js` `drawerView`(`:414`)는 `shell.js`가 넘겨 준 번호와 단계만 쓴다. `lib.js`는 테스트에서 전역 없는 문맥으로 불러오므로 직접 `viewerApp`을 부르지 않는다. 함수를 `lib.js`에 새로 두지 않으므로 같은 scope 이름 충돌(postmortem 2026-11-26)을 피한다.
- 테스트: `app/src/main/exportViewer.test.ts`(Vitest).
- 페이지 해시가 바뀌므로 `TestExportOutputIsPinned`의 digest 여섯 개와 `TestAssemblePrototypeOutputIsPinned`(`assemble_prototype_test.go:352`)가 바뀐다. 의도한 변경으로 갱신하고 이유를 커밋에 적는다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. (TS) `frameNumbers(frames: {parent?: number}[]) → string[]`
2. (TS) `frameDepths(frames) → number[]`
3. (TS) `frameAncestors(frames, index) → number[]`
4. (TS) Quick Open 항목 만들기: 경로, 번호, 상위 이름 검색 필드와 순위
5. (TS) 라벨 대상과 중첩 라벨 숨김 판정(조상 라벨과 겹침, zoom)
6. (TS) `staticFrames`의 위치 다시 매기기
7. (TS) 프로토타입 보고 검증(`reports.ts`)의 새 규칙
8. (Go) 파서의 `Parent`와 `Number`: 중첩, `<template>` 안, 형제, 깊은 중첩, 닫히지 않은 태그

## 형식 변경 요약

- `doan ls` frame에 `parent`와 `number` 추가(envelope `v` 그대로). `doan_list_canvases` 출력에 같은 필드.
- `doan_get_prototype`의 frame `number`: 정수 → 계층 번호 문자열. 프로토타입 frames 보고(`ipc.ts`)에 `parent`.
- 새 공유 fixture `schema/fixtures/frame-tree/{html-cases,number-cases}.json`. JSON Schema 변경 없음.
- 캔버스 규약 변경 없음. `doan check` 규칙 변경 없음.

## 결정 영향

- 서빙 범위, sandbox iframe, GitHub token, git 명령: 건드리지 않는다.
- PRODUCT가 바뀐다: §5 item 2 'Frame labels'(최상위만 → 모든 frame, 번호, 숨김 조건), 'Prototype window' Header와 Play drawer 번호, item 3 'Frame drawer', item 3 'Export and viewer', Quick Open 줄과 검색, item 4 라벨 누르기·빈 틈 클릭. 마지막 task에서 고친다.
- ARCHITECTURE §1 convention 4의 "32 px above each top-level frame"이 "each frame"으로 바뀐다. §3 'Reports'(프로토타입 drawer 번호), `.frame-label-hit per top-level frame`, 보류된 라벨 누르기의 "same top-level index"도 바뀐다.
- guide와 CLI 출력이 바뀌므로 영향받는 `/agent-eval` 시나리오와 새 시나리오(그룹 frame 사용)를 돌린다. `doan_list_canvases`와 `doan_get_prototype` 출력·설명이 바뀌므로 그 도구를 쓰는 `/control-eval` 시나리오를 돌린다.

## 위험과 한계

- 중첩 라벨과 그 hit 영역(라벨과 그 아래 6 px)은 상위 frame 내용 위에 놓인다. 그 띠 안의 클릭과 hover는 상위 내용이 아니라 중첩 frame으로 간다. 겹침과 낮은 zoom에서는 중첩 라벨을 그리지 않지만, guide를 따르지 않아 중첩 frame 위에 32 px가 없는 캔버스에서는 상위 내용 일부를 가린다. Show frame labels로 끌 수 있다.
- 이 레포 `.doan/` 캔버스에는 중첩 frame이 없다(두 번 확인했다. 한 파일은 파서가 끝까지 읽지 못했다). 다른 레포의 기존 캔버스는 번호가 바뀌고 라벨이 늘어난다(spec '출시 뒤 바로 바뀌는 것').
- 라벨을 그리는 frame은 지금도 최대 1,000개다(최상위만으로도 1,000개가 될 수 있다). 그래서 최악의 경우는 같다. 다만 화면 근처로 제한되는 것은 배치뿐이고, `drawLabels`는 라벨 frame마다 DOM 노드를 만든다(`CanvasController.ts:3385`). 중첩이 많은 캔버스는 노드가 늘어난다.
- load 뒤 스크립트가 만든 frame은 `ls`(파일 기준)와 drawer(live 문서)의 번호가 다를 수 있다(convention 14·15와 같은 한계).
- 그룹 안의 화면을 클릭으로 고르려면 그룹 깊이만큼 클릭이 더 든다(사용자 결정으로 유지).
- 중첩 라벨이 조상 라벨과 겹치는지는 글자 폭이 아니라 라벨이 차지할 수 있는 최대 폭(frame 폭)으로 판정한다(DOM 측정 없는 순수 함수). 상위 frame 위쪽 라벨 높이 안에 붙은 중첩 frame은 가로로 떨어져 있어도 라벨이 없다. guide대로 32 px를 비우면 약 69 % 이상 zoom에서 글자 폭 판정과 결과가 같고, draft가 보이는 라벨은 모두 그려진다.

## 다른 feature와의 관계

- canvas-docs가 진행 중이다(`feat/canvas-docs`). 겹치는 파일: `cli/internal/cli/skill.md`(guide 용량), `controlTools.ts`(`doan_list_canvases`), `cli/internal/export/viewer/`, `TestExportOutputIsPinned`. 두 feature를 병렬로 진행한다. 겹치는 batch(guide, `doan_list_canvases`, export viewer)는 이 run의 마지막에 두고, canvas-docs가 develop에 들어가면 `origin/develop`을 merge한 뒤 진행한다. guide 용량은 나중에 merge되는 쪽이 맞춘다.

## 관련 postmortem

- 2026-11-23 "A frame the board offered for Play was reported missing by the run": 보드와 실행 스크립트가 따로 판단한다. 프로토타입 번호도 두 곳이 같아야 한다.
- 2026-12-02 항목의 2026-12-04 재발(exported viewer frame labels culling): 라벨이 늘어나는 viewer에서 보드 scroll을 빼고 더하는 규칙.
- 2026-11-26 "The exported board named a frame with an empty id \"\" instead of \"(no id)\"": viewer 파일 이어붙이기의 이름 충돌.
- 2026-11-17 "A cut Quick Open detail never showed its tooltip: the span measured was inside the box that clips": 길어진 Quick Open 설명 줄.
- 2026-11-20 "Long breadcrumb labels disappeared before their breakpoints": drawer 버튼의 "`2.1.3. 이름`".
- 2026-11-01 "A frame drawer list closed by a disabled trigger reopened by itself": drawer 목록 변경.
- 2026-11-22 "Nested frame commit ids accumulated until the child session detached": 중첩 frame 측정.
- 2026-11-05 "Canvas labels showed the page `<title>` although PRODUCT said file stems": 이름 규칙을 표면마다 같게.

## 디자인 draft

`/design-draft frame-hierarchy`로 그린다. 파일은 `.doan/canvases/00-upcoming/frame-hierarchy.html`(canvas id `frame-hierarchy`), 구현 뒤 `03-canvas/`로 옮긴다. frame:
- `drawer`: 중첩 3단계 캔버스의 drawer(들여쓰기, 계층 번호, 번호 열 폭, 현재 행, Play 표시, 1,000개 상한 메모), 긴 번호의 drawer 버튼.
- `labels`: 그룹 frame과 중첩 화면 frame의 라벨, 조상 라벨과 겹칠 때 숨김, 낮은 zoom 숨김, 56 px 미만, 선택·hover·working-frame 표시.
- `quick-open`: 최상위·중첩·이름 없는 상위·긴 경로가 잘린 frame 결과, 상위 이름으로 찾은 결과.
- `viewer`: export viewer의 drawer와 라벨.
- `prototype`: 프로토타입 창 drawer와 메인 창 Play drawer의 번호.

**확정**: 사용자가 draft를 확정했다(`8b984c79b`). 남은 Open choices(들여쓰기 단계 24 px, 상한 3단계)는 draft 안대로 간다.
