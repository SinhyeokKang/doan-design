# repo-roots-add — tasks

드래프트(0)는 lead가 develop에서 `/design-draft repo-roots-add`로 먼저 그리고 사용자 확정을 받는다. 1~6은 `/deliver bypass`로 돌린다(앱·CLI·형식을 걸치므로 bypass가 필요하다). `── commit ──`은 커밋 경계이고, 코드 커밋 앞에는 `/verify`를 돌린다. 테스트 먼저 단계에서 새 함수가 없어 패키지가 컴파일되지 않는 것도 red로 친다.

## 0. 드래프트 (lead, develop)

1. `/design-draft repo-roots-add`: design.md '드래프트 요청'의 프레임 10개.
   - 확인: `doan check .doan/canvases/repo-roots-add.html`이 통과하고, 사용자가 확정했다고 말했고, design.md에 확정 기록이 있다.

── commit (`docs(design): draw the repo roots add draft`, `docs(feature): record the repo roots add draft`) ──

## 1. PoC: 탐색 상한과 시간 (`.scratch/repo-roots-add/`, 커밋하지 않음)

2. Go로 design 'CLI'의 탐색만 짠 임시 프로그램을 `.scratch/`에 두고, 이 저장소(`app/node_modules` 있음)와 폴더 2만·5만 개짜리 합성 트리에서 시간과 방문 수를 잰다.
   - 확인: design.md 'CLI'의 상한 초안이 측정값으로 확정되어 있고(깊이, 방문 수, 루트 수, 시간), 'PoC'에 측정값이 있다.

## 2. 형식과 CLI

3. 테스트 먼저(`/tdd`):
   - CLI envelope fixture 8개(design '형식').
   - `cli/internal/repo/below_test.go`의 `findBelow`: 루트 수집, 루트 안의 루트, 일반 파일이 아닌 `config.json`도 루트(`invalid_config`), `.`·심볼릭 링크·`node_modules`로 내려가지 않음, 자기 `.git` 항목(폴더, submodule·linked worktree의 `.git` 파일, 링크)을 가진 폴더로 내려가지 않음, 시작 폴더의 `.git`(폴더와 파일 둘 다)은 예외, 깊이·방문·루트·시간 상한과 `truncated`, 읽기 실패는 `truncated`(래핑 FS의 `EACCES`, 실제 파일 시스템 `chmod` 한 케이스).
   - 탐색 판정: Git 밖, `git_unreadable`, HOME, HOME 위, HOME의 dotfiles `.git`은 탐색 안 함(필드 없음).
   - 새 `cli/internal/cli/ls_below_test.go`: 성공의 `result` 깊은 비교(찾음, `[]`, 잘림), `repo_not_found`·`invalid_config` error의 `below`, `code` 표시, `--json` 없는 `--below`는 `usage_error`, `--below` 없으면 출력이 그대로, `ls --help`에 `--below`가 없음.
   - 확인: `go test ./...`와 `npm --prefix app test -- validate`에서 새 케이스가 red.

── commit (`test:`) ──

4. 구현: CLI envelope 스키마, `findBelow`와 탐색 판정, ls 플래그와 envelope 필드.
   - 확인: `go test ./...`, `go vet ./...`, `npm --prefix app test -- validate` 통과.

── commit (`feat(cli):`) ──

## 3. 소켓 형식과 앱 main

