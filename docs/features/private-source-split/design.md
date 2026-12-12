# private-source-split — design

## 결정된 것

- 공개 레포 `SinhyeokKang/doan-design`: 이름과 소유자를 유지한다. 기본 브랜치는 새 고아 브랜치 `public`로 바꾸고, 나머지 브랜치(`develop`, `main`, `feat/*`, `publish/*` 등)는 모두 지운다. 태그, 릴리스, PR ref, 스타, 포크 연결은 그대로 둔다.
- 비공개 레포: 개인 계정 소유의 새 레포(이름은 tasks 1에서 정한다. 예: `SinhyeokKang/doan-design-source`)에 모든 브랜치와 태그를 같은 SHA로 푸시한다. 소유자 외 협업자는 없다.
- 계정 플랜은 GitHub Free다. 비공개 레포에서는 환경의 필수 리뷰어를 쓸 수 없다(https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments : "If you are on a GitHub Free, GitHub Pro, or GitHub Team plan, required reviewers are only available for public repositories."). 환경 시크릿, 브랜치 보호, ruleset도 비공개 Free 레포에서는 없다고 보고 설계한다(tasks 2에서 확인).
- **릴리스 보호 장치는 "소유자만 태그를 push할 수 있다"이다.** 비공개 레포에는 소유자 외 쓰기 주체가 없으니 `v*`·`tester-*`·`release-dryrun-*` 태그 push 자체가 소유자의 승인이다. `release` 환경의 필수 리뷰어와 `/tester-build`의 승인 대기는 없어진다.
- 공개 레포 협업자 teeroz·eatnows는 제거한다. 기준 릴리스 노트에 #605 크레딧을 넣는다. teeroz의 app-control MCP PR은 기준 릴리스 전에 오면 받고, 오지 않으면 전환 후 받을 길이 없다고 알린 뒤 제거한다.
- **모든 Actions 잡은 소유자 Mac의 self-hosted runner에서 돈다**(비공개 Free 레포의 GitHub-hosted 사용량 과금을 피한다). 예외는 `ci.yml`의 `windows` 잡이다. Windows 전용 테스트는 Windows가 필요하고, Windows runner는 싸다.
- 앱 Star 카드와 랜딩의 오픈소스 문구는 전환 후 첫 릴리스와 `/publish`에서 고친다.
- 이 기능 문서는 지금 공개 `develop`에 커밋한다. 전환 후에는 비공개 레포가 이 이력을 이어받는다. **기능 코드(tasks 3)는 기준 릴리스 뒤 비공개 `develop`에서 병합한다.** 공개 `develop`에 먼저 넣으면 기준 릴리스가 새 경로로 나가고, 공개 레포의 PR gate가 self-hosted 라벨을 기다리며 멈춘다.

## 영향받는 구성 요소

