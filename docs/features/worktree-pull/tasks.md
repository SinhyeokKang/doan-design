# worktree-pull — tasks

순서: 순수 함수 → main 셸 → renderer → 실제 앱 확인 → 문서. 공유 schema 변경은 없다. UI 구현 전에 `/design-draft worktree-pull`로 draft를 확정한다.

## 커밋 1 — 순수 함수 (`test:` 뒤 `feat:`)

1. `pullArgs`: hooks·fsmonitor·ext 프로토콜 차단, `--ff-only --no-rebase --no-recurse-submodules`, macOS·Windows의 빈 hooks 경로가 `cloneArgs`와 같음.
   - Verify: `npm --prefix app test`
2. `pullFailure`: git 실제 stderr fixture(영어 로캘)로 `no_upstream`, `diverged`, `local_changes`, `repository_unreachable`, `timed_out`, `git_missing`, `pull_failed`.
   - Verify: `npm --prefix app test`
3. `upstreamOf`와 `pullAvailability`: Git 아님, detached HEAD, upstream 없음, 에이전트 작업 중, 진행 중, 쓸 수 있음, 이유 우선순위.
   - Verify: `npm --prefix app test`
4. `pullOutcome`: 받음 N개(1개·여러 개), 이미 최신.
   - Verify: `npm --prefix app test`

## 커밋 2 — main 셸 (`feat:`)

5. git 실행: clone과 공유하는 위치·환경, `LC_ALL=C`, 120초 제한과 프로세스 트리 종료, 워크트리당 하나, 전후 HEAD 직접 읽기와 `rev-list --count`. 임시 저장소(로컬 bare 원격)로 받음·이미 최신·갈라짐·겹치는 변경·upstream 없음·hook이 돌지 않음(`post-merge` hook이 파일을 만들지 않는지)을 확인한다. 시간 초과 뒤 `.git/index.lock`이 남는지 확인한다.
   - Verify: `npm --prefix app test` (임시 디렉터리의 실제 git으로)
6. root 단위 "에이전트 작업 중" 질의와 누를 때의 재확인, IPC `pull(root)`와 preload.
   - Verify: `npm --prefix app test` · `npm --prefix app run typecheck`

## 커밋 3 — renderer (`feat:`)

7. 사이드바와 Overview 프로젝트 메뉴의 Pull 항목(상태·이유 줄·진행 중), 결과 toast. draft 문구 그대로.
   - Verify: `npm --prefix app test` (메뉴 상태와 toast 문구 테스트) · `npm --prefix app run lint`
8. `/design-sync`로 draft와 맞춘다.
   - Verify: `/design-sync` 보고서의 측정값 일치

## 실제 앱 확인

9. `/runtime-test`: isolated userData와 임시 HOME, 로컬 bare 원격을 가진 임시 저장소를 프로젝트로 추가한다. 원격에 캔버스 커밋을 push한 뒤 메뉴의 Pull로 받는다. 사이드바에 새 캔버스가 보이는지, toast 문구, 갈라진 경우의 실패 toast와 워크트리 무변경, 대화가 working일 때 비활성과 이유 줄을 확인한다. 원격은 로컬 경로라 자격 증명을 쓰지 않는다.
   - Verify: probe exit 0과 완료 표시, 스크린샷 경로, real-state 결과
10. Windows: 같은 시나리오는 다음 Windows 확인 때 돌린다. 하지 못하면 BACKLOG 'Not verified in the real app'에 적는다.
    - Verify: command undecided — needs user confirmation (Windows PC 일정)

## 커밋 4 — 문서 (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, 문서별 커밋)

11. PRODUCT §3 Out of scope 6에 세 번째 예외(Pull)와 "Doan runs no other git command" 목록 수정, §5 item 1 프로젝트 메뉴의 Pull 항목·상태·알림.
    - Verify: `rg -n "does not pull|Pull" docs/PRODUCT.md`가 새 규칙만 가리킨다
12. ARCHITECTURE: git 실행 환경 공유, 차단 목록, 오류 분류, 시간 제한, 워크트리당 하나.
    - Verify: `rg -n "pull" docs/ARCHITECTURE.md`
13. draft를 `00-upcoming/`에서 `01-shell/`로 옮기고 `doan ls`·`doan check`, `docs/features/worktree-pull/` 삭제.
    - Verify: `test ! -d docs/features/worktree-pull` · `node .agents/skills/verify/scripts/verify.mjs`
