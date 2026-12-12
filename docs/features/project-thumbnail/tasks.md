# project-thumbnail — tasks

`doan_change_project_config`(`controlTools.ts`), export(`cli/internal/export/`), guide(`skill.md`)는 canvas-docs(`feat/canvas-docs`)와 겹치고, guide(`skill.md`)와 `controlTools.ts`는 frame-hierarchy(`feat/frame-hierarchy`)와도 겹친다. 세 feature를 병렬로 진행한다. 겹치는 batch(guide, 앱 제어, export)는 이 run의 마지막에 두고, 먼저 merge된 feature가 있으면 `origin/develop`을 merge한 뒤 진행한다. guide 용량은 나중에 merge되는 쪽이 맞춘다.

## 0 — 시작 전

1. `/design-draft project-thumbnail`로 draft(`project-image-well`)를 그리고, 독립 리뷰 뒤 사용자가 확정한다.
   - 완료: 독립 리뷰 PASS 뒤 사용자가 확정했다(`b9d1a739b`, design.md 기록).

## 커밋 1: Go 순수 함수 (`test:` 뒤 `feat:`)

2. 썸네일 root 판정, 헤더 판정(서명·바이트·픽셀 상한, SVG·애니메이션 WebP 거절), EXIF 방향, 자르기 사각형, 디코딩·축소·인코딩.
   - 입력 경우: 투명 PNG, APNG(첫 이미지), CMYK JPEG, EXIF 방향 8가지, 애니메이션 GIF(첫 프레임), 정지·애니메이션 WebP, 잘린 파일, 30000×30000 헤더, 1×N, SVG.
   - `golang.org/x/image`를 정확한 버전으로 넣고 CLI NOTICE를 갱신한다.
   - Verify: `go test ./...` (`cli/internal/...`의 새 `*_test.go`) · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`

## 커밋 2: CLI (`feat(cli):`)

3. `doan config --thumbnail`, `--thumbnail-clear`, `--json` 결과, `thumbnail_unavailable`. 원자적 쓰기, 남은 임시 파일 정리, 없는 파일 지우기는 성공.
   - 경우: 메인 checkout 자신, 다른 worktree에서 실행(메인에 씀), 메인 미설정, Git 없음, 하위 폴더 Doan root, Separate folder, 읽기 전용 `.doan/`, symlink인 `thumbnail.png`.
   - Verify: `go test ./...` (`cli/internal/cli`의 config 테스트) · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`
4. guide(`skill.md`)에 `doan config --thumbnail` 한 줄.
   - Verify: `go test ./...` (`skill_test.go` `TestSkillGuideMatchesCLIRules`·`TestSkillGuideFitsToolOutputCap`)

## 커밋 3: 앱 main (`test:` 뒤 `feat:`)

5. TS 순수 함수: 썸네일 root 판정(Go와 같은 경우표), 앱 main 파일 판정(PNG 서명·IHDR·상한), 앱 제어 경로 검증(범위·withheld·symlink, `serve-withheld/cases.json`의 `windows` 목록 포함), 끌기 판정.
   - Verify: `npm --prefix app test` (새 `*.test.ts`)
6. 읽기(`O_NOFOLLOW`), 폴더 목록에 유무·해시 싣기, 새 IPC(mainOnly), 감시(`.doan/` 이름 거르기, 전용 change, 미등록 메인 checkout, root 삭제·재생성, 앱이 꺼진 동안 바뀐 파일).
   - Verify: `npm --prefix app test` (`watch` 테스트, `senderAllowed` 테스트, 새 IPC 테스트) · `npm --prefix app run typecheck`
7. 앱 제어 `thumbnail_set`·`thumbnail_clear`, `doan_read_project_config`의 `thumbnail`, `expectedState`의 썸네일 해시, 도구 설명.
   - 경우: 사람이 그사이 바꿔 `state_changed`, 실행 직전 경로가 symlink로 바뀜, 범위 밖 경로, withheld, 받지 않는 형식, 자기 쓰기 직후 비교.
   - Verify: `npm --prefix app test` (controlTools·ProjectSettingsPage 테스트) · `npm --prefix app run typecheck`

## 커밋 4: renderer (`feat:`)

