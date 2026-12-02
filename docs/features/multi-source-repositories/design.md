# 다중 소스 리포지토리 연결 (Multi-source repositories) — Design

> 확정 결정: `config.v3` + `.doan/sources/<name>/<path>`(v2 단일 소스 `.doan/source/<path>` 하위 호환, v3 이중 별칭 없음), 기본 `name`은 `repo` 소문자 정규화(충돌 시 `-2`, `-3`, CLI `--source-name` 지정 가능), GitHub 원격 소스 전용, 추가·관리는 Project Settings 및 CLI에서 수행.

## 영향 받는 컴포넌트
- **공유 스키마 및 픽스처 (`schema/`)**: `schema/config.v3.schema.json` 추가, `schema/fixtures/config-v3/` 추가, `schema/embed.go`·`app/src/formats/validate.ts`·`cli/internal/formats/validate.go`에 v3 등록. 기존 v1·v2 스키마 및 픽스처 유지.
- **CLI (Go, `cli/internal/`)**:
  - `cli/internal/repo/`: `config.go`(v3 파싱·직렬화), `source.go`(다중 소스 매핑 v2 파싱/포맷, 상태 판정, 가상 경로 파서, 중복·겹침 검사, 기본 별칭 생성), `source_io.go`(다중 매핑 읽기/쓰기, 공용 디렉터리 락 및 스냅샷 재검증), `resolve.go`(소스별 `Resolver` 맵 기반 경로 해석·서빙 범위), `find.go`·`gitinit.go`.
  - `cli/internal/cli/`: `config.go`·`source.go`(소스 추가/교체/제거 플래그 및 직렬화), `init.go`, `ls.go`(`sources` 결과 반환), `check.go`(다중 소스 `source_not_mapped`·스코프 검사), `skill.md`(다중 소스 경로 및 `ls` 안내).
  - `cli/internal/export/`: `inline.go`(소스별 가상 경로 해석 및 도달 소스만 가용성 검사).
- **App Main (Electron + TS, `app/src/main/`)**:
  - `source.ts`: `ProjectSource` 다중 모델(`name?`, `remote`, `state`, `path?`, `scope`), `projectSources` 파서, `sourceLabel`(다중 소스 경로 매칭), `sourceNoticeState`, `agentDirectories`(다중 경로 배열 반환).
  - `serve/server.ts`: `.doan/sources/<name>/<path>`(및 v2 `.doan/source/<path>`) 라우팅, 소스별 독립 `scope`·realpath·차단 규칙 적용.
  - `watch.ts`: 모든 알려진 소스의 서빙 에셋·Git 메타데이터·include 파일(끊긴 심볼릭 링크 타깃 포함) 구독 관리.
  - `folderState.ts`·`view.ts`·`settings.ts`(Project Settings IPC: `addSource`, `setSource`, `removeSource`, `chooseConfigPath`에서 다중 소스 루트 허용).
  - `conversation/{service,prepare,runners,acpRunner}.ts`·`agentAuth/fence.ts`: 다중 `additionalDirectories` / Codex `writableRoots` 전달, 매핑 변경 시 다음 턴 프로세스 교체, 활동 경로 라벨링.
- **App Renderer (React + TS, `app/src/renderer/`)**:
  - `sourcePresentation.ts`: 다중 소스 상태 문구, 오류 매핑, 프로바이더 안내(매핑된 소스가 하나 이상일 때 표시).
  - `ProjectSettingsPage.tsx`: `Source repositories` 섹션(소스 목록, 행별 `Change` / `Locate folder` / `Remove`, 하단 `Add repository`, 기존 `SourceRepositoryMenu` 재사용, 삭제 확인 다이얼로그, 페이지 락 유지).
  - `ProjectSourceNotice.tsx`·`ProjectOverview.tsx`: 미매핑/누락/불일치 소스 1개일 때 직접 `Locate folder`, 2개 이상일 때 요약 공지 + Project Settings 이동(또는 첫 문제 소스 위치 지정).

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. **Go (`cli/internal/repo/`)**
   - `ParseVirtualSourcePath(p string) (kind VirtualSourceKind, name string, rel string, ok bool)`: `.doan/source/<rel>`(v2)와 `.doan/sources/<name>/<rel>`(v3)을 구분·정규화하고 `..`·빈 세그먼트·예약명을 차단.
   - `DefaultSourceName(remote string, existing []string) string` / `ValidateSourceName(name string) bool`: `github.com/<owner>/<repo>`에서 소문자 슬러그 생성, 충돌 시 `-2`, `-3` 부여, 패턴(`^[a-z0-9][a-z0-9._-]{0,63}$`, `.`/`..` 금지) 검증.
   - `ParseSourceMappings(data []byte) (SourceMappingFile, error)` & `FormatSourceMappings(file SourceMappingFile) ([]byte, error)`: 기존 v1 단일 매핑(`{v:1, remote, path}`)과 신규 v2 다중 매핑(`{v:2, sources: [{remote, path}]}`) 호환 파싱 및 정규 직렬화.
   - `ResolveSourceStates(cfg Config, mappings SourceMappingFile, factsByPath map[string]SourceFolderFacts) []SourceState`: 설정된 각 소스의 `mapped` / `not_mapped` / `missing` / `mismatch` 판정.
   - `CheckSourceDisjoint(doanRoot, userData string, existingMappedPaths []string, candidate string) string`: Doan 루트·`userData`·기존 매핑 소스와의 포함/피포함(`overlap`, `source_overlap`, `protected`) 판정.
