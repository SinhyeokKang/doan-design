# frame-hierarchy — tasks

canvas-docs(`feat/canvas-docs`)가 develop에 merge된 뒤 시작한다(design.md '다른 feature와의 관계').

## 0 — 시작 전

1. `/design-draft frame-hierarchy`로 draft를 그리고, 독립 리뷰 뒤 사용자가 확정한다.
   - Verify: design.md에 확정 기록(커밋 해시). `doan check --json .doan/canvases/00-upcoming/frame-hierarchy.html` errors 0.

## 커밋 1: 공유 fixture (`test:`)

2. `schema/fixtures/frame-tree/html-cases.json`과 `number-cases.json`.
   - html: 중첩, 형제, `<template>` 안의 frame, 20단계 중첩, 닫히지 않은 태그, 빈 id·같은 id, frame 없음.
   - number: 최상위만, 3단계, 형제 여럿, 20단계(번호 길이), 지워진 상위를 가리키던 항목(최상위가 된다), 1,000개 경계.
   - Verify: 3–6의 테스트가 두 파일을 읽는다(`rg -l "frame-tree" app/src cli/internal`). 이 커밋만으로는 판정할 수 없으므로 3–6에서 red를 확인한다.

## 커밋 2: 순수 함수 (`test:` 뒤 `feat:`)

3. Go 파서 `Frame.Parent`·`Frame.Number`(열린 frame 스택 재사용).
   - Verify: `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`
4. TS `frameNumbers`, `frameDepths`, `frameAncestors`(`canvasTree.ts`), 라벨 대상과 중첩 라벨 숨김 판정, Quick Open 항목(경로, 번호, 상위 이름 검색과 순위), `staticFrames` 위치 다시 매기기.
   - Verify: `npm --prefix app test`
5. 주입 스크립트의 `parent` 보고(`canvasScript.ts`는 지금 동작 확인, `prototypeScript.ts`는 걸러지기 전 조상 기준)와 `reports.ts` 새 검증.
   - Verify: `npm --prefix app test` (`prototypeScript.test.ts`, `prototype/reports` 테스트가 `html-cases.json`을 읽는다)
6. 행 접근성 이름이 번호로 시작하고 번호와 이름이 붙어 읽히지 않는다.
   - Verify: `npm --prefix app test`

## 커밋 3: CLI (`feat(cli):`)

7. `doan ls --json`의 frame `parent`·`number`, guide(`skill.md`).
   - 통합 테스트에 중첩 캔버스 경우를 더한다.
   - guide: 그룹 frame 권고, 래퍼를 그룹으로 바꾸기, 한 단계 권고, 중첩 frame 위 32 px, 번호로 frame 찾기. `skill_test.go`에 이 문장들의 assertion을 더한다.
   - Verify: `go test ./...` (`list_partial_test.go`, `scope_test.go`, `skill_test.go` `TestSkillGuideMatchesCLIRules`·`TestSkillGuideFitsToolOutputCap`·`TestSkillGuideShortenedLinesKeepConditions`) · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`

## 커밋 4: 앱 (`feat:`)

8. renderer: drawer 들여쓰기와 번호(타입 문자열), drawer 버튼, 모든 frame 라벨(누르기 막음 제거, hover, 숨김), Quick Open 줄과 검색, 메인 창 Play drawer 번호.
   - Verify: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint`
9. main: `StaticFrame`·`capFrames`·`CanvasRow.frames`의 `parent`·`number`, `doan_list_canvases` 출력과 설명, 프로토타입 보고(`ipc.ts`)와 `doan_get_prototype` 번호.
   - Verify: `npm --prefix app test` (`view.test.ts`, controlTools 테스트) · `npm --prefix app run typecheck`
10. export viewer와 player: `viewerInspect.mjs` 번들 entry에 번호 함수를 더하고, `shell.js`가 `drawerView`에 번호와 단계를 넘긴다. `player.js` drawer 번호. digest 갱신(의도한 변경).
    - Verify: `npm --prefix app test` (`exportViewer.test.ts`) · `node app/scripts/viewerInspect.mjs --check` · `go test ./...` (`TestExportOutputIsPinned`, `TestAssemblePrototypeOutputIsPinned`)
11. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서

## 확인과 eval

12. `/runtime-test`
    - 3단계 중첩 캔버스:
      - drawer: 들여쓰기·번호·키보드, VoiceOver 이름
      - 라벨: 중첩 포함, 누르면 그 frame 선택, Shift, hover, 조상 라벨과 겹칠 때와 낮은 zoom에서 숨김
      - Quick Open: 줄과 상위 이름 검색(열린 캔버스와 열지 않은 캔버스)
      - 프로토타입 창과 Play drawer 번호
      - 클릭 단계, 그룹 사이 빈 틈 클릭
    - reload로 중첩이 바뀔 때: drawer가 열린 상태, 라벨 번호, 같은 id frame이 다른 그룹으로 옮겨질 때.
    - 중첩 없는 캔버스: 번호·라벨·drawer·Quick Open 줄이 지금과 같다(회귀).
    - 1,000 frame 캔버스(중첩 포함): 라벨 DOM 노드 수가 라벨 대상 수를 넘지 않고, 스크롤·zoom 중 50 ms 넘는 long task가 지금 develop보다 늘지 않는다.
    - export 파일의 drawer, 라벨, player drawer.
    - Verify: probe exit 0, 스크린샷, 위 수치, real-state 결과
13. eval
    - `/agent-eval`: 새 시나리오(화면 여러 개 → 그룹 frame 사용, 제목에 `›` 없음)와 guide·`ls` 출력이 바뀐 기존 시나리오. 시나리오와 fixture는 `test(eval):` 커밋.
    - `/control-eval`: `doan_list_canvases`를 쓰는 C1, C3, C3b, C3c, C11, C12, C12b, C13, C14, C15와 `doan_get_prototype`를 쓰는 시나리오(`rg -l doan_get_prototype eval/control`로 확인).
    - Verify: `node eval/run.ts --self-test` PASS, `node eval/control/run.ts --self-test` PASS, round 기록(`docs/usability-eval/`)에 새 시나리오 통과

## 마무리

14. 문서 승격과 정리
    - PRODUCT:
      - §5 item 2 'Frame labels', 'Prototype window' Header·Play drawer 번호
      - item 3 'Frame drawer', 'Export and viewer'
      - Quick Open 줄과 검색
      - item 4 라벨 누르기와 빈 틈 클릭
    - ARCHITECTURE:
      - §1 convention 4(32 px)
      - §3 라벨·drawer, 'Reports', `.frame-label-hit`, 보류된 라벨 누르기
      - §11 `frame-tree` fixture
      - §12 `ls` 응답 모양
    - `docs/design/canvas.md`에 drawer·라벨 측정값, `docs/design/shell.md` Quick Open 줄.
    - `docs/BACKLOG.md`에 한계(스크립트가 만든 frame의 번호 차이, 32 px 없는 기존 캔버스).
    - draft를 `03-canvas/`로 옮기고 id·frame을 확인한다.
    - `docs/features/frame-hierarchy/`를 지운다.
    - Verify: 위 절마다 바뀐 줄이 있는지 PR diff로 확인한다. `doan ls --json`·`doan check --json`(errors 0), `test ! -d docs/features/frame-hierarchy`, `node .agents/skills/verify/scripts/verify.mjs --eval`
