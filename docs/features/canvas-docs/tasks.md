# canvas-docs — tasks

한 feature를 두 단계로 나눠 진행한다. `/orchestrate` 한 번이 두 단계를 모두 맡고 `feat/canvas-docs` PR 하나를 낸다. 1단계 batch를 통합하고 확인(14–16)한 뒤 2단계를 시작한다.
- 1단계는 문서 패널, GFM 렌더, 링크, 보던 문서 맥락, CLI와 앱 제어, guide와 eval이다.
- 2단계는 mermaid, export, 문서 안 찾기, unseen 표시다.

draft `.doan/canvases/00-upcoming/canvas-docs.html`이 UI 기준이다.

## 0 — 시작 전

1. draft를 확정한다.
   - 완료: 수정 목록을 반영했고(`57fd58820`) 독립 리뷰를 통과했다. 사용자가 확정했다(`673a0469e`).
   - Verify: design.md에 확정 기록(커밋 해시)이 있다. `doan check --json .doan/canvases/00-upcoming/canvas-docs.html`의 errors가 0이다.

# 1단계 — 문서 패널과 맥락

## 커밋 1-1: 공유 fixture·schema (`test:` 뒤 `feat(schema):`)

2. 경로 해석 fixture `schema/fixtures/doc-ref/cases.json`을 만든다. meta 값과 markdown href(percent-encoding)를 함께 넣고, 경우마다 기대값(레포 기준 경로 또는 `problem`)을 적는다.
   - 경로 형태: 빈 값, 절대 경로, `..`, `%2e`, URL, `\`가 든 값
   - 확장자와 이름: `.MD`, `.env.md`, `.git/`, Windows 별칭
   - 위치: `.doan/assets/`, config serve 경로, 범위 밖 symlink, linked source
   - 중복: `./a.md`와 `a.md`, 대소문자만 다른 두 값(디스크 철자)
   - Verify: `go test ./...` · `npm --prefix app test` · `GOOS=windows GOARCH=amd64 go vet ./...`
3. app socket schema를 올린다.
   - `app-socket.v15.schema.json`: active 응답의 `doc`. `app-socket.v16.schema.json`: open 요청의 `doc`.
   - fixture `schema/fixtures/app-socket-v15/`, `app-socket-v16/`:
     - valid: 캔버스 옆 문서, `.doan/assets/`·config 경로 문서, `*-windows*` 경우, `doc: null`
     - invalid: `..`, 절대 경로, `\`, `.html`, 빈 값, v14로 온 `doc`
   - "모르는 버전" 값으로 v15를 쓰는 테스트(`app/src/main/runtime.test.ts:351`, `runtime.prototype.test.ts`, `runtime.remove.test.ts`)를 비어 있는 번호로 옮긴다.
   - Verify: `go test ./...` · `npm --prefix app test` · `GOOS=windows GOARCH=amd64 go vet ./...` (TS와 Go가 같은 fixture를 읽는다)

## 커밋 1-2: 순수 함수 (`test:` 뒤 `feat:`)

4. Go `parseDocMetas`, `resolveDoc`(`repo.Resolver.Resolve` 위), `docTitle`
   - head만 읽고, body·`<template>` 안의 meta는 따로 보고한다.
   - 엣지: head 없는 파일, 빈 캔버스, `doan:width` 없는 캔버스, 같은 id 두 파일(`duplicate_canvas_id`)과 함께 있을 때, `content` 없음, 같은 meta 반복, 아주 많은 `doan:doc`(상한은 여기서 정한다).
   - 제목: `data-doan-title`, 없으면 파일 이름. 길이와 제어 문자 제한.
   - Verify: `go test ./...` · `GOOS=windows GOARCH=amd64 go vet ./...`
5. Go check 규칙 `doc_not_found`, `doc_not_served`, `doc_not_markdown`, `doc_unreadable`, `duplicate_doc`과 body meta 안내
   - 파싱 오류를 "없음"으로 삼키지 않는다.
   - `doc_unreadable`의 크기 상한을 여기서 정하고, 앱이 같은 값을 쓴다.
   - `duplicate_doc`은 디스크 철자로 비교한다.
   - Verify: `go test ./...`
6. TS 순수 함수
   - 패널 폭: 기본 320, 최소 280, 최대는 보드 360과 창 폭 50% 가운데 작은 쪽, 더블클릭 복귀. inspector 양보 계산에 문서 패널 폭을 넣는다(`rightPanelSize.ts`).
   - `docSelection`: 기억한 문서, 없으면 첫 문서, 순서가 바뀌면 경로로 유지, 보던 문서가 빠지면 다음 문서, 모두 빠지면 닫힘.
   - `docLinkTarget`: `#heading`, 묶인 문서, `other.html`, `other.html#frame`, `http(s)`는 처리하고 `javascript:`, `file:`, `data:`, 그 밖은 거절한다. `doc-ref` fixture의 href 경우를 읽는다.
   - 링크 목록 추출: 240k자 조작 입력에서 선형 시간 테스트(postmortem 2026-11-30).
   - markdown → HTML: GFM, raw HTML escape, 상대 이미지, 체크리스트 읽기 전용.
   - `turnPrompt`의 `viewing`: context 안에 넣고 길이와 제어 문자를 제한한다. 패널이 접혀 있거나 prototype window면 넣지 않는다.
   - Verify: `npm --prefix app test`

