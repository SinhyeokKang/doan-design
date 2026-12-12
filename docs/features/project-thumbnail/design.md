# project-thumbnail — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 저장 | 고정 파일 `.doan/thumbnail.png`(256×256 PNG). config.json·schema 변경 없음 |
| worktree | 메인 checkout의 Doan root 하나를 모든 worktree가 함께 쓴다 |
| 메인 없음·미설정 | 색·첫 글자 + ImageWell 비활성. Git이 없는 폴더만 자기 root |
| 쓰기 | Go `doan config --thumbnail` / `--thumbnail-clear`. 앱은 ConfigBridge로 부른다. 새 Go 의존성 `golang.org/x/image` |
| 보일 곳 | 등록된 프로젝트의 썸네일이 있는 모든 곳(export viewer 포함). 첫 실행·Add Projects 카드는 제외 |
| 넣는 방법 | 클릭(파일 선택) + 끌어놓기. 있으면 클릭·오른쪽 클릭이 메뉴(Change Image… / Remove Image) |
| 빈 well | 쉴 때는 지금 썸네일(색·첫 글자) 그대로다. hover·포커스·끌기에서는 이미지가 있을 때와 같이 `--bg-scrim`으로 어둡게 하고 흰 Pencil 아이콘을 올린다(첫 글자는 dim 아래 그대로 비친다) |
| 메뉴 | well 왼쪽 끝에 맞춰 연다(bottom/start, 4 px). 공유 메뉴 배치(`contextMenu.tsx`)에 start 옵션이 필요하다. 항목 아이콘 ImageUp·Trash2 |
| Remove | 확인 없이 바로 지운다 |
| 에이전트 변경 | 확인 없이, 사람이 요청했을 때만 |
| 자르기 | 가운데 정사각형 |
| 받는 형식 | PNG, JPEG, WebP(정지), GIF 첫 프레임. 20 MB, 8192×8192 px 이하. SVG·애니메이션 WebP 제외 |

## 범위 게이트

- Out of scope 5(Server): 로컬 파일을 레포에 쓰는 것이고 네트워크 업로드가 아니다.
- Out of scope 6(Git): 파일만 쓰고 커밋하지 않는다.
- Out of scope 7: 캔버스 내용을 쓰지 않는다. `.doan/`에 쓰는 것은 지금처럼 `doan config`(ConfigBridge, `configBridge.ts`)이고 앱 main은 직접 쓰지 않는다.
- In scope 10: 앱 제어는 이미 Project Settings 작업(`doan_change_project_config`)을 한다. 같은 도구에 종류를 더한다. 이미지 경로를 에이전트가 넘기는 것은 "native 선택은 사람 몫" 규칙의 예외로 PRODUCT에 적는다.

## 영향 받는 구성 요소

### 썸네일 root (TS·Go)
- `git.main`(`cli/internal/repo/git.go:45-51`, 앱의 folder `git.main`)은 이미 메인 checkout에서 같은 상대 경로의 Doan root다(realpath와 디스크 표기 반영). 다시 상대 경로를 붙이지 않는다.
- 규칙: Git이 없으면 자기 root. `git.main`이 있고 그 아래 `.doan/config.json`이 있으면 `git.main`. 그 밖(메인 없음, 비어 있음, 미설정)은 썸네일 없음과 well 비활성.
- 규칙이 짧으므로 공유 fixture는 두지 않는다. TS와 Go가 각자 같은 경우표로 테스트한다.

### CLI (Go) — 쓰기
- `doan config --thumbnail <이미지>`, `doan config --thumbnail-clear`. `--json` 결과에 쓴 절대 경로, 지운 여부, Doan files 모드.
- 쓰는 곳은 위 썸네일 root다. CLI가 worktree에서 실행돼도 메인 checkout에 쓴다. 썸네일 root가 없으면 `thumbnail_unavailable` 오류와 이유(메인 미설정 등).
- 판정(디코딩 전): 크기 20 MB, 헤더로 읽은 픽셀 8192×8192(PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X, GIF LSD), 서명으로 형식. SVG와 애니메이션 WebP(VP8X 애니메이션 플래그)는 거절.
- 디코딩: stdlib `image/png`, `image/jpeg`, `image/gif`(첫 프레임), `golang.org/x/image/webp`. JPEG EXIF 방향은 작은 파서로 읽어 회전한다. CMYK·YCbCr·팔레트는 RGBA로 바꾼다. 투명은 그대로 둔다.
- 자르기·축소: 가운데 정사각형을 `golang.org/x/image/draw`의 CatmullRom으로 256×256으로 줄여 PNG로 인코딩한다.
- 원자적 쓰기: 같은 `.doan/`에 `.thumbnail-<random>.tmp`로 쓰고 rename한다. 시작할 때 남은 `.thumbnail-*.tmp`를 지운다. Windows에서 rename이 EPERM이면 짧게 다시 시도한다. 마지막 쓰기가 이긴다.
- 지우기: 파일이 없으면 성공이다.
- 새 의존성 `golang.org/x/image`는 정확한 버전으로 넣고 CLI NOTICE를 갱신한다.

