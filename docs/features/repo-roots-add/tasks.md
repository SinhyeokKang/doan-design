# repo-roots-add — tasks

드래프트(0)는 lead가 develop에서 `/design-draft repo-roots-add`로 먼저 그리고 사용자 확정을 받는다. 1~5는 `/deliver bypass`로 돌린다(앱·CLI·형식을 걸치므로 bypass가 필요하다). `── commit ──`은 커밋 경계이고, 코드 커밋 앞에는 `/verify`를 돌린다.

## 0. 드래프트 (lead, develop)

1. `/design-draft repo-roots-add`: design.md '드래프트 요청'의 프레임 4개.
   - 확인: `doan check .doan/canvases/repo-roots-add.html`이 통과하고, 사용자가 확정했다고 말했고, design.md에 확정 기록이 있다.

── commit (`docs(design): draw the repo roots add draft`, `docs(feature): record the repo roots add draft`) ──

## 1. PoC: 탐색 상한과 시간 (`.scratch/repo-roots-add/`, 커밋하지 않음)

2. Go로 design 'CLI'의 탐색만 짠 임시 프로그램을 `.scratch/`에 두고, 이 저장소(`app/node_modules` 있음)와 폴더 2만·5만 개짜리 합성 트리에서 시간과 방문 수를 잰다.
   - 확인: design.md 'PoC'에 측정값과 정한 상한(깊이, 방문 수, 루트 수)이 있다.

## 2. 형식과 CLI

3. 테스트 먼저(`/tdd`): fixture 4개(design 'CLI'), `cli/internal/repo/below_test.go`의 `FindBelow`(루트 수집, 루트 안의 루트, `.`·심볼릭 링크·`node_modules`·자기 `.git` 폴더 건너뜀, 시작 폴더의 `.git`은 예외, 깊이·방문·루트 상한과 `truncated`, 읽기 실패는 `truncated`, Git 밖·HOME·HOME 위는 탐색 안 함, HOME의 dotfiles `.git`은 저장소로 치지 않음), `ls --below`의 성공·`repo_not_found` JSON(새 `cli/internal/cli/ls_below_test.go`), `--below` 없으면 출력이 그대로.
   - 확인: `go test ./...`와 `npm --prefix app test -- validate`에서 새 케이스가 red.

── commit (`test:`) ──

4. 구현: 스키마, `repo.FindBelow`, ls 플래그와 envelope 필드.
   - 확인: `go test ./...`, `go vet ./...`, `npm --prefix app test -- validate` 통과.

── commit (`feat(cli):`) ──

## 3. 앱 main

5. 테스트 먼저: `app/src/main/folderState.test.ts`(`below`·`belowTruncated` 읽기, 잘못된 모양은 `cliError`, 필드 없음은 지금과 같음), `app/src/main/onboarding/projects.test.ts`(저장소 루트 픽에 아래 루트 2개, 루트 픽에 아래 루트, 루트 안 하위 폴더 픽, 이미 등록된 루트 제외, 모두 등록됨, 깨진 설정 루트 등록, 저장 실패 뒤 Retry가 남은 루트만, 아래에서 못 찾으면 설정 후보, 잘렸고 못 찾으면 설정 후보, 부모 폴더의 자식 저장소, 클론 뒤 `init` 대신 등록, 클론 + Keep out of Git이 루트마다 `keepLocal`, 클론 폴더에 루트가 있으면 함께), `rootsToRegister` 순수 함수. 한 저장소에 루트 둘인 fixture를 쓴다(postmortem 2026-12-02).
   - 확인: `npm --prefix app test -- folderState projects`에서 새 케이스가 red.

── commit (`test:`) ──

6. 구현: `runLs`의 `below`, `folderState`, `projects.ts`, `projectAdder.ts`·`service.ts`의 결과 전달.
   - 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.

── commit (`feat:`) ──

## 4. UI

7. 테스트 먼저: `app/src/renderer/projectStep.test.ts`(여러 루트 후보: Add Projects는 목록과 Add project 대기, 첫 실행은 바로 등록, 실패가 `notice`로 보임과 Retry), `app/src/renderer/Onboarding.test.tsx`(목록에 선택 컨트롤 없음, 12개에서 목록 스크롤로 마지막 항목 도달).
   - 확인: `npm --prefix app test -- projectStep Onboarding`에서 새 케이스가 red.
8. 구현: `projectStep.ts`, `ProjectScreen`.
   - 확인: 6과 같은 명령 통과.
9. `/design-sync`: 드래프트와 구현을 실제 앱에서 맞추고 `docs/design/` 해당 파일에 잰 값을 적는다.
   - 확인: `docs/design/`에 잰 값이 있다.
10. `/runtime-test`: 격리한 앱(AGENTS 'Commands'의 임시 HOME·userData·가짜 SHELL)에서 `repo/a/.doan`, `repo/b/.doan`(하나는 Keep out of Git), `repo/node_modules/x/.doan`인 임시 저장소를 만든다.
    - 수정 전 develop 빌드에서 저장소 루트를 Add Projects로 고르면 설정 패널이 뜨는 것을 먼저 본다(문제 재현).
    - 수정 뒤: Add Projects로 저장소 루트를 고르면 `a`, `b`만 등록되고 Home이 `a`를 가리킴, `node_modules` 아래는 등록 안 됨, 저장소 루트에 `.doan`이 생기지 않음, 첫 실행 Project step에서 같은 픽, `repo/.doan`도 있는 저장소에서 셋 모두, 로컬 bare 저장소를 `file://`로 클론하는 경로가 URL 입력에서 막히면 클론은 `projects.test.ts`로만 본다고 적는다.
    - 확인: 항목마다 통과 여부와 스크린샷 경로가 PR 본문에 있고, 보지 못한 항목은 BACKLOG 'Not verified in the real app'에 있다.

── commit (`test:`, `feat:`, `docs(design):`) ──

## 5. 마무리

11. PRODUCT §5 item 0 Project step과 item 1 Add Projects를 새 규칙으로 고친다(고른 폴더가 가리키는 루트와 그 아래 루트를 모두 등록, 아래에 루트가 있으면 고른 폴더를 설정하지 않음, 클론도 같음, Keep out of Git은 루트마다). ARCHITECTURE 'The app's folders'에 `doan ls --below`와 탐색 규칙·상한(숫자는 코드를 가리킴)을, CLI envelope 설명이 있는 곳에 `below`·`belowTruncated`를 적는다. design '한계'를 BACKLOG에 적는다. `docs/features/repo-roots-add/`를 지운다.
    - 확인: `grep -n "\-\-below" docs/ARCHITECTURE.md`가 결과를 내고, `test ! -d docs/features/repo-roots-add`.

── commit (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(BACKLOG):`, `docs(feature): remove repo-roots-add`) ──
