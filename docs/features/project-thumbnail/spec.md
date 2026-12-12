# project-thumbnail — 프로젝트 썸네일 이미지

PRODUCT §5 item 0·1(Project Settings, 사이드바, Home)을 넓히고, In scope 10(앱 제어)에 예외를 하나 둔다. 사람이 고른 로컬 이미지를 `.doan/`에 쓰는 것은 캔버스 내용이 아니고(Out of scope 7), 네트워크로 올리는 것도 아니다(Out of scope 5).

## 사용자

- **사람**: Project Settings 머리의 썸네일 자리(ImageWell)에서 프로젝트 이미지를 넣고, 바꾸고, 지운다. 넣은 이미지는 등록된 프로젝트의 썸네일이 있는 곳에 보이고, 내보낸 파일에도 들어가 받는 사람에게 간다.
- **에이전트**: 사람이 요청하면 프로젝트에 맞는 이미지를 썸네일로 넣거나 지운다. 앱 대화에서는 앱 제어로, 터미널에서는 `doan config --thumbnail`로 한다.
- **팀**: 썸네일은 메인 checkout의 파일이다.
  - Include in Git: 메인 checkout에서 커밋하면 같은 레포를 여는 사람 모두 같은 썸네일을 본다. 다른 worktree에서 바꿔도 변경은 메인 checkout의 `git status`에 나오고, 커밋은 그 checkout에서 한다. 메인 checkout에 커밋하지 않은 썸네일 변경이 있으면, 그 파일을 바꾸는 upstream을 메인에서 Pull할 때 Git이 막을 수 있다.
  - Keep out of Git: 파일은 Git 밖에 있고, 이 Mac의 모든 worktree가 함께 쓴다. `.doan/`은 checkout마다 따로라는 규칙의 예외다. 메인에서 `git clean -x` 같은 명령을 쓰면 사라지고 되돌릴 수 없다.

## 문제 (지금 관찰되는 것)

- 프로젝트 썸네일은 이름에서 만든 색과 첫 글자뿐이다(`projectHue`, `projectInitial`). 이름 첫 글자가 같은 프로젝트끼리 사이드바와 Home에서 구별하기 어렵다.
- 사람도 에이전트도 프로젝트 이미지를 정할 방법이 없다.

## 완료 조건

1. **저장**: 썸네일은 프로젝트 메인 checkout의 Doan root 아래 `.doan/thumbnail.png` 하나다.
   - 한 프로젝트의 모든 worktree가 이 파일을 함께 쓴다. 어느 worktree에서 바꾸든 메인 checkout의 파일이 바뀐다.
   - Git이 없는 폴더는 자기 Doan root의 파일이다. Doan 폴더 저장소(Separate folder)도 같은 규칙이다.
   - 메인 checkout이 없거나(지워짐) 그 자리에 Doan root가 설정돼 있지 않으면 썸네일이 없다. 색·첫 글자를 그리고, ImageWell은 이유와 함께 비활성이다. 메인 checkout은 Doan에 등록돼 있지 않아도 설정만 돼 있으면 된다.
   - 파일이 없거나 읽을 수 없으면 색·첫 글자를 그린다.
2. **이미지 받기**: PNG, JPEG, WebP(정지 이미지), GIF(첫 프레임)를 받는다. SVG와 애니메이션 WebP는 받지 않는다. 원본은 20 MB, 8192×8192 px 이하다. JPEG의 EXIF 방향을 반영하고, CMYK JPEG와 투명 PNG도 받는다. 가운데를 정사각형으로 잘라 256×256 PNG로 저장한다.
3. **표시**: 등록된 프로젝트의 썸네일이 있는 모든 곳이 이미지를 같은 자리, 같은 크기, 같은 모서리로 보인다. 사이드바 프로젝트 행과 끌기 고스트, 캔버스 헤더 breadcrumb, Home 프로젝트 선택과 그 메뉴, Overview, Quick Open, Project Settings, 내보낸 파일 viewer의 프로젝트 crumb이다.
   - 사이드바 프로젝트 행의 hover·포커스 chevron 규칙은 그대로다.
   - 정사각형이 아니거나 256이 아닌 PNG(에이전트가 직접 쓴 경우)는 가운데를 채워 보인다. 투명한 부분 뒤에는 패널 바탕색이 보인다.
   - 앱을 켤 때 색·첫 글자가 사진으로 바뀌며 깜박이지 않는다.
