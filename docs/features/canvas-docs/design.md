# canvas-docs — 설계

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 묶는 방식 | 캔버스 `<head>`의 `<meta name="doan:doc">`. 적힌 순서가 탭 순서 |
| 에이전트의 탭 인식 | 보낼 때 보던 문서를 맥락에 넣고, `active`와 앱 제어 조회도 탭을 알린다. 문서 안의 부분 chip은 범위 밖 |
| 렌더 범위 | GFM에 Mermaid까지. raw HTML은 글자로 보인다 |
| export | 이번에 포함 |
| 탭 구조 | 사용자 제안. 첫 탭은 늘 HTML 캔버스, 문서는 둘째 탭부터 |
| 문서 작성 방법 | 에이전트가 `.md` 파일과 `doan:doc` meta를 직접 쓴다. CLI 쓰기 명령은 두지 않는다(캔버스와 같은 방식이고, 실수는 `doan check`가 잡는다) |

## 범위 게이트

PRODUCT §3 Out of scope 2(Enforcing a canvas format)는 Doan이 읽는 최소 속성만 규약으로 둔다. 이 기능은 선택 속성 하나(`doan:doc` meta)를 더할 뿐이고, 에이전트가 넣은 곳에서만 계약이 된다. 같은 Out of scope 2가 이미 선택 속성 셋(prototype mark, `data-doan-goto` 등)을 그렇게 다룬다. 그래서 Out of scope를 건드리지 않는다고 판단했다. 마지막 문서 task에서 Out of scope 2의 선택 속성 목록에 `doan:doc`을 더한다. Out of scope 7(앱은 내용을 쓰지 않는다)도 지킨다. 앱은 문서를 읽기만 한다.

## 리뷰에서 정한 것 (feature-review, 사용자 결정 포함)

이 절이 아래 본문과 다르면 이 절을 따른다.

- **export(사용자 결정)**: export는 Go `cli/internal/export/`가 앱 없이 만든다. 앱의 Export도 CLI를 부른다. 앱과 같은 번들 renderer(markdown, mermaid)를 export 파일에 싣고, 문서는 캔버스처럼 sandbox srcdoc iframe 안에서 그린다. 그래서 `doan export`는 지금처럼 앱 없이 돈다. 상대 이미지는 Go가 data URL로 넣는다. offscreen render로 SVG를 만드는 안은 버린다(`--webp`는 frame과 element만 그린다). viewer는 버전 없이 `TestExportOutputIsPinned`가 고정하므로 그 고정값을 갱신한다. 파일 크기가 커지는 것은 한계로 둔다.
- **선택(사용자 결정)**: 문서 탭에서도 보드 선택은 유지된다. `active`는 선택과 `view`를 함께 돌려주고, guide는 `view`가 문서이면 "이거"를 문서로 읽게 한다.
- **⌘F(사용자 결정, 패널 결정으로 바뀜)**: 마지막으로 만진 영역(문서 패널 또는 보드)을 찾는다. 문서 검색은 패널 머리의 Find in document 버튼으로도 연다. 찾기는 문서 iframe 안에서 한다(PoC: CSS Custom Highlight).
- **문서 목록의 출처**: 앱은 `ls`의 `docs`를 쓴다. TS `resolveDoc`은 두지 않는다. 서버는 기존 `inScope`와 realpath로 요청마다 다시 검증한다.
- **링크**: 새 통로를 만든다. 지금 있는 "기존 링크 처리 경로"는 없다. 메인 창은 `setWindowOpenHandler`로 창 열기를 막고, `data-doan-goto`는 prototype에서만 쓴다.
  - 문서 페이지는 클릭을 main에 알린다. main은 그 frame의 committed URL이 이 문서 페이지인지 확인한다.
  - 외부 href는 main이 그 `.md`에서 직접 뽑은 링크 목록에 있을 때만 브라우저로 연다. 캔버스가 같은 메시지를 위조해도 아무것도 열리지 않는다(postmortem 2026-12-07 layout message).
  - 지원하는 링크: `#heading`(같은 문서 안), 같은 캔버스에 묶인 다른 문서(그 탭), `other.html`·`other.html#frame`(그 캔버스, 그 frame), `http(s)`(브라우저). `javascript:`, `file:`, `data:`와 그 밖의 링크는 거절한다.
  - `viewing`과 `view`는 iframe 메시지가 아니라 renderer의 탭 상태로 만든다.
