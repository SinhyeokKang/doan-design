# windows-port — tasks

`/orchestrate`로 나눠 돌린다. 일정은 2–3일이고, 일정보다 완성도를 우선한다.

- **순서**:
  - 1단계: 기반 배치 A(CLI)와 B(앱 플랫폼 계층)를 병렬로 돌린다. 둘은 파일이 겹치지 않는다.
  - 2단계: A와 B가 합쳐진 뒤 C, D, E를 병렬로 돌린다.
  - 3단계: F(실기)와 G(문서)를 순서대로 한다.
- **파일 소유**:
  - `app/src/main/index.ts`는 D만 고친다. C와 E는 연결할 함수를 export하고, D가 연결한다.
  - `platform.ts`와 공용 표기 모듈은 B가 만든다. C, D, E는 거기에 함수를 더하지 않고, 필요하면 각자의 모듈에 둔다.
  - `isInstalledLocation`은 B가 만든다. C(setup)와 E(업데이트)는 import만 한다.
  - `update/eligibility.ts`는 E만 고친다.
  - `agentAuthView.ts`는 C만 고친다. D3의 문구 교체는 이 파일을 건드리지 않는다.
- **P2 의존**: A4, B5, B6, C 전체, D2, D4의 deep link 부분은 P2–P5 결과를 반영한 뒤 확정한다. 그 전에는 순수 함수와 macOS 무변경 부분만 진행한다.
- **공통 조건**: 각 배치는 macOS `/verify`를 통과해야 한다.
- **명령 표기**: AGENTS 'Commands'에 아직 없는 명령은 "(명령 미정 — G3에서 등록)"으로 표시한다.

## 0. PoC

- [x] **P1** (이 Mac): electron-builder cross-build. 통과했고 조건은 `npmRebuild: false`다. 증거는 `.scratch/windows-port/p1/`에 있다.
- [ ] **P1b** (이 Mac): darwin·arm64 prebuild를 빼는 필터와 ASAR integrity fuse가 exe 리소스에 들어가는지 확인한다.
  - 검증: `win-unpacked`에 `prebuilds/win32-x64`만 남는다. fuse 읽기 도구(`@electron/fuses read`)가 integrity on을 보고한다. (명령 미정 — PoC 스크립트)
- [ ] **P2–P5 스크립트** (이 Mac에서 만들고 Windows PC에서 돌린다): design.md PoC 2–5를 `.scratch/windows-port/win-poc/`에 PowerShell/Node 스크립트로 만든다. 안내 문서를 함께 둔다.
  - 검증: 사용자가 돌린 결과(로그)를 받아 design.md에 반영하고, 어긋난 배치 brief를 고친다.

## 배치 A — Go CLI (`cli/`, `schema/runtime*`, `schema/fixtures/runtime/`)

1. [ ] runtime fixture(valid `socket-pipe.json`, invalid `socket-pipe-remote.json`, `socket-drive.json`, `socket-pipe-other.json`)를 더하고, schema `socket.pattern`과 주석을 바꾼다.
   - 검증: `go test ./...`과 `npm --prefix app test`가 새 fixture를 읽고 통과한다.
   - — commit: `test(schema):` → `feat(schema):`
2. [ ] `ClaimedGit.Owns`를 `os.SameFile`로 바꾸고, unix 전용 호출을 build tag 파일로 나눈다(design 'CLI' 목록). `cli/internal/cli/export_unix.go`에는 tag를 명시한다.
   - 검증: `GOOS=windows GOARCH=amd64 go build ./cli/cmd/doan`, `GOOS=windows go vet ./...`(명령 미정 — G3에서 등록), `go test ./...`, `go vet ./...`.
   - — commit
3. [ ] `/tdd`로 `runtimePath`(`os.UserConfigDir`), `windowsBundle`, onboarding 줄 quoting(공백·한글 경로 fixture)을 만든다.
   - 검증: `go test ./...`.
   - — commit: `test:` → `feat:`
