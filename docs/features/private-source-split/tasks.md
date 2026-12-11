# private-source-split — tasks

순서: 보존 → PoC → 코드와 문서(공개 레포에서) → 비공개 레포 생성 → 공개 레포 정리 → 첫 릴리스 → 문서 승격. GitHub 설정을 바꾸는 단계(4–7)는 되돌리기 어려우니 각 단계를 시작하기 전에 소유자 승인을 받는다.

## 0. 선행 조건 (소유자)

- [ ] 서명 인증서 `.p12`와 암호, App Store Connect API 키 `.p8`, Key ID, Issuer의 원본을 소유자가 가지고 있다. GitHub 시크릿은 다시 읽을 수 없어서, 원본이 없으면 비공개 레포에서 서명할 수 없다.
  - 확인: 소유자 확인. 명령 없음.

## 1. 증거 보존 (레포를 바꾸지 않는다)

- [ ] 공개 레포의 ref 목록 저장: `git ls-remote origin > refs-before.txt`(브랜치, 태그, `refs/pull/*`).
- [ ] `git bundle create doan-all.bundle --all`(로컬 작업자 브랜치 포함), `git clone --mirror`, GitHub 마이그레이션 export. 각 sha256을 기록한다.
- [ ] 해시로 제3자 시점 증명을 접수하고, 오프라인 두 곳에 백업한다.
- [ ] 비공개 레포 이름을 정한다.
  - 확인: `git bundle verify doan-all.bundle` 통과, `sha256sum` 기록 파일 존재. 증명 접수증 보관(소유자).

## 2. PoC: 레포 간 릴리스 게시

- [ ] 버리는 공개 레포 하나에 불변 릴리스와 `v*` 태그 규칙을 켠다. 다른 레포의 워크플로에서 fine-grained PAT로 태그를 만들고 초안 릴리스를 만들어 게시한 뒤, 에셋 다운로드 URL과 `latest-mac.yml`을 읽는다.
- [ ] 결과를 design.md 'PoC 의존'에 기록하고, 버리는 레포와 토큰을 지운다.
  - 확인: 명령 미정 — 소유자 확인 필요(`.scratch/`의 일회성 PoC).

## 3. 코드와 문서 (공개 `develop`에서, PR로)

- [ ] `/tdd`: `publicTreeViolations`, `RELEASE_REPO`, `publicReleaseSteps` 테스트 추가, red 확인.
- [ ] `/implement`: `releaseChecks.mjs`, `checkReleaseVersion.mjs`, `release.yml`의 `publish`(공개 레포 태그, 초안, 허용 목록 검사, `PUBLIC_RELEASE_TOKEN`), `ci.yml`의 self-hosted 라벨.
  - 확인: `node --test .agents/skills/verify/scripts/*.test.mjs`, `npm --prefix app test`, `node .agents/skills/verify/scripts/verify.mjs` 통과.
- [ ] 공개 `releases` 브랜치 내용 준비(`.scratch/`에서): 바이너리 전용 README, `LICENSE`, `NOTICE`, `SECURITY.md`, `web/`(푸터 링크 `blob/releases/…`), `pages.yml`(트리거 `releases`, 배포는 별도 잡), `pr-guard.yml`.
  - 확인: 준비한 트리에서 `publicTreeViolations` 결과가 빈 배열.
- 커밋 경계: tdd+implement 한 PR. 공개 트리 준비물은 커밋하지 않는다.

## 4. 비공개 레포 생성 (소유자 승인 후)

- [ ] 비공개 레포를 만들고 모든 브랜치와 태그를 푸시한다(`git push --all`, `git push --tags`). 공개 레포의 `develop`은 이 시점부터 푸시를 멈춘다.
- [ ] `release` 환경, 시크릿, 변수, `PUBLIC_RELEASE_TOKEN`, `develop`·`main` 보호, "Release tags are permanent" 규칙을 설정한다.
- [ ] 전용 macOS 사용자 계정에 self-hosted runner를 등록하고, 비공개 레포 PR에서 `gate`가 통과하는지 본다.
- [ ] 로컬 원격 변경: `origin` → 비공개, `public` → 공개.
  - 확인: 비공개 레포의 `develop`·`main` SHA = `refs-before.txt`의 공개 `develop`·`main`. 비공개 레포의 PR 하나에서 `gh pr checks <n>` 통과.

## 5. 공개 레포 정리 (소유자 승인 후)

- [ ] `releases` 고아 브랜치를 푸시하고 기본 브랜치로 지정한다. Pages 소스와 Actions 정책 경로를 바꾸고, `releases` 브랜치 보호를 건다.
- [ ] doan.design이 `releases`에서 배포되는지 확인한다.
- [ ] 공개 레포의 `develop`·`main`을 지우고, 협업자 teeroz·eatnows를 제거한다.
  - 확인: `git ls-remote public`을 `refs-before.txt`와 비교해 `develop`·`main` 두 줄만 다르다. `gh api repos/SinhyeokKang/doan-design/collaborators`에 소유자만 남는다. 공개 레포 기본 브랜치에서 `publicTreeViolations` 결과가 빈 배열.

## 6. 하네스와 문서 (비공개 `develop`에서)

- [ ] `/release`, `/publish`, `/tester-build`, `deliver/lead.md`, AGENTS.md, `docs/CONTRIBUTING.md`를 새 구조에 맞게 고친다. 비공개 기간에는 병합 제목에서 `(#n)`을 뺀다.
  - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과. 스킬 문서는 사람이 검토한다.
- 커밋 경계: `chore(harness): …` 문서마다 한 커밋.

## 7. 첫 릴리스 (소유자 승인 후)

- [ ] `/release`로 비공개 레포에서 다음 버전을 낸다. 초안이 공개 레포에 생기는지, 태그가 `releases` HEAD를 가리키는지, 에셋이 모두 있는지 확인한 뒤 게시한다.
- [ ] 전환 전 마지막 릴리스를 설치한 copy가 새 버전으로 자동 업데이트되는지 확인한다(macOS, Windows). `releases/latest/download/` 링크 두 개가 새 버전을 받는지도 확인한다.
  - 확인: `/runtime-test`로 업데이트 확인. 다운로드는 `curl -sIL`의 최종 URL에 새 버전 태그가 들어 있다.

## 8. 문서 승격

- [ ] ARCHITECTURE §9를 고쳐 쓴다('CI gate', 'Pull requests into `main`' → 공개 레포 가드, 'Landing site', 'Signing in CI', 'Release builds', 새 항목 'Reopening the source'). `docs/DIRECTORY.md`에 변화가 있으면 반영하고, `docs/features/private-source-split/`를 지운다.
  - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n "repository is public" docs/ARCHITECTURE.md` 결과를 사람이 검토한다.
