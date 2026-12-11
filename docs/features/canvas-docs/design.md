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
- **앱 제어**: 화면 조회 결과에 `view`(탭)를 더한다. `doan_get_context` 등 기존 tool의 설명을 바꾸면 `/control-eval` 대상이다. 탭을 바꾸는 새 tool은 두지 않고, 에이전트가 문서를 보이려면 `doan open --doc`을 쓴다.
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

## PoC 의존

1. sandbox iframe(`allow-scripts`, opaque origin) 안에서 mermaid가 `securityLevel: strict`로 그려지는지, 번들 크기와 첫 렌더 시간이 견딜 만한지 확인한다.
2. export 때 mermaid를 offscreen render로 SVG로 바꿀 수 있는지 확인한다.

이 둘을 첫 task로 둔다. 실패하면 export에서는 mermaid를 코드 블록으로 남기는 대안을 사용자에게 묻는다.

## 디자인 draft

`/design-draft canvas-docs`로 그린다. 파일은 `.doan/canvases/00-upcoming/canvas-docs.html`(canvas id `canvas-docs`)이고, 구현 뒤 `03-canvas/`로 옮긴다. frame은 다음과 같다.
- **헤더 탭**: 문서 없음, 문서 2개, 넘침. 탭 스타일은 사용자가 Chrome 브라우저 탭 같은 모양을 선호한다. 그래서 Chrome형을 포함해 여러 스타일을 나란히 그려 보여 주고, 사용자가 고른다.
  - 사용자 요청: 배치와 스타일을 최대한 다양하게 나란히 보여 준다. 최소한 다음 안을 그린다.
    - 제약(사용자): 헤더 영역의 전체 높이는 지금 56px를 넘지 않는다. 줄 수는 자유다. 두 줄로 나눠도 되지만(예: 브레드크럼 줄과 탭 줄을 합쳐 56px 이내) 보드 위 높이는 늘지 않는다. 문서가 없는 캔버스의 헤더는 지금과 같다.
    - 56px 안에서 두 줄로 나누는 안(브레드크럼 줄 + 탭 줄, Chrome형과 mode-tabs형 모두)
    - 브레드크럼의 캔버스 이름 자리를 탭으로 바꾸는 안(Chrome형, 밑줄형, segmented형)
    - 헤더 한 줄 전체를 Chrome형 탭 줄로 만들고 브레드크럼을 줄이거나 첫 탭에 합치는 안
    - zoom·Reload를 보드 위 겹침 요소로 옮겨 헤더 자리를 비운 안과, 헤더에 남긴 안
    - 그 밖에 draft 작성자가 볼 만하다고 판단한 안(같은 제약 안에서)
  - 확대·축소 컨트롤러(zoom과 Reload)는 헤더에 남기기 애매하면 보드 위에 겹치는 요소로 옮겨도 된다(사용자 허용). 기존 floating toolbar 근처 등 옮긴 안도 함께 그린다. 옮기면 shipped 헤더가 바뀌므로 docs/design/canvas.md 측정값 갱신이 tasks의 문서 task에 들어간다.
- **문서 탭 본문**: 표, 체크리스트, 코드, mermaid, 이미지, 긴 문서
- **보드 도구**: 문서 탭에서 숨기거나 비활성
- **오류 탭**: 없음, 범위 밖, 렌더 실패
- **export viewer**: 문서 탭