- **socket 버전**: 버전 하나가 명령 하나를 맡는다(지금 `open` v4, `active` v14).
  - `active`는 새 버전 → v14 → v1 순으로 fallback한다(2 s 안).
  - `open`은 `--doc`일 때만 새 버전을 쓴다. 이전 앱이면 `app_protocol_mismatch`와 버전 안내를 낸다. `--doc`이 없으면 v4를 그대로 쓴다.
  - conversation token 허용 목록에 새 버전을 더한다.
  - `{view}`만 있는 reply와 root가 다를 때의 답을 정한다.
  - `ls`·`active`의 `result`에는 schema가 없다(§11 예외). 모양은 §12와 Go 통합 테스트가 고정한다.
- **deep link**: 문법에 `doc` 파라미터를 더한다. `open-link/cases.json`과 보안 경계 문구도 함께 고친다.
- **문서 페이지 서빙**:
  - CSP: `default-src 'none'`, script는 번들 경로만, img는 같은 folder key와 `data:`만 허용한다.
  - 원문 크기 상한은 `/tdd`에서 정한다. 응답 기록(`onResponse`, new·changed 점)에서 문서 페이지를 뺀다. 번들 경로는 hex folder key와 겹치지 않는 예약 segment에 둔다.
  - 문서 iframe은 보드 iframe·controller와 분리한다. 탭을 바꿔도 보드는 살아 있다(postmortem 2026-10-22 dead board).
  - mermaid는 IIFE 단일 파일인지, 동적 chunk import가 opaque origin에서 되는지를 PoC로 확인한다.
  - 새 패키지는 `--save-exact`로 넣고 NOTICE를 갱신한다.
- **감시 분류**: 지금은 캔버스 디렉터리 안의 `.md`가 바뀌면 `bumpServed`가 열린 캔버스를 모두 reload한다(`designChange.ts`). 묶인 문서의 변경은 그 문서 탭만 다시 그리게 분류하고, 문서 페이지가 원문을 다시 받아 제자리에서 그린다. handshake 뒤 명령을 다시 보내는 것은 postmortem 2026-12-07(srcdoc)을 따른다.
- **`doan check <doc>.md`**: 지금은 usage_error다(`check.go`). `.md` 경로를 받아, 그 문서를 묶은 캔버스만 결과에 낸다. 어디에도 묶이지 않은 문서를 넘기면 경고 없이 빈 결과다. guide 규칙 E의 경로 목록과 turn prompt의 check 줄도 바뀌므로 `/control-eval` 대상이다.
- **`viewing`**: turn prompt의 `context` 안에 둔다. 그래야 untrusted 문장의 대상이 된다. 제목은 길이와 제어 문자를 제한한다. 큐와 예약 전송은 Send 시점의 탭으로 고정한다. composer tray에 "Viewing <title>" 줄을 두고, 보낸 메시지에도 남긴다.
- **보드를 움직이는 진입점**: frame이나 element를 대상으로 하는 이동은 캔버스 탭으로 바꾼 뒤 움직인다. 대상은 `open --frame`, chip Locate, reply chip, Quick Open frame, Following, 앱 제어의 `doan_change_view`·`doan_change_selection`·`doan_capture_area`·`doan_locate`·`doan_inspect`다. 대상이 없는 `doan open`과 handoff는 기억한 탭을 연다. 화면 조회는 `doan_get_view`가 `view`를 돌려준다.
- **문서 탭의 보드 도구**:
  - Picker와 ⌘L은 "캔버스가 보일 때만" 규칙대로 이유를 보이며 비활성이 된다.
  - Capture area는 숨긴다.
  - ⌘=, ⌘−, ⌘0, ⌘1, ⇧2는 비활성이다. ⌘R은 문서를 다시 읽는다.
  - frame drawer와 zoom은 레이아웃이 밀리지 않게 비활성으로 둔다(draft에서 확정).
  - Hide UI는 그대로다.
