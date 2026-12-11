# worktree-pull — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 범위 게이트 | PRODUCT §3 Out of scope 6(Git operations)에 세 번째 예외를 둔다. 사용자가 다시 확인했다 |
| 위치·대상 | 프로젝트 메뉴의 Pull, 선택된 워크트리 하나 |
| 방식 | fast-forward만 |
| 안전장치 | 에이전트 작업 중엔 막고, 커밋 안 된 변경은 git 판단에 맡긴다 |
| 뒤처짐 표시 | 없음. 누를 때만 네트워크 |

PRODUCT·ARCHITECTURE 변경(마지막 문서 task):
- PRODUCT §3 Out of scope 6: "Doan … does not pull, fetch …"를 고쳐 세 번째 예외로 둔다. 사람이 프로젝트 메뉴에서 고른 Pull은 선택된 워크트리의 현재 브랜치를 기존 자격 증명으로 upstream에서 fast-forward로만 받는다. "Doan runs no other git command"의 목록에 `git pull --ff-only`와 결과를 세는 읽기 명령을 더한다.
- PRODUCT §5 item 1: 프로젝트 메뉴 항목과 그 상태·알림.
- ARCHITECTURE: git 실행 환경(clone과 공유), 막힌 저장소 코드(hooks, fsmonitor, ext 프로토콜, submodule), 오류 분류.

## 영향 받는 구성 요소

앱만 바뀐다. CLI(Go), skill, 공유 schema, `runtime.json`, app socket은 바뀌지 않는다.

- **main / 새 모듈 `gitPull.ts`**(이름은 구현 때): git 위치와 환경은 `onboarding/clone.ts`의 것을 쓴다.
  - 위치: `locateGit`(macOS의 `/usr/bin/git` shim 처리 포함). Windows도 clone과 같은 탐색을 쓴다.
  - 환경: `cloneEnv`의 규칙(login shell PATH, `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`, `GCM_INTERACTIVE=never`, stdin 닫힘). clone 쪽 이름에 묶여 있으면 공용 이름으로 옮기되 동작은 바꾸지 않는다.
  - 인자(`pullArgs`): `-c core.hooksPath=<빈 경로> -c core.fsmonitor=false -c protocol.ext.allow=never pull --ff-only --no-rebase --no-recurse-submodules`. `<빈 경로>`는 macOS `/dev/null`, Windows는 clone이 쓰는 값과 같게 둔다(구현 때 `cloneArgs`와 맞춘다).
  - 실행: `git -C <worktree>`. 시간 제한 120초(상수, `/tdd`에서 고정)를 넘으면 프로세스 트리를 끝내고 `timed_out`. 끝낸 뒤 `.git/index.lock`이 남는지 확인하는 테스트를 둔다(git이 자체 정리하는지).
  - 결과 수: 실행 전후의 HEAD를 Doan이 이미 쓰는 직접 읽기로 읽는다(git 명령 없음). 바뀌었으면 `git rev-list --count <before>..<after>`로 센다. 이 읽기 명령도 Out of scope 6 예외 문장에 넣는다.
  - 동시 실행: 워크트리당 하나. 진행 중이면 다음 요청은 `busy`.
- **main / 막힘 판정**: Move to Trash의 "에이전트 작업 중" 판정(같은 root의 대화가 working, preparing, 답 대기 중이거나 터미널 `doan work`가 가리킴)을 root 단위로 쓴다. 지금은 canvas 단위이므로 root 단위 질의를 더한다. 누를 때 main이 다시 확인하고 거절한다.
- **main / upstream·브랜치 판정**: Doan은 Git 메타데이터를 직접 읽는다(`onboarding/gitConfig.ts`). HEAD가 브랜치를 가리키는지, `branch.<name>.remote`·`branch.<name>.merge`가 있는지 판정한다. 메뉴를 그릴 때 쓰고, 네트워크는 쓰지 않는다.
- **ipc / preload**: `pull(root)` 요청 하나와 결과 타입. 진행 중 상태는 요청한 창이 들고 있고, 다른 창의 메뉴는 main의 `busy` 거절로 막힌다.
- **renderer**:
  - 프로젝트 메뉴(`ShellSidebar.tsx`, Overview 메뉴; `sidebarRowActions.ts`의 Mark all as read처럼 상태와 이유 줄을 계산하는 순수 함수 옆)에 Pull 항목을 둔다.
  - 진행 중에는 항목이 "Pulling…"으로 비활성이다.
  - 결과 알림은 기존 toast(`agentSignIn.ts`가 쓰는 앱 toast)로 보인다.
  - 문구는 clarify preset을 읽은 뒤 draft에서 정한다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. `pullArgs(platform)` → string[]: 위 인자. 옵션이 URL·경로로 해석되지 않는다(경로는 `-C`로만).