| 구성 요소 | 변화 |
|---|---|
| 앱·CLI 코드 | 오픈소스 문구(`app/src/renderer/StarPrompt.tsx`)만 바뀐다. 피드(`app/package.json` `build.publish`: owner `SinhyeokKang`, repo `doan-design`)는 빌드 때 `app-update.yml`에 구워지고, electron-updater의 `GitHubProvider`는 그 레포의 `releases.atom`과 `/releases/latest`만 읽으니, 기준 릴리스 copy는 코드 변경 없이 계속 업데이트된다. `REPOSITORY_URL`(`app/src/main/repository.ts`)과 Go 모듈 경로도 그대로다. |
| `release.yml` | 모든 잡(`source`, `sign`, `windows`, `publish`, 호출하는 `gate`)을 self-hosted `release` runner로 옮긴다. `publish` 잡이 공개 레포에 릴리스를 만든다: 공개 레포의 `public` HEAD에 `v<version>` 태그를 API로 만들거나, 이미 있으면 `public`의 조상인지 확인하고 재사용한다. 그다음 `gh release create --repo SinhyeokKang/doan-design --draft --verify-tag`, 게시할 때 `make_latest: true`를 준다. 모든 릴리스 태그가 같은 `public` HEAD를 가리킬 수 있어 GitHub의 latest 선택(커밋 날짜 기준)에 맡기지 않는다. 그 전에 공개 트리 허용 목록 검사를 돌린다. |
| 서명·패키징 잡의 캐시 | 서명·패키징 잡은 `setup-go`에 `cache: false`를 주고 `setup-node`의 `cache: npm`을 뺀다. 같은 Mac의 다른 잡이 저장한 캐시로 서명할 바이너리를 빌드하지 않게 한다. |
| `checkReleaseVersion.mjs`·`releaseChecks.mjs` | 태그와 draft를 공개 레포에서 읽는다(`RELEASE_REPO` 한 곳). `git ls-remote --tags origin` 대신 공개 레포를 명시하고, `publish`의 검사는 `PUBLIC_RELEASE_TOKEN`으로 돌린다. 토큰에 공개 레포 push 권한(`repos/<R>` `.permissions.push`)이 없거나 조회가 실패하면 통과하지 않고 실패한다. |
| `ci.yml` | 샤드 3개와 `gate`의 `runs-on`을 self-hosted `ci` runner 라벨로 바꾼다. `windows` 잡만 GitHub-hosted다. runner가 하나면 샤드가 직렬로 돈다. "레포가 공개라서"를 전제로 한 규칙(`pull_request_target` 금지, SHA 고정)은 그대로 지킨다. self-hosted runner가 PR 코드를 실행하기 때문이다. 동시성 그룹은 실행마다 고유하게 둔다(postmortem 2026-12-07). |
| `main-pr-guard.yml`·`pages.yml` | 비공개 레포에서는 지운다. 공개 레포 `public`에는 소유자가 아닌 사람의 PR을 모두 닫는 `pr-guard.yml`과 `pages.yml`(트리거 `public` 푸시와 `workflow_dispatch`, 배포는 업로드와 다른 잡)을 둔다. Actions 정책의 경로 허용도 새 경로로 다시 설정한다. |
| 공개 트리 원본 `public-tree/` | 비공개 레포에 공개 레포 전용 파일만 담는 디렉터리를 둔다: 바이너리 전용 `README.md`, `.github/workflows/pages.yml`, `.github/workflows/pr-guard.yml`, `.github/ISSUE_TEMPLATE/**`. `/publish`가 공개 트리를 조립한다: `public-tree/*` + 루트의 `LICENSE`, `NOTICE`, `.github/CODEOWNERS`, `docs/SECURITY.md`(→ `SECURITY.md`), `docs/CODE_OF_CONDUCT.md`(→ `CODE_OF_CONDUCT.md`), `web/`, `docs/assets/readme/`. 조립한 트리에 허용 목록 검사를 돌린 뒤 `public`에 한 커밋으로 올린다. cherry-pick은 하지 않는다. |
| `web/` | 푸터 링크를 `blob/public/…`와 공개 트리의 실제 경로로 바꾼다(`blob/main/SECURITY.md`와 `blob/main/CODE_OF_CONDUCT.md`는 지금도 404다). Contributing 링크는 비공개 기간 안내로 바꾼다. `#install-on-windows` 앵커는 바이너리 전용 README에도 둔다. 오픈소스 문구를 고친다. |
| `test-build.yml` | 비공개 레포의 self-hosted `release` runner에서 돈다(Actions artifact). `source` 잡의 `origin/develop` 확인은 비공개 레포 기준이다. 승인 대기는 없어진다. |
| 스킬·하네스 | `/release`: 소스 레포 변수와 릴리스 레포 변수를 나눈다(`gh release view/download/edit`는 모두 `--repo SinhyeokKang/doan-design`). 노트와 병합 제목에서 `(#n)`을 뺀다. 공개 레포에서는 다른 PR로 링크되기 때문이다. `PUBLIC_RELEASE_TOKEN`의 만료일과 갱신 절차를 `setup.md`에 둔다. `/publish`: 위 조립 방식. `/tester-build`: 승인 단계 제거. `deliver/lead.md`: "runner를 못 받은 샤드는 rerun" 안내를 self-hosted runner 상태 확인으로 바꾼다. runner가 오프라인이면 `gate`가 queued로 멈추니, `gate` 없이 `--admin` 병합하지 않는다는 문장을 넣는다. AGENTS.md('Commit conventions'의 브랜치와 코드 오너 리뷰 문장, 'Workflow'의 `/publish` 설명), `docs/CONTRIBUTING.md`(비공개 기간에는 외부 기여를 받지 않는다). |
| GitHub 설정 | 비공개 레포: 레포 시크릿 5개, 변수 `MAC_IDENTITY_NAME`, 레포 시크릿 `PUBLIC_RELEASE_TOKEN`. 비공개 Free 레포에서 브랜치 보호와 ruleset이 되면 `develop`·`main` 보호와 "Release tags are permanent"를 걸고, 안 되면 한계로 적는다. 공개 레포: `public`에 삭제·강제 푸시 금지 ruleset(bypass 없음). 개인 레포에서는 push 주체를 제한할 수 없고, PAT는 소유자 신원이라 `public`에도 push할 수 있다. `github-pages` 환경의 배포 브랜치 정책을 `public`으로 바꾼다. 불변 릴리스와 태그 규칙은 유지한다. |
| 로컬 체크아웃 | `origin` → 비공개 레포, 새 원격 `public-repo` → 공개 레포. Orca 작업 트리는 같은 `.git`을 쓰니 원격을 공유한다. `gh repo set-default`도 비공개 레포로 바꾼다. |

