# frame-hierarchy — tasks

canvas-docs(`feat/canvas-docs`)가 develop에 merge된 뒤 시작한다(design.md '다른 feature와의 관계').

## 0 — 시작 전

1. `/design-draft frame-hierarchy`로 draft를 그리고, 독립 리뷰 뒤 사용자가 확정한다.
   - Verify: design.md에 확정 기록(커밋 해시). `doan check --json .doan/canvases/00-upcoming/frame-hierarchy.html` errors 0.

## 커밋 1: 공유 fixture (`test:`)

2. `schema/fixtures/frame-tree/cases.json`: frame 목록(`parent`) → 번호, 단계, 조상 경로.
   - 경우: frame 없음, 최상위만, 3단계 중첩, 형제 여럿, 빈 id·같은 id, 1,000개 경계(조상이 목록 안).
   - Verify: `go test ./...` · `npm --prefix app test` · `node app/scripts/viewerInspect.mjs --check`

## 커밋 2: 순수 함수 (`test:` 뒤 `feat:`)

3. Go 파서 `Frame.Parent`: 중첩, `<template>` 안, 형제, 깊은 중첩, 닫히지 않은 태그.
   - Verify: `go test ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`
4. TS `frameNumbers`, `frameDepths`, `frameAncestors`, Quick Open 설명 줄, 라벨 대상 목록.
   - Verify: `npm --prefix app test`
5. viewer `lib.js`의 번호·단계 함수(같은 fixture).
   - Verify: `go test ./...` (viewer 테스트) · `node app/scripts/viewerInspect.mjs --check`

## 커밋 3: CLI (`feat(cli):`)

6. `doan ls --json`의 frame `parent`, guide(`skill.md`) 안내.
   - guide: 그룹 frame, `›` 제목 금지, 중첩 frame 위 32 px. `TestSkillGuideFitsToolOutputCap` 안에 맞춘다.
   - Verify: `go test ./...` (`list_partial_test.go`, `scope_test.go`, `skill_test.go` `TestSkillGuideMatchesCLIRules`·`TestSkillGuideFitsToolOutputCap`)

## 커밋 4: 앱 (`feat:`)

7. renderer: drawer 들여쓰기와 번호, drawer 버튼, 모든 frame 라벨, Quick Open 설명 줄, 프로토타입 창 drawer 번호.
   - Verify: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint`
8. main: `doan_list_canvases`의 `parent`와 도구 설명.
   - Verify: `npm --prefix app test`
9. export viewer: drawer와 라벨. `TestExportOutputIsPinned` 갱신(의도한 변경).
   - Verify: `go test ./...` · `node app/scripts/viewerInspect.mjs --check`
10. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서

## 확인과 eval

11. `/runtime-test`
    - 3단계 중첩 캔버스: drawer 들여쓰기·번호·키보드, 라벨(중첩 포함, 누르면 그 frame 선택), Quick Open 설명 줄(열린 캔버스와 열지 않은 캔버스), 프로토타입 창 drawer 번호.
    - 중첩 없는 캔버스: 번호와 라벨이 지금과 같다(회귀).
    - 1,000 frame 캔버스에서 라벨 그리기와 스크롤.
    - export 파일의 drawer와 라벨.
    - Verify: probe exit 0, 스크린샷, real-state 결과
12. eval: guide와 CLI 출력이 바뀐 `/agent-eval` 시나리오, `doan_list_canvases` 설명이 바뀐 `/control-eval` 시나리오.
    - Verify: `node eval/run.ts --self-test` PASS, `node eval/control/run.ts --self-test` PASS, round 기록(`docs/usability-eval/`)

## 마무리

13. 문서 승격과 정리
    - PRODUCT §5 item 2 'Frame labels', item 3 'Frame drawer', Quick Open, item 4 라벨 누르기.
    - ARCHITECTURE §1 convention 4(32 px), §3 프레임 라벨·drawer, §11 `frame-tree` fixture, §12 `ls` 응답 모양.
    - `docs/design/canvas.md`에 drawer·라벨 측정값.
    - draft를 `03-canvas/`로 옮기고 id·frame을 확인한다.
    - `docs/features/frame-hierarchy/`를 지운다.
    - Verify: `doan ls --json`·`doan check --json`(errors 0), `test ! -d docs/features/frame-hierarchy`, `node .agents/skills/verify/scripts/verify.mjs --eval`