### 앱 main — 읽기와 표시
- `.doan/thumbnail.png`는 서빙 범위 밖이고 서빙하지 않는다(서빙 범위를 넓히지 않는다).
- main은 썸네일 root의 파일을 `O_NOFOLLOW`로 읽고(`readChecked`와 같은 방식), PNG 서명과 IHDR(8192 px 이하), 크기 20 MB 이하를 확인한다.
- 폴더 목록을 읽을 때 썸네일 유무와 해시를 함께 실어 보낸다. 그래서 renderer는 처음부터 이미지 자리를 알고, 실행 때 색·첫 글자에서 사진으로 깜박이지 않는다. 바이트는 새 IPC(예: `projectImage:get`)로 받는다. `thumbnails:*`(캔버스 썸네일)와 이름이 겹치지 않게 하고, `senderAllowed.ts`의 mainOnly에 넣는다(prototype 창에는 표시할 곳이 없다).
- renderer CSP는 `img-src 'self' blob:`이다(`electron.vite.config.ts`). data URL은 쓰지 않고, 프로젝트마다 Blob URL 하나를 공유 store에 둔다. 모든 표면이 같은 URL을 쓰고, 해시가 바뀌면 바꾼다.

### 앱 main — 감시
- 썸네일 root의 `.doan/` 디렉터리를 이름으로 걸러 감시한다(파일 하나만 보면 rename 뒤 끊긴다, `watch.ts:115-116` 주석). 이름 거르기 때문에 root 자신의 삭제를 놓치지 않게 한다(postmortem 2026-10-22 "Filtering root `fs.watch` events by known names…").
- 기존 `.doan` 비재귀 target은 REREAD(`watch.ts:124`)라 바뀔 때마다 `doan ls`를 다시 읽는다. 썸네일과 그 임시 파일은 썸네일 전용 change로 분류한다.
- 메인 checkout이 Doan에 등록되지 않았으면 그 디렉터리를 프로젝트마다 따로 감시한다. 디렉터리를 지웠다 다시 만들어도 이어진다(postmortem 2026-10-22, 2026-11-29 watcher re-arm).

### renderer — 표시
- 썸네일 컴포넌트 하나가 이미지가 있으면 `<img>`(`alt=""`, `object-fit: cover`, 바탕 `--surface-panel`), 없으면 지금 색·첫 글자를 그린다. `.shell-thumbnail` 클래스를 그대로 써서 크기 규칙(`styles.css`)과 끌기·hover chevron 규칙(`styles.css:596`, `:615`)이 그대로 적용된다. 이름은 `Onboarding.tsx`의 `ProjectThumbnail`과 겹치지 않게 한다.
- 컴포넌트는 이름과 함께 root(또는 projectKey)를 받는다. 지금 각 표면은 이름만 넘기므로, root를 넘기도록 바꾼다.
- 적용할 곳: `ShellSidebar.tsx`(프로젝트 행, `:1043` 끌기 고스트), `CanvasHeader.tsx`(`ProjectCrumb`), `HomeComposerView.tsx`(프로젝트 선택, `:742` 메뉴 항목), `ProjectOverview.tsx`, `QuickOpenDialog.tsx`, `ProjectSettingsPage.tsx`. `Onboarding.tsx`는 제외한다.

