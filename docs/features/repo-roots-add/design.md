# repo-roots-add — design

## 바뀌는 곳

- **CLI (Go)**: `doan ls`에 숨은 `--below` 플래그. `cli/internal/cli/run.go`(플래그 `Flags`, ls 분기), `cli/internal/cli/read.go`(`List` 본문), `cli/internal/repo/below.go`(새 파일, 아래 루트 탐색), `cli/internal/cli/envelope.go`(error의 `below`, `belowTruncated`). 터미널 온보딩 명령(`doan onboarding project inspect/select/clone`)의 출력이 등록될 루트를 나열한다.
- **형식**: `schema/cli-envelope.v1.schema.json`(error 필드), `schema/app-socket.v2.schema.json`(inspection 후보의 `roots`, 새 실패 코드)과 각 fixture.
- **앱 main**: `app/src/main/cli.ts`(`runLs`에 `below` 옵션), `app/src/main/folderState.ts`(`below`, `belowTruncated` 읽기), `app/src/main/onboarding/projects.ts`(`inspectFolder`, `candidate`, `register`, `registerClone`), `app/src/main/onboarding/projectAdder.ts`(inspection에 `roots` 싣기, select가 보인 루트를 받음)·`service.ts`, `app/src/formats/types.ts`(`OnboardingInspection`). `app/src/main/addProjects.ts`는 그대로.
- **앱 renderer**: `app/src/renderer/projectStep.ts`(여러 루트 후보, 등록 중, Ready·클론 결과 목록), `app/src/renderer/Onboarding.tsx`(`ProjectScreen`의 루트 목록).
- **가이드·스킬 스텁**: 그대로. `--below`는 앱만 쓰므로 `ls --help`에 보이지 않는다.

## CLI

- `doan ls --json [--repo <path>] --below`: 지금의 `ls` 결과에 더해 아래 루트를 돌려준다. `--json` 없이 주면 무시하지 않고 `usage_error`로 거절한다.
  - 성공(루트를 찾음): `result.below`는 찾은 루트(`result.root`) 아래의 다른 Doan 루트 배열(경로 순 정렬). 탐색했는데 찾지 못했으면 `[]`. 잘렸으면 `result.belowTruncated: true`.
  - 루트를 찾았지만 읽지 못함(`invalid_config`, `unsupported_version`): 그 루트 아래를 찾아 `error.below`, `error.belowTruncated`에 싣는다.
  - `repo_not_found`: 찾기 시작한 폴더(`Searched`) 아래의 루트를 `error.below`, `error.belowTruncated`에 싣는다.
  - 탐색한 성공·오류 응답은 `worktreeRoot`에 기준 Git 작업 트리의 절대 경로를 한 번 싣는다.
  - 탐색하지 않은 경우(아래 '탐색 판정')에는 두 필드가 없다. **필드 없음 = 탐색 안 함, `[]` = 찾지 못함**이고 앱이 이 차이에 기댄다.
  - `below` 항목: `{ "path": "<절대 경로>" }`, 설정을 읽지 못한 루트는 `"code": "invalid_config" | "unsupported_version"`을 더한다. CLI는 찾은 루트의 `config.json`을 읽어 이 코드만 정한다(`repo.Find`가 같은 루트에 내릴 판정과 같다). 앱이 루트마다 `ls`를 다시 돌리지 않고 목록에 문제를 표시하기 위해서다.
  - `--below` 없이는 지금과 같다. 앱의 평소 읽기(`ls --repo <root>`, 창 포커스마다)는 `--below`를 쓰지 않으므로 비용이 늘지 않는다.
