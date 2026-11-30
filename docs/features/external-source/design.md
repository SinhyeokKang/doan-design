# 외부 소스 저장소 연결 — design

## 결정 (사람이 정함)

- **D1. clone 없음**: Doan은 소스를 clone하지 않는다. 연결은 사람이 고른 기존 폴더(Locate folder)로만 한다. PRODUCT §3 Out of scope 6의 clone 예외는 넓히지 않는다.
- **D2. 기기별 연결**: `<common git dir>/info/doan-source`에 둔다(Keep out of Git의 `info/exclude`와 같은 방식). 같은 저장소의 worktree가 함께 쓴다. Doan 폴더는 git 저장소여야 한다.
- **D3. 가상 경로**: 소스 파일은 어디서든 `.doan/source/<p>`로 적는다(캔버스 링크는 캔버스 기준 상대 경로 `../source/<p>`). 서버·`check`·`export`가 연결 파일로 이것을 `<소스 폴더>/<p>`로 푼다. 기존 키(`tokenCss`, `serve`)의 의미는 바뀌지 않는다.
- **D4. 에이전트**: cwd는 Doan 폴더다. 소스는 provider별로 넘기고(아래 '영향받는 구성 요소' app main) 에이전트가 읽고 고칠 수 있다. 소스의 하네스는 가이드가 읽으라고 지시한다. P1에서 Claude·Codex·Copilot(ACP)은 소스의 `AGENTS.md`·`CLAUDE.md`를 자동으로 읽지 않았고, Antigravity만 `AGENTS.md`를 자동으로 실었다. `/agent-eval` 결과가 나쁘면 cwd를 소스로 바꾸는 방안을 다시 검토한다.
- **D5. 개수**: 하나. config는 배열 `sources`(최대 1개).
- **D6. 설정 흐름**: 최상위 단위는 Doan 폴더다. 앱 폴더 → 'Doan files' 세 radio → Separate folder일 때 Doan 폴더 위치. Separate folder의 `.doan/`은 커밋 대상(Include in Git)이다.
- **D7. Doan 폴더 고르기**: Doan 폴더 줄은 Separate folder radio 행 안에 아코디언으로 열리는 중첩 카드다(바깥 카드보다 한 단계 작은 corner·padding, 라벨 열에 맞춤). 빈 상태 없이 기본값 `<repository>-doan`(앱 폴더와 같은 상위 폴더, "New folder" 캡션)을 바로 채우고, Add project가 그 폴더를 만든다. 같은 카드 안에 "Doan will add to this folder:" 목록을 둔다. 바꾸기는 Change 버튼 하나이고, 메뉴로 New Folder…(저장 패널)와 Choose Existing Folder…(폴더 선택)를 연다. 기본 위치가 이미 있으면 같은 소스의 Doan 폴더는 기존 폴더로 받고, 그 밖에는 이름에 번호를 붙인다(`storefront-doan-2`).
- **D8. 앱 폴더 바꾸기**: 설정 패널의 "Choose another folder" 버튼(카드 아래)을 없애고, 고른 앱 폴더 줄의 체크 표시 자리에 Change 버튼을 둔다. 두 폴더 줄이 같은 모양이 된다. 이미 나간 설정 패널(Include in Git·Keep out of Git)에도 적용되는 변경으로, 이 feature에 포함한다.
- **D9. 저장소 URL 옆 버튼**: URL로 찾은 폴더 패널과 clone 화면에서 읽기 전용 URL 입력은 그대로 두고, 패널 아래쪽에 있던 버튼 묶음을 URL 입력 바로 아래로 옮긴다. clone 화면은 "Already have this repository?" 문구를 없애고 Choose existing folder를 "Use a copy on this Mac"으로 바꿔, Use a copy on this Mac · Edit repository URL 두 버튼만 둔다. URL로 찾은 패널은 Edit repository URL만 둔다. 두 화면 모두 URL 묶음(URL과 그 아래 버튼)과 그 아래 설정 사이에 1px 중립 구분선을 둔다. 이미 나간 화면이 바뀌는 변경으로, 이 feature에 포함한다.
- **D10. 설정 패널의 바깥 박스**: 로컬 폴더와 URL로 찾은 폴더의 설정 패널에서 바깥 테두리 박스를 없애고 clone 화면처럼 페이지에 바로 놓는다(박스 → 카드 → 중첩 카드의 3단 중첩을 2단으로 줄인다). 패널 안내 문장("Doan will add its project configuration…")도 모든 상태에서 없앤다. Doan files 설명과 "Doan will:" 목록이 같은 내용을 더 정확히 말한다. 이미 나간 화면이 바뀌는 변경으로, 이 feature에 포함한다.
- **D11. 앱 폴더에 GitHub 저장소가 여럿일 때**: 앱 폴더의 GitHub remote가 서로 다른 저장소를 둘 이상 가리키면 Doan은 하나를 골라 주지 않는다. 같은 저장소를 가리키는 remote는 하나로 세고, GitHub가 아닌 remote는 빼고 센다. 저장소가 하나면 아래 줄은 없다.
  - Separate folder의 Doan 폴더 카드에서 폴더 줄과 "Doan will:" 사이에 'Source repository' 줄을 둔다. 폴더 줄과 같은 모양(20px 자리의 branch 아이콘, 이름 위·캡션 아래, 끝에 sm subtle 버튼)이고 들여쓰지 않는다. 고르는 일은 경고가 아니라 설정이므로 notice로 두지 않는다.
  - 고르기 전: "Choose the source repository" / "This folder has 2 GitHub remotes."(서로 다른 저장소 수)와 Choose 버튼. 카드는 기본 폴더와 함께 바로 보이고, "Doan will:" 목록은 "the repository you choose"라고 쓰며, Add project는 비활성이다. 기본 선택은 없다.
  - 메뉴: Change 메뉴 프리미티브를 버튼 끝에 맞춰 연다. 머리말은 없다. 행은 앱의 두 줄 단일 선택 행(Model 메뉴 Default 행)이다. branch 아이콘, `owner/repo`와 그 아래 캡션의 remote 이름(한 저장소에 remote가 여럿이면 쉼표로 잇는다), 체크 칸 순이고 `.git/config` 순서를 따른다.
  - 고른 뒤: 줄은 저장소 이름과 "Source repository", 버튼은 Change다. 목록이 그 저장소를 쓰고 Add project가 켜진다. 다른 행을 고르면 체크·줄·목록이 바뀌고, 폴더가 아직 기본값이면 기본 폴더 이름도 고른 저장소 이름을 따른다. 고르기 전 기본 폴더 이름은 `.git/config`에서 첫 GitHub remote의 저장소 이름이다.