## 커밋 1-3: CLI 셸 (`feat(cli):`)

7. CLI 명령
   - `doan ls`: `docs`(`path`, `title`, `problem`)를 더한다. `.md`가 캔버스로 잡히지 않는 것은 지금 동작이므로 회귀 테스트로 지킨다.
   - `doan check`: `.md` 경로를 받는다(`check_scope_test.go`).
   - `doan open --doc`: canvas 인자와 같은 경로 형태를 받고, 묶이지 않은 문서는 거절한다. `--frame`과 함께 쓸 수 있다. `--doc`일 때만 v16을 쓰고, 이전 앱이면 `app_protocol_mismatch`다.
   - `doan active`: `doc`을 더하고, v15 → v14 → v1 순서로 fallback한다. root가 다르면 `doc`을 뺀다.
   - 앱이 꺼져 있을 때: `open --doc`의 bootstrap → `not_ready` 재시도 → `busy`, `active`의 기존 동작.
   - Verify: `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...` (`open_test.go`, `active_test.go`, 가짜 socket 테스트)
8. `cli/internal/cli/skill.md`와 guide
   - 문서를 쓰고(`data-doan-title` 포함), 묶고, 읽는 법
   - 규칙 E의 경로 목록에 `.md`
   - `doc`이 있을 때 "이거"를 읽는 순서(chip과 선택이 먼저)
   - 캔버스와 함께 옮기기, `docs/` 파일을 `.doan/`로 옮기기
   - mermaid와 export 안내는 넣지 않는다(2단계).
   - 여유가 약 300 B뿐이므로 무엇을 줄이거나 `doan help`·check 메시지로 옮길지 여기서 정한다.
   - Verify: `go test ./...` (`skill_test.go` `TestSkillGuideMatchesCLIRules`, `TestSkillGuideFitsToolOutputCap`)

## 커밋 1-4: app 셸 (`feat:`)

9. 문서 페이지 서빙
   - 예약 segment 아래 번들 경로를 두고, 정한 이름 → bytes 표로 서빙한다.
   - 문서 원문은 문서 전용 경로로 보내고, 크기 상한(task 5와 같은 값)을 넘으면 거절한다.
   - CSP는 `default-src 'none'`, 번들 script, 같은 folder key의 img·`data:`, 같은 folder key 문서 경로의 `connect-src`만 허용한다.
   - `no-store`. `onResponse` 기록에서 문서 페이지와 원문 경로를 뺀다.
   - 범위 밖과 withheld 경로는 404다.
   - 아주 큰 문서, 바이너리, non-UTF-8 문서를 다룬다.
   - 새 패키지는 `--save-exact`로 넣고 NOTICE를 갱신한다. mermaid는 2단계에서 넣는다.
   - Verify: `npm --prefix app test` (`serve/server.test.ts`·`path.test.ts`) · `npm --prefix app run build`
