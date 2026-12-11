# private-source-split — design

## 결정된 것

- 공개 레포 `SinhyeokKang/doan-design`: 이름과 소유자를 유지한다. 기본 브랜치는 새 고아 브랜치 `releases`로 바꾸고, `develop`·`main`은 지운다. 태그, 릴리스, PR ref, 스타, 포크 연결은 그대로 둔다.
- 비공개 레포: 개인 계정 소유의 새 레포(이름은 tasks 1에서 정한다. 예: `SinhyeokKang/doan-design-source`)에 모든 브랜치와 태그를 같은 SHA로 푸시한다. 소유자 외 협업자는 없다.
- 공개 레포 협업자 teeroz·eatnows는 제거한다. 공개 레포에 쓸 수 있는 주체는 소유자와 릴리스 토큰뿐이다.
- 비공개 레포의 CI gate는 소유자 Mac의 self-hosted runner에서 돌린다. 서명(`sign`)과 Windows 빌드는 GitHub-hosted runner에 그대로 둔다.
- 이 기능 문서는 지금 공개 `develop`에 커밋한다. 전환 후에는 비공개 레포가 이 이력을 이어받는다.

## 영향받는 구성 요소

| 구성 요소 | 변화 |
|---|---|
| 앱·CLI 코드 | 없음. 피드(`app/package.json` `build.publish`: owner `SinhyeokKang`, repo `doan-design`)와 `REPOSITORY_URL`(`app/src/main/repository.ts`)이 이미 공개 레포 이름을 가리킨다. Go 모듈 경로도 식별자일 뿐이라 바꾸지 않는다. |
| `release.yml` | `publish` 잡이 공개 레포에 릴리스를 만든다. 공개 레포의 `releases` HEAD에 `v<version>` 태그를 API로 먼저 만들고, `gh release create --repo SinhyeokKang/doan-design --draft --verify-tag`를 실행한다. 토큰은 시크릿 `PUBLIC_RELEASE_TOKEN`(공개 레포 하나, `contents: write`, 만료 기한 있는 fine-grained PAT)이다. 그 전에 공개 트리 허용 목록 검사를 돌린다. |
| `checkReleaseVersion.mjs`·`releaseChecks.mjs` | 지금은 cwd의 원격 레포에 `gh`로 묻는다. 비공개 레포에서 돌면 비공개 레포를 읽으니, 공개 레포를 명시적으로 지정하게 바꾼다(`RELEASE_REPO` 한 곳). |
| `ci.yml` | 셸 3개와 `gate`의 `runs-on`을 self-hosted 라벨로 바꾼다. Windows 잡과 Ubuntu 잡은 GitHub-hosted 그대로다. "레포가 공개라서"를 전제로 한 규칙(시크릿 없음, `pull_request_target` 금지, SHA 고정)은 그대로 지킨다. self-hosted runner가 PR 코드를 실행하기 때문이다. |
| `main-pr-guard.yml` | 비공개 레포에는 필요 없으니 지운다. 공개 레포의 `releases` 브랜치에 소유자가 아닌 사람의 PR을 모두 닫는 같은 가드를 둔다(`pull_request_target`은 기본 브랜치의 파일을 읽는다). Actions 정책의 경로 허용도 새 경로로 다시 설정한다. |
| `pages.yml`·`web/` | 공개 레포 `releases` 브랜치로 옮긴다. 트리거는 `releases` 푸시와 `workflow_dispatch`다. 비공개 레포의 `web/`이 원본이고, `/publish`가 바뀐 부분을 `releases`로 옮긴다. 푸터 링크 `blob/main/LICENSE`·`SECURITY.md`는 `blob/releases/…`로 바꾼다. |
| `test-build.yml` | 비공개 레포에서 그대로 돈다(Actions artifact). `source` 잡의 `origin/develop` 확인은 비공개 레포 기준이다. |
| 공개 레포 README | 바이너리 전용 README로 바꾼다. 설치, 업데이트, 라이선스, 문의만 담고 빌드·기여 안내는 뺀다. 비공개 레포의 README는 지금 내용을 유지한다. |
| 스킬·하네스 | `/release`(릴리스 레포 지정, 초안 확인, 노트), `/publish`(`main` 대신 공개 `releases`로 옮긴다), `/tester-build`, `deliver/lead.md`(원격 이름), AGENTS.md('Commit conventions'의 브랜치, 'Workflow'의 `/publish` 설명, CODEOWNERS 관련 문장), `docs/CONTRIBUTING.md`(비공개 기간에는 외부 기여를 받지 않는다). |
| GitHub 설정 | 비공개 레포에 `release` 환경(필수 리뷰어 = 소유자, 배포 ref `v*`·`tester-*`·`release-dryrun-*`)을 만들고, 시크릿 5개와 변수 `MAC_IDENTITY_NAME`, `PUBLIC_RELEASE_TOKEN`을 등록한다. `develop`·`main` 보호(`gate` 필수, 코드 오너 리뷰)와 "Release tags are permanent" 규칙도 만든다. 공개 레포에는 `releases` 브랜치 보호(소유자만 푸시, 강제 푸시와 삭제 금지)를 추가하고, 불변 릴리스와 태그 규칙은 유지한다. |
| 로컬 체크아웃 | `origin` → 비공개 레포, 새 원격 `public` → 공개 레포. Orca 작업 트리도 같은 원격을 쓴다. |