- **탐색 판정**: `--below`로 폴더를 고르면 상향 탐색도 그 폴더가 속한 Git 작업 트리 안에서 끝난다. 안쪽 저장소에 자체 설정이 없으면 바깥 저장소의 설정을 물려받지 않고, 고른 폴더 아래에서 루트를 찾는다. 일반 `ls`의 상향 탐색은 그대로다. 시작 폴더가 HOME이거나 그 위(`repo.AtOrAboveHome`), Git 작업 트리 안이 아님, Git 정보를 읽을 수 없음(`repo.ReadStorage`의 `not_git`·`git_unreadable`, HOME이나 그 위의 `.git`은 치지 않음)이면 탐색하지 않는다.
- **탐색**(순수, `findBelow(fsys fs.FS, limits) (roots, truncated)`):
  - 너비 우선으로 내려가며 `<dir>/.doan/config.json` 항목이 있는 폴더를 루트로 모은다. 루트 표식은 `repo.Find`와 같다: 일반 파일이 아니어도 항목이 있으면 루트다(그런 루트는 `invalid_config`). 루트를 찾아도 그 아래로 계속 내려간다(루트 안의 루트도 별개 루트, `git.rel`이 다르다).
  - 내려가지 않는 폴더: 이름이 `.`으로 시작, 심볼릭 링크(따르지 않는다, watcher와 `CanvasListing`처럼), `node_modules`, 자기 `.git` 항목을 가진 폴더(`Lstat`으로 파일·폴더·링크 무엇이든, `gitLocation`처럼). 다른 저장소·submodule·linked worktree가 여기에 걸린다. 시작 폴더 자신의 `.git`은 예외(시작 폴더가 linked worktree나 submodule이어도 그 안은 탐색한다).
  - 상한: 깊이, 방문 폴더 수, 찾은 루트 수, 걸린 시간. 하나라도 넘으면 멈추고 `truncated`. 읽을 수 없는 폴더는 건너뛰고 `truncated`(모름을 없음으로 읽지 않는다, postmortem 2026-10-25). 시간 상한은 느린 볼륨에서 `ls`가 앱의 `CLI_TIMEOUT_MS`(10초)에 걸려 지금 되던 픽이 "doan command error"가 되는 것을 막는다.
  - 상한은 깊이 8, 방문 폴더 20,000개(시작 폴더 포함), 하위 루트 64개, 시간 2초다. 코드 상수는 각각 `belowMaxDepth`, `belowMaxDirs`, `belowMaxRoots`, `belowTimeout`이다.
- 형식 `v`는 올리지 않는다(아래 '형식').
- **오래된 CLI**: `--below`를 모르는 CLI는 `usage_error`로 거절한다(ARCHITECTURE §12 'Parsing'). 앱은 `--below`를 붙인 `ls`의 `usage_error`를 "탐색 안 함"으로 읽고 `--below` 없이 다시 읽어 지금 동작으로 돌아간다. 이 분기 없이는 `folderState`가 `cliError`+`code`를 "Go가 답했다"로 읽어 고른 폴더를 저장한다(`view.ts`의 `openDecision`). 앱은 자기와 함께 배포된 CLI를 쓰므로(ARCHITECTURE §7) `DOAN_CLI`·개발용 PATH CLI에서만 생기는 경우다.

## 형식

- **CLI envelope v1**(`schema/cli-envelope.v1.schema.json`): error 객체에 `below`와 함께 오는 절대 경로 `worktreeRoot`와 선택 필드 `below`(항목 `{path, code?}`, `path`는 절대 경로, `code`는 두 값만, `maxItems`는 루트 상한)와 `belowTruncated`(`const: true`), `dependentRequired: { belowTruncated: ["below"] }`. 선례: `storageReason`(`c93bde4b9`)도 v1 error에 선택 필드로 들어갔다. `ls` 성공 `result`는 스키마가 `result: {}`지만 결과 모양은 ARCHITECTURE §11·§12 'Commands and `result` shapes'의 계약이므로, §12의 `ls` 항목에 `below`·`belowTruncated`를, `storageReason` 옆에 error 필드를 적고 `ls_below_test.go`가 `result`를 깊게 비교한다.
  - fixture(`schema/fixtures/cli-envelope/`): `valid/repo-not-found-below.json`, `valid/repo-not-found-below-truncated.json`(찾은 것 있음), `valid/repo-not-found-below-truncated-empty.json`(잘렸고 못 찾음), `valid/invalid-config-below.json`, `invalid/below-relative-path.json`, `invalid/below-truncated-false.json`, `invalid/below-truncated-without-below.json`, `invalid/below-unknown-code.json`. TS(`app/src/formats/validate.test.ts`)와 Go(`cli/internal/formats/validate_test.go`)가 이 디렉터리를 같이 돈다.