10. 프레임 경계, 링크 통로, 감시
    - 프레임 경계:
      - 문서 페이지와 번들 경로가 `isCanvasFrame`에서 빠진다(canvasScript가 주입되지 않는다).
      - 캔버스가 시작한 이동이 문서 페이지·번들 경로로 가면 거절된다.
      - 문서 iframe `src`는 main이 만든 URL뿐이다.
      - 다른 frame이 보낸 메시지와 위조한 링크 요청은 거절된다(source와 committed URL을 함께 확인).
    - 통로: 링크 클릭, Esc(찾기 막대 → 보드로 포커스), 그리고 2단계가 쓸 마지막으로 만진 영역 신호.
    - 링크: main이 뽑은 링크 목록만 연다.
    - 감시:
      - `watch.ts`의 served target이 바뀐 이름을 싣는다.
      - 묶인 문서는 그 문서만 다시 그린다. 묶이지 않은 `.md` 변경은 캔버스를 reload하지 않고 목록과 점을 바꾸지 않는다.
      - 묶인 문서가 생기거나 지워지면 `ls`를 다시 읽는다.
      - 경우: assets·config 경로의 문서, 같은 문서를 묶은 캔버스 둘, 디렉터리를 지웠다 다시 만든 경우, 열린 동안 문서가 지워진 경우.
    - Verify: `npm --prefix app test`
11. 맥락과 앱 제어
    - turn prompt `viewing`: 큐와 예약 전송은 Send 시점의 상태를 쓴다. 사용자 메시지 기록에 저장하고 재개 뒤에도 표시한다.
    - socket v15·v16 dispatch. conversation token 허용 목록(`app/src/main/runtime.ts`)에 v15와 v16을 더하고, conversation token으로 보내는 케이스를 `runtime.test.ts`에 둔다.
    - 앱 제어(design.md '앱 제어'):
      - `doan_change_panels`: 문서 패널 열기·닫기와 문서 고르기. 캔버스를 열지 않고 창 순서와 포커스를 바꾸지 않는다.
      - `doan_get_view`: `panels.documents`·`documentsWidth`, `doc`
      - `doan_list_canvases`: `docs`
      - `doan_set_hidden_ui`: 문서 패널 포함
    - 패널을 펼치는 진입점(`open --doc`, `doan_change_panels`)은 Hide UI를 끝내고 열림을 저장한다. 에이전트가 문서를 더한 것으로는 펼치지 않는다.
    - Verify: `npm --prefix app test` · `npm --prefix app run typecheck`

## 커밋 1-5: UI (`feat:`)

12. draft대로 만든다.
    - 패널과 컨트롤:
      - Show documents 버튼(헤더 맨 앞, 문서가 있고 패널이 접혀 있을 때만)
      - 문서 패널: 제목 메뉴(start 정렬), 파일 아이콘, Hide documents, 핸들
      - ⇧⌘D(Windows Ctrl+Shift+D)와 포커스 규칙, Hide UI 연동, inspector 양보(문서 패널이 열려 있을 때의 이유 문구, `headerShowButtons.ts`)
    - 본문과 composer:
      - GFM 본문(14/20)
      - 상태와 경고: 없음, 범위 밖, 읽을 수 없음, `.md` 아님, 렌더 실패(Retry), 로딩, 바뀐 파일, meta에서 빠진 문서(toast와 다음 문서, 마지막이면 닫힘)
      - 경고 이유를 제목 버튼의 `aria-describedby`로 단다.
      - composer의 "Viewing" 줄과 보낸 메시지 표시
    - 2단계 요소는 그리지 않는다: mermaid, Find in document 버튼, unseen 점.
    - Verify: `npm --prefix app test` · `npm --prefix app run lint`
13. `/design-sync`로 draft의 1단계 범위와 맞춘다.
    - Verify: `/design-sync` 보고서

## 1단계 확인과 eval

14. `/runtime-test`
    - 격리: userData, 임시 `HOME`, 가짜 `SHELL`, `CLAUDE_CONFIG_DIR`·`CODEX_HOME` 덮어쓰기. real-state 확인을 함께 한다.
    - 앱에서 확인할 것:
      - 패널 열기·닫기·폭·⇧⌘D·Hide UI, 좁은 창에서 inspector 양보
      - 패널이 열린 채 보드 도구(선택, chip, 측정, Capture area, inspector)와 ⌘F·⌘R·zoom이 지금처럼 동작
      - 제목 메뉴, 링크(내부·다른 문서·다른 캔버스·외부·거절), 파일 변경 뒤 스크롤 유지, 오류 상태
      - 보던 문서가 meta에서 빠짐(toast와 다음 문서, 마지막이면 닫힘), 보던 중 문서 파일 삭제
      - 문서 없는 캔버스로 전환, 패널이 열린 채 캔버스 전환과 되돌아왔을 때 기억한 문서
      - 에이전트가 첫 문서를 묶었을 때 패널이 펼쳐지지 않음
      - 앱이 꺼진 상태의 `open --doc`, `active`의 `doc`, 앱 제어 `doan_change_panels`
      - 패널이 열린 상태로 보낸 메시지의 `viewing`과 재개 뒤 표시(fake runner 또는 가장 가벼운 모델)
    - Verify: probe exit 0, 스크린샷, real-state 결과
