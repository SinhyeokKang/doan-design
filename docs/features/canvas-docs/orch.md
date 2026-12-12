# canvas-docs — orchestrate 기록

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 커밋: `70a701b4a` (`feat/canvas-docs`, develop에서 lead가 만들었다)
- 통합 브랜치: `feat/canvas-docs` → PR 하나(base `develop`). merge는 lead가 한다.
- task 1(draft 확정)은 develop에서 끝났다(`673a0469e`).

## 결정 기록

| 질문 | 결정 |
|---|---|
| 커밋 시간 제한(10:00–19:00 KST) | 사용자: 따로 말하지 않으면 지키지 않는다 |
| task 17 성능 측정 명령 | 사용자: 일회성 `.scratch/canvas-docs/` probe. 진입 파일 크기는 빌드 산출물 크기, 첫 렌더는 PoC 하네스를 다시 쓴다. 레포에 스크립트를 더하지 않는다 |
| task 20 IIFE 생성 스크립트 | 사용자: `node app/scripts/docViewerBundle.mjs [--check]`(`viewerInspect.mjs` 패턴). AGENTS.md Commands에 더한다 |
| task 22 export 오프라인 확인 | 사용자: app 의존성 Playwright의 Chromium에서 `context.setOffline(true)` 뒤 `file://` export를 여는 `.scratch` probe, 스크린샷을 남긴다 |
| 좁은 창에서 문서·대화 패널·보드 360이 다 안 들어갈 때 줄어드는 순서 | 사용자: S1-TS 안을 유지한다. 대화 패널을 먼저 잡고, 문서 패널은 보드 360을 지키려고 280 아래로도 줄어든다(출시된 'maximum wins'). 최소 창 960에 사이드바·대화 320이 열리면 문서 패널이 36px이 되는 것은 BACKLOG 한계로 적는다 |
| markdown 변환기 | conductor 판단 — S1-TS가 240k 조작 입력에서 가장 덜 느린 markdown-it 15.0.3 + markdown-it-footnote 4.0.0을 골랐다. main은 돌리지 않고 문서 페이지에서만 돈다 |
| NOTICE 갱신 | conductor 판단 — 루트 NOTICE는 제3자 패키지를 적지 않는 것이 지금 규약이다(react-markdown도 없다, ARCHITECTURE §9 'Notices'). 새 패키지로 NOTICE를 바꾸지 않는다 |
| 문서 fingerprint 출처(task 19) | conductor 판단(S2-APP 안 A) — main이 목록을 읽을 때 묶인 `.md` 바이트의 sha256(캔버스와 같은 identity 캐시, 1 MiB 상한)을 계산하고, 1단계 문서 통로 증명과 `documentShown`이 함께 있을 때만 seen을 기록한다. 키는 캔버스 ID + 캔버스 폴더 기준 상대 경로라서 함께 옮기면 점이 켜지지 않는다. `canvas-seen.json` v3에 `docs`를 더하고 버전은 그대로 둔다(alias 병합·손상·v>3 규칙을 똑같이 적용). 캔버스만 옮긴 경우와 문서 안 링크를 고친 이동은 changed가 되는 한계 |
| `active`의 `doc`에 문제 있는 문서 | conductor 판단 — spec은 오류 상태 문서도 에이전트에게 알린다. v15 `docPath`는 `.md`를 요구하지 않는 깨끗한 레포 기준 경로로 넓히고, 그 모양이 아닌 경로(절대, URL, 빈 값)를 보일 때만 앱이 `doc: null`을 보낸다 |
| 결정을 묻는 곳 | lead 지시: 제품·범위·구현 질문은 선택지와 권장안을 붙여 lead에게 Orca 메일로 보낸다(`term_270ab13c-ad2b-4436-94cb-2459f636322b`). 사용자에게 직접 묻는 것은 PRODUCT·ARCHITECTURE에 적힌 것을 바꿀 때, 확정 draft와 보이게 다를 때, 실제 계정·sign-in·실제 기기 상태에 닿을 때뿐이다. 그것도 답이 정말 열려 있을 때만 묻는다. PRODUCT·ARCHITECTURE·draft·feature 문서·AGENTS.md로 답이 분명하면 정하고 보고에 적는다. 분명한지 애매하면 lead에게 묻는다 |
| 읽을 수 없는 문서 문구 | 사용자: 두 문구로 한다. 원문 경로가 413이면 draft의 '너무 큼' 문구, 415면 '텍스트 아님·UTF-8 아님'을 한 문구로. 로드 전 메뉴 행은 합친 문구. CLI 계약은 그대로 |
| 저장된 열림과 캔버스 이동 | conductor 판단 — spec 4: 열림은 모든 캔버스 공통이다. 문서가 있는 다른 캔버스로 가면 열린 채 보인다. 보고 있는 캔버스가 문서 없음 → 있음으로 바뀔 때만 이번 실행 동안 접힌 채 Show documents만 보인다(저장값은 그대로) |
| 문서 없는 캔버스에 `panels`의 `documents`·`documentsWidth` | conductor 판단 — `documents: true`처럼 `doc_not_attached`로 막는다 |
| 대화 패널 옆 docked buddy | conductor 판단 — Viewing 줄이 있으면 buddy가 큐 메시지 때처럼 비켜선다(출시된 패턴) |
| develop 병합 | lead: #617이 `styles.css` 등을 바꿨다. S1-UI 통합 뒤 `origin/develop`을 병합한다. guide는 develop에서 예산이 꽉 찼으므로 project-thumbnail PR이 들어온 뒤 맞춘다 |
| eval의 Codex | lead(사용자 지시): 모든 eval은 Claude만 돌리고 Claude가 judge한다(`--agents claude`). runner 기본값을 바꾸는 develop 변경이 들어오면 병합하고, 1단계 round의 judge를 다시 받는다. 이전 결정: 사용자가 Codex 없이 진행하라고 했다. Orca 세션의 Codex 프로필이 eval 모델을 못 쓰는 plan이라 Codex 실행과 Codex judge는 돌리지 않은 것으로 기록한다. `~/.codex`는 쓰지 않는다. Claude 실행은 judge 없이 check 결과로 기록한다 |
| 문제 문서의 unseen 점 | conductor 판단 — 오류 상태 문서를 패널에 보이는 것은 seen이 아니다(S2-APP 결정 유지). Mark all as read와 `doan_mark_read`는 그 점을 지운다(기록 없이 `{unseen}` 삭제, 다음 읽을 수 있는 목록이 기준선). Show documents 배지와 이동은 보이면 지워지는 문서만 본다. 공유 문서는 캔버스마다 따로 읽힌다(한계) |
| mermaid의 elkjs(EPL-2.0 OR GPL-3.0) | lead: elkjs를 앱 번들과 export 번들 양쪽에서 stub으로 뺀다. `layout: elk` 다이어그램은 그 자리에 오류를 보인다(clarify preset 문구). PRODUCT·ARCHITECTURE에 ELK layout 미지원과 이유(라이선스)를 한 줄 적는다. 두 번들에 elkjs가 없음을 테스트로 고정한다. dompurify는 Apache-2.0 쪽으로 쓰고 notice는 번들 안에 둔다 |
| export 범위 밖 문서 이미지 | conductor 판단 — export를 실패시키지 않고 깨진 이미지로 둔다(앱 패널의 거절 이미지와 같다). CLI 결과에 빠진 이미지(경로와 이유)를 적는다 |
| 모델 | Claude만(Opus ≤ medium, Sonnet ≤ high). 계열 교차 없음 |

