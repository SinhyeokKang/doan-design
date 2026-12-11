# canvas-docs — tasks

한 feature를 두 단계로 나눠 진행한다. 단계마다 PR을 하나씩 낸다. `/deliver bypass`는 한 번에 한 단계만 돈다.
- 1단계는 문서 패널, GFM 렌더, 링크, 보던 문서 맥락, CLI와 앱 제어, guide와 eval이다.
- 2단계는 mermaid, export, 문서 안 찾기, unseen 표시다.

draft `.doan/canvases/00-upcoming/canvas-docs.html`이 UI 기준이다. design.md의 '리뷰에서 정한 것', 'PoC 결과와 결정', '앱 제어', '디자인 draft'의 '문서 패널' 항목이 본문보다 우선한다.

## 0 — 시작 전

1. draft를 확정한다. 사용자가 앱에서 확인한다.
   - Verify: design.md에 확정 기록(커밋 해시)이 있다.

# 1단계 — 문서 패널과 맥락

## 커밋 1-1: 공유 fixture·schema (`test:` 뒤 `feat(schema):`)

2. 경로 해석 fixture `schema/fixtures/doc-ref/cases.json`을 만든다.
   - 경로 형태: 빈 값, 절대 경로, `..`, `%2e`, URL, `\`
   - 확장자와 이름: `.MD`, `.env.md`, `.git/`, Windows 별칭
   - 위치: 범위 밖 symlink, linked source
   - 중복: `./a.md`와 `a.md`
   - Verify: `go test ./...` · `npm --prefix app test`
3. app socket schema를 새 버전으로 올린다. active에 `view`, open에 `doc`이 생긴다.
   - Verify: `go test ./...` · `npm --prefix app test` (TS와 Go가 같은 fixture를 읽는다)

## 커밋 1-2: 순수 함수 (`test:` 뒤 `feat:`)

4. Go `parseDocMetas`(head만 읽고 body·template은 무시), `resolveDoc`, `docTitle`(길이와 제어 문자 제한)
   - Verify: `go test ./...`
5. Go check 규칙 `doc_not_found`, `doc_outside_scope`, `doc_not_markdown`, `duplicate_doc`
   - 파싱 오류를 "없음"으로 삼키지 않는다.
   - Verify: `go test ./...`
6. TS 순수 함수
   - 패널 상태: 기본 320, 최소 280, 최대는 보드 360을 남기는 폭, 더블클릭 복귀. 열림·폭 저장은 대화 패널 정책을 따른다.
   - `docLinkTarget`: `#heading`, 묶인 문서, `other.html`, `other.html#frame`, `http(s)`는 처리하고 `javascript:`, `file:`, `data:`, 그 밖은 거절한다.
   - markdown → HTML: GFM, escape, 상대 이미지
   - `turnPrompt`의 `viewing`: context 안에 넣고 길이를 제한한다.
   - Verify: `npm --prefix app test`

## 커밋 1-3: CLI 셸 (`feat(cli):`)

7. CLI 명령
   - `doan ls`: `docs`를 더하고, `.md`가 캔버스로 잡히지 않는 회귀 테스트를 둔다.
   - `doan check`: `.md` 경로를 받는다(`check_scope_test.go`).
   - `doan open --doc`: 묶이지 않은 문서는 거절하고, `--frame`과 함께 쓸 수 없다. `--doc`일 때만 새 버전을 쓰고, 이전 앱이면 `app_protocol_mismatch`다.
   - `doan active`: `view`를 더하고, 새 버전 → v14 → v1 순서로 fallback한다.
   - conversation token이 받는 버전 목록에 새 버전을 더한다.
   - Verify: `go test ./...` · `go vet ./...` (`open_test.go`, `active_test.go`, 가짜 socket 테스트)
8. `cli/internal/cli/skill.md`와 guide
   - 문서를 쓰고, 묶고, 읽는 법
   - 규칙 E의 경로 목록에 `.md`
   - `view`가 있을 때 "이거"를 읽는 법
   - 캔버스와 함께 옮기기, `docs/` 파일을 `.doan/`로 옮기기
   - Verify: `go test ./...` (`skill_test.go` `MatchesCLIRules`, `FitsToolOutputCap`)

## 커밋 1-4: app 셸 (`feat:`)

