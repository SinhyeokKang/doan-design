# worktree-pull — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 범위 게이트 | PRODUCT §3 Out of scope 6(Git operations)에 세 번째 예외를 둔다. 사용자가 다시 확인했다 |
| 위치와 대상 | 사이드바 프로젝트 메뉴(버튼, 우클릭)의 Pull. 대상은 선택된 워크트리 하나 |
| 받는 방식 | fast-forward만 |
| 안전장치 | 에이전트가 작업 중이면 막는다. 커밋 안 된 변경은 git의 판단에 맡긴다 |
| 뒤처짐 표시 | 없음. 네트워크는 누를 때만 쓴다 |
| 저장소 로컬 설정에 실행 키가 있을 때 | Pull을 거절한다. git-lfs filter만 허용한다 |
| 중간에 끊기는 경우 | fetch와 `merge --ff-only`로 나눈다. 시간 제한은 fetch에만 건다 |
| new 표시 | 지금 규칙을 유지한다(git 작업으로 들어온 캔버스는 new가 아니다) |
| 리뷰의 나머지 지적 | 추천대로 반영한다. CI windows job 테스트 목록 추가(build 설정 변경)도 포함한다 |

PRODUCT·ARCHITECTURE 변경(마지막 문서 task):
- **PRODUCT §3 Out of scope 6**: "Doan … does not pull, fetch …"를 세 번째 예외로 고친다.
  - 예외의 내용: 사람이 사이드바 프로젝트 메뉴에서 Pull을 고르면, 선택된 워크트리의 현재 브랜치를 기존 자격 증명으로 upstream에서 받아 fast-forward한다.
  - "Doan runs no other git command" 목록에 Pull이 쓰는 명령을 더한다: `fetch`, `merge --ff-only`, `rev-parse`, `rev-list --count`.
  - 실행 키가 있는 저장소 설정에서는 Pull을 거절한다는 것도 적는다.
- **PRODUCT §5 item 1**: 프로젝트 메뉴의 Pull 항목, 그 상태와 toast.
- **ARCHITECTURE**:
  - git 실행 환경(clone과 공유)
  - 막는 저장소 코드: hooks, fsmonitor, ext 프로토콜, submodule, 실행 키 검사
  - 두 단계와 시간 제한
  - 오류 분류
  - 판정과 동시 실행의 단위인 Git 워크트리

## 영향 받는 구성 요소

앱과 CI 설정만 바뀐다. CLI(Go), skill, 공유 schema, `runtime.json`, app socket은 바뀌지 않는다.

### main / 새 모듈 `onboarding/gitPull.ts`

- **git 위치와 환경**: `onboarding/clone.ts`의 `locateGit`과 `cloneEnv` 규칙을 쓴다.
  - 규칙 내용: login shell PATH, `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`, `GCM_INTERACTIVE=never`, stdin을 닫는다.
  - pull에는 `launchEnv`를 펼친 뒤 `LC_ALL=C`를 더해 오류 문장을 영어로 고정한다.
  - clone 쪽 이름에 묶여 있으면 공용 이름으로 옮긴다. clone의 동작은 바꾸지 않는다. clone에 `LC_ALL=C`가 없는 점은 기록만 한다(범위 밖).
- **공통 인자**: 모든 git 호출 앞에 `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.ext.allow=never`를 붙인다. `cloneArgs`와 같은 값이며, Windows에서도 같다. Windows에서 실제로 hooks가 막히는지는 CI windows job 테스트로 확인한다.
- **실행 키 검사**: git을 실행하기 전에 Doan 파서로 로컬 설정을 읽는다.
  - 읽는 범위: `<common dir>/config`, per-worktree `config.worktree`, 그 `include`·`includeIf` 대상.
  - 프로그램을 실행하는 키가 있으면 `repository_config`로 거절한다. 거절할 키는 다음과 같다:
    - `core.sshCommand`, `core.gitProxy`, `core.askPass`
    - `credential.helper`·`credential.*.helper` 중 `!`로 시작하거나 경로가 든 값
    - `remote.*.uploadpack`, `remote.*.receivepack`
    - `filter.*.clean`·`smudge`·`process` 중 `git-lfs`로 시작하지 않는 값
    - `gpg.program`, `gpg.*.program`
  - 이 목록은 git 문서에서 프로그램을 가리키는 키를 확인해 `/tdd`에서 고정한다.
  - include 대상을 읽지 못하면 거절한다.
  - 선례: eval의 `eval/lib/context.ts`가 에이전트가 쓴 `.git/config`의 filter와 fsmonitor를 믿지 않는다(postmortem 2026-10-25, 2026-12-06 재발).