4. [ ] overlapped pipe dial과 `net.Conn` adapter(busy 대기, deadline), pipe 소유자 SID 확인, control proxy의 EOF 처리, Windows errno 판정(`onboarding.go:309`), render 출력 폴더 검사(`render_output.go:93,118`), 자식 환경 변수(`gitinit.go:97`, `onboarding.go:530`), deep link root 형식(`work_rules.go:192`), `GetConsoleMode` terminal 판정, Windows 앱 실행, git 탐색, `filepath.ToSlash` 점검을 넣는다. Windows에서만 도는 `_windows_test.go`를 함께 쓴다.
   - 검증: `go test ./...`, `GOOS=windows go vet ./...`. `_windows_test.go`는 E5의 Windows CI job에서 돈다. 실제 앱 연결은 F에서 확인한다.
   - — commit
5. [ ] CRLF로 저장된 canvas와 `config.json` fixture로 `doan check`와 `doan ls` 결과가 LF와 같은지 테스트한다.
   - 검증: `go test ./...`. 다르면 고치고 같은 commit에 넣는다.
   - — commit

## 배치 B — 앱 플랫폼 계층 (`platform.ts`, 공용 표기 모듈, preload의 플랫폼 값, `windowsPath.ts`, 환경, process, socket, serve 경로)

1. [ ] `/tdd`로 순수 함수를 만든다(design '`/tdd` 대상'의 공용 표기 모듈, `platform.ts`, `windowsPath.ts`, `pipeName`). 공백·한글·드라이브 문자·대소문자 fixture를 넣는다.
   - 검증: `npm --prefix app test`.
   - — commit: `test:` → `feat:`
2. [ ] POSIX 절대경로 가정을 정리한다(design 'POSIX 절대경로 가정 정리' 목록과 grep 결과). 대상은 대화 저장소, profile 경로, 내보내기, 에이전트 보고 경로, 나머지 목록이다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`. grep에 남은 줄이 macOS 전용이거나 URL·rel 경로임을 PR 본문에 목록으로 적는다.
   - — commit
3. [ ] Windows serve 경로 비교와 `serve-withheld` Windows 케이스를 더한다. macOS 합법 이름 fixture와 짝을 짓는다.
   - 검증: `npm --prefix app test`, `go test ./...`(fixture를 공유한다).
   - — commit
4. [ ] 실행 파일 탐색과 자식 환경(Windows 필수 변수, `Path` 키 정규화), PATH 구분자 6곳, CLI 위치·판정(`cli.ts`, `prepare.ts:146`)을 바꾼다. 범위는 `launchEnv`, `onboarding/machine.ts`, `states.ts`, `agentAuth/facts.ts`, `agentAuth/environment.ts`, `cli.ts`, `configBridge.ts`다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`.
   - — commit
5. [ ] spawn 옵션을 한곳으로 모은다(`windowsHide`, `detached`). process 종료는 정상 종료를 먼저 요청하고, 시한이 지나면 `taskkill /T`로 끝낸다. 소유 판단은 생성 시각으로 한다(`conversation/process.ts`, `io.ts`, `sessions.ts`, spawn 지점들).
   - 검증: 4와 같다. turn.done 직후 send가 busy로 거부되지 않는다는 기존 테스트가 통과해야 한다.
   - — commit
6. [ ] 앱 socket과 control socket을 Windows에서 named pipe로 연다(`runtime.ts`, `controlTransport.ts`). `index.ts:1522`의 경로 계산은 `runtime.ts`가 돌려주는 값을 쓰게 해서 `index.ts` 변경을 한 줄로 줄인다. 이 한 줄은 B가 고치고 D가 이어받는다.
   - 검증: 4와 같다.
   - — commit

## 배치 C — provider, 자격 증명, 에이전트 setup (`agentAuth/`, `conversation/prepare.ts`, `agentSetup/`, `installCommand.ts`, `mcpConnectors/`)

P2–P5 결과가 나온 뒤 시작한다.

1. [ ] Windows에서 fence를 만들지 않는다(`prepare.ts`, `manager.ts`, `usageRead.ts`, `mcpConnectors/service.ts`). 판단은 `platform.ts` 한 곳에서 하고, `index.ts` 연결은 D에 넘긴다.
   - 검증: `npm --prefix app test`. "darwin이면 `FenceSetup`이 있고 fence가 만들어진다"는 테스트를 새로 둔다.
   - — commit