9. 문서 페이지 서빙
   - 예약 segment 아래 번들 경로를 둔다.
   - CSP는 `style-src 'unsafe-inline'`과 같은 folder key 경로의 `connect-src`를 허용한다.
   - `no-store`, 크기 상한을 둔다.
   - `onResponse` 기록에서 뺀다.
   - 범위 밖과 withheld 경로는 404다.
   - 아주 큰 문서, 바이너리, non-UTF-8 문서를 다룬다.
   - 새 패키지는 `--save-exact`로 넣고 NOTICE를 갱신한다. mermaid는 2단계에서 넣는다.
   - Verify: `npm --prefix app test` (`serve/server.test.ts`·`path.test.ts`) · `npm --prefix app run build`
10. 링크 통로와 감시
    - 링크: committed URL을 확인하고, main이 뽑은 링크 목록만 연다. 캔버스가 위조한 메시지는 거절한다.
    - 감시 분류: 묶인 문서는 그 문서만 다시 그린다. 다른 `.md` 변경은 목록과 점을 바꾸지 않는다.
    - 감시 대상:
      - assets·config 경로의 문서
      - 같은 문서를 묶은 캔버스 둘
      - 디렉터리를 지웠다 다시 만든 경우
      - 열린 동안 문서가 지워진 경우
    - Verify: `npm --prefix app test`
11. 맥락과 앱 제어
    - turn prompt `viewing`: 큐와 예약 전송은 Send 시점의 상태를 쓴다.
    - socket 새 버전 dispatch
    - deep link `doc`(`deepLinks.ts`, `open-link/cases.json`)
    - 앱 제어(design.md '앱 제어'):
      - `doan_change_panels`: 문서 패널 열기·닫기와 문서 고르기
      - `doan_get_view`: `view`
      - `doan_list_canvases`: `docs`
      - `doan_set_hidden_ui`: 문서 패널 포함
    - Verify: `npm --prefix app test` · `npm --prefix app run typecheck`

## 커밋 1-5: UI (`feat:`)

12. draft대로 만든다.
    - 패널과 컨트롤:
      - Show documents 버튼(헤더 맨 앞, 문서가 있을 때만)
      - 문서 패널: 제목 메뉴, 파일 아이콘, Hide documents, 핸들
      - ⇧⌘D, Hide UI 연동
    - 본문과 composer:
      - GFM 본문(14/20)
      - 상태와 경고: 없음, 범위 밖, 읽을 수 없음, `.md` 아님, 렌더 실패(Retry), 로딩, 바뀐 파일, meta에서 빠진 문서
      - composer의 "Viewing" 줄과 보낸 메시지 표시
    - 2단계 요소는 그리지 않는다: mermaid, Find in document 버튼, unseen 점.
    - Verify: `npm --prefix app test` · `npm --prefix app run lint`
13. `/design-sync`로 draft의 1단계 범위와 맞춘다.
    - Verify: `/design-sync` 보고서

## 1단계 확인과 eval

14. `/runtime-test`
    - 격리: userData, 임시 `HOME`, 가짜 `SHELL`, `CLAUDE_CONFIG_DIR`·`CODEX_HOME` 덮어쓰기. real-state 확인을 함께 한다.
    - 앱에서 확인할 것:
      - 패널 열기·닫기·폭·⇧⌘D·Hide UI
      - 제목 메뉴, 링크, 파일 변경, 오류 상태
      - `open --doc`, `active`의 `view`, deep link, 앱 제어 `doan_change_panels`
      - 패널이 열린 상태로 보낸 메시지의 `viewing`(fake runner 또는 가장 가벼운 모델)
    - Verify: probe exit 0, 스크린샷, real-state 결과
15. eval(package를 먼저 만든다)
    - `/agent-eval`: 새 시나리오 둘(문서를 쓰고 묶기, 구현 쪽이 문서를 찾아 읽기)과 영향받는 기존 시나리오
    - `/control-eval`: turn prompt와 tool 설명이 바뀐 시나리오
    - eval 시나리오와 fixture는 `test(eval):` 커밋으로 넣는다.
    - Verify: `node eval/run.ts --self-test` PASS, `node eval/control/run.ts --self-test` PASS, round 기록(`docs/usability-eval/`)