- **app-socket v2**(`schema/app-socket.v2.schema.json`):
  - opt-in inspection 후보는 `worktreeRoot` 하나로 저장소 이름과 각 행의 상대 경로를 표시한다. 후보의 선택 필드 `roots`: `[{ path, registered, code? }]`(첫째가 대표, `registered`는 inspect 때 이미 등록됨, `code`는 위와 같음)와 `belowTruncated`(`const: true`). 요청이 `roots`를 받겠다고 밝힌 클라이언트(요청의 새 선택 필드, `storage`와 같은 방식: `projectAdder.ts`의 "A request without storage is an older client's")에만 싣는다. 앱 renderer와 이번 CLI는 밝힌다. 밝히지 않은 오래된 클라이언트는 응답에 `roots`가 없고, select는 대표 루트만 등록한다(지금 동작).
  - 창 IPC의 select 요청에는 선택 필드 `roots`(화면에 보인 루트 경로들)가 있다. 터미널 CLI는 inspection의 페이지를 모두 읽어 루트 목록을 보여 주고, select는 경로 배열을 다시 보내지 않고 그 `inspectionId`의 전체 목록에 동의한다. v2의 요청·응답 한 줄 상한(개행 포함 64 KiB)을 넘는 목록은 여러 응답에 나눠 보낸다. 페이지 읽기와 재시도는 같은 작업에 기록된 목록을 쓰며 새 탐색을 시작하지 않는다. 이 동의는 보인 루트만 덮는다(`projectStep.ts`의 "The consent never covers a repository the screen did not show"와 같은 규칙).
  - 새 실패 코드 `project_save_failed`(프로젝트 목록 저장 실패, 실패한 루트 경로를 담는다). 지금은 `deps.add`가 null이면 `project_unavailable`("Doan couldn't read this folder")인데, 저장 실패에 맞지 않는다.
  - fixture: 여러 루트 inspection, 깨진 루트·이미 등록된 루트가 섞인 inspection, `roots`를 밝히지 않은 클라이언트의 응답(`*-storageless.json` 규칙처럼), `project_save_failed`, 잘못된 모양(상대 경로, `registered` 없음). Go의 엄격한 reader가 모르는 속성을 거절하므로 opt-in 규칙을 지킨다.
- `v`는 둘 다 올리지 않는다. 앱과 CLI는 함께 배포되고, 오래된 쪽은 위 규칙으로 지금 동작에 머문다.

## 앱 main

- `FolderState`: `list`, `uninitialized`, 그리고 `ls`의 `invalid_config`·`unsupported_version` error 상태에 `below?: BelowRoot[]; belowTruncated?: true`.
- `inspectFolder(real)`: `ls({ cwd: real, below: true })`.
  - 루트를 찾음(`list`, 또는 설정이 깨진 루트): 후보 하나 `{ path: 대표, roots: [고른 폴더의 루트, ...below] }`. `below`가 비면 지금과 같다. 고른 폴더의 루트가 깨졌고 `below`도 비면 지금처럼 `config_invalid`로 실패한다.
  - `uninitialized`이고 `below`가 비지 않음: 후보 하나 `{ path: 대표, roots: below }`. 고른 폴더를 설정하는 후보는 만들지 않는다(사용자 결정).
  - `uninitialized`이고 `below`가 비었거나 없음: 지금 흐름(`gitChildren`, 설정 후보). `belowTruncated`면 설정 후보에 그 표시를 싣는다.
  - 부모 폴더의 자식 저장소 목록(`candidate(child)`)은 `--below`를 쓰지 않는다(자식 최대 200개 × 탐색을 피한다, `addProjects.ts`). 저장소 하나를 고르면 그 저장소에 `inspectFolder`를 다시 돌려 위 규칙으로 목록을 만든다.