## 소유자 지위를 지키는 장치

1. **이력 무결성**: 강제 푸시와 재작성을 하지 않는다. 전환 직전(동결: 열린 PR 0건, 실행 중인 conductor·chain 없음)에 공개 레포의 모든 ref 목록을 SHA와 함께 저장한다. 전환 후 `refs/tags/*`와 `refs/pull/*/head`만 추려 정렬하고 `comm -23 before after`가 0줄인지(삭제·변경 없음) 확인한다.
2. **증거 백업**: 전환 직전에 로컬 `git bundle create --all`(작업자 브랜치의 로컬 전용 커밋 포함), `git clone --mirror`(`refs/pull/*` 포함), GitHub 마이그레이션 export(이슈, PR, 리뷰, 릴리스)를 만든다. 각 sha256을 기록하고, 그 해시로 제3자 시점 증명을 접수한다. 백업은 레포 밖 오프라인 두 곳에 둔다.
3. **접근 통제**: 두 레포 모두 개인 계정 소유이고 admin은 소유자 하나다. 공개 레포 협업자를 제거한다. 비공개 레포에는 아무도 초대하지 않는다. 릴리스 토큰은 공개 레포 하나에 `contents: write`만 있고 만료 기한이 있다. 협업자, 초대, deploy key, webhook, 설치된 GitHub App을 두 레포에서 확인한다.
4. **누출 방지**: 공개 `public` 트리에는 허용 목록에 든 경로만 있어야 한다. `/publish`는 push 전에 조립한 로컬 트리로, `release.yml`의 `publish`는 공개 레포의 `public` 트리로 매번 검사하고, 위반하면 멈춘다. 검사는 fail-closed다: 조회 실패, `truncated`, 빈 트리, 필수 파일(README.md, LICENSE, NOTICE, `.github/CODEOWNERS`, `web/CNAME`, `.github/workflows/pages.yml`) 누락이면 실패한다(postmortem 2026-11-26). 누출된 소스는 히스토리로 남아 회수할 수 없기 때문이다.
5. **권리 문서 불변**: `LICENSE`, `NOTICE`, `CODEOWNERS`는 두 레포에서 같은 내용을 유지한다. `/publish`가 루트 파일을 그대로 복사하므로 따로 관리할 사본이 없다.
6. **self-hosted runner 격리**: runner는 개발자 계정과 분리된 전용 macOS 사용자 계정 두 개에서 돈다. `ci` runner는 PR과 push의 `gate`를 돌리고 서명 시크릿에 닿지 않는다. `release` runner는 태그 push(소유자만 가능)와 `workflow_dispatch`의 릴리스·tester 잡만 돌린다. 서명은 지금처럼 잡마다 임시 Keychain을 만들어 시크릿을 넣고 잡이 끝나면 지운다. 어느 runner도 개발자 HOME, 로그인 Keychain, 에이전트 로그인에 닿지 않는다. ARCHITECTURE §9 'Signing in CI'의 "어떤 기기의 Keychain도 쓰지 않는다"는 "개발자 Keychain을 쓰지 않는다"로 고쳐 쓴다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `publicTreeViolations(paths: string[], meta: { truncated: boolean }): string[]` — 공개 트리 경로 가운데 허용 목록(`README.md`, `LICENSE`, `NOTICE`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `.github/CODEOWNERS`, `web/**`, `docs/assets/readme/**`, `.github/workflows/pages.yml`, `.github/workflows/pr-guard.yml`, `.github/ISSUE_TEMPLATE/**`)에 없는 것과, 빠진 필수 파일을 돌려준다. 빈 목록과 `truncated`는 위반으로 돌려준다. `releaseChecks.mjs`에 둔다.
- `RELEASE_REPO`·`releaseQueryArgs` — `checkReleaseVersion`의 태그·draft 조회가 cwd의 원격과 무관하게 `SinhyeokKang/doan-design`을 읽는지, 권한 조회가 실패하면 실패하는지 고정한다.
- `publicReleaseSteps(version, prerelease, existingTag)` — 공개 레포 태그 생성(또는 기존 태그 재사용)과 초안 생성 인자를 만든다. 새 태그는 `public` HEAD를 가리키고, 기존 태그는 `public`의 조상일 때만 재사용하며, `--verify-tag`와 게시 때 `make_latest`(stable이면 `true`)를 쓰는지 테스트로 고정한다.