### renderer — Project Settings ImageWell
- 지금 썸네일은 `<h1 id="project-settings-title">` 안에 있다(`ProjectSettingsPage.tsx:535-536`). well을 h1 밖으로 꺼내 형제로 두고, 둘을 flex 행으로 감싼다. 32×32와 12px 간격은 그대로다(`docs/design/project.md`). h1과 `main aria-labelledby`의 이름은 바뀌지 않는다.
- 상태: 비어 있음(지금 썸네일 그대로), 이미지, hover(빈 well과 이미지 모두 `--bg-scrim`으로 어둡게 + 흰 Pencil), 포커스, 메뉴 열림, 끌기 받음·거절, 쓰는 중(`aria-busy`, 진행 표시, 페이지 잠김 `projectSettingsLocked`), 실패 줄, 비활성(메인 미설정: 이유 tooltip), 읽기 전용(problem worktree), 잠김.
- 이름과 문구(clarify 기준, draft에서 확정):
  - 접근성 이름: 비어 있으면 "Add project image", 있으면 "Project image"(메뉴 버튼).
  - tooltip 둘째 줄: "Shown for every worktree. Saved in <~ 경로>/.doan/thumbnail.png." `aria-describedby`로도 연결한다.
  - 비활성(메인 미설정): "Set up the main checkout (<~ 경로>) to add a project image." / (메인이 지워짐): "Doan can't find the main checkout (<~ 경로>), so you can't add a project image."
  - Git이 메인 checkout을 알려 주지 않을 때(bare repository, 읽을 수 없는 Git 정보): 경로 없이 "Doan can't find the main checkout, so you can't add a project image."
  - 파일 선택 창: 제목 "Choose Project Image", 버튼 "Choose". 이미지 형식만 고를 수 있다. Windows 대화상자 규칙(PRODUCT 'Panels')을 따른다.
  - 실패: "Couldn't use this image. Choose a PNG, JPEG, WebP or GIF file." / "Couldn't use this image because it's larger than 20 MB." / "Couldn't use this image because it's larger than 8192 × 8192 pixels." / "Couldn't use this image because it's animated. Choose a still image." / "Couldn't read this image. Choose another file." / "Couldn't save the project image: <이유>" / "Couldn't remove the project image: <이유>" / 파일 선택이나 쓰기 사이에 worktree가 바뀐 경우(`unavailable`): 다른 Project Settings 섹션과 같은 "This worktree changed. Choose again."
- 메뉴는 출시된 메뉴 primitive(`contextMenu.tsx`, ARCHITECTURE 'Shared context menu')를 쓴다. 메뉴가 열린 채 파일이 바깥에서 바뀌면 메뉴를 닫는다. Esc로 닫으면 포커스가 well로 돌아온다(트리거를 `display:none`으로 숨기지 않는다, postmortem 2026-11-03).
- 끌어놓기:
  - 놓을 곳은 `settings-header` 전체이고 강조는 well에 그린다. forced-colors에서는 테두리로 보인다.
  - dragover 동안에는 MIME 형식으로만 판정한다. 놓은 뒤 크기와 디코딩은 CLI가 판정한다.
  - `App.tsx:1714-1724`가 창 전체에서 파일 drop을 거절하므로, 머리가 먼저 처리하게 하고 그 주석을 고친다.
  - preload `webUtils.getPathForFile`이 준 경로는 main이 다시 확인한다. 사람이 놓은 파일은 worktree 밖이어도 받는다(앱 제어 경로와 다르다).
  - 여러 파일, 폴더, 파일이 아닌 항목, 쓰는 중, 잠김 중에는 끄는 동안 거절한다(외곽선 없음, 놓을 수 없음 커서). 놓은 뒤의 안내 줄은 없다.

### 앱 제어 (main·renderer)
- `doan_change_project_config`의 `change`에 `{ kind: "thumbnail_set", path }`, `{ kind: "thumbnail_clear" }`.
- 실행 흐름은 다른 config 변경과 같다: `operations.request(..., true)`로 턴이 끝난 뒤, `App.tsx`가 Project Settings를 열고 창을 앞으로 가져온다(`controlOperations.ts`). 페이지의 controlDispatch(`ProjectSettingsPage.tsx:456-490`)가 ConfigBridge로 `doan config --thumbnail`을 부른다. well은 쓰는 중과 결과를 보인다.
- 경로 범위: `ControlAttachments`(`controlAttachments.ts`)의 범위(등록된 root와 연결된 source)를 재사용한다. withheld 이름은 `serve/path.ts`의 규칙과 `schema/fixtures/serve-withheld/cases.json`의 `windows` 목록으로 거절한다(postmortem 2026-11-26). 요청 때와 실행 때 두 번 검사한다(그사이 symlink로 바뀔 수 있다).
- `expectedState`: `projectConfigState`(`projectSettingsRules.ts:130`)에 썸네일 해시를 더한다. 그래서 git pull로 썸네일만 바뀌어도 대기 중인 token·serve 변경이 `state_changed`가 된다. 드문 경우라 받아들인다. 자기 쓰기 직후의 비교는 `controlWriting`으로 막지 않게 한다.
- 결과: 쓴 절대 경로와 Doan files 모드. 메인 checkout은 호출한 root 밖일 수 있으므로 ARCHITECTURE §4에 제어 도구가 쓰는 범위를 적는다.
- `doan_read_project_config`: `thumbnail: { present, path }`.
- 도구 설명에 사람이 요청했을 때만 쓰라는 문장과 경로 범위를 적는다.

