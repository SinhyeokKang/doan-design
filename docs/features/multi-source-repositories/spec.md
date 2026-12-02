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
   - 기존 `v1`(소스 없음) 및 `v2`(단일 소스, `.doan/source/<path>`) 설정은 그대로 읽고 동작한다. `v2` 단일 소스 프로젝트에 두 번째 소스를 추가하면 `v3`로 승격하며, 기존 첫 소스에 기본 `name`을 부여하고 `.doan/config.json`의 `.doan/source/<path>` 항목(`tokenCss`, `serve`)을 `.doan/sources/<first-name>/<path>`로 갱신한다(v3에서는 `.doan/source/` 이중 별칭을 두지 않으며, 캔버스 내 `../source/` 링크 갱신 안내를 함께 반환한다).
   - 머신별 로컬 경로 매핑은 Doan 리포지토리의 Git 공용 디렉터리(`<common git dir>/info/doan-source`)에 버전과 함께 저장하며, 리포지토리의 모든 워크트리가 공유한다. 기존 단일 매핑(v1)은 자동으로 읽고 다중 매핑(v2)으로 갱신한다.
   - 모든 소스 폴더는 Git 최상위 체크아웃이어야 하며 Doan 폴더, Doan 앱 데이터(`userData`), 그리고 **다른 연결 소스 폴더와 서로 겹치지 않아야** 한다(포함·피포함 불가).
2. **가상 경로·서빙·정적 검사·내보내기**
   - 다중 소스 프로젝트의 에셋·토큰 CSS·`serve`·`data-doan-implements`는 가상 경로 `.doan/sources/<name>/<path>`(캔버스 `.doan/canvases/home.html` 기준 상대 경로 `../sources/<name>/...`)를 사용한다.
   - 앱 로컬 서버는 매핑된 각 소스의 독립 서빙 범위(`scope`) 안에서만 `.doan/sources/<name>/<path>`를 서빙하며, `.git`·`.env*`·소스 측 `.doan` 메타데이터 차단과 세그먼트 단위 realpath 격리를 모든 소스에 동일하게 적용한다. 미매핑·누락·불일치 소스는 아무 파일도 서빙하지 않는다.
   - `doan check`는 여러 소스의 `tokenCss`, `serve`, `data-doan-implements`, 스타일시트 경로를 각 소스 루트에서 검사한다. 사용할 수 없는 소스가 하나 이상 있으면 소스별로 `source_not_mapped` 경고를 보고하고, 해당 소스를 참조하는 검사만 건너뛰며 다른 정상 소스의 검사는 계속 진행한다.
   - `doan export`는 도달한 여러 소스의 에셋을 가상 경로 기준으로 인라인한다. 캔버스가 참조하는 소스가 미매핑·누락·불일치 상태면 내보내기를 거부하고, 참조하지 않는 다른 소스의 미매핑 상태로는 거부하지 않는다.
3. **CLI 계약 (`doan ls`, `doan config`, `doan init`, `doan skill`)**
   - `doan ls --json`은 설정된 모든 소스의 상태(`mapped` / `not_mapped` / `missing` / `mismatch`), `name`(v3), `remote`, 로컬 `path`(알려진 경우), 독립 `scope`를 `sources` 배열로 반환한다. `v2` 단일 소스 프로젝트는 하위 호환을 위해 `source` 필드도 함께 유지한다.
   - `doan config`는 소스 추가(`--add-source <path>` / `--source-folder <path>`, 선택 `--source-remote <owner/repo>`, `--source-name <name>`), 기존 소스 경로 변경/재연결(`--set-source <name|remote> <path>` 또는 `--source-folder` + `--source-remote`), 특정 소스 제거(`--remove-source <name|remote>`), 전체 제거(`--clear-source`)를 지원한다.
   - `doan skill` 가이드(`cli/internal/cli/skill.md`)가 다중 소스 경로 규칙과 `doan ls --json` 읽기 방법을 안내하며 `skillOutputBudget`(22,000 B) 안에 든다.
4. **앱 UI 및 파일 감시**
   - **Project Settings > Source repositories**: 연결된 소스 목록(각 소스의 `name`, `remote`, 상태·로컬 경로, `Change` / `Locate folder` / `Remove`)과 `Add repository` 버튼을 제공한다. 여러 GitHub 리모트가 있거나 불완전한 탐색 결과일 때는 기존 `SourceRepositoryMenu`를 그대로 사용한다.
   - **Token CSS / Shared with canvases**: 파일·폴더 선택 시 Doan 폴더와 매핑된 모든 소스 폴더 안의 경로를 선택해 가상 경로로 저장할 수 있다.
   - **Overview / 캔버스 소스 공지(`ProjectSourceNotice`)**: 사용할 수 없는 소스가 1개면 기존처럼 해당 소스의 사유와 `Locate folder`를 보여주고, 2개 이상이면 요약 문구와 함께 개별 위치 지정 또는 Project Settings 이동 경로를 제공한다.
   - **파일 감시(`watch.ts`)**: 매핑된 모든 소스의 서빙 에셋과 모든 알려진 소스의 Git 메타데이터·일반 include 파일(끊긴 심볼릭 링크 타깃 포함)을 감시해 변경 시 `ls`와 캔버스 서빙을 갱신한다.
5. **에이전트 대화 런타임**
   - 매핑된 모든 소스의 정규화된 경로를 프로바이더 정책에 따라 전달한다(Claude Code `additionalDirectories`, Antigravity ACP `additionalDirectories`, Codex Accept edits `doan-workspace` 프로필 또는 `writableRoots`; Cursor/Grok·Copilot은 기존 정책 유지).
   - 매핑된 소스 목록이 바뀌면 다음 턴에 새 프로세스를 시작한다.
   - 스레드 활동 요약 경로는 각 소스의 별칭을 붙여 `sources/<name>/<path>`(v2 단일 소스는 `source/<path>`)로 표시하고, 이벤트 원본에는 프로바이더 경로를 유지한다.

## 비목표 (Non-goals)
- GitHub 원격이 없는 로컬 전용 소스 리포지토리 지원(별도 BACKLOG 항목으로 유지).
- 기존 인레포(in-repo) Doan 프로젝트를 별도 폴더로 자동 마이그레이션(별도 BACKLOG 항목으로 유지).
- First run / Add Projects의 Separate folder 화면에서 한 번에 여러 소스를 추가하는 흐름(초기 설정은 첫 소스 1개로 생성하고, 추가 소스는 Project Settings와 CLI에서 연결).
- 소스 리포지토리의 Git clone/fetch/pull/브랜치 전환 자동화(PRODUCT §3 Out of scope 6 유지).
- Project Settings에서 이미 등록된 소스의 `name`(별칭)을 변경하고 캔버스 링크를 일괄 치환하는 리팩터링 기능.
