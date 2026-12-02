# 다중 소스 리포지토리 연결 (Multi-source repositories) — Design

> 확정 결정: `config.v3` + `.doan/sources/<name>/<path>`(v2 단일 소스 `.doan/source/<path>` 하위 호환, v3 이중 별칭 없음), 기본 `name`은 `repo` 소문자 정규화(충돌 시 `-2`, `-3`, CLI `--source-name` 지정 가능), `v3` 2→1 유지·1→0 `v1` 전환, 단일 인자 CLI 플래그(`--add-source` / `--source-folder` / `--remove-source` / `--clear-source`), GitHub 원격 소스 전용, 추가·관리는 Project Settings 및 CLI에서 수행.

## 영향 받는 컴포넌트
- **공유 스키마 및 픽스처 (`schema/`)**: `schema/config.v3.schema.json` 추가, `schema/fixtures/config-v3/{valid,invalid}/` 추가, `app/src/formats/validate.ts`·`cli/internal/formats/validate.go`에 v3 등록(`schema/embed.go`는 이미 `*.schema.json` 글롭이므로 수정 불필요). 기존 v1·v2 스키마 및 픽스처 유지.
- **CLI (Go, `cli/internal/`)**:
  - `cli/internal/repo/`: `config.go`(v3 파싱·중복 `name`/`remote` 코드 검증·직렬화), `source.go`(다중 소스 매핑 v2 파싱/포맷, 상태 판정, 가상 경로 파서, 중복·겹침 검사, 기본 별칭 생성), `source_io.go`(다중 매핑 읽기/쓰기, 공용 디렉터리 락 내 `remote`별 upsert 및 스냅샷 재검증), `resolve.go`·`scope.go`(소스별 `Resolver` 맵 기반 경로 해석·서빙 범위), `find.go`.
  - `cli/internal/cli/`: `read.go`(`List` 다중 `sources` 출력 및 v2 `source` 병행), `config.go`·`source.go`(`--add-source`, `--source-folder`, `--remove-source`, `--clear-source`, `--source-name`, `--source-remote` 및 v2→v3 승격·`guidance`), `run.go`(허용 플래그 목록), `init.go`(단일 초기/동일 소스 재연결 유지), `check.go`, `export.go`(`export.InlineSource` 다중 소스 전달), `skill.md`(다중 소스 경로 및 `ls` 안내, 22,000 B 예산 내 기존 문구 압축).
  - `cli/internal/check/check.go`: 소스별 `UnmappedSources` 및 `source_not_mapped`(경로 `.doan/sources/<name>/`, v2는 `.doan/source/`), 혼합 상태(매핑 소스는 계속 검사) 처리.
  - `cli/internal/export/inline.go`: 소스별 가상 경로 해석 및 도달 소스만 가용성 검사.
- **App Main (Electron + TS, `app/src/main/`)**:
  - `source.ts`: `ProjectSource` 다중 모델(`name?`, `remote`, `state`, `path?`, `scope`), `projectSources` 파서, `sourceLabel`(다중 소스 최장 일치 경로 매칭), `sourceNoticeState`, `agentDirectories`(매핑된 모든 소스 경로 배열 반환).
  - `serve/server.ts`: `.doan/sources/<name>/<path>`(및 v2 `.doan/source/<path>`) 라우팅, 소스별 독립 `scope`·realpath·차단 규칙 적용.
  - `watch.ts`: 모든 알려진 소스의 서빙 에셋·Git 메타데이터·include 파일(끊긴 심볼릭 링크 타깃 포함) 구독 관리. 동일 부모 디렉터리(`/code/web`, `/code/mobile`)를 공유할 때 `names`와 `sourceGit` 항목을 병합(union)하고 `sourceBase`를 배열로 확장해 두 번째 소스의 이벤트가 가려지지 않도록 한다.
  - `configBridge.ts`·`preload/index.ts`·`index.ts`·`shell.ts`·`folderState.ts`·`view.ts`: Project Settings IPC(`addSource`, `setSource`, `removeSource`, `ConfigWrite` 타입), `choose`에서 Doan 루트와 모든 매핑 소스 루트 허용, `removeServe`의 `.doan/sources/` 분기, `removeSource`/`setSource` 대상 식별자를 메인의 마지막 읽기 결과로 검증(ARCHITECTURE §7 'Config bridge'), `ConfigReply`에 `guidance` 전달.
  - `onboarding/repository.ts`·`onboarding/gitConfig.ts`: `readSourceRepositories` / `needsRepositoryChoice`의 `uncertain` 플래그 보존.
  - `conversation/{service,prepare,runners,acpRunner}.ts`·`agentAuth/fence.ts`: 다중 `additionalDirectories` / Codex `doan-workspace` 프로필 및 레거시 `writableRoots` 전달, 매핑 목록 변경 시 다음 턴 프로세스 교체, 활동 경로 라벨링.