2. [ ] Claude `.credentials.json`과 Codex `file` 저장소, `USERPROFILE`과 `COPILOT_HOME` 격리, Keychain 안내 문구를 바꾼다. Antigravity MCP token은 복사한다. Claude는 native `claude.exe`를 찾고, npm `claude.cmd`만 있으면 "native 설치 필요" 상태와 Install 버튼을 보인다(기존 설치를 지우라는 문구는 없다).
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`. macOS 저장소 규칙 테스트는 그대로 통과해야 한다.
   - — commit
3. [ ] 로그인 `$BROWSER` hook을 `.cmd`로 만들고(한글·공백 경로 fixture), 경로 검사를 `path.delimiter` 기준으로 바꾼다. agy `open` shim은 P4 결과를 따른다.
   - 검증: `npm --prefix app test`.
   - — commit
4. [ ] provider CLI 설치 안내를 `.ps1` + `powershell.exe -NoProfile -ExecutionPolicy Bypass -NoExit -File`로 바꾸고 문구도 고친다.
   - 검증: `npm --prefix app test`, `npm --prefix app run lint`.
   - — commit
5. [ ] `/tdd`로 에이전트 setup Windows 계획을 만든다(`windowsSetupPlan`, `addToUserPath`, `removeFromUserPath`, Doan이 만든 junction 판정). 설치 위치 판단은 B의 `isInstalledLocation`을 쓴다. `swap.ts`의 symlink는 Windows에서 `'junction'` type으로 만든다. runner에 연결하고 실패 사유 두 개와 문구를 넣는다.
   - 검증: `npm --prefix app test`.
   - — commit: `test:` → `feat:`
6. [ ] node-pty helper 처리를 macOS 전용으로 바꾼다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`.
   - — commit

## 배치 D — 창, 메뉴, 키, 문구, `index.ts` 연결 (`index.ts`, `prototypeWindow.ts`, `dockIcon.ts`, `settings.ts`, `renderer/`, `main/canvasScript.ts`, `prototypeScript.ts`, `controlTools.ts`)

1. [ ] renderer와 canvas script의 `metaKey`, Ctrl-click secondary press, 단어 삭제 키, ⌘⌥⇧ 표기를 B의 공용 함수로 바꾼다(design '키 입력과 표기' 목록과 grep 결과). 프로젝트 이름 표시의 `split("/")`도 플랫폼 basename으로 바꾼다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`. macOS 표기는 바뀌지 않았음을 기존 테스트가 지킨다.
   - — commit
2. [ ] 창 옵션(`titleBarOverlay`, header 오른쪽 여백, 불투명 배경), 메뉴 버튼과 F10 popup, Windows 메뉴 구성, X = Quit, `flashFrame`, AppUserModelId, `ms-settings:notifications`, 24시간제를 바꾼다.
   - 검증: 1과 같다. 그리고 macOS `/runtime-test`로 창, 메뉴, 닫기 동작이 바뀌지 않았는지 확인한다.
   - — commit
3. [ ] "this PC", File Explorer, Recycle Bin, 알림 설정, Applications 문구, `controlTools.ts` 설명을 바꾼다(`agentAuthView.ts`는 C 몫). `clarify` preset을 읽고 쓴다. 첨부 대화상자와 "Add File or Folder"(`index.ts:2033`)의 Windows 옵션도 넣는다.
   - 검증: `npm --prefix app test`, `npm --prefix app run lint`. `controlTools.ts`를 바꿨으면 해당 `/control-eval` 시나리오를 돌린다.
   - — commit
4. [ ] deep link argv와 `second-instance`, Windows root 형식(`deepLinks.ts`)을 넣는다. C1(fence 생략), B6(pipe), E2(updater)를 `index.ts`에 연결한다. darwin에서 fence 주입이 빠지면 실행이 거부되는 fail-closed 검사를 실행 지점에 둔다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`. "darwin에서 `index.ts`가 fence를 주입하고, 주입이 없으면 실행이 거부된다"는 테스트가 있다.
   - — commit