16. 1단계 문서
    - PRODUCT: §3 Out of scope 2의 선택 속성에 `doan:doc`. In scope 1, 3, 10. §4 'Unit of review'. §5 item 2·3·6(문서 패널, composer 줄). CLI 항목.
    - ARCHITECTURE:
      - §1 규약과 check 표
      - §3 문서 페이지, 번들 경로, CSP, 캐시
      - §4 socket 버전과 fallback
      - §7 링크 통로, deep link, 감시 분류, 앱 제어
      - §12 응답 모양
    - `docs/design/canvas.md`에 패널 측정값을 적는다.
    - 이 단계는 feature 디렉터리를 지우지 않는다. 2단계가 남았기 때문이다.
    - Verify: `rg -n "doan:doc|viewing|--doc" docs/PRODUCT.md docs/ARCHITECTURE.md`, `node .agents/skills/verify/scripts/verify.mjs --eval`

# 2단계 — mermaid, export, 찾기, unseen

## 커밋 2-1: mermaid (`feat:`)

17. 앱은 나눈 ESM 번들로 mermaid를 싣는다(`securityLevel: "strict"`).
    - mermaid 블록 오류는 그 자리에 원문과 이유를 보인다.
    - CSP의 `style-src 'unsafe-inline'`을 확인한다.
    - NOTICE를 갱신한다.
    - Verify: `npm --prefix app test` · `npm --prefix app run build`, 번들 크기와 첫 렌더 시간이 기준 안인지 확인한다.

## 커밋 2-2: 문서 안 찾기 (`feat:`)

18. 찾기
    - ⌘F는 마지막으로 만진 영역(클릭, 스크롤, 키 입력)을 찾는다.
    - 문서를 찾을 때는 iframe 안에서 CSS Custom Highlight로 찾는다.
    - 찾기 막대는 찾는 영역 안에 뜨고, 대상 이름을 단다.
    - Find in document 버튼을 둔다.
    - Verify: `npm --prefix app test`

## 커밋 2-3: unseen (`feat:`)

19. 문서 fingerprint와 판정
    - `canvasSeen`의 판정을 문서에도 쓴다. 패널에 보이면 본 것으로 친다.
    - git 작업 신호가 있으면 new로 치지 않는다.
    - 점이 올라가는 순서: 메뉴 행, 패널 제목 또는 Show documents, 사이드바 캔버스 행("A document changed: <title>"), 접힌 상위 행
    - Mark all as read와 `doan_mark_read`가 문서도 읽음으로 바꾼다.
    - Verify: `npm --prefix app test`

## 커밋 2-4: export (`feat(export):`)

20. Go export
    - 문서가 묶인 캔버스만 단일 IIFE renderer를 싣는다. mermaid는 mermaid 블록이 있을 때만 싣는다.
    - 문서 패널은 srcdoc sandbox 안에서 그린다.
    - 상대 이미지는 data URL로 넣는다.
    - 없는 문서는 "Couldn't find this document"로 둔다.
    - viewer에는 Find in document 버튼이 없다(브라우저 찾기).
    - `TestExportOutputIsPinned`를 갱신한다.
    - Verify: `go test ./...` (`assemble_export_test.go`, `viewer/`) · `node app/scripts/viewerInspect.mjs --check`

## 2단계 확인과 마무리

21. `/runtime-test`
    - 앱: mermaid, ⌘F 규칙, unseen 점, Mark all as read
    - export 파일을 오프라인 브라우저로 연다. 열 명령은 command undecided — needs user confirmation.
    - `/control-eval`: `doan_mark_read`가 바뀌었다면 해당 시나리오를 돌린다.
    - Verify: probe exit 0, 스크린샷, real-state 결과
22. 마무리 문서
    - PRODUCT와 ARCHITECTURE의 2단계 부분: mermaid, 찾기, unseen, export viewer
    - draft를 `03-canvas/`로 옮긴다. export viewer frame이 따로 있으면 `06-prototype-export/`로 옮긴다. 옮기기 전에 id와 frame 목록을 기록해 둔다.
    - BACKLOG에 한계를 적는다.
    - `docs/features/canvas-docs/`를 지운다.
    - Verify: `doan ls --json --repo .`와 `doan check --json --repo .`의 id·frame이 기록과 같다. `test ! -d docs/features/canvas-docs`. `node .agents/skills/verify/scripts/verify.mjs --eval`