### export (Go, `cli/internal/export/`)
- `cli/internal/cli/export.go`가 이미 `exportProjectName(r.Root, repo.ReadGit(...))`로 메인 checkout을 안다(`:87`, `:320`). 같은 자리에서 썸네일 root의 파일을 읽어 판정(PNG 서명, 상한)하고, `Meta`의 새 필드로 `assemble.go`에 넘긴다. 메인 checkout의 파일은 export root 밖일 수 있다.
- `viewer/shell.html:56`의 썸네일 span은 정적 템플릿이다. placeholder가 span 전체를 대신하게 하고, 썸네일이 없으면 지금과 같은 바이트를 낸다. 그래서 `TestExportOutputIsPinned`(`output_test.go:58`)의 digest는 그대로다. `placeholders`(`assemble.go:424`)와 `TestFillShellMatchesAReplacer`를 함께 고친다.
- 썸네일 case는 `project_thumb_test.go`에 더하고, 머리 모양은 `app/src/main/exportViewer.test.ts`가 본다.
- prototype export에는 crumb가 없다.

### guide
- `cli/internal/cli/skill.md`: 사람이 요청하면 `doan config --thumbnail <이미지>`를 쓰라고 한 줄 더한다(메인 checkout에 쓴다는 점 포함). guide가 바뀌므로 `/agent-eval` 대상이다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. (Go) 썸네일 root 판정: Git 없음, 메인 자신, 다른 worktree, 하위 폴더 Doan root, `git.main` 비어 있음, 메인 없음, 메인 미설정.
2. (TS) 같은 판정(같은 경우표).
3. (Go) 헤더 판정: 형식 서명, 바이트·픽셀 상한, SVG·애니메이션 WebP 거절.
4. (Go) EXIF 방향 파서와 회전, 가운데 정사각형 사각형(가로·세로·정사각형·1 px).
5. (TS) 앱 제어 경로 검증: 범위, withheld, symlink.
6. (TS) ImageWell 상태 → 접근성 이름·tooltip·메뉴 항목·비활성 이유.
7. (TS) 끌기 판정: MIME, 개수, 폴더, 잠김.
8. (TS) 앱 main의 썸네일 파일 판정(PNG 서명, IHDR, 상한).
9. (Go) export의 썸네일 읽기 판정과 placeholder.

## 형식 변경 요약

- 새 프로젝트 파일 `.doan/thumbnail.png`(고정 이름, 256×256 PNG). JSON Schema 변경 없음. `doan check` 규칙 없음.
- CLI: `doan config --thumbnail`, `--thumbnail-clear`와 그 `--json` 결과, 오류 코드 `thumbnail_unavailable`.
- 앱 제어: `doan_change_project_config`의 `change` 종류 둘, `doan_read_project_config`의 `thumbnail`.
- 새 Go 의존성 `golang.org/x/image`.

## 결정 영향

- 서빙 범위와 sandbox iframe(§3): 넓히지 않는다. 썸네일은 main이 읽어 renderer에 넘긴다.
- Git 명령(Out of scope 6): 쓰지 않는다.
- ARCHITECTURE: Project directory 문장(`config.json`, `canvases/`, `ds/`, `assets/`)에 `thumbnail.png`, 'Config bridge'의 새 플래그, §4 'Boundary with the CLI'와 제어 도구가 쓰는 범위(메인 checkout), export 'Project crumb' 문단.
- PRODUCT: §5 item 0·1의 프로젝트 썸네일 문장, Project Settings, Doan files 규칙(Keep out of Git의 공유 예외, PRODUCT:215·225·227), In scope 10의 경로 예외, Export(이미지가 파일에 들어간다).
- DESIGN: 'Project identity' 문장과 DS canvas `.doan/ds/06-shell/project-thumbnail.html`의 이미지 변형.
- guide가 바뀌므로 `/agent-eval`, 도구 설명이 바뀌므로 `/control-eval`.

## 위험과 한계

