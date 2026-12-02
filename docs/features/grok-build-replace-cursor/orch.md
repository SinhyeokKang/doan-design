# Grok Build 인계 복구·통합

- 기준: [spec.md](spec.md), [design.md](design.md), [tasks.md](tasks.md).
- 시작 커밋: `20571c8df3b04d1afb69aed5cd59d8d81da039e7` (기존 테스트 커밋 보존).
- 통합 브랜치: `feat/grok-build-replace-cursor`. 리드가 PR을 검토·병합한다.
- 리드 메일: `term_3870068e-6b80-45cc-b444-ac816afd1a86`.

## 결정·복구 경계

- 사용자 인계 승인: 기존 Neon 브랜치와 모든 미커밋 변경을 채택한다. 동시 편집자는 없다.
- conductor's call — 원본 patch·상태·로고를 `.scratch/takeover/grok-build-replace-cursor/`에 보관하고, 상속 변경을 영역별 복구 커밋으로 먼저 보존한다. 이 커밋은 구현 완료나 검증 통과를 뜻하지 않는다. 상속 상태는 이미 Task 4의 타입 제거까지 적용돼 있어 Task 1~4의 원래 중간 typecheck 경계를 재구성하지 않는다.
- conductor's call — 인증 명령, 최소 버전 `1.0.98`, fence 허용 경로, 사용량 `not_supported`, 연결 소스·스킬 경로는 상속 코드에만 있으며 라이브 증거가 없어 미확정이다. P0 결과와 대조해 수정한다.
- conductor's call — 로고는 현재 비공식 출처다. UI 배치가 공식 출처와 실물 확인을 맡는다.
- 사용자가 모델 선택을 위임했다. Astra는 medium, Sol은 high까지 사용한다. 모델 계열 교차는 없다.
- 새 로그인에 사용자 상호작용이 필요하면 사용자에게 직접 요청한다. 실제 인증 상태와 비밀 값은 출력하지 않는다.

## 배치

| 배치 | 태스크·소유 파일 | 선행 | 모델·effort 및 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|
| R1 | Task 1 상속: 공유 타입·metadata·storage·preferences·store·CLI 및 관련 테스트 | 없음 | conductor 복구 커밋; 코드 수정 없음 | 원본 patch 대조, diff check | 보존 `98a17ec39`, 구현 완료 아님 |
| R2 | Task 2 상속: auth·fence·setup·install·settings 및 관련 테스트 | R1 | conductor 복구 커밋; 코드 수정 없음 | 원본 patch 대조, diff check | 보존 `b12e22b79`, 구현 완료 아님 |
| R3 | Task 3 상속: conversation·usage·source·main wiring 및 관련 테스트 | R2 | conductor 복구 커밋; 코드 수정 없음 | 원본 patch 대조, diff check | 보존 `ee15a0279`, 구현 완료 아님 |
| R4 | Task 4 상속: renderer·preload·restore 및 나머지 호환 테스트·로고 | R3 | conductor 복구 커밋; 코드 수정 없음 | 원본 patch 대조, diff check | 보존 `8b02c4af3`, 구현 완료 아님 |
| P0 | Task 0 전체: CLI 설치·격리 라이브 PoC·spec/design/tasks 결과, `.scratch/poc/` | R4 | Sol high — 사용자 제한 안에서 격리 실측 단계 수행 | 실제 CLI·ACP·fence·세션·스킬·사용량 증거, 정리 확인 | `ctx_6169109a28eb` 결과 통합 `7070a11f5`, `e960930d3`, `f9d372680`; 미검증 범위 아래 기록 |
| M | Task 1~3 전체 보완: `app/src/main/`, `app/src/formats/`, `cli/`, `schema/` | P0 | Sol high — 사용자 제한 안에서 저장 호환·런타임 경계 순차 검증 | 회귀 red→green, Go·영역 테스트·typecheck | 통합 `9e48619b5`부터 `6f9095365`까지 7개. M 검증 로그·인계 보존 |
| U | Task 4 전체 보완: `app/src/renderer/`, `app/src/preload/`, `app/src/restore/` | P0 | Sol high — 여러 표시 경로·레거시 이력 검증 | 영역 테스트·typecheck·공식 로고 출처 | 통합 `bc162f794`, `1ddafcfe8`. M 통합 뒤 권한 선택 테스트와 타입 검사 재실행 |
| V | Task 5 전체: 격리 실앱 및 기존 4개 프로바이더 표시·선택, `.scratch/runtime-test/` | M,U | Sol high — 격리 프로브와 증거 수집 | build·runtime-test exit 0·정리 확인 | 실행 `ctx_4bb9394e43a4`. 합성 실앱 검증 통과, 실제 OAuth는 사용자 응답 대기 |
| CR | Task 1~5 독립 `/code-review`, 구현·handoff 주장 대조 | V | Astra medium — 저장 호환·인증·대화·UI 경계를 함께 검토 | 보고 전용, 🔴 0까지 담당자 수정 | 1차 즉시 수정 2건·권고 2건 해소. 재검토 미해소 0건 |
| E | agent-eval, `docs/usability-eval/`, `docs/USABILITY-EVAL.md`, 필요시 postmortem | CR | Sol high — 실제 에이전트 평가·기록 | packaged CLI·실제 Claude/Codex 평가·상태 보존 | 대기 |
| D | Task 6 전체: PRODUCT·ARCHITECTURE·BACKLOG 등 문서 승격·피처 삭제 | E | conductor 문서 커밋 | 참조·잔여 검색, shared verify, clean status | 대기 |
| G | 통합 HEAD 검증·push·develop 대상 PR | D | conductor | shared verify·필요시 eval self-test·검증 증거·PR | 대기 |

