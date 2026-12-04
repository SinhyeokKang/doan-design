# 작업 순서와 검증

1. **수집과 판정** — `cli/internal/canvas`에서 마커(값, 요소 `data-doan-id`, 감싼 프레임)를 모으고, `cli/internal/check`에 `component_not_found` · `component_shared`를 design의 판정 순서대로 추가한다. 테스트 사례:
   - 올바른 마커(하위 폴더 DS 캔버스 포함), 프레임 요소에 붙은 마커, DS 캔버스 안의 마커, 자기 캔버스 프레임을 가리키는 DS 마커
   - 형식: `""`, `/` 없음, `controls/`처럼 `/` 뒤가 빈 값, 프레임 ID에 `/`가 든 대상
   - 앞뒤 공백·NBSP·대소문자·NFC/NFD가 다른 값, 같은 속성 두 번
   - `<template>` 안의 마커, 대상 캔버스 `<template>` 안의 프레임, 중첩 self-closing `<template/>`(POSTMORTEM 2026-11-09)
   - 대상: 없는 캔버스, `unparsable_canvas`·`missing_canvas_id`·`invalid_canvas_id` 캔버스, `duplicate_canvas_id`(그중 하나만 `.doan/ds/` 밖인 경우 포함 — 판정 순서상 `component_shared`), `.doan/canvases/` 캔버스, 없는 프레임, 반복된 프레임 ID
   - `doan:width`가 없는 등 다른 오류가 있어도 목록에 있는 대상 캔버스는 해석된다
   - Finding의 `value`·`element`·`frame`, 요소에 `data-doan-id`가 없을 때 `element`가 빈다
   - 프레임 아닌 요소의 `data-doan-implements`는 여전히 판정하지 않는다
   - 마커 없는 기존 캔버스의 결과 불변, 기존 check 골든(`cli/internal/cli/testdata/check-golden`) 불변, 새 이유 메시지 하나를 골든에 추가

   검증: `go test ./...`, `go vet ./...` 통과.
2. **경로 범위** — `checkScope`가 넘긴 목록 캔버스의 ID를 `Input.ComponentTargets`에 담고, `Run`이 범위 밖 캔버스의 해당 마커 발견만 보고한다. 테스트 사례(`cli/internal/cli/check_scope_test.go`):
   - DS 경로를 넘기면 참조 화면의 마커 오류만 포함되고 그 화면의 다른 오류는 빠진다. 그 화면은 `summary.canvases`와 "N canvases in scope"에 들고, 마커 오류만 있어도 종료 코드는 4다.
   - `.doan/canvases/`로 옮긴 옛 DS 캔버스 경로를 넘겨도 그것을 가리키는 마커가 잡힌다.
   - DS와 화면 경로를 함께 넘기면 발견이 중복되지 않는다.
   - 화면 경로만 넘기면 지금과 같다. 무관한 캔버스와 다른 DS를 가리키는 마커는 빠진다.
   - 지운 DS 경로는 `canvas_not_found`이고, `.doan/config.json`을 넘기면 저장소 전체가 범위다.
   - 캔버스 ID를 바꾼 DS 경로를 넘기면 옛 ID를 가리키는 마커는 잡히지 않는다(한계를 고정하는 사례).

   검증: `go test ./...` 통과.
3. **가이드와 eval** — `cli/internal/cli/skill.md` 규칙 6을 design '가이드'대로 고친다(약 350바이트 이내). 새 시나리오 두 개를 추가한다(ID는 가칭 `H6`·`W25`). 시드는 저장소 경로를 쓴다. eval에는 연결된 소스가 없고, tsconfig 경로 별칭도 두지 않는다.
   - **H6(구현)**: 시드는 다음과 같다.
     - DS 캔버스: 프레임이 `data-doan-implements="web/src/primitives/Pressable.tsx"`를 가진다.
     - 화면 프레임: 마커가 붙은 버튼이 있고, 구현 파일이 정해져 있다.
     - 소스: `Pressable.tsx`와, 이름이 비슷한 후보 컴포넌트.

     `checks.ts` 판정:
     - 구현 파일의 상대 import가 `Pressable.tsx`로 풀리고 `<Pressable` JSX를 쓴다.
     - 바뀌거나 추가된 `.tsx`에 새 버튼 컴포넌트 정의나 `<button className="btn…"`가 없다.
     - `Pressable.tsx`와 `.doan/`이 바뀌지 않는다.
     - `checks.test.ts`, `fixtures/pass`, `fixtures/fail`(로컬 버튼을 새로 정의한 사례)을 둔다.
   - **W25(작성)**: 시드는 버튼 DS 캔버스(프레임과 구현 파일)가 있는 저장소다. 화면 하나를 그리라고 한다.
     - 판정: 화면의 버튼 요소에 `data-doan-component="<ds id>/<frame id>"`가 있고, 그 화면의 `doan check` 오류가 0이다.
     - `checks.test.ts`, `fixtures/pass`, `fixtures/fail`을 둔다.
   - 검증 1: `go test ./...`(가이드 예산·규칙 문자 테스트 포함), `node --test 'eval/**/*.test.ts'` 통과, `node eval/run.ts --self-test`가 `self-test PASS`.
   - 검증 2: 변경 전 develop으로 `npm --prefix app run package` 후 `node eval/run.ts --scenarios H6 --agents claude,codex`를 돌려 H6이 실패하는지 확인한다. 실패하지 않으면 시드의 변별력을 다시 정한다.
   - 검증 3: 변경 후 `npm --prefix app run package`, `node eval/run.ts --scenarios H6,W25,W1,W14,W17,S2,D11e,D13,H3b --agents claude,codex --repeat 3`. 통과 기준은 다음과 같다.
     - H6·W25: 두 에이전트 모두 3/3
     - 나머지: 직전 기록 라운드보다 나빠지지 않음
     - `usage_limit`·`not_run`: 0

     결과는 `docs/usability-eval/rounds-2026-12.md`에 `/agent-eval`의 기록 절차대로 남긴다. 실제 라운드에는 `python3.12`가 필요하다.
4. **승격** — 아래를 반영하고 이 디렉터리를 삭제한다.
   - PRODUCT: §3 Out of scope 2(선택적 속성이 셋), §3 In scope 4(DS 경로의 마커 범위), §3 In scope 5와 §4 'Unit of review'(화면 요소 → DS 프레임 → 구현 파일), §5 item 11(check 항목)
   - ARCHITECTURE(영문): §1 convention 1에 `.doan/ds/` 대상 예외, convention 16(끝에 덧붙인다. 14·15 번호는 문서 곳곳에서 참조된다), check 코드 표, §1 첫머리 범위 설명, §12 `doan check` 경로 범위, §6 가이드 요약
   - `docs/USABILITY-EVAL.md`의 시나리오 목록이 있으면 H6·W25 추가

   검증: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과, `test ! -d docs/features/ds-component-references`.
