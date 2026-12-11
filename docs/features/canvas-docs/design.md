# canvas-docs — 설계

문서는 보드 왼쪽의 문서 패널에서 본다. 캔버스는 늘 보이고, 문서와 나란히 본다. 헤더 탭 모델은 버렸다. 이 문서와 spec, draft가 다르면 spec과 draft를 따른다.

## 결정 (사용자)

| 질문 | 결정 |
|---|---|
| 묶는 방식 | 캔버스 `<head>`의 `<meta name="doan:doc">`. 적힌 순서가 제목 메뉴의 순서 |
| 보는 곳 | 사이드바와 보드 사이의 문서 패널. 머리는 대화 패널과 같은 제목 메뉴(파일 아이콘). 헤더 탭은 쓰지 않는다 |
| 에이전트의 문서 인식 | 보낼 때 보던 문서를 맥락에 넣고, `active`와 앱 제어 조회도 그 문서를 알린다. 문서 안의 부분 chip은 범위 밖 |
| 렌더 범위 | GFM에 Mermaid까지(mermaid는 2단계). raw HTML은 글자로 보인다 |
| export | 포함(2단계) |
| 문서 작성 방법 | 에이전트가 `.md` 파일과 `doan:doc` meta를 직접 쓴다. CLI 쓰기 명령은 두지 않는다(캔버스와 같은 방식이고, 실수는 `doan check`가 잡는다) |
| 제목 | `data-doan-title`, 없으면 파일 이름. 문서 내용은 읽지 않는다 |
| 보일 문서 | 이 실행 동안 캔버스마다 마지막에 본 문서, 없으면 첫 문서 |
| 보던 문서가 빠짐 | toast로 알리고 다음 문서로. 마지막이면 패널을 닫는다. 열림 설정은 그대로 |
| 다른 열과의 관계 | 출시된 inspector 양보 규칙에 문서 패널 폭을 넣는다 |
| socket 버전 | active v15(`doc`), open v16(`doc`). 버전 하나가 명령 하나 |
| deep link | 문서 파라미터를 두지 않는다 |
| 읽을 수 없는 문서 | `doan check`도 `doc_unreadable` 오류로 잡는다 |
| export renderer | 생성한 단일 IIFE 파일을 commit하고 drift를 `--check`로 잡는다 |

## 범위 게이트

PRODUCT §3 Out of scope 2(Enforcing a canvas format)는 Doan이 읽는 최소 속성만 규약으로 둔다. 이 기능은 선택 속성 하나(`doan:doc` meta)를 더할 뿐이고, 에이전트가 넣은 곳에서만 계약이 된다. 같은 Out of scope 2가 이미 선택 속성 셋(prototype mark, `data-doan-goto` 등)을 그렇게 다룬다. 그래서 Out of scope를 건드리지 않는다고 판단했다. 마지막 문서 task에서 Out of scope 2의 선택 속성 목록에 `doan:doc`을 더한다. Out of scope 7(앱은 내용을 쓰지 않는다)도 지킨다. 앱은 문서를 읽기만 하고, 체크리스트도 누를 수 없다.

## 문서 패널

