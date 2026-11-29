# board-context-menu — orch

- 출처: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md). 체인: [chain-261129-2](../chain-261129-2/chain.md) 링크 3(마지막).
- 시작 hash: `49e530671` (origin/develop, 링크 1·2 머지 뒤). 통합 브랜치: `feat/board-context-menu`(lead가 만들었다).
- 컨덕터: Claude Code(Opus 5.5).

## 결정 기록

- 사용자에게 물을 결정은 없다. 라벨 우클릭·키보드 열기·새로 연 상태 추출은 design.md '리뷰 뒤 결정'에, 메뉴 목록·문구는 '드래프트에서 정한 것'에 있다. 아래는 컨덕터 판단이다.
- 컨덕터 판단 — 배치를 넷으로 나눈다: BA 소켓·CLI(T3, T4의 Go, T6, T8의 가이드), BB 렌더 main(T4의 `renderRect`·`webpExportName`, T5), BC 보드 메뉴 UI(T4의 캔버스 스크립트·renderer 함수, T7, T9의 design-sync), BD eval(T8의 eval). 근거: BA·BB·BC는 고치는 파일이 겹치지 않아 병렬로 돈다. 서로 쓰는 계약(v10 스키마, main IPC)은 먼저 커밋하게 해서 컨덕터가 일찍 통합하고, 그 계약에 걸린 부분은 '미룬 항목'으로 둔다.
- 컨덕터 판단 — 계약의 소유: v10 스키마·fixtures와 TS 검증(`app/src/formats/validate.ts`)은 BA가 첫 커밋으로 낸다. BB의 소켓 처리(`runtime.ts`)는 그 커밋을 통합한 뒤 시작한다. 보드 메뉴의 Export as WebP…·Export prototype…가 부르는 main IPC 채널과 preload 노출은 BB가 정하고 먼저 커밋한다. BC는 그 위에 연결한다(canvas-sort의 SB·SC 나눔과 같다).
- 컨덕터 판단 — v10 메시지 모양(design.md가 T3에 맡김): 시작(`start`, `frame`이나 `element` 중 하나. 앱 메뉴는 IPC로 앵커를 넘기므로 소켓 요청에는 앵커가 없다), 상태(`status`, `requestId`), 조각 읽기(`read`, `requestId`, `offset`)의 세 요청. 조각은 원본 46,080 B(base64 61,440자, design 'PoC 결과' 5). 앱은 결과를 마지막 조각을 읽거나 60 s가 지나면 버린다. 세부 필드는 BA가 정하고 BB에 handoff로 알린다.
- 컨덕터 판단 — 결과 바이트 상한은 따로 두지 않는다(design 'PoC 결과'의 '확인하지 못한 것'이 T5에 맡김). 근거: 한 변 8,191 CSS px 한도가 크기를 이미 묶고, 조각 읽기는 크기에 비례할 뿐 막히지 않는다(PoC 3.59 MB를 54 ms). 요청하지 않은 한도를 더하지 않는다. 사진이 많은 큰 대상의 결과 크기는 한계로 BACKLOG에 적는다.
- 컨덕터 판단 — `doan export --webp`가 바꾸는 eval 테스트(`eval/lib/transcript.test.ts`의 run.go parity, `workspace.test.ts`의 허용 목록)는 BA가 함께 고친다. 근거: BA의 CLI 변경이 그 테스트를 깨므로 BA의 gate가 초록이어야 한다. BD는 BA 통합 뒤 시작하므로 파일이 겹쳐도 순서가 갈린다.
- 컨덕터 판단 — T9: 메뉴·toast의 design-sync와 보드 실기 확인(네이티브 우클릭·Ctrl-클릭, 저장한 WebP 픽셀)은 BC가 BB 통합 뒤 후속 Task로 한다. 패키지된 `Doan.app`의 CDP 렌더와 `doan export --webp` 바이트 크기 비교는 BB가 BA 통합 뒤 후속 Task로 한다.
- 컨덕터 판단 — 워커는 PRODUCT, ARCHITECTURE, BACKLOG, POSTMORTEM, README, DESIGN 색인을 고치지 않고 승격할 내용과 postmortem 후보를 handoff에 적는다(`docs/design/canvas.md`의 design-sync 측정은 BC가 쓴다). 근거: 배치마다 공유 문서를 고치면 cherry-pick 충돌이 난다. T10은 컨덕터가 통합 뒤 한 번에 승격한다.
- 컨덕터 판단 — 구현은 Claude 워커, 리뷰는 Codex `gpt-6.2-astra`(models_cache의 최신)가 맡는다. 근거: Codex 주간 사용량이 44%라 리뷰와 eval 회차에 넉넉하고, 리뷰는 다른 계열의 독립 판단이 된다(링크 1·2와 같은 방식).

