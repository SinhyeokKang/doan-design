# project-thumbnail — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 저장 | 고정 파일 `.doan/thumbnail.png`. config.json·schema 변경 없음 |
| worktree | 메인 checkout의 Doan root 하나를 모든 worktree가 함께 쓴다 |
| 보일 곳 | 지금 썸네일이 있는 모든 곳(export viewer 포함) |
| 넣는 방법 | 클릭(파일 선택) + 끌어놓기. 있으면 클릭이 메뉴(Change… / Remove) |
| 에이전트 변경 | 확인 없이, 사람이 요청했을 때만 |
| 자르기 | 가운데 정사각형, 256×256 PNG |
| 받는 형식 | PNG, JPEG, WebP, GIF 첫 프레임. SVG 제외(앱 UI에서 그릴 때의 스크립트 위험) |

## 범위 게이트

- Out of scope 5(Server): 로컬 파일을 레포에 쓰는 것이고 네트워크 업로드가 아니다.
- Out of scope 7: 캔버스 내용을 쓰지 않는다. 앱은 이미 `.doan/config.json`을 쓴다(Project Settings). 썸네일 파일도 같은 종류의 프로젝트 설정 파일이다.
- In scope 10: 앱 제어는 이미 Project Settings 작업(`doan_change_project_config`)을 한다. 같은 도구에 종류를 더한다.

## 영향 받는 구성 요소

### 썸네일 위치 (main, 순수 함수)
- `thumbnailRoot(root, git)`: `git.main`(메인 checkout, `groupProjects`가 프로젝트 이름에 쓰는 값)이 있으면 메인 checkout에서 같은 상대 경로의 Doan root를 고른다. 그 자리에 `.doan/config.json`이 없거나 `git.main`이 비어 있으면 자기 root다. Separate folder 모드는 Doan 폴더다.
- 경로는 realpath로 확인하고, `.doan/thumbnail.png`가 symlink로 root 밖을 가리키면 읽지도 쓰지도 않는다.

### 읽기와 표시
- `.doan/thumbnail.png`는 서빙 범위(`.doan/canvases/`, `ds/`, `assets/`, config 경로) 밖이다. 로컬 서버로 서빙하지 않는다(서빙 범위를 넓히지 않는다).
- main이 파일을 읽어 크기(상한)와 PNG 서명을 확인하고 renderer에 data URL(또는 같은 바이트의 blob)로 준다. renderer CSP의 `img-src`가 그 형식을 허용하는지 확인한다.
- 프로젝트 단위로 캐시하고, 파일의 mtime·크기·해시가 바뀌면 다시 읽는다.
- renderer의 썸네일 컴포넌트 하나가 이미지가 있으면 `<img>`(`alt=""`, 장식), 없으면 지금 색·첫 글자를 그린다. 지금 썸네일을 직접 그리는 곳을 이 컴포넌트로 모은다: `ShellSidebar.tsx`, `CanvasHeader.tsx`, `HomeComposerView.tsx`, `ProjectOverview.tsx`, `QuickOpenDialog.tsx`, `ProjectSettingsPage.tsx`, `Onboarding.tsx`(목록은 `projectHue` 사용처 grep 기준, 구현 때 확인).

### 감시
- 메인 checkout의 Doan root가 열린 root와 다를 수 있으므로, 썸네일 파일 하나를 따로 감시한다(`watch.ts`). 디렉터리를 지웠다 다시 만들어도 감시가 이어진다(postmortem 2026-10-22).

### 쓰기 (main)
- 입력: 파일 선택 창, 끌어놓기, 앱 제어 경로. 모두 main에서 같은 함수로 처리한다.
- 디코딩과 자르기: 이미지를 디코딩해 가운데 정사각형을 256×256으로 줄이고 PNG로 인코딩한다. macOS와 Windows 모두에서 WebP·GIF를 디코딩할 수 있어야 한다. Electron `nativeImage`가 두 플랫폼에서 네 형식을 다 읽는지는 확인되지 않았다(PoC, tasks 1). 안 되면 sandbox된 숨은 창의 `createImageBitmap`으로 디코딩한다.
- 원자적 쓰기: 같은 폴더의 임시 파일에 쓰고 rename한다(postmortem 2026-10-25 임시 파일). `.doan/`이 없으면 쓰지 않는다(위 `thumbnailRoot` 규칙상 설정된 root만 고른다).
- 지우기: 파일을 지운다. 확인 대화상자는 없다(메뉴에서 고른 것이 확인이고, Git으로 되돌릴 수 있다).
- Keep out of Git 모드에서는 파일이 Git에 보이지 않는다. Include in Git 모드에서는 `git status`에 나온다. 앱은 커밋하지 않는다(Out of scope 6).

### Project Settings ImageWell (renderer)
- 머리 제목 앞의 `project-settings-thumbnail`(`ProjectSettingsPage.tsx:536`) 자리를 버튼으로 바꾼다. 크기와 위치는 그대로다.
- 상태: 비어 있음(흐린 업로드 아이콘 겹침), 이미지 있음, hover, 포커스, 메뉴 열림, 끌어 놓을 수 있음, 받을 수 없는 끌기, 쓰는 중, 실패, 페이지 잠김.
- 접근성 이름: 비어 있으면 "Add project image", 있으면 "Project image" + 메뉴 버튼 역할. 실패 문구는 머리 아래 한 줄(Project Settings의 기존 오류 줄 패턴)이다. 문구는 draft에서 clarify preset으로 정한다.
- 메뉴는 출시된 메뉴 primitive를 쓴다.
- 파일 선택 창은 이미지 형식만 거른다. Windows 대화상자 규칙(PRODUCT 'Panels')을 따른다.

