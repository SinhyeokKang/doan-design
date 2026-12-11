# canvas-docs — tasks

순서: PoC → draft 확정 → 공유 fixture·schema → 순수 함수(Go, TS) → CLI 셸 → app 셸 → UI → export → eval → 문서. design.md의 '리뷰에서 정한 것'이 본문보다 우선한다.

## 0 — PoC (`.scratch/canvas-docs/`, 커밋 없음)

1. sandbox iframe 렌더 PoC
   - 대상: 번들 markdown renderer와 mermaid(strict)
   - 확인: 표, 코드, mermaid, 상대 이미지가 그려지고, raw HTML은 글자로 남는다. IIFE·chunk import 여부와 iframe 안 찾기도 본다.
   - 기준: 번들 2 MB 이하, 첫 렌더 500 ms 이하
   - Verify: `.scratch/canvas-docs/poc-sandbox/` probe exit 0. 스크린샷과 측정값을 design.md에 적는다.
2. export srcdoc PoC
   - 대상: 같은 번들을 export 파일 안의 srcdoc sandbox에 싣는다.
   - 확인: 오프라인으로 그려지는지 Chrome, Safari, Firefox에서 본다.
   - Verify: `.scratch/canvas-docs/poc-export/`의 파일 세 개를 각 브라우저로 열어 스크린샷을 남긴다(오프라인 브라우저 명령은 command undecided — needs user confirmation).
3. draft 확정
   - `/design-draft canvas-docs`로 그리고, 사용자가 확정한다(AGENTS.md: `/tdd` 전).
   - Verify: design.md에 확정 기록이 있다.

## 커밋 1 — 공유 fixture·schema (`test:` 뒤 `feat(schema):`)

4. `schema/fixtures/doc-ref/cases.json`과 app-socket 새 버전 schema(active `view`, open `doc`)를 만든다.
   - fixture는 Go가 읽는다. 서버 쪽 TS 검증이 같은 결과를 내는지도 이 fixture로 본다.
   - fixture 사례:
     - 경로 형태: 빈 값, 절대 경로, `..`, `%2e`, URL, `\`
     - 이름: `.MD`, `.env.md`, `.git/`, Windows 별칭
     - 위치: 범위 밖 symlink, linked source
     - 중복: `./a.md`와 `a.md`
   - Verify: `go test ./...` · `npm --prefix app test`

## 커밋 2 — 순수 함수 (`test:` 뒤 `feat:`)

5. Go `parseDocMetas`(head만, body·template 무시), `resolveDoc`, `docTitle`(제목 길이·제어 문자 제한)
   - Verify: `go test ./...`
6. Go check 규칙 `doc_not_found`, `doc_outside_scope`, `doc_not_markdown`, `duplicate_doc`
   - 파싱 오류를 "없음"으로 삼키지 않는다.
   - Verify: `go test ./...`
7. TS 순수 함수
   - `docTabs`: 기억 key는 root+path다. 사라진 문서는 캔버스 탭으로, 순서가 바뀌면 path로 유지한다.
   - `docLinkTarget`: `#heading`, 묶인 문서, `other.html`, `other.html#frame`, `http(s)`는 처리하고 `javascript:`, `file:`, `data:`, 그 밖은 거절한다.
   - markdown → HTML: escape, 상대 이미지, mermaid 블록 오류는 그 블록 자리에 원문과 이유를 보인다.
   - `turnPrompt`의 `viewing`: context 안에 넣고 길이를 제한한다.
   - Verify: `npm --prefix app test`

## 커밋 3 — CLI 셸 (`feat(cli):`)

8. `doan ls`의 `docs`(`.md` 제외 회귀 테스트 포함)
   - `doan check`가 `.md` 경로를 받는다(`check_scope_test.go`).
   - `doan open --doc`: 묶이지 않은 문서는 거절한다. `--frame`과 함께 쓸 수 없다. `--doc`일 때만 새 버전을 쓰고, 이전 앱이면 `app_protocol_mismatch`다.
   - `doan active`의 `view`: 새 버전 → v14 → v1 fallback.
   - conversation token 허용 버전을 더한다.
   - Verify: `go test ./...` · `go vet ./...` (`open_test.go`, `active_test.go`, 가짜 socket 테스트)
9. `cli/internal/cli/skill.md`와 guide에 넣는다.
   - 문서를 쓰고 묶고 읽는 법
   - 규칙 E의 경로 목록에 `.md`
   - `view`가 문서일 때 "이거"를 읽는 법
   - 캔버스와 함께 옮기기, `docs/` 파일은 `.doan/`로 옮기기
   - Verify: `go test ./...` (`skill_test.go` `MatchesCLIRules`, `FitsToolOutputCap`)

## 커밋 4 — app 셸 (`feat:`)

10. 문서 페이지 서빙
    - 예약 segment 아래 번들 경로를 둔다.
    - CSP, `no-store`, 크기 상한을 둔다.
    - `onResponse` 기록에서 뺀다.
    - 범위 밖·withheld는 404다.
    - 아주 큰 문서, 바이너리, non-UTF-8 문서를 다룬다.
    - 새 패키지는 `--save-exact`로 넣고 NOTICE를 갱신한다.
    - Verify: `npm --prefix app test` (`serve/server.test.ts`·`path.test.ts`) · `npm --prefix app run build` (번들이 package에 들어가는지 확인)
