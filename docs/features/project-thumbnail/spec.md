# project-thumbnail — 프로젝트 썸네일 이미지

PRODUCT §3 In scope 1(Show)과 10(앱 제어)을 넓힌다. 사람이 고른 로컬 이미지를 `.doan/`에 쓰는 것은 캔버스 내용이 아니고(Out of scope 7), 네트워크로 올리는 것도 아니다(Out of scope 5).

## 사용자

- **사람**: Project Settings 머리의 썸네일 자리(ImageWell)에서 프로젝트 이미지를 넣고, 바꾸고, 지운다. 넣은 이미지는 지금 색·첫 글자 썸네일이 있는 모든 곳에 보인다.
- **에이전트**: 사람이 요청하면 앱 제어로 프로젝트에 맞는 이미지를 썸네일로 넣거나 지운다. 이미지는 에이전트가 레포 안에 만들거나 고른 파일이다.
- **팀**: `.doan/thumbnail.png`가 Git에 들어가면 같은 레포를 여는 사람 모두 같은 썸네일을 본다.

## 문제 (지금 관찰되는 것)

- 프로젝트 썸네일은 이름에서 만든 색과 첫 글자뿐이다(`projectHue`, `projectInitial`). 이름 첫 글자가 같은 프로젝트끼리 사이드바와 Home에서 구별하기 어렵다.
- 사람도 에이전트도 프로젝트 이미지를 정할 방법이 없다.

## 완료 조건

1. **저장**: 썸네일은 프로젝트 메인 checkout의 Doan root 아래 `.doan/thumbnail.png` 하나다.
   - 한 프로젝트의 모든 worktree가 이 파일을 함께 쓴다. 어느 worktree의 Project Settings나 앱 제어에서 바꾸든 메인 checkout의 파일이 바뀐다.
   - 메인 checkout을 찾을 수 없거나(Git 없음, 메인 checkout이 지워짐) 그 자리에 Doan root가 설정돼 있지 않으면, 그 worktree 자신의 Doan root를 쓴다.
   - Separate folder 모드에서는 Doan 폴더의 `.doan/thumbnail.png`다.
   - 파일이 없거나 읽을 수 없으면 지금 색·첫 글자 썸네일을 그린다.
2. **이미지 받기**: PNG, JPEG, WebP, GIF(첫 프레임)를 받는다. SVG는 받지 않는다. 앱은 가운데를 정사각형으로 잘라 256×256 PNG로 저장한다. 원본이 너무 크거나(상한은 `/tdd`에서 정한다) 읽을 수 없으면 쓰지 않고 이유를 보인다.
3. **표시**: 지금 썸네일이 있는 모든 곳이 이미지를 같은 자리, 같은 크기, 같은 모서리로 보인다. 사이드바 프로젝트 행, 캔버스 헤더 breadcrumb, Home 프로젝트 선택, Overview, Quick Open, Project Settings, export 파일 viewer의 프로젝트 crumb이다. 사이드바 프로젝트 행의 hover·포커스 chevron 규칙은 그대로다.
4. **바뀜 감지**: 파일이 바뀌거나 생기거나 지워지면(Git pull, 다른 worktree, 에이전트가 직접 쓴 경우 포함) 열린 화면의 썸네일이 다시 그려진다.
5. **Project Settings의 ImageWell**: UI 변경은 머리의 썸네일 자리 하나다.
   - 비어 있을 때: 색·첫 글자 썸네일 위에 업로드 아이콘이 흐리게 겹친다. 누르면 이미지 파일 선택 창이 열린다.
   - 이미지가 있을 때: 누르면 메뉴가 열린다. Change…(파일 선택 창), Remove(파일을 지우고 색·첫 글자로 돌아간다).
   - 이미지 파일을 끌어 놓으면 비어 있든 아니든 바뀐다. 끌고 있는 동안 받을 수 있는지 보인다.
   - 쓰는 동안과 실패(형식, 크기, 쓰기 오류)를 보인다. Project Settings 페이지가 잠겨 있을 때는 누를 수 없다.
   - 키보드로 닿고(Tab, Enter/Space), 스크린 리더에 이름과 상태가 읽힌다.
6. **앱 제어**: `doan_change_project_config`에 썸네일 바꾸기와 지우기를 더한다.
   - 바꾸기는 그 프로젝트 worktree 안의 이미지 경로를 받는다. worktree 밖, withheld 이름(`.git`, `.env*`, Windows 별칭), 받지 않는 형식은 거절한다.
   - 사람의 확인을 따로 받지 않는다. 도구 설명은 사람이 요청했을 때만 쓰라고 한다.
   - `doan_read_project_config`는 썸네일이 있는지 알려 준다.

## 범위 밖

- 자르기·확대 편집 화면.
- worktree나 브랜치마다 다른 썸네일.
- SVG, 애니메이션 썸네일.
- CLI 명령으로 썸네일 바꾸기(에이전트는 앱 제어나 파일 직접 쓰기로 한다).
- 캔버스 썸네일(Overview·thread의 캔버스 미리보기)은 이 feature와 상관없다.