## 배치 E — 패키징, 업데이트, 릴리스 (`app/package.json` build, `app/scripts/`, `app/resources/icon.ico`, `app/src/main/update/`, `.github/workflows/release.yml`)

1. [ ] `/tdd`로 `windowsUpdateAsset`, 공용 prerelease 판단, Windows 업데이트 자격을 만든다. 자격 판단은 B의 `isInstalledLocation`을 쓴다.
   - 검증: `npm --prefix app test`.
   - — commit: `test:` → `feat:`
2. [ ] `NsisUpdater` 경로를 넣는다(자체 이벤트, `quitAndInstall(true, true)`). 연결 함수는 export만 하고 D가 연결한다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`.
   - — commit
3. [ ] `.ico`, `win`/`nsis` 블록, 플랫폼별 `extraResources`, `npmRebuild: false`, P1b 필터를 넣고 `package.mjs`에 Windows 대상을 더한다. NSIS `customUnInstall`에서 사용자 PATH 항목과 Doan이 만든 junction을 지운다. 업데이트(`${isUpdated}`)일 때는 건너뛴다. 판정 규칙은 C5와 같다.
   - 검증: Windows 패키징 명령(명령 미정 — G3에서 등록)이 `app/dist/`에 NSIS, `.blockmap`, `latest.yml`을 만든다. `win-unpacked/resources/bin/`에는 `doan.exe`만 있다. `npm --prefix app run package`는 그대로 `Doan.app`을 만든다.
   - — commit
4. [ ] `release.yml`에 Windows cross-build와 자산 업로드를 넣고, `releaseChecks.mjs`에 `latest.yml` sha512 확인을 더한다.
   - 검증: `npm --prefix app test`(releaseChecks 테스트는 vitest다). 워크플로 자체는 첫 Windows 릴리스 때 확인하고, 그전까지는 미검증이다.
   - — commit
5. [ ] gate가 아닌 `windows-latest` CI job을 `ci.yml`에 더한다. 이 job은 `GOOS=windows`에서 Windows 전용 Go 테스트(`_windows_test.go`)와 Windows 경로 함수 vitest만 돌린다. `gate`의 needs에는 넣지 않는다.
   - 검증: PR에서 job이 통과한다(`gh pr checks <n>`). `gate`의 결과는 바뀌지 않는다.
   - — commit

## F — 통합 빌드와 Windows 실기 확인 (develop, A–E merge 뒤)

1. [ ] Windows 설치 파일 두 개를 만든다: 버전 N과 N+1(업데이트용).
   - 검증: 두 `latest.yml`의 version이 각각 N, N+1이다. sha512가 설치 파일과 맞는다.
2. [ ] `.scratch/windows-port/checklist.md`를 쓴다. 항목마다 동작, 기대 결과, 실패 판정, 증거(스크린샷이나 로그 경로)를 둔다. 사용자가 본인 계정에서 돌린다.
   - **설치**:
     - SmartScreen "추가 정보 → 실행"으로 설치된다.
     - Defender가 `Doan.exe`와 `doan.exe`를 격리하지 않는다.
     - 시작 메뉴에서 열린다.
   - **첫 실행과 프로젝트**:
     - 첫 실행이 열린다.
     - 프로젝트를 추가하면 canvas가 보인다.
     - 한글·공백이 든 경로의 프로젝트도 열린다.
     - `git init`과 clone이 된다.
   - **창**:
     - header 오른쪽 버튼이 창 버튼에 가리지 않는다.
     - 창 드래그, 최대화, 전체 화면이 된다.
     - 메뉴 버튼과 F10으로 메뉴가 열린다.
     - Alt만 눌렀을 때 아무 일도 없다.
     - X를 누르면 앱이 끝난다. 대화가 도는 중이면 확인 창이 뜬다.
   - **키**:
     - Ctrl 단축키와 표기가 맞다.
     - Ctrl-click이 요소를 고르고 메뉴를 열지 않는다.
     - Ctrl+Backspace가 단어를 지운다.
     - 한국어 IME에서 Enter로 조합을 끝낼 때 글자가 두 번 들어가거나 send가 두 번 되지 않는다.
     - 오른쪽 Alt(한/영)가 메뉴를 열지 않는다.
   - **CLI**:
     - 새 PowerShell, cmd, Git Bash에서 `doan ls`, `doan check`, `doan work`가 된다.
     - 앱이 켜져 있으면 `doan open`이 canvas를 연다. 꺼져 있으면 앱을 띄운다.
     - 이미 열린 터미널에서 `doan`을 찾지 못하는 상황에는 About 안내가 보인다.
   - **deep link와 두 번째 실행**: `doan://` 링크와 두 번째 실행이 기존 창으로 간다.
   - **에이전트 setup**:
     - 사용자 PATH에 `resources\bin`이 들어간다.
     - skill junction이 에이전트 홈에 생긴다.
     - Claude settings와 Codex rules가 들어간다.
   - **Claude 설치 형태**: npm `claude.cmd`만 있을 때 "native 설치 필요"와 Install 버튼이 보인다. 그 버튼으로 native 설치를 마치면 대화가 된다. 기존 npm 설치를 지우라는 문구는 없다.
   - **provider(Claude Code, Codex, Grok Build, Antigravity, GitHub Copilot)**:
     - 미설치일 때 PowerShell 설치 창이 열린다.
     - 로그인이 된다.
     - 한 turn 대화가 된다.
     - 권한 모드를 바꾼 뒤에도 send가 된다.
     - 콘솔 창이 뜨지 않는다.
     - Stop하면 프로세스 트리가 끝난다(작업 관리자로 확인).
   - **첨부, 내보내기, prototype window, 휴지통, 알림**:
     - 파일 첨부와 폴더 끌어다 놓기가 된다.
     - 내보내기 파일이 열린다.
     - prototype window가 열린다.
     - Move to Recycle Bin이 된다.
     - 알림이 뜨고, 알림 설정 버튼이 Windows 설정을 연다.
     - app control 도구 한 번 호출이 된다(control pipe).
   - **업데이트(로컬 feed)**:
     - N을 설치하고 `app-update.yml`을 로컬 generic 서버로 바꾸면 N+1을 받고, 재시작하면 조용히 설치된다.
     - userData, 프로젝트, 로그인이 남는다.
     - 터미널에서 `doan`이 실행 중일 때 업데이트하면 그 `doan.exe`가 강제로 끝나고, 설치는 성공한다.
   - **긴 경로**: 260자를 넘는 깊은 경로의 프로젝트에서 canvas가 열리는지 기록한다.
   - **CLI 대화형**: Windows 콘솔에서 `doan init`이 질문을 던진다.
   - **제거**: 업데이트 뒤 사용자 PATH와 junction이 남아 있다. 제거하면 둘 다 지워진다.
   - **정리**: provider 로그인과 테스트 프로젝트를 지우는 절차를 따른다. 남은 것이 없음을 확인한다.
   - 검증: 항목마다 통과, 실패, 미확인을 기록한다. 실패는 `/deliver`로 고친다.