15. eval(package를 먼저 만든다)
    - `/agent-eval`: 새 시나리오 둘(문서를 쓰고 묶기, 구현하는 쪽이 문서를 찾아 읽기)과 영향받는 기존 시나리오
    - `/control-eval`: turn prompt와 tool 설명이 바뀐 시나리오
    - eval 시나리오와 fixture는 `test(eval):` 커밋으로 넣는다.
    - Verify: `node eval/run.ts --self-test` PASS, `node eval/control/run.ts --self-test` PASS, 새 시나리오 둘의 통과가 round 기록(`docs/usability-eval/`)에 있다.
16. 1단계 문서
    - PRODUCT:
      - §2 Users(리뷰어는 2단계)
      - §3 In scope 1, 3, 10과 Out of scope 2의 선택 속성에 `doan:doc`
      - §4 'Unit of review'
      - §5 item 2·3·6(문서 패널, composer 줄), CLI 항목
    - ARCHITECTURE:
      - §1 규약과 check 표
      - §3 문서 페이지, 번들 경로, CSP, 캐시, 프레임 경계
      - §4 socket 버전(Dispatch 목록, 'App-socket credentials' 목록)과 fallback
      - §6 skill.md의 문서 안내
      - §7 링크 통로, 감시 분류, 앱 제어, 대화 기록의 `viewing`
      - §11 v15·v16 schema, `app-socket-v15`·`app-socket-v16`·`doc-ref` fixture
      - §12 응답 모양
      - §14 새 eval 시나리오
    - `docs/design/canvas.md`에 패널 측정값을 적는다.
    - `docs/DIRECTORY.md`에 새 fixture 디렉터리와 renderer 번들 소스를 적는다.
    - `docs/BACKLOG.md`에 1단계 한계를 적는다.
    - 이 단계는 feature 디렉터리를 지우지 않는다. 2단계가 남았기 때문이다.
    - Verify: 위 목록의 절마다 바뀐 줄이 있는지 PR diff로 하나씩 확인한다. `node .agents/skills/verify/scripts/verify.mjs --eval`

# 2단계 — mermaid, export, 찾기, unseen

## 커밋 2-1: mermaid (`feat:`)

17. 앱은 나눈 ESM 번들로 mermaid를 싣는다(`securityLevel: "strict"`).
    - mermaid 블록 오류는 그 자리에 원문과 이유를 보인다.
    - CSP에 `style-src 'unsafe-inline'`을 더한다.
    - NOTICE를 갱신한다.
    - Verify: `npm --prefix app test` · `npm --prefix app run build`. PoC 수치보다 나빠지지 않는다: 진입 파일 186,683 B 이하, flowchart 문서의 캐시 없는 첫 렌더 421 ms 이하. 측정 명령은 command undecided — needs user confirmation.

## 커밋 2-2: 문서 안 찾기 (`feat:`)

18. 찾기
    - ⌘F는 마지막으로 만진 영역(클릭, 스크롤, 키 입력)을 찾는다. 신호는 task 10의 통로로 받는다.
    - 문서를 찾을 때는 iframe 안에서 CSS Custom Highlight로 찾는다. 문서가 다시 그려진 뒤에는 handshake 뒤 찾기 명령을 다시 보낸다(postmortem 2026-12-07 srcdoc).
    - 찾기 막대는 찾는 영역 안에 뜨고, 대상 이름을 단다. IME Esc와 Return은 `imeEcho.ts` 규칙을 따른다(postmortem 2026-12-06).
    - Find in document 버튼을 둔다(⌘F 표시 없음).
    - Verify: `npm --prefix app test`

## 커밋 2-3: unseen (`feat:`)