2. **TypeScript (`app/src/main/source.ts`, `app/src/renderer/sourcePresentation.ts`)**
   - `projectSources(value: unknown): ProjectSource[]`: `doan ls --json`의 `sources` 배열(및 구 `source` 단일 필드) 검증·정규화.
   - `sourceLabel(path: string, sources: ReadonlyArray<{ name?: string; path?: string }>): string`: 가장 긴 일치 소스 루트를 찾아 `sources/<name>/<rel>`(v2 단일 소스는 `source/<rel>`)로 변환.
   - `agentDirectories(provider, mode, sources): string[]`: 매핑된 모든 소스 경로를 중복 없이 정렬·반환.
   - `sourceNoticeSummary(sources: ReadonlyArray<ProjectSource>, home: string | null)`: 문제 소스 0개 / 1개 / N개별 문구 및 액션 모델 계산.

## 포맷 변경
- **`.doan/config.json`**:
  - 신규 `schema/config.v3.schema.json` 추가(`v: 3`). `sources` 배열에 `maxItems` 제한을 제거(또는 합리적 상한, 예: 32)하고, 각 항목을 `{ "name": "<slug>", "remote": "github.com/<owner>/<repo>" }`로 정의(`additionalProperties: false`, `required: ["name", "remote"]`).
  - 기존 `schema/config.v1.schema.json`, `schema/config.v2.schema.json`은 수정하지 않고 유지.
  - CLI 쓰기 규칙: 소스가 없으면 `v1`, 기존 단일 `v2` 설정에서 소스 추가가 없으면 `v2` 유지, 다중 소스(또는 `--source-name` 지정) 시 `v3`로 기록. `v2`→`v3` 승격 시 기존 첫 소스에 `DefaultSourceName`을 부여하고 `tokenCss`/`serve`의 `.doan/source/` 접두사를 `.doan/sources/<first-name>/`로 변환하며 `guidance`에 캔버스 링크 갱신 안내를 반환한다.
  - TS(`app/src/formats/validate.ts`)와 Go(`cli/internal/formats/validate.go`)가 공유하는 픽스처 `schema/fixtures/config-v3/{valid,invalid}/*.json` 추가.
- **머신별 매핑 파일 (`<common git dir>/info/doan-source`)**:
  - Go 전용 내부 파일(JSON Schema 외부). `v: 1` 단일 형식은 읽기 호환 유지, 쓰기 시 `v: 2` (`{ "v": 2, "sources": [{ "remote": "...", "path": "/abs/path" }] }`)로 기록.
  - 공유 설정에서 소스를 제거해도 다른 워크트리가 같은 `remote`를 참조할 수 있으므로, 기존 규칙(ARCHITECTURE §12 'Linked source')을 유지해 매핑 파일의 항목은 보존한다.
- **`doan ls --json` / `doan config --json`**:
  - `cli-envelope.v1` 유지(`result` 내부 확장). `ls`는 설정된 소스가 있을 때 `sources: [{ name?, remote, state, path?, scope }]`를 반환하며, `v2` 단일 소스 프로젝트에서는 기존 소비자 호환을 위해 `source` 필드도 함께 반환한다.

