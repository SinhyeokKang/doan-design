# worktree-pull — 앱에서 워크트리를 원격에서 받는다

## 사용자

- **사람**: 에이전트에게 시키거나 터미널을 열지 않고 사이드바 프로젝트 메뉴의 Pull을 누른다. 그러면 지금 선택된 워크트리의 현재 브랜치가 원격 upstream에서 fast-forward로 받아진다. 동료가 push한 캔버스나 코드를 바로 볼 수 있다.
- **에이전트**: 바뀌는 것이 없다. 에이전트는 지금처럼 git을 직접 쓴다. CLI 명령이나 앱 제어 도구는 추가하지 않는다.

## 문제 (지금 관찰되는 것)

- PRODUCT §3 Out of scope 6은 Doan이 pull·fetch를 하지 않는다고 정한다. 앱 안에서 하는 Git 작업은 처음 실행·Add Projects의 clone과, 동의를 받은 `git init` 두 가지뿐이다.
- 그래서 원격의 새 캔버스를 보려면 사람이 터미널에서 `git pull`을 하거나, 에이전트 대화에 부탁해야 한다. 대화에 부탁하면 모델 사용량을 쓰고 턴이 끝나기를 기다려야 한다.

## 완료 조건

1. **메뉴 위치**: Git 프로젝트의 사이드바 프로젝트 메뉴(메뉴 버튼과 우클릭 메뉴)에 Pull 항목이 있다.
   - 대상은 그 프로젝트에서 지금 선택된 워크트리 하나다. Separate folder 프로젝트에서는 Doan 폴더 저장소가 대상이고, 연결된 소스 checkout은 대상이 아니다.
   - 레이블은 "Pull"이다. 쓸 수 있을 때 보조 줄에 upstream 이름(`origin/main`)을 보인다. Separate folder 프로젝트에서는 Doan 폴더를 받는다는 것도 보조 줄에 밝힌다.
   - 메뉴가 열린 동안 선택된 워크트리가 바뀌면 메뉴가 닫힌다(Mark all as read와 같다).
2. **받는 방식**: Pull은 두 단계로 돈다. 사람에게는 Pull 하나로 보인다.
   - 1단계: upstream의 원격에서 받는다(fetch). 시간 제한이 있고, 이 단계에서 끊겨도 워크트리는 바뀌지 않는다.
   - 2단계: 현재 브랜치를 받은 upstream으로 fast-forward만 한다(`merge --ff-only`). merge 커밋, rebase, 충돌 상태, autostash는 만들지 않는다.
3. **자격 증명과 저장소 코드**:
   - 사람의 기존 Git 자격 증명(전역 credential helper, SSH 설정)을 쓰고, 아무것도 묻지 않는다.
   - 저장소의 hooks와 fsmonitor는 돌지 않고, submodule은 따라 받지 않는다.
   - 저장소 로컬 설정(포함된 파일 포함)에 프로그램을 실행하는 키가 있으면 Pull은 git을 실행하지 않고 거절한다. 이유와 함께 터미널에서 직접 하라고 안내한다. git-lfs filter는 허용한다.
4. **진행 중 표시**: 누르면 즉시 진행 중 toast("Pulling <project> from origin/main…")가 뜬다. 결과 toast가 그 자리를 바꿔 채운다. 취소는 없다.
5. **결과 toast**: 문장에 프로젝트 이름이 들어간다.
   - 받음: 받은 커밋 수(1개와 N개는 다른 문장)와 upstream.
   - 이미 최신: 그렇다고 말한다.
   - 실패: 원인과 다음 행동. 원인은 upstream 없음, 갈라짐(fast-forward 불가), 커밋 안 된 변경이나 untracked 파일과 겹침, 원격 접근 실패(인증·네트워크·받는 도중 끊김), 원격 저장소 없음 또는 접근 권한 없음, 원격 브랜치 삭제, 시간 초과, git 작업이 남긴 lock 파일, git 없음, 실행 키가 있는 저장소 설정, 기타다.
   - 원격 접근 실패와 시간 초과 toast에만 Retry가 있다. Retry로 나온 결과에는 그 결과의 규칙대로만 붙는다. Retry를 눌렀을 때 쓸 수 없는 상태면 실행하지 않고 그 이유를 Retry 없는 toast로 보인다.
   - 1단계에서 실패하면 워크트리는 바뀌지 않는다. 원격 추적 ref와 FETCH_HEAD는 바뀔 수 있다.
6. **쓸 수 없을 때**: 다음 경우 Pull은 비활성이고, 보조 줄에 이유를 한 줄로 보인다.
   - 같은 Git 워크트리에 등록된 프로젝트 중 하나라도 에이전트가 작업 중이다. 이유는 두 가지로 나눠 보인다.
     - 일하는 중: 대화가 working이나 preparing 상태이거나, 터미널 `doan work`가 그 root를 가리킨다.
     - 답을 기다리는 중.
   - 현재 브랜치가 없다(detached HEAD).
   - 워크트리가 Missing이거나 아직 읽는 중이다.
   - Pull이 이미 진행 중이다. 이 워크트리면 이유 줄은 "Pulling…", 같은 저장소의 다른 워크트리면 "Another worktree of this repository is pulling."이다.
   - 페이지가 사이드바를 잠근 동안(Add Projects, Project Settings 쓰기 중 등)은 다른 항목처럼 비활성이다.
   - Not set up, Config error, unavailable source인 프로젝트는 Pull할 수 있다. 고친 커밋을 받아야 문제가 풀릴 수 있기 때문이다.
   - 메뉴를 연 뒤 상태가 바뀌면 누를 때 다시 확인한다. 거절되면 메뉴를 닫지 않고 그 이유를 보인다.
7. **커밋 안 된 변경**: 받는 파일과 겹치지 않아 git이 허용하면 그대로 받는다.
8. **받은 뒤**: 그 워크트리를 다시 읽는다. 사이드바, 캔버스 목록, 열린 캔버스, `.doan/config.json`이 바뀐 결과(새 source가 생겨 unavailable source가 되는 경우 포함)가 기존 규칙대로 보인다.
   - 받은 캔버스에는 지금 규칙대로 new 점이 붙지 않는다(git 작업 신호). 정렬은 Last edited를 따른다.
   - 보던 캔버스가 지워지거나 이름이 바뀌면 기존 규칙(unlisted 페이지)을 따른다.
   - 대화와 그 세션은 영향을 받지 않는다.
9. **네트워크**: Doan은 백그라운드에서 원격에 접속하지 않는다. 네트워크는 사람이 Pull을 누를 때만 쓴다.
10. **플랫폼**: macOS와 Windows에서 같게 동작한다. Windows에서 hooks가 막히는지는 CI windows job의 테스트로 확인한다.

## 범위 밖

- fetch만 하기, 뒤처진 커밋 수 미리 보기, 주기적 fetch.
- push, commit, 브랜치 만들기·바꾸기, merge·rebase, 충돌 해결, stash.
- 여러 워크트리를 한 번에 받기, 연결된 소스 checkout 받기.
- Overview 헤더나 worktree switch 메뉴에 Pull 두기.
- 에이전트용 CLI 명령이나 앱 제어 도구.
- 진행 중인 Pull 취소.
- Git이 아닌 프로젝트(worktree switch가 없는 프로젝트).
