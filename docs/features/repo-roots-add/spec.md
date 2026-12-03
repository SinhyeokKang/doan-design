# repo-roots-add — spec

## 사용자

- **사람**: 첫 실행의 Project step이나 Add Projects에서 저장소 폴더를 고르거나 GitHub URL을 클론하면, 그 저장소 안 하위 폴더의 Doan 루트(`apps/web/.doan`, `apps/mobile/.doan`)가 한 번에 각각의 프로젝트로 등록된다.
- **에이전트**: 터미널 온보딩(`doan onboarding project inspect/select/clone`)이 같은 코드를 쓰므로 사람과 같은 규칙을 따른다. inspection 응답의 후보가 등록될 루트 목록(`roots`)을 담고, select가 그 루트를 모두 등록한다(design '형식'). 가이드, 스킬 스텁, `doan check`는 그대로다. `doan ls`에 앱만 쓰는 숨은 플래그가 하나 생긴다(design 'CLI').

## 문제 (관찰한 사실)

- 한 저장소의 여러 Doan 루트는 #474(`e1d204a82`)부터 사이드바에서 각각의 프로젝트로 보인다(PRODUCT §5 item 1, ARCHITECTURE `git.rel`). 하지만 등록은 루트마다 그 폴더를 직접 골라야 한다.
- 고른 폴더를 읽는 `inspectFolder`(`app/src/main/onboarding/projects.ts`, `inspectPath`가 부른다)는 `doan ls --json`을 고른 폴더에서 돌린다. CLI의 `repo.Find`(`cli/internal/repo/find.go`)는 고른 폴더와 그 위로만 `.doan/config.json`을 찾고 아래는 보지 않는다. 그래서:
  - 루트에 `.doan`이 없는 저장소를 고르면 `uninitialized`가 되고, 하위 폴더의 루트를 무시한 채 고른 폴더를 새로 설정하는 패널(`doan init`)을 띄운다. Add project를 누르면 루트가 하나 더 생긴다.
  - 루트 `.doan`도 있는 저장소를 고르면 그 루트 하나만 등록된다.
  - GitHub URL을 클론하면 `registerClone`이 클론한 폴더에서 바로 `doan init`을 돌려, 하위 폴더의 루트는 등록되지 않고 루트 `.doan`이 새로 생긴다.
  - 저장소 여러 개를 담은 부모 폴더를 고르고 그중 하나를 고를 때도 같다(`candidate`가 `ls --repo <child>`만 본다).
- 위는 코드를 읽고 확인한 동작이다. 실제 앱에서 재현하지는 않았다(tasks의 runtime-test가 수정 전후를 본다).

## 완료 조건

