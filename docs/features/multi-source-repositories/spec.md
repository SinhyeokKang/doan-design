# 다중 소스 리포지토리 연결 (Multi-source repositories) — Spec

## 사용자
- **사람**: 하나의 Doan 별도 폴더(Separate folder) 프로젝트에서 여러 소스 리포지토리(예: `web`, `mobile`, `design-tokens`)의 토큰 CSS·에셋·구현 파일을 함께 참조하고, Project Settings에서 각 소스 체크아웃을 연결·재연결·제거하며, 대화 에이전트가 연결된 여러 소스 폴더를 읽고 편집하도록 하려는 사용자.
- **에이전트**: `doan ls --json`, `doan config`, `doan check`, `doan export`와 `doan skill` 가이드를 통해 여러 연결 소스의 로컬 경로와 가상 경로(`.doan/sources/<name>/<path>`)를 파악해 캔버스 작성·검증·내보내기·소스 코드 편집을 수행하는 에이전트(앱 대화 및 외부 터미널 세션).

## 문제
- 현재 Doan의 별도 폴더 프로젝트는 `.doan/config.json` v2(`sources` 배열 `maxItems: 1`)와 단일 가상 경로 `.doan/source/<path>`, 단일 매핑 파일 `.git/info/doan-source`로 소스 리포지토리를 **하나만** 연결할 수 있다(`docs/PRODUCT.md` §3 In scope 5, §5 item 0 'Doan files').
- 웹·모바일·공용 디자인 토큰처럼 코드가 여러 리포지토리에 나뉜 팀은 하나의 Doan 프로젝트에서 각 리포지토리의 토큰 CSS, 에셋, `data-doan-implements` 대상, 에이전트 작업 디렉터리를 함께 연결할 수 없다.

## 완료 조건 (Done when)
1. **공유 설정과 머신별 로컬 매핑**
   - 하나의 Doan 프로젝트(`.doan/config.json` v3)에 여러 GitHub 소스 리포지토리(`name`, `remote`)를 선언할 수 있다. 같은 `remote`나 같은 `name`의 중복 등록은 거부한다.
   - 각 소스는 고유한 별칭 `name`(기본값: `owner/repo`의 `repo` 소문자 정규화, 충돌 시 `-2`, `-3` 접미사; CLI `--source-name` 지정 가능)을 갖는다.
   - 버전 전환 규칙:
     - 소스가 없는 프로젝트는 `v1`을 사용한다.
     - 첫 소스 1개만 연결할 때는 기존처럼 `v2`(`.doan/source/<path>`)를 유지한다(단, `--source-name`을 명시하면 `v3`로 기록한다).
     - `v2` 단일 소스 프로젝트에 두 번째 소스를 추가하면 `v3`로 승격하며, 기존 첫 소스에 기본 `name`을 부여하고 `.doan/config.json`의 `.doan/source/<path>` 항목(`tokenCss`, `serve`)을 `.doan/sources/<first-name>/<path>`로 갱신한다(`v3`에서는 `.doan/source/` 이중 별칭을 두지 않으며, 캔버스 내 `../source/` 링크 갱신 안내를 `guidance`로 반환한다).
     - `v3`에서 소스를 제거해 1개만 남으면 기존 `.doan/sources/<name>/` 캔버스 링크를 보존하기 위해 **`v3`를 유지**한다.
     - 마지막 소스까지 제거해 0개가 되면 **`v1`으로 전환**하며, 기존 `--clear-source` 규칙대로 설정된 `tokenCss`/`serve` 경로는 보존한다.
   - 머신별 로컬 경로 매핑은 Doan 리포지토리의 Git 공용 디렉터리(`<common git dir>/info/doan-source`)에 버전과 함께 저장하며, 리포지토리의 모든 워크트리가 공유한다. 기존 단일 매핑(v1)은 자동으로 읽고 다중 매핑(v2)으로 갱신하며, 쓰기 시 기존 매핑의 다른 `remote` 항목을 보존(upsert)한다.
   - 모든 소스 폴더는 Git 최상위 체크아웃이어야 하며 Doan 폴더, Doan 앱 데이터(`userData`), 그리고 **다른 연결 소스 폴더와 서로 겹치지 않아야** 한다(심볼릭 링크 해석 후 realpath 기준 포함·피포함 불가).
   - 기존 `Keep out of Git` 프로젝트에 소스를 추가·제거해도 스토리지 모드는 그대로 유지한다.