3. [ ] macOS `/runtime-test`를 돌린다: 첫 실행, 창·메뉴·닫기(창을 숨기는 동작 유지), 대화 한 turn(fence 적용), 에이전트 setup, 업데이트 자격.
   - 검증: 항목마다 기대 결과(변화 없음)와 스크린샷 경로를 둔다. real-state는 pass여야 한다.

## G — 문서 정리 (마지막, 문서마다 commit 하나)

1. [ ] PRODUCT를 현재 규칙으로 고친다. ⌘는 Windows에서 Ctrl, ⌥는 Alt로 읽는다는 규칙을 한 문장으로 두고, 그 밖의 줄은 Windows 분기를 넣는다.
   - 대상:
     - §2 배포(26행)
     - Applications에서 열기(28행)
     - Keychain(47행)
     - userData 보호와 fence 축소 규칙(82행)
     - Ask first 설명(290행)
     - 업데이트 자격(193행)
     - agent setup(196·198행)
     - 알림 설정(188행)
     - 시간제(464행)
     - Look Up(127행)
     - Gatekeeper·Dock·⌘Tab(154행)
     - "App (Mac)"(125행)
     - `Doan.app`(123행)
     - Trash(74·251행)
     - Show in Finder(250행)
     - 첨부 패널(305행)
     - New Folder(153행)
   - 미서명·SmartScreen·sha512 한계와 Windows fence 한계(Copilot GitHub token 포함)도 적는다.
   - 검증: `grep -n "macOS\|Mac\b\|Finder\|Trash\|Keychain\|Applications" docs/PRODUCT.md`의 남은 줄이 모두 macOS 한정 문맥이다.
   - — commit: `docs(PRODUCT):`