- **App Renderer (React + TS, `app/src/renderer/`)**:
  - `sourcePresentation.ts`: 다중 소스 상태 문구, `source_overlap`/중복 `remote` 오류 매핑, `sourceProviderNote`(1개 vs 2개 이상 복수형).
  - `projectSettingsRules.ts`: 행별 `Change`/`Locate folder`/`Remove` 완료·취소 및 삭제 후 다음 행(없으면 `Add repository`) 포커스 복귀 규칙, `Shared with canvases` 소스 경로 표시·오류 문구.
  - `ProjectSettingsPage.tsx`: `Source repositories` 섹션(빈 상태 + 소스 목록 + 행별 `Change`/`Locate folder`/`Remove` 및 `aria-label` + 하단 `Add repository` + 하단 `Saving`/`Saved`·`role="alert"` 오류·`v2`→`v3` `guidance` 인라인 안내 + 대상 식별자 기반 `removingSource` 삭제 확인 다이얼로그 + `SourceRepositoryMenu` 재사용 및 기연결 리모트 처리 + 페이지 락).
  - `ProjectSourceNotice.tsx`·`ProjectOverview.tsx`: 문제 소스 1개일 때 직접 `Locate folder`, 2개 이상일 때 요약 문구 + `Project Settings` 이동 버튼(`onProjectSettings(root)`).
  - `App.tsx`·`CanvasConversationPanel.tsx`·`HomeComposerView.tsx`: 단일 `entry.source` 의존을 `entry.sources` 기반으로 전환, 캔버스 페이지 읽기 전용 배너 복수 대응.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. **Go (`cli/internal/repo/`)**
   - `ParseVirtualSourcePath(p string) (kind VirtualSourceKind, name string, rel string, ok bool)`: `.doan/source/<rel>`(v2)와 `.doan/sources/<name>/<rel>`(v3)을 구분·정규화하고 `..`·빈 세그먼트·예약명을 차단.
   - `DefaultSourceName(remote string, existing []string) string` / `ValidateSourceName(name string) bool`: `github.com/<owner>/<repo>`에서 소문자 슬러그 생성, 충돌 시 `-2`, `-3` 부여, 패턴(`^[a-z0-9][a-z0-9._-]{0,63}$`, `.`/`..` 금지) 검증.
   - `ParseSourceMappings(data []byte) (SourceMappingFile, error)` & `FormatSourceMappings(file SourceMappingFile) ([]byte, error)`: 기존 v1 단일 매핑(`{v:1, remote, path}`)과 신규 v2 다중 매핑(`{v:2, sources: [{remote, path}]}`) 호환 파싱 및 정규 직렬화.
   - `ResolveSourceStates(cfg Config, mappings SourceMappingFile, factsByPath map[string]SourceFolderFacts) []SourceState`: 설정된 각 소스의 `mapped` / `not_mapped` / `missing` / `mismatch` 판정(읽기 시점 매핑 간 겹침 검사 포함).
   - `CheckSourceDisjoint(doanRoot, userData string, existingMappedPaths map[string]string, targetRemote, candidate string) string`: Doan 루트·`userData`·다른 매핑 소스(`targetRemote` 자기 자신 제외)와의 realpath 기준 포함/피포함(`overlap`, `source_overlap`, `protected`) 판정.
2. **TypeScript (`app/src/main/source.ts`, `app/src/renderer/sourcePresentation.ts`, `app/src/renderer/projectSettingsRules.ts`)**
   - `projectSources(value: unknown): ProjectSource[]`: `doan ls --json`의 `sources` 배열(및 구 `source` 단일 필드) 검증·정규화.
   - `sourceLabel(path: string, sources: ReadonlyArray<{ name?: string; path?: string }>): string`: 가장 긴 일치 소스 루트를 찾아 `sources/<name>/<rel>`(v2 단일 소스는 `source/<rel>`)로 변환.
   - `agentDirectories(provider, mode, sources): string[]`: 매핑된 모든 소스 경로를 중복 없이 정렬·반환.
   - `sourceNoticeSummary(sources: ReadonlyArray<ProjectSource>, home: string | null)`: 문제 소스 0개 / 1개 / N개별 문구 및 액션 모델 계산.
   - `projectSettingsFocusAfter`: 다중 소스 행의 `Change`/`Locate`/`Remove`·`Add repository` 이후 포커스 대상 계산.