## 포맷 변경

없다. JSON Schema, CLI 출력, app-socket 메시지는 바뀌지 않는다.

## 규칙 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙: 영향 없다.
- ARCHITECTURE §9 'Distribution': 'CI gate'(self-hosted runner, 공개 레포 전제), 'Pull requests into `main`'(공개 레포 가드로 바뀐다), 'Landing site'(`public` 브랜치, `public-tree/` 조립), 'Signing in CI'(self-hosted `release` runner, 보호 장치는 소유자 태그 push, "because the repository is public" 근거 문장), 'Release builds'(레포 간 게시, 토큰, `make_latest`, 레포 설정)를 고쳐 쓴다. 다시 공개할 때의 불변식(재작성 금지, 같은 SHA)을 한두 줄로 더한다.
- PRODUCT §3 Out of scope 5(웹은 다운로드 경로만, 앱은 GitHub 피드를 읽는다): 피드 주소가 같으니 바뀌지 않는다. PRODUCT §5의 Star 카드 문구는 바뀐다.
- AGENTS.md: 브랜치, 원격, `/publish` 대상, 코드 오너 리뷰 문장이 바뀐다. 일하는 방식이 바뀌므로 갱신 대상이다.

## PoC 의존

- **레포 간 릴리스 게시**: fine-grained PAT로 다른 레포에 태그를 만들고 초안 릴리스를 만들어 게시하는 과정이, 불변 릴리스와 태그 규칙이 켜진 레포에서도 되는지 확인하지 않았다. 태그가 같은 커밋을 가리키는 릴리스 두 개에서 `make_latest`로 `/releases/latest`가 새 릴리스를 가리키는지도 확인한다. 버리는 공개 레포 하나로 먼저 검증한다(tasks 2).
- **비공개 Free 레포의 설정**: 브랜치 보호, ruleset, 레포 시크릿을 비공개 Free 레포에서 쓸 수 있는지 버리는 비공개 레포로 확인한다(tasks 2).
- **self-hosted runner**: 전용 사용자의 runner가 GUI 로그인 없이 LaunchAgent나 서비스로 도는지, gate(Electron 테스트 포함)가 통과하는지, 서명·공증·Windows 교차 빌드(`package:win`)가 통과하는지. 툴체인(`.node-version`, Go `toolchain`, Xcode 26의 `actool`)과 Electron 다운로드도 확인한다(tasks 2).
- **업데이트 연속성**: 태그가 바이너리 전용 커밋을 가리키는 릴리스를 electron-updater가 그대로 읽는지. 업데이터는 에셋만 읽으니 문제없다고 보지만, 전환 후 첫 릴리스에서 실제로 업데이트해 확인한다.

## postmortem에서 확인한 함정

- 2026-12-09 "Every Pages deploy failed its first attempt with no `github-pages` artifact": `pages.yml`을 옮길 때도 `deploy-pages`는 업로드한 잡과 다른 잡(`needs:`)에서 돌려야 한다.
- 2026-11-08 "A release-candidate copy reported Up to date…": 약속한 채널 전이(기준 stable → 새 stable, 기준 rc copy가 있으면 rc → 새 stable)마다 실제 copy로 확인한다. 전환 후 첫 릴리스는 stable이다.
- 2026-12-07 "Pending develop and main CI runs were cancelled by the next push": self-hosted로 옮기며 동시성 그룹을 공유하지 않는다.
- 2026-11-26 "The signed-package verifier printed 'ok entitlements' for a binary it never read": 허용 목록 검사는 빈 목록이나 실패한 조회에서 통과하지 않는다.

## 한계

- 이미 공개된 PR diff, 태그의 소스 zip, 포크 7개에는 전환 시점까지의 소스가 계속 남는다.
- 비공개 레포의 기존 커밋 제목에 있는 `(#1)`–`(#6xx)`는 비공개 레포에서 다른(또는 없는) PR로 자동 링크된다.
- 비공개 기간에는 외부 기여와 이슈 기반 협업이 멈춘다. 이슈는 공개 레포에서 계속 받는다.
- self-hosted runner는 소유자 Mac이 켜져 있을 때만 돈다. 꺼져 있으면 `gate`와 릴리스가 대기열에서 기다린다.
- 비공개 Free 레포에서 브랜치 보호가 안 되면 `gate` 필수와 코드 오너 리뷰를 GitHub가 강제하지 않는다. lead 절차(`gate` 확인 후 병합)만 남는다.
- 비공개 레포에서는 GitHub 시크릿 스캐닝과 push protection이 없을 수 있다. 전환 후 `gh api repos/<비공개> --jq .security_and_analysis`로 상태를 기록한다.