- 패널은 사이드바와 보드 사이의 열이다. 문서가 묶인 캔버스에서만 여는 컨트롤(Show documents, ⇧⌘D)이 생기고, 문서가 없으면 지금 화면과 같다.
- 폭: 기본 320, 최소 280(`PANEL_MIN`), 최대는 보드 360과 창 폭 50% 가운데 작은 쪽(`rightPanelSize.ts`와 같은 계산). 핸들은 출시된 `ResizeHandle`(edge "end")을 쓴다. 열림과 폭은 대화 패널처럼 이 기기에 모든 캔버스 공통으로 저장한다(`ui-state`).
- inspector 양보: 출시된 `inspectorBounds`·`canvasPanelsLayout` 계산의 reserved 폭에 문서 패널을 넣는다. 자리가 없으면 지금처럼 inspector가 빠지고 Show inspector가 이유와 함께 비활성이 된다. 문서 패널이 열려 있으면 이유는 "No room for the inspector. Widen the window, or narrow or hide the conversation or documents."이고, 그 밖에는 출시된 `NO_ROOM_FOR_INSPECTOR` 그대로다(`headerShowButtons.ts`). 대화 패널의 최대 폭도 같은 계산으로 줄어든다. 그 밖의 좁은 창 규칙(띄우기, 자동 양보)은 두지 않는다.
- 패널 머리: 대화 패널 머리와 같은 제목 메뉴다. 제목은 보고 있는 문서 이름이고, 앞에 FileText 16px 아이콘이 있다. 메뉴는 `doan:doc` 순서이고, 보고 있는 문서는 눌린 행이다. 문제가 있는 문서는 행과 제목에 경고 표시가 붙고, 이유는 제목 버튼의 `aria-describedby`로도 읽힌다. 왼쪽 패널이므로 메뉴는 start에 맞춘다(대화 패널은 end). 머리 끝에 Find in document(2단계)와 Hide documents가 있다.
- 보일 문서: 이 실행 동안 root와 캔버스 경로를 키로 마지막에 본 문서를 기억한다(postmortem 2026-11-01). 없으면 첫 문서다. 순서가 바뀌어도 경로로 유지한다. 보던 문서가 meta에서 빠지면 toast가 문서 이름을 알리고 다음 문서로 넘어간다. 남은 문서가 없으면 패널을 닫고, Show documents와 ⇧⌘D가 사라지고, 포커스는 보드로 간다. 열림 설정은 그대로다.
- 펼치기: 사람의 동작(Show documents, ⇧⌘D), `doan open --doc`, `doan_change_panels`만 패널을 펼친다. 에이전트가 문서를 더한 것으로는 펼치지 않는다(PRODUCT 대화 패널의 "never unfolds" 규칙과 같다). 펼치는 진입점은 Hide UI를 끝내고 열림을 저장한다.
- 키보드:
  - ⇧⌘D(Windows Ctrl+Shift+D)는 ⌘B처럼 포커스를 그대로 둔다. 닫을 때 포커스가 패널 안에 있었으면 Show documents로 옮긴다. 다른 단축키와 겹치지 않는다(`app/src/main/index.ts` 메뉴 확인).
  - 패널은 탭이 아니므로 ⌃Tab을 쓰지 않는다. 문서 전환은 제목 메뉴의 화살표 키로 한다.
  - 포커스가 문서 iframe 안에 있을 때 Esc는 찾기 막대를 먼저 닫고, 그다음 포커스를 보드로 보낸다. 이 키와 2단계의 "마지막으로 만진 영역" 신호(클릭·스크롤·키)는 문서 페이지가 아래 '프레임 경계'의 확인된 통로로 앱에 보낸다.
  - Tab이 iframe 밖으로 나가는 동작은 Chromium 기본 처리로 되는지 PoC로 먼저 본다. 안 되면 같은 통로로 보낸다.
- 보드: 캔버스 헤더와 보드 도구는 그대로다. 문서를 보면서 frame을 고르고 chip을 만들 수 있다. ⌘=, ⌘−, ⌘0, ⌘1, ⌘R은 지금처럼 보드만 다룬다. 문서 페이지는 pinch와 ⌘+휠로 확대되지 않는다. 보드를 움직이는 진입점(`open --frame`, chip Locate, Quick Open frame, 앱 제어 등)은 바뀌지 않는다.
- ⌘F: 1단계는 지금처럼 보드만 찾는다. 2단계는 마지막으로 만진 영역을 찾는다. 찾기 막대는 찾는 영역 안에 뜨고(문서는 패널 위쪽, 보드는 지금 자리) 이름("Find in document"·"Find in canvas")으로 대상을 구분한다. Find in document 버튼은 늘 문서를 찾고, ⌘F 표시를 달지 않는다.
- unseen(2단계): 캔버스의 new·changed 점 규칙(`canvasSeen.ts`, ARCHITECTURE §7 'Verdicts')을 문서에도 쓴다. 패널에 보이면 본 것이다. git 작업 신호가 있으면 new로 치지 않는다. 점은 메뉴 행 → 패널 제목(열림) 또는 Show documents(접힘) → 사이드바 캔버스 행("A document changed: <title>") → 접힌 상위 행으로 올라간다. Show documents의 이름과 tooltip은 출시된 Show conversation 패턴처럼 "Show documents, a document changed"이다. 점이 붙은 Show documents를 누르면 바뀐 문서 가운데 meta에서 앞선 것을 보인다. 캔버스와 문서를 함께 옮기기만 해서는 점이 켜지지 않는다(postmortem 2026-11-30). 문서 fingerprint의 출처는 2단계 `/tdd` 전에 정한다. `.md` 응답 기록은 캔버스가 `fetch`로 위조할 수 있으므로 쓰지 않는다.

## 앱 제어 (새 도구 없이 기존 도구 확장)