## 컨벤션 및 `doan check` 영향
- ARCHITECTURE §1 Convention 6·7 확장:
  - 다중 소스 프로젝트에서는 `data-doan-implements`, `tokenCss`, `serve`에 `.doan/sources/<name>/<path>`를 사용하고, `.doan/canvases/home.html`에서 상대 경로 `../sources/<name>/...`로 링크한다.
  - `source_not_mapped` 경고: `path`를 `.doan/sources/<name>/`(v2 단일 소스는 `.doan/source/`)로 보고해 어느 소스가 미매핑인지 구분한다. 미매핑 소스를 참조하지 않는 캔버스와 다른 매핑 소스의 토큰 검사는 정상 실행한다.
- `doan skill` 가이드(`cli/internal/cli/skill.md`) 갱신 후 `skillOutputBudget`(22,000 B) 테스트 통과 필수.

## 구조적 결정 영향
- **서빙 범위 및 샌드박스 iframe (ARCHITECTURE §3)**: 기존과 동일하게 명시적 `tokenCss`/`serve` 항목만 서빙하고, 소스별 독립 `scope`와 세그먼트 단위 `O_NOFOLLOW` / realpath 격리, `.git`·`.env*`·소스 측 `.doan` 메타데이터 차단을 모든 소스에 적용한다. 공유 설정에는 GitHub `remote`와 `name`만 저장하고 로컬 경로는 절대 넣지 않는다.
- **Git 명령 제한 (PRODUCT §3 Out of scope 6)**: 새로운 Git 명령을 추가하지 않는다. 기존 읽기 전용 Git 메타데이터 파서와 동의 기반 `git init`만 유지한다.
- **에이전트 Fence (ARCHITECTURE §7)**: Doan `userData` 보호와 소스 폴더 격리 정책을 유지한다. Codex `doan-workspace` 프로필 및 `writableRoots` 인코딩은 다중 경로에서도 리터럴 인코딩 불가 경로가 있으면 프로필 없는 `workspace-write` + `writableRoots`로 안전하게 폴백한다.

## 과거 포스트모템 함정 (반드시 회피)
`docs/postmortem/2026-12.md`의 2026-12-01 세 건이 이번 피처 영역과 직접 겹친다:
1. **경쟁하는 소스 링크의 스냅샷 덮어쓰기 (`2026-12-01 — Competing first source links replaced the published identity`)**:
   - 모든 config 작성자와 다중 소스 추가/제거/교체는 프로젝트 디렉터리 락과 Git 공용 디렉터리 락을 잡은 뒤 최신 `config.json`과 `doan-source` 매핑을 **다시 읽고** 중복 `name`/`remote`·스냅샷 일치를 재검증한 뒤 발행한다.
   - 두 프로세스가 같은 스냅샷에서 서로 다른 소스를 동시에 추가하거나 첫 링크를 경합하는 테스트를 반드시 포함한다.
2. **불완전한 리모트 탐색 결과에서 확정된 리포지토리 선택 유실 (`2026-12-01 — Incomplete remote discovery discarded confirmed repository choices`)**:
   - `readSourceRepositories`와 `needsRepositoryChoice`는 다중 소스 추가(`Add repository`) 경로에서도 후보 목록과 함께 `complete` 플래그를 유지하며, 조건부 include로 불완전하지만 알려진 후보가 1개 이상일 때 명시적 선택 메뉴를 연다.
3. **Git 설정·include 편집 후 연결 소스 상태 정체 (`2026-12-01 — Linked source state stayed stale after Git config edits or repairs`)**:
   - `watch.ts`는 매핑된 소스뿐 아니라 **모든 알려진(미매핑·불일치 포함) 소스**의 Git 메타데이터, 일반 include 파일, 끊긴 심볼릭 링크 include 타깃의 부모 디렉터리를 소스별로 추적하고, 재구독 시 삭제된 타깃의 감시를 잃지 않도록 유지한다.

## PoC 의존성
- 없음. Claude Code `additionalDirectories`, Antigravity ACP `additionalDirectories`, Codex `writableRoots`는 모두 배열 인터페이스로 단일 소스 구현에서 이미 검증됐다.

## 참조한 디자인 프리셋
- `shape` (`doan design-skill shape --json` v0.1.35): 기존 Operate 화면(Project Settings, Overview 공지)의 시각 체계와 인터랙션을 그대로 확장하며, 새 시각 언어나 온보딩 단계를 발명하지 않는다.
