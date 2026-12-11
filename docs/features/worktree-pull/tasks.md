# worktree-pull — tasks

순서는 순수 함수, main 셸, renderer, 실제 앱 확인, 문서 순이다. 공유 schema는 바꾸지 않는다. UI를 구현하기 전에 `/design-draft worktree-pull`로 draft를 확정한다.

## 커밋 1 — 순수 함수 (`test:` 뒤 `feat:`)

1. `gitArgs`
   - 모든 단계에 공통 `-c` 세 개가 붙는다. 값은 `cloneArgs`와 같은 `core.hooksPath=/dev/null`이고, 모든 플랫폼에서 같다.
   - 단계별 인자: `fetch --no-recurse-submodules`, `merge --ff-only --no-autostash @{upstream}`, `rev-parse --verify -q HEAD`, `rev-list --count`(before가 없는 경우 포함).
   - Verify: `npm --prefix app test` (`app/src/main/onboarding/gitPull.test.ts`)
2. `unsafeRepoConfig`
   - 키 목록의 각 항목은 거절한다.
   - `credential.helper`는 helper 이름이면 허용하고, `!`나 경로면 거절한다.
   - git-lfs filter는 허용한다.
   - include와 includeIf 대상도 검사하고, 그 대상을 읽지 못하면 거절한다.
   - `config.worktree`와 commondir(`.git` 파일로 된 워크트리)도 다룬다.
   - Verify: `npm --prefix app test`
3. `pullFailure`: 실제 git stderr fixture(`LC_ALL=C`)로 분류를 확인한다.
   - fixture 목록:
     - no tracking information
     - 갈라짐
     - 겹치는 변경과 겹치는 untracked
     - 인증 실패
     - 원격 없음 또는 이름이 바뀜(`does not appear to be a git repository`)
     - 원격 브랜치 삭제(`couldn't find remote ref`)
     - 받는 도중 끊김(`early EOF`, `remote end hung up`)
     - `index.lock` File exists
     - 시간 초과
   - Verify: `npm --prefix app test`
4. `pullAvailability`
   - 비활성 이유: Git 아님, detached, Missing, 읽는 중, 작업 중, 답 대기 중, 진행 중, 사이드바 잠금.
   - 허용: Not set up, Config error, unavailable source.
   - 이유의 우선순위를 고정한다.
   - Verify: `npm --prefix app test`
5. `pullToast`
   - 진행 중, 받음 1개와 N개, 이미 최신, 실패 코드별 문구를 만든다. 문구에 프로젝트 이름을 넣는다.
   - Retry는 `repository_unreachable`과 `timed_out`에만 붙는다.
   - `busy`, 작업 중 거절, Missing 거절 문구도 만든다.
   - Verify: `npm --prefix app test`

## 커밋 2 — main 셸과 CI (`feat:`, `ci:`)

6. git 실행
   - 공용 위치와 환경에 `LC_ALL=C`를 더한다.
   - 실행 키 검사를 git 실행보다 먼저 한다.
   - 네 단계를 실행한다.
   - fetch 단계에만 120초 시간 제한을 둔다. 제한 값은 주입한다.
   - Git common dir 단위로 한 번에 하나만 실행한다.
   - 앱 종료 처리: fetch 중이면 끝내고, merge 중이면 기다린다.
   - Verify: `npm --prefix app test`. `gitPull.test.ts`에서 `clone.test.ts`처럼 `mkdtemp`, `execFileSync("git")`, 로컬 bare 원격으로 실제 git을 돌려 아래를 확인한다.
     - 받음, 이미 최신, 갈라짐, 겹치는 변경과 untracked, upstream 없음, unborn 브랜치
     - `git worktree add`로 만든 워크트리
     - hook이 돌지 않음: 로컬 `core.hooksPath`를 추적되는 폴더로 둔 상태(husky 방식)에서 `post-merge`와 `post-checkout`이 파일을 만들지 않는다.
     - `remote.origin.uploadpack`이 있으면 거절하고, git을 실행하지 않는다.
     - `pull.rebase=true`와 `merge.autoStash=true` 설정에서도 fast-forward만 한다.
     - fetch 시간 초과 뒤 워크트리와 HEAD가 그대로다.
     - 두 요청이 동시에 오면 하나는 `busy`다.