- `doan_change_panels`: 지금 보이는 캔버스의 문서 패널을 열고 닫고, 보일 문서(`ls`의 `docs.path`)를 고른다. 캔버스를 열지 않고(In scope 10: 캔버스 열기는 CLI 전용), 창 순서와 포커스를 바꾸지 않는다. 묶이지 않은 문서는 거절한다.
- `doan_get_view`: `panels`에 `documents`(열림)와 `documentsWidth`를 더하고, 보이는 문서 `doc: { path, title } | null`을 돌려준다. `doan active`의 `doc`과 같다. 도구 설명에서 'document'가 캔버스 HTML을 뜻하는 곳은 문구를 바꿔 혼동을 없앤다.
- `doan_list_canvases`: 캔버스마다 `ls`와 같은 `docs`를 준다.
- `doan_mark_read`: 문서 unseen도 읽음으로 한다(2단계).
- `doan_set_hidden_ui`: Hide UI 규칙대로 문서 패널도 접고 되돌린다.
- 문서 내용은 도구로 주지 않는다. 레포 안의 `.md`이므로 에이전트가 파일을 직접 읽는다.
- 도구 설명이 바뀌므로 해당 `/control-eval` 시나리오를 돌린다.

## 영향 받는 구성 요소

### 규약 (ARCHITECTURE §1 'Conventions')
- `<meta name="doan:doc" content="<path>" data-doan-title="<title>">`: 선택 속성이고 여러 개를 둘 수 있다. 경로는 캔버스 파일 기준 상대 경로이고 구분자는 `/`다.
- 절대 경로, `..`로 서빙 루트 밖으로 나가는 경로, 빈 값, `\`가 든 값은 거절한다. `.MD`처럼 대문자 확장자는 캔버스의 `.HTML` 규칙처럼 `.md`가 아니다. 서빙 범위 판정은 기존 `repo` scope 규칙(`cli/internal/repo/scope.go`, `app/src/main/serve/path.ts`)을 그대로 쓴다. withheld 이름(`.git`, `.env*`, Windows 별칭)도 같다.
- `<head>`의 meta만 읽는다. `<body>`나 `<template>` 안의 `doan:doc`은 묶지 않고, `doan:canvas`처럼 check가 "found in body" 안내를 단다(`check.go`, postmortem 2026-10-21).

### CLI (Go)
- **파서**: canvas 메타 읽기에 `doan:doc`을 더한다. 기존 head meta 파서(`doan:canvas`, `doan:width`) 옆에 둔다. 파싱 오류를 "문서 없음"으로 삼키지 않는다.
- **경로 해석**: 새 함수를 따로 만들지 않고 기존 `repo.Resolver.Resolve`(source, 디스크 철자) 위에 얇은 `resolveDoc`을 둔다. APFS와 Windows는 대소문자를 구분하지 않으므로 중복과 `--doc` 대조는 디스크 철자로 한다.
- **`doan ls --json`**: canvas 항목에 `docs: [{ path, title, problem? }]`를 더한다.
  - `path`는 레포 기준 경로다.
  - `title`은 `data-doan-title`, 없으면 파일 이름이다. 길이와 제어 문자를 제한한다.
  - `problem`은 `missing` | `not_served` | `not_markdown` | `unreadable`이고, 문제가 없으면 없다. 앱은 이 값만 읽고 경로를 다시 해석하지 않는다.
  - 문서 개수와 출력 크기의 상한은 `/tdd`에서 정한다(tool output cap).
- **`doan check` 규칙**: 레벨은 모두 error다(문서는 선택 사항이지만 묶었다면 맞아야 한다).
  - `doc_not_found`
  - `doc_not_served`(기존 `css_not_served`와 같은 이름 짓기)
  - `doc_not_markdown`
  - `doc_unreadable`(너무 큼·바이너리·UTF-8 아님. 크기 상한은 앱과 같은 값이고 `/tdd`에서 정한다)
  - `duplicate_doc`(같은 canvas 안의 중복, 디스크 철자 기준)
  - `doan check <doc>.md`: 지금은 usage_error다(`check.go` `checkPathKind`). `.md` 경로를 받아 그 문서를 묶은 canvas만 결과에 낸다. 어디에도 묶이지 않은 문서는 경고 없이 빈 결과다. guide 규칙 E의 경로 목록과 turn prompt의 check 줄도 바뀐다.
- **`doan open <canvas> --doc <path>`**: 경로는 canvas 인자와 같은 형태(cwd 기준 상대 경로나 절대 경로)로 받아 레포 기준으로 풀고, `ls`의 `docs`와 대조한다(postmortem 2026-12-06). 묶이지 않은 문서는 CLI에서 거절한다. `--frame`과 함께 쓸 수 있다. `--doc`일 때만 v16을 쓰고, 이전 앱이면 `app_protocol_mismatch`와 버전 안내를 낸다. `--doc`이 없으면 v4를 그대로 쓴다.
- **`doan active`**: 선택과 함께 `doc: { path, title } | null`을 돌려준다. 패널이 접혀 있으면 null이다. v15 → v14 → v1 순으로 fallback한다(2 s 안). root가 다르면 `doc`을 뺀다.
- **guide와 skill**: 문서 사용법은 `cli/internal/cli/skill.md`에 넣는다. skill stub은 discovery 전용이라 바꾸지 않는다.
  - 권장 위치는 캔버스 옆의 `<canvas-stem>.<name>.md`이고, `data-doan-title`을 쓴다.
  - raw HTML은 렌더링되지 않는다.
  - 구현하는 쪽은 `doan:doc`을 따라 읽는다.
  - 사람이 문서 패널을 연 채 말하면 맥락에 그 문서가 온다. chip과 선택을 먼저 읽고, 선택이 없거나 문서를 이름으로 말할 때만 "이거"를 문서로 읽는다.
  - 기존 `docs/` 파일은 `.doan/` 아래로 옮기라고 안내한다. serve는 넓히지 않는다. 캔버스를 옮길 때는 문서도 함께 옮기고 `doan:doc` 상대 경로를 고친다.
  - mermaid와 export 안내는 2단계에 더한다.
  - 용량: `doan skill --json`의 여유가 약 300 B다(`TestSkillGuideFitsToolOutputCap` 예산 5,760 token). task 8에서 무엇을 줄이거나 `doan help`·check 메시지로 옮길지 정한다.

### 형식 (ARCHITECTURE §11 'Shared formats')
- **app socket**: 버전 하나가 명령 하나를 맡는다.
  - `schema/app-socket.v15.schema.json`: active 응답에 `doc`.
  - `schema/app-socket.v16.schema.json`: open 요청에 `doc`.
  - fixture는 `schema/fixtures/app-socket-v15/`, `app-socket-v16/`이고 TS와 Go가 함께 읽는다. `doc` 경로 pattern은 v4 canvas pattern을 쓰지 않는다(`.doan/assets/`와 config 경로도 받아야 한다). `/`만 받고, `*-windows*` valid·invalid fixture를 둔다(postmortem 2026-12-11).
  - 지금 테스트 셋(`runtime.test.ts:351`, `runtime.prototype.test.ts`, `runtime.remove.test.ts`)이 v15를 "모르는 버전" 값으로 쓴다. 비어 있는 번호로 옮긴다.
  - conversation token 허용 목록(`app/src/main/runtime.ts` `answerLine` 주석과 구현)에 v15와 v16을 더한다.
- **경로 fixture**: `schema/fixtures/doc-ref/cases.json`에 meta 값과 markdown href(percent-encoding) 두 종류를 함께 넣는다. Go `resolveDoc`과 TS `docLinkTarget`이 읽는다.
- **CLI 응답**: `ls`의 `docs`, `active`의 `doc`은 필드를 추가하는 것이다. CLI envelope `v`는 그대로다. `ls`·`active`의 `result`에는 schema가 없다(§11 예외). 모양은 §12와 Go 통합 테스트가 고정한다.
- **대화 기록**: 사용자 메시지 기록에 `viewing`(경로, 제목)을 저장한다. 재시작과 대화 재개 뒤에도 보낸 메시지의 표시가 남는다.
- **export 파일**(2단계): viewer 데이터에 문서가 더해진다. viewer는 버전 없이 `TestExportOutputIsPinned`가 고정한다.

### app — main
- **문서 서빙**: 문서는 캔버스처럼 sandbox iframe 안에서 렌더링한다(ARCHITECTURE §3 'Canvas rendering'). renderer(React)에서 `react-markdown`으로 그리면 mermaid와 문서 이미지가 앱 UI의 origin에서 돌기 때문에 쓰지 않는다.
  - 로컬 서버가 문서 요청에 HTML 페이지 하나를 돌려준다. 주소는 예를 들어 `/t/<token>/<folder key>/…/<doc>.md?doan-doc`이다(구체 경로는 `/tdd`에서 정한다). 문서 경로는 기존 `inScope`와 realpath로 요청마다 다시 검증한다.
  - 페이지는 번들 renderer를 싣고, 문서 원문은 문서 전용 경로로 받는다(`connect-src`). 이 경로가 크기 상한을 지키고 넘으면 거절한다. 일반 파일 경로는 크기와 상관없이 보내므로 쓰지 않는다.
  - 번들은 hex folder key와 겹치지 않는 예약 segment 아래에서, 파일 경로를 이어 붙이지 않고 정한 이름 → bytes 표로 서빙한다(asar와 Windows에서도 같다). CDN은 쓰지 않는다.
  - CSP: `default-src 'none'`, script는 번들 경로만, img는 같은 folder key와 `data:`만, `connect-src`는 같은 folder key의 문서 경로만 허용한다. `style-src 'unsafe-inline'`은 2단계 mermaid 때 더한다.
  - 캐시 헤더는 `.html`처럼 `no-store`다(postmortem 2026-12-08). 응답 기록(`onResponse`, new·changed 점)에서 문서 페이지와 원문 경로를 뺀다.
  - 마크다운 → HTML 변환은 그 페이지 안에서 한다. raw HTML은 escape한다. mermaid(2단계)는 같은 sandbox 안에서 `securityLevel: "strict"`로 그린다.
  - 이미지는 문서 기준 상대 경로로 같은 서버에서 받는다. 범위 밖은 기존 서버가 404를 돌려준다.
  - 새 패키지는 `--save-exact`로 넣고 NOTICE를 갱신한다.
- **프레임 경계**:
  - 문서 페이지와 번들 경로를 `isCanvasFrame`(`canvasFrame.ts`)에서 뺀다. 문서 iframe에는 canvasScript가 들어가지 않는다.
  - 캔버스가 시작한 이동이 문서 페이지나 번들 경로로 가면 navigation gate(`allowFrameNavigation`)가 거절한다.
  - 문서 iframe의 `src`는 main이 만든 URL만 쓴다(`CanvasRow.url`과 같은 규칙).
  - renderer는 `event.source === docIframe.contentWindow`인 메시지만 받는다. main은 그 frame이 문서 iframe이고 committed URL이 그 문서 페이지인지 함께 확인한다(postmortem 2026-12-07 layout message).
  - 문서 iframe은 보드 iframe·controller와 분리한다. 패널을 열고 닫아도 보드는 그대로다.
- **링크**: 새 통로를 만든다. 메인 창은 `setWindowOpenHandler`로 창 열기를 막고, `data-doan-goto`는 prototype에서만 쓴다.
  - 문서 페이지는 클릭을 위 통로로 알린다. 문서 iframe에서 직접 navigate하지 않는다.
  - main은 그 `.md`에서 링크 목록을 직접 뽑는다. 추출은 선형 시간이어야 한다(postmortem 2026-11-30). 외부 href는 이 목록에 있을 때만 브라우저로 연다.
  - 지원하는 링크: `#heading`(같은 문서 안), 같은 캔버스에 묶인 다른 문서(패널에서 그 문서로), `other.html`·`other.html#frame`(그 캔버스, 그 frame), `http(s)`(브라우저). `javascript:`, `file:`, `data:`와 그 밖의 링크는 거절한다.
  - 모양: 모든 링크는 같은 모양이다(외부 표시 없음). 거절한 링크는 눌러도 아무 일도 없다. 깨진 이미지는 image-off 아이콘과 alt 글자다.
