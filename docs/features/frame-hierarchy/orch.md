# frame-hierarchy — orchestration

- 출처: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 hash: `8cd4fef50` (origin/develop과 같다)
- 통합 브랜치: `feat/frame-hierarchy` → PR 대상 `develop` (lead가 merge)
- lead 터미널: `term_270ab13c-ad2b-4436-94cb-2459f636322b`(Orca mail, 제목 `[conductor frame-hierarchy]`, 본문은 파일로)
- 병렬 feature: canvas-docs(`feat/canvas-docs`). 겹치는 batch(F3)는 canvas-docs가 develop에 merge된 뒤 `origin/develop`을 merge하고(rebase·force push 없음) 시작한다.

## 결정 기록

| 질문 | 결정 |
|---|---|
| task 1 draft | 완료 — 사용자가 확정했다(`8b984c79b`) |
| 열린 제품 질문 | 없음 — spec·design의 결정표가 모두 답한다. conductor 판단 |
| 프로토타입 스크립트가 전체 기준 번호를 함께 보고할지 | conductor 판단 — design.md가 `/tdd`에서 정한다고 했다. F1-TS가 정하고 handoff에 적는다. 보드 drawer 번호와 같아야 한다 |
| `ipc.ts` 번호 타입 변경으로 `controlTools.ts`가 컴파일되지 않을 때 | conductor 판단 — F1-TS·F2-APP는 typecheck에 필요한 최소 타입 수정만 한다. `doan_list_canvases` 출력·설명과 `doan_get_prototype` 설명은 F3 |
| `viewerApp.js` 번들 재생성 시점 | conductor 판단 — `canvasTree.ts`·`prototypeScript.ts`가 export 번들에 들어가 F1-TS부터 `viewerInspect` drift와 parity 테스트가 빨개진다. 통합 브랜치를 녹색으로 두려고 F1-TS가 지금 재생성하고 Go export digest를 갱신한다. canvas-docs와의 충돌은 merge 때 다시 생성해서 푼다. `shell.js`·`lib.js`·`player.js`는 F3 그대로 |
| 프로토타입 보고 모양 | F1-TS 결정 — 스크립트는 frame마다 `index`와 앞 1,000개 frame의 `parents` 트리를 보고하고, `reports.ts`가 `parent`와 번호를 만든다. 목록에서 빠진 frame도 형제 자리를 차지하므로 걸러진 `parent`만으로는 보드 번호를 만들 수 없다 |
| 라벨 겹침 판정 기준 | conductor 판단 — frame 폭 띠로 두고 design.md 한계에 적는다. draft가 보이는 라벨은 모두 그려지고, 글자 폭 측정은 순수 함수 경계와 reload 재측정 비용을 만든다 |
| F3 전 develop merge·tester build | 하지 않는다 — viewer drawer(`lib.js`)는 F3 전까지 위치 번호라 라벨과 어긋난다. PR은 F3 뒤 하나만 연다 |
| guide 용량 | lead 지시 — develop의 `skill.md`가 출력 한도(5760/5760)에 찼다. guide 줄은 짧게 쓴다. guide 커밋이 들어가지 않으면 그 커밋만 feat/project-thumbnail PR(약 200 token 확보)이 merge될 때까지 보류하고, `origin/develop`을 merge한 뒤 비워진 자리에 맞춘다. 그 PR이 다시 쓰는 줄을 따로 압축하지 않는다. PR이 막히면 lead에 mail |
| F3 시작 시점 | lead 결정 — canvas-docs를 기다리지 않고 지금 develop 위에서 시작한다. guide 커밋만 project-thumbnail의 압축을 기다린다. 겹침은 나중에 들어오는 canvas-docs가 푼다. F3가 들어가기 전에는 develop에 넣지 않는다 |
| eval 에이전트 | 사용자 지시(lead 전달) — `/agent-eval`·`/control-eval`은 Claude만(`--agents claude`, Claude가 Claude를 채점). runner 기본값 변경이 develop에 들어오기 전에는 직접 `--agents claude`를 넘긴다 |
| export viewer drawer typeahead | conductor 판단 — 기존 빌드에도 없는 동작이라 이 feature에서 더하지 않는다. spec 4의 typeahead 문장은 메인 창 drawer에만 해당한다. PRODUCT 승격 때 viewer drawer에 typeahead가 있다고 쓰지 않는다 |
| task 14 문서 승격 | conductor가 문서 커밋으로 한다(orchestrate §5) |
| 결정 경로 | lead 지시: 제품·범위·구현 질문은 선택지와 추천을 붙여 lead에 mail로 묻는다. 사용자에게 직접 묻는 것은 PRODUCT·ARCHITECTURE에 적힌 것을 바꿀 때, 확정 draft와 사용자에게 보이게 다를 때, 실제 계정·로그인·사용자 기기 상태에 닿을 때뿐이다 |
| 모델 | Claude만(Opus ≤ medium, Sonnet ≤ high). 계열 교차 없음 |