## 소유자 지위를 지키는 장치

1. **이력 무결성**: 강제 푸시와 재작성을 하지 않는다. 전환 전에 공개 레포의 모든 ref 목록(`git ls-remote`: 브랜치, 태그, `refs/pull/*`)을 SHA와 함께 저장한다. 전환 후 같은 목록을 다시 떠서 지운 `develop`·`main` 두 줄 외에는 차이가 없는지 확인한다.
2. **증거 백업**: 로컬 `git bundle create --all`(작업자 브랜치의 로컬 전용 커밋 506개 포함), `git clone --mirror`(`refs/pull/*` 포함), GitHub 마이그레이션 export(이슈, PR, 리뷰, 릴리스). 각 sha256을 기록하고, 그 해시로 제3자 시점 증명을 접수한다. 백업은 레포 밖 오프라인 두 곳에 둔다.
3. **접근 통제**: 두 레포 모두 개인 계정 소유이고 admin은 소유자 하나다. 공개 레포 협업자를 제거한다. 비공개 레포에는 아무도 초대하지 않는다. 릴리스 토큰은 공개 레포 하나에 `contents: write`만 있고 만료 기한이 있다.
4. **누출 방지**: 공개 `releases` 트리에는 허용 목록에 든 경로만 있어야 한다. `release.yml`의 `publish`와 `/publish`가 매번 이 검사를 돌리고, 위반하면 멈춘다. 누출된 소스는 히스토리로 남아 회수할 수 없기 때문이다.
5. **권리 문서 불변**: `LICENSE`, `NOTICE`, `CODEOWNERS`는 두 레포에서 같은 내용을 유지한다.
6. **self-hosted runner 격리**: runner는 전용 macOS 사용자 계정에서 돈다. 개발자 HOME, Keychain, 에이전트 로그인에 닿지 않게 하려는 것이다. 비공개 레포에서만 쓰고, 서명 시크릿을 쓰는 잡은 여기서 돌리지 않는다(ARCHITECTURE §9 'Signing in CI': 어떤 기기의 Keychain도 쓰지 않는다).

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `publicTreeViolations(paths: string[]): string[]` — 공개 `releases` 트리의 경로 가운데 허용 목록(`README.md`, `LICENSE`, `NOTICE`, `SECURITY.md`, `web/**`, `.github/workflows/pages.yml`, `.github/workflows/pr-guard.yml`, `.github/ISSUE_TEMPLATE/**`)에 없는 것을 돌려준다. `releaseChecks.mjs`에 둔다.
- `releaseQueryArgs` 또는 `RELEASE_REPO` — `checkReleaseVersion`의 `gh` 호출이 cwd의 원격과 무관하게 `--repo SinhyeokKang/doan-design`을 쓰는지 고정한다.
- `publicReleaseSteps(version, prerelease)` — 공개 레포 태그 생성과 초안 생성 인자를 만든다. 태그가 `releases` HEAD를 가리키고 `--verify-tag`를 쓰는지 테스트로 고정한다.