19. 문서 fingerprint와 판정
    - `/tdd` 전에 fingerprint의 출처를 정한다. `.md` 응답 기록은 쓰지 않는다(design.md '문서 패널').
    - `canvasSeen`의 판정을 문서에도 쓴다. 패널에 보이면 본 것으로 친다.
    - git 작업 신호가 있으면 new로 치지 않는다. 캔버스와 문서를 함께 옮기기만 해서는 점이 켜지지 않는다(regression).
    - fingerprint 계산은 선형 시간이다.
    - 점이 올라가는 순서: 메뉴 행, 패널 제목 또는 Show documents, 사이드바 캔버스 행("A document changed: <title>"), 접힌 상위 행
    - 점이 붙은 Show documents는 바뀐 문서 가운데 meta에서 앞선 것을 보인다.
    - Mark all as read와 `doan_mark_read`가 문서도 읽음으로 바꾼다.
    - Verify: `npm --prefix app test`

## 커밋 2-4: export (`feat(export):`)

20. Go export
    - IIFE 번들 생성 스크립트가 `cli/internal/export/viewer/` 아래에 파일을 만들고 commit한다. `--check`로 drift를 잡는다. 스크립트 이름과 명령은 command undecided — needs user confirmation이고, 정해지면 AGENTS.md Commands에 더한다. CLI 배포본 NOTICE를 갱신한다.
    - 문서가 묶인 캔버스만 renderer를 싣는다. mermaid는 mermaid 블록이 있을 때만 싣는다.
    - 문서 패널은 srcdoc sandbox 안에서 그린다. script는 sha256 해시 CSP로만 허용하고, 이 CSP meta는 문서 srcdoc 안에만 둔다.
    - 상대 이미지는 data URL로 넣는다. Go와 TS가 함께 읽는 이미지 참조 fixture를 둔다. 범위 밖 이미지는 check와 같은 규칙으로 거절한다.
    - 문서와 이미지도 source 크기 한도에 넣는다.
    - 링크: `#heading`과 묶인 문서는 viewer 안에서, 외부는 뽑은 목록에 있을 때만 새 탭으로, 그 밖은 동작하지 않는다.
    - raw HTML과 script가 실행되지 않는 테스트를 둔다.
    - viewer는 파일에 문서가 있으면 패널을 연 채 첫 문서를 보인다.
    - 없는 문서는 "Couldn't find this document"로 둔다.
    - viewer에는 Find in document 버튼이 없다(브라우저 찾기).
    - `TestExportOutputIsPinned`: 기존 digest는 그대로 두고 문서 캔버스 case를 더한다.
    - Verify: `go test ./...` (`assemble_export_test.go`, `output_test.go`, `viewer/`) · `node app/scripts/viewerInspect.mjs --check` · `GOOS=windows GOARCH=amd64 go vet ./...`
21. 2단계 guide
    - `skill.md`에 mermaid 블록 쓰는 법과 export에 문서가 들어간다는 것을 더한다.
    - Verify: `go test ./...` (`TestSkillGuideMatchesCLIRules`, `TestSkillGuideFitsToolOutputCap`), 영향받는 `/agent-eval` 시나리오

## 2단계 확인과 마무리

22. `/runtime-test`
    - 앱: mermaid, ⌘F 규칙(IME Esc는 foreground real-key run), unseen 점, Mark all as read
    - export 파일을 오프라인 브라우저로 열어 문서 패널, 링크, 브라우저 찾기를 본다. 여는 명령은 command undecided — needs user confirmation.
    - `/control-eval`: `doan_mark_read` 시나리오를 돌린다.
    - Verify: probe exit 0, 스크린샷, real-state 결과
23. 마무리 문서
    - PRODUCT와 ARCHITECTURE의 2단계 부분: mermaid, 찾기, unseen, export viewer(In scope 8, §2 리뷰어, §3 'Exported canvas and viewer'), IIFE 생성 경로
    - draft를 파일째 `03-canvas/`로 옮긴다. 옮기기 전에 id와 frame 목록을 기록해 둔다.
    - BACKLOG에 한계를 적는다.
    - `docs/features/canvas-docs/`를 지운다.
    - Verify: `doan ls --json`의 id·frame이 기록과 같고 `doan check --json`이 errors 0이다. `test ! -d docs/features/canvas-docs`. `node .agents/skills/verify/scripts/verify.mjs --eval`