- **단계**:
  1. `rev-parse --verify -q HEAD`로 실행 전 커밋을 읽는다. unborn 브랜치면 빈 값이다.
  2. upstream 브랜치 하나만 받는다: `rev-parse --abbrev-ref --symbolic-full-name @{upstream}`로 remote와 브랜치를 읽고(실패하면 `no_upstream`), `fetch --no-recurse-submodules <remote> <branch>`를 돌린다. refspec 없는 fetch는 원격 브랜치가 지워져도 성공하고, 그 뒤 merge가 "이미 최신"으로 끝나 사실과 다르게 알리기 때문이다. 120초 제한이 있다. 상수는 주입할 수 있게 해서 테스트가 실제로 기다리지 않게 한다. 넘으면 프로세스 트리를 끝내고 `timed_out`이다.
  3. `merge --ff-only --no-autostash @{upstream}`. 시간 제한이 없다.
  4. 다시 `rev-parse`로 실행 뒤 커밋을 읽는다. 달라졌으면 `rev-list --count <before>..HEAD`로 센다. before가 비었으면 `rev-list --count HEAD`로 센다.
- **동시 실행**: Git common dir 단위로 하나만 돈다. 같은 저장소의 linked worktree들은 원격 추적 ref를 공유하기 때문이다. 진행 중이면 다음 요청은 `busy`다.
- **앱 종료**: 1단계 중이면 프로세스 트리를 끝낸다. 워크트리는 그대로다. 3단계 중이면 끝날 때까지 기다린다. 짧기 때문이다.
- **lock 파일**: `index.lock … File exists`는 `locked`로 분류한다. linked worktree의 lock은 `.git/worktrees/<n>/index.lock`에 있다.

### main / 판정

- **막힘**: Git 워크트리 top 단위로 판정한다. 그 워크트리 안에 등록된 root마다 아래 기존 신호를 묶는다. 하나라도 걸리면 막힌다.
  - `ConversationService.pendingRoots()`
  - `list(root)`의 working과 `phase !== "ended"`
  - root가 같은 `workItems`
  - `projectRemovalBusy`, `cliRemove`와 같은 root 단위 판정이다. 캔버스 없는 프로젝트 대화도 포함한다(`canvasTrash`와 다르다).
- **이유 구분**: 작업 중과 답 대기 중을 구분해 돌려준다.
- **브랜치**: detached 여부는 renderer가 이미 가진 `ls`의 `git.branch`·`detached`(`cli/internal/repo/git.go`)로 판정한다.
- **upstream**: 사전 판정하지 않는다. git의 "no tracking information"을 `no_upstream`으로 분류한다.
- **보조 줄의 upstream 이름**: Pull을 누를 때 main이 돌려준다. 메뉴를 그릴 때 IPC 조회를 하지 않기 위해서다. 그래서 보조 줄은 처음에 비어 있다. 한 번 받은 뒤의 이름은 이 실행 동안 기억한다.
  - 메뉴를 열 때 보이게 하려면 목록을 읽을 때 함께 읽어야 한다. 이건 구현 때 비용을 보고 정한다. 정하지 못하면 처음 보조 줄은 비워 둔다.

### ipc / preload

- `pull(root)` 요청 하나와 결과 타입(`pulled` + count + upstream, `upToDate`, 실패 코드)을 둔다.
- 창은 main 하나다. 진행 중 상태는 main이 갖고, 메뉴가 그것을 읽는다.

