# repo-roots-add — design

## 바뀌는 곳

- **CLI (Go)**: `doan ls`에 `--below` 플래그. `cli/internal/cli/run.go`(ls), `cli/internal/repo/`에 아래 루트 탐색(새 파일 `below.go`), `cli/internal/cli/envelope.go`(error에 `below`, `belowTruncated`).
- **형식**: `schema/cli-envelope.v1.schema.json`의 error 객체에 선택 필드 두 개와 fixture.
- **앱 main**: `app/src/main/cli.ts`(`runLs`에 `below` 옵션), `app/src/main/folderState.ts`(`below`, `belowTruncated` 읽기), `app/src/main/onboarding/projects.ts`(`inspectFolder`, `candidate`, `register`, `registerClone`), `app/src/main/onboarding/projectAdder.ts`·`service.ts`(여러 루트 등록 결과), `app/src/main/addProjects.ts`는 그대로.
- **앱 renderer**: `app/src/renderer/projectStep.ts`(후보 한 개가 여러 루트를 담는 경우), `app/src/renderer/Onboarding.tsx`(`ProjectScreen`의 목록 표시).
- **스킬·가이드**: 없음. `--below`는 앱만 쓰고 가이드·스킬 스텁에 적지 않는다.

## CLI

- `doan ls --json [--repo <path>] --below`: 지금의 `ls` 결과에 더해 아래 루트를 돌려준다.
  - 성공(루트를 찾음): `result.below`는 찾은 루트(`result.root`) 아래의 다른 Doan 루트 절대 경로 배열(경로 순 정렬, 비면 `[]`). 잘렸으면 `result.belowTruncated: true`.
  - `repo_not_found`: `error.below`는 찾기 시작한 폴더(`Searched`) 아래의 Doan 루트, 잘렸으면 `error.belowTruncated: true`. 탐색하지 않은 경우(Git 저장소 밖, HOME이나 그 위)에는 두 필드가 없다.
  - `--below` 없이는 지금과 같다. 앱의 평소 읽기(`ls --repo <root>`, 창 포커스마다)는 `--below`를 쓰지 않으므로 비용이 늘지 않는다.
- 탐색(`repo.FindBelow(start, home)`, 순수에 가깝게 `fs.FS`를 받아 테스트):
  - 시작 폴더가 Git 저장소 안이 아니거나(HOME이나 그 위의 `.git`은 치지 않음, `notFoundStorageReason`의 `not_git` 판단과 같은 규칙), 시작 폴더가 HOME이거나 그 위이면 탐색하지 않는다.
  - 너비 우선으로 내려가며 `<dir>/.doan/config.json`이 일반 파일인 폴더를 루트로 모은다. 루트를 찾아도 그 아래로 계속 내려간다(루트 안의 루트도 별개 루트, `git.rel`이 다르다).
  - 내려가지 않는 폴더: 이름이 `.`으로 시작, 심볼릭 링크(CLI의 지금 탐색과 같이 링크를 따르지 않음), `node_modules`, 자기 `.git` 항목(파일이나 폴더)을 가진 폴더(다른 저장소·submodule·linked worktree). 시작 폴더 자신의 `.git`은 예외.
  - 상한: 시작 폴더에서 깊이 8, 방문 폴더 20,000개, 찾은 루트 64개. 하나라도 넘으면 멈추고 `belowTruncated`. 읽을 수 없는 폴더는 건너뛰고 `belowTruncated`(모름을 없음으로 읽지 않는다, postmortem 2026-10-25).
  - 상한 숫자는 tasks 1의 PoC에서 큰 저장소로 재고 정한다. `ls` 전체가 앱의 `CLI_TIMEOUT_MS`(10초) 안에 넉넉히 끝나야 한다.
