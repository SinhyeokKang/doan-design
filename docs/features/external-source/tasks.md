# 외부 소스 저장소 연결 — tasks

결정은 design.md '결정'(D1–D15)과 '진행자 판단'을 따른다. design '열린 질문'은 해당 task를 시작하기 전에 사람에게 묻는다.

## PoC

- [x] P1. provider별 추가 디렉터리(design 'PoC 의존'). 결과는 아래 'PoC 결과'.
  - **커밋 경계**: `docs(feature): external-source PoC results`

## PoC 결과

2026-11-30, claude 2.1.332 · codex 0.172.0 · agy 1.5.15 · copilot 1.0.112 · cursor-agent 2026.10.22. 실제 로그인 사본(임시 HOME, 끝난 뒤 삭제, 실제 Keychain 항목 메타데이터 전후 동일). 기록: `.scratch/external-source/p1.md`, 원자료 `raw/`.

칸은 `읽기/쓰기`, 앞은 소스를 추가 디렉터리로 넘김, 뒤는 넘기지 않음. "물음"은 승인 요청이 왔고 승인하면 된 칸, "–"는 모델이 시도하지 않은 칸이다. Claude·Codex는 비대화형 실행이라 Ask first의 "막힘"은 승인 없이는 못 한다는 뜻이다.

| provider | Ask first | Accept edits | Plan | Full access | 소스 하네스 자동 로드 |
|---|---|---|---|---|---|
| Claude | ok/막힘 · 막힘/– | ok/ok · 막힘/막힘 | ok/– · ok/– | ok/ok · ok/ok | 안 읽음 (`CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`이면 `CLAUDE.md`만) |
| Codex | ok/막힘 · ok/막힘 | ok/ok · ok/막힘 | ok/막힘 · ok/막힘 | ok/ok · ok/ok | 안 읽음 |
| Antigravity | ok/물음 · 물음/물음 | ok/ok · 물음/물음 | Doan이 안 냄 | ok/ok · ok/ok | `AGENTS.md`를 읽음 |
| Copilot (ACP) | 물음/물음 · 물음/물음 | Doan이 안 냄 | 물음/막힘 · 물음/물음 | ok/ok · ok/ok | 안 읽음 |
| Cursor | 미실행 (요금제 한도) | | | | |

- Copilot ACP는 `--add-dir`와 `additionalDirectories` 모두 효과가 없었다. CLI `-p --add-dir`는 소스의 `.github` skill·agent를 신뢰된 설정으로 싣는다.
- Codex 기본 app-server는 실행 중 turn마다 `writableRoots`를 바꿀 수 있었다. Doan `doan-workspace` 프로필에서는 확인하지 않았다.
- Claude Plan에서 추가 디렉터리 없이 소스 읽기는 실제 모델로 ok, 가짜 API로는 막힘이었다. 원인은 확인하지 않았다.
- Copilot Plan은 승인한 명령으로 소스에 썼다(소스 연결과 무관한 결함 후보, BACKLOG).
- 남은 것: Cursor 전체, Codex `doan-workspace` 프로필의 writable root 변경. 둘 다 구현 task 6 전에 확인하고, 안 되면 task 10에서 BACKLOG에 올린다.

## 구현

1. [x] UI 초안: `.doan/canvases/external-source.html`(프레임 `setup-separate`·`settings-source`·`source-notices`). 사람이 2026-11-30에 확정했다. 그리는 동안 정한 것은 design.md D7–D10이다. 검증: `doan check`가 이 캔버스에 finding 없음, `doan ls`의 frame id 3개가 요청과 같음.
1a. [x] UI 초안 추가: 프레임 `setup-multiple-remotes`·`setup-remote-selected`(D11). 사람이 2026-11-30에 확정했다. 검증: `doan check`가 이 캔버스에 finding 없음, `doan ls`의 frame id 5개가 요청과 같음.
1b. [x] UI 초안 추가: 프레임 `settings-source`에 Choose folder 메뉴 열림 타일(D14). 사람이 2026-11-30에 확정했다. 검증: `doan check`가 이 캔버스에 finding 없음(공용 `.doan/assets/mock.css` 경고 제외), frame export에서 메뉴가 잘리지 않음.
2. [ ] 형식: `schema/config.v2.schema.json`과 fixture(정상, `sources` 2개, 잘못된 remote, `.doan/source/` 접두사), `schema/fixtures/git-remote/cases.json`, app-socket v2 `doanFolder`와 `changes` label. `v` 1 config fixture가 그대로 읽히는지 포함. 검증: `go test ./...`, `npm --prefix app test` green.
   - **커밋 경계**: `feat(schema): config v2 sources and git remote fixtures`