## 포맷 변경

없다. JSON Schema, CLI 출력, app-socket 메시지는 바뀌지 않는다.

## 규칙 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙: 영향 없다.
- ARCHITECTURE §9 'Distribution': 'CI gate'(runner, 공개 레포 전제), 'Pull requests into `main`'(공개 레포 가드로 바뀐다), 'Landing site'(`releases` 브랜치), 'Signing in CI'("because the repository is public" 근거 문장), 'Release builds'(레포 간 게시, 토큰, 레포 설정)를 고쳐 쓰고, 'Reopening the source'(되돌아오기 절차와 불변식)를 추가한다.
- PRODUCT §3 Out of scope 5(웹은 다운로드 경로만, 앱은 GitHub 피드를 읽는다): 피드 주소가 같으니 바뀌지 않는다.
- AGENTS.md: 브랜치, 원격, `/publish` 대상이 바뀐다. 일하는 방식이 바뀌므로 갱신 대상이다.

## 되돌아오기 (ARCHITECTURE §9에 남길 불변식)

- 비공개 레포의 `develop`·`main`을 공개 레포에 같은 SHA로 푸시하고, 기본 브랜치를 `main`으로 되돌린 뒤 `releases`를 지운다. 공개 레포에 소스를 지우는 커밋이 없으니 fast-forward가 된다.
- 비공개 기간의 squash 병합 제목에 붙는 `(#n)`은 공개 레포의 다른 PR로 링크된다. 비공개 기간에는 병합 제목에서 `(#n)`을 빼고 PR 링크는 본문에 비공개 레포 URL로 남긴다.
- 비공개 기간의 태그는 공개 레포에서 바이너리 전용 커밋을 가리킨다. 공개 레포의 `v*` 태그는 규칙상 옮길 수 없으니 그대로 둔다. 소스 태그는 비공개 레포에만 있다.
- 비공개 레포는 되돌아온 뒤에도 지우지 않는다. 그 기간의 PR, 리뷰, 서버 측 시각은 거기에만 있다.

## PoC 의존

- **레포 간 릴리스 게시**: fine-grained PAT로 다른 레포에 태그를 만들고 초안 릴리스를 만들어 게시하는 과정이, 불변 릴리스와 태그 규칙이 켜진 레포에서도 되는지 확인하지 않았다. 버리는 공개 레포 하나로 먼저 검증한다(tasks 2).
- **업데이트 연속성**: 태그가 바이너리 전용 커밋을 가리키는 릴리스를 electron-updater가 그대로 읽는지. 업데이터는 에셋만 읽으니 문제없다고 보지만, 전환 후 첫 릴리스에서 실제로 업데이트해 확인한다.
- **self-hosted runner에서의 gate**: GitHub-hosted에서만 돌던 gate가 전용 사용자의 runner에서 통과하는지. 툴체인(`.node-version`, Go `toolchain`, Xcode 26의 `actool`)과 Electron 다운로드를 확인한다.

## postmortem에서 확인한 함정

- 2026-12-09 "Every Pages deploy failed its first attempt with no `github-pages` artifact" (`docs/postmortem/2026-12.md`): `pages.yml`을 옮길 때도 `deploy-pages`는 업로드한 잡과 다른 잡(`needs:`)에서 돌려야 한다.

## 한계

- 이미 공개된 PR diff 616개, 태그 99개의 소스 zip, 포크 7개에는 전환 시점까지의 소스가 계속 남는다.
- 비공개 기간에는 외부 기여와 이슈 기반 협업이 멈춘다. 이슈는 공개 레포에서 계속 받는다.
- self-hosted runner는 소유자 Mac이 켜져 있을 때만 돈다.
- 비공개 레포에서는 GitHub 시크릿 스캐닝과 push protection이 유료 기능일 수 있다. 확인하지 않았다.
