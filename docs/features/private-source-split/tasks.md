# private-source-split — tasks

순서: 선행 조건(기준 릴리스까지) → PoC → 동결과 증거 보존 → 비공개 레포 생성 → 코드(비공개 레포에서) → 공개 레포 정리 → 하네스 → 전환 후 첫 릴리스 → 문서 승격. GitHub 설정을 바꾸는 단계(3·5)와 릴리스(7)는 되돌리기 어려우니 각 단계를 시작하기 전에 소유자 승인을 받는다. 되돌릴 수 있는 단계에는 "되돌리기:"를 적는다.

## 0. 선행 조건

- [ ] 서명 인증서 `.p12`와 암호, App Store Connect API 키 `.p8`, Key ID, Issuer의 원본을 소유자가 가지고 있다. GitHub 시크릿은 다시 읽을 수 없어서, 원본이 없으면 비공개 레포에서 서명할 수 없다.
  - 확인: 소유자 확인. 명령 없음.
- [ ] 진행 중인 세 기능(canvas-docs, frame-hierarchy, project-thumbnail)을 병합하고, lead가 미검증 항목을 확인한다. teeroz의 app-control MCP PR이 와 있으면 받는다.
  - 확인: `gh pr list --base develop --state open`이 0건.
- [ ] Windows 실기 테스트를 한다(사용자 PC 체크리스트, `/runtime-test` SKILL의 Windows 절차).
- [ ] **기준 릴리스**: 지금 파이프라인으로 `/release`를 낸다(stable). 노트에 #605 크레딧을 넣는다. 기준 copy를 macOS와 Windows에 설치해 둔다.
  - 확인: `gh release view v<기준> --json isDraft,isPrerelease`가 `false,false`. 설치된 두 copy의 About 버전이 `v<기준>`이다.

## 1. PoC (버리는 레포로, 실제 레포는 바꾸지 않는다)

- [ ] 버리는 공개 레포에 불변 릴리스와 `v*` 태그 규칙을 켠다. 다른 레포의 워크플로에서 fine-grained PAT로 태그를 만들고 초안 릴리스를 만들어 게시한다. 같은 커밋을 가리키는 릴리스를 두 개 만들고 두 번째를 `make_latest: true`로 게시한다.
  - 확인: 다음이 모두 참이다.
    - ruleset이 있는 레포에 PAT로 태그를 만들 수 있다.
    - `--verify-tag` 초안 생성과 게시가 된다.
    - 에셋과 `latest-mac.yml`이 `curl -sI`로 200이다.
    - `gh api repos/<버리는 레포>/releases/latest --jq .tag_name`이 두 번째 릴리스다.
    - 같은 PAT로 다른 레포에 쓰기가 거부된다.
- [ ] 버리는 비공개 레포에서 Free 플랜의 브랜치 보호, ruleset, 레포 시크릿이 되는지 확인한다.
  - 확인: `gh api repos/<버리는 비공개>/branches/main/protection`과 `/rulesets` 생성 시도 결과를 기록한다.
- [ ] 전용 macOS 사용자 두 개(`ci`, `release`)에 self-hosted runner를 등록하고, 버리는 비공개 레포에서 지금 `ci.yml`의 샤드·`gate`와 `release.yml`의 서명·공증·Windows 교차 빌드(`package:win`)를 돌린다. GUI 로그인 없이 도는지 본다.
  - 확인: 두 워크플로 실행이 success다. `gh api repos/<버리는 비공개>/actions/runners`에서 두 runner가 `online`이다.
- [ ] 결과를 design.md 'PoC 의존'에 기록하고, 버리는 레포와 토큰을 지운다.

## 2. 동결과 증거 보존 (전환 직전, 레포를 바꾸지 않는다)

- [ ] 동결: 열린 PR 0건, 실행 중인 conductor·chain 없음, 공개 `develop`에 새 push 없음.
  - 확인: `gh pr list --state open`이 0건.
- [ ] 공개 레포의 ref 목록 저장: `git ls-remote origin > refs-before.txt`.
- [ ] `git bundle create doan-all.bundle --all`(로컬 작업자 브랜치 포함), `git clone --mirror`, GitHub 마이그레이션 export(명령 미정). 각 sha256을 기록한다.
- [ ] 해시로 제3자 시점 증명을 접수하고(명령 미정), 오프라인 두 곳에 백업한다.
- [ ] 비공개 레포 이름을 정한다.
  - 확인: `git bundle verify doan-all.bundle` 통과, `sha256sum` 기록 파일 존재. 증명 접수증 보관(소유자).

