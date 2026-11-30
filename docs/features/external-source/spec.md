# 외부 소스 저장소 연결 — spec

출처: GitHub 이슈 #442 "Link external source code folders to a project".

## 사용자

- **사람**: 소스 저장소를 건드리지 않고 Doan 프로젝트를 별도 폴더·저장소에 두어 팀과 공유한다. 앱에서 그 Doan 프로젝트를 이 Mac에 있는 소스 폴더에 연결한다.
- **에이전트**: Doan 폴더에서 일하면서 연결된 소스의 토큰 CSS와 구현 파일을 읽고 고친다. 캔버스에는 소스 파일을 `.doan/source/` 경로로 적는다.

## 문제

- 지금 Doan은 `.doan/`이 있는 폴더를 코드 루트로 본다. 토큰 CSS, `serve`, `data-doan-implements`, 캔버스의 상대 링크는 모두 그 폴더 안을 가리켜야 한다(ARCHITECTURE §1 규약 6·7, §3 serving scope).
- 그래서 소스 저장소에 `.doan/`을 두지 않으려는 사람은 Doan 프로젝트 폴더 안에 소스를 clone해 쓴다. 이때 Doan과 에이전트는 그 하위 폴더가 소스라는 것을 모르고, 소스를 원래 자리에서 쓸 수 없다.
- Keep out of Git(PRODUCT §5 item 0 'Doan files')은 소스 폴더 안에 `.doan/`을 만들고 이 Mac에만 둔다. 소스를 건드리지 않으면서 팀과 공유하는 방법이 없다.

## 완료 조건

1. Doan 폴더의 `.doan/config.json`에 소스 저장소를 GitHub remote로 적을 수 있다(`doan config --source-folder <path>` 또는 Project Settings). 적지 않은 프로젝트는 `ls`·`check`·`export` 결과와 앱 동작이 지금과 같다.
2. 각 Mac은 그 remote를 이 Mac의 소스 폴더 하나에 연결한다. 연결은 Doan 저장소의 `<common git dir>/info/doan-source`에 저장되고 push되지 않으며, 같은 저장소의 worktree가 함께 쓴다. 고른 폴더가 git 저장소의 최상위가 아니거나, remote 중 config의 remote와 같은 것이 없거나, Doan 폴더와 같거나 겹치면(서로 포함) 연결하지 않고 이유를 보인다.
3. 캔버스 HTML, config의 `tokenCss`·`serve`, `data-doan-implements`는 소스 파일을 `.doan/source/<소스 안 경로>`로 적는다. 앱의 캔버스 표시, `doan check`, `doan export`는 이 경로를 이 Mac의 연결된 소스 폴더로 푼다. 디스크에 `.doan/source/` 폴더나 링크는 없다.
4. 소스가 config에 있을 때 `doan ls --json`의 `source.state`는 `mapped`, `not_mapped`(연결 없음), `missing`(연결된 폴더가 없음), `mismatch`(폴더의 remote가 다름) 중 하나다. 앱은 `mapped`가 아닌 상태를 프로젝트 notice, Project Settings, 캔버스 notice로 보이고(design '상태'), 캔버스는 열리지만 `.doan/source/` 파일은 불러오지 못한다. 폴더가 돌아오거나 다시 연결되면 notice는 저절로 사라지고 캔버스가 다시 불러온다.
5. 대화 에이전트의 cwd는 Doan 폴더다. 연결된 소스 폴더는 provider의 추가 디렉터리로 넘어가 에이전트가 읽고 고칠 수 있고, 쓰기는 각 권한 모드를 따른다. 추가 디렉터리를 받지 못하는 provider는 PoC 결과대로 처리하고 그 provider에서는 앱이 그 사실을 보인다.
6. 가이드(`doan` 스킬)는 에이전트에게 다음을 알린다: 캔버스에는 `.doan/source/…`를 쓰고, 파일을 열 때는 `doan ls`의 `source.path`를 쓰며, 소스를 고치기 전에 소스의 `AGENTS.md`·`CLAUDE.md`를 읽는다.
7. 사람은 Project Settings의 'Source repository'에서 소스를 연결·변경·해제할 수 있다. 해제(Remove)는 config에서 소스를 지우므로 확인을 받는다.
8. 첫 실행과 Add Projects에서 처음부터 분리해 시작할 수 있다. 순서는 앱(소스) 폴더 선택 → 'Doan files' 세 radio(Include in Git · Keep out of Git · Separate folder)이고, Separate folder를 고르면 그 행 안에 Doan 폴더 카드가 열려 기본값 `<repository>-doan`(앱 폴더 옆 새 폴더)을 보인다. 바꾸려면 Change 메뉴의 New Folder… 또는 Choose Existing Folder…를 쓴다. Separate folder는 그 위치에 `.doan/`을 커밋 대상으로 만들고 처음 고른 폴더를 소스로 연결하며, 프로젝트 목록에는 Doan 폴더가 등록된다. 위치가 git 저장소가 아니면 변경 목록에 저장소 생성이 들어가고, Set up이 그 동의다. 고른 앱 폴더가 GitHub remote가 없는 폴더이면 Separate folder를 고를 수 없고 이유를 보인다. 앱 폴더의 GitHub remote가 서로 다른 저장소를 둘 이상 가리키면, 사람이 Doan 폴더 카드의 'Source repository' 줄에서 하나를 고를 때까지 Add project를 할 수 없다(design D11).

## 비목표

- Doan이 소스를 clone하는 것. 사람이 이미 가진 폴더만 연결한다.
- GitHub가 아닌 remote나 remote가 없는 폴더를 소스로 연결하는 것.
- 소스 여러 개. 형식은 배열로 두되 최대 1개다(BACKLOG).
- 기존 프로젝트(소스 안의 `.doan/`)를 앱 안에서 Separate folder로 옮기는 것. 대화·seen 등 루트 기준 상태 이전과 캔버스 링크 재작성이 필요하다(BACKLOG).
- 소스 커밋 고정이나 동기화. 소스 폴더에 지금 체크아웃된 상태를 그대로 읽는다.
- 소스 저장소의 훅·MCP·설정을 실행하는 것.