## 포맷 변경
- **`.doan/config.json`**:
  - 신규 `schema/config.v3.schema.json` 추가(`v: 3`). `sources` 배열(상한 32)의 각 항목을 `{ "name": "<slug>", "remote": "github.com/<owner>/<repo>" }`로 정의(`additionalProperties: false`, `required: ["name", "remote"]`).
  - JSON Schema 2020-12의 `uniqueItems`는 객체 전체 동일성만 검사하므로, `name` 또는 `remote` 필드별 중복 금지는 스키마 픽스처(구조·패턴 오류 전용)와 분리해 `repo.ParseConfig`(Go) 및 TS 설정 검증 래퍼의 코드 검증으로 강제한다.
  - 기존 `schema/config.v1.schema.json`, `schema/config.v2.schema.json`은 수정하지 않고 유지.
  - CLI 쓰기 규칙: 소스가 0개면 `v1`, 첫 소스 1개(이름 미지정)는 `v2` 유지, 두 번째 소스 추가 또는 `--source-name` 지정 시 `v3` 기록. `v3`에서 2→1개 제거 시 `v3` 유지, 1→0개 제거 시 `v1` 전환(`tokenCss`/`serve` 경로 보존). `v2`→`v3` 승격 시 기존 첫 소스에 `DefaultSourceName`을 부여하고 `tokenCss`/`serve`의 `.doan/source/` 접두사를 `.doan/sources/<first-name>/`로 변환하며 `guidance`에 캔버스 링크 갱신 안내를 반환한다.
  - TS(`app/src/formats/validate.ts`)와 Go(`cli/internal/formats/validate.go`)가 공유하는 구조 픽스처 `schema/fixtures/config-v3/{valid,invalid}/*.json` 추가.
- **머신별 매핑 파일 (`<common git dir>/info/doan-source`)**:
  - Go 전용 내부 파일(JSON Schema 외부). `v: 1` 단일 형식은 읽기 호환 유지, 쓰기 시 `v: 2` (`{ "v": 2, "sources": [{ "remote": "...", "path": "/abs/path" }] }`)로 기록.
  - 같은 Doan 리포지토리의 모든 워크트리가 공유하므로 `WriteSourceConfig`는 공용 디렉터리 락 획득 후 기존 `before` 매핑을 파싱해 대상 `remote`만 upsert한다. 공유 설정에서 소스를 제거해도 다른 워크트리를 위해 매핑 파일 항목은 보존한다(ARCHITECTURE §12 'Linked source').
- **`doan ls --json` / `doan config --json`**:
  - `cli-envelope.v1` 유지(`result` 내부 확장). `ls`는 설정된 소스가 있을 때 `sources: [{ name?, remote, state, path?, scope }]`를 반환하며, `v2` 단일 소스 프로젝트에서는 기존 소비자 호환을 위해 `source` 필드도 함께 반환한다.

## 컨벤션 및 `doan check` 영향
- ARCHITECTURE §1 Convention 6·7 확장:
  - 다중 소스 프로젝트(`v3`)에서는 `data-doan-implements`, `tokenCss`, `serve`에 `.doan/sources/<name>/<path>`를 사용하고, `.doan/canvases/home.html`에서 상대 경로 `../sources/<name>/...`로 링크한다.
  - `source_not_mapped` 경고: `path`를 `.doan/sources/<name>/`(v2 단일 소스는 `.doan/source/`)로 보고해 어느 소스가 미매핑인지 구분한다. 미매핑 소스를 참조하지 않는 캔버스와 다른 매핑 소스의 토큰 검사는 정상 실행한다.
- `doan skill` 가이드(`cli/internal/cli/skill.md`)는 현재 21,443 B로 `skillOutputBudget`(22,000 B)까지 여유가 557 B뿐이므로, 다중 소스 안내를 추가하면서 기존 중복 문구를 함께 압축해 예산 테스트를 통과시킨다.