- **D12. CLI 최초 연결**: `doan config --source-folder`와 `doan init --source-folder`는 서로 다른 GitHub 저장소가 여럿이면 후보를 오류에 표시한다. 후보 중 하나를 `--source-remote <owner/repo>`로 지정해야 연결한다. 저장소가 하나면 추가 옵션 없이 연결한다.

- **D13. 기존 프로젝트의 저장 모드**: Keep out of Git 프로젝트도 외부 소스를 연결할 수 있다. 연결 뒤 같은 소스로 `init`을 다시 실행해도 local 모드를 유지한다. 새 Separate folder 프로젝트는 Include in Git으로 만든다.

- **D14. Project Settings의 최초 연결**: Choose folder에서 고른 폴더에 서로 다른 GitHub 저장소가 여럿이면 그 버튼에서 D11과 같은 메뉴를 연다. 저장소를 선택하면 연결하고, Escape로 닫으면 연결을 취소한다. 기존 소스를 다시 찾거나 폴더를 바꿀 때는 config의 remote를 따른다.

- **D15. 공개 온보딩 v2의 clone**: 앱과 CLI 모두 URL·destination 기반 clone 검사와 실행에 `doanFolder`를 전달할 수 있다. 응답의 계획과 변경 목록은 앱에서 확인한 Separate folder 설정과 일치해야 한다.

## 열린 질문 (사람이 정해야 함)

3. **GitHub URL로 들어온 경우**('Already on your Mac' 패널, clone 화면). 추천: URL이 저장소를 정하므로 'Source repository' 줄을 보이지 않고 URL의 저장소를 쓴다.

## 진행자 판단 (근거)