- **탭 키보드**: ⌃Tab/⌃⇧Tab, APG tabs(tablist 하나만 Tab stop, ←/→). ⌘숫자는 쓰지 않는다. tabpanel은 탭으로 이름을 받고, 문서 iframe의 `title`은 문서 제목이다. 포커스가 iframe 안에 있을 때 Esc의 순서는 draft에서 정한다.
- **탭 기억**: root와 캔버스 경로로 기억한다(postmortem 2026-11-01). 사라진 문서는 캔버스 탭으로 돌아간다. 순서가 바뀌면 path로 선택을 유지한다. 문서가 meta에서 빠지면 캔버스 탭으로 돌아가고 toast로 알린다. 없거나 범위 밖인 문서의 탭에는 미리 alert 표시와 설명을 붙인다.
- **문서 탭을 보는 동안 캔버스가 바뀌면**: 캔버스 탭으로 돌아왔을 때 바뀐 캔버스가 정상 높이로 보인다(postmortem 2026-10-26 off-screen reload).
- **guide**: 기존 `docs/` 파일은 `.doan/` 아래로 옮기라고 안내한다. serve는 넓히지 않는다. 캔버스를 옮길 때는 문서도 함께 옮기고 `doan:doc` 상대 경로를 고치라고 안내한다. linked source의 serve 경로 안 문서는 범위 안이다. body나 `<template>` 안의 `doan:doc`은 무시한다(head만 읽는다).
- **스킬**: 문서 사용법은 `cli/internal/cli/skill.md`에 넣는다. skill stub은 discovery 전용이라 바꾸지 않는다.
- **범위 밖 추가**: prototype export의 문서. 한계: 제목이 같은 문서는 tooltip의 path로 구분한다. viewer는 탭을 URL hash에 남기지 않는다. JavaScript 없이 여는 viewer(Quick Look)에서는 문서를 볼 수 없다.

## 앱 제어(사용자 결정 반영, 새 도구 없이 기존 도구 확장)

- `doan_change_panels`: 문서 패널을 열고 닫고, 보일 문서(`doan:doc` 경로)를 고른다. 묶이지 않은 문서는 거절한다.
- `doan_get_view`: 문서 패널의 열림과 보이는 문서(경로, 제목)를 돌려준다. `doan active`의 `view`와 같다.
- `doan_list_canvases`: 캔버스마다 묶인 문서 목록(경로, 제목, 존재 여부)을 준다. `ls`의 `docs`와 같다.
- `doan_mark_read`: 문서 unseen도 읽음으로 한다(2단계).
- `doan_set_hidden_ui`: Hide UI 규칙대로 문서 패널도 접고 되돌린다.
- 문서 내용은 도구로 주지 않는다. 레포 안의 `.md`이므로 에이전트가 파일을 직접 읽는다.
- 도구 설명이 바뀌므로 해당 `/control-eval` 시나리오를 돌린다.

## 영향 받는 구성 요소

### 규약 (ARCHITECTURE §1 'Conventions')
- `<meta name="doan:doc" content="<path>" data-doan-title="<title>">`: 선택 속성이고 여러 개를 둘 수 있다. 경로는 캔버스 파일 기준 상대 경로다.
- 절대 경로, `..`로 서빙 루트 밖으로 나가는 경로, 빈 값은 거절한다. 서빙 범위 판정은 기존 `repo` scope 규칙(`cli/internal/repo/scope.go`, `app/src/main/serve/path.ts`)을 그대로 쓴다. withheld 이름(`.git`, `.env*`, Windows 별칭)도 같다.

### CLI (Go)
- **파서**: canvas 메타 읽기에 `doan:doc`을 더한다. 기존 head meta 파서(`doan:canvas`, `doan:width`) 옆에 둔다.
- **`doan ls --json`**: canvas 항목에 `docs: [{ path, title, exists }]`를 더한다.
  - `path`는 레포 기준 경로다.
  - `title`은 `data-doan-title`, 없으면 문서의 첫 `#` 제목, 없으면 파일 이름이다.
  - `.md`는 canvas 목록에 넣지 않는다.
