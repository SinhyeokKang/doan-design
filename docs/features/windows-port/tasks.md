# windows-port — tasks

`/orchestrate`로 나눠 돌린다. 배치 A–E는 파일이 겹치지 않게 나눴다. 배치 F와 G는 A–E가 합쳐진 뒤에 한다. 각 배치는 macOS의 `/verify`를 통과해야 한다.

## 0. PoC (이 Mac)

- [ ] **P1** electron-builder 26.18.0으로 빈 Electron 앱을 Windows x64 NSIS로 cross-build한다(`.scratch/windows-port/p1/`). exe 아이콘과 버전 정보가 들어갔는지 확인한다.
  - 검증: 설치 파일이 생기고, `resedit`나 `file`로 PE 리소스에 아이콘과 버전이 보인다. wine이 필요하면 중단하고 대안(CI의 windows runner에서 빌드)을 사용자에게 묻는다.
- [ ] **P2–P5 스크립트 준비**: design.md의 PoC 2–5를 Windows PC에서 돌릴 PowerShell/Node 스크립트와 실행 안내를 `.scratch/windows-port/win-poc/`에 만든다.
  - 검증: 사용자가 Windows PC에서 돌린 결과를 받아 design.md에 반영한다. 결과가 설계와 다르면 해당 배치 brief를 고친다.

## 배치 A — Go CLI (`cli/`, `schema/`)

1. [ ] runtime fixture에 pipe 경로 하나를 더하고 schema `socket.pattern`을 넓힌다.
   - 검증: `go test ./...`과 `npm --prefix app test`가 둘 다 새 fixture를 읽고 통과한다.
   - — commit: `test:` / `feat(schema):`
2. [ ] unix 전용 호출을 build tag 파일로 나눈다. `repo`, `export`, `cli`의 Access, O_NOFOLLOW, Openat, Flock, Stat_t가 대상이다. `export_unix.go`에는 tag를 명시한다.
   - 검증: `GOOS=windows GOARCH=amd64 go build ./cli/cmd/doan`, `GOOS=windows go vet ./...`, `go test ./...`, `go vet ./...`이 모두 통과한다.
3. [ ] Windows `runtimePath`, named pipe dial, `windowsBundle`과 앱 실행, git 탐색, `psQuote`를 추가한다(순수 함수 먼저 `/tdd`).
   - 검증: `go test ./...`. Windows 분기 순수 함수는 macOS에서 테스트한다.
   - — commit

## 배치 B — 앱 플랫폼 계층 (`app/src/main/platform.ts`, 환경, process, socket)

1. [ ] `platform.ts`와 `windowsPath.ts`의 순수 함수를 `/tdd`로 만든다(PATH 병합, PATHEXT, `.cmd` shim 해석, cmd quoting, pipe 이름).
   - 검증: `npm --prefix app test`.
2. [ ] 실행 파일 탐색과 자식 환경(`launchEnv`, `onboarding/machine.ts`, `states.ts`, `agentAuth/facts.ts`, `cli.ts`, `configBridge.ts`)에 Windows 분기를 넣는다.
3. [ ] process 종료와 소유 판단(`conversation/process.ts`, `io.ts`, `sessions.ts`)에 `taskkill /T` 경로를 넣는다.
4. [ ] 앱 socket과 control socket을 Windows에서 named pipe로 연다(`runtime.ts`, `controlTransport.ts`).
   - 검증(2–4): `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`. macOS 경로는 기존 테스트가 지킨다.
   - — commit

## 배치 C — provider, 자격 증명, 에이전트 setup (`agentAuth/`, `conversation/prepare.ts`, `agentSetup/`, `installCommand.ts`, `mcpConnectors/`)

1. [ ] Windows에서 fence를 만들지 않는다(`prepare.ts`, `manager.ts`, `usageRead.ts`, `mcpConnectors/service.ts`). 판단은 `platform.ts` 한 곳에서 한다.
2. [ ] Claude `.credentials.json`과 Codex `file` 저장소를 Windows에서 정상 저장소로 쓴다. `USERPROFILE`과 `COPILOT_HOME` 격리를 넣는다.
3. [ ] 로그인 `$BROWSER` hook을 `.cmd`로 만들고, `:` 경로 거부를 macOS 전용으로 바꾼다. agy `open` shim은 PoC 4 결과를 따른다.
4. [ ] provider CLI 설치 안내를 `.ps1` + 새 PowerShell 창으로 바꾼다.
5. [ ] 에이전트 setup Windows 계획(`doan.cmd` shim, 사용자 PATH, junction)을 `/tdd`로 만들고 runner에 연결한다.
6. [ ] node-pty helper 처리를 macOS 전용으로 바꾼다.
   - 검증(1–6): `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`.
   - — commit은 항목별로 끊는다.