- 대표 루트: 고른 폴더가 가리키는 루트, 없거나 설정이 깨졌으면 경로 순서로 첫 정상 루트. 모두 깨졌으면 첫 루트.
- `registered`는 inspect 때의 표시일 뿐이다. 등록할 루트는 select 때 한 번 정한다: 순수 함수 `rootsToRegister(shown, registered)`가 화면에 보인 루트에서 지금 등록된 것을 빼고 순서(대표, 그다음 경로 순)를 정한다. `deps.add`는 중복을 저장된 것으로 돌려주므로 Retry는 멱등이다.
- `selectProject`/`register`: select 때 `ls({ cwd/repo, below: true })`를 다시 읽어 화면에 보인 루트 집합과 지금 집합을 비교한다. 보인 미등록 루트가 사라졌거나 새 루트가 생겼으면 지금의 `inspection_stale`로 돌려 renderer가 다시 inspect하고 새 목록을 보인다. 같으면 대표 루트만 `ls --repo`로 다시 읽어 결과를 정하고(`result.root`가 그 경로인지, `confirmProject` 규칙), 나머지 루트는 `deps.add`로 저장만 한다. 깨진 루트는 저장된 채 사이드바가 평소처럼 문제 상태로 읽는다. 하나라도 저장에 실패하면 그 앞의 루트는 등록된 채 `project_save_failed`(실패한 루트)로 실패하고, Retry는 남은 루트만 등록한다. 성공 결과의 `root`는 대표 루트, 결과에 등록한 루트 목록을 더한다(Ready·클론 결과 화면용).
- `registerClone(destination)`: `ls({ repo: destination, below: true })`.
  - 클론한 폴더에 루트가 있거나 아래에서 루트를 찾으면 `doan init`을 돌리지 않고 찾은 루트를 위 규칙으로 등록한다. 클론 화면의 Doan files 선택(Keep out of Git 포함)은 적용하지 않는다(커밋된 설정을 따른다, 사용자 결정). 지금의 `keepChosen` 분기(커밋된 저장소에 클론 뒤 모드 적용)는 사라진다.
  - 루트가 하나도 없으면 지금처럼 고른 모드로 `doan init`.
  - "클론한 폴더가 아닌 루트가 결과면 실패" 검사는 "대표 루트가 클론한 폴더이거나 그 아래"로 바꾼다.
- 등록 순서는 대표 루트, 그다음 경로 순. 사이드바 순서는 `folders.json` 순서이므로 이 순서대로 붙는다.
- CLI 터미널 온보딩: inspect 출력이 후보마다 등록될 루트(저장소 안 경로, 이미 등록됨·설정 문제 표시)를 나열하고, select 출력이 등록한 루트를 나열한다.

## 앱 renderer

- `projectStep.ts`: 후보가 `roots`를 가지면 그 후보 하나로 끝난다. 첫 실행은 지금처럼 바뀔 것 없는 후보 하나면 바로 등록한다(`projectStep.ts`의 `use !== "addPage"` 분기). Add Projects는 목록을 보여 주고 Add project를 기다린다. select에 보인 루트를 넘긴다. `inspection_stale`이면 다시 inspect해 새 목록을 보인다.
- 상태와 화면:
  - **목록(Add Projects)**: 등록될 루트의 `ul`(이름이 있고 개수를 읽어 주는 목록, `radiogroup`이 아니다). 한 저장소의 루트는 첫 실행 Agent step의 provider 목록처럼 카드 하나 안에서 divider로 나뉜 행으로 보인다(사용자 결정, `docs/design/onboarding.md` 'Provider list and rows'). 루트마다 따로 된 카드가 아니다. 각 행은 프로젝트 이름(폴더 이름)과 저장소 안 경로. 이름이 같은 루트도 경로로 구분된다. 이미 등록된 루트는 "Already added", 설정이 깨진 루트는 문제 표시. 선택 컨트롤 없음. 행은 Tab 정지점이 아니다. 스크롤은 패널 전체가 한다(`docs/design/onboarding.md` 'Column'의 지금 계약). 잘린 탐색이면 목록 아래 한 줄 안내.
  - **등록 중**: "N개 등록 중" 진행 상태, 페이지 잠금, 취소 없음.
  - **실패**: 실패한 루트를 이름과 경로로 말하는 notice와 Retry. 앞서 등록된 루트는 목록에서 등록됨으로 바뀐다. `notice ?? <상태 notice>` 패턴으로 이 단계에서도 오류가 보인다(postmortem 2026-11-14). 포커스는 지금 실패 notice처럼 notice가 받는다(`notice("alert")`, `Onboarding.tsx`). Retry 뒤에는 진행 상태를 거쳐 완료 흐름을 따른다.
  - **첫 실행 Ready**: 등록한 루트를 모두 나열한다. Ready 화면의 "Choose another folder"는 없앤다(루트가 하나여도, 사용자 결정): Ready에 오면 등록이 끝났고 다른 폴더를 골라도 등록이 되돌려지지 않는다. 잘못 고른 프로젝트는 사이드바의 Remove from Doan으로 뺀다. Ready 아래의 안내 줄("Your selected project will be ready on Home.")도 없앤다(사용자 결정).
  - **클론 결과**: 클론 뒤 등록한 루트 목록을 보이고 버튼 하나로 Home(Add Projects) 또는 Ready(첫 실행)로 간다.
  - **잘렸고 못 찾음**: 지금의 설정 패널에 한 줄 안내.
  - 모두 이미 등록됨: 지금처럼 Home.