- **`doan check` 규칙**: 레벨은 모두 error다(문서는 선택 사항이지만 묶었다면 맞아야 한다).
  - `doc_not_found`
  - `doc_outside_scope`
  - `doc_not_markdown`
  - `duplicate_doc`(같은 canvas 안의 중복)
  - 문서 파일을 고친 경로만 넘긴 경우, 그 문서를 묶은 canvas만 결과에 낸다. 기존 "paths affect canvases" 규칙과 같다.
- **`doan open <canvas> --doc <path>`**: 앱에 그 문서 탭을 열라고 보낸다. 묶이지 않은 문서는 CLI에서 거절한다(`--frame`과 같은 방식). `--doc`과 `--frame`은 함께 쓸 수 없다.
- **`doan active`**: 선택과 함께 `view: { tab: "canvas" } | { tab: "doc", path, title }`를 돌려준다.
- **guide와 skill stub**: 문서를 쓰고 묶는 방법을 설명한다.
  - 권장 위치는 캔버스 옆의 `<canvas-stem>.<name>.md`다.
  - mermaid는 ```` ```mermaid ```` 블록으로 쓴다.
  - raw HTML은 렌더링되지 않는다.
  - 구현하는 쪽은 `doan:doc`을 따라 읽는다.
  - 사람이 문서 탭을 보며 말하면 맥락에 그 문서가 온다.

### 형식 (ARCHITECTURE §11 'Shared formats')
- **app socket 메시지**:
  - open 요청에 `doc`이 생긴다.
  - active 응답에 `view`가 생긴다.
  - 두 메시지는 `schema/app-socket.v<N>.schema.json`의 다음 버전(v15)으로 올린다. TS와 Go가 같은 fixture(`schema/fixtures/`)를 읽는다. 이전 CLI와 새 앱, 새 CLI와 이전 앱의 동작은 기존 버전 협상 규칙을 따른다.
- **CLI 응답**: `ls`의 `docs`, `active`의 `view`는 필드를 추가하는 것이다. CLI envelope `v`는 그대로다. `ls`·`active`의 응답 모양이 schema에 정의돼 있으면 그 schema를 함께 갱신한다(구현 때 확인).
- **export 파일**: 내보낸 HTML 안의 viewer 데이터에 문서 탭이 더해진다. export 형식에 버전이 있으면 올린다(구현 때 `app/src/main/export*`·viewer 코드로 확인).

### app — main
- **문서 서빙**: 문서는 캔버스처럼 sandbox iframe 안에서 렌더링한다.
  - 로컬 서버가 문서 요청에 HTML 페이지 하나를 돌려준다. 문서 경로는 같은 scope와 token으로 확인하고, 응답 주소는 예를 들어 `/t/<token>/<folder key>/…/<doc>.md?doan-doc` 같은 형태다(구체 경로는 `/tdd`에서 정한다).
  - 이 페이지는 앱에 번들된 renderer script와 문서 원문을 싣는다. 번들된 script는 앱 리소스에서 서빙하고, CDN은 쓰지 않는다.
  - 마크다운 → HTML 변환은 그 페이지 안에서 한다. raw HTML은 escape한다. mermaid는 같은 sandbox 안에서 그리고, `securityLevel: "strict"`로 둔다.
  - 이미지와 링크는 문서 기준 상대 경로로 같은 서버에서 받는다. 범위 밖은 기존 서버가 404를 돌려준다.
  - 다른 방법은 renderer(React)에서 `react-markdown`으로 그리는 것이다. 하지만 그러면 mermaid와 문서 이미지가 앱 UI의 origin에서 돈다. 그래서 캔버스와 같은 sandbox 경계를 고른다(ARCHITECTURE §3 'Canvas rendering').
- **링크**: 문서 안 링크 클릭은 iframe에서 직접 navigate하지 않는다. 기존 canvas의 링크 처리 경로(`data-doan-goto`, 외부 링크를 브라우저로 여는 경로)와 같은 방식으로 main에 요청을 보내고, main이 판단한다(같은 캔버스 문서 탭, 다른 캔버스, 외부 링크, 거절).
- **파일 감시**: 열린 문서 파일을 기존 watch에 더한다. 바뀌면 그 탭을 다시 렌더링하고, 스크롤 위치는 페이지가 보존한다.
- **turn prompt**: 문서 탭에서 보낸 메시지의 context에 `viewing: { doc: { path, title } }`를 넣는다. 이 값은 untrusted context로 표시하는 기존 필드 옆에 둔다(`conversation/prompt.ts` `turnPrompt`의 scope). 캔버스 탭에서 보낸 메시지에는 넣지 않는다.
- **앱 제어**: 위 '앱 제어' 절을 따른다.
- **export**: canvas export 파이프라인이 묶인 문서를 읽어 HTML로 렌더링하고 viewer 데이터에 넣는다.
  - 상대 경로 이미지는 기존 export처럼 data URL로 inline한다.
  - mermaid: export 파일에서 script를 돌리지 않으려면, export 때 다이어그램을 SVG로 그려 넣는다. 앱의 offscreen render(`doan export --webp`가 쓰는 경로)로 그린다.
  - 없는 문서는 "not found" 탭으로 넣는다.

### app — renderer
- **캔버스 헤더**: 문서가 있을 때만 탭 줄이 생긴다. 첫 탭은 "Canvas"(또는 canvas 제목, draft에서 정한다)이고 그 뒤로 문서 제목이 온다.
  - 넘치면 가로 스크롤이나 overflow 메뉴로 처리한다(draft에서 정한다).
  - 키보드: 탭 사이 ←/→(APG tabs), Enter/Space로 고른다.
- **문서 탭에서 보드 전용 도구**: zoom, frame 목록, 선택, inspector, 측정, Capture area, 보드 Find를 숨기거나 비활성으로 둔다. 무엇을 숨길지는 draft에서 정한다.
- **탭 기억**: 이 실행 동안 canvas별로 기억한다. 저장하지 않는다.
- **오류 상태**: 문서가 없거나, 읽을 수 없거나, 범위 밖이거나, 렌더가 실패하면 탭 본문에 이유와 다음 행동을 보인다(clarify preset).

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. (Go) `parseDocMetas(head)`: `doan:doc` 목록(순서, title, 잘못된 값)을 만든다.
2. (Go) `resolveDoc(canvasPath, docRef, scope)`: 레포 기준 경로를 만들거나 `doc_outside_scope`·`doc_not_markdown`을 돌려준다. TS 쪽 같은 함수와 공유 fixture로 같은 결과를 내는지 확인한다.
3. (Go) `docTitle(meta, markdown, filename)`: 탭 이름을 정한다.
4. (Go) check 규칙 넷.
5. (TS) `docTabs(canvasDocs, current)`: 탭 목록, 선택된 탭, 기억된 탭이 사라졌을 때의 대체 탭.
6. (TS) `docLinkTarget(href, docPath, canvasDocs)`: `doc-tab` / `canvas` / `external` / `refused`.
7. (TS) `turnPrompt`의 `viewing` 필드: 있을 때와 없을 때.
8. (TS) markdown → HTML(sandbox 페이지 안): raw HTML escape, 상대 이미지 경로 재작성, mermaid 블록 표시. export에서도 같은 함수를 쓴다.
9. (TS) export의 문서 탭 데이터를 만드는 부분(없는 문서 포함).

## 형식 변경 요약

- app socket schema v14 → v15(open `doc`, active `view`). 공유 fixture를 추가한다.
- CLI 응답 필드를 추가한다(`ls` `docs`, `active` `view`). envelope `v`는 그대로다.
- 캔버스 규약 선택 meta 하나와 check 규칙 넷.
- export viewer 데이터: 문서 탭.

## 결정 영향

- **서빙 범위와 sandbox iframe(§3)**: 범위를 넓히지 않는다. 문서는 범위 안의 `.md`만 쓰고 sandbox 안에서 렌더링한다. 새로 생기는 것은 앱이 번들한 renderer·mermaid script를 같은 서버에서 서빙하는 경로뿐이다. 이 경로는 token 아래에 두고 앱 리소스만 돌려준다.
- **Out of scope 2·7**: 위 '범위 게이트'를 따른다.
- **agent-eval과 control-eval**: guide, skill stub, CLI 출력, `doan check` 규칙이 바뀐다. 그래서 영향받는 `/agent-eval` 시나리오와 새 시나리오(문서를 쓰고 묶기, 구현 쪽이 문서를 찾아 읽기)를 돌린다. 앱 제어 tool 설명이 바뀌면 `/control-eval`도 해당 시나리오만 돌린다.

## 관련 postmortem

- 2026-10-31 "A linked default directory served its unconfigured target", 2026-10-26 "Sparse copy scopes bypassed main validation": 문서 경로도 같은 scope 판정을 지나야 하고, main에서 다시 검증한다.
- 2026-10-21 "An HTML parser fed from memory can still fail, and dropping the error looks like a missing meta": `doan:doc` 파싱 오류를 "문서 없음"으로 삼키지 않는다.
- 2026-10-22 "A served directory wiped and rebuilt silently stopped live reload": 문서 감시도 디렉터리 재생성 뒤에 이어진다.
- 2026-12-08 "Letting served files revalidate also wrote them to disk under the run's token URLs": 문서 페이지의 캐시 헤더는 `.html`처럼 `no-store`로 둔다.
- 2026-12-07 "check kept CSS escapes in an unquoted url() that export decodes": export와 check가 경로를 같은 규칙으로 읽는다.

## PoC 결과와 결정

PoC 기록은 `.scratch/canvas-docs/poc-sandbox/RESULTS.md`와 `poc-export/RESULTS.md`에 있다.

- **통과**: 표, 체크리스트, 코드, 각주, 상대 이미지, mermaid가 그려진다. 문법이 틀린 mermaid는 그 블록 자리에 원문과 이유를 보인다. `<script>`와 `onerror`는 글자로 남는다. sandbox(opaque origin)에서 ESM chunk import가 된다(`Access-Control-Allow-Origin: null`).
- **기준 초과**: 단일 IIFE 번들은 3,663,243 B(gzip 1,024,113 B)이고, 캐시 없는 첫 렌더가 509–568 ms다. 앱은 실행할 때 HTTP 캐시를 지우므로 실행마다 첫 문서가 이 경우다.
- **번들(사용자 결정)**:
  - 앱은 나눈 ESM 번들을 쓴다. 진입 파일은 186,683 B다. flowchart 문서 하나면 요청 32개, 966 KB를 받고, 첫 렌더는 357–421 ms다.
  - export는 단일 IIFE를 쓴다. 빌드 결과물이 둘이 된다.
- **export 크기(사용자 결정)**: 문서가 묶인 캔버스만 renderer를 싣는다. mermaid는 문서에 mermaid 블록이 있을 때만 싣는다. 문서가 없는 캔버스의 export는 지금과 같다. 문서 iframe 하나를 다시 쓰고, 문서마다 번들을 넣지 않는다. 전체를 실으면 PoC에서 4,313,283 B였다.
- **CSP 수정**:
  - mermaid는 `style-src 'unsafe-inline'`(`style-src-elem`, `style-src-attr` 모두)이 꼭 필요하다. 없으면 위반이 99건 나고 도형이 검게 칠해진다.
  - `unsafe-eval`은 필요 없다.
  - `.md`를 받으려면 `connect-src`(같은 folder key 경로)가 필요하다.
  - export srcdoc의 script는 sha256 해시로만 허용한다.
- **⌘F**: `webContents.findInPage`는 cross-origin iframe 안까지 찾지만 앱 UI와 다른 frame도 함께 뒤진다. 그래서 postMessage로 iframe 안에서 찾는다(CSS Custom Highlight API). Electron, Chromium, Chrome, WebKit에서 4건을 찾았다.
- **미확인**: Firefox(설치되어 있지 않아 받지 않았다), 실제 Safari(WebKit 27.2로만 확인), 브라우저 자체의 ⌘F 막대.

## 디자인 draft

`/design-draft canvas-docs`로 그린다. 파일은 `.doan/canvases/00-upcoming/canvas-docs.html`(canvas id `canvas-docs`)이고, 구현 뒤 `03-canvas/`로 옮긴다. frame은 다음과 같다.
- **문서 패널(사용자 결정, 헤더 탭 안들은 모두 버림)**: 문서는 보드 왼쪽(사이드바와 보드 사이)의 패널에서 본다. 캔버스는 늘 보이고, 문서와 나란히 본다.
  - 패널은 열고 닫을 수 있다. 문서가 묶인 캔버스에서만 여는 컨트롤이 생기고, 문서가 없으면 지금 화면과 같다.
  - 패널 머리는 대화 패널 머리와 같은 제목 메뉴(서랍)다(사용자 결정, 탭 대신). 제목은 보고 있는 문서 이름이고, 누르면 묶인 문서 목록이 `doan:doc` 순서로 열린다. 보고 있는 문서는 눌린 행이고, 없거나 범위 밖인 문서는 표시가 붙는다. 머리 끝에 패널을 접는 버튼이 있다. 대화 패널 제목 버튼과 구분하려고 문서 제목 버튼에만 앞에 파일 아이콘(FileText 16px)을 둔다. 대화 패널은 출시된 그대로다.
  - 문서 unseen 표시(사용자 결정): 캔버스의 new·changed 점 규칙(`canvasSeen.ts`, ARCHITECTURE §7 'Verdicts')을 문서에도 쓴다. 문서가 패널에 보이면 본 것으로 친다. git 작업 신호가 있으면 new로 치지 않는다. Mark all as read는 문서도 읽음으로 한다. 표시는 단계마다 올라간다.
    - 패널 제목 메뉴: 바뀐 문서의 행에 점
    - 패널 제목(열려 있을 때) 또는 Show documents 버튼(닫혀 있을 때): 보이지 않는 문서 중 하나라도 바뀌었으면 점
    - 사이드바 캔버스 행: 캔버스의 changed 점과 같은 점, 설명 문구로 문서 변경을 구분하고, 접힌 폴더·그룹·프로젝트로는 지금 규칙대로 올라간다
  - 폭은 끌어서 조절하고, 이 실행 동안 기억한다. 패널은 사이드바와 보드 사이의 열이다.
  - 좁은 창(사용자 결정): 따로 규칙을 두지 않는다. 보드 위에 띄우기, 다른 열 자동 양보 같은 규칙은 없다. 패널을 다 열어 보드가 좁아지면 사람이 패널을 닫는다. 패널은 다른 열처럼 최소 폭만 지킨다.
  - 캔버스 헤더는 지금 그대로다. 보드 전용 도구도 그대로 쓸 수 있다. 문서를 보면서 frame을 고르고 chip을 만들 수 있다.
  - 이 결정으로 바뀌는 것: '문서 탭에서 보드 도구 비활성', '탭 전환 시 보드 유지' 같은 탭 전제 규칙은 더 이상 필요 없다. ⌘F는 마지막으로 만진 영역(클릭, 스크롤, 키 입력)을 찾는다. 문서 패널을 마지막으로 만졌으면 문서를, 아니면 보드를 찾는다. 찾기 막대는 찾는 영역 안에 뜨고(문서는 패널 위쪽, 보드는 지금 자리) 문구로 대상을 구분한다. 패널 머리의 접기 버튼 왼쪽에 Find in document 아이콘 버튼도 둔다(사용자 결정). `viewing`은 "패널이 열려 있고 그 탭의 문서가 보일 때"로 바뀐다. `doan open --doc`은 패널을 열고 그 탭을 고른다.
- **문서 탭 본문**: 표, 체크리스트, 코드, mermaid, 이미지, 긴 문서
- **보드 도구**: 문서 탭에서 숨기거나 비활성
- **오류 탭**: 없음, 범위 밖, 렌더 실패
- **export viewer**: 문서 탭