- **파일 감시**: 지금은 캔버스 디렉터리 안의 `.md`가 바뀌면 `bumpServed`(`shell.ts`)가 열린 캔버스를 모두 reload한다(`designChange.ts`). 또 `.doan/assets/`와 config 경로의 변경은 `watch.ts`의 `SERVED`로 이름 없이 오므로 분류할 수 없다.
  - `watch.ts`의 served target이 바뀐 이름을 싣게 한다.
  - 묶인 문서의 내용 변경은 그 문서만 다시 그리게 분류한다. 문서 페이지가 원문을 다시 받아 제자리에서 그리고, 스크롤 위치를 지킨다. handshake 뒤 명령을 다시 보내는 것은 postmortem 2026-12-07(srcdoc)을 따른다.
  - 묶인 문서가 생기거나 지워지면 `ls`를 다시 읽어 `problem`을 갱신한다. 제목은 내용에서 오지 않으므로 내용 변경으로는 `ls`를 다시 돌리지 않는다.
  - 묶이지 않은 `.md`의 변경은 캔버스를 reload하지 않고, 목록과 점을 바꾸지 않는다.
  - 디렉터리를 지웠다 다시 만들어도 감시가 이어진다(postmortem 2026-10-22).
- **turn prompt**: 메인 창의 패널이 열려 있으면 context 안에 `viewing: { doc: { path, title } }`를 넣는다. untrusted context로 표시하는 기존 필드 옆이다(`conversation/prompt.ts` `turnPrompt`). 제목은 길이와 제어 문자를 제한한다. 패널이 접혀 있거나 prototype window에서 보낸 메시지에는 넣지 않는다. 큐와 예약 전송은 Send 시점의 상태로 고정한다. composer tray에 "Viewing <title>" 줄을 둔다.
- **앱 제어**: 위 '앱 제어' 절을 따른다.

