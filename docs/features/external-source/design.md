# 외부 소스 저장소 연결 — design

## 결정 (사람이 정함)

- **D1. Clone 예외**: config에 적힌 소스 remote를 clone하는 진입점을 PRODUCT §3 Out of scope 6의 예외에 더한다. 사람이 확인한 위치로, 기존 Git 자격 증명만 쓴다.
- **D2. 기기별 연결 위치**: Doan 저장소의 `<common git dir>/info/doan-source`. Keep out of Git이 `.git/info/exclude`로 기기별 상태를 두는 것과 같은 방식이며, CLI와 앱이 함께 읽는다. Doan 프로젝트가 git 저장소가 아니면 소스를 설정할 수 없다.
- **D3. 경로 기준**: 소스가 연결되면 `tokenCss`, `serve`, `data-doan-implements`는 모두 소스 루트 기준이다. `.doan/canvases`·`ds`·`assets`는 Doan 루트 기준이다.
- **D4. 에이전트**: cwd는 Doan 루트 그대로다. 소스 폴더는 provider의 추가 디렉터리로 넘기고, 에이전트는 소스를 읽고 고칠 수 있다(쓰기는 권한 모드를 따른다). 세션 기록의 '같은 프로젝트 루트' 규칙은 바뀌지 않는다.
- **D5. 개수**: 이번에는 하나. 형식은 여러 개로 늘릴 수 있게 배열로 두고 최대 1개로 제한한다.
- **D6. 설정 흐름**: 최상위 단위는 여전히 Doan 폴더다(프로젝트 목록·대화·화면 상태가 이 루트를 키로 쓴다). 첫 실행과 Add Projects는 앱(소스) 폴더나 GitHub URL을 먼저 받고, 'Doan files'를 세 radio로 늘린다: Include in Git · Keep out of Git · Separate folder. Separate folder일 때만 Doan 폴더 위치를 묻고, 그곳에 `init`한 뒤 처음 고른 폴더를 소스로 연결한다. git 저장소가 아닌 위치는 기존 `git init` 예외(PRODUCT §3 Out of scope 6)의 동의 흐름을 따른다.

## 영향받는 구성 요소

- **형식**
  - `schema/config.v1.schema.json`: 선택 키 `sources`(배열, 최대 1개, 항목 `{remote}`; `remote`는 `github.com/<owner>/<repo>` 정규형). config는 `additionalProperties: false`라 이 키를 모르는 이전 빌드는 `invalid_config`로 거부한다. `v`를 올릴지는 ARCHITECTURE §11 규칙으로 `/feature-review`에서 정한다(현재 안: `v` 1 유지, 선택 키 추가).
  - 새 공유 형식 `schema/doan-source.v1.schema.json`: `<common git dir>/info/doan-source`의 `{v, remote, path}`(`path`는 절대 경로). TS와 Go가 함께 읽으므로 fixture를 둔다(`schema/fixtures/doan-source/`).
  - `doan ls` `result`: `source` 객체(`remote`, `path?`, `state`: `mapped` | `not_mapped` | `missing` | `mismatch`). `result.scope`는 루트를 구분해 담는다.
- **CLI (Go)**
  - `cli/internal/repo/config.go`·`formats`: `sources` 파싱.
  - `cli/internal/repo/`: 연결 파일 읽기·쓰기(`storage.go`가 `info/exclude`를 다루는 방식 재사용), 소스 폴더의 remote 확인(`git_parse.go`의 `.git` 읽기 재사용, git 명령 없음).
  - `scope.go`·`resolve.go`: 소스 루트를 두 번째 기준으로 받는다. `tokenCss`·`serve`는 소스 루트 안(`Inside`)이어야 하고, `.git`·`.env` 보류 규칙은 소스에도 적용한다.
  - `check`: `data-doan-implements`와 토큰 해석을 소스 루트로 옮긴다. 연결이 없으면 새 경고 `source_not_mapped`를 내고 소스 기반 검사(토큰, implements, 소스 CSS)를 건너뛴다.
  - `export`: 같은 scope로 소스 파일을 담는다. 소스가 연결되지 않았으면 거부한다.
  - `doan config --source-folder <path>` / `--clear-source`: 폴더의 remote를 읽어 config `sources`와 연결 파일을 쓴다. config에 이미 같은 remote가 있으면 연결 파일만 쓴다. remote가 다르면 거부한다.
- **app (main)**
  - `serve/server.ts`: 폴더 항목마다 두 번째 실제 루트와 folder key를 둔다. URL은 어느 루트인지 담는다. realpath·`relInside`·보류 규칙은 루트마다 적용한다.
  - `onboarding/clone.ts`의 `runClone`을 재사용하는 소스 clone 경로(프로젝트 선택·`.doan` 설정 단계 없음).
  - `conversation/prepare.ts`·`runners.ts`·`acpRunner.ts`: 연결된 소스를 추가 디렉터리로 넘긴다(Claude `--add-dir`, Codex writable root·추가 디렉터리, ACP는 PoC로 확인).
  - 소스 상태 감시: 연결 파일과 소스 폴더가 사라지거나 바뀌면 `ls`를 다시 읽는다.