2. **가상 경로·서빙·정적 검사·내보내기**
   - 다중 소스 프로젝트(`v3`)의 에셋·토큰 CSS·`serve`·`data-doan-implements`는 가상 경로 `.doan/sources/<name>/<path>`(캔버스 `.doan/canvases/home.html` 기준 상대 경로 `../sources/<name>/...`)를 사용한다.
   - 앱 로컬 서버는 매핑된 각 소스의 독립 서빙 범위(`scope`) 안에서만 `.doan/sources/<name>/<path>`(v2는 `.doan/source/<path>`)를 서빙하며, `.git`·`.env*`·소스 측 `.doan` 메타데이터 차단과 세그먼트 단위 realpath 격리를 모든 소스에 동일하게 적용한다. 미매핑·누락·불일치 소스는 아무 파일도 서빙하지 않는다.
   - `doan check`는 여러 소스의 `tokenCss`, `serve`, `data-doan-implements`, 스타일시트 경로(및 `doan check <path>` 인자의 `.doan/sources/<name>/...`)를 각 소스 루트에서 검사한다. 사용할 수 없는 소스가 하나 이상 있으면 소스별로 `source_not_mapped` 경고(경로 `.doan/sources/<name>/`, v2는 `.doan/source/`)를 보고하고, 해당 소스를 참조하는 검사만 건너뛰며 다른 정상 소스의 검사는 계속 진행한다.
   - `doan export`는 도달한 여러 소스의 에셋을 가상 경로 기준으로 인라인한다. 캔버스가 참조하는 소스가 미매핑·누락·불일치 상태면 내보내기를 거부하고, 참조하지 않는 다른 소스의 미매핑 상태로는 거부하지 않는다.
3. **CLI 계약 (`doan ls`, `doan config`, `doan init`, `doan skill`)**
   - `doan ls --json`은 설정된 모든 소스의 상태(`mapped` / `not_mapped` / `missing` / `mismatch`), `name`(v3), `remote`, 로컬 `path`(알려진 경우), 독립 `scope`를 `sources` 배열로 반환한다. `v2` 단일 소스 프로젝트는 하위 호환을 위해 `source` 필드도 함께 유지한다.
   - `doan config`는 모두 단일 인자 플래그로 동작한다:
     - 소스 추가: `--add-source <path> [--source-remote <owner/repo>] [--source-name <name>]`
     - 기존 소스 재연결/경로 변경: `--source-folder <path> [--source-remote <owner/repo> | --source-name <name>]` (단일 소스에서는 대상 플래그 생략 가능, 다중 소스에서는 대상 지정 필수)
     - 특정 소스 제거: `--remove-source <name|remote>`
     - 전체 소스 제거: `--clear-source`
   - `doan init --source-folder`는 기존처럼 초기 단일 소스 설정과 동일 소스 재연결만 담당한다(두 번째 소스 추가는 `doan config --add-source`로 일원화).
   - `doan skill` 가이드(`cli/internal/cli/skill.md`)가 다중 소스 경로 규칙과 `doan ls --json` 읽기 방법을 안내하며 기존 문구 압축을 포함해 `skillOutputBudget`(22,000 B) 안에 든다.
