# 작업 순서와 검증

1. **v13 스키마와 fixture 커밋.** `schema/app-socket.v13.schema.json`(render-start·status·read, done의 필수 `scale` 1|2)과 `schema/fixtures/app-socket-v13/`(요청 valid·invalid, done scale 1·2, pending, chunk, error, invalid reply로 `v1-bad-request.json`, scale 누락·0·3·문자열, v 11)을 더한다. 스키마 목록에 v13을 등록한다(`app/src/formats/validate.ts`와 그 테스트, `cli/internal/formats/validate.go`, `schema/embed.go`, v12를 등록한 자리를 따른다).
   - 검증 — `go test ./...`와 `npm --prefix app test`에서 두 언어가 같은 fixture를 같은 판정으로 읽는다.
2. **테스트 커밋 (red).**
   - 순수 함수: `checkScale`(정수 966×966 → 2, x=0.3·너비 966 → 1, 966.4 → 1, 그림자 outsets로 넘는 경우 → 1, 캔버스 밖으로 잘리는 대상, 1배 결과 불변), 결과 선택(2배 성공 → 2, 실패·시간 초과·타일 초과 → 1배 결과와 1), 앱의 v13 요청 판정과 `kept`의 v 불일치 `bad_request`.
   - `renderWindow.test.ts`(가짜 창): lock을 한 번만 잡는다, 두 번째 창은 첫 창 destroy 뒤에 열린다, 남은 마감을 넘기면 1배 결과를 낸다, 그 사이 들어온 다른 요청은 `busy`다, `close()`가 두 번째 창을 닫는다.
   - `renderWindow.pixels.test.ts`(실제 Electron): 작은 요소가 2배 크기 타일 하나로 나오고 배경 채움과 PNG IHDR 크기가 맞는다, 큰 프레임은 1배 그대로다.
   - CLI(`render_retry_test.go`, `render_output_test.go` 패턴): v13 응답 판정, v1 미지원 응답일 때만 v11로 한 번 재시도, v11도 거절되면 `app_protocol_mismatch`, 시간 초과·잘못된 응답·다른 `bad_request`는 재시도 없음, 텍스트 요약 줄과 `--json`의 `scale`.
   - 검증 — `npm --prefix app test`와 `go test ./...`에서 새 테스트만 실패한다.
3. **구현 커밋.** 앱: lock 한 번·마감 하나로 나눈 렌더 창, v13 frame/element의 1배 캡처 후 2배 시도와 1배 대체, v11과 프로토타입·play는 1배 그대로. CLI: v13 우선과 v11 재시도, `scale` 출력. 가이드(`skill.md`)의 render 설명에 배율과 픽셀 단위를 적는다.
   - 검증 — 2번의 새 테스트를 포함해 `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.
4. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 임시 CLI(`go build -o <tmp>/doan ./cli/cmd/doan`)와 격리 앱(임시 userData·HOME, 별도 `DOAN_RUNTIME`)에서 확인한다.
   - 작은 요소(scale 2, PNG가 CSS의 2배, 타일 하나), 경계(2배 영역 1,932와 1,933), 큰 프레임(scale 1), 프로토타입(1배), 텍스트·`--json` 출력과 `doan skill`의 render 설명(끝 마커 포함).
   - 이전 CLI → 새 앱: 이 기능의 기준 커밋에서 `go build`한 CLI로 렌더해 1배를 받는다.
   - 새 CLI → 이전 앱: 기준 커밋을 `.scratch/`의 임시 git worktree로 꺼내 `npm --prefix <worktree>/app ci`와 `run build`로 만든 앱을 띄우고, 새 CLI가 v11로 한 번 재시도해 `scale` 1을 받는다. 끝나면 그 worktree를 지운다.
   - 시간: 이 저장소에서 가장 큰 캔버스의 작은 요소를 지금(기준 커밋)과 새 빌드로 세 번씩 렌더해 중앙값을 비교한다. 합격선은 새 빌드 20초 이하, 기준의 2.5배 이하다.
   - 검증 — 위 항목이 모두 통과하고 `app/runtime/real-state.ts`의 실행 전후 비교가 통과한다. 시간 측정값은 PR에 적는다.
5. **`/agent-eval`.** `node eval/run.ts --self-test`가 `self-test PASS`를 내고, `node eval/run.ts --scenarios W22,W24,W13 --agents claude,codex`를 돌린다. W22·W24의 fixture(`pass.commands.json`/`fail.commands.json`)가 바뀐 출력과 맞는지 먼저 확인한다.
   - 검증 — self-test PASS, 세 시나리오에서 Claude Code와 Codex가 통과한다.
6. **문서 승격 커밋.** PRODUCT §5 'Visual checks'(555행 부근)의 "A frame or element renders at 1×"를 새 기준으로 바꾼다. ARCHITECTURE의 'Check render'(171행 부근, `CHECK_SCALE`과 배율 판정·1배 대체), '§4 Rendering and play over app-socket v11'(제목과 v13·재시도 규칙, 이 제목을 가리키는 링크 확인), 대화 토큰이 받는 버전 목록(306행 부근), "busy keeps the app's message" 목록(309행 부근), 스키마 목록(1140행 부근)과 fixture 서술(1149행 부근)을 영문으로 고친다. `docs/DIRECTORY.md`에 fixture 디렉터리 항목이 필요한지 확인한다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/render-small-2x`.
