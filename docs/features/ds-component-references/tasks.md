# 작업 순서와 검증

1. **수집과 판정** — `cli/internal/canvas`에서 마커와 요소의 `data-doan-implements`를 모으고, `cli/internal/check`에 `component_not_found` · `component_shared`를 추가하며, 요소의 구현 파일을 판정한다. 테스트 사례는 다음과 같다.
   - 올바른 마커와 구현 파일
   - `""`, `/` 없음, 없는 캔버스, `.doan/canvases/` 대상, 없는 요소
   - 앞뒤 공백·NBSP·대소문자가 다른 값
   - 같은 속성 두 번
   - `<template>` 안의 마커(중첩 self-closing `<template/>` 포함, POSTMORTEM 2026-11-09)
   - `duplicate_canvas_id` 대상, 대상 안의 `duplicate_doan_id`
   - `unparsable_canvas`·`missing_canvas_id` 대상
   - 요소 ID에 `/`가 든 대상
   - 프레임이 아닌 요소의 없는 파일·저장소 밖 경로·연결된 소스 경로
   - 프레임 요소의 중복 보고 없음
   - 마커 없는 기존 캔버스의 결과 불변

   검증: `go test ./...`, `go vet ./...` 통과.
2. **경로 범위** — 넘긴 DS 캔버스를 가리키는 캔버스의 마커 발견만 범위에 더한다. 테스트 사례는 다음과 같다.
   - DS 경로를 넘기면 참조 화면의 마커 오류만 포함되고 그 화면의 다른 오류는 빠진다.
   - 지운 DS 경로를 넘기면 `component_not_found` 마커가 포함된다.
   - 화면 경로만 넘기면 지금과 같다.
   - 무관한 캔버스는 빠진다.

   검증: `go test ./...` 통과.
3. **가이드와 eval** — `cli/internal/cli/skill.md`에 두 줄을 추가한다. 새 시나리오를 추가한다. 시드는 마커와 구현 파일이 있는 DS 캔버스, 마커가 있는 화면 프레임, 기존 `Button` 컴포넌트가 있는 소스다. 판정 기준은 에이전트가 그 프레임을 구현할 때 기존 컴포넌트를 import하고 새 버튼 컴포넌트를 만들지 않는 것이다.
   - 검증 1: `node --test 'eval/**/*.test.ts'` 통과, `node eval/run.ts --self-test`가 `self-test PASS`.
   - 검증 2: `npm --prefix app run package` 후 `node eval/run.ts --scenarios <새 ID>,W1,W14,D13,H3b,R5 --agents claude,codex`. 실제 라운드에는 `python3.12`가 필요하다.
4. **승격** — 아래를 반영한 뒤 이 디렉터리를 삭제한다.
   - PRODUCT: §3 Out of scope 2(선택적 속성에 DS 마커 추가), §3 In scope 5(DS 컴포넌트의 구현 파일)
   - ARCHITECTURE(영문): §1 convention 6을 요소로 넓힘, DS 마커 convention 추가, check 코드 표, §12 `doan check` 경로 범위, §6 가이드 요약

   검증: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과, `test ! -d docs/features/ds-component-references`.