- **config `v` 2**: `sources`를 모르는 이전 빌드는 어차피 config를 거부한다(`additionalProperties: false`). `v`를 올리면 `invalid_config` 대신 기존 `unsupported_version` 경로(`cli/internal/repo/config.go:31-35`)로 분명하게 거부된다. `sources`가 없는 config는 계속 `v` 1로 쓴다(ARCHITECTURE §11 규칙에 맞는지 구현 첫 task에서 확인).
- **연결 파일은 Go만 읽는다**: 앱은 상태를 `ls`에서만 받는다(postmortem 2026-10-22, TS에서 루트 규칙을 다시 만들지 않는다). 그래서 공유 스키마 없이 `info/exclude` 쌍처럼 ARCHITECTURE §12에 규칙만 적는다.
- **remote 일치**: 폴더의 remote 중 하나라도 config의 remote와 같으면 맞다(origin에 한정하지 않는다). 그래서 처음 연결할 때 어느 저장소를 config에 적는지가 팀원 연결을 정한다(D11).
- **소스 위치 제한**: git 최상위여야 하고, Doan 폴더와 같거나 서로 포함하면 안 되며, userData 안이면 안 된다. 연결 시점과 읽을 때마다 realpath로 판정한다.
- **socket**: `storage`는 `repo`|`local` 그대로 두고 선택 필드 `doanFolder`를 더한다. 변경 목록 enum `changes`(`schema/app-socket.v2.schema.json`)에 새 label을 더한다.

## 상태

| `source.state` | 프로젝트 notice | Project Settings 'Source repository' | 캔버스 notice |
|---|---|---|---|
| (sources 없음) | 없음 | "No source repository." + Choose folder | 없음 |
| `mapped` | 없음 | 저장소 · 폴더 경로 + Change · Remove | 없음 |
| `not_mapped` | "This project's source, <owner/repo>, isn't linked on this Mac." + Locate folder | 같은 문구 + Locate folder · Remove | "Source files can't load until the source is linked." |
| `missing` | "Source folder not found at <path>." + Locate folder | 같은 문구 + Locate folder · Remove | 같은 캔버스 문구 |
| `mismatch` | "<path> is a different repository than <owner/repo>." + Locate folder | 같은 문구 + Locate folder · Remove | 같은 캔버스 문구 |

- Locate folder와 Choose folder는 macOS 폴더 sheet다. 고른 폴더가 거부되면(최상위 아님, remote 불일치, Doan 폴더와 겹침) 그 이유 문장이 다음 시도까지 상태 줄 자리를 대신하고(danger 잉크) 포커스가 그 줄로 간다. 프로젝트 notice도 같다.
- 쓰는 동안 페이지는 잠기고 Saving/Saved 한 줄을 보인다(Doan files 규칙과 같다). 바뀐 뒤 열린 캔버스는 다시 불러온다.
- Remove는 확인 대화상자: "Remove the source repository? Canvases will no longer load source files. The folder on disk stays." Cancel · Remove.
- notice는 포커스를 가져가지 않고, 버튼은 같은 무게로 Tab 순서에 있다(PRODUCT §5 notice 규칙).
- 캔버스가 열린 채 소스 폴더가 사라지면 캔버스는 그대로 열려 있고 캔버스 notice가 뜬다. 폴더가 돌아오면 notice가 사라지고 다시 불러온다.
- 프로젝트 목록에서 Separate folder 프로젝트 행은 "Source: <path>" 캡션을 단다.

## 초안 요청

- 캔버스: `.doan/canvases/external-source.html`, id `external-source`. 기존 화면은 `doan-add-projects.html`·`doan-onboarding.html`·`doan-project-settings.html`과 `docs/design/project.md` 'Where Doan files are kept'·'Project Settings page'대로 복사한다.
- 프레임:
  - `setup-separate`: 설정 패널(Add Projects 기준)의 'Doan files' 세 radio. Separate folder 선택 시 Doan 폴더 위치 줄(Choose folder)과 변경 목록. 타일: 위치가 git 저장소일 때, 아닐 때(저장소 생성 포함), 위치에 이미 `.doan/`이 있을 때, 고른 앱 폴더에 GitHub remote가 없어 Separate folder를 고를 수 없을 때.
  - `settings-source`: Project Settings 'Source repository' 절. 타일: sources 없음, 고른 폴더에 GitHub 저장소가 여럿일 때 Choose folder 메뉴 열림(D14), `mapped`, `not_mapped`, `missing`, `mismatch`, 고른 폴더 거부 오류 줄, Saving/Saved, Remove 확인 대화상자.
  - `source-notices`: 프로젝트 notice(`not_mapped`·`missing`·`mismatch`)와 캔버스 notice, 프로젝트 행의 "Source: <path>" 캡션.
  - `setup-multiple-remotes`: D11, 고르기 전. 타일: 메뉴 닫힘, 메뉴 열림.
  - `setup-remote-selected`: D11, 고른 뒤. 타일: 메뉴 닫힘, 메뉴 다시 열림(체크 하나).