1. 첫 실행 Project step과 Add Projects에서 로컬 폴더를 고르면, 고른 폴더가 가리키는 루트(고른 폴더나 그 위의 루트)와 그 루트 아래, 루트가 없으면 고른 폴더 아래에서 찾은 Doan 루트를 모두 등록한다(사용자 결정: 모두 자동 등록, 고른 폴더가 루트여도 아래 루트를 함께 등록). 고른 폴더의 루트 설정이 깨져 있어도 아래 루트를 찾는다.
2. 찾는 범위는 같은 Git 작업 트리 안이다. 자기 `.git` 항목(파일이든 폴더든)을 가진 하위 폴더(다른 저장소, submodule, 안에 둔 linked worktree), 점으로 시작하는 폴더, 심볼릭 링크, `node_modules`로는 내려가지 않는다. 고른 폴더가 Git 저장소 안에 있지 않거나 Git 정보를 읽을 수 없거나, HOME이거나 그 위이면 찾지 않는다(HOME이나 그 위의 `.git`은 저장소로 치지 않는다, `repo.AtOrAboveHome`과 같은 규칙). 깊이, 방문 폴더 수, 찾은 루트 수, 걸린 시간에 상한이 있고, 그 값은 tasks 2의 PoC가 정해 design 'CLI'에 적는다.
3. 고른 폴더에 루트가 없고 아래에서 루트를 하나 이상 찾았으면, 고른 폴더를 새로 설정하는 길은 없다(사용자 결정). 아래에서도 찾지 못하면 지금처럼 설정 패널이 뜬다.
4. Add Projects는 찾은 루트를 모두(이미 등록된 루트 포함) 프로젝트 이름과 저장소 안 경로로 보여 주고, 이미 등록된 루트와 설정이 깨진 루트를 표시한 뒤 Add project를 기다린다. Add project 한 번으로 화면에 보인 루트 중 아직 등록되지 않은 루트를 모두 등록한다(사용자 결정: 모두 보이고 표시). 이름이 같은 두 루트는 경로로 구분된다.
5. 첫 실행 Project step은 지금처럼 목록 없이 바로 등록하고(설정이 있는 루트는 고를 것이 없다), Ready 화면이 등록한 루트를 모두 나열한다(사용자 결정). Ready 화면에는 Choose another folder와 그 아래 안내 줄이 없다(루트가 하나여도, 사용자 결정).
6. 찾은 루트가 모두 이미 등록되어 있으면 지금의 "이미 등록된 추가"처럼 Home으로 간다.
7. 등록이 끝나면 Home으로 가고(첫 실행은 Ready 화면을 거친다), composer와 사이드바 강조는 대표 루트를 가리킨다. 대표 루트는 고른 폴더가 가리키는 루트이고, 없거나 설정이 깨졌으면 찾은 루트 중 경로 순서로 첫 정상 루트다.
8. 등록 중에는 몇 개를 등록하는지 보이고 페이지가 잠긴다(취소 없음, 대표 루트 외에는 저장만 하므로 짧다). 하나라도 저장에 실패하면 실패한 루트를 이름으로 말하는 오류와 Retry가 보이고, Retry는 남은 루트만 등록한다. 앞서 등록된 루트는 남는다.
9. GitHub URL을 클론한 뒤 클론한 폴더 아래(클론한 폴더 자신 포함)에서 루트를 찾으면 `doan init`을 돌리지 않고 찾은 루트를 모두 등록하고, 등록한 루트를 나열한다. 이미 설정이 있는 저장소는 커밋된 설정을 따른다: 클론 화면의 Doan files 선택(Keep out of Git 포함)은 루트가 하나도 없어 `doan init`을 돌릴 때만 쓰고, 화면 문구가 이를 말한다. 모드를 바꾸려면 Project Settings에서 바꾼다(사용자 결정, PRODUCT 규칙 변경).
10. 저장소 여러 개를 담은 부모 폴더를 고르면 목록은 지금처럼 저장소 이름으로 행을 보인다. 저장소 하나를 고르면 그때 아래 루트를 찾고 1~8이 적용된다(사용자 결정).
11. 찾은 루트 중 설정 파일이 깨진 루트도 등록되고, 사이드바에서 지금처럼 문제 상태(Config error 등)로 보인다. 깨진 루트 때문에 추가 전체가 실패하지 않는다(사용자 결정).
12. 상한이나 읽지 못한 폴더 때문에 탐색이 잘렸으면, 찾은 루트 목록과(찾지 못해 뜨는) 설정 패널에 "아래 폴더를 다 보지 못했다"는 한 줄이 보인다. 찾은 루트는 그래도 모두 등록하고, 하나도 못 찾았으면 설정은 그대로 할 수 있다(사용자 결정).
13. 에이전트 온보딩(`doan onboarding project inspect/select/clone`)도 1~12와 같은 루트를 등록한다.
14. PRODUCT §5 item 0 Project step·'Doan files'(클론 모드 규칙)와 item 1 Add Projects("add one project at a time", "a folder holding several repositories asks for one")가 이 규칙을 적고, ARCHITECTURE 'The app's folders'가 아래 루트 탐색이 Go에 있다는 점과 `doan ls --below`를, §12가 `ls` 결과와 error의 새 필드를, app-socket 설명이 inspection의 `roots`를 적는다.

## 하지 않는 것

- 이미 등록된 프로젝트의 저장소에 나중에 생긴 루트를 자동으로 등록하기. 지금처럼 터미널 `doan work start`의 자동 등록(같은 프로젝트의 다른 worktree만)이나 Add Projects로 한다.
- GitHub URL이 이미 등록된 checkout과 맞을 때(`inspectUrl`) 그 checkout의 다른 루트를 더 찾기.
- Separate folder 모드 클론.
- 찾은 루트 중 일부만 골라 등록하기(사용자 결정: 모두 자동). select가 화면에 보인 루트를 넘기므로 나중에 고를 수 있게 되어도 요청 모양은 바뀌지 않는다.
- Git 저장소 밖 폴더 아래의 루트 찾기. Git 밖에도 루트를 둘 수 있지만, 경계가 없어 찾지 않는다.
- 사이드바나 Project Settings에서 저장소 아래 루트를 찾는 기능.