## 3. 비공개 레포 생성 (소유자 승인 후)

- [ ] 비공개 레포를 만들고 Actions를 끈 채로, mirror 클론에서 `git push <비공개> 'refs/heads/*:refs/heads/*' 'refs/tags/*:refs/tags/*'`를 실행한다. 공개 레포의 `develop`은 이 시점부터 푸시를 멈춘다.
  - 확인: 두 레포의 `git ls-remote --heads --tags`가 완전히 같다.
  - 되돌리기: 비공개 레포를 지운다.
- [ ] 레포 시크릿 5개, 변수 `MAC_IDENTITY_NAME`, 레포 시크릿 `PUBLIC_RELEASE_TOKEN`을 등록한다. PoC에서 되는 것으로 확인했으면 `develop`·`main` 보호와 "Release tags are permanent" 규칙을 건다.
- [ ] runner 두 개를 비공개 레포에 등록하고 Actions를 켠다.
- [ ] 로컬 원격 변경: `origin` → 비공개, `public-repo` → 공개. `gh repo set-default`도 비공개로.
  - 확인: `git remote -v`, `gh repo view --json nameWithOwner`가 비공개 레포다. Orca 작업 트리 하나에서 `git fetch origin`이 비공개 레포를 읽는다. 동시성 그룹 확인: `grep -rn -A4 'concurrency:' .github/workflows`.
  - 되돌리기: `git remote set-url`로 원래 원격으로.
- [ ] 접근 통제 기록: `gh api repos/<비공개>/collaborators`, `/invitations`, `/keys`, `/hooks`, `--jq .security_and_analysis`.

## 4. 코드 (비공개 `develop`에서, PR로)

- [ ] `/tdd`: `publicTreeViolations`(허용 목록 밖 경로, 필수 파일 누락, 빈 목록, `truncated`), `RELEASE_REPO`(공개 레포 고정, 권한 조회 실패 시 실패), `publicReleaseSteps`(새 태그는 `public` HEAD, 기존 태그는 조상일 때만 재사용, `--verify-tag`, stable의 `make_latest`) 테스트 추가, red 확인.
- [ ] `/implement`: `releaseChecks.mjs`, `checkReleaseVersion.mjs`(태그·draft를 공개 레포에서), `release.yml`(모든 잡 self-hosted `release`, 서명·패키징 잡 캐시 끔, `publish`의 공개 레포 태그·초안·`make_latest`·허용 목록 검사·`PUBLIC_RELEASE_TOKEN`), `test-build.yml`(self-hosted `release`), `ci.yml`(샤드·`gate` self-hosted `ci`, 고유 동시성 그룹), `main-pr-guard.yml`·`pages.yml` 삭제, `public-tree/` 디렉터리(바이너리 전용 README, `pages.yml`, `pr-guard.yml`, `ISSUE_TEMPLATE`), `web/` 푸터 링크.
  - 확인: `npm --prefix app test`, `node .agents/skills/verify/scripts/verify.mjs` 통과. 이 PR의 `gate`가 self-hosted `ci` runner에서 success.
- [ ] 공개 트리 조립 리허설: `/publish`의 조립 절차로 `.scratch/`에 공개 트리를 만든다.
  - 확인: 조립한 트리에서 `publicTreeViolations` 결과가 빈 배열(실행 진입점은 `/implement`가 정하고 여기에 적는다).
- 커밋 경계: tdd+implement 한 PR.

## 5. 공개 레포 정리 (소유자 승인 후)

- [ ] 조립한 트리로 `public` 고아 브랜치를 푸시하고 기본 브랜치로 지정한다. Pages 소스를 `public`으로, `github-pages` 환경의 배포 브랜치 정책에 `public`을 넣고, Actions 정책 경로를 바꾸고, `public`에 삭제·강제 푸시 금지 ruleset(bypass 없음)을 건다.
  - 확인: `gh run list --repo SinhyeokKang/doan-design --workflow pages.yml --branch public -L1 --json conclusion`이 success, `curl -s https://doan.design`이 `public`의 `web/index.html`과 같다, `web/index.html`의 GitHub 링크마다 `curl -sI`가 200.
  - 되돌리기: 기본 브랜치와 Pages 소스를 `main`으로.