- 형식 `v`는 올리지 않는다. 선례: `storageReason`(`c93bde4b9`)도 v1 error에 선택 필드로 들어갔다. 앱은 자기와 함께 배포된 CLI를 쓴다(ARCHITECTURE §7 'CLI lookup and local package'). 오래된 CLI는 필드를 주지 않으므로 앱은 "필드 없음 = 탐색 안 함"으로 읽어 지금 동작으로 돌아간다.
- fixture: `schema/fixtures/cli-envelope/valid/repo-not-found-below.json`, `valid/repo-not-found-below-truncated.json`, `invalid/below-relative-path.json`, `invalid/below-truncated-false.json`(`belowTruncated`는 `true`만). TS(`app/src/formats/validate`)와 Go가 같은 fixture를 읽는다.

## 앱 main

- `FolderState`: `list`에 `below?: string[]; belowTruncated?: true`, `uninitialized`에 같은 두 필드.
- `inspectFolder(real)`: `ls({ cwd: real, below: true })`.
  - `list`: 후보 하나 `{ path: root, roots: [root, ...below 중 미등록], changes: [] }`. `below`가 비면 지금과 같다.
  - `uninitialized`이고 `below`가 비지 않음: 후보 하나 `{ path: below[0], roots: below, changes: [] }`. 고른 폴더를 설정하는 후보는 만들지 않는다(사용자 결정).
  - `uninitialized`이고 `below`가 비었거나 없음: 지금 흐름(`gitChildren`, 설정 후보).
  - 부모 폴더의 자식 저장소(`candidate(child)`)도 `ls({ repo: child, below: true })`로 같은 규칙.
- `Candidate`에 `roots?: string[]`(등록할 루트 전부, 첫째가 대표). 순수 함수 `rootsToRegister(state, registered)`가 등록 순서와 대표를 정한다.
- `selectProject`/`register`: `roots`가 있으면 순서대로 `deps.add`, 각 루트를 `ls --repo`로 다시 읽는다. 깨진 설정은 등록된 채 남는다(지금 규칙). 하나라도 저장에 실패하면(`deps.add`가 null) 그 앞의 루트는 등록된 채 `project_unavailable`로 실패하고, Retry는 남은 루트만 등록한다. 성공 결과의 `root`는 대표 루트.
- `registerClone(destination)`: `ls({ repo: destination, below: true })`가 `uninitialized`이고 `below`가 있으면 `doan init` 대신 `below`를 등록한다. Keep out of Git을 골랐으면 각 루트에 `keepLocal`(지금 `keepChosen` 분기를 루트마다). 클론 폴더에 루트가 있으면 그 루트와 `below`를 등록한다. "클론한 폴더가 아닌 루트가 결과면 실패" 검사는 "대표 루트가 클론한 폴더이거나 그 아래"로 바꾼다.
- 등록 순서는 대표 루트, 그다음 `below` 경로 순. 사이드바 순서는 `folders.json` 순서이므로 이 순서대로 붙는다.

## 앱 renderer

- `projectStep.ts`: 후보가 `roots`를 가지면 그 후보 하나로 끝난다(다른 후보와 섞이지 않음, 부모 폴더 흐름에서는 저장소 하나가 후보 하나). 첫 실행은 지금처럼 바뀔 것 없는 후보 하나면 바로 등록한다. Add Projects는 목록을 보여 주고 Add project를 기다린다.
- `ProjectScreen`: 여러 루트 후보는 선택지가 아니라 등록될 루트 목록(프로젝트 이름과 저장소 안 경로)이다. 문구는 `clarify` 프리셋으로 드래프트에서 정한다.
- 완료 뒤 Home composer와 사이드바 강조는 대표 루트(지금 `{ ok: true, root }` 경로 그대로).

## 순수 함수 (`/tdd` 대상)

- Go `repo.FindBelow`(`fs.FS`와 시작·HOME 경로): 루트 수집, 내려가지 않는 폴더 규칙, 상한과 `truncated`, 읽기 실패, 탐색 안 하는 경우.
- TS `folderState`의 `below`/`belowTruncated` 읽기(잘못된 모양은 `cliError`).
- TS `rootsToRegister(state, registered)`: 대표와 순서, 이미 등록된 루트 제외, 모두 등록됨.
- TS `projectStep`의 여러 루트 후보 상태 전이.