11. 링크 통로
    - committed URL을 확인하고, main이 뽑은 링크 목록만 연다.
    - 캔버스가 위조한 메시지는 거절한다.
    - 감시 분류: 묶인 문서는 그 탭만 다시 그린다. 다른 `.md` 변경은 목록과 점을 바꾸지 않는다.
    - 감시 대상: assets·config 경로의 문서, 같은 문서를 묶은 캔버스 둘, 디렉터리를 지우고 다시 만든 경우, 탭이 열린 동안 문서를 지운 경우.
    - Verify: `npm --prefix app test`
12. turn prompt `viewing`(큐·예약은 Send 시점), 앱 제어 `doan_get_view`의 `view`, 보드를 움직이는 앱 제어 도구의 캔버스 탭 전환, socket 새 버전 dispatch, deep link `doc`(`deepLinks.ts`, `open-link/cases.json`)
    - Verify: `npm --prefix app test` · `npm --prefix app run typecheck`

## 커밋 5 — UI (`feat:`)

13. draft대로 구현한다.
    - 헤더 탭, 문서 탭 본문(분리된 iframe, 보드는 살아 있음), composer의 "Viewing" 줄과 보낸 메시지 표시
    - 보드 도구 비활성·숨김과 이유 문구, ⌘F 문서 찾기, ⌃Tab·APG 키보드
    - 오류·로딩 상태, 탭 기억, meta에서 빠진 문서 toast, 문서를 보는 동안 캔버스가 바뀐 뒤 돌아온 모습
    - Verify: `npm --prefix app test` · `npm --prefix app run lint`
14. `/design-sync`로 draft와 맞춘다.
    - Verify: `/design-sync` 보고서

## 커밋 6 — export (`feat(export):`)

15. Go export
    - 묶인 문서와 번들 renderer를 viewer에 싣는다(srcdoc sandbox).
    - 상대 이미지는 data URL로 넣는다.
    - 없는 문서는 "not found" 탭으로 넣는다.
    - `TestExportOutputIsPinned`를 갱신한다.
    - Verify: `go test ./...` (`assemble_export_test.go`, `viewer/`) · `node app/scripts/viewerInspect.mjs --check`

## 실제 앱 확인과 eval (커밋 7 — eval 시나리오·fixture `test(eval):`)

16. `/runtime-test`
    - 격리: userData, 임시 `HOME`, 가짜 `SHELL`, `CLAUDE_CONFIG_DIR`·`CODEX_HOME` 덮어쓰기를 쓴다. real-state 확인을 한다.
    - 앱에서 확인할 것:
      - 탭 전환, 링크, 파일 변경, 오류 탭, ⌘F, 큰 문서
      - `open --doc`, `active`의 `view`, deep link
      - 문서 탭에서 보낸 메시지의 `viewing`(fake runner 또는 가장 가벼운 모델)
    - export 파일을 오프라인으로 열어 본다.
    - Verify: probe exit 0, 스크린샷, real-state 결과
17. 새 시나리오와 영향받는 시나리오를 돌린다(package를 먼저 만든다).
    - `/agent-eval`: 새 시나리오는 문서를 쓰고 묶기, 구현 쪽이 문서를 찾아 읽기다. 영향받는 기존 시나리오도 돌린다.
    - `/control-eval`: turn prompt와 tool 설명이 바뀌어 대상이다. 해당 시나리오만 돌린다.
    - Verify: `node eval/run.ts --self-test` PASS, `node eval/control/run.ts --self-test` PASS, round 기록(`docs/usability-eval/`)

## 커밋 8 — 문서 (`docs(PRODUCT):`, `docs(ARCHITECTURE):`, `docs(design):`, 문서별 커밋)

18. PRODUCT
    - §3 Out of scope 2의 선택 속성에 `doan:doc`을 더한다.
    - In scope 1, 3, 8, 10과 §4 'Unit of review'를 갱신한다.
    - §5 item 2·3·4·6(헤더 탭, 문서 탭, composer 줄, export viewer, ⌘F)을 갱신한다.
    - CLI 항목(`ls`, `check`, `open --doc`, `active`)을 갱신한다.
    - Verify: `rg -n "doan:doc|Viewing" docs/PRODUCT.md`
19. ARCHITECTURE
    - §1 규약과 check 표
    - §3 문서 페이지, 번들 경로, CSP, 캐시
    - §4 새 socket 버전과 fallback, token 허용 목록
    - §7 링크 통로, deep link `doc`, 감시 분류
    - §12 `ls` `docs`, `open --doc`, `active` `view`
    - export viewer 문서 탭
    - turn prompt `viewing`
    - Verify: `rg -n "doan:doc|doc_not_found|viewing|--doc" docs/ARCHITECTURE.md`
20. draft를 `03-canvas/`로 옮긴다. export viewer frame이 따로 있으면 `06-prototype-export/`로 옮긴다.
    - 옮기기 전에 id와 frame 목록을 기록한다.
    - `docs/design/canvas.md`를 갱신한다(헤더가 바뀌면 측정값 포함).
    - BACKLOG에 한계를 적는다.
    - `docs/features/canvas-docs/`를 삭제한다.
    - Verify: `doan ls --json --repo .`와 `doan check --json --repo .`에서 기록한 id와 frame이 같다. `test ! -d docs/features/canvas-docs`, `node .agents/skills/verify/scripts/verify.mjs --eval`