- 문구는 `clarify` 프리셋으로 드래프트에서 정한다. 의도는 복수다: "이 N개 프로젝트를 추가한다". 지금의 단수 문구("Add project", "Your project is ready", "Your selected project will be ready on Home.")가 여러 루트에서 맞는지 드래프트에서 정한다.
- 선택 카드("Repositories in this folder", "Your projects")의 라디오와 썸네일은 제목 첫 줄이 아니라 카드 세로 중앙에 둔다(사용자 결정, 출시 `.ob-choice { align-items: flex-start }`를 바꾼다). `docs/design/onboarding.md` 'Choice cards'를 구현 때 고친다.
- 완료 뒤 Home composer와 사이드바 강조는 대표 루트(지금 `{ ok: true, root }` 경로 그대로).

## 순수 함수 (`/tdd` 대상)

- Go `findBelow(fs.FS, limits)`: 루트 수집, 루트 안의 루트, 일반 파일이 아닌 `config.json`, 내려가지 않는 폴더 규칙(`.git` 파일·폴더·링크), 상한과 `truncated`, 읽기 실패(`fstest.MapFS`로는 `EACCES`를 못 만들므로 래핑 FS, 그리고 실제 파일 시스템 `chmod` 케이스 하나).
- Go 탐색 판정: Git 밖, `git_unreadable`, HOME, HOME 위, HOME의 dotfiles `.git`.
- TS `folderState`의 `below`/`belowTruncated` 읽기(잘못된 모양은 `cliError`, 필드 없음은 지금과 같음, `--below`의 `usage_error`는 탐색 안 함).
- TS `rootsToRegister(shown, registered)`: 대표와 순서, 지금 등록된 루트 제외, 모두 등록됨.
- TS 대표 루트 고르기: 깨진 루트를 건너뜀, 모두 깨짐.
- TS `projectStep`의 여러 루트 후보 상태 전이(목록, 등록 중, 실패와 Retry, stale 재검사, Ready·클론 결과).

## 형식·규칙·결정 영향

- 형식: CLI envelope v1 error와 app-socket v2 inspection·select·실패 코드에 선택 필드, `v` 그대로(위 '형식').
- 규칙(ARCHITECTURE §1 Conventions, `doan check`): 없음.
- 결정: ARCHITECTURE 'The app's folders'의 "Discovery stays in Go only"를 지킨다(탐색과 루트 설정 판정은 Go, 앱은 결과만 읽는다). Git 명령을 쓰지 않는다(파일 시스템만 본다, PRODUCT §3 Out of scope 6). PRODUCT §5 item 0·1의 "한 번에 프로젝트 하나"를 "고른 것 하나에 그 저장소의 루트 전부"로, item 0 'Doan files'의 "Cloning with Keep out of Git into a repository whose Doan files are already committed applies the mode after the clone"을 "설정이 있는 저장소는 커밋된 설정을 따르고, 클론 화면의 선택은 새로 설정할 때만 쓴다"로 바꾼다(사용자 결정, tasks 마지막에 반영).
- `/agent-eval`: 터미널 온보딩의 inspect·select 출력이 바뀌므로 필요하다. 기존 온보딩 시나리오(`eval/scenarios/O2`, `O3`)에 여러 루트 저장소 fixture를 더하거나 시나리오 하나를 추가해, 에이전트가 등록될 루트를 사람에게 알리고 select하는지 본다(tasks 13).

## postmortem에서 가져온 함정

- 2026-12-02 "Doan roots in two subfolders of one repository showed as one project": 두 루트를 가진 한 저장소 fixture로 등록과 사이드바 그룹을 함께 고정한다. `git.common`만 비교하지 않는다.
- 2026-10-25 "An unreadable add pick was offered for set-up as a folder without repos": 읽지 못한 폴더를 "루트 없음"으로 읽지 않는다. 읽기 실패는 `belowTruncated`로 알리고 화면이 그 사실을 보인다.
- 2026-10 "subfolder of a failing repo" 재루팅: 대표 루트는 `--repo`로 다시 읽어 `result.root`가 그 경로인지 확인하고 다른 루트를 채택하지 않는다(`confirmProject` 규칙). 나머지 루트는 CLI가 준 절대 경로 그대로 저장한다.
- 2026-11-14 `ProjectScreen` 실패 위치: 여러 루트 목록·등록 중·Ready·클론 결과 단계도 `notice ?? <상태 notice>` 패턴으로 오류를 보인다. `rg -n "this\.failed\(" app/src/renderer/projectStep.ts`로 실패가 떨어지는 단계를 확인한다.
- 2026-11 같은 이름의 두 루트(postmortem 2026-11.md:756): 목록, 실패 notice, Ready·클론 결과가 경로로 구분한다.