## 순서와 파일 겹침

R1→R2→R3→R4는 상속 내용 그대로 보존한다. P0 후 M과 U는 소유 파일이 겹치지 않아 병렬 가능하다. 타입 계약 충돌은 통합 때 확인하고 후속 Task로 보낸다. V→CR→수정 반복→E→D→G는 직렬이다. 런타임 프로브와 전체 게이트는 동시에 실행하지 않는다. 각 Task의 모든 항목은 위 배치에 포함된다.

## 확인한 증거

- 원본: tracked 128개 변경 및 `grok.svg` 1개 untracked. `git diff --check` 통과.
- PoC 스크립트의 설치·인증 경로가 사라졌으며 PATH에 `grok`이 없다. 실측 통과 근거가 아니다.
- `npm --prefix app run typecheck` 종료 1: `prepareFence.test.ts:2`의 미사용 `existsSync`, `readdirSync` 2개로 재현했다.
- 리드가 인계 계획을 승인하고 이전 quota 중단 conductor 터미널을 닫았다고 메일로 확인했다.
- 복구 뒤 원본 tracked patch와 `grok.svg`의 바이트 일치를 확인했다. dirty 변경 없이 worker가 커밋에서 분기했다.
- Run `run_8913fc41c525`, P0 Task `task_a95ddce50a81`, Dispatch `ctx_f09f646c692b`, 모델 `gpt-6.2-astra`, effort `high`, 시작 영수증 `ready`.
- 위 Astra 배정은 사용자 모델 제한을 잘못 적용한 실수다. 사용자 지적 뒤 `worker-stop`이 `state: stopped`, `ptyKilled: true`로 종료를 확인했다. 동일 Task를 Sol high로 재배정하며 기존 PoC 파일은 보존한다.
- P0 Sol 시도 `ctx_6169109a28eb`: 실측 JSON의 failures 배열은 비었고, CLI/ACP/fence·도구 프로브가 exit 0이었다. 산출물·handoff를 통합 checkout에 복사하고 바이트 일치를 확인했다. 임시 인증·프로세스 삭제 영수증을 확인했고 두 Dispatch를 release했다.
- P0 미검증: 다른 모델 전환, 앱 OAuth 완료, 실제 토큰 갱신, 버전 전환, 계정 허용량과 실제 한도 도달 시 세션 동작. exit 0이 이를 증명하지 않는다.
- conductor's call — 실제 Grok 편집 거부 뒤 사용자 Stop 없이 온 `cancelled`는 PRODUCT §3의 거부·중단 구분에 따라 기존 provider failure로 처리한다. 거부 도구 카드는 유지하고 실제 Stop만 사용자 중단으로 표시한다. M이 Grok 관측 사례를 회귀로 고정한다.
- P0 child는 clean status, `git cherry`의 `+` 없음과 증거 복사를 확인한 뒤 Orca에서 제거했다. 목록에서 사라졌고 브랜치 `SinhyeokKang/grok-p0-recovery`는 남았다.
- M Task `task_315c7f2d23ea`, U Task `task_ceb5aedc6650`: 두 시작 영수증 모두 `gpt-6.2-sol`, `high`, `ready`다. M만 임시 backend 런타임 프로브를 실행할 수 있고 U는 GUI 프로브를 시작하지 않는다. 공용 전체 게이트는 통합 HEAD에서 conductor가 실행한다.

