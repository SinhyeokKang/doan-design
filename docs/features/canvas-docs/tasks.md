# canvas-docs — tasks

순서: PoC → schema·fixture → 순수 함수(Go, TS) → CLI 셸 → app 셸(서빙, 감시, prompt, 앱 제어) → UI → export → eval → 문서. UI 구현 전에 `/design-draft canvas-docs`로 draft를 확정한다.

## 0 — PoC (`.scratch/`, 커밋 없음)

1. sandbox iframe(`sandbox="allow-scripts"`, opaque origin)에서 확인한다.
   - 번들한 markdown renderer와 mermaid(`securityLevel: "strict"`)로 표, 코드, mermaid, 상대 이미지가 그려진다.
   - raw HTML은 글자로 보인다.
   - 번들 크기와 첫 렌더 시간을 기록한다.
   - Verify: `.scratch/canvas-docs/poc-sandbox/` probe exit 0, 스크린샷, 측정값을 design.md에 기록한다.
2. export 때 mermaid를 offscreen render로 SVG로 바꿀 수 있는지 확인한다.
   - Verify: `.scratch/canvas-docs/poc-export/` probe exit 0. 실패하면 대안을 사용자에게 묻는다.

## 커밋 1 — schema·fixture (`test:` 뒤 `feat(schema):`)

3. `schema/app-socket.v15.schema.json`(open `doc`, active `view`)과 공유 fixture를 만든다. `ls`와 `active` 응답 모양이 schema에 있으면 그것도 갱신한다.
   - Verify: `go test ./...` · `npm --prefix app test` (TS와 Go가 같은 fixture를 읽어 green)

## 커밋 2 — 순수 함수 (`test:` 뒤 `feat:`)

4. Go `parseDocMetas`, `resolveDoc`, `docTitle`.
   - `resolveDoc`은 withheld 이름(`.git`, `.env*`, Windows 별칭)을 다루고 범위 밖이면 거절한다. TS `resolveDoc`과 공유 fixture로 같은 결과를 낸다.
   - Verify: `go test ./...`
5. Go check 규칙 `doc_not_found`, `doc_outside_scope`, `doc_not_markdown`, `duplicate_doc`.
   - 문서 경로만 넘기면 그 문서를 묶은 canvas만 결과에 나온다.
   - 파싱 오류를 "없음"으로 삼키지 않는다.
   - Verify: `go test ./...`
6. TS `docTabs`, `docLinkTarget`, markdown → HTML 변환(escape, 상대 이미지, mermaid 표시), `turnPrompt`의 `viewing`.
   - Verify: `npm --prefix app test`

## 커밋 3 — CLI 셸 (`feat(cli):`)

7. `doan ls`의 `docs`와 `.md` 제외, `doan check` 규칙 연결, `doan open --doc`(묶이지 않은 문서 거절, `--frame`과 함께 쓰면 거절), `doan active`의 `view`.
   - Verify: `go test ./...` · `go vet ./...`, `go run ./cli/cmd/doan ls|check|open|active --repo <tmp>` 결과를 fixture로 고정한다.
8. guide와 skill stub에 문서 쓰기, 묶기, 읽기를 넣는다.
   - Verify: `go test ./...` (guide 스냅샷), `node .agents/skills/verify/scripts/verify.mjs --eval`

## 커밋 4 — app 셸 (`feat:`)

9. 로컬 서버의 문서 페이지와 번들 script 서빙.
   - token과 scope를 그대로 적용하고, 문서 페이지는 `no-store`로 둔다.
   - 범위 밖과 withheld는 404다.
   - 번들 script는 앱 리소스만 돌려준다.
   - Verify: `npm --prefix app test` (`serve/server.test.ts`·`path.test.ts`에 사례 추가)
10. 문서 링크를 main이 처리한다(같은 캔버스 문서 탭, 다른 캔버스, 외부, 거절). 문서 파일을 감시한다.
    - Verify: `npm --prefix app test`
11. turn prompt의 `viewing`, 앱 제어 화면 조회의 `view`, app socket v15의 open `doc`과 active `view`.
    - Verify: `npm --prefix app test` · `npm --prefix app run typecheck`

## 커밋 5 — UI (`feat:`)

12. 캔버스 헤더 탭, 문서 탭 본문(sandbox iframe), 보드 도구 숨김·비활성, 탭 기억, 오류 상태를 draft 문구 그대로 만든다. 키보드는 APG tabs를 따른다.
    - Verify: `npm --prefix app test` · `npm --prefix app run lint`
13. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서

## 커밋 6 — export (`feat(export):`)

14. export 파이프라인에 문서 탭을 넣는다(상대 이미지 inline, mermaid SVG, 없는 문서 탭). viewer에서 탭을 보이고, 내보낸 파일에서는 script를 실행하지 않고 네트워크 없이 열린다.
    - Verify: `npm --prefix app test` (export 테스트), `node app/scripts/viewerInspect.mjs --check`

## 실제 앱 확인과 eval

15. `/runtime-test`
    - 준비: isolated userData와 임시 저장소를 쓴다. 문서 두 개(표, mermaid, 이미지 포함)를 묶은 캔버스를 둔다.
    - 탭 전환, 링크 동작, 파일 변경에 따른 다시 그리기, 오류 탭을 확인한다.
    - 문서 탭에서 보낸 메시지의 prompt에 `viewing`이 들어가는지 확인한다(fake 또는 가장 가벼운 모델).
    - export 파일을 오프라인 브라우저로 열어 확인한다.
    - real-state 확인을 함께 한다.
    - Verify: probe exit 0, 스크린샷, real-state 결과
16. `/agent-eval`: 영향받는 시나리오와 새 시나리오(문서를 쓰고 묶기, 구현 쪽이 문서를 찾아 읽기)를 Claude Code와 Codex로 돌린다. 앱 제어 tool 설명이 바뀌었으면 `/control-eval`의 해당 시나리오만 돌린다.
    - Verify: `node eval/run.ts --self-test` PASS, 해당 round 기록(`docs/usability-eval/`)

## 커밋 7 — 문서 (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(design):`, 문서별 커밋)

17. PRODUCT를 갱신한다.
    - §3 Out of scope 2의 선택 속성 목록에 `doan:doc`을 더한다.
    - In scope 1(Show)·8(Export)·3(Deliver)에 문서 탭과 `viewing`을 더한다.
    - §5 item 2·3(헤더 탭, 문서 탭, export viewer)과 CLI 항목(`ls`, `check`, `open --doc`, `active`)을 갱신한다.
    - Verify: `rg -n "doan:doc|document tab" docs/PRODUCT.md`
18. ARCHITECTURE를 갱신한다.
    - §1 규약과 check 규칙 표
    - §3 문서 서빙(문서 페이지, 번들 script, 캐시)
    - §11 app socket v15
    - export 문서 탭
    - turn prompt의 `viewing`
    - Verify: `rg -n "doan:doc|doc_not_found|v15|viewing" docs/ARCHITECTURE.md`
19. draft를 `00-upcoming/`에서 `03-canvas/`로 옮긴다. `docs/design/<group>.md`(design-sync 측정값)와 BACKLOG(한계)를 갱신하고, `docs/features/canvas-docs/`를 삭제한다.
    - Verify: `doan ls --json --repo .`와 `doan check --json --repo .`에서 옮긴 canvas의 id와 frame이 같다. `test ! -d docs/features/canvas-docs`, `node .agents/skills/verify/scripts/verify.mjs --eval`
