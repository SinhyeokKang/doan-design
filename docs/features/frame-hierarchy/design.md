# frame-hierarchy — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 계층 기준 | DOM 중첩. 가장 가까운 조상 `data-doan-frame`이 상위 frame이다. 새 속성·제목 문법 없음 |
| 보일 곳 | frame drawer(메인 창, export viewer), frame 라벨, Quick Open, `doan ls`·`doan_list_canvases`의 `parent`, guide |
| drawer 접기 | 없음. 들여쓰기만 |
| 번호 | 계층 번호(`2.1`, `2.1.1`). 모든 표면이 같은 번호 |
| 라벨 | 모든 frame(중첩 포함)에 붙는다 |
| 선택 | 출시된 규칙 그대로(클릭 한 번에 한 단계) |

## 범위 게이트

PRODUCT §3 Out of scope 2(최소 규약)에 닿지 않는다. 계층은 이미 있는 `data-doan-frame`의 DOM 중첩에서 읽고, 속성이나 제목 문법을 더하지 않는다. guide 안내는 권고이고 `doan check` 규칙을 더하지 않는다.

## 영향 받는 구성 요소

### 계층과 번호 (공통)
- 상위 frame: DOM에서 가장 가까운 조상 `data-doan-frame`. `<template>` 안은 frame이 아니다(지금 규칙).
- 번호: 형제 사이의 문서 순서로 1부터 센다. 최상위는 `n`, 그 아래는 `상위번호.n`. 빈 id·같은 id도 번호를 받는다(지금처럼 위치로 센다).
- 1,000개 상한: 지금처럼 문서 순서의 첫 1,000개만 목록에 든다. 상위가 목록 밖이면 있을 수 없다(조상은 문서 순서상 앞에 온다).
- 같은 계산이 세 곳에 있다: renderer(TS), export viewer(`cli/internal/export/viewer/lib.js`, import할 수 없음), Go(`ls`의 `parent`). 공유 fixture `schema/fixtures/frame-tree/cases.json`(frame 목록 + `parent` → 번호, 들여쓰기 단계)을 셋이 읽는다.

### 앱 — renderer
- 캔버스 측정값의 frame에는 이미 `parent`(목록 안의 위치)가 있다(`canvasMessage.ts`). 새 메시지 필드는 필요 없다.
- `canvasTree.ts` `frameLabel(frame, index)`은 위치로 `index + 1`을 돌려준다. 계층 번호 함수로 바꾸고, 쓰는 곳을 모두 바꾼다:
  - `frameDrawer.ts`(drawer 버튼 "`2.1. 설문 폼`", aria "Frame 2.1: 설문 폼")
  - `FrameListBody.tsx`, `CanvasHeader.tsx`(행 번호)
  - `frameLabels.ts`(라벨 대상: 지금은 `parent === undefined`만. 모든 frame으로)
  - `CanvasController.ts`(라벨 번호 그리기)
  - `quickOpen.ts`(설명 줄)
  - `prototype/view.ts`, `prototypePlay.ts`(프로토타입 창 drawer)
- drawer 행: 단계마다 들여쓴다. 단계 폭과 최대 들여쓰기는 draft에서 정한다(깊은 중첩에서 이름이 사라지지 않게 상한을 둔다). 행은 지금처럼 `option`이고, 접근성 이름에 번호가 들어가므로 단계가 읽힌다. 키보드 이동은 지금 목록 순서(문서 순서)와 같다.
- frame 라벨: 모든 frame에 그린다. 쌓임은 "나중 frame이 위"(지금 규칙)로 두므로 중첩 frame 라벨이 상위 frame 라벨 위에 온다. 라벨을 누르면 그 frame을 선택한다(지금 규칙, `pick-frame {index, id}`).
- Quick Open: frame 설명 줄 = `<캔버스> › <상위 frame 이름들 › …> · <번호>`. 최상위 frame은 `<캔버스> · <번호>`. 상위 이름은 drawer와 같은 이름 규칙(title, 없으면 id, 없으면 "(no id)"). 열지 않은 캔버스는 `ls`의 `frames[].parent`로 만든다. 설명 줄이 잘리는 경우는 지금 tooltip 규칙(postmortem 2026-11-17)을 따른다.

### 앱 — main
- `doan_list_canvases`: `ls`와 같은 `parent`를 준다. 도구 설명에 한 줄 더한다.

### CLI (Go)
- `cli/internal/canvas`: `Frame`에 `Parent *int`(같은 `Frames` 안의 위치)를 더한다. 파서가 frame을 만날 때 열린 조상 frame 스택으로 정한다.
- `doan ls --json`: frame 항목에 `parent`(정수, 최상위는 없음). CLI envelope `v`는 그대로다(필드 추가). `ls`의 `result`에는 schema가 없다(ARCHITECTURE §11 예외). 모양은 §12와 Go 통합 테스트가 고정한다.
- guide(`cli/internal/cli/skill.md`): 그룹 frame 안내, `›` 제목 금지, 중첩 frame 위 32 px. 규칙 B·D 등 기존 문장과 겹치지 않게 넣는다. `TestSkillGuideFitsToolOutputCap` 여유가 작다(canvas-docs와 겹침, 아래 '다른 feature와의 관계').