- **onboarding (app main·CLI·app-socket v2)**: `projectAdder.ts`의 inspect·select·clone 계획에 `storage: "separate"`와 Doan 폴더 위치를 더한다. 계획의 변경 목록(`plannedChanges`)에 "Doan 폴더 생성·`init`·소스 연결"을 보인다. `doan onboarding project inspect|select|clone`과 `schema/app-socket.v2.schema.json`의 `storage`에 값이 늘어나므로 socket 형식 변경이다(`v` 판단은 ARCHITECTURE §11). `doan init`에 소스 연결 인자(예: `--source-folder`)를 더해 Doan 폴더 쪽에서 한 번에 설정한다.
- **app (renderer)**
  - 첫 실행·Add Projects 설정 패널(`projectStep.ts` 등): 'Doan files' 세 번째 radio와 Doan 폴더 위치 선택.
  - Project Settings: 'Source repository' 절(설정 안 됨 / 연결됨 + 폴더 경로 / 연결 안 됨). Choose folder…, Clone…, Remove.
  - 프로젝트 notice: 소스가 연결되지 않았거나 사라졌을 때 Locate folder…와 Clone…. 캔버스 notice는 소스 파일을 읽지 못한다는 상태를 보인다.
- **skills**: `doan` 스킬 stub·guide에 "소스가 있으면 코드 경로는 `doan ls`의 `source.path` 기준"을 적는다. guide·CLI 출력이 바뀌므로 `/agent-eval` 대상이다.

## 순수 함수로 분리할 것 (`/tdd` 대상)

- `normalizeRemote(url) → remote | null`: GitHub https·ssh URL을 `github.com/<owner>/<repo>`로(TS `parseGitHubUrl`, Go 대응).
- `sourceState(config, mapping, folderFacts) → mapped | not_mapped | missing | mismatch`.
- `resolveCodePath(doanRoot, sourceRoot|null, kind, path)`: D3 규칙(코드 경로는 소스, `.doan/*`는 Doan 루트).
- `scopeEntries(config, sourceRoot)`: 루트별 scope 계산.
- 연결 파일 파싱·직렬화(`parseSourceMapping`).
- `sourceNoticeState(lsResult)`: 프로젝트·캔버스 notice 선택.
- 에이전트 실행 인자에 추가 디렉터리 넣기(`agentDirectories(provider, sourcePath)`).

## 형식 변경

- config: 선택 키 `sources` 추가(`v`는 위 결정 대기).
- 새 공유 형식 `doan-source.v1` 스키마와 fixture.
- `ls` 결과의 `source`와 루트별 `scope`. app-socket 메시지는 바뀌지 않는다(PoC에서 달라지면 고친다).

## 규약 영향

- ARCHITECTURE §1 'Conventions' item 6(`data-doan-implements`)의 기준 루트가 소스가 있을 때 바뀐다.
- `doan check` 새 코드 `source_not_mapped`(경고).

## 결정 영향

- **serving scope와 sandbox iframe (ARCHITECTURE §3)**: scope 루트가 둘이 된다. 루트마다 realpath 포함 검사와 `.git`·`.env` 보류를 그대로 적용해, 서버가 연결된 소스 폴더 밖의 파일을 내보내지 않게 유지한다. 연결 경로는 사람이 고른 폴더뿐이고, clone으로 들어온 config는 remote만 적으므로 config가 임의 폴더를 열 수 없다.
- **Git 작업 (PRODUCT §3 Out of scope 6)**: D1로 clone 진입점 하나를 더한다. 그 밖에 git 명령은 실행하지 않는다. remote는 기존처럼 `.git/config`를 직접 읽는다(ARCHITECTURE §13 'Read-only Git metadata').
- **세션 기록 (PRODUCT 'Session identity and paths')**: cwd와 루트는 Doan 루트 그대로라 바뀌지 않는다.
- **fence (ARCHITECTURE §7)**: userData 밖은 지금도 열려 있어 소스 폴더를 새로 열 필요가 없다. 쓰기는 provider 권한 모드와 Codex workspace sandbox의 writable root로 정해진다.

## PoC 의존

- **P1. provider별 추가 디렉터리**: Claude Code `--add-dir`, Codex의 writable root·추가 디렉터리 인자, ACP(Cursor, Antigravity, Copilot)가 cwd 밖 폴더를 읽기·쓰기 작업 범위로 받는지. 각 권한 모드(Ask first, Accept edits, Plan, Full access)에서 소스 폴더 편집이 어떻게 처리되는지 기록한다. 받지 못하는 provider는 절대 경로로 읽기만 되는지, 쓰기가 막히는지 적고 사람에게 알린다.

## 참고한 postmortem

- 2026-11-18 "The serving scope took any configured path…" (`docs/postmortem/2026-11.md:830`): clone으로 들어온 config가 `.git`·`.env`를 내보낼 수 있었다. → config에는 remote만 두고, 경로는 기기별 연결 파일에만 두며, 소스 루트에도 보류 규칙을 적용한다.
- 2026-10-31 "A linked default directory served its unconfigured target" (`2026-10.md:10`): 링크된 폴더. → 소스 루트도 realpath로 확정하고 링크 상위를 포함 검사한다.
- 2026-10-22 "Guessing the repo root in TS…" (`2026-10.md:824`): 루트 규칙을 TS에서 다시 만들지 않는다. → 소스 상태와 scope는 CLI `ls`가 정하고 앱은 읽기만 한다.
- 2026-10-25 "Eval inspection executed repository-configured helpers" (`2026-10.md:439`): remote 확인에 git을 실행하지 않는다. → `.git/config` 파서 재사용.
- 2026-11-14 "A cancelled clone's screen hid the failure…" (`2026-11.md:1183`): 소스 Clone의 취소·실패 표시에 같은 함정이 있다.
- 2026-11-26 "project_not_open and withheld serve fixes missed sibling call sites" (`2026-11.md:285`): scope를 쓰는 곳(server, check, export)을 함께 고친다.

## 참고한 design preset

- `shape`: 기존 화면(Project Settings, notice)에 더하는 기능이라 기존 시각 체계를 그대로 따른다.