## 단독 conductor 재개

- 새 Run `run_7a4bb48bf811`. 기존 M/U 배정은 Orca에서 stopped로 확인했다. 기존 체크아웃마다 Sol high 한 명이 이어서 작업한다.
- M은 `c9a5afb93`과 수정 파일 25개, U는 공통 기반 `db9c5ca79`와 수정 파일 19개 및 미추적 테스트 2개다. 원본 patch·테스트·scratch 사본은 통합 체크아웃의 `.scratch/resume/{M,U}/`에 있다.
- U 배정 `ctx_2eacf3fd4f45` 완료. 지정 테스트 1,572/1,573, 추가 테스트 1,018개 통과. 남은 실패는 Grok 권한 선택 테스트와 main 테스트의 미사용 import 두 개다. 인계·증거 사본은 원본과 일치한다. 독립 리뷰 후속 수정을 위해 U 체크아웃을 유지한다.
- M과 U를 합친 구현 기준은 `6f9095365`이다. V가 이 코드로 실앱을 검증한다. M과 U는 독립 리뷰에서 확인한 결함을 수정할 때까지 유지한다.
- 통합 checkout에서 Task 4 지정 테스트 1,573개와 app·eval 타입 검사가 통과했다.
- 병렬 브랜치 `fix/post-merge-review-464-469`가 `fence.seatbelt.test.ts`의 Antigravity T0 주석과 ARCHITECTURE §3 선택 요소 드래그 설명을 맡는다. MCP 테스트 등 후속 수정이 겹치면 리드에 알린다.
- V의 독립 실행 항목이 끝나 읽기 전용 CR을 시작한다. 실제 OAuth와 실제 턴은 별도로 확인하며 리뷰에서 통과로 계산하지 않는다. 최종 합성 실행의 실제 상태 지문은 일치했다. 이전 시도의 지문 차이 원인은 미확정이다.

## 리뷰 수정과 재검증

- CR 1차의 반환 초안 보존·Send 수신자 선택·미지원 사용량 lease·온보딩 평가 입력을 M/U 및 평가 담당자가 수정했다. 통합 커밋은 `952f5ede4`, `dd5f1b62b`, `74d3f809f`~`f916c4737`이다. 평가 담당은 Sol medium으로 fixture와 rubric을 대조했다.
- 첫 전체 게이트는 `db3a10935`에서 앱 테스트 4건 실패로 중단됐다. 탐색 위치 cursor를 읽도록 복원한 `5f38c518f`와 테스트용 Grok이 기본 모드 RPC에 응답하도록 고친 `c7e92ecfc`를 통합했다. 후자는 관련 테스트 151개와 타입 검사를 통과했다.
- V는 수정된 제품 코드의 영향 범위를 격리 실앱에서 재검증한다. CR 재검토 대상은 `e069013cb`이며 이후 전체 게이트에는 평가 수정도 포함한다.
- V 후속: `5f38c518f`에서 Cursor 반환 초안의 재시작 보존, 활성 초안 1회 복원, Send 수신자 선택·신규 대화, Grok 사용량 미지원이 통과했다. 종료·정리·실제 상태 지문도 확인했다. 독립 재리뷰는 `e069013cb`에서 미해소 0건이다.
- `7c022a6e6` 통합 검사에서 앱 테스트 19,826개와 평가 자체 검사 63개가 통과했다. 같은 시간 별도 체크아웃에서 실제 에이전트 평가를 준비했고, 마지막 실제 상태 검사에서 provider Keychain 항목의 지문이 달라 전체 명령은 종료 1이었다. 동시 실행이 원인인지는 미확정이다. 두 실행을 분리해 확인한다.
- 실제 평가 `ctx_7d06a95770a9`가 진행 중이다. 독립 리뷰 및 평가 입력 수정 체크아웃은 증거 복사와 미통합 커밋 부재를 확인한 뒤 해제·제거했고 브랜치는 보존했다.