### app — renderer
- **캔버스 헤더**: 문서가 묶여 있고 패널이 접혀 있을 때만 맨 앞에 Show documents가 생긴다. 출시된 `.doan-panel-show[data-panel-target]` 패턴을 쓴다.
- **문서 패널**: 위 '문서 패널' 절을 따른다.
- **오류 상태**: 문서가 없거나, 읽을 수 없거나, 범위 밖이거나, `.md`가 아니거나, 렌더가 실패하면 본문에 이유와 다음 행동을 보인다(clarify preset). 렌더 실패에만 Retry가 있다.

### export (2단계, Go `cli/internal/export/`)
- export는 앱 없이 Go가 만든다. 앱의 Export도 CLI를 부른다. 앱과 같은 renderer를 단일 IIFE로 싣고, 문서는 캔버스처럼 sandbox srcdoc iframe 안에서 그린다. offscreen render로 SVG를 만드는 안은 버렸다(`--webp`는 frame과 element만 그린다).
- IIFE 번들: 생성 스크립트가 `cli/internal/export/viewer/` 아래에 파일을 만들고 commit한다. `viewerInspect.mjs`처럼 `--check`로 drift를 잡는다. CLI 바이너리가 약 3.6 MB 커지고 CLI 배포본의 NOTICE를 갱신한다.
- 문서가 묶인 캔버스만 renderer를 싣는다. mermaid는 문서에 mermaid 블록이 있을 때만 싣는다. 문서 iframe 하나를 다시 쓰고, 문서마다 번들을 넣지 않는다. 문서가 없는 캔버스의 export는 지금과 같다.
- 상대 이미지는 Go가 data URL로 넣는다. Go가 markdown에서 이미지 참조를 뽑으므로, TS renderer와 함께 읽는 이미지 참조 fixture를 둔다. 범위 밖 이미지는 check와 같은 규칙으로 거절한다(postmortem 2026-12-07 check/export). 문서와 이미지도 기존 source 크기 한도에 넣는다.
- CSP: srcdoc의 script는 sha256 해시로만 허용한다. 이 CSP meta는 문서 srcdoc 안에만 두고 `shell.html`에는 두지 않는다(§3 'Exported canvas and viewer': 페이지에는 일부러 CSP meta가 없다).
- 링크: `#heading`과 묶인 다른 문서는 viewer 안에서 움직인다. 외부 `http(s)`는 Go가 뽑은 목록에 있을 때만 새 탭으로 연다. `other.html`과 그 밖의 링크는 동작하지 않는다. srcdoc navigation 규칙은 postmortem 2026-11-18을 따른다.
- viewer는 파일에 문서가 있으면 패널을 연 채 첫 문서를 보인다.
- 없는 문서는 "Couldn't find this document"로 둔다. viewer에는 Find in document 버튼이 없다(브라우저 찾기).
- `TestExportOutputIsPinned`: 기존 digest는 그대로 두고 문서 캔버스 case를 더한다. 기존 digest가 바뀌면 회귀다.
- 파일 크기가 커지는 것은 한계로 둔다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. (Go) `parseDocMetas(head)`: `doan:doc` 목록(순서, title, 잘못된 값, body 안의 meta).
2. (Go) `resolveDoc(canvasPath, docRef)`: `repo.Resolver.Resolve` 위에서 레포 기준 경로나 `problem`을 돌려준다.
3. (Go) `docTitle(meta, filename)`: 제목과 길이·제어 문자 제한.
4. (Go) check 규칙 다섯.
5. (TS) `docSelection(canvasDocs, remembered)`: 보일 문서, 기억한 문서가 빠졌을 때의 다음 문서, 모두 빠졌을 때.
6. (TS) `docLinkTarget(href, docPath, canvasDocs)`: href를 풀어 `ls` 목록과 문자열로 맞춘다. `doc` / `anchor` / `canvas` / `external` / `refused`.
7. (TS) 문서 링크 목록 추출(main): 선형 시간.
8. (TS) `turnPrompt`의 `viewing`: 있을 때와 없을 때, 길이 제한.
9. (TS) markdown → HTML(sandbox 페이지 안): raw HTML escape, 상대 이미지 경로 재작성. 2단계 mermaid 블록 표시.
10. (TS) 패널 폭과 inspector 양보 계산(`rightPanelSize.ts` 확장).
11. (Go, 2단계) export의 문서 데이터와 이미지 참조 추출.