## PoC

- Go 탐색 PoC로 로컬 디스크에서 각 트리를 3회 측정했다. `app/node_modules`가 있는 이 저장소에서는 520개 폴더를 방문해 하위 루트 25개를 찾았고 15~65ms가 걸렸다. 합성 트리는 시작 폴더 아래에 각각 20,000개와 50,000개의 폴더를 뒀다. 두 트리 모두 시작 폴더를 포함해 20,000개를 방문하고 루트 2개를 찾은 뒤 잘림을 표시했다. 각각 491~531ms, 488~568ms가 걸렸다. 탐색 시간만 잰 값으로, 세 트리 모두 1초 목표를 충족했다. 시간 상한 값도 여기서 정한다.

## 한계

- 상한에 걸려 잘렸고 루트를 하나도 찾지 못하면, 안내 한 줄과 함께 고른 폴더의 설정 패널이 뜬다. 상한 너머에 루트가 있는 아주 큰 저장소에서는 루트가 하나 더 생길 수 있다. 막으면 큰 저장소를 설정할 길이 없어지므로 받아들인다. PRODUCT에 적지 않고 BACKLOG에 남긴다.
- 고른 폴더 위에 루트가 없을 때는 고른 폴더 아래만 본다. `repo/apps`를 고르고 `repo/.doan`이 없으면 `repo/docs/.doan`은 찾지 않는다(위에 루트가 있으면 그 루트 아래를 보므로 찾는다).
- 클론한 저장소가 루트를 최대 상한 수만큼 심을 수 있고, 모두 자동 등록되어 창 포커스마다 `ls`로 읽힌다. 클론과 함께 오는 설정을 믿는 지점이다(postmortem 2026-11.md:861). BACKLOG에 남긴다.
- `roots`를 밝히지 않는 오래된 소켓 클라이언트의 select는 대표 루트만 등록한다.

## 드래프트 확정

- `.doan/canvases/repo-roots-add.html`(프레임 10개)을 사용자가 앱에서 보고 확정했다. 선택 카드 세로 중앙 정렬 수정을 포함한다. 드래퍼가 정한 것(부모 폴더는 라디오 아래에 고른 저장소의 루트 목록, 등록 중에도 목록 유지, 저장 실패 뒤 앞선 루트는 "Already added", 클론 결과는 "Go to Home" 하나, 잘림 안내는 보조 문구)과 출시 문구 변경("Add N projects", "Your projects are ready")도 함께 확정됐다.

## 드래프트 요청

- 캔버스: `.doan/canvases/repo-roots-add.html`, id `repo-roots-add`, 너비 1440.
- 프레임:
  - `add-found-roots`(Add Projects: 저장소 루트를 골랐고 아래 루트 3개, 그중 1개 이미 등록, 1개 설정 깨짐, 이름이 같은 `apps/web`·`packages/web` 한 쌍)
  - `add-found-roots-many`(루트 12개, 패널 스크롤)
  - `add-found-roots-truncated`(잘린 탐색 안내가 있는 목록), `setup-truncated`(잘렸고 못 찾음, 설정 패널의 안내)
  - `add-found-roots-registering`(등록 중)
  - `add-found-roots-error`(등록 중 하나 실패, 실패한 루트를 말하는 notice와 Retry)
  - `add-parent-repo-roots`(부모 폴더 목록에서 저장소 하나를 고른 뒤의 루트 목록)
  - `clone-added-roots`(클론 뒤 등록한 루트 목록)
  - `onboarding-ready-roots`(첫 실행 Ready 화면에 등록한 루트 여러 개)
  - `clone-choice-note`(클론 화면: Doan files 선택이 Doan이 설정되지 않은 저장소에만 쓰인다는 문구)
- 제약: 지금 Add Projects·Project step의 후보 화면(`ProjectChoice`, "Repositories in this folder")과 같은 자리·구성 요소를 쓰고, 선택 컨트롤 없이 목록만 보인다. 문구는 `clarify` 프리셋.