5. 테스트 먼저:
   - app-socket v2 fixture(design '형식': 여러 루트 inspection, 깨진·이미 등록된 루트, `roots`를 밝히지 않은 클라이언트, select의 `roots`, `project_save_failed`, 잘못된 모양).
   - `app/src/main/folderState.test.ts`: `below`·`belowTruncated` 읽기, 잘못된 모양은 `cliError`, 필드 없음은 지금과 같음, `--below`의 `usage_error`는 탐색 안 함으로 읽고 `--below` 없이 다시 읽음.
   - `app/src/main/onboarding/projects.test.ts`(한 저장소에 루트 둘 이상인 fixture, postmortem 2026-12-02):
     - 저장소 루트 픽에 아래 루트, 루트 픽에 아래 루트, 루트 안 하위 폴더 픽, 깨진 루트 픽에 아래 루트.
     - 이미 등록된 루트 표시와 select 때 제외, 모두 등록됨, inspect와 select 사이에 등록 상태가 바뀜.
     - 깨진 하위 루트가 있어도 추가 성공, 대표 루트가 깨졌으면 첫 정상 루트가 대표.
     - 저장 실패는 `project_save_failed`(실패한 루트)이고 Retry가 남은 루트만 등록.
     - 보인 루트가 select 전에 사라지거나 새 루트가 생기면 `inspection_stale`.
     - 아래에서 못 찾으면 설정 후보, 잘렸고 못 찾으면 잘림 표시가 있는 설정 후보, `below` 없는 `uninitialized`(오래된 CLI)는 지금 설정 경로.
     - 부모 폴더 목록은 `--below`를 쓰지 않고, 저장소를 고른 뒤 루트 목록.
     - 클론 뒤 `init` 대신 등록하고 Doan files 선택을 적용하지 않음, 클론 폴더에 루트가 있으면 아래 루트와 함께, 루트가 없으면 고른 모드로 `init`.
     - 새로 등록한 루트들이 사이드바에서 각각의 프로젝트로 묶임(`groupProjects`/`projectKey`).
   - `app/src/main/addPage.test.ts`(`ProjectAdder`를 다루는 테스트): `roots`를 밝힌 요청에만 `roots`를 싣고, 밝히지 않은 요청의 select는 대표 루트만 등록.
   - 순수 함수 `rootsToRegister`, 대표 루트 고르기.
   - 확인: `npm --prefix app test -- folderState projects addPage validate`에서 새 케이스가 red.

── commit (`test:`) ──