4. **바뀜 감지**: 파일이 바뀌거나 생기거나 지워지면(Git pull, 다른 worktree, 에이전트가 직접 쓴 경우, 앱이 꺼진 동안 바뀐 경우 포함) 열린 화면의 썸네일이 다시 그려진다.
5. **Project Settings의 ImageWell**: UI 변경은 머리의 썸네일 자리 하나다. 제목(h1)의 이름은 지금과 같다.
   - 비어 있을 때: 쉴 때는 지금 썸네일(색·첫 글자) 그대로다. hover·포커스·끌기 중에는 이미지가 있을 때와 같이 어둡게 깔리고 Pencil 아이콘이 나타난다. 누르면 이미지 파일 선택 창이 열린다.
   - 이미지가 있을 때: hover하면 사진이 조금 어두워지고 편집 아이콘이 겹친다. 누르거나 오른쪽 클릭하면 메뉴가 열린다: Change Image…(파일 선택 창), Remove Image(파일을 지우고 색·첫 글자로 돌아간다. 확인은 없다).
   - tooltip 첫 줄은 접근성 이름과 같고, 둘째 줄은 "Shown for every worktree. Saved in <경로>/.doan/thumbnail.png."다(둘째 줄은 스크린 리더 설명으로도 읽힌다).
   - 끌어놓기: 머리 전체가 놓을 곳이고 강조는 well에 그린다. 끄는 동안에는 형식으로만 받을 수 있는지 보이고, 크기와 읽기는 놓은 뒤 판정한다. 여러 파일, 폴더, 파일이 아닌 항목은 받지 않는다.
   - 파일 선택 창이 열려 있거나 쓰는 동안 페이지가 잠기고 well에 진행 표시가 있다. 끝나면 포커스가 well로 돌아온다.
   - 실패는 머리 아래 한 줄로 보이고, 다음 동작이 시작되면 지운다.
   - problem 상태의 worktree(읽는 중, Missing, Not set up, Config error)에서는 이미지를 보이기만 하고 누를 수 없다. 페이지가 잠겨 있을 때도 누를 수 없다.
   - 키보드로 닿고(Tab, Enter/Space로 열기), 스크린 리더에 이름과 상태가 읽힌다. ⌘V 붙여넣기와 Delete 키로 지우기는 없다.
6. **CLI**: `doan config --thumbnail <이미지>`가 썸네일을 넣고, `doan config --thumbnail-clear`가 지운다. 위 저장 규칙대로 메인 checkout의 파일에 쓰고, 결과에 쓴 절대 경로와 Doan files 모드를 담는다. guide는 사람이 요청하면 이 명령을 쓰라고 알려 준다.
7. **앱 제어**: `doan_change_project_config`에 썸네일 넣기와 지우기를 더한다.
   - 다른 Project Settings 변경과 같이 턴이 끝난 뒤 Project Settings를 열고 적용한다.
   - 넣기는 이미지 경로를 받는다. In scope 10의 "native 선택은 사람 몫" 규칙의 예외다. 경로는 등록된 root나 연결된 source 안이어야 하고, withheld 이름(`.git`, `.env*`, Windows 별칭)과 받지 않는 형식은 거절한다. 요청 때와 적용 때 두 번 검사한다.
   - 사람의 확인을 따로 받지 않는다. 도구 설명은 사람이 요청했을 때만 쓰라고 한다.
   - 결과는 쓴 절대 경로와 Doan files 모드를 담는다. `doan_read_project_config`는 썸네일이 있는지와 그 경로를 알려 준다.

## 범위 밖

- 자르기·확대 편집 화면.
- worktree나 브랜치마다 다른 썸네일.
- SVG, 애니메이션 썸네일.
- 첫 실행과 Add Projects의 프로젝트 카드(아직 등록 전 폴더라 메인 checkout을 정하지 않는다).
- ⌘V로 붙여넣기, Delete 키로 지우기.
- 캔버스 썸네일(Overview·thread의 캔버스 미리보기)은 이 feature와 상관없다.
