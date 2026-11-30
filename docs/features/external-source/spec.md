# 외부 소스 저장소 연결 — spec

출처: GitHub 이슈 #442 "Link external source code folders to a project".

## 사용자

- **사람**: 앱에서 Doan 프로젝트를 열고, 그 프로젝트가 참조하는 소스 저장소를 이 Mac의 폴더와 잇는다. 소스 폴더가 없으면 찾거나 clone한다.
- **에이전트**: CLI(`doan ls`·`check`·`export`)와 대화에서 소스 경로를 알고, 토큰 CSS와 구현 파일을 소스에서 읽고 고친다.

## 문제

- 지금 Doan은 `.doan/`이 있는 폴더를 코드 루트로 본다. 토큰 CSS, `serve`, `data-doan-implements`는 모두 그 폴더 안의 경로여야 한다(ARCHITECTURE §3 serving scope, §1 `doan check`).
- 그래서 소스 저장소에 `.doan/`을 두지 않으려는 사람은 Doan 프로젝트 폴더 안에 소스를 clone해 쓴다. 이때 Doan과 에이전트는 그 하위 폴더가 소스라는 것을 모르고, 소스는 프로젝트 폴더 밖에 둘 수 없다.
- Keep out of Git(PRODUCT §5 item 0 'Doan files')은 git 기록에서만 `.doan/`을 뺀다. 소스 폴더 안에는 `.doan/`이 생긴다.

## 완료 조건

1. `.doan/config.json`에 소스 저장소를 GitHub remote로 적을 수 있다. 적지 않으면 지금과 똑같이 동작한다(기존 config와 프로젝트에 변화 없음).
2. 각 Mac은 그 remote를 로컬 폴더 하나에 연결한다. 연결은 Doan 저장소의 `.git/info/` 아래에 기기별로 저장되고 push되지 않는다. 고른 폴더의 remote가 config의 remote와 다르면 연결하지 않는다.
3. 소스가 연결되면 `tokenCss`, `serve`, `data-doan-implements`는 소스 루트 기준으로 풀린다. `.doan/canvases`·`ds`·`assets`는 Doan 루트에 남는다. 앱의 캔버스 표시, `doan check`, `doan export`가 같은 규칙을 쓴다.
4. 소스가 config에 있지만 이 Mac에 연결되지 않았거나 폴더가 사라지면, 앱은 프로젝트에 '소스를 찾을 수 없음' 상태를 보이고 Locate folder…와 Clone…을 제공한다. 캔버스는 열리지만 소스 파일(토큰 CSS 등)은 읽히지 않는다는 상태를 함께 보인다. `doan ls`와 `doan check`도 같은 상태를 보고한다.
5. Clone…은 config의 remote를 사람이 확인한 위치에 기존 Git 자격 증명으로 clone하고, 끝나면 그 폴더를 연결한다(PRODUCT §3 Out of scope 6의 예외에 추가).
6. 대화 에이전트는 Doan 루트에서 실행되고, 연결된 소스 폴더를 추가 작업 디렉터리로 받아 읽고 쓸 수 있다. 쓰기 허용은 각 provider의 권한 모드를 따른다.
7. 사람은 Project Settings에서 소스를 설정·변경·해제할 수 있다.
8. 첫 실행과 Add Projects의 설정 흐름에서 처음부터 분리해 시작할 수 있다. 순서는 앱(소스) 폴더 선택 또는 GitHub URL → 'Doan files' 세 radio(Include in Git · Keep out of Git · Separate folder) → Separate folder일 때만 Doan 폴더 위치 선택이다. Separate folder를 고르면 그 위치에 `.doan/`을 만들고 처음 고른 폴더를 소스로 연결하며, 프로젝트 목록에는 그 Doan 폴더가 등록된다. Doan 폴더 위치가 git 저장소가 아니면 지금의 `git init` 예외처럼 사람의 동의를 받아 만든다.

## 비목표

- 소스 여러 개 연결. 이번에는 하나만 허용하되, 형식은 나중에 여러 개로 늘릴 수 있게 둔다(BACKLOG).
- 소스 커밋 고정(pin)이나 Doan 저장소와 소스의 동기화. 소스 폴더에 지금 체크아웃된 상태를 그대로 읽는다.
- GitHub가 아닌 remote(GitLab 등). 기존 clone 규칙처럼 GitHub URL만 받는다.
- Doan이 소스 저장소에 커밋·브랜치를 만드는 것(Out of scope 6 그대로).
- Doan 프로젝트 폴더가 git 저장소가 아닌 경우의 소스 연결(기기별 연결을 `.git/info/`에 두므로).