## 구조적 결정 영향
- **서빙 범위 및 샌드박스 iframe (ARCHITECTURE §3)**: 기존과 동일하게 명시적 `tokenCss`/`serve` 항목만 서빙하고, 소스별 독립 `scope`와 세그먼트 단위 `O_NOFOLLOW` / realpath 격리, `.git`·`.env*`·소스 측 `.doan` 메타데이터 차단을 모든 소스에 적용한다. 공유 설정에는 GitHub `remote`와 `name`만 저장하고 로컬 경로는 절대 넣지 않는다.
- **Git 명령 제한 (PRODUCT §3 Out of scope 6)**: 새로운 Git 명령을 추가하지 않는다. 기존 읽기 전용 Git 메타데이터 파서와 동의 기반 `git init`만 유지한다.
- **에이전트 Fence (ARCHITECTURE §7)**: Doan `userData` 보호와 소스 폴더 격리 정책을 유지한다. Codex Doan 연결(`codex-profile`)은 `userData` fence를 유지하기 위해 프로필 없는 모드로 폴백하지 않고 `permissions.doan-workspace`에서 리터럴 인코딩이 불가능한 경로만 생략한다(`app/src/main/agentAuth/fence.ts`, `runners.ts`). 프로필 없는 `workspace-write` + `writableRoots`는 레거시 외부 실행 전용으로 유지한다.

## UX/UI 상호작용·상태 규약
- **행 식별자**: 렌더러 행 키, `removeButtons` ref, `removingSource`, `ProjectSourceNotice` 실패 상태는 `name ?? remote` 안정 식별자를 사용한다(후속 비-GitHub 소스·별칭 변경 대비).
- **`SourceRepositoryMenu` 유지**: 기존 단일 소스용 `if (sourcePick && source) setSourcePick(null)` 가드를 제거해 기존 소스가 있는 상태에서도 `Add repository`로 열린 메뉴가 닫히지 않게 한다. 이미 연결된 리모트는 메뉴에서 비활성(`Already linked`) 표시한다.
- **대상 소멸(vanishing target)**: `removingSource` 대상이 외부 변경으로 목록에서 사라지면 확인 다이얼로그를 닫고 `projectSettingsFocusAfter` 규칙(다음 행 `Remove` → 없으면 `Add repository`)으로 포커스를 복귀한다.

## 과거 포스트모템 함정 (반드시 회피)
`docs/postmortem/2026-12.md`의 2026-12-01 세 건이 이번 피처 영역과 직접 겹친다:
1. **경쟁하는 소스 링크의 스냅샷 덮어쓰기 (`2026-12-01 — Competing first source links replaced the published identity` 및 Recurrence)**:
   - 모든 config 작성자와 다중 소스 추가/제거/교체는 프로젝트 디렉터리 락과 Git 공용 디렉터리 락을 잡은 뒤 최신 `config.json`과 `doan-source` 매핑을 **다시 읽고** 중복 `name`/`remote`·스냅샷 일치를 재검증한 뒤 발행한다.
   - 같은 스냅샷에서의 다중 소스 경합, 일반 `config`/`init` 쓰기와의 경합, 패배자가 생성한 `.git` 디렉터리를 승자가 채택했을 때의 Git 롤백 보호를 모두 테스트한다.
2. **불완전한 리모트 탐색 결과에서 확정된 리포지토리 선택 유실 (`2026-12-01 — Incomplete remote discovery discarded confirmed repository choices`)**:
   - `readSourceRepositories`와 `needsRepositoryChoice`(`app/src/main/onboarding/repository.ts`)는 다중 소스 추가(`Add repository`) 경로에서도 후보 목록과 함께 `uncertain` 플래그를 유지하며, 조건부 include로 불완전하지만 알려진 후보가 1개 이상일 때 명시적 선택 메뉴를 연다.
3. **Git 설정·include 편집 후 연결 소스 상태 정체 (`2026-12-01 — Linked source state stayed stale after Git config edits or repairs` 및 Recurrence)**:
   - `watch.ts`는 매핑된 소스뿐 아니라 **모든 알려진(미매핑·불일치 포함) 소스**의 Git 메타데이터, 일반 include 파일, 끊긴 심볼릭 링크 include 타깃의 부모 디렉터리를 소스별로 추적하고, 재구독 시 삭제된 타깃의 감시를 잃지 않으며, unavailable 소스의 일반 에셋 편집은 조용히 무시(quiet)한다.

