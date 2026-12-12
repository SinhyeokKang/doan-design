# private-source-split — spec

공개 레포 `SinhyeokKang/doan-design`은 바이너리 배포 전용으로 두고, 소스 개발은 같은 이력을 이어받은 비공개 레포로 옮긴다. 소유자의 권리와 코드 오너 지위는 그대로 지키고, 나중에 소스를 다시 공개할 수 있게 이력을 보존한다. 라이선스(Apache 2.0)는 바꾸지 않는다.

## 사용자

- **메인테이너(레포 소유자)**: 이 기능의 주 사용자다. 두 레포를 소유하고, 비공개 레포에서 개발하며, 공개 레포에 릴리스를 올린다.
- **Doan 사용자(사람)**: 바뀌는 게 없어야 한다. 설치본은 지금처럼 자동 업데이트되고, 다운로드 링크와 doan.design이 그대로 동작한다. 이슈는 공개 레포에서 계속 받는다.
- **협업자(teeroz, eatnows)**: 공개 레포 쓰기 권한을 잃는다. 따로 알리지 않는다.
- **외부 기여자**: 비공개 기간에는 PR을 받지 않는다. 공개 레포의 PR은 가드가 닫는다.
- **에이전트**: 영향 없다. CLI, 스킬, 앱 동작은 바뀌지 않는다. 바뀌는 건 이 레포에서 일하는 개발 에이전트의 하네스(브랜치, 원격, 릴리스 절차)뿐이다.

## 문제

- 소스, 개발 이력, 릴리스 바이너리가 공개 레포 하나에 모두 있다. 소스만 가릴 방법은 레포 전체를 비공개로 돌리는 것뿐이다.
- 그렇게 하면 스타가 지워지고(GitHub 문서 https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility : "Stars and watchers for this repository will be erased"), 업데이트 피드와 다운로드 링크(`releases/latest/download/…`)와 앱의 릴리스 노트 링크가 끊기며, 공개 이력이라는 제3자 기록도 함께 닫힌다.
- 히스토리를 강제 푸시로 다시 쓰면 작성 증거가 훼손된다. 게다가 PR 600여 개의 `refs/pull/*`가 남아서 실제로 가려지지도 않는다.

## 진행 순서

1. 진행 중인 세 기능(canvas-docs, frame-hierarchy, project-thumbnail)을 병합하고 미검증 항목을 확인한다.
2. Windows 실기 테스트를 한다.
3. **지금 파이프라인으로 `/release`를 낸다(기준 릴리스).** 이 릴리스를 설치한 copy가 전환 후 자동 업데이트를 확인하는 기준이다. 노트에 #605 크레딧을 넣는다.
4. 전환한다(tasks 1–6). 전환 작업의 코드 변경은 기준 릴리스 뒤에 비공개 레포에서만 병합한다.
5. 전환 후 첫 릴리스를 작게 낸다(stable). 이 릴리스는 자동 업데이트, 다운로드 링크, 오픈소스 문구 수정만 확인하고 담는다.

## 완료 조건

### 1. 소유자 지위 보존 (최우선, 다른 조건과 충돌하면 이것이 이긴다)