- 메인 checkout의 작업 트리에 커밋되지 않은 변경이 생긴다(spec '사용자').
- Keep out of Git에서는 되돌릴 수 없다. Remove는 원본에서 만든 256 px 사본을 지우는 것이고 원본은 남는다. 다시 넣으면 된다.
- 메인 checkout이 지워지거나 미설정이면 썸네일이 보이지 않는다.
- 비정상 종료로 남은 임시 파일은 다음 쓰기 때 지운다(1분이 지난 것만. 다른 worktree에서 동시에 쓰는 임시 파일을 지우지 않는다). 그 전에 Include in Git이면 `git status`에 보일 수 있다.
- Doan root가 하위 폴더이고 그 부모 폴더까지 메인 checkout에 없으면, 폴더가 생겨도 바로 알지 못하고 다음 폴더 다시 읽기(창 포커스, Project Settings 열기) 때 보인다.
- Windows에서는 썸네일 감시가 Doan에 등록되지 않은 메인 checkout과 그 부모 폴더의 핸들을 잡으므로, 그동안 그 상위 폴더 이름을 바꿀 수 없다(실제 Windows에서 확인하지 않았다).
- 실행 직후 각 폴더의 첫 `doan ls`가 끝나기 전에는 이미지가 없는 프로젝트도 썸네일이 빈 칸(패널 바탕)이다가 색·첫 글자로 바뀐다. 첫 글자→사진 깜박임을 막기 위한 것이다. `/runtime-test`가 등록 프로젝트 5개쯤으로 냉시동 때 빈 칸 시간을 재고, 200 ms를 넘는 프로젝트가 있으면 main이 폴더별 마지막 이미지 유무를 userData에 기억해 `loading` 항목에 실어 보내도록 이 PR에서 바꾼다 — lead 결정
- 앱 제어 `thumbnail_set`은 요청 때와 적용 시작 때 경로를 검사하지만, 그 뒤 CLI가 파일을 열기까지 사이에 경로를 symlink로 바꾸면 범위 밖 이미지의 256 px 사본이 써질 수 있다. 이미지 형식만 받으므로 이미지가 아닌 내용은 새지 않고, 턴이 끝난 뒤 경합을 노리는 프로세스가 있어야 한다. 막으려면 main이 검사한 fd에서 임시 사본을 만들어 CLI에 넘겨야 한다(BACKLOG).
- 등록 root와 다른 표기(대소문자, 다른 symlink 부모)로 쓴 절대 경로는 쓴 그대로의 withheld 판정을 건너뛰고 해석한 경로로만 판정한다. 실제로 읽는 파일은 범위 안의 허용된 파일이다.
- 상한 안의 가장 무거운 원본(8192×8192 16비트 RGBA PNG)은 이 Mac에서 디코딩·축소에 약 3.3초, 메모리 약 640 MB가 든다. 앱의 CLI 시간 제한(10초) 안이지만 느린 기계에서는 여유가 작다.

## 관련 postmortem

- 2026-10-22 "A served directory wiped and rebuilt silently stopped live reload", "Filtering root `fs.watch` events by known names loses the root's own deletion on macOS": 감시.
- 2026-11-29 "A watcher re-arm re-delivered the watch test's setup events after the drain marker": 감시 테스트.
- 2026-12-06 "Control-tool files given relative to the project were refused as missing": 앱 제어 경로 형태.
- 2026-12-11 "On Windows every Project step action refused, because the app-socket schemas took only POSIX absolute paths": Windows 경로.
- 2026-11-26 "project_not_open and withheld serve fixes missed sibling call sites": withheld 규칙을 모든 입력 경로에.
- 2026-11-26 forced-colors 재발: 끌기 강조를 채움 색만으로 보이지 않는다.
- 2026-12-03 "A dragged sidebar project row kept its hover fill and chevron under pointer capture": 끌기 고스트 확인.

## 디자인 draft

`/design-draft project-thumbnail`로 그린다. 파일은 `.doan/canvases/00-upcoming/project-image-well.html`(canvas id `project-image-well`. `project-thumbnail`은 DS canvas가 이미 쓴다), 구현 뒤 `02-projects/`로 옮긴다. frame:
- `well`: Project Settings 머리의 ImageWell 상태 전부(비어 있음, 이미지, hover 둘, 포커스, 메뉴 열림, 끌기 받음·거절, 쓰는 중, 실패 줄 다섯, 비활성, 읽기 전용, 잠김, tooltip).
- `surfaces`: 이미지가 있을 때 사이드바 행(hover chevron, 끌기 고스트), 캔버스 헤더, Home 선택과 메뉴, Overview, Quick Open, export viewer crumb. 16 px의 세밀한 사진, 투명 로고, 가로·세로로 긴 원본이 잘린 모습.

**확정**: 독립 리뷰 PASS 뒤 사용자가 draft를 확정했다(`b9d1a739b`). 이미지가 있는 well도 포커스·끌기 때 hover와 같은 dim과 Pencil을 보인다(한 가지 모양).