2. `pullFailure(exitCode, stderr, timedOut)` → 오류 코드(`no_upstream`, `diverged`, `local_changes`, `repository_unreachable`, `timed_out`, `git_missing`, `pull_failed`). clone의 분류(`ACCESS` 패턴)와 같은 방식으로, git이 실제로 내는 문장(영어 로캘 고정, `LC_ALL=C`)을 fixture로 둔다.
3. `pullAvailability({ isGit, branch, upstream, agentWorking, inFlight })` → `{ enabled: true } | { enabled: false, reason }`. 이유 우선순위를 고정한다.
4. `pullOutcome(before, after, count, upstream)` → 알림 문구 데이터(받음 N개, 이미 최신).
5. `upstreamOf(gitConfig, headRef)`: 브랜치와 upstream 이름(`origin/main`), 없으면 null.

## 형식 변경

없다. 공유 JSON Schema, `v`, fixture가 바뀌지 않는다. IPC에 요청 하나가 늘어난다(앱 내부 계약).

## 규약·결정 영향

- ARCHITECTURE §1 'Conventions', `doan check` 규칙, 서빙 범위·sandbox iframe, GitHub token 예외: 영향 없음.
- **git 명령(PRODUCT §3 Out of scope 6)**: 바뀐다. 보존하는 것: 사람이 누를 때만 실행, fast-forward만, 기존 자격 증명만(새 토큰·저장 없음), 저장소 코드 실행 없음(hooks, fsmonitor, ext 프로토콜, submodule 차단). commit, branch, push, fetch 단독, remote 추가는 여전히 하지 않는다.
- Out of scope 5(Server): Doan은 사람의 Git 원격에 접속할 뿐이며 업로드·호스팅이 없다. 백그라운드 접속도 없다.

## 위험과 처리

- **저장소 코드 실행**: `git pull`은 `post-merge`·`post-checkout` hook과 fsmonitor를 돌릴 수 있다. 저장소 설정(`core.hooksPath` 포함)을 `-c`로 덮어 막는다. clone과 같은 규칙이다. LFS 같은 사용자 전역 filter는 사람의 설정이므로 막지 않는다.
- **에이전트와 동시 편집**: 작업 중엔 막는다. 막힘 판정과 실제 실행 사이에 대화가 시작되는 짧은 틈은 남는다(한계). 이때 git은 지금처럼 겹치는 변경을 거절하거나, 에이전트가 이후 바뀐 파일을 다시 읽는다.
- **멈춘 원격**: 시간 제한 120초. 자격 증명 프롬프트는 막혀 있으므로 기다리지 않고 실패한다.
- **열린 캔버스**: 받은 파일은 기존 감시가 다시 읽는다. 사람이 보던 frame은 기존 reload 규칙을 따른다.

## 관련 postmortem

- 2026-11-15 "A repository's Claude settings ran its hooks and MCP servers outside Doan's fence": 저장소 설정이 Doan이 띄운 프로세스에서 코드를 돌리는 경로를 막는다. `pull`의 hooks·fsmonitor를 `-c`로 막고, 테스트로 고정한다.
- 2026-12-01 "Linked source state stayed stale after Git config edits or repairs": upstream 판정은 메뉴를 열 때마다 Git config를 새로 읽는다.
- 2026-10-25 "Bounded git registration reads repeated unbounded path scans": 판정 읽기는 기존의 bounded 읽기를 쓴다.
- 2026-11-14 clone 취소 화면 항목: 실패가 어느 화면에 떨어지는지 정한다. 이 기능은 toast 하나로 결과를 보인다.

## PoC 의존

없음. clone이 같은 git 위치·환경으로 macOS·Windows에서 돈다(Windows F-RUN-3 확인). 시간 초과 뒤 lock 파일 처리는 tasks의 테스트에서 확인한다.

## 디자인 draft

`/design-draft worktree-pull`: `.doan/canvases/00-upcoming/worktree-pull.html`(canvas id `worktree-pull`). frame: 프로젝트 메뉴의 Pull(쓸 수 있음, 이유 줄별 비활성, 진행 중), 결과 toast(받음, 이미 최신, 실패 원인별). 구현 뒤 `01-shell/`로 옮긴다.
