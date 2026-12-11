# project-thumbnail — tasks

`doan_change_project_config`(`controlTools.ts`)와 export(`cli/internal/export/`)는 canvas-docs(`feat/canvas-docs`)와 겹친다. 구현은 canvas-docs가 merge된 뒤 시작한다.

## 0 — 시작 전

1. PoC: Electron `nativeImage`가 macOS와 Windows에서 PNG·JPEG·WebP·GIF(첫 프레임)를 디코딩하고 256×256으로 줄여 PNG로 인코딩하는지. 안 되면 sandbox된 숨은 창의 `createImageBitmap` 경로. `.scratch/project-thumbnail/`에서 한다.
   - Verify: 결과를 design.md 'PoC 의존'에 적는다(형식별 성공·실패, 플랫폼). 명령은 command undecided — needs user confirmation.
2. `/design-draft project-thumbnail`로 draft를 그리고, 독립 리뷰 뒤 사용자가 확정한다.
   - Verify: design.md에 확정 기록(커밋 해시). `doan check --json .doan/canvases/00-upcoming/project-thumbnail.html` errors 0.

## 커밋 1: 공유 fixture (`test:`)

3. `schema/fixtures/project-thumbnail-root/cases.json`: root, `git`(main, common), Doan root 여부 → 썸네일 root.
   - 경우: Git 없음, 메인 checkout 자신, 다른 worktree, 하위 폴더 Doan root, `git.main` 비어 있음, 메인에 Doan root 없음, Separate folder, Windows 경로.
   - Verify: 4·5의 테스트가 이 파일을 읽는다(`rg -l "project-thumbnail-root" app/src cli/internal`).

## 커밋 2: 순수 함수 (`test:` 뒤 `feat:`)

4. TS `thumbnailRoot`, 받을 파일 판정(서명·크기·SVG 거절), 자르기 사각형, 앱 제어 경로 검증, ImageWell 상태 → 이름·메뉴.
   - Verify: `npm --prefix app test`
5. Go `thumbnailRoot`와 export 썸네일 읽기 판정.
   - Verify: `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`

## 커밋 3: main (`feat:`)

6. 읽기·캐시·감시, 디코딩·자르기·원자적 쓰기, 지우기, renderer로 넘기기(IPC), CSP `img-src` 확인.
   - 경우: 메인 checkout이 다른 root일 때의 감시, 디렉터리 재생성, symlink로 root 밖, 손상된 PNG, 상한 초과, 쓰기 권한 없음.
   - Verify: `npm --prefix app test` · `npm --prefix app run typecheck`
7. 앱 제어: `thumbnail_set`·`thumbnail_clear`, `doan_read_project_config`의 `thumbnail`, `expectedState`의 썸네일 해시, 도구 설명.
   - Verify: `npm --prefix app test` (controlTools 테스트) · `npm --prefix app run typecheck`

## 커밋 4: renderer (`feat:`)

8. 썸네일 컴포넌트 하나로 모으기(이미지 / 색·첫 글자)와 모든 표면 적용.
   - Verify: `npm --prefix app test` · `npm --prefix app run lint`
9. Project Settings ImageWell: 상태 전부, 파일 선택, 끌어놓기, 메뉴(Change… / Remove), 실패 줄, 잠김, 키보드·스크린 리더.
   - Verify: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint`
10. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서

## 커밋 5: export (`feat(export):`)

11. 프로젝트 crumb에 썸네일 data URL. 썸네일 없는 출력은 그대로(digest 유지), 있는 case를 더한다.
    - Verify: `go test ./...` (`assemble_export_test.go`, `TestExportOutputIsPinned`) · `node app/scripts/viewerInspect.mjs --check`

## 확인과 eval

12. `/runtime-test`
    - 넣기(클릭, 끌어놓기), 바꾸기, 지우기, 실패(SVG, 큰 파일, 손상 파일), 잠김.
    - 다른 worktree에서 바꿔도 모든 worktree와 표면이 같은 이미지를 보인다. 파일을 바깥에서 바꾸거나 지울 때 다시 그려진다.
    - 앱 제어 `thumbnail_set`(worktree 안 경로, 밖 경로 거절)과 `thumbnail_clear`.
    - export 파일의 crumb.
    - Windows는 CI `windows` job의 단위 테스트로만 확인하고, 실제 앱 확인은 BACKLOG에 적는다.
    - Verify: probe exit 0, 스크린샷, real-state 결과
13. `/control-eval`: `doan_change_project_config`·`doan_read_project_config`를 쓰는 시나리오와 새 시나리오(사람이 요청하면 에이전트가 이미지를 만들어 썸네일로 넣는다). 시나리오와 fixture는 `test(eval):` 커밋.
    - Verify: `node eval/control/run.ts --self-test` PASS, round 기록(`docs/usability-eval/`)

## 마무리

14. 문서 승격과 정리
    - PRODUCT: 프로젝트 썸네일 문장(§5 item 0·1, 사이드바, 헤더, Home, Overview, Quick Open), Project Settings, In scope 10 앱 제어.
    - ARCHITECTURE: Project directory에 `thumbnail.png`, 썸네일 읽기·쓰기 경로, §7 앱 제어 경로 예외, §11 fixture, export viewer crumb.
    - `docs/design/project.md` 또는 해당 설계 문서에 ImageWell 측정값.
    - draft를 `02-projects/`로 옮기고 id·frame을 확인한다.
    - `docs/features/project-thumbnail/`을 지운다.
    - Verify: 위 절마다 바뀐 줄이 있는지 PR diff로 확인한다. `doan ls --json`·`doan check --json`(errors 0), `test ! -d docs/features/project-thumbnail`, `node .agents/skills/verify/scripts/verify.mjs --eval`