## 모델 계열 넘기

- 허락: chain 파일 '상시 권한'(세 링크 모두, effort 상한 `high`).
- 링크 시작 때 Codex 주간 사용량: 44% 사용(window 10080, 리셋 2026-12-04 23:54 KST). lead 브리프의 '약 77%'는 링크 2 회차 때 값이고 그 뒤 창이 갱신됐다.
- 실제로 쓴 범위: (진행하며 적는다)

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| BA 소켓·CLI | T3, T4(Go `exportArgs`·`renderReply`·조각 이어 붙이기), T6, T8(가이드) | `schema/app-socket.v10.schema.json`, `schema/fixtures/app-socket-v10/`, `schema/embed.go`, `app/src/formats/`, `cli/`(export·socket·envelope·`skill.md`·테스트), `eval/lib/transcript.test.ts`·`workspace.test.ts`의 해당 줄 | 없음 | Claude Opus high — Go·스키마·TS 일치, 실패 코드와 exit, 가이드 예산 줄이기(계약 테스트) | `go test ./...`, `go vet ./...`, `npm --prefix app test`, typecheck | 대기 |
| BB 렌더 main | T4(`renderRect`, `webpExportName`), T5, T9(패키지 앱 CDP, CLI 바이트 비교) | `app/src/main/`의 새 렌더 모듈·`runtime.ts`·`canvasExport.ts`·`index.ts`의 IPC 등록, `app/src/preload/`, IPC 타입, `agentSetup/plan.test.ts`, `runtime.conversation.test.ts`, '모르는 버전' v10 테스트들 | 소켓 처리는 BA 스키마 커밋 통합 뒤 | Claude Opus high — 격리 창·CDP·큐·모든 종료 경로, 신뢰 경계(대화 token, 앱이 경로에 쓰지 않음) | `npm --prefix app test`, typecheck, lint | 대기 |
| BC 보드 메뉴 UI | T4(`contextStep`, `boardMenuItems`, `contextOpens`), T7, T9(design-sync, 보드 실기) | `app/src/main/canvasScript.ts`, `app/src/renderer/`(`canvasMessage.ts`, `CanvasController.ts`, 새 보드 메뉴 모듈, toast 연결, 스타일), 내보낸 viewer 스크립트 재생성분, `docs/design/canvas.md` | Export 항목 연결은 BB IPC 커밋 통합 뒤 | Claude Opus high — 포인터·포커스·키보드, 위조 메시지와 커서 확인, #443·#444·#446의 드래그 끝 경로 지키기 | `npm --prefix app test`, typecheck, lint, `node app/scripts/viewerInspect.mjs --check`, `/design-sync`, `/runtime-test` | 대기 |
| BD eval | T8(eval) | `eval/`(가짜 앱 v10 `render`, 새 시나리오), `docs/usability-eval/`, `docs/USABILITY-EVAL.md` | BA 통합 | Codex `gpt-6.2-astra` medium — 가짜 앱과 판정 설계, 구현량은 적다. Claude 주간 사용량을 아낀다(진행 기록). 회차 범위는 컨덕터가 정한다 | `node eval/run.ts --self-test --scenarios <새 id>`, `node --test 'eval/**/*.test.ts'`, verify `--eval`, `/agent-eval` | 대기 |
| 리뷰 BA·BB·BC·BD | — | 보고만 | 각 배치 | Codex `gpt-6.2-astra` — BA·BB high(신뢰 경계), BC·BD medium | `/code-review` | 대기 |
| T10 승격 | T10 | PRODUCT, ARCHITECTURE, BACKLOG, README, `docs/features/board-context-menu/` | 모든 배치 통합 | 컨덕터 | 문서 대상 검사, 최종 verify `--eval` | 대기 |

### tasks 항목 → 배치

- T1(PoC): 끝났다(86fc34807). T2(드래프트): 끝났다(8b9a17406).
- T3 → BA. T4 → BA(Go), BB(`renderRect`, `webpExportName`), BC(캔버스 스크립트·renderer 함수). T5 → BB. T6 → BA. T7 → BC. T8 → BA(가이드), BD(eval). T9 → BC(design-sync, 보드 실기), BB(패키지 앱 CDP, CLI 바이트). T10 → 컨덕터.