### renderer

- `sidebarRowActions.ts`: Mark all as read 옆에 Pull의 상태와 이유 줄을 계산하는 순수 함수를 둔다.
- `ShellSidebar.tsx`: 프로젝트 메뉴(버튼과 우클릭)에 항목을 둔다. 위치는 Mark all as read 다음이다(draft에서 확정).
- toast는 App의 `toast.show`(`toastState.ts`)를 쓴다.
  - 진행 중은 busy toast다. 타이머가 멈추고, 결과 toast가 같은 자리를 바꿔 채운다.
  - Retry는 기존 toast action 패턴을 쓴다.

### CI

- `.github/workflows/ci.yml` windows job의 vitest 목록에 `gitPull.test.ts`를 추가한다.
- 이 테스트는 Windows의 hooks 경로, 실행 키 거절, 프로세스 트리 종료를 확인한다.
- build 설정 변경이며 사용자가 승인했다.

## draft 리뷰에서 정한 것

- Retry는 `repository_unreachable`과 `timed_out` toast에만 있다. `remote_missing`·`upstream_gone`은 Retry로 풀리지 않으므로 없다. Retry로 나온 결과 toast(받음·이미 최신·다른 실패)에는 그 결과의 규칙대로만 Retry가 붙는다. 기존 `toast.retry`는 결과 문구에 Retry를 다시 붙이므로, 이 동작과 action 없는 busy toast는 새로 만드는 것(not in code)이다.
- Retry를 눌렀을 때 쓸 수 없는 상태(작업 중, 답 대기, Missing, 진행 중, detached, 읽는 중)면 실행하지 않고, 같은 이유를 Retry 없는 toast로 보인다.
- 진행 중 이유: 이 워크트리를 받는 중이면 "Pulling…", 같은 저장소의 다른 워크트리를 받는 중이면 따로 적는다("Another worktree of this repository is pulling.").
- 보조 줄의 upstream 이름은 한 줄 말줄임이고, 전체 이름은 접근 설명에 남는다.
- 누른 뒤 메뉴가 닫히고 focus는 메뉴 버튼으로 돌아간다.
- 한계: 워크트리가 여러 개인 프로젝트에서 toast는 워크트리를 밝히지 않는다(프로젝트 이름만).

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. `gitArgs(step, before?)`: 공통 `-c`와 각 단계의 인자. 경로는 `-C`로만 넘긴다.
2. `unsafeRepoConfig(entries)`: 실행 키 목록. git-lfs filter는 허용한다.
3. `pullFailure(step, exitCode, stderr, timedOut)`: 오류 코드로 분류한다.
   - 코드: `no_upstream`, `diverged`, `local_changes`(untracked 포함), `repository_unreachable`(인증·네트워크·받는 도중 끊김), `remote_missing`(원격 저장소가 없거나 접근 권한이 없음), `upstream_gone`(원격 브랜치 삭제), `timed_out`, `locked`(lock 파일의 실제 경로 포함), `git_missing`, `repository_config`(거절한 키 이름 포함), `pull_failed`.
   - fixture는 실제 git stderr(`LC_ALL=C`)로 만든다.
4. `pullAvailability({ isGit, detached, rootState, agentState, inFlight, locked })`: `{ enabled, reason? }`. 이유의 우선순위를 고정한다.
5. `pullToast(projectName, outcome)`: 문구 데이터와 Retry 여부. 1개와 N개는 다른 문장이다.

## 형식 변경

없다. 공유 JSON Schema, `v`, fixture는 바뀌지 않는다. IPC에 요청 하나가 늘어난다(앱 내부 계약).

## 규약과 결정에 미치는 영향