## 형식 변경 요약

- app socket schema v15(active `doc`), v16(open `doc`). 공유 fixture를 추가한다.
- CLI 응답 필드를 추가한다(`ls` `docs`, `active` `doc`). envelope `v`는 그대로다.
- 대화 기록의 사용자 메시지에 `viewing`.
- 캔버스 규약 선택 meta 하나와 check 규칙 다섯.
- export viewer 데이터: 문서(2단계).

## 결정 영향

- **서빙 범위와 sandbox iframe(§3)**: 범위를 넓히지 않는다. 문서는 범위 안의 `.md`만 쓰고 sandbox 안에서 렌더링한다. 새로 생기는 것은 앱이 번들한 renderer·mermaid script와 문서 원문을 같은 서버에서 서빙하는 경로뿐이다. 이 경로는 token 아래에 두고 앱 리소스와 범위 안 문서만 돌려준다.
- **Out of scope 2·7**: 위 '범위 게이트'를 따른다.
- **agent-eval과 control-eval**: guide, CLI 출력, `doan check` 규칙이 바뀐다. 그래서 영향받는 `/agent-eval` 시나리오와 새 시나리오(문서를 쓰고 묶기, 구현하는 쪽이 문서를 찾아 읽기)를 돌린다. 앱 제어 도구 설명과 turn prompt가 바뀌므로 `/control-eval`도 해당 시나리오만 돌린다.