4. **앱 UI 및 파일 감시**
   - **Project Settings > Source repositories**:
     - 소스가 0개일 때는 빈 상태와 `Add repository` 버튼을 표시한다.
     - 연결된 각 소스 행은 `v3`에서 `name`·`remote`·상태/로컬 경로(`v2`는 기존처럼 `remote`·상태/로컬 경로)를 표시하고, 행별 버튼(`Change` / `Locate folder` / `Remove`, 각각 대상 소스를 명시한 `aria-label` 포함)을 제공한다. `not_mapped`/`missing`/`mismatch` 행에서도 `name`과 `remote`가 유지된다.
     - `Add repository` 버튼은 소스가 0개면 빈 상태 행에, 1개 이상이면 섹션 제목·설명 영역의 오른쪽 끝에 둔다. 여러 GitHub 리모트가 있거나 탐색이 불완전할 때는 기존 `SourceRepositoryMenu`를 그대로 사용한다(이미 연결된 리모트는 비활성 또는 제외 표시).
     - 쓰기 오류는 행을 덮지 않고 섹션 하단 `role="alert"` 영역에 표시한다. `Saving`/`Saved`는 `Add repository` 앞에 표시한다. `v2`→`v3` 승격 후 `guidance`(기존 캔버스의 `../source/`·`.doan/source/` 경로를 `../sources/<first-name>/`·`.doan/sources/<first-name>/`로 바꾸라는 안내)는 섹션 하단에 표시하고, `Dismiss`를 누르거나 페이지를 떠날 때까지 남는다.
     - `Remove` 확인 다이얼로그는 대상 소스(`name`·`remote`)를 명시하고 해당 소스의 파일만 더 이상 불러오지 않으며 디스크 폴더는 유지된다고 안내한다. 작업 중 페이지 락과 완료/취소/대상 소멸 시 포커스 복귀를 보장한다.
   - **Token CSS / Shared with canvases**: 파일·폴더 선택 시 Doan 폴더와 매핑된 모든 소스 폴더 안의 경로를 선택해 가상 경로로 저장할 수 있으며, 확인 다이얼로그와 오류 안내가 소스 경로를 올바르게 표시한다.
   - **사용할 수 없는 소스가 있는 프로젝트 차단**: 협업자가 소스 없이 작업하지 않도록, 소스가 1개 이상 `not_mapped`/`missing`/`mismatch`이면 앱은 그 프로젝트를 Missing 폴더처럼 problem overlay로 덮는다. Overview와 모든 캔버스가 비활성이 되고 대화를 시작할 수 없으며, 헤더와 사이드바는 쓸 수 있다. overlay의 행동은 소스 수와 관계없이 `Project Settings` 하나다. 마지막 소스가 연결되면 overlay가 사라지고 캔버스를 다시 불러온다. 기존 Overview 공지(`ProjectSourceNotice`)와 캔버스 페이지 배너는 이 overlay로 대체한다.
   - **사이드바**: 같은 조건에서 프로젝트 행의 상태 칸에 overlay와 같은 unlink 아이콘을 표시한다. 툴팁과 행 설명은 overlay 제목이다. 모든 problem 상태 칸(Missing 등 포함)의 색은 `--text-subtle`에서 `--text-warning`으로 바꾸고, 칸의 아이콘은 지금처럼 그 종류의 overlay 아이콘을 쓴다.
   - **CLI는 그대로**: `doan check`의 `source_not_mapped` 경고와 `doan export`의 거부 규칙은 바꾸지 않는다. 차단은 앱 화면에서만 한다.
   - **파일 감시(`watch.ts`)**: 매핑된 모든 소스의 서빙 에셋과 모든 알려진 소스의 Git 메타데이터·일반 include 파일(끊긴 심볼릭 링크 타깃 포함)을 감시하며, 같은 부모 디렉터리를 공유하는 여러 소스의 이벤트를 빠뜨리지 않고 `ls`와 캔버스 서빙을 갱신한다.
5. **에이전트 대화 런타임**
   - 매핑된 모든 소스의 정규화된 경로를 프로바이더 정책에 따라 전달한다(Claude Code `additionalDirectories`, Antigravity ACP `additionalDirectories`, Codex Accept edits `doan-workspace` 프로필 — Doan 연결은 `userData` fence를 유지하고 리터럴 인코딩 불가 경로만 생략, 레거시 외부 실행은 `writableRoots`; Cursor·Copilot은 기존 정책 유지).
   - Home·Docked 컴포저의 프로바이더 안내(`sourceProviderNote`)는 매핑된 소스가 1개 이상일 때 기존처럼 표시하며(2개 이상이면 복수형 문구), 매핑된 소스 목록이 바뀌면 다음 턴에 새 프로세스를 시작한다.
   - 스레드 활동 요약 경로는 각 소스의 별칭을 붙여 `sources/<name>/<path>`(v2 단일 소스는 `source/<path>`)로 표시하고, 이벤트 원본에는 프로바이더 경로를 유지한다.

## 비목표 (Non-goals)
- GitHub 원격이 없는 로컬 전용 소스 리포지토리 지원(별도 BACKLOG 항목으로 유지).
- 기존 인레포(in-repo) Doan 프로젝트를 별도 폴더로 자동 마이그레이션(별도 BACKLOG 항목으로 유지).
- First run / Add Projects의 Separate folder 화면에서 한 번에 여러 소스를 추가하는 흐름(초기 설정은 첫 소스 1개로 생성하고, 추가 소스는 Project Settings와 CLI에서 연결).
- 소스 리포지토리의 Git clone/fetch/pull/브랜치 전환 자동화(PRODUCT §3 Out of scope 6 유지).
- Project Settings에서 이미 등록된 소스의 `name`(별칭)을 변경하고 캔버스 링크를 일괄 치환하는 리팩터링 기능.