- [ ] 공개 레포의 `public` 외 브랜치를 모두 지운다.
  - 확인: `git ls-remote --heads public-repo`가 `refs/heads/public` 한 줄.
  - 되돌리기: mirror 클론에서 같은 SHA로 다시 push한다(닫힌 PR은 자동으로 열리지 않는다).
- [ ] 협업자 teeroz·eatnows를 제거한다.
  - 확인: 공개 레포의 `collaborators`에 소유자만 있고, `invitations`·`keys`·`hooks`·설치된 GitHub App에 소유자 외 쓰기 주체가 없다.
  - 되돌리기: 다시 초대한다.
- [ ] 이력 확인: `refs-before.txt`와 새 `git ls-remote public-repo`에서 `refs/tags/*`와 `refs/pull/*/head`만 추려 정렬하고 `comm -23 before after`가 0줄.

## 6. 하네스와 문서 (비공개 `develop`에서)

- [ ] `/release`(소스·릴리스 레포 변수 분리, 모든 `gh release`에 `--repo`, 노트와 병합 제목에서 `(#n)` 제거, `setup.md`의 `PUBLIC_RELEASE_TOKEN` 만료일·갱신 절차), `/publish`(`public-tree/` 조립과 허용 목록 검사 후 `public`에 한 커밋), `/tester-build`(승인 단계 제거), `deliver/lead.md`(self-hosted runner 상태 확인, `gate` 없이 `--admin` 병합 금지), AGENTS.md('Commit conventions'의 브랜치와 코드 오너 리뷰, 'Workflow'의 `/publish`), `docs/CONTRIBUTING.md`(비공개 기간에는 외부 기여를 받지 않는다)를 고친다.
  - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n 'origin|--repo|\(#' .agents/skills/release .agents/skills/publish`의 남은 줄마다 이유가 있다. 스킬 문서는 사람이 검토한다.
- 커밋 경계: `chore(harness): …` 문서마다 한 커밋.

## 7. 전환 후 첫 릴리스 (소유자 승인 후, stable, 작은 변경)

- [ ] 오픈소스 문구를 고친다: 앱 Star 카드(`app/src/renderer/StarPrompt.tsx`, PRODUCT §5)와 `web/index.html`. 웹은 `/publish`로 낸다.
- [ ] 같은 릴리스에 싣는 수정: 문서 패널 스크롤바(BACKLOG 'Known defects'), export viewer의 크기 표시 버튼이 Z·Hand 중에도 반응하는 것(앱과 맞춘다), Windows에서 `npm --prefix app run lint`의 `lint:eval`이 POSIX 환경변수 구문 때문에 돌지 않는 것, 그리고 기준 릴리스 설치본에서 앱이 꺼진 상태의 `doan open --doc`을 확인해 결함이면 그 수정(BACKLOG 'Not verified in the real app').
- [ ] `/release`로 비공개 레포에서 다음 stable 버전을 낸다. 초안이 공개 레포에 생기는지, 태그가 `public` HEAD를 가리키는지, 에셋이 모두 있는지, 노트에 `#숫자`가 없는지 확인한 뒤 게시한다.
  - 확인: `gh api repos/SinhyeokKang/doan-design/releases/latest --jq .tag_name`이 `v<새 버전>`.
- [ ] 기준 copy의 자동 업데이트를 확인한다: macOS(소유자 설치본)와 Windows(사용자 PC 체크리스트)에서 기준 stable → 새 stable. 기준 rc copy가 있다면 rc → 새 stable도 따로 확인한다.
- [ ] 다운로드 링크: `releases/latest/download/Doan-macos-arm64.dmg`와 `Doan-windows-x64-setup.exe`.
  - 확인: `curl -sI <링크>`의 첫 `location` 헤더에 `/download/v<새 버전>/`이 있다.
- [ ] 공개 레포의 `release` 환경과 그 시크릿·변수를 지운다.
  - 확인: `gh api repos/SinhyeokKang/doan-design/environments`에 `release`가 없다.

## 8. 문서 승격

- [ ] ARCHITECTURE §9를 고쳐 쓴다('CI gate', 'Pull requests into `main`' → 공개 레포 가드, 'Landing site', 'Signing in CI', 'Release builds', 다시 공개할 때의 불변식 한두 줄). PRODUCT §5 Star 카드 문구를 반영한다. `docs/DIRECTORY.md`에 `public-tree/`를 넣고, `docs/features/private-source-split/`를 지운다.
  - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n "repository is public|required reviewer" docs/ARCHITECTURE.md AGENTS.md .agents/skills`가 0줄이거나, 남은 줄마다 이유가 있다.