## Batch

| Batch | Task | 파일 소유 | 선행 | 모델·effort(이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| S1-GO | 2, 3, 4, 5, 7, 8 | `schema/**`, `cli/**`, `app/src/main/runtime*.test.ts`의 v15 이동, app의 schema fixture 테스트 | — | Opus medium(경로 보안·socket 계약·guide 용량 판단) | `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...` · `npm --prefix app test` | 대기 |
| S1-TS | 6 | app 새 순수 함수 파일, `rightPanelSize.ts`, `conversation/prompt.ts`와 각 테스트 | — (`doc-ref` fixture 테스트는 S1-GO 통합 뒤 deferred) | Opus medium(링크 거절·escape·선형 시간) | `npm --prefix app test` · typecheck | 대기 |
| S1-APP | 9, 10, 11 | `app/src/main/**`(serve, canvasFrame, watch, runtime, control*, conversation), preload, 새 문서 페이지 번들 소스, `package.json`·NOTICE | S1-GO, S1-TS | Opus medium(CSP·프레임 경계·socket dispatch) | `npm --prefix app test` · typecheck · build | 대기 |
| S1-UI | 12, 13 | `app/src/renderer/**`, `docs/design/` 측정 기록은 S1-DOCS | S1-APP | Opus medium(draft 상태 다수·포커스 규칙) | `npm --prefix app test` · lint · `/design-sync` 보고서 | 대기 |
| S1-RT | 14 | `.scratch/`만 | S1-UI 통합 | Sonnet high(절차가 길고 판단은 적다) | probe exit 0, 스크린샷, real-state | 대기 |
| S1-EVAL | 15 | `eval/**`, `docs/usability-eval/`, `docs/USABILITY-EVAL.md` | S1-UI 통합 | Opus medium(새 시나리오 설계와 채점) | self-test 둘 PASS, round 기록 | 대기 |
| S1-DOCS | 16 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/design/canvas.md`, `docs/DIRECTORY.md`, `docs/BACKLOG.md` | S1-RT, S1-EVAL | Sonnet high(diff 기준 문서 갱신) | 절마다 diff 확인, `verify.mjs --eval` | 대기 |
| S2-APP | 17, 18, 19 | app main·renderer·문서 페이지 소스, NOTICE | 1단계 통합 | Opus medium(번들 분할·IME·unseen 판정) | `npm --prefix app test` · build · `.scratch` 성능 probe | 대기 |
| S2-EXPORT | 20, 21 | `cli/internal/export/**`, `app/scripts/docViewerBundle.mjs`, `cli/internal/cli/skill.md`, AGENTS.md Commands 한 줄, CLI NOTICE | S2-APP task 17 통합(IIFE는 18 통합 뒤 다시 생성) | Opus medium(sandbox·CSP 해시·pinned digest) | `go test ./...` · `viewerInspect.mjs --check` · `docViewerBundle.mjs --check` · windows vet | 대기 |
| S2-RT | 22 | `.scratch/`만 | S2-APP, S2-EXPORT 통합 | Sonnet high | probe exit 0, 스크린샷, real-state, `/control-eval` | 대기 |
| S2-DOCS | 23 | PRODUCT, ARCHITECTURE, BACKLOG, draft 이동, `docs/features/canvas-docs/` 삭제 | S2-RT | Sonnet high | `doan ls`·`doan check`, `test ! -d`, `verify.mjs --eval` | 대기 |

batch마다 독립 `/code-review` 워커(Opus medium, 보고만)를 둔다.

## 겹침과 순서

- 1단계: S1-GO ∥ S1-TS → S1-APP → S1-UI → (S1-RT ∥ S1-EVAL) → S1-DOCS. S1-APP은 S1-GO의 schema와 S1-TS의 링크 추출을 쓰므로 둘 다 통합한 뒤 시작한다. S1-UI는 S1-APP의 IPC를 쓴다.
- S1-GO와 S1-TS는 파일이 겹치지 않는다. S1-GO는 app 쪽에서 runtime 테스트의 v15 값과 schema fixture 테스트만 건드린다.
- 2단계는 1단계 통합과 확인(14–16) 뒤 시작한다. S2-APP은 17 → 18 → 19 순서다. 17을 통합하면 S2-EXPORT를 시작한다. 18이 문서 페이지 script를 바꾸므로 S2-EXPORT는 18 통합 뒤 IIFE를 다시 만든다(deferred).

## 통합과 검증 기록

(batch를 통합할 때마다 여기에 적는다.)

- S1-TS 통합: `b0675cf18`·`4110977fc`·`10b7ef35a`. 리뷰 1회(🔴 0, 🟡 2 → 수정 라운드 1에서 고침).
- S1-GO 통합: `559982975`..`8398a7dd1`(9커밋). 리뷰 1회(🔴 0, 🟡 3 → 🟡1·2 수정 라운드 1에서 고침, 🟡3은 S1-APP로 넘김).
- 통합 HEAD `b3a4a2b51` `/verify` PASS(app-test 22051/22051, build 포함). 첫 실행은 platform-guard가 `docLinks.ts`의 `startsWith("/")`(문서 href 거절, 파일 경로 아님)에 걸려 허용 목록에 이유와 함께 더했다(`b3a4a2b51`). S1-GO·S1-TS worktree와 branch를 지웠다.
- S1-APP 완료(`5e28119c9`, `6a81fccf4`), 독립 리뷰 중. turn prompt의 check 줄 변경은 `eval/lib/turn-prompt.ts`가 R8e·R9c·R13b의 prompt.md를 고정하므로 S1-EVAL이 `prompt.ts`와 함께 바꾼다. S1-UI는 리뷰를 기다리지 않고 S1-APP branch 위에서 시작했다(main과 renderer 파일이 겹치지 않는다).
- S1-APP 통합: `05cbdda87`..`482a2644c`(9커밋). 리뷰 1회(🔴 0, 🟡 6 → 수정 라운드 1에서 모두 고침). 통합 HEAD `/verify`: app-test에서 3건 실패. `quickOpen`·`acpRunner`는 따로 돌리면 통과한다. `playSession.pixels`의 quit 테스트는 따로 돌려도 가끔 실패하는데, S1-APP이 `cbba9e153`에서도 같은 비율로 실패함을 확인했다(기존 결함, BACKLOG 후보). build는 따로 통과했다.
- S1-UI 통합: `6465e391b`..`e498cc039`(7커밋). 리뷰 1회(🔴 0, 🟡 3 → 수정 라운드 1; 🟡3은 재현되지 않아 실측 테스트로 고정). 라운드 2에서 문서 페이지를 Geist로(CSP `font-src` 번들 경로만). cherry-pick 때 `doc.css` 머리 주석 충돌을 합쳐 풀었다. `origin/develop`(#617) 병합 `ddc2b7579`. 통합 HEAD `/verify` PASS(app-test 22418/22418, guide 용량 테스트 포함).
- S1-RT(`d66a76fb2`): 133 PASS, 1 FAIL(제목 메뉴가 열린 채 ⇧⌘D로 접으면 메뉴가 남는다), BLOCKED 3: 앱이 꺼진 상태의 `open --doc` bootstrap(실제 앱을 띄워야 한다), 보낸 메시지의 Viewing과 재개 뒤 표시(로그인된 대화가 필요하다), `doan_change_panels`·`doan_get_view` 실제 앱(같은 이유, `/control-eval`이 덮는다). FAIL과 거절 링크 모양은 S1-FIX가 고친다.
- S1-FIX 통합 `287084628`..`96c4f07b6`. S1-RT 재실행(`96c4f07b6`): 139 PASS, 0 FAIL, BLOCKED 3(위와 같다). 증거는 `.scratch/orch/rt-s1/`.
- S1-EVAL 통합 `04f380d73`..`ca095a632`. 리뷰 1회(🔴 0, 🟡 4 → W28(옛 W26)·H10 check 강화). develop의 Claude judge 변경 병합 `b0f6d3bf5` 뒤 judge 받은 round: W28(옛 W26)·H10·R9c·H9·W14와 control C1·C3c·C4b·C5·C6·C7·C11 통과. R8e는 부하 중 checker 시간 초과 1회 뒤 반복 2회 통과, R13b는 reader 결함(process substitution 안의 읽기를 놓침) 1회와 알려진 한 줄 답 패턴으로 partial(문서와 무관). 남은 것: control 도구로 문서 패널(문서가 묶인 seed 없음), `doan_set_hidden_ui` 시나리오 없음, runner의 process substitution 결함(BACKLOG 후보).
- S1-DOCS 통합 `e001b9b9f`..`9f710c30b`(ARCHITECTURE eval 절 충돌은 develop의 judge 변경과 합치고 W28(옛 W26)·H10 설명을 강화된 check에 맞췄다), BACKLOG eval 줄 `7eb154dd7`. 1단계 HEAD `/verify --eval`: eval-tests에서 R8e pass fixture가 부하(load 46–62) 중 121 s 시간 초과로 실패했고, 부하가 내린 뒤 따로 1.9 s에 통과했다. eval self-test 57·control self-test 20 PASS, build 통과, 그 앞 단계(app-test 포함) 모두 통과. 1단계 완료.
- 중단 시점(사용량 한도): S2-APP이 task 17(`979705d00`, mermaid; 진입 파일 114,011 B → 18 뒤 117,820 B, flowchart 캐시 없는 첫 렌더 254–295 ms로 PoC 기준 통과)과 task 18(`5462736d5`, 문서 안 찾기)을 끝냈고, task 19(unseen)는 시작하지 않았다. 마지막 수정 뒤 전체 app 테스트와 build는 돌리지 않았다. export용 renderer 진입은 `app/src/docPage/render.ts`. 다음: S2-APP에 task 19를 보낸다(안 A) → 17·18 독립 리뷰 → 통합 → S2-EXPORT.
- task 17·18 통합 `d7712d997`..`eec129ad4`. 리뷰(🔴 0, 🟡 3: ⌘F 키 자체가 보드 touch로 세어짐, 캔버스 안 wheel·키가 보드 touch가 안 됨, NOTICE(규약대로 변경 없음)). 수정은 task 19 뒤 S2-APP에 보낸다. S2-EXPORT 시작. `eec129ad4` `/verify`: app-test 실패(dom 파일 다수의 Electron 종료 시간 초과, prototypeScript·bubbleAdd·quickOpen 타이밍) — 기기 load 100–128에서 돌았다. 따로 다시 돌려도 같은 부하라 판단을 미룬다. build는 통과. 부하가 내린 뒤 최종 통합 HEAD에서 다시 돌린다.
- task 19 통합 `10739fd93`, `7574737db`. 정적 리뷰(🔴 0, 🟡 4: overlay 아래 seen, 문제 문서 점이 안 지워짐, Mark all Retry가 클릭 뒤 내용을 기록, 선형이 아님). 수정 라운드 2로 보낸다.
- S2-APP 수정 라운드 1(`ccd318e18`..`9bd45416d`, 통합됨)·2(`0bdbe21b9`..`a75300d5e`, S2-MERGE 뒤 통합). S2-EXPORT task 20(`744a94f11`..`89d9f9958`)과 수정 라운드 1(`bdc58f88c`, `eec542573`): elkjs stub(mermaid 12가 기본 ELK여서 render.ts에서 dagre를 기본으로), 크기: 앱 진입 117,477 B, 앱 mermaid chunk 3,906,051 B, `docMermaid.js` 4,194,874 B, CLI +4,626,560 B(PoC 3.6 MB보다 크다), task 17 첫 렌더 시간은 다시 재야 한다. guide(task 21)는 보류 중.
- guide 용량: develop 기준 5654 + 우리 문구 57 = 5711/5760. lead: #620(frame-hierarchy)이 들어오면 develop이 5705가 되어 우리에게 약 55 token이 남는다. 그 병합 때 2 token 남짓을 줄여야 하므로, 의미와 조건을 지키며 줄이고 skill_test.go로 고정하고 PR 본문에 줄인 것을 적는다.
- S2-RT(`3093fb643`): 0 FAIL, BLOCKED 1(문서 찾기 막대의 IME Esc/Return, 실제 키 foreground가 필요). mermaid·find·unseen probe 64 PASS, Playwright 오프라인 export 25 PASS, flowchart 캐시 없는 첫 렌더 중앙값 177 ms(최대 181, 기준 421), 패널을 연 채 종료 55–154 ms. 증거는 `.scratch/orch/rt-s2/`. S2-EVAL agent-eval: H10·X2 통과, X1 judge partial 뒤 반복 통과, W28은 checker 결함(`072cba334`, `82e0d7cd0`)을 고친 뒤 통과. S2-DOCS 시작.
- 거절한 scheme 링크 모양: conductor 판단 — spec 4 "모든 링크는 같은 모양"에 따라 `href` 없는 링크 모양으로 그린다(지금은 markdown 원문 글자로 남는다).
- 패널이 열려도 보드 카메라는 다시 맞추지 않는다: 출시된 사이드바 토글과 같다(S1-RT 관찰, 받아들인다).
- 리뷰가 남긴 한계(BACKLOG 후보): 960 창에서 문서 패널 0–36px, NFC/NFD 이름이 다른 `.md` 링크는 거절, 문서 경로의 폴더를 읽을 수 없으면 `doan check` 전체 실패, macOS 이름에 `:`가 든 문서는 `active`에서 `doc: null`.