8. 썸네일 컴포넌트(Blob URL 공유 store, `object-fit: cover`, 투명 바탕, 깜박임 없음)와 표면 적용: 사이드바 행과 끌기 고스트, 캔버스 헤더, Home 선택과 메뉴, Overview, Quick Open, Project Settings. hover chevron 회귀 테스트.
   - Verify: `npm --prefix app test` · `npm --prefix app run lint`
9. ImageWell: h1 밖으로, 상태 전부, 파일 선택 창, 끌어놓기(머리 전체, `App.tsx` 창 drop 처리 조정), 메뉴, tooltip, 실패 줄, 비활성·읽기 전용·잠김, 포커스 복귀. h1 이름이 그대로인지 테스트한다.
   - Verify: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint`
10. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서

## 커밋 5: export (`feat(export):`)

11. `export.go`가 썸네일을 읽어 `Meta`로 넘기고, `shell.html`의 span을 placeholder로 바꾼다. 썸네일이 없으면 지금과 같은 바이트.
    - Verify: `go test ./...` (`output_test.go` digest 유지, `project_thumb_test.go` 썸네일 case, `TestFillShellMatchesAReplacer`) · `npm --prefix app test` (`exportViewer.test.ts`)

## 확인과 eval

12. `/runtime-test`
    - 넣기(클릭, 끌어놓기), 바꾸기, 지우기, 실패(SVG, 큰 파일, 손상 파일, 애니메이션), 끄는 동안 거절(여러 파일, 폴더), 잠김, 비활성(메인 미설정), 읽기 전용(problem worktree).
    - 다른 worktree에서 바꿔도 모든 worktree와 표면이 같은 이미지를 보인다. 두 worktree에서 거의 동시에 쓸 때 마지막 쓰기가 남는다. 파일을 바깥에서 바꾸거나 지우거나 git pull할 때(Project Settings가 열린 상태 포함) 다시 그려진다. 앱이 꺼진 동안 쓴 파일이 다음 실행에 보인다. 실행 때 깜박이지 않는다.
    - Keep out of Git과 Include in Git 각각에서 `git status`가 메인 checkout에만 나온다.
    - 앱 제어 `thumbnail_set`(범위 안 경로, 밖 경로 거절)과 `thumbnail_clear`.
    - export 파일의 crumb.
    - Windows는 CI `windows` job의 단위 테스트로만 확인하고, 실제 앱 확인은 BACKLOG에 적는다.
    - Verify: probe exit 0, 스크린샷, real-state 결과
13. eval
    - `/agent-eval`: guide가 바뀐 시나리오와 새 시나리오(터미널 에이전트가 사람의 요청으로 `doan config --thumbnail`을 쓴다).
    - `/control-eval`: `doan_change_project_config`·`doan_read_project_config`를 쓰는 시나리오와 새 시나리오(앱 대화에서 사람이 요청하면 에이전트가 이미지를 만들어 썸네일로 넣는다).
    - 시나리오와 fixture는 `test(eval):` 커밋.
    - Verify: `node eval/run.ts --self-test` PASS, `node eval/control/run.ts --self-test` PASS, round 기록(`docs/usability-eval/`)

## 마무리

14. 문서 승격과 정리
    - PRODUCT: 프로젝트 썸네일 문장(§5 item 0·1, 사이드바, 헤더, Home, Overview, Quick Open), Project Settings와 ImageWell, Doan files 규칙의 공유 예외(PRODUCT:215·225·227), In scope 10 경로 예외, Export.
    - ARCHITECTURE: Project directory에 `thumbnail.png`, 'Config bridge'의 새 플래그, 썸네일 읽기·감시·IPC, §4 'Boundary with the CLI'와 제어 도구 쓰기 범위, export 'Project crumb'.
    - DESIGN 'Project identity', DS canvas `.doan/ds/06-shell/project-thumbnail.html`의 이미지 변형, `docs/design/project.md`의 ImageWell 측정값.
    - BACKLOG: Windows 실제 앱 미확인.
    - draft를 `02-projects/`로 옮기고 id·frame을 확인한다.
    - `docs/features/project-thumbnail/`을 지운다.
    - Verify: 위 항목마다 바뀐 줄이 있는지 PR diff로 확인한다. `doan ls --json`·`doan check --json`(errors 0), `node .agents/skills/verify/scripts/verify.mjs --eval`. 디렉터리가 지워졌는지는 command undecided — needs user confirmation.