### 앱 제어 (main)
- `doan_change_project_config`의 `change`에 `{ kind: "thumbnail_set", path }`와 `{ kind: "thumbnail_clear" }`를 더한다.
  - 지금 도구 설명은 "No arbitrary path … is accepted"라고 한다. `thumbnail_set`의 경로는 그 프로젝트 worktree 안(realpath)이어야 하고, withheld 이름(`cli/internal/repo/scope.go`, `app/src/main/serve/path.ts`의 규칙)과 받지 않는 형식을 거절한다. 도구 설명을 이 예외에 맞게 고친다.
  - `expectedState`(`doan_read_project_config`)에 썸네일의 해시를 넣어, 사람이 그사이 바꾼 경우를 막는다.
  - 결과는 쓰기 결과(성공, 거절 이유)를 그대로 돌려준다.
- `doan_read_project_config`는 `thumbnail: { present, path }`를 돌려준다.

### export (Go, `cli/internal/export/`)
- `assemble.go`의 프로젝트 crumb(`project_thumb.go`의 색·첫 글자)이 메인 checkout 규칙으로 `.doan/thumbnail.png`를 찾아, 있으면 data URL `<img>`로 넣는다. Go도 같은 `thumbnailRoot` 규칙이 필요하다. CLI는 Git 정보를 이미 읽는다(`repo` 패키지, 구현 때 확인).
- 파일이 PNG가 아니거나 상한을 넘으면 색·첫 글자로 그린다.
- 썸네일이 없는 export의 출력은 지금과 같다(`TestExportOutputIsPinned` digest 유지). 썸네일이 있는 case를 더한다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. (TS) `thumbnailRoot(root, git, isDoanRoot)`: 메인 checkout, 하위 폴더 Doan root, 메인 없음, 메인 미설정, Separate folder.
2. (Go) 같은 규칙. 공유 fixture `schema/fixtures/project-thumbnail-root/cases.json`을 TS와 Go가 읽는다.
3. (TS) 받을 파일 판정: 확장자·서명(매직 바이트)·크기 상한, SVG 거절.
4. (TS) 가운데 정사각형 자르기 사각형 계산(가로·세로·정사각형·1 px).
5. (TS) 앱 제어 경로 검증: worktree 안, withheld, symlink 밖.
6. (TS) ImageWell 상태 → 접근성 이름·메뉴 항목.
7. (Go) export의 썸네일 읽기 판정(PNG 서명, 상한).

## 형식 변경 요약

- 새 프로젝트 파일 `.doan/thumbnail.png`(고정 이름, 256×256 PNG). JSON Schema 변경 없음. `doan check` 규칙 없음.
- 앱 제어: `doan_change_project_config`의 `change` 종류 둘, `doan_read_project_config` 출력의 `thumbnail`.
- 새 공유 fixture `project-thumbnail-root`.

## 결정 영향

- 서빙 범위와 sandbox iframe(§3): 넓히지 않는다. 썸네일은 main이 읽어 renderer에 넘긴다.
- Git 명령(Out of scope 6): 쓰지 않는다. 파일만 쓰고 커밋은 하지 않는다.
- ARCHITECTURE: Project directory 문장(`config.json`, `canvases/`, `ds/`, `assets/`)에 `thumbnail.png`를 더한다. §7 앱 제어 경로 예외, §11 fixture.
- PRODUCT: §5 item 0·1의 프로젝트 썸네일 문장, Project Settings, 앱 제어 목록.
- 도구 설명이 바뀌므로 `doan_change_project_config`·`doan_read_project_config`를 쓰는 `/control-eval` 시나리오를 돌리고, 썸네일을 넣는 시나리오 하나를 더한다.

## PoC 의존

- Electron `nativeImage`가 macOS와 Windows에서 PNG·JPEG·WebP·GIF를 디코딩하는지, 안 되면 숨은 창 디코딩이 되는지(tasks 1).

## 관련 postmortem

- 2026-10-25 "Startup cache collection deleted a live thumbnail temporary file": 임시 파일과 캐시 정리.
- 2026-10-22 "A served directory wiped and rebuilt silently stopped live reload": 감시가 디렉터리 재생성 뒤에도 이어진다.
- 2026-12-06 "Control-tool files given relative to the project were refused as missing": 앱 제어 경로 형태.
- 2026-12-11 "On Windows every Project step action refused, because the app-socket schemas took only POSIX absolute paths": 경로 검증의 Windows 경우.
- 2026-11-26 "project_not_open and withheld serve fixes missed sibling call sites": withheld 규칙을 모든 입력 경로에.

## 디자인 draft

`/design-draft project-thumbnail`로 그린다. 파일은 `.doan/canvases/00-upcoming/project-thumbnail.html`(canvas id `project-thumbnail`), 구현 뒤 `02-projects/`로 옮긴다. frame:
- `well`: Project Settings 머리의 ImageWell 상태 전부(비어 있음, 이미지, hover, 포커스, 메뉴 열림, 끌기 받음·거절, 쓰는 중, 실패 문구, 잠김).
- `surfaces`: 이미지가 있을 때 사이드바 행(hover chevron 포함), 캔버스 헤더, Home 선택, Overview, Quick Open, export viewer crumb. 가로·세로로 긴 원본이 잘린 모습.