- 문구는 '상태' 표를 따른다. 표에 없는 문구가 필요하면 그리기 전에 묻는다.
- **확정**: 프레임 01–05 모두 2026-11-30에 사람이 확정했다(04·05는 D11, 02의 Choose folder 메뉴 타일은 D14). 초안이 D7–D11과 이 문서보다 자세한 곳(문구, 간격, 접근성 이름)은 초안을 따른다.

## 영향받는 구성 요소

- **형식**
  - `schema/config.v2.schema.json`: `v` 2, `sources`(배열, 최대 1개, 항목 `{remote}`, `remote`는 `github.com/<owner>/<repo>` 정규형). `tokenCss`·`serve` 경로 규칙에 `.doan/source/` 접두사 허용. fixture는 TS와 Go가 함께 읽는다.
  - `schema/fixtures/git-remote/cases.json`: `.git/config` remote 읽기(include, 조건부 include, owner/repo 대소문자, linked worktree의 commondir) — TS `gitConfig.ts`와 새 Go 파서가 함께 읽는다.
  - `ls` `result`: `source` `{remote, path?, state}`. 기존 `result.scope`는 Doan 루트 그대로이고 소스 scope는 `source.scope`로 따로 둔다.
  - app-socket v2: 선택 필드 `doanFolder`, `changes` 새 label.
- **CLI (Go)**
  - `cli/internal/repo/config.go`·`formats`: v2와 `sources`.
  - 새 remote 파서(TS `app/src/main/onboarding/gitConfig.ts`·`repository.ts`의 Go 대응).
  - 연결 파일 읽기·쓰기(`storage.go`의 `info/exclude` 처리 방식 재사용).
  - `scope.go`·`resolve.go`: `.doan/source/` 접두사를 소스 루트로 푸는 경로. 소스 루트에도 realpath 포함 검사와 `.git`·`.env` 보류(`Withheld`)를 적용한다.
  - `check`: 접두사 경로 해석, 연결이 없으면 경고 `source_not_mapped`를 내고 소스 경로 검사만 건너뛴다. finding의 `path`는 `.doan/source/…`로 적는다.
  - `export`: 도달한 파일이 소스에 있고 연결이 없을 때만 거부한다. 담는 위치는 `.doan/source/…`다.
  - `doan config --source-folder <path>` / `--clear-source`, `doan init --source-folder`. §12의 "`--git-init`은 `--storage local`과만" 규칙을 Separate folder 설정에 맞게 넓힌다.
- **app (main)**
  - `serve/server.ts`: `.doan/source/` 요청을 `ls`가 준 소스 경로로 풀고, 루트별로 realpath·`relInside`·보류를 적용한다.
  - `watch.ts`: 소스 scope 항목의 `servedRev` 감시(소스 루트 기준). 연결 파일은 감시하지 않고, 앱의 `doan config` 뒤와 창 포커스 때 `ls`를 다시 읽는다.
  - `conversation/prepare.ts`·`runners.ts`·`acpRunner.ts`·`permissionMode.ts`: 소스 전달은 P1대로 provider별로 한다. Claude는 SDK `additionalDirectories`, Codex는 `workspaceWrite`일 때 writable root(Doan `doan-workspace` 프로필에서 turn마다 바꿀 수 있는지는 구현 전에 확인), Antigravity는 `session/new`의 `additionalDirectories`, Copilot은 넘길 수단이 없어 넘기지 않는다(소스 접근마다 승인 요청, Full access는 묻지 않음). Cursor는 미검증이다. 대화 화면의 경로 라벨은 소스 파일을 `source/<p>`로 보인다.
  - `onboarding/projectAdder.ts`: `doanFolder` 계획과 변경 목록. 계획에 고른 저장소(D11)가 들어가고, 고르기 전에는 Add project를 받지 않는다.
