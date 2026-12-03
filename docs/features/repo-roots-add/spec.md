# repo-roots-add — spec

## 사용자

- **사람**: 첫 실행의 Project step이나 Add Projects에서 저장소 폴더를 고르거나 GitHub URL을 클론하면, 그 저장소 안 하위 폴더의 Doan 루트(`apps/web/.doan`, `apps/mobile/.doan`)가 한 번에 각각의 프로젝트로 등록된다.
- **에이전트**: 바뀌는 것이 없다. 가이드, 스킬, `doan check`, 소켓 형식은 그대로다. `doan ls`에 앱이 쓰는 플래그가 하나 생긴다(design 'CLI').

## 문제 (관찰한 사실)

- 한 저장소의 여러 Doan 루트는 #474(`e1d204a82`)부터 사이드바에서 각각의 프로젝트로 보인다(PRODUCT §5 item 1, ARCHITECTURE `git.rel`). 하지만 등록은 루트마다 그 폴더를 직접 골라야 한다.
- 고른 폴더를 읽는 `inspectPath`(`app/src/main/onboarding/projects.ts`)는 `doan ls --json`을 고른 폴더에서 돌린다. CLI의 `repo.Find`(`cli/internal/repo/find.go`)는 고른 폴더와 그 위로만 `.doan/config.json`을 찾고 아래는 보지 않는다. 그래서:
  - 루트에 `.doan`이 없는 저장소를 고르면 `uninitialized`가 되고, 하위 폴더의 루트를 무시한 채 고른 폴더를 새로 설정하는 패널(`doan init`)을 띄운다. Add project를 누르면 루트가 하나 더 생긴다.
  - 루트 `.doan`도 있는 저장소를 고르면 그 루트 하나만 등록된다.
  - GitHub URL을 클론하면 `registerClone`이 클론한 폴더에서 바로 `doan init`을 돌려, 하위 폴더의 루트는 등록되지 않고 루트 `.doan`이 새로 생긴다.
  - 저장소 여러 개를 담은 부모 폴더를 고르고 그중 하나를 고를 때도 같다(`candidate`가 `ls --repo <child>`만 본다).
- 위는 코드를 읽고 확인한 동작이다. 실제 앱에서 재현하지는 않았다(tasks의 runtime-test가 수정 전후를 본다).

## 완료 조건

1. 첫 실행 Project step과 Add Projects에서 로컬 폴더를 고르면, 고른 폴더가 가리키는 루트(고른 폴더나 그 위의 루트)와 그 루트 아래, 루트가 없으면 고른 폴더 아래에서 찾은 Doan 루트를 모두 등록한다(사용자 결정: 모두 자동 등록, 고른 폴더가 루트여도 아래 루트를 함께 등록).
2. 찾는 범위는 같은 Git 작업 트리 안이다. 자기 `.git`을 가진 하위 폴더(다른 저장소, submodule, 안에 둔 linked worktree), 점으로 시작하는 폴더, 심볼릭 링크, `node_modules`로는 내려가지 않는다. 고른 폴더가 Git 저장소 안에 있지 않거나 HOME이거나 그 위이면 찾지 않는다(HOME이나 그 위의 `.git`은 저장소로 치지 않는다, `storageReason`과 같은 규칙). 깊이와 방문 폴더 수에 상한이 있다(design 'CLI').
3. 고른 폴더에 루트가 없고 아래에서 루트를 하나 이상 찾았으면, 고른 폴더를 새로 설정하는 길은 없다(사용자 결정). Add Projects 화면은 찾은 루트 목록을 보여 주고 Add project 한 번으로 모두 등록한다. 아래에서도 찾지 못하면 지금처럼 설정 패널이 뜬다.
4. 이미 등록된 루트는 건너뛰고 나머지만 등록한다. 모두 이미 등록되어 있으면 지금의 "이미 등록된 추가"처럼 Home으로 간다.
5. 등록이 끝나면 Home으로 가고, composer와 사이드바 강조는 첫 루트(고른 폴더가 가리키는 루트, 없으면 찾은 루트 중 경로 순서로 첫째)를 가리킨다.
6. GitHub URL을 클론한 뒤 클론한 폴더에 루트가 없고 아래에서 루트를 찾으면, `doan init`을 돌리지 않고 찾은 루트를 모두 등록한다. 클론 화면에서 Keep out of Git을 골랐으면, 지금 규칙("Cloning with Keep out of Git into a repository whose Doan files are already committed applies the mode after the clone")을 찾은 루트마다 적용한다. 클론한 폴더에 루트가 있으면 그 루트와 아래 루트를 함께 등록한다.
7. 저장소 여러 개를 담은 부모 폴더에서 저장소 하나를 고르면, 그 저장소에도 1~4가 적용된다.
8. 찾은 루트 중 설정 파일이 깨진 루트도 등록되고, 사이드바에서 지금처럼 문제 상태(Config error 등)로 보인다.
9. 상한에 걸려 탐색이 잘렸어도 찾은 루트는 모두 등록한다. 잘렸고 하나도 찾지 못했으면 지금처럼 설정 패널이 뜬다(design '한계').
10. PRODUCT §5 item 0 Project step과 item 1 Add Projects("add one project at a time", "a folder holding several repositories asks for one")가 이 규칙을 적고, ARCHITECTURE 'The app's folders'가 아래 루트 탐색이 Go에 있다는 점과 `doan ls --below`를 적는다.

## 하지 않는 것

- 이미 등록된 프로젝트의 저장소에 나중에 생긴 루트를 자동으로 등록하기. 지금처럼 터미널 `doan work start`의 자동 등록(같은 프로젝트의 다른 worktree만)이나 Add Projects로 한다.
- GitHub URL이 이미 등록된 checkout과 맞을 때(`inspectUrl`) 그 checkout의 다른 루트를 더 찾기.
- Separate folder 모드 클론.
- 찾은 루트 중 일부만 골라 등록하기(사용자 결정: 모두 자동).
- 사이드바나 Project Settings에서 저장소 아래 루트를 찾는 기능.