6. 구현: 소켓 스키마, `runLs`의 `below`, `folderState`, `projects.ts`, `projectAdder.ts`·`service.ts`, `app/src/formats/types.ts`, CLI 터미널 온보딩 출력(inspect가 루트를 나열, select가 등록한 루트를 나열, `roots`를 밝힘). CLI 쪽은 `go test ./...`의 해당 테스트를 먼저 red로 본다.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`, `go test ./...` 통과. CLI를 안 찾는 경우(`runLs` 실패)는 동작이 그대로임을 기존 테스트 이름으로 PR에 적는다.

── commit (`feat:`) ──

## 4. UI

7. 테스트 먼저: `app/src/renderer/projectStep.test.ts`(여러 루트 후보: Add Projects는 목록과 Add project 대기, 첫 실행은 바로 등록 뒤 Ready에 등록한 루트, select가 보인 루트를 넘김, 등록 중, 실패가 `notice`로 보이고 실패한 루트를 경로로 말함, Retry, `inspection_stale` 재검사, 클론 결과 목록), `app/src/renderer/Onboarding.test.tsx`(목록은 `ul`이고 선택 컨트롤 없음, 이미 등록됨·설정 문제 표시, 같은 이름 두 루트가 경로로 구분됨, 잘림 안내 한 줄, Ready의 Choose another folder 안내).
   - 확인: `npm --prefix app test -- projectStep Onboarding`에서 새 케이스가 red.
8. 구현: `projectStep.ts`, `ProjectScreen`.
   - 확인: 6과 같은 명령 통과.
9. `/design-sync`: 드래프트와 구현을 실제 앱에서 맞추고 `docs/design/onboarding.md`(Add Projects 화면이 다른 파일에 있으면 그 파일)에 잰 값을 적는다.
   - 확인: 해당 파일에 프레임별 잰 값이 있고, 설명 없는 불일치가 0이며, 독립 리뷰가 통과했다.
10. `/runtime-test`: 격리한 앱(AGENTS 'Commands'의 임시 HOME·userData·가짜 SHELL)에서 `repo/a/.doan`, `repo/b/.doan`, `repo/pkg/a/.doan`(같은 이름), `repo/broken/.doan`(깨진 설정), `repo/node_modules/x/.doan`인 임시 저장소를 만든다.
    - 수정 전: develop 빌드의 앱과 develop에서 빌드한 CLI(`DOAN_CLI`) 짝으로, 저장소 루트를 Add Projects로 고르면 설정 패널이 뜨는 것을 먼저 본다(문제 재현).
    - 수정 뒤(이 브랜치의 앱과 CLI 짝):
      - Add Projects로 저장소 루트를 고르면 `a`, `b`, `pkg/a`, `broken`이 경로와 표시로 보이고, Add project 뒤 모두 등록되며 Home이 `a`를 가리킨다.
      - `node_modules` 아래는 등록되지 않고, 저장소 루트에 `.doan`이 생기지 않는다.
      - 사이드바에서 넷이 각각의 프로젝트로 보이고(한 프로젝트의 worktree가 아님) `broken`은 문제 상태다.
      - 12개 루트 저장소에서 패널을 실제 휠로 스크롤해 마지막 항목에 닿고, 키보드로 Add project에 닿는다.
      - 첫 실행 Project step에서 같은 픽: 바로 등록되고 Ready가 모두 나열한다.
      - `repo/.doan`도 있는 저장소에서 다섯 모두.
      - 부모 폴더에서 저장소를 고른 뒤 목록.
    - 클론은 URL 입력이 github.com만 받아(`app/src/main/onboarding/repository.ts`) 격리 앱에서 돌리지 않고 `projects.test.ts`로만 본다. BACKLOG 'Not verified in the real app'에 적는다(tasks 14).
    - 확인: 항목마다 통과 여부와 스크린샷 경로가 PR 본문에 있고, 보지 못한 항목은 BACKLOG 'Not verified in the real app'에 있다.

── commit (`test:`, `feat:`, `docs(design):`) ──

## 5. 에이전트 평가

11. `/agent-eval`: 터미널 온보딩 출력이 바뀌므로 `eval/scenarios/O2`·`O3`에 여러 루트 저장소 fixture를 더하거나 시나리오 하나를 추가해(design '형식·규칙·결정 영향'), 에이전트가 등록될 루트를 사람에게 알리고 select하는지 본다. `--self-test`가 PASS여야 한다.
    - 확인: `node eval/run.ts --self-test`가 `self-test PASS`, 해당 시나리오의 라운드가 `docs/usability-eval/rounds-<YYYY-MM>.md`에 기록되어 있다.

── commit (`test(eval):`, `docs(usability-eval):`) ──

## 6. 마무리

12. PRODUCT §5 item 0 Project step과 'Doan files'(클론 모드: 설정이 있는 저장소는 커밋된 설정을 따르고 클론 화면 선택은 새로 설정할 때만), item 1 Add Projects(고른 폴더가 가리키는 루트와 그 아래 루트를 모두 등록, 목록과 표시, 아래에 루트가 있으면 고른 폴더를 설정하지 않음, 잘림 안내, 부모 폴더는 저장소를 고른 뒤 탐색, 대표 루트 규칙)를 고친다.
13. ARCHITECTURE 'The app's folders'에 `doan ls --below`와 탐색 규칙·상한(숫자는 코드 상수 이름을 가리킴)을, §12 'Commands and `result` shapes'의 `ls` 항목과 `storageReason` 옆에 `below`·`belowTruncated`를, app-socket 설명에 inspection·select의 `roots`와 `project_save_failed`를 적는다.
14. BACKLOG에 design '한계'의 잘림·클론 신뢰 한계와 tasks 10의 클론 미확인을 적는다. `docs/features/repo-roots-add/`를 지운다.
    - 확인(12~14): `grep -n "\-\-below" docs/ARCHITECTURE.md`가 결과를 내고, `grep -n "add one project at a time\|asks for one\|applies the mode after the clone" docs/PRODUCT.md`가 결과를 내지 않으며, `grep -n "repo-roots\|--below" docs/BACKLOG.md`가 잘림·클론 줄을 내고, `test ! -d docs/features/repo-roots-add`.

── commit (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(BACKLOG):`, `docs(feature): remove repo-roots-add`) ──