7. Git 워크트리 단위 막힘 판정
   - 기존 `pendingRoots`, `list`, `workItems`를 묶는다.
   - 작업 중과 답 대기 중을 구분한다.
   - 누를 때 다시 확인한다.
   - IPC `pull(root)`와 preload를 더한다.
   - Verify: `npm --prefix app test`, `npm --prefix app run typecheck`
8. CI: `.github/workflows/ci.yml` windows job의 vitest 목록에 `gitPull.test.ts`를 넣는다.
   - Verify: PR의 `windows` job에서 `gitPull.test.ts`가 통과한다.

## 커밋 3 — renderer (`feat:`)

9. 사이드바 프로젝트 메뉴(버튼과 우클릭)
   - Pull 항목: 보조 줄에 upstream·Doan folder·이유를 보이고, `aria-describedby`로 연결한다.
   - 누를 때 거절되면 메뉴를 닫지 않고 이유를 보인다.
   - 선택된 워크트리가 바뀌면 메뉴를 닫는다.
   - 진행 중 busy toast를 결과 toast로 바꾸고, Retry를 붙인다.
   - 문구는 draft에 있는 그대로 쓴다.
   - Verify: `npm --prefix app test`(메뉴 상태와 toast 테스트), `npm --prefix app run lint`
10. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서의 측정값이 일치한다.

## 실제 앱 확인

11. `/runtime-test`
    - 준비
      - isolated userData, 임시 HOME, fake SHELL을 쓴다. `beginRealStateWindow`/`compare()`도 쓴다.
      - `isolatedEnv`의 PATH가 `/usr/bin:/bin`이라 git shim이 Command Line Tools에 의존한다. 이 점을 보고서에 적는다.
      - 공백과 한글이 든 경로에 임시 저장소와 로컬 bare 원격을 만들고, 이를 프로젝트로 추가한다.
    - 확인
      - 원격에 캔버스 커밋을 push한 뒤 메뉴의 Pull을 누른다. 진행 중 toast, 결과 toast, 사이드바의 새 캔버스(new 점 없음)를 확인한다.
      - 갈라진 경우: 실패 toast가 뜨고 워크트리가 그대로다.
      - 대화가 working일 때: 항목이 비활성이고 이유가 보인다.
      - 보던 캔버스를 지우는 커밋을 받았을 때 그 화면.
      - prototype window에서 재생하던 캔버스가 바뀌었을 때.
    - 실제 자격 증명은 쓰지 않는다. 로컬 원격을 쓰기 때문이다.
    - Verify: probe exit 0과 완료 표시, 스크린샷 경로, real-state 결과
12. Windows 실기 확인은 다음 Windows 확인 때 한다. 하지 못하면 BACKLOG 'Not verified in the real app'에 적는다. hooks와 실행 키 거절은 task 8의 CI로 확인한다.
    - Verify: command undecided — needs user confirmation (Windows PC 일정)

## 커밋 4 — 문서 (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(design):`, 문서별 커밋)

13. PRODUCT
    - §3 Out of scope 6에 세 번째 예외(Pull)와 명령 목록을 넣고, 실행 키가 있으면 거절한다는 것을 적는다.
    - §5 item 1 프로젝트 메뉴에 Pull 항목, 상태, toast를 넣는다.
    - Verify: `rg -n "does not pull|Pull" docs/PRODUCT.md`가 새 규칙만 가리킨다.
14. ARCHITECTURE: 다음을 적는다.
    - git 실행 환경 공유(`LC_ALL=C` 포함)
    - `core.hooksPath=/dev/null`과 막는 목록
    - 실행 키 검사
    - fetch와 `merge --ff-only` 두 단계, fetch에만 걸리는 시간 제한
    - Git common dir 단위 동시 실행
    - Git 워크트리 단위 막힘 판정
    - 오류 코드
    - Verify: `rg -n "hooksPath|ff-only|timed_out|repository_config|common dir" docs/ARCHITECTURE.md`가 새 문단을 가리킨다.
15. `docs/design/<group>.md`(design-sync 측정값)와 BACKLOG(한계, Windows 미확인)를 갱신한다. draft를 `00-upcoming/`에서 `01-shell/`로 옮긴다. `docs/features/worktree-pull/`을 삭제한다.
    - Verify: `doan ls --json --repo .`와 `doan check --json --repo .`에서 옮긴 canvas의 id와 frame이 같다. `test ! -d docs/features/worktree-pull`. `node .agents/skills/verify/scripts/verify.mjs`