- **app (renderer)**: 설정 패널의 세 번째 radio와 Doan 폴더 위치, D11 'Source repository' 줄과 메뉴, Project Settings 'Source repository', 프로젝트·캔버스 notice, 프로젝트 행 캡션.
- **skill·guide·eval**: `doan` 스킬 stub·guide에 D3·D4 규칙. `eval/`에 소스 연결 저장소 scenario. `/agent-eval` 대상이다.

## 순수 함수 (`/tdd` 대상)

- Go: `parseRemotes(gitConfig)`·`normalizeRemote`, `sourceState(config, mapping, folderFacts)`, `resolveSourcePath(doanRoot, sourceRoot, p)`(접두사 판정과 포함 검사), `sourceScope(config, sourceRoot)`, `parseSourceMapping`/`formatSourceMapping`, `sourceFolderRefusal(doanRoot, folder, facts)`.
- TS: `sourceNoticeState(lsResult)`, `agentDirectories(provider, mode, sourcePath)`, `sourceLabel(path, sourcePath)`.
- TS(설정 흐름): `sourceRepositories(remotes)`(GitHub만, 같은 저장소는 하나로, `.git/config` 순서; D11 줄을 보일지와 메뉴 행), `defaultDoanFolder(remote, appFolder, existing)`(`<repository>-doan`, 번호 붙이기, 같은 소스 Doan 폴더 받기; 고르기 전에는 첫 GitHub 저장소), `separateOutcomes(plan)`("Doan will:" 줄 선택, 고르기 전 "the repository you choose").

## 규약 영향

- ARCHITECTURE §1 규약 6·7: 소스 파일은 `.doan/source/` 접두사로 적는다.
- `doan check` 새 코드 `source_not_mapped`(경고).

## 결정 영향

- **serving scope와 sandbox iframe (ARCHITECTURE §3)**: 가상 접두사 하나만 더한다. 소스 경로는 기기별 연결 파일에만 있고 config에는 remote만 있으므로, clone으로 들어온 config가 임의 폴더를 열 수 없다. 소스 루트에도 realpath 포함 검사와 보류 규칙을 적용한다.
- **Git 작업 (PRODUCT §3 Out of scope 6)**: 새 git 명령은 없다. remote는 `.git/config`를 직접 읽는다(ARCHITECTURE §13). Separate folder의 저장소 생성은 기존 `git init` 예외("a folder in no Git repository is set up")에 든다. ARCHITECTURE §12의 `--git-init` 조건만 넓힌다.
- **세션 기록**: cwd와 루트는 Doan 폴더 그대로다.
- **fence (ARCHITECTURE §7)**: userData 밖은 지금도 열려 있다. 소스가 userData 안이면 연결을 거부한다.

## PoC 의존

- **P1. provider별 추가 디렉터리**: 완료(Cursor 제외). 결과는 tasks.md 'PoC 결과'.

## 참고한 postmortem

- 2026-11-18 serving scope가 설정된 경로를 그대로 받음(`docs/postmortem/2026-11.md:830`): config에는 remote만, 경로는 기기별 파일에만.
- 2026-10-31 링크된 기본 폴더(`2026-10.md:10`), 2026-10-24 링크된 설정 폴더 거부(`2026-10.md:659`): 소스 폴더와 상위의 링크는 realpath로 확정한다.
- 2026-10-22 TS에서 루트 추측(`2026-10.md:824`): 상태는 `ls`만 정한다.
- 2026-10-25 저장소 설정 helper 실행(`2026-10.md:439`): remote는 git을 실행하지 않고 읽는다.
- 2026-10-22 served 폴더 재생성 뒤 live reload 멈춤(`2026-10.md:834`), 루트 감시 이벤트 필터(`:843`), 2026-10-27 삭제된 폴더로 이동(`:181`): 소스 감시.
- 2026-11-26 형제 호출 지점 누락(`2026-11.md:285`): server·check·export를 함께 고친다.
- 2026-11-15 저장소 Claude 설정이 fence 밖에서 실행(`2026-11.md:1108`): 소스의 하네스는 읽기만 하고 실행하지 않는다.

## 참고한 design preset

- `shape`: 기존 화면(설정 패널, Project Settings, notice)에 더하므로 기존 시각 체계를 따른다.