### export viewer (`cli/internal/export/viewer/`)
- `lib.js` `drawerView`가 `index + 1`로 번호를 매긴다. 계층 번호와 들여쓰기로 바꾸고, 라벨도 모든 frame에 그린다.
- viewer가 frame의 상위를 어디서 아는지 확인한다(viewer가 live 문서에서 frame을 읽으면 그 자리에서 조상을 찾는다).
- `TestExportOutputIsPinned`의 viewer digest가 바뀐다. 의도한 변경으로 갱신하고, 바뀐 이유를 커밋에 적는다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. (TS) `frameNumbers(frames: {parent?: number}[]) → string[]`: 계층 번호.
2. (TS) `frameDepths(frames) → number[]`: drawer 들여쓰기 단계.
3. (TS) `frameAncestors(frames, index) → number[]`: Quick Open 경로.
4. (TS) Quick Open 설명 줄 만들기(`resultParts`): 최상위·중첩·이름 없는 상위.
5. (TS) 라벨 대상 목록(`frameLabels.ts`): 모든 frame, 56 px 규칙은 그대로.
6. (JS) viewer `lib.js`의 같은 번호·단계 함수(같은 fixture).
7. (Go) 파서의 `Parent` 계산: 중첩, `<template>` 안, 형제, 깊은 중첩.

## 형식 변경 요약

- `doan ls` frame에 `parent` 추가(envelope `v` 그대로). `doan_list_canvases` 출력에 같은 필드.
- 새 공유 fixture `schema/fixtures/frame-tree/cases.json`. JSON Schema 변경 없음.
- 캔버스 규약 변경 없음. `doan check` 규칙 변경 없음.

## 결정 영향

- 서빙 범위, sandbox iframe, GitHub token, git 명령: 건드리지 않는다.
- PRODUCT §5 item 2 'Frame labels'(최상위만 → 모든 frame, 번호), item 3 'Frame drawer'(들여쓰기, 번호), Quick Open 줄, item 4 라벨 누르기(중첩 frame 포함)가 바뀐다. 마지막 task에서 고친다.
- ARCHITECTURE §1 convention 4의 "32 px above each top-level frame" 문장이 "each frame"으로 바뀐다.
- guide와 CLI 출력이 바뀌므로 영향받는 `/agent-eval` 시나리오를 돌린다. 앱 제어 도구 설명이 바뀌므로 해당 `/control-eval` 시나리오를 돌린다.

## 위험과 한계

- 중첩 frame 라벨은 상위 frame의 내용 위(중첩 frame 바로 위 32 px)에 그려진다. guide를 따르지 않은 기존 캔버스에서는 라벨이 상위 frame 내용과 겹칠 수 있다. 이 레포 `.doan/` 캔버스에는 중첩 frame이 없다(확인함). 겹치면 Settings > General의 Show frame labels로 끌 수 있다.
- 그룹 frame 안의 화면을 클릭으로 고르려면 클릭이 한 번 더 든다(사용자 결정으로 유지).
- 라벨 수가 늘어 큰 캔버스에서 그리기 비용이 커질 수 있다. 라벨은 화면에 보이는 frame 근처만 그린다(ARCHITECTURE §3 'Frame geometry'). runtime-test에서 1,000 frame 캔버스로 확인한다.

## 다른 feature와의 관계

- canvas-docs가 지금 진행 중이다(`feat/canvas-docs`). 겹치는 파일: `cli/internal/cli/skill.md`(guide 용량), `controlTools.ts`(`doan_list_canvases` 설명), `cli/internal/export/viewer/`(2단계 export), `TestExportOutputIsPinned`. 이 feature는 canvas-docs가 merge된 뒤에 시작한다.

## 관련 postmortem

- 2026-11-17 "A cut Quick Open detail never showed its tooltip: the span measured was inside the box that clips": 길어진 Quick Open 설명 줄.
- 2026-11-20 "Long breadcrumb labels disappeared before their breakpoints": drawer 버튼의 "`2.1.3. 이름`"이 헤더 우선순위에서 줄어드는 방식.
- 2026-11-01 "A frame drawer list closed by a disabled trigger reopened by itself": drawer 목록 변경.
- 2026-11-22 "Nested frame commit ids accumulated until the child session detached": 중첩 frame 측정.
- 2026-11-05 "Canvas labels showed the page `<title>` although PRODUCT said file stems": 이름 규칙을 표면마다 같게.

## 디자인 draft

`/design-draft frame-hierarchy`로 그린다. 파일은 `.doan/canvases/00-upcoming/frame-hierarchy.html`(canvas id `frame-hierarchy`), 구현 뒤 `03-canvas/`로 옮긴다. frame:
- `drawer`: 중첩 3단계 캔버스의 drawer(들여쓰기, 계층 번호, 현재 행, Play 표시, 1,000개 상한 메모), drawer 버튼의 긴 번호.
- `labels`: 그룹 frame과 중첩 화면 frame의 라벨, 겹침, 56 px 미만, 선택·hover·working-frame 표시.
- `quick-open`: 최상위·중첩·이름 없는 상위·긴 경로가 잘린 frame 결과.
- `viewer`: export viewer의 drawer와 라벨.