3. [ ] 순수 함수 테스트(red): design '순수 함수' 전부. 경계 사례: 연결 파일 손상·알 수 없는 `v`·상대 경로, `mismatch`, 소스가 symlink·Doan 폴더와 같음·포함·포함됨·userData 안·git 최상위 아님, remote 여러 개(같은 저장소를 가리키는 remote 여럿, GitHub 아닌 remote 섞임, 서로 다른 GitHub 저장소 둘), 접두사 경로의 `..` 탈출. 검증: `go test ./...`, `npm --prefix app test`에서 새 테스트가 red.
4. [ ] 순수 함수 구현. 검증: `go test ./...`, `npm --prefix app test` green.
   - **커밋 경계**: `feat: source mapping and virtual source paths`
5. [ ] CLI: 연결 파일, `doan config --source-folder`·`--clear-source`, `doan init --source-folder`와 `--git-init` 조건, GitHub 저장소가 여럿인 소스 폴더(D12), 기존 local 프로젝트 연결과 반복 init의 저장 모드 보존(D13), `ls`의 `source`, `check`의 접두사 해석과 `source_not_mapped`, `export`. 검증: `go test ./...`, `go vet ./...` green. 임시 Doan 저장소와 임시 소스 저장소로 `go run ./cli/cmd/doan ls --json --repo <tmp>`가 `not_mapped` → `mapped` → (소스 삭제) `missing` → (remote 변경) `mismatch`를 보고한다. `sources` 없는 저장소의 `ls`·`check` 출력이 변경 전과 같다(골든 비교).
   - **커밋 경계**: `feat(cli): link a source repository`
6. [ ] app main: 서버의 접두사 해석, 소스 감시, 대화 추가 디렉터리(P1대로; 시작 전에 'PoC 결과'의 남은 확인 두 가지를 먼저 본다), 경로 라벨, onboarding `doanFolder`(기본값 `<repository>-doan`, New Folder… 저장 패널은 폴더를 바로 만들지 않고 Add project 때 만든다, 고른 저장소 D11), 공개 온보딩 v2와 CLI의 clone 검사·실행·응답(D15). 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` green. 서버 테스트가 소스 루트의 `.git`·`.env`·symlink 탈출을 막는다. `node --test 'app/runtime/*.test.ts'` green.
   - **커밋 경계**: `feat(app): serve and watch the linked source`
7. [ ] app renderer: 설정 패널(Separate folder 아코디언 중첩 카드, 기본 Doan 폴더와 Change 메뉴, "Doan will:" 목록, 앱 폴더 줄의 Change(D8), URL 아래 버튼 묶음과 구분선(D9), 바깥 박스·안내 문장 제거(D10), remote 없음 notice, 'Source repository' 줄과 메뉴(D11)), Project Settings 절(D14: 메뉴 선택 시 연결, Escape로 취소), 프로젝트·캔버스 notice. `/design-sync`로 초안과 맞춘다. 검증: `npm --prefix app test`, typecheck, lint green, `/design-sync` 측정이 `docs/design/`에 기록됨.
   - **커밋 경계**: `feat(app): source repository settings and notices`
8. [ ] skill·guide·eval: `doan` 스킬 stub·guide에 D3·D4 규칙, `eval/`에 소스 연결 scenario. 검증: `node eval/run.ts --self-test` PASS, `npm --prefix app run package` 뒤 `/agent-eval` 한 round에서 에이전트가 `../source/…`로 토큰을 링크하고 `doan check`를 통과한다.
   - **커밋 경계**: `feat(skill): guide for a linked source`
9. [ ] 전체 gate와 실제 앱: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS. `/runtime-test` probe: 소스 없는 기존 프로젝트 그대로, Separate folder 새 설정(git 저장소 있음·없음, 위치에 이미 `.doan/` 있음, GitHub 저장소 둘인 앱 폴더), 캔버스가 소스 토큰으로 그려짐, 열린 캔버스에서 소스 폴더 삭제·복원, `mismatch`, Remove 확인, 대화 에이전트가 소스 파일을 고침. 검증: probe 스크린샷과 결과 기록.
10. [ ] 문서 승격과 삭제:
    - PRODUCT: §3 In scope 5 'Tie to code', §5 item 0 'Doan files'(세 radio)·Project step(앱 폴더 줄의 Change D8, URL 아래 버튼 묶음 D9, 바깥 박스 제거 D10, 'Source repository' 줄 D11)·Project Settings, item 1 Add Projects, item 2 notice, item 8 `doan init`.
    - ARCHITECTURE: §1 규약 6·7과 `check` 규칙, §3 serving scope·export, §7 대화 추가 디렉터리, §11 형식 목록, §12 `config`·`init`·`ls`·Storage, §13 'Read-only Git metadata'.
    - BACKLOG: 소스 여러 개, 기존 프로젝트 이전, GitHub 아닌 소스.
    - `docs/DIRECTORY.md`(새 schema fixture 폴더), `docs/design/`(task 7 측정), `docs/USABILITY-EVAL.md`(task 8 결과)를 확인한다.
    - `docs/features/external-source/`를 지운다. 검증: `grep -rn 'external-source' docs` 결과가 없다.
    - **커밋 경계**: 문서마다 `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`