## 관련 postmortem

- 2026-10-31 "A linked default directory served its unconfigured target", 2026-10-26 "Sparse copy scopes bypassed main validation": 문서 경로도 같은 scope 판정을 지나야 하고, main에서 다시 검증한다.
- 2026-10-21 "An HTML parser fed from memory can still fail, and dropping the error looks like a missing meta": `doan:doc` 파싱 오류를 "문서 없음"으로 삼키지 않는다.
- 2026-10-22 "A served directory wiped and rebuilt silently stopped live reload": 문서 감시도 디렉터리 재생성 뒤에 이어진다.
- 2026-12-08 "Letting served files revalidate also wrote them to disk under the run's token URLs": 문서 페이지의 캐시 헤더는 `.html`처럼 `no-store`로 둔다.
- 2026-12-07 "check kept CSS escapes in an unquoted url() that export decodes": export와 check가 경로를 같은 규칙으로 읽는다.
- 2026-12-07 "A canvas could make another canvas the open one by naming it in a layout message": 문서 통로는 보낸 frame과 committed URL을 함께 확인한다.
- 2026-12-07 "Inspect-mode commands sent before a slow srcdoc canvas listened were lost until load": 문서 다시 그리기와 찾기 명령은 handshake 뒤에 다시 보낸다.
- 2026-12-06 "The find bar closed on an Esc that cancelled a Korean composition…": 문서 찾기 막대도 `imeEcho.ts` 규칙을 쓴다.
- 2026-12-06 "Control-tool files given relative to the project were refused as missing": `--doc`과 `doan_change_panels`의 경로 형태.
- 2026-12-11 "On Windows every Project step action refused, because the app-socket schemas took only POSIX absolute paths": 새 schema의 `*-windows*` fixture.
- 2026-11-30 "Resolving links in the seen fingerprint took quadratic time on crafted canvases": 링크 추출과 문서 fingerprint는 선형 시간.
- 2026-11-18 "The canvas export viewer kept the srcdoc navigation bugs the prototype page had already fixed": export viewer의 문서 링크.

## PoC 결과와 결정

PoC 기록은 `.scratch/canvas-docs/poc-sandbox/RESULTS.md`와 `poc-export/RESULTS.md`에 있다.

- **통과**: 표, 체크리스트, 코드, 각주, 상대 이미지, mermaid가 그려진다. 문법이 틀린 mermaid는 그 블록 자리에 원문과 이유를 보인다. `<script>`와 `onerror`는 글자로 남는다. sandbox(opaque origin)에서 ESM chunk import가 된다(`Access-Control-Allow-Origin: null`).
- **기준 초과**: 단일 IIFE 번들은 3,663,243 B(gzip 1,024,113 B)이고, 캐시 없는 첫 렌더가 509–568 ms다. 앱은 실행할 때 HTTP 캐시를 지우므로 실행마다 첫 문서가 이 경우다.
- **번들(사용자 결정)**:
  - 앱은 나눈 ESM 번들을 쓴다. 진입 파일은 186,683 B다. flowchart 문서 하나면 요청 32개, 966 KB를 받고, 첫 렌더는 357–421 ms다.
  - export는 단일 IIFE를 쓴다. 빌드 결과물이 둘이 된다.