- 공개 레포와 비공개 레포 모두 개인 계정 `SinhyeokKang` 소유다. 조직으로 이전하지 않고, admin은 소유자 하나뿐이다.
- 비공개 레포에는 소유자 외 협업자가 없다. 공개 레포 협업자(teeroz, eatnows)도 제거해서, 소유자 외 계정은 어느 레포에도 쓰기 권한이 없다. 확인: 두 레포의 `gh api repos/<r>/collaborators`, `/invitations`, `/keys`, `/hooks`, 설치된 GitHub App 목록에 소유자 외 쓰기 주체가 없다.
- 사람과 외부 토큰 가운데 공개 레포에 쓸 수 있는 주체는 소유자와, 공개 레포 하나에 `contents: write`만 가진 만료 기한 있는 릴리스 토큰뿐이다. 공개 레포 워크플로의 `GITHUB_TOKEN`(Pages 배포, PR 가드)은 그 워크플로 안에서만 쓴다.
- 전환 전후로 이력을 다시 쓰지 않는다. 전환 직전(기준 릴리스 뒤, 동결 상태)에 저장한 `refs-before.txt`와 비교해 공개 레포의 `refs/tags/*`와 `refs/pull/*/head`는 삭제나 변경 없이 같다(추가는 허용, `refs/pull/*/merge`는 제외). 비공개 레포의 모든 브랜치와 태그는 전환 시점 공개 레포의 같은 ref와 SHA가 같다.
- 전환 직전에 증거를 보존한다. 로컬 `git bundle --all`(작업자 브랜치 포함), `git clone --mirror`, GitHub 마이그레이션 export를 만들고, 각 파일의 sha256을 기록하고, 그 해시로 제3자 시점 증명을 접수한다. 백업은 오프라인 두 곳에 둔다.
- `LICENSE`, `NOTICE`(저작권자 Sinhyeok Kang, "Original source" 주소 포함), `.github/CODEOWNERS`(`@SinhyeokKang`)는 두 레포에서 내용이 바뀌지 않는다.
- 서명 인증서(Team ID `7H4HNHTB45`, 개인 명의)와 릴리스 시크릿은 비공개 레포에만 있다. 공개 레포의 `release` 환경과 그 시크릿·변수는 전환 후 첫 릴리스가 끝나면 지운다. 확인: `gh api repos/SinhyeokKang/doan-design/environments`에 `release`가 없다.

### 2. 사용자 영향 없음

- 기준 릴리스를 설치한 copy가 전환 후 첫 릴리스로 자동 업데이트된다. macOS는 소유자가 설치본으로, Windows는 사용자 PC 체크리스트로 확인한다.
- `releases/latest/download/Doan-macos-arm64.dmg`와 `Doan-windows-x64-setup.exe`가 전환 후 첫 릴리스를 받는다. 확인: `curl -sI <링크>`의 첫 `location` 헤더에 `/download/v<새 버전>/`이 있고, `gh api repos/SinhyeokKang/doan-design/releases/latest --jq .tag_name`이 새 버전이다.
- doan.design이 공개 레포 `public` 브랜치에서 계속 배포된다. `web/index.html`의 GitHub 링크(License, Security, Contributing, Code of conduct, Documentation, `#install-on-windows` 등)가 모두 열린다. 확인: 링크마다 `curl -sI`가 200이다.
- 앱 Star 카드의 "It's open source on GitHub"와 랜딩의 "Free and open source"는 전환 후 첫 릴리스와 `/publish`에서 사실에 맞는 문구로 바꾼다. 기준 릴리스 copy는 업데이트 전까지 옛 문구를 보여 준다.

### 3. 가림 범위

- 공개 레포의 브랜치는 `public` 하나뿐이다(`git ls-remote --heads`). 첫 화면, 기본 브랜치, 코드 검색에 소스가 없다.
- `public` 트리는 허용 목록에 든 파일만 담는다: `README.md`(바이너리 전용), `LICENSE`, `NOTICE`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `.github/CODEOWNERS`, `web/**`, `docs/assets/readme/**`, 공개 레포 전용 워크플로(`pages.yml`, `pr-guard.yml`), `.github/ISSUE_TEMPLATE/**`.
- 바이너리 전용 README는 사용자용 내용(Features, 설치와 `Install on Windows`, 업데이트, CLI, Supported agents, Example prompts, 라이선스, 문의)을 남기고, Developing·Build from source·Documents만 뺀다.
- 전환 후의 개발분은 비공개 레포에만 있다.
- 이미 공개된 이력(PR diff, 태그, 기존 릴리스의 소스 zip, 포크)은 남는다. 이건 한계로 받아들인다.

### 4. 다시 공개할 때의 불변식

- 이력은 다시 쓰지 않고 같은 SHA를 유지한다. 이 불변식만 ARCHITECTURE §9에 한두 줄로 남긴다. 실제 절차는 다시 공개할 때 쓴다.

## 비목표

- 제3자와의 합의서, 권리 귀속 확인 같은 법적 절차. 이 기능은 레포 구조와 운영만 다룬다.
- 다시 공개하는 실행과 그 절차 문서.
- GitHub Support를 통한 PR ref 삭제, 포크 처리, 레포 전체의 비공개 전환.
- 오픈소스 문구 외의 앱과 CLI 동작 변경. 업데이트 피드 주소(`app/package.json` `build.publish`)와 `REPOSITORY_URL`은 그대로 둔다.
- 상표 출원, 저작권 등록 같은 레포 밖 조치.
