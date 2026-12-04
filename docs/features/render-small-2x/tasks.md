# 작업 순서와 검증

1. **v13 스키마와 fixture 커밋.** `schema/app-socket.v13.schema.json`(v11의 render 요청·응답에 done 응답의 필수 `scale` 1|2를 더한 것)과 `schema/fixtures/app-socket-v13/`의 요청·응답 fixture(valid: scale 1과 2, invalid: scale 누락·3·0·문자열, v 11)를 더한다. TS와 Go의 스키마 목록에 v13을 등록한다.
   - 검증 — `go test ./...`와 `npm --prefix app test`에서 두 언어가 같은 fixture를 같은 판정으로 읽는다.
2. **순수 함수 테스트 커밋.** `checkScale`(966×966 → 2, 967×10 → 1, 10×967 → 1, 그림자·외곽선을 포함한 사각형 기준), 배율 2의 `renderRect` 타일 기하(966×966 → 타일 하나 1,932×1,932, 1배 기존 결과 불변), CLI의 v13 응답 판정과 v11 재시도 조건(v1 미지원 응답일 때만 한 번), `scale`이 들어간 텍스트·JSON 출력.
   - 검증 — `npm --prefix app test`와 `go test ./...`에서 새 테스트만 실패한다.
3. **구현 커밋.** 앱: v13 frame/element 요청은 1배 창에서 잰 뒤 작으면 2배 창에서 다시 그린다. v11 요청과 프로토타입·play는 1배 그대로다. CLI: v13 우선, 이전 앱이면 v11 한 번 재시도, `scale` 출력. 가이드(`skill.md`)의 render 설명에 배율을 적는다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과.
4. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 임시 CLI와 격리 앱에서 작은 요소(2배, PNG가 CSS 크기의 2배), 966 경계(966과 967), 큰 프레임(1배), 프로토타입(1배), 이전 CLI(커밋 `cb7c903c7`로 빌드)→새 앱(1배), 새 CLI→이전 앱(v11 재시도, `scale` 1)을 확인한다. 큰 캔버스 안의 작은 요소 렌더 시간을 지금(1배 한 번 로드)과 비교해 기록한다.
   - 검증 — 위 항목이 통과하고 `app/runtime/`의 실제 상태 보호 검사가 통과한다. 렌더 시간은 30초 한도와 함께 PR에 적는다.
5. **`/agent-eval`.** CLI 출력과 가이드가 바뀌므로 render를 쓰는 시나리오를 돌린다.
   - 검증 — `node eval/run.ts --scenarios <render를 쓰는 시나리오>`에서 Claude Code와 Codex가 통과한다.
6. **문서 승격 커밋.** PRODUCT §5 'Visual checks'의 "A frame or element renders at 1×"를 새 기준으로, ARCHITECTURE 'Check render'와 '§4 Rendering and play over app-socket v11'에 v13·배율 결정·재시도 규칙을 영문으로 적고 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/render-small-2x`.