2. [ ] ARCHITECTURE를 고친다.
   - 대상:
     - §3: serve의 Windows 경로
     - §4: runtime.json 위치, pipe, Connection contract
     - §7: 플랫폼 계층, spawn, process, 자격 증명, 에이전트 setup, 창·메뉴, deep link, fence 없음
     - §8: CLI Windows 빌드와 build tag 규칙
     - §9: Windows 배포, 업데이트, `npmRebuild: false`
     - §11: runtime schema
   - 검증: 고친 절에서 가리키는 파일 경로가 모두 존재한다(`ls`로 확인).
   - — commit: `docs(ARCHITECTURE):`
3. [ ] 하네스를 고친다(`chore(harness)`, 문서마다 commit).
   - `verify.mjs`에 `GOOS=windows go vet ./...`를 더한다.
   - AGENTS 'Commands'에 Windows 패키징 명령과 Windows vet을 더한다.
   - `/runtime-test` SKILL에 Windows 실기 체크리스트 방식을 더한다.
   - `/release` SKILL의 자산 목록과 "Apple silicon only" 문구를 고친다.
   - 검증: `node .agents/skills/verify/scripts/verify.mjs`가 새 검사를 포함해 통과한다. `node --test .agents/skills/verify/scripts/verify.test.mjs`도 통과한다.
4. [ ] BACKLOG를 고친다.
   - 205행 "supporting them is itself undecided"를 지운다. 40행 macOS x64/universal은 남긴다.
   - 더할 것: Windows fence(후속 feature), 서명, long path(체크리스트 결과), 기존 테스트 전체의 Windows CI, 실기에서 미확인으로 남은 항목.
   - 검증: 링크 확인.
   - — commit: `docs(BACKLOG):`
5. [ ] README에 Windows 다운로드 링크, SmartScreen 안내, 새 터미널 안내를 넣는다. 첫 Windows 릴리스로 자산이 올라간 뒤 `/publish`로 main에 반영한다.
   - 검증: `releases/latest/download/Doan-windows-x64-setup.exe` 링크가 받아진다.
6. [ ] 플랫폼 전용 코드가 플랫폼 계층 밖으로 다시 새지 않게 막는 guard를 둔다(사용자 결정).
   - app: 플랫폼 계층(`app/src/main/platform.ts`, 공용 표기 모듈, `windowsPath.ts`와 그 테스트)과 명시적 허용 목록(Seatbelt fence처럼 macOS 전용인 모듈) 밖에서 다음을 쓰면 gate가 실패한다: `process.platform`, 절대경로 판정으로 쓰는 `startsWith("/")`, `path.posix`/`posix.` import, primary modifier로 쓰는 `metaKey`, 단축키 기호 ⌘ ⌥ ⇧ 문자.
   - Go: build constraint가 없는 파일의 `golang.org/x/sys/unix`, unix 전용 `syscall.` 식별자. `GOOS=windows go vet ./...`가 잡는 빌드 오류는 제외하고, vet이 못 보는 것만 검사한다.
   - 방식: oxlint 규칙(`app/.oxlintrc.json`의 no-restricted-syntax/no-restricted-imports)으로 표현할 수 있으면 그것을 쓰고, 아니면 `/verify`가 돌리는 검사 script와 그 테스트를 둔다.
   - 검증: 심어 둔 위반을 guard가 보고하는 테스트가 있다. 통합 HEAD에서 통과한다. 허용 목록은 ARCHITECTURE §7의 플랫폼 계층 규칙 옆에 적는다(G2).
   - — commit
7. [ ] `docs/features/windows-port/`를 삭제한다.
   - 검증: `/verify`.