- **export 크기(사용자 결정)**: 위 'export' 절을 따른다. 전체를 실으면 PoC에서 4,313,283 B였다.
- **CSP 수정**:
  - mermaid는 `style-src 'unsafe-inline'`(`style-src-elem`, `style-src-attr` 모두)이 꼭 필요하다. 없으면 위반이 99건 나고 도형이 검게 칠해진다.
  - `unsafe-eval`은 필요 없다.
  - `.md`를 받으려면 `connect-src`(같은 folder key 경로)가 필요하다.
  - export srcdoc의 script는 sha256 해시로만 허용한다.
- **⌘F**: `webContents.findInPage`는 cross-origin iframe 안까지 찾지만 앱 UI와 다른 frame도 함께 뒤진다. 그래서 postMessage로 iframe 안에서 찾는다(CSS Custom Highlight API). Electron, Chromium, Chrome, WebKit에서 4건을 찾았다.
- **미확인**: Firefox(설치되어 있지 않아 받지 않았다), 실제 Safari(WebKit 27.2로만 확인), 브라우저 자체의 ⌘F 막대, 문서 iframe 밖으로 나가는 Tab.
- **Go export 경로**: PoC는 JS로 export 파일을 만들었다. Go가 IIFE를 싣고 이미지 참조를 뽑는 경로는 2단계 task 20에서 처음 확인한다.

## 디자인 draft

파일은 `.doan/canvases/00-upcoming/canvas-docs.html`(canvas id `canvas-docs`)이고, 구현 뒤 파일째 `03-canvas/`로 옮긴다. frame은 `panel`, `doc`, `doc-states`, `doc-find`, `export-viewer` 다섯이다.

draft 확정 전에 `/design-draft`로 다음을 고친다(feature-review에서 찾은 것):
- `doc-states`의 읽을 수 없음·`.md` 아님 창에서 제목에 경고 표시(`lead warn`)를 붙이고, 그 상태의 메뉴 행을 하나 이상 그린다.
- "Every panel open" 창: inspector까지 연 경우를 그리고, Show inspector를 양보 규칙대로(`aria-disabled`와 이유) 그린다. "nothing yields"·"like the other panels" 문구를 고친다.
- 폭 문구: 320은 기본값이고 최소는 280이다. 창 폭 50% 상한을 적는다.
- 2단계 요소(mermaid, Find in document, unseen 점, export viewer)에 "Stage 2" 표시를 달고, intro의 `/design-sync` 문단을 단계별로 나눈다.
- 링크 창(내부·다른 문서·다른 캔버스·외부·거절)과 범위 밖 상대 이미지가 깨진 창을 더한다.
- 큐 한 건과 예약 줄이 Viewing 줄과 함께 있는 composer를 그린다.
- Show documents badge의 이름과 tooltip을 "Show documents, a document changed"로 바꾸고 `.doan-panel-show[data-panel-target]`을 쓴다.
- Find in document 버튼의 ⌘F key chip과 `aria-keyshortcuts`를 뺀다.
- `data-doan-implements`를 주 대상(새 문서 패널 컴포넌트) 기준으로 고치거나 뺀다.
- 제목 메뉴 start 정렬을 intro의 차이 목록에 적는다.
- 문서가 빠질 때 toast의 동사를 spec과 맞춘다("no longer attached" → 묶임 용어).
- ⌃Tab 항목을 Open choices에서 지운다(쓰지 않는다).
- 문구(clarify):
  - 없는 문서: 메뉴 행과 본문 모두 "Run doan check in a terminal."로 맞춘다.
  - `.md` 아님: "Point the doan:doc tag at a .md file."
  - 바이너리: "Open it in an editor to check its contents."
  - 렌더 실패: "Doan couldn't draw this document." + Retry
  - 범위 밖: 용어를 하나("the folders Doan shares with canvases")로 맞추고, 제목을 원인으로 쓰고, config의 serve 경로까지 안내한다.

**확정**: 사용자가 draft를 확정했다(`673a0469e`). 확정 때 정한 것:
- 패널이 열려 보드가 좁아져도 캔버스 헤더는 출시된 단계(`canvas-header-priority`)를 그대로 따른다. frame 라벨이 먼저 숨는다.
- export viewer는 파일에 문서가 있으면 패널을 연 채 첫 문서를 보인다. 접힌 viewer는 Hide documents 뒤의 상태다.

남은 미정: 창이 좁아 문서 패널, 대화 패널, 보드 360이 다 들어가지 않을 때 어느 쪽이 먼저 줄어드는지는 `/tdd`에서 정한다.