## PoC 의존성
- 없음. Claude Code `additionalDirectories`, Antigravity ACP `additionalDirectories`, Codex `doan-workspace` 프로필 및 `writableRoots`는 모두 배열 인터페이스로 단일 소스 구현에서 이미 검증됐다.

## 참조한 디자인 프리셋
- `shape` (`doan design-skill shape --json` v0.1.35): 기존 Operate 화면(Project Settings, Overview 공지)의 시각 체계와 인터랙션을 그대로 확장하며, 새 시각 언어나 온보딩 단계를 발명하지 않는다.

## 드래프트 요청
- **캔버스**: `.doan/canvases/multi-source-repositories.html`, id `multi-source-repositories`, 폭 1760 (단일 소스 드래프트 `external-source.html`을 잇는다).
- **프레임**:
  - `settings-sources` — Project Settings > Source repositories 목록: 빈 상태, `v2` 단일 소스, `v3` 2개 소스, `not_mapped`/`missing`/`mismatch` 행, 긴 `name`·`remote`·경로.
  - `settings-add` — `Add repository` 메뉴(기연결 리모트 `Already linked`), `Saving`/`Saved`, `v2`→`v3` 승격 `guidance`, `role="alert"` 오류(`source_overlap`, 중복 `remote`).
  - `remove-confirm` — 대상 소스(`name`·`remote`)를 밝힌 `Remove` 확인 다이얼로그.
  - `shared-paths` — Token CSS / Shared with canvases에서 소스 경로 선택 시 가상 경로 표시와 확인 다이얼로그.
  - `source-notices` — Overview `ProjectSourceNotice` 1개/2개 이상, 캔버스 페이지 읽기 전용 배너 단/복수, 컴포저 `sourceProviderNote` 단/복수.
- **제약**: 기존 Project Settings·Overview·배너·컴포저는 출시된 코드와 `docs/design/`대로 복사하고, 다중 소스로 바뀌는 부분만 새로 그린다.
- **결정(드래프트 질문)**: Token CSS나 Shared with canvases 경로가 제거할 소스를 가리키면, `Remove` 확인 다이얼로그 설명 끝에 그 경로들이 더 이상 로드되지 않는다는 한 줄을 붙인다(예: `Token CSS and 1 shared path point into mobile; they will stop loading.`). 경로는 config에 그대로 남는다.
- **결정(드래프트 리뷰)**: 소스가 0개면 빈 문장과 `Add repository`를 한 행에 둔다(Token CSS 빈 행과 같다). 1개 이상이면 `Add repository`를 섹션 제목·설명 영역의 오른쪽 끝으로 옮기고(Settings > MCP connectors의 헤더 액션과 같은 자리), `Saving`/`Saved`는 그 버튼 앞에 둔다. 쓰기 오류와 `v2`→`v3` `guidance`는 그대로 섹션 하단에 둔다. spec §4의 '하단 `Add repository`'와 '섹션 하단 `Saving`/`Saved`'는 이 결정으로 바뀐다.
- **결정(프리셋 검수)**: `v2`→`v3` `guidance`는 섹션의 다음 쓰기로 사라지지 않고, `Dismiss` 버튼을 누르거나 페이지를 떠날 때까지 남는다. `Dismiss` 후 포커스는 `Add repository`로 간다. 섹션 설명은 `Canvases can use token CSS and assets from these repositories. Each Mac links its own copy.`로 정한다.
- **결정(클론 후 소스 미연결)**: 협업자가 소스 없이 작업하지 않도록, 소스가 하나라도 사용할 수 없으면 앱은 프로젝트 전체(Overview와 모든 캔버스, 대화 시작)를 problem overlay로 막는다. 행동은 `Project Settings` 하나다. 사이드바 프로젝트 행의 상태 칸에는 overlay와 같은 unlink 아이콘을 둔다. 모든 problem 상태 칸(Missing 등 포함)은 `--text-warning` 색으로 바꾼다(출시된 `.row-slot.problem`의 `--text-subtle` 변경). CLI(`doan check`, `doan export`)는 바꾸지 않는다. 기존 Overview 공지와 캔버스 배너는 overlay로 대체한다. PRODUCT §5의 '캔버스를 열어 두고 공지' 규칙은 피처 완료 시 이 규칙으로 바꾼다.
- **드래프트 확정**: 사용자가 `.doan/canvases/multi-source-repositories.html`(5개 프레임)을 확정했다.