- ARCHITECTURE §1 'Conventions', `doan check` 규칙, 서빙 범위, sandbox iframe, GitHub token 예외에는 영향이 없다.
- **git 명령(PRODUCT §3 Out of scope 6)**: 바뀐다. 다음은 그대로 지킨다.
  - 사람이 누를 때만 실행한다.
  - fast-forward만 한다.
  - 기존 자격 증명만 쓴다. 새 토큰을 만들거나 저장하지 않는다.
  - 저장소 코드를 실행하지 않는다. hooks, fsmonitor, ext 프로토콜, submodule을 막고, 실행 키가 있으면 거절한다.
  - commit, branch, push, 사람이 따로 고르는 fetch, remote 추가는 여전히 하지 않는다.
- **new 판정(ARCHITECTURE §7 'Verdicts')**: 바뀌지 않는다. pull은 FETCH_HEAD와 ORIG_HEAD를 바꾸므로, 받은 캔버스는 new가 아니다.
- **Out of scope 5(Server)**: 사람의 Git 원격에 접속할 뿐이다. 업로드나 호스팅은 없고, 백그라운드 접속도 없다.

## 위험과 처리

- **저장소 코드 실행**: `-c`로 hooks·fsmonitor·ext를 막고, 실행 키가 있으면 거절한다. 사람의 전역 설정(전역 credential helper, LFS, SSH 설정)은 사람의 것이므로 막지 않는다.
- **에이전트와 동시 편집**: 작업 중에는 막는다. 판정과 실행 사이의 짧은 틈은 한계로 남는다.
- **중간에 끊김**: 시간 제한은 fetch에만 걸려 있다. merge 중에 앱이 꺼지는 경우는 기다린다. OS가 강제로 끝내면 lock이 남을 수 있고, 다음 Pull에서 `locked`로 안내한다.
- **fetch 뒤 백그라운드 `gc --auto`**: git이 분리해서 돌릴 수 있다. 한계로 둔다.
- **reftable 저장소**: Doan이 브랜치를 읽지 못해 detached로 본다. 한계로 둔다.
- **실제 자격 증명 경로**: credential helper, SSH, LFS는 runtime test(로컬 원격)로 검증되지 않는다. 한계로 둔다.

## 관련 postmortem

- 2026-10-25 "Eval inspection executed repository-configured helpers"와 그 2026-12-06 재발: 에이전트가 쓸 수 있는 `.git/config`의 실행 키를 믿지 않는다. 실행 키 검사와 테스트의 근거다.
- 2026-11-15 "A repository's Claude settings ran its hooks and MCP servers outside Doan's fence": 저장소 설정이 Doan이 띄운 프로세스에서 코드를 돌리는 경로를 막는다.
- 2026-12-01 "Linked source state stayed stale after Git config edits or repairs": 설정은 누를 때마다 새로 읽는다.
- 2026-10-25 "Bounded git registration reads repeated unbounded path scans": 판정을 위한 읽기는 기존의 bounded 읽기를 쓴다.

## PoC 의존

없다. 근거는 두 가지다.
- 리뷰에서 git 2.54로 확인했다. `--ff-only`가 `pull.rebase`·`pull.ff` 설정보다 우선하고, macOS에서 `post-merge` hook이 막힌다. 반면 `remote.*.uploadpack`은 실행됐고, 그래서 실행 키를 검사한다.
- clone은 같은 위치와 환경으로 macOS와 Windows에서 돈다.

## 디자인 draft

사용자가 확정했다(draft 커밋 `ad5caad23`). 구현은 이 draft를 따르고 `/design-sync`로 맞춘다.


`/design-draft worktree-pull`로 그린다. 파일은 `.doan/canvases/00-upcoming/worktree-pull.html`(canvas id `worktree-pull`)이고, 구현 뒤 `01-shell/`로 옮긴다. frame은 다음과 같다.
- **메뉴**:
  - 쓸 수 있음(보조 줄에 upstream 또는 Doan folder)
  - 이유 줄별 비활성(한 frame에 나란히)
  - 진행 중
  - 누를 때의 거절
- **toast**:
  - 진행 중
  - 받음(1개, N개)
  - 이미 최신
  - 실패 원인별(Retry 포함)
- **받은 뒤 사이드바**