## 배치 D — 창, 메뉴, renderer 표기 (`index.ts` 창·메뉴 부분, `prototypeWindow.ts`, `dockIcon.ts`, `settings.ts`, `renderer/`)

1. [ ] `shortcutLabel`, `primaryModifier`를 `/tdd`로 만들고, renderer의 `metaKey`와 ⌘⌥⇧ 표기를 그 함수로 바꾼다.
2. [ ] 창 옵션(`titleBarOverlay`, 불투명 배경), 창 메뉴와 `autoHideMenuBar`, `flashFrame`, AppUserModelId, `ms-settings:notifications`, 24시간제 판단을 Windows로 분기한다.
3. [ ] "File Explorer", "Recycle Bin" 문구를 넣는다. 문구는 `clarify` preset을 읽고 쓴다.
4. [ ] deep link를 Windows의 argv와 `second-instance`에서 읽는다.
   - 검증(1–4): `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`. macOS 창과 메뉴는 `/runtime-test`로 바뀌지 않았는지 확인한다.
   - — commit

## 배치 E — 패키징, 업데이트, 릴리스 (`app/package.json` build, `app/scripts/`, `app/src/main/update/`, `.github/workflows/release.yml`)

1. [ ] `.ico`를 만들고, `win`과 `nsis` 블록을 넣고, `package.mjs`에 Windows 대상(`doan.exe` 포함)을 더한다.
   - 검증: `npm --prefix app run package -- --win`(또는 배치에서 정한 명령)이 `app/dist/`에 NSIS 설치 파일과 `latest.yml`을 만든다. macOS `npm --prefix app run package`는 그대로 `Doan.app`을 만든다.
2. [ ] `NsisUpdater` 경로, Windows 업데이트 자격, 자산 이름을 `/tdd`로 넣는다.
   - 검증: `npm --prefix app test`.
3. [ ] `release.yml`에 Windows cross-build와 자산 업로드를 넣고, `releaseChecks.mjs`에 `latest.yml` 확인을 더한다.
   - 검증: `node --test` 대상 release 스크립트 테스트가 통과한다. 워크플로 자체는 `/release` 때 확인하고, 그전까지는 미검증으로 남긴다.
   - — commit

## F — 통합 빌드와 Windows 실기 확인

1. [ ] develop에서 Windows 설치 파일을 만든다. 버전은 업데이트 확인을 위해 두 개(N, N+1) 만든다.
2. [ ] `/runtime-test` Windows 체크리스트(spec 완료 조건 3)를 `.scratch/windows-port/checklist.md`에 쓰고, 사용자가 Windows PC에서 돌린다.
   - 검증: 항목마다 통과, 실패, 미확인을 기록한다. 실패는 `/deliver`로 고친다.
3. [ ] macOS 쪽 `/runtime-test`: 첫 실행, 창·메뉴, 대화 한 turn, 에이전트 setup이 바뀌지 않았는지 확인한다.

## G — 문서 정리 (마지막)

1. [ ] PRODUCT §2 배포 문장, fence가 없다는 Windows 한계, 단축키 표기를 현재 규칙으로 고친다.
2. [ ] ARCHITECTURE §4(runtime.json과 pipe), §7(플랫폼 계층, 자격 증명, 에이전트 setup, Windows 창), §8(CLI Windows 빌드), §9(Windows 배포와 업데이트), §11(runtime schema)을 고친다.
3. [ ] AGENTS.md 'Commands'에 Windows 패키징 명령과 `GOOS=windows go vet ./...`를 더한다(`chore(harness)`).
4. [ ] README에 Windows 다운로드 링크와 SmartScreen 안내를 넣는다(`/publish`로 main에 반영).
5. [ ] BACKLOG의 "other platforms ... undecided" 항목을 지우고, Windows 미검증 항목과 fence를 후속 과제로 적는다.
6. [ ] `docs/features/windows-port/`를 삭제한다.
   - 검증: `doan check`(해당 없음), 문서 링크 확인, `/verify`.