## 파일 겹침과 순서

- BA, BB, BC는 병렬로 시작한다. 겹치는 파일이 없다.
- BB의 `runtime.ts` v10 처리는 BA의 스키마·fixtures·`validate.ts` 커밋을 통합한 뒤 BB에 알려 시작한다. 그 전에 BB는 렌더 창과 앱 메뉴 경로를 만든다.
- BC의 Export as WebP…·Export prototype… 연결은 BB의 IPC·preload 커밋을 통합한 뒤 BC에 알려 시작한다. 그 전에 BC는 메뉴, 판정, 다른 항목을 만든다.
- BD는 BA 통합 뒤 시작한다. 실제 `/agent-eval` 회차는 가이드가 확정된 뒤(BA 리뷰 수정 뒤) 후속 Task로 보낸다.

## 진행 기록

- 링크 시작 점검: lead 브리프와 chain 파일을 읽었다. 다른 컨덕터는 없다.
- Run `run_fedc1559b59c`. 284d5aff6에서 BA `ctx_bde7cfbaffdd`(worktree `board-context-menu-ba`, Task 1 = T3 스키마만), BB `ctx_4a526679a412`(`board-context-menu-bb`, Task 1 = 렌더 경로와 앱 메뉴 IPC), BC `ctx_f42b1973b31d`(`board-context-menu-bc`, Task 1 = 메뉴, Export 두 항목 동작은 미룸)를 띄웠다. 셋 다 Opus 5.5 high로 떴다. 브리프는 `.scratch/board-context-menu/briefs/`.
- 관찰: 워커 상태줄의 Claude 주간 사용량이 73%(리셋 12-05 13:00 KST)다. 컨덕터 판단 — BD(eval)와 모든 리뷰를 Codex에 둬서 Claude 사용을 구현 배치 셋과 컨덕터로 줄인다. 근거: Claude 한도에 걸리면 컨덕터와 워커가 함께 멈추고, Codex는 44%라 여유가 있다.
- BA Task 1 끝(worker_done). v10 스키마(`op`: start/status/read), fixtures 110개, Go·TS 검증. verify 통과(569 파일/19,071). 컨덕터 판단 — BA가 확인을 청한 두 가지를 받아들였다: 시작 경로가 `.doan/ds/`도 받음(지금 `doan export`와 같은 경로 규칙, design 'CLI와 형식'), `canvas_not_found` 코드 추가(소켓 경로는 목록에 있는 캔버스만 읽는다, v6와 같음). 통합했다(bf0223749, b8fb7bec2). BA Task 2(T4 Go, T6, T8 가이드)를 보냈다(`ctx_5f28996e1e99`), 시작 확인. BB에는 Task 1이 끝나면 소켓 Task로 알린다.
- BA 질문: `--webp`/`--element`가 `eval/lib/transcript.ts`의 run.go parity(플래그 목록, `shapeAccepted`의 export)를 깬다. 컨덕터 판단 — 그 줄과 테스트 사례만 BA가 고치게 허락했다(BD는 BA 통합 뒤 시작, 가짜 앱·시나리오와 겹치지 않음).
- BC Task 1 끝(worker_done). 메뉴, 판정, 라벨 우클릭, Shift+F10, 선택 잃음에 닫기. verify 통과(571 파일/18,532). 계획과 다른 점: `contextStep`이 새 선택 대신 '유지 또는 기존 `choose`로'를 돌려줌(왼클릭 코드를 그대로 씀), 순수 함수 `keyboardMenuAt`·`boardMenuLabel` 추가, Shift+F10 keydown도 받음(macOS Chromium이 `contextmenu`를 합성하는지 확인 못 함, T9에서 확인). 통합했다(e6a9a12f4, 0e3d312d2). 리뷰 BC-1을 Codex `gpt-6.2-astra` medium으로 띄웠다(`ctx_769b036b400a`, BC worktree에서 보고만). BC는 BB IPC 통합을 기다린다.
- BB Task 1 끝(worker_done). `renderRect`·`webpExportName`, `renderWindow.ts`(작업마다 격리 창, CDP 2×·투명, 띠 캡처, host 인코딩, `busy`), `board:exportWebp`·`board:exportPrototype`·`board:exportRunning`. 실제 Electron smoke: 프레임 `menu` 2768×4769 2.0 MB, 요소들 투명 픽셀 확인, 남은 창 0. 전체 verify는 app-test에서 `quickOpen.test.ts`(알려진 부하 흔들림)와 `doanyRender.test.ts`(목록에 없음) 2개 실패, 둘 다 따로 통과. 계획과 다른 점: `renderRect`가 캔버스 경계로 자름(4번째 인자 `bounds`). 통합했다(1bfb86d82..19930b773). 통합 HEAD typecheck 통과.
- BB Task 2(v10 소켓, `app/runtime/windows.ts`의 렌더 창 제목)를 보냈다(`ctx_9b42abca2984`). BC Task 2(Export 두 항목 연결)를 보냈다(`ctx_f9276af70e68`). 리뷰 BB-1을 Codex `gpt-6.2-astra` high로 컨덕터 checkout에서 띄웠다(`ctx_e8b958964821`, 보고만).
- 리뷰 BC-1: 🔴5(키보드 열기가 영역 경계 앵커를 커서 검사로 거부, 재탐색 중 우클릭이 선택을 바꿈, 라벨 대기가 다른 대상·늦은 답에 열림, 드래그 중 늦은 ⌥·Hand 드래그에서 기본 `contextmenu` 허용, 보낸 seq와 적용한 seq를 구분 안 함) 🟡4(키보드 경로 포커스 확인, 커서 조회 중 포커스 이동, 이미 선택한 라벨의 `pressed()`, 바깥 클릭 포커스 테스트). 사용자 결정 없음.
- 컨덕터 판단 — Hand·Space 드래그 중 캡처 레이어의 기본 `contextmenu`(🔴4의 일부)는 한계로 둔다. 근거: 앱 문서의 그 레이어에는 네이티브 메뉴가 없고 리뷰어도 드래그 고착을 재현하지 않았다(메모리 'Edge cases as limits'). 나머지는 BC Task 3으로 Task 2가 끝난 뒤 보낸다(`.scratch/board-context-menu/briefs/BC-3.md`).
- BA Task 2 끝(worker_done). `doan export --webp`(상태 폴링 250 ms, 35 s 상한, 조각 길이 정확히 확인, RIFF 확인 뒤 `writeExport`), exit 2 `element_not_found`·`target_*`, exit 5 `render_failed`·`result_expired`, eval 리더 플래그. verify 통과. 가이드 21,821 → 21,821 B: export 줄에 `--webp`, skill 줄에서 "final" 삭제, exit code 줄을 glob(`*_not_found`, `target_*`, `export_*`, `app_*`)으로 줄이고 glob을 `ExitCode`에 묶는 계약 테스트. 통합했다(50b06c303, 610c6600b).
- 리뷰 BA를 Codex `gpt-6.2-astra` high로 BA worktree에서 띄웠다(`ctx_c1375e4e127c`). BD Task 1(가짜 앱 v10, 새 시나리오 둘)을 Codex `gpt-6.2-astra` medium으로 `board-context-menu-bd`에서 띄웠다(`ctx_a7b805f33ce6`). BB에 알릴 것(리뷰 수정 Task에 넣는다): CLI는 조각마다 정확히 `min(46080, bytes - offset)`을 요구하고, 세 op 모두 대화 token을 받아야 한다(`bad_token`은 `app_not_running`).
- 리뷰 BB-1: 🔴6(저장이 임시 파일·원자 교체 없이 링크 대상까지 덮어씀, 그림자 응답 길이를 캔버스 쪽에서 안 묶음, 작은 대상에도 보드 전체 폭 뷰포트를 요청, 캔버스 경계로 자른 뒤 한도를 판정해 8,191 CSS px 초과가 잘린 채 성공, 우선순위 높은 형제 `::before`가 찍힘, `color-scheme: dark` 캔버스의 빈 곳이 불투명) 🟡4 ⚪1. 리뷰어가 격리 Electron에서 픽셀로 재현했다.
- 컨덕터 판단(리뷰 BB-1의 결정 지점) — 한도 안의 대상이 캔버스 경계에 일부 걸치면 이미지 크기는 대상 전체이고 캔버스 밖은 투명이다. 한도는 대상 전체(자기 그림자·외곽선 포함)에 자르기 전에 적용한다. 근거: spec 완료 조건 4가 "대상 전체가 이미지에 담긴다"고 정했고, 사람이 고른 대상의 크기가 예고 없이 줄면 안 된다. BB Task 3으로 Task 2가 끝난 뒤 보낸다(`.scratch/board-context-menu/briefs/BB-3.md`, BA의 조각 길이·대화 token 사실 포함).
- BC Task 2 끝(worker_done). Export 두 항목 연결, toast(드래프트 문구, 없는 경우는 canvas Export 문구), 항목별 Exporting. verify 통과(575 파일/19,255). 계획과 다른 점: 요소 이름에 '자기 글자' 대신 전체 텍스트(선택에 자기 글자 필드가 없음). 통합했다(2ed119873, cf2748c9f). BC Task 3(리뷰 BC-1 수정)을 보냈다(`ctx_35e9bb1ace52`), 시작 확인. 그 직후 온 'stopped without reporting' escalation은 Task 2 마지막 출력에 대한 것이라 무시했다.
- 리뷰 BA: 🔴0 🟡6(설치 경로 `~/Applications`에서 가이드 22,019–22,025 B로 예산 초과, exit 4·0 설명이 테스트에 안 묶임, `render_failed` 안내가 저장소 전체 수정을 시킴, 소켓 읽기 실패의 복구 안내와 export에 맞지 않는 Codex 샌드박스 안내, 스키마에 맞는 정수 표기 거부, eval 리더가 U+2028 id를 거부) ⚪3.
- 컨덕터 판단(리뷰 BA 결정 지점 둘) — (1) 50 MiB보다 큰 원본은 `--webp`도 `export_too_large`로 거부한다(지금 `doan export`의 원본 읽기 한도를 그대로 물려받음). 앱 경로에는 새 한도를 두지 않고 T10에서 CLI 한계로 적는다. 근거: 요청하지 않은 한도를 더하지 않고, 기존 동작을 바꾸지 않는다. (2) `--webp`의 `project_not_open`은 `doan open`·`doan sort`처럼 절대 root를 메시지에 쓴다. 근거: 앱이 이 메시지를 보이지 않고, 공통 프로젝트 복구 안내가 그 경로를 비교한다. ARCHITECTURE §12의 예외로 T10에서 적는다.
- BA Task 3(리뷰 수정 🟡6·⚪1–2)을 보냈다(`ctx_bb63e2761f7e`). ⚪3(오류 메시지 길이)은 BB Task 3 브리프에 더했다.
- 사용자 결정(2026-11-30): 가이드 예산(`skillOutputBudget` 22,000 B)은 이 링크에서 올리지 않는다. 예산 안에서 줄여 `/agent-eval`을 돌린다("일단 버짓 안에서 eval 돌려보고"). 컨덕터가 권한 후속안(Codex tokenizer로 실측한 뒤 token 기준 검사로 바꾸기, 체인 밖 `/deliver`)은 PR 본문 '다음에 할 것'에 적고, 회차 결과를 보고 사용자가 정한다.
- lead 알림: `/deliver` 컨덕터(`fix/sort-not-ready`)가 `doan sort` 거부를 바꾼다(대화상자 문장, 시작·로딩·시간 초과에 새 `not_ready` 코드, 미출시 v9를 그 자리에서 고침). `cli/internal/cli/skill.md`의 `doan sort` 줄과 eval 가짜 앱 v9 답을 고치므로 이 링크와 겹친다. 뒤에 머지하는 쪽이 `origin/develop`을 받아 푼다. 그쪽이 먼저 머지되면 새 exit code(`not_ready`)가 이 링크의 exit code glob·가이드 예산과 맞는지 다시 잰다. 이 링크의 `/agent-eval`에 S1, S2를 넣는다(그 PR은 회차를 돌지 않음). 회차 전에 머지됐으면 그 문구로 돈다.
- BB Task 2 끝(worker_done). `runtime.ts` v10 판정과 `renderRequests.ts`(start는 바로 `requestId`, status, 46,080 B 조각, 마지막 조각 뒤·60 s 뒤 버림), 보드 메뉴와 소켓이 렌더러 하나를 공유(`busy`), '모르는 버전' 테스트 v11로, 대화 token·허용 목록 고정, `windows.ts`에 "Doan render". verify 통과(575 파일/19,252). 격리 dev 앱 소켓 smoke: 프레임 `menu` 2768×4833 2,037,754 B(45조각), 직접 렌더와 바이트 같음(Task 1 수치는 scratch 서버의 CORS 헤더가 없어 대체 글꼴이었다). 범위 밖으로 `index.ts` 연결을 고쳤다(받아들임: 소켓을 렌더러에 잇는 등록 코드, Task 1 소유와 같은 성격). 결과 보관 개수 상한은 없음(한 번에 하나 렌더, 60 s, BACKLOG 후보). 통합했다(c989de7bd, f047047ff). BB Task 3(리뷰 수정과 CLI 끝단)을 보냈다(`ctx_d1f6aafa3018`), 시작 확인. 직후 escalation은 Task 2 마지막 출력에 대한 오탐이다.
- BD Task 1 끝(worker_done). 가짜 앱 v10(대상 판정은 실제 CLI의 export 사전 검사를 `DOAN_RUNTIME=/dev/null`로 불러 씀), 시나리오 X3(로그인 버튼을 사람의 경로에 WebP로), X4(이름 바꾸기 편집에서 `doan export`를 부르지 않음). self-test X3,X4 PASS, eval 단위 608 통과. verify `--eval`은 62개 시나리오 self-test가 모두 PASS인데 그 뒤 `keychain:provider-items` real-state 해시 차이로 exit 1(BACKLOG의 알려진 결함: 다른 세션의 로그인 갱신). 통합했다(51799c33c, 01e6035b5). 컨덕터 판단 — 리뷰 BD는 Claude Sonnet medium으로 띄웠다(구현이 Codex라 다른 계열, eval 러너는 신뢰 경계가 아니라 가벼운 모델로 충분, Claude 사용량을 아낌).
- 컨덕터 판단 — `/agent-eval` 시나리오 고르는 방법: 체인 시작(76e1441a5)부터 이 링크 최종까지 `cli/internal/cli/skill.md`와 CLI 출력의 diff에서 바뀌거나 줄인 문장마다, 그 문장이 기대 결과를 정할 수 있는 시나리오(프롬프트, checks, rubric이 그 명령·규칙에 걸림)를 고른다. 거기에 #445가 미룬 캔버스 생성·handoff·send(R10–R17), #447이 미룬 W6b·W12·R2·W1, 새 X3·X4, lead가 요청한 S1·S2를 더한다. 애매하면 넣는다. preset 본문만으로 결과가 정해지는 시나리오처럼 체인 변경이 닿지 않는 것만 뺀다. BA 가이드 수정이 끝난 뒤 BD에 대응표를 만들게 하고 컨덕터가 검토해 정한다.
- BC Task 3 끝(worker_done). 리뷰 BC-1 9건을 모두 고침(red 먼저), Hand·Space 레이어 경우는 한계로 handoff에. typecheck·lint·viewerInspect 통과, 전체 verify는 부하(load 40–60)에서 이 Task가 안 건드린 `watch.test.ts`, `ConversationThread.motion.test.tsx`, `doanyRender.test.ts` 3개 실패, 셋 다 따로 통과. 통합했다(9416c9915, 625b01ed1). 리뷰어에게 재확인을 보냈고, BC Task 4(design-sync, 다크·forced colors)를 보냈다. 네이티브 우클릭·WebP 픽셀 실기는 BB 수정 뒤 마지막 T9 Task로.
- BA Task 3 끝(worker_done). 리뷰 BA 🟡6·⚪2 수정(mutation으로 테스트 확인), 예산 테스트가 직렬화한 출력을 두 설치 경로·릴리스 버전으로 잰다. 가이드 21,818 B(dev, 묶음 안내 없음), `/Users/sinhyeok/Applications`·0.1.33에서 21,960 B(40 B 여유). 리뷰 문구 외에 온보딩 대체 경로 문장의 "(usually /Applications/Doan.app)"를 더 줄였다. 전체 verify는 `quickOpen.test.ts`(부하)만 실패, 따로 통과. 통합했다(b56776946, e06bb413f). 리뷰어에게 재확인을, BD에 시나리오 대응표 Task 2(회차 없음)를 보냈다. postmortem 후보: 예산 테스트가 직렬화 전 안내문과 설치 경로 하나만 재서 `~/Applications`에서 19–25 B 넘었다.
- 리뷰 BC 재확인: BC-1의 9건 중 7건 해결, 2건 일부. 새 🔴3(리로드 직후 앵커 명령이 iframe에 닿기 전의 우클릭, 사라진 프레임의 `pick-frame`이 답하지 않아 그 뒤 메뉴가 안 열림 — 수정 1차가 만든 퇴행, 거절된 다른 종류 추출의 이름이 진행 toast에 남음) 🟡3(취소된 포인터 뒤 키보드 메뉴, 잠금으로 거절된 Export prototype…의 이유 없음, 래퍼 요소 이름이 자식 글자를 인용).
- 컨덕터 판단 — 🔴1(리로드 뒤 첫 명령이 건너가는 사이의 우클릭)은 한계로 둔다. 근거: 창이 명령 하나가 건너가는 시간이고, 사람은 자기가 고른 선택과 메뉴를 본다. 두 문서 사이 순서를 또 맞추는 비용이 크다(메모리 'Edge cases as limits'). 나머지 5건은 BC Task 5(마지막 수정 차례)로 Task 4가 끝난 뒤 보낸다. 🟡3은 사용자가 드래프트에서 정한 '자기 글자' 규칙이라 고친다.
- 리뷰 BD(Sonnet medium): 🔴0 🟡2(여러 조각 읽기 경로를 테스트가 안 거침, X3가 다른 대상 추출을 더 해도 통과 — rubric과 어긋남) ⚪5(시간 초과 때 가짜 앱 오류 메시지가 원인을 가림 등). 컨덕터 판단 — 🟡2와 ⚪3(오류 메시지)은 회차 전에 BD가 고친다(BD Task 3에 회차와 함께 넣는다). 나머지 ⚪는 고칠 것 없음.
- 정정: 링크 시작 때 적은 Codex 주간 44%는 다른 기록 파일에서 읽은 값이었다. 실제는 80%(window 10080, 리셋 2026-12-05 18:55 KST, lead 브리프의 77%와 이어짐).
- BD Task 2 끝: 규칙대로면 61개 중 59개(D4b, D8만 제외)이고 두 에이전트 118회, 약 75분. 컨덕터가 Codex 사용량(80%, 링크 2에서 Codex 호출 12번에 약 2%)을 들어 사용자에게 물었다.
- 사용자 결정(2026-11-30): "59개 너무 많다 좀 줄여봐". 컨덕터 판단 — 16개 × 두 에이전트(32회)로 줄인다: X1·X2(export 줄과 HTML 결과 문장), X3·X4(새), S1·S2(lead 요청, `doan sort`), W1(규칙 10, 새 캔버스 기본 위치), W6b(규칙 9·12), W12(규칙 11), R2(규칙 A, `doan active` 머리), R4b(규칙 4·6 구현 연결), R10·R14·R15·R16(#445가 미룬 handoff 생성·기존 handoff·send·보내지 않음), O3(링크 1이 줄인 온보딩 1·7단계와 이 링크의 대체 경로·묶음 안내). 뺀 기준: 링크 1·2 회차가 그 변경 뒤에 이미 돌린 시나리오(W17–W19, D10g, D13, W3b, W4, W8, H5, O1), 같은 문장을 대표 시나리오가 이미 덮는 것(R11–R13·R17은 R10·R14–R16, 나머지 O는 O3), 문구만 줄였고 뜻이 같은 규칙에만 걸리는 편집·preset 시나리오. 예상 Codex 사용 약 5–6%. 남은 리뷰는 Claude Sonnet으로 옮긴다.
- 리뷰 BA 재확인: 🔴0 🟡0 ⚪1(35 s 마감 직후 상태 조회를 한 번 더 하거나 늦게 처리한 성공을 받는 경우). 컨덕터 판단 — 고치지 않고 한계로 둔다(마감 경계의 한 번, 결과는 정상 파일). BA 리뷰 끝.
- BD 리뷰 수정(🟡1·🟡2·⚪3) 통합(4aeab9e15, b6061efa9). BD는 merge 뒤 package와 회차로 간다.
- BD 린트 한 줄 통합(2f744e952).
- BC Task 4 끝(worker_done). `/design-sync`: 5,061행 중 4,883행 같음, 178행 문서화된 차이, 설명 안 된 차이 0. 코드 수정 없음, 표면·행 높이·분리선 inset을 DOM 테스트로 고정, `docs/design/canvas.md` 'Board context menu' 절. 우클릭 메뉴는 포인터 자리 1px 안, 키보드 메뉴는 size bubble 4.05px 아래. 다크 모드는 앱이 light 전용이라 메뉴가 밝은 그대로, forced colors에서 공용 분리선이 드래프트와 앱 모두 안 보임(BACKLOG 후보). verify 통과(575 파일/19,269). design-sync 스킬의 독립 리뷰 단계는 워커가 돌리지 않음 — 컨덕터가 BC 마지막 재확인 리뷰에 넣는다. DESIGN.md 색인 행은 T10에서 컨덕터가 쓴다. 통합했다(c09814abd, f216f6098). BC Task 5(리뷰 BC-2 수정)를 보냈다, 시작 확인(직후 escalation은 오탐).
- lead 알림: PR #448(`doan sort`의 `not_ready`와 대화상자 문장)이 develop에 머지됐다. `origin/develop`을 통합 브랜치에 merge했다(28ad56a40). 충돌: `skill.md`(`doan sort` 줄은 develop 것, export·skill 줄은 이 링크 것), `envelope.go`(exit 5에 `render_failed`·`result_expired`와 `not_ready`를 함께). 뒤 `go test ./cli/...` 통과, eval 단위 609 통과, typecheck 통과, 가이드 `doan skill --json` 21,831 B. BD 회차는 merge 전에 이미 시작했으므로 S1·S2는 merge된 문구로 두 에이전트 모두 다시 돌린다(회차 뒤 BD 후속 Task).
- BC Task 5 끝(worker_done). 리뷰 BC-2 🔴2·🔴3·🟡1–3 수정(`pick-frame`이 없는 프레임에 `kept`로 답함, 추출 이름을 요청별로, 잠금 거절 Export prototype… 문장, 포인터 표시를 `pointercancel`·blur에서 버림, 선택에 자기 글자 이름 `name`). verify 통과(575 파일/19,278). 통합했다(877c1186f, 5ec164d8c). 마지막 확인(퇴행만 + design-sync 독립 리뷰)을 Claude Sonnet medium으로 띄웠다(Codex는 회차에 남김).
- BC 마지막 확인(Sonnet): (1) BC-2 수정 퇴행 🔴0 🟡0 ⚪2, (2) design-sync 독립 리뷰 🔴0 🟡3 ⚪3 — 178개 문서화된 행은 모두 정당한 이유 5가지로 설명됨. 🟡: DESIGN.md 색인 행 없음(T10에서 컨덕터), canvas.md 'Regression pointers'가 DOM 테스트가 고정하는 것보다 넓게 말함, 키보드 위치 드래프트 편차(드래프트 5.5 px, 결정과 앱 4 px)를 드래프트 수정 대신 편차로 남김.
- 컨덕터 판단 — 키보드 위치는 드래프트를 결정(size bubble 4 px 아래)에 맞춰 고친다(메모리 'Draft follows decisions'), canvas.md의 편차 항목은 지우고 pointers 문구는 실제로 고정한 값으로 줄인다. BC 마지막 T9 Task에 넣는다. ⚪1(재탐색 중 사라진 프레임 라벨을 누르면 `kept`가 앵커 복원을 끝냄)과 ⚪2(같은 종류 겹침의 non-exporting 거절이 다른 실행의 Exporting을 지움, 이전부터)는 한계로 둔다. BC 리뷰 끝.
- BB Task 3 끝(worker_done). 리뷰 BB-1 11건과 BA ⚪3(답 줄 64 KiB) 수정: 대상 전체 한도와 캔버스 밖 투명, 대상을 따라 움직이는 host 뷰포트, 숨김 우선순위, host iframe이 캔버스 color-scheme을 따름, 캔버스 답 길이 제한, 정확한 `"painted"` 확인, WebP 태그 바이트 비교, 임시 파일+rename 쓰기, 렌더 직전에만 running, 종료 시 렌더러 닫기 분리. red: 단위 33, 실제 Electron 픽셀 6, Chromium DOM 3. verify 통과(577 파일/19,304). 실제 `doan export --webp`(격리 dev 앱)와 보드 IPC 경로가 바이트까지 같음(프레임 `menu` 2,043,414 B 2768×4833, 요소 2,650 B). 함정: 자기 이벤트 루프를 막는 smoke 스크립트(`execFileSync`)에서 렌더가 `render_failed`(postmortem 후보 아님, probe 쪽). 한계(handoff): 캔버스 밖에만 있는 대상은 `target_empty`, 변형 대상은 넉넉한 여백, 다크 color-scheme 캔버스는 `prefers-color-scheme: dark`도 봄, 앞 레이어 `!important`의 조상 가상 요소는 못 이김. 통합했다(2ce5b78ac, 2dc314076). 리뷰어(Codex high)에게 재확인과 v10 소켓 쪽 리뷰를, BB에 Task 4(패키지 앱 CDP)를 보냈다.