## 형식·규칙·결정 영향

- 형식: CLI envelope v1 error에 선택 필드 두 개, `v` 그대로(위 'CLI'). `ls` 성공 결과는 스키마가 `result: {}`라 형식 변경이 아니다.
- 규칙(ARCHITECTURE §1 Conventions, `doan check`): 없음.
- 결정: ARCHITECTURE 'The app's folders'의 "Discovery stays in Go only"를 지킨다(탐색은 Go, 앱은 결과만 읽는다). Git 명령을 쓰지 않는다(파일 시스템만 본다, PRODUCT §3 Out of scope 6). PRODUCT §5 item 0·1의 "한 번에 프로젝트 하나"를 "고른 것 하나에 그 저장소의 루트 전부"로 바꾼다(사용자 결정, tasks 마지막에 반영).
- `/agent-eval`: 가이드·스킬·`check` 규칙·에이전트가 쓰는 출력이 바뀌지 않는다. `ls --help`에 플래그 한 줄이 늘 뿐이라 돌릴 시나리오가 없다고 본다. 컨덕터가 PR에서 확인해 적는다.

## postmortem에서 가져온 함정

- 2026-12-02 "Doan roots in two subfolders of one repository showed as one project": 두 루트를 가진 한 저장소 fixture로 등록과 그룹을 함께 고정한다. `git.common`만 비교하지 않는다.
- 2026-10-25 "An unreadable add pick was offered for set-up as a folder without repos": 읽지 못한 폴더를 "루트 없음"으로 읽지 않는다. 그래서 읽기 실패는 `belowTruncated`로 알린다. 다만 잘렸고 하나도 못 찾은 경우는 지금처럼 설정 패널로 간다(아래 '한계').
- 2026-10 "subfolder of a failing repo" 재루팅: 아래 루트 등록은 각 루트를 `--repo`로 다시 읽어 `result.root`가 그 경로인지 확인하고, 다른 루트를 채택하지 않는다(`confirmProject` 규칙).
- 2026-11 `ProjectScreen` 실패 위치: 여러 루트 후보 화면도 `notice ?? statusNotice`로 오류를 보인다. `rg -n "this\.failed\(" app/src/renderer/projectStep.ts`로 실패가 떨어지는 단계를 확인한다.

## PoC

- 상한 숫자와 시간(tasks 1): 큰 저장소(이 저장소에 `app/node_modules`가 있는 상태, 그리고 폴더 수만 개짜리 합성 트리)에서 `ls --below` 시간. 상한 안에서 1초 안쪽이 목표.

## 한계

- 상한에 걸려 잘렸고 루트를 하나도 찾지 못하면 지금처럼 고른 폴더의 설정 패널이 뜬다. 상한 너머에 루트가 있는 아주 큰 저장소에서는 루트가 하나 더 생길 수 있다. 막으면 큰 저장소를 설정할 길이 없어지므로 받아들인다. PRODUCT에 적지 않고 BACKLOG에 남긴다.
- 고른 폴더 위의 Git 작업 트리 루트가 아니라 고른 폴더(또는 찾은 루트) 아래만 본다. `repo/apps`를 고르면 `repo/docs/.doan`은 찾지 않는다.

## 드래프트 요청

- 캔버스: `.doan/canvases/repo-roots-add.html`, id `repo-roots-add`, 너비 1440.
- 프레임: `add-found-roots`(Add Projects: 저장소 루트를 골랐고 아래 루트 2개, 그중 1개 이미 등록), `add-found-roots-many`(루트 12개, 목록 스크롤), `add-found-roots-error`(등록 중 하나 실패, 오류 notice와 Retry), `onboarding-found-roots`(첫 실행 Project step, 바로 등록하므로 진행 상태만).
- 제약: 지금 Add Projects·Project step의 후보 화면(`ProjectChoice`, "Repositories in this folder")과 같은 자리·구성 요소를 쓰고, 선택 컨트롤 없이 목록만 보인다. 문구는 `clarify` 프리셋.