## batch

| batch | 항목 | 파일 소유 | 선행 | 모델·effort(이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| F1-GO | 2, 3, 7(`ls --json`과 통합 테스트만, guide 제외) | `schema/fixtures/frame-tree/`, `cli/internal/canvas/`, `cli/internal/cli/`의 `ls` 코드와 테스트(`skill.md`·`skill_test.go` 제외) | 없음 | Opus medium(두 언어가 읽는 fixture 모양을 정한다) | `go test ./...` · `go vet ./...` · windows vet | 통합 `a7099c571..5b3504cfb`, 리뷰 1회·수정 1회 |
| F1-TS | 4(`canvasTree.ts` 함수), 5 | `app/src/renderer/**/canvasTree*`, `prototypeScript*`, `canvasScript*`, `prototype/reports*`, `prototype/ipc.ts` | fixture 읽는 테스트는 F1-GO 뒤(deferred) | Opus medium(주입 스크립트의 걸러지기 전 조상 판단) | `npm --prefix app test` · typecheck · lint | 통합(5커밋, 마지막 perf), 라운드 2·리뷰 1 |
| F2-APP | 4(Quick Open 항목, 라벨 판정, `staticFrames`), 6, 8, 9(`doan_list_canvases` 출력·설명 제외) | renderer drawer·라벨·Quick Open·Play drawer, `main/view.ts`, `frameCap.ts`, `playSession/` | F1-TS 통합 | Opus medium(`CanvasController` 라벨 hit·reload 재사용) | `npm --prefix app test` · typecheck · lint | 통합(2커밋), 리뷰 1 |
| F3-LATE | 9(`doan_list_canvases`·`doan_get_prototype`), 10(guide는 F3-GUIDE로 분리) | `cli/internal/cli/skill.md`·`skill_test.go`, `app/src/main/controlTools.ts`, `cli/internal/export/viewer/`, `app/scripts/viewerInspect.mjs`, export digest | F2-APP 통합 + canvas-docs merge 뒤 `origin/develop` merge | Opus medium(digest, viewer) | `go test ./...` · vet ×2 · `npm --prefix app test` · `node app/scripts/viewerInspect.mjs --check` | 대기 |
| F3-GUIDE | 7(guide) | `cli/internal/cli/skill.md`·`skill_test.go` | project-thumbnail PR merge 뒤 `origin/develop` merge | Sonnet high(짧은 문장을 용량에 맞추기) | `go test ./...` · vet ×2 | 대기 |
| F4-SYNC | 11 | `/design-sync`가 고치는 renderer CSS, `docs/design/` | F2-APP(viewer 부분은 F3) | Opus medium(측정 비교) | `/design-sync` 보고서 | 통합(7커밋), 리뷰 1·수정 1 |
| F5-RT | 12 | `.scratch/` probe만 | F3·F4 | Sonnet high(단계가 많고 판단은 적다) | probe exit 0, 스크린샷, 수치 | 대기 |
| F6-EVAL | 13 | `eval/` 시나리오·fixture, `docs/usability-eval/` | F3 | Sonnet high(round 실행과 기록) | self-test PASS ×2, round 기록 | 대기 |
| 문서 | 14 | PRODUCT, ARCHITECTURE, `docs/design/`, BACKLOG, draft 이동, feature 디렉터리 삭제 | 모두 | conductor | PR diff, `doan ls`/`check`, `verify.mjs --eval` | 대기 |

batch마다 독립 `/code-review` 워커(Opus medium, 보고만)를 둔다.

## 겹침과 순서

- F1-GO ∥ F1-TS(파일 겹침 없음). F1-TS의 fixture 테스트는 F1-GO 통합 뒤 새 Task로 보낸다.
- F2-APP는 F1-TS 통합 뒤. F3-LATE는 F2-APP 통합과 canvas-docs merge 뒤. F4는 F2 뒤 시작할 수 있으나 F3와 renderer 파일이 겹치지 않을 때만 병렬로 둔다.
- F5·F6은 F3 뒤 병렬(F5는 GUI probe, F6은 eval이라 겹침 없음. 정적 게이트는 서로 돌리지 않게 조율한다).

## 통합과 검증 기록

(batch를 통합할 때마다 여기에 적는다.)

- F1-GO: 독립 리뷰(Opus medium) 🔴 0 · 🟡 1 · ⚪ 4. 🟡(프로토타입 스크립트가 html-cases로 고정되지 않는다)은 F1-TS에 넘겼다. ⚪1·2·4는 수정 라운드 1(`e0a00986c`, `5b3504cfb`)에서 고쳤고 ⚪3(eval 채점은 `ls`의 `parent`를 읽는다)은 F6 brief에 넣는다. 통합 HEAD에서 `go test ./...`·`go vet ./...`·windows vet exit 0.
- F1-TS: 라운드 2에서 fixture 테스트와 번들 재생성. 독립 리뷰(Opus medium) 🔴 0 · 🟡 0 · ⚪ 4(`doan_get_prototype` 설명은 F3, 평평한 보드·Play 번호는 F2, ARCHITECTURE §3 'Reports'는 task 14). 통합 HEAD에서 `/verify` PASS(첫 실행은 이 checkout에 Electron 바이너리가 없어 실패했고, 설치 뒤 다시 돌렸다).
- F2-APP: 독립 리뷰(Opus medium) 🔴 0 · 🟡 1(라벨 겹침 판정 — 한계로 기록) · ⚪ 5. Quick Open 1,000 캔버스 테스트는 단독으로 10–18 s 걸려 전체 실행 부하에서 20 s timeout에 걸릴 수 있다. 기준 브랜치와 시간이 같아 이 diff와 무관하다. F3로 넘길 것: `doan_list_canvases` 설명과 테스트(출력은 이미 `parent`·`number`), `view.ts`가 id 없는 항목을 뺄 때 CLI `number`를 그대로 옮기는 문제(⚪3), `frameLabels.ts` `topFrames` 주석과 viewer의 중첩 라벨(⚪5), VoiceOver 이름 확인은 F5(⚪1).
- F2-APP 수정 라운드 1(`8a9ee2015`): Quick Open frame 항목 객체 모양을 하나로 되돌렸다. 통합 HEAD `/verify` PASS(첫 실행은 성능 테스트 비율 37.18배로 실패했다. 부하에서 기준 브랜치도 17배까지 흔들려 flake 가능성은 남는다).
- `origin/develop` merge(`31d4e2037`, #617 hold-Z zoom): `viewerApp.js`를 다시 만들고 export digest 10개를 갱신했다. `/verify` PASS. F4-SYNC는 이 merge를 받은 뒤 `canvasScript.ts` hover 수정(중첩 라벨 hover 표시)을 하는 중이다. 다음: F4 독립 리뷰·통합 → canvas-docs merge 대기 → F3 → F5·F6 → 문서(task 14) → PR.
- F4-SYNC 완료(worktree `fh-f4-sync`, 로컬 4커밋, 게이트 exit 0, handoff `.scratch/handoff-F4-SYNC.md`): 중첩 라벨 hover 표시를 `canvasScript.ts`에서 고쳤다. 아직 통합하지 않았다. 남은 것: 독립 리뷰, hover 버그 postmortem, 통합. viewer frame은 F3, 좁은 header 폭과 VoiceOver는 F5.
- F4-SYNC 통합: 독립 리뷰 🔴 0 · 🟡 3(주석, postmortem, 중첩 라벨 hit 띠 미측정) → 수정 라운드 1에서 모두 고쳤다. postmortem Fix 줄은 develop squash 커밋이 생기면 채운다. 좁은 header 폭은 'Not verified'로 남겼다. `/verify`는 머신 load average 116–180에서 타이밍 테스트가 번갈아 실패했고, load가 20으로 내려간 뒤 PASS했다.
- F5-RT(메인 앱 부분, `80cf306f3` 대 develop `38af008a8`): probe exit 0, 15/15 PASS, 앱 결함 없음. Chromium AX 이름은 '2.1 Answer'로 번호와 이름이 떨어져 읽힌다. 1,000 frame 캔버스(load 6–13)는 두 빌드 모두 50 ms 넘는 task 0개이고, zoom 중 16–50 ms task는 브랜치가 3–6개, develop이 0–2개다(가장 긴 것 34 ms). 남은 것: export 파일(F3 뒤), 실제 VoiceOver, header 버튼 40 px 하한 잘림. 마지막 실행의 real-state는 사용자가 띄운 Doan.app이 자기 ui-state.json을 바꿔 판정하지 못했다(앞선 실행은 통과).
- F3-LATE 통합(`b7969c0ba`·`d2c91aeca`·`4e718d0bb`): 독립 리뷰 🔴 0 · 🟡 1(고아 `visibleLabelPlacement`, 수정 라운드 1에서 지웠다). `origin/develop`(Claude만 쓰는 eval) merge `2cc931636`. `/verify`는 load 18에서 PASS(load 56–63일 때는 관계없는 runner 테스트가 흔들렸다). `--eval`의 `eval/lib/socket.test.ts` `runtime/valid/socket-pipe.json` 실패는 이 브랜치가 건드리지 않은 파일이라 develop의 문제로 lead에 알렸다.
- F6-CEVAL(`control-eval-frame-hierarchy-261212`, Claude만): C1·C3·C3b·C3c·C11·C12·C12b·C13·C14·C15 10/10 통과, real-state 10/0/0, 회귀 없음. `doan_get_prototype`를 쓰는 시나리오 정의는 없다. 어느 실행도 `doan_list_canvases`·`doan_get_prototype`를 부르지 않아 새 `parent`·`number` 출력을 에이전트가 읽은 증거는 없다(한계로 PR에 적는다).
- F5-RT export 부분: probe exit 0, 11/11 PASS, 회귀 없음(중첩 없는 export는 develop과 행 textContent의 공백 하나만 다르다). viewer drawer typeahead는 develop에도 없는 기존 공백이다. 남은 것: 실제 VoiceOver, viewer 라벨 Shift·오른쪽 클릭·hit 띠.
- F3 viewer design-sync(`c57c4f317`·`e3484953a`, cherry-pick): 모든 측정 행이 draft·메인 창 값과 같아 구현 수정 없음. 통합 HEAD `/verify`는 아직 돌리지 않았다. 남은 것: viewer design-sync 독립 리뷰, F3-GUIDE(#619 merge 대기), 새 `/agent-eval` 시나리오, task 14 문서 승격, PR.
- viewer design-sync 독립 리뷰(Sonnet high) 🔴 0 · 🟡 2(310 px는 headless 값, 테스트가 일부 규칙만 고정) → 수정 라운드(`483cc382c`·`4d297291d`)에서 고쳤다.
- F6-AEVAL: 새 시나리오 W26(#619와 id가 겹쳐 W28로 바꿨다, `904cd6e8b`의 cherry-pick; `8d57383f7`, 그룹 frame 사용을 `doan ls --json`의 `parent`로 채점). 이 checkout에서 `node eval/run.ts --self-test` → self-test PASS (56 scenarios). 실제 round는 F3-GUIDE 뒤.
