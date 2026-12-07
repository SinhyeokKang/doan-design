# 코드베이스 감사 — 2026-12-07 (audit-loop 라운드 1)

- 실행 일자: 2026-12-07 (KST)
- 대상: `develop` HEAD `0145869ce`, 작업 트리 clean
- 범위: 코드베이스 전체 (CLI·schema·eval·runtime·CI, app main, renderer·preload·공유 모듈)
- 완료 상태: **중간 점검(interim).** 1차 웨이브(관점 4 × 모듈 그룹 3)와 2차 웨이브(파일 클러스터 5개 × 4관점)를 마쳤다. 사용자가 시간 문제로 이번 루프를 라운드 1에서 끝내기로 해서, 아래 '미검토 영역'을 채울 3차 웨이브는 돌리지 않았다.
- 원자료: `.scratch/audit/261207-r1/` (리뷰어 증거 파일 17개, git 제외)

## 미검토 영역과 실행 한계

- **실행 검증 없음.** 리뷰어는 테스트·빌드·실앱 probe를 돌리지 않았다. "의심"은 실행해야 확정된다.
- **추적하지 못한 파일**
  - main conversation: `dispatcher.ts`, `process.ts`, `permissionMode.ts`, `claudeRunMode.ts`, `prompt.ts`, `summary.ts`, `sessions.ts`, provider 명령 파일, `runners.ts`의 Claude query 내부, `service.ts`의 `submitOnce`·`sendNow`·steer·open-input 경로
  - main 기타: `prototypeScript.ts` 내부, `thumbnailWindow.ts`, `thumbnailRect.ts`, `viewerInspect.mjs`, v11 `render-start`의 소스 미연결 처리
  - renderer: SettingsAgents·SettingsPage·SettingsDialog·ProjectSettingsPage(L-G3-1 이후), `settingsSections`, `newConversationSettings`, `projectSettingsRules`, BuddyPicker, `quickOpen.ts`, `agentStep`/`onboardingView`, `ds/*.css`
  - eval: `eval/lib/transcript.ts` 300–1047행 (postmortem 2026-11-07·11-16·11-17 대조 미완)
  - 저장소 밖 설정: GitHub environment, tag ruleset, 액션 SHA와 upstream 태그 대조
- **적용 대상이 아니어서 구조만 본 것**: `schema/fixtures/**`, eval 시나리오 seed, 바이너리 자산, 디자인 프리셋 본문.

## 요약

| 등급 | 개수(중복 병합 후) |
|---|---|
| High | 0 |
| Medium | 25 |
| Low | 약 70 |
| 미결정 제품 질문 | 약 15 |

재발한 postmortem: 2026-12-06(renderer-fed 값 초기화, relative files, IME 에코), 2026-12-05(pending UI control 요청, 프로토타입 창 활성화), 2026-11-30(재시도 불가 거부의 fallback 문구), 2026-11-26(rename 후 삭제, bootstrap 대기, project_not_open 문구), 2026-11-19(project_not_open 문구, 클립 rect), 2026-11-20/26(eval 신호 정리), 2026-11-14(real-state 판정), 2026-11-13(prepare 중 Stop), 2026-11-05(MCP 상태 읽기 취소), 2026-11-29(드래그 예방 규칙), 2026-10-30(dialog 클래스 탐지), 2026-10-26(sparse 배열 검증 순서).

triage 표기: **[수정]** 사용자에게 보이지 않거나 문서화된 동작을 되돌리는 수정 → 라운드 1 conductor, **[BACKLOG]** 사용자 결정 필요, **[보고서]** 보고서에만 남김.

---

## Medium

### M1. renderer crash·reload 뒤에도 `linksRendererReady`가 true로 남는다 — G2-01 / M-G2-4-1 / L-G2-03 / L-G3-6 (contracts, lifecycle, maintainability) [수정]
- 트리거: main renderer가 crash 또는 reload된 뒤 restore가 끝나기 전에 `doan://` 링크, `doan open`, 앱 제어 UI 요청이 온다.
- 영향: 요청이 죽었거나 구독 전인 문서로 가고, 제어 요청은 `blocked` 대신 `accepted`로 영구히 남는다. thumbnail visibility mark도 남는다.
- 근거: `app/src/main/index.ts:237` 선언, `:966`에서만 true, 리셋 없음. `:195`, `:245`가 이 값을 게이트로 쓴다.
- 기대: POSTMORTEM 2026-12-06 "renderer-fed 값은 세 리스너에서 초기화". 2차 리뷰: 렌더러가 필요 없는 v6·v11까지 막지 않도록 게이트를 나눠야 한다.

### M2. `connectionChanged`가 claude·codex에만 전달된다 — M-G2-4-2 (maintainability) [수정]
- 영향: sign-out한 Copilot·Grok·Antigravity 대화가 계속 연결된 것으로 판정돼 `doan_send_message`가 대상으로 고를 수 있다. 계정 교체 뒤 ACP 명령 목록과 passthrough 판정이 이전 계정 것으로 남는다.
- 근거: `index.ts:1177` `for (const provider of ["claude", "codex"])`. 서비스 테스트는 `connectionChanged("copilot")`을 직접 호출해 배선을 확인하지 않는다.
- 기대: ARCHITECTURE 'Handoff' — sign-in된 provider의 대화만 대상.

### M3. 제어 문서 도구가 절대 경로를 거부한다 — K-01 (contracts) [수정]
- 근거: `doan_get_document`·`doan_inspect`·`doan_export`·Trash 도구가 절대 경로에 `document_not_shown`·`document_changed`·`not_found`로 답한다.
- 기대: POSTMORTEM 2026-12-06 (relative files) 재발.

### M4. `files`를 턴이 끝난 뒤 확인해 accepted 뒤 메시지 전체가 blocked된다 — K-02 (contracts) [수정]
- 근거: `doan_send_message`(explicit), `doan_start_conversation`(project form).

### M5. inspection이 쌓이면 v2 `start`·`status` 응답이 64 KiB를 넘는다 — A-01 (contracts, 의심) [수정]
- 영향: `bad_request` → CLI `internal_error`, 앱 재시작까지 실패.

### M6. `doan render`·`doan play`의 `project_not_open`에 폴더 경로가 없다 — CG1-1 (contracts) [수정]
- 근거: `cli/internal/cli/render_protocol.go:27-60,130-137`이 앱 문구를 그대로 넘긴다. `nextSteps`와 `skill.md:64`는 "메시지의 경로"를 비교하라고 한다.
- 기대: ARCHITECTURE §4 'CLI reader' "never the app's text", POSTMORTEM 2026-11-19·11-26 재발.

### M7. develop·main push CI가 대기 중에 취소된다 — CG1-3 (contracts) [수정]
- 근거: `.github/workflows/ci.yml:13-20`. `cancel-in-progress`는 PR에서만 켜지지만, 같은 group의 대기 중 run은 새 run이 오면 GitHub가 취소한다. job 없이 취소된 develop run 5건(예: 47617648153).
- 기대: ARCHITECTURE §9 'CI gate'.

### M8. eval fake app이 `playback.json` 없는 시나리오에서 render/play에 v1 `bad_request`로 답한다 — CG1-4 (contracts) [수정]
- 근거: `eval/lib/socket.ts:623,646`. 2026-12 라운드 R8e·W7에서 발생했지만 known condition으로 기록되지 않았다.

### M9. control-eval 신호 처리기가 실행 중인 judge를 죽이지 않는다 — LG1-1 (lifecycle) [수정]
- 근거: `eval/control/run.ts:147-151`. detached judge가 고아로 남고 Codex `auth.json` 링크가 든 `/var/tmp/doan-eval-judge-*`가 남는다.
- 기대: POSTMORTEM 2026-11-20·11-26 재발.

### M10. control-eval이 실행 중 새로 뜬 Doan.app을 사람의 앱으로 오인한다 — B-G1-1 (boundaries) [수정]
- 근거: `eval/control/runner/round.ts:119` `userAppPid ??=`. fail이 `undetermined`로 낮아진다. POSTMORTEM 2026-11-14 재발.

### M11. control-eval이 실제 사용 한도를 `setup_error`로 분류한다 — W2-cli W2C-2 (contracts) [수정]

### M12. check의 `ScanCSS`와 export의 `CSSRefs`가 CSS escape를 다르게 다룬다 — W2-cli W2C-1 (contracts) [수정]
- 영향: `@import url(my\ styles.css)`에서 거짓 `local_css_not_found`(exit 4). "check가 조용하면 export가 거절하지 않는다" 보장이 깨진다. parity 테스트에 escape 케이스가 없다.

### M13. 내보낸 viewer에서 iframe `load` 전 inspect-mode 명령이 사라진다 — W2-cli W2C-3 (lifecycle, 의심) · 사용자 영향 [수정]

### M14. 로그인 링크 파일에 다른 에이전트가 링크를 덧붙일 수 있다 — B2-1 (boundaries, 의심) [수정]
- 근거: `doan-auth-link-*`가 OS 임시 폴더에 있고 fence가 `(allow default)`. main은 아무 loopback redirect를 받고 renderer가 첫 링크를 연다.
- 수정 방향: 링크 파일을 에이전트가 쓸 수 없는 위치로 옮기거나 redirect를 provider별로 검증한다. 화면 흐름은 바뀌지 않는다.

### M15. Antigravity 재사용이 실제 HOME의 `mcp_config.json` stdio 서버를 그대로 복사한다 — B2-2 (boundaries) [BACKLOG]
- 다른 provider의 에이전트가 이 파일에 심은 명령이 Antigravity 프로필 fence 안에서 실행된다. 복사 범위는 제품 결정이다.

### M16. ACP 전송 중 Stop·sign-out·quit 뒤에도 `session/prompt`를 보낸다 — L-G2-01 (lifecycle) [수정]
- 근거: `conversation/acpRunner.ts:170-178`. POSTMORTEM 2026-11-13 "Stop during prepare"의 runner 단계 재발.

### M17. Claude 계정 교체 뒤 MCP logout이 중단되면 재시도되지 않는다 — L-G2-02 (lifecycle, 의심) [수정]
- 근거: `agentAuth/manager.ts:205-217`, `mcpConnectors/service.ts:519-558`.

### M18. Project Settings가 `project_config` 제어 요청을 집기 전에 언마운트되면 요청이 영구히 남는다 — L-G3-1 (lifecycle) [수정]
- 영향: 이후 모든 제어 요청이 `ui_busy`. POSTMORTEM 2026-12-05 재발. `ProjectSettingsPage.tsx:80-84,433`, `App.tsx:2282,2264`.

### M19. 전송 준비 중 Edit and resend → Replace가 진행 중 전송의 첨부를 지운다 — L-G3-2 (lifecycle, 의심) [수정]
- 영향: `attachment_missing`로 실패하고 안내가 없다. `conversationStore.ts:439-440`.

### M20. IME 조합을 끝낸 Esc·Return 에코를 거르지 않는 필드 — M3-1 (maintainability, 의심) · 사용자 영향 [수정]
- `QuickOpenDialog.tsx:172-185`, `AnswerPopover.tsx:65-81,144-149`, `Onboarding.tsx:717`. POSTMORTEM 2026-12-06 재발.

### M21. 재시도해도 성공할 수 없는 거부가 "Try again" fallback을 만난다 — M3-2 / G3-C1 (contracts, maintainability) [수정, 문구 소폭]
- `queue_limit`(ARCHITECTURE:835 정의, renderer 미매핑), `credential_override`(시작 화면만 설명). `dockedRules.ts:165`. POSTMORTEM 2026-11-30 재발.

### M22. 캔버스가 `layout` 메시지 `href`를 위조해 열린 캔버스를 바꿀 수 있다 — B3-1 (boundaries, 의심) [수정]
- `CanvasController.ts:2423` `markShown`. `selection:set`, `doan active`, 패널 대화 대상이 위조 경로를 따른다. ARCHITECTURE §3 'Untrusted messages'.

### M23. 시작 복원이 옛 경로의 다른 캔버스를 연다 — SB-1 (W2-renderer) · 사용자 영향 [수정]
- `lastByRoot`의 `remember`가 먼저 `lastPath`를 채우고, 복원은 view가 있으면 row를 넘기지 않는다.

### M24. 긴 Codex 대화가 다시 이어지지 않을 수 있다 — W2-conv W2C-1 (의심) · 사용자 영향 [수정]
- `thread/resume`에 `excludeTurns`를 보내지 않아 전체 히스토리가 한 줄로 온다. 4 MiB 줄 상한(`runners.ts:153`, `acp.ts:40`)을 넘으면 이후 send가 모두 실패한다. 로컬 세션 파일 3,125개 중 119개가 4 MiB 초과.

### M25. 썸네일 staleness 서명이 연결 소스 파일을 보지 않는다 — W2M-R1 · 사용자 영향 [수정]
- 소스 토큰을 고치거나 연결해도 미리보기가 재시작 뒤에도 갱신되지 않는다.

### M26. 커밋 없는 navigation 시작이 표시 문서 증명을 버린다 — W2M-S2 (의심) · 사용자 영향 [수정, 실행 확인 먼저]
- fragment ⌥-클릭·거부된 링크 뒤 inspector가 계속 `unavailable`.

### (기존) busy 거부의 nextSteps 불일치 — M-G1-4 — 이미 `docs/BACKLOG.md` Known defects에 있다.

---

## Low

### 수정 배치에 넣은 것 [수정]
- **main 배선**: G2-02 separate-folder setup이 CLI 코드를 `init_failed`로 뭉갬(`index.ts:1267`, `--git-init` 뒤 ENOTEMPTY가 `cleanup_failed`로 덮임 포함) · B2-7 어떤 창도 부를 수 없는 `onboarding:check` 핸들러 · L-G2-06 교체된 prototype 창 close가 새 창 thumbnail visibility를 지움(의심) · L-G2-05 will-quit 중 control.sock 비동기 close(의심).
- **제어 도구**: K-03 control 첨부의 `not_image`·`not_file`·`unreadable`이 `attachment_missing`로 바뀜 · A-02 retire된 operation `cancel`이 `operation_not_found` · W2M-R2 grace 중 저장 실패에도 `doan_mark_read`가 `marked`.
- **canvas main**: W2M-S1 Locate가 클립 안 된 박스로 하이라이트(POSTMORTEM 2026-11-19) · R-03 텍스트 선택·frames rect 미클립 · B2-6 `inspector.ts:39` 검증 후 spread(POSTMORTEM 2026-10-26) · R-04 comment-anchor visibility 고정 테스트 소실.
- **CLI·CI**: CG1-2 / B-G1-2 render·play가 `DOAN_RUNTIME`·`TMPDIR`를 본문에서 캔버스 검사 뒤 읽음(§4·§12) · W2C-11 `.gitattributes` 추가 조건이 ARCHITECTURE와 코드에서 다름(문서를 코드에 맞춤) · LG1-2 `busyRetry` 마지막 시도 대기 잘림(POSTMORTEM 2026-11-26).
- **eval**: CG1-5 fake v10 `read`가 chunk 경계 아닌 offset을 받음 · LG1-3 `stopLeftoverProviders`가 시작 시각 확인 없이 pid 종료 · LG1-5 락 전에 라운드 폴더 생성 · B-G1-3 judge에 MCP 격리 없음 · B-G1-4 control-eval judge가 real-state 창 밖 · B-G1-5 seed 리셋 git이 `--git-dir`/`--work-tree` 미고정 · W2C-5 tee 청크별 디코드로 한국어 깨짐 · W2C-6 fixture 민감정보 검사가 최상위 5개만 · M-G1-2 control-eval이 앱 control server 이름을 복제 · M-G1-3 `PLAY_WINDOW_TITLE` 비교가 문자열 고정.
- **auth·MCP**: L-G2-04 / W2A-1 sign-in 취소 뒤 중단된 커넥터 상태 읽기·logout 재시도·정리가 다시 돌지 않음(POSTMORTEM 2026-11-05) · B2-5 `removeProfile`, W2M-O5 클론 정리가 에이전트가 쓸 수 있는 트리를 제자리에서 재귀 삭제(POSTMORTEM 2026-11-26) · B2-4 Codex pending MCP logout이 fence 없이 돌고 `.env`를 지우지 않음(의심).
- **conversation main**: C-03 Antigravity 다중 질문 답 조립이 32,768자를 넘어 거부 · W2-conv W2C-3 `codexSessionExists`가 첫 줄 64 KiB만 읽음(현재 헤더 28.5 KiB) · W2-conv W2C-4 ARCHITECTURE 'Report turn' 모순.
- **renderer**: L-G3-4 composer 이미지 썸네일 blob URL 미해제 · L-G3-5 Keep draft 뒤 재발급 첨부 id 잔류 · L-G3-10 Attach 창 사이 삭제된 대화의 draft 부활 · ST-1 제어 `begin()` reject 시 Settings 확인 창 잠김 · SB-3 사이드바 메뉴 포커스 복귀가 `.ob-overlay` 클래스로 dialog 탐지(POSTMORTEM 2026-10-30) · W2R-1 `}`+chip+`}`에서 Send가 켜지지만 main이 거절 · W2R-2 붙여넣은 chip 검증 차이 · CC-3 `controlText` surrogate 절단 · CC-4 `inspectorRows` 주석.
- **viewer**: W2C-8 inspector 폭 드래그에 2026-11-29 예방 규칙 누락(의심) · W2C-9 비활성 "Zoom to selection"이 활성처럼 보이고 포커스를 받음.

### 보고서에만 남긴 것 [보고서]
- 실행 확인이 먼저 필요한 의심: L-G3-7·8·9, W2R-3, CC-2, PT-1, SB-4, W2M-S3·S4, W2M-P3, W2C-7, W2C-10, B2-3(control key가 argv에 실림), R-02(play iframe 주입 순서).
- 사용자 영향이 있고 결정이 필요한 Low: C-04 reply-question 답이 `/compact` 같은 명령으로 판정됨 · W2-conv W2C-2 한 턴의 project-form 요청이 `"@project"` 예산 하나를 공유 · W2A-2 sign-in이 준비되지 않은 agent에서 URL 서버 Remove가 항상 실패 · W2M-P1 `doan_change_prototype` back·forward·choose가 프로토타입 창을 활성화(POSTMORTEM 2026-12-05) · W2M-P2 소스 미연결 프로젝트의 play 허용 · W2M-O1·O3·O4 onboarding 거부 문구 · CC-1 find bar의 캔버스 정체성(경로 vs id) · W2R-4 예전 `conversation.archived` 처리 · L-G3-3 prototype Delete 확인 창 대상 상실 · G3-C2 ui-state 64 KiB 상한과 `conversationByCanvas` 누적.
- eval·하네스 결정: LG1-4 사용자 Doan.app이 켜져 있으면 `/agent-eval` real-state 실패 · `app/runtime/real-state.ts:118`의 `$HOME` 추적 · fuse `grantFileProtocolExtraPrivileges`·`enableCookieEncryption` 미설정 · W2-cli 미결 4건(declarative shadow DOM, `rgb(var())`, judge 사용 한도, `@namespace` URL).
- 유지보수: CG1-6 `İ` 대소문자 변환 Go/TS 차이(APFS에서 노출 없음) · M-G1-1 CLI `conversationRefused`의 control tool 이름 하드코딩 · M3-3 / SB-2 renderer 규칙 중복(`sameCanvas` 세 벌, worktree 카드 규칙 세 벌) · B-G1-6 `test-build.yml` 주석 · R-01 `checkRefusalAllowed`가 앱의 `selector_invalid`·`render_failed`를 받지 않음(현재 CLI로는 미발생) · 문서 drift A-03·A-04·C-01·C-02·R-05·L-G2-4-3·W2A-3 · postmortem 낡은 검색식(2026-12-05 MCP reload, 2026-11-26, 2026-11-09, 2026-10-24, 2026-11-16 Antigravity status).

---

## 커버리지

| 모듈 | 계약 | 경계 | 수명주기 | 유지보수 |
|---|---|---|---|---|
| cli/** · schema | C-G1 · W2-cli | B-G1 | L-G1 · W2-cli | M-G1 · W2-cli |
| eval/** · app/runtime · CI | C-G1 · W2-cli | B-G1 | L-G1 · W2-cli | M-G1 · W2-cli |
| main 핵심(index·control·serve·window) | C-G2 · W2-main | B-G2 · W2-main | L-G2 · W2-main | M-G2 · W2-main |
| main conversation | C-G2 · W2-conv(일부 미도달) | B-G2 · W2-conv | L-G2 · W2-conv | M-G2 · W2-conv |
| main agentAuth·mcp·setup·update | C-G2 · W2-auth | B-G2 · W2-auth | L-G2 · W2-auth | M-G2 · W2-auth |
| renderer·preload·공유 | C-G3 · W2-renderer(Settings 일부 미도달) | B-G3 | L-G3 · W2-renderer | M-G3 · W2-renderer |

각 셀의 파일별 추적 상태는 `.scratch/audit/261207-r1/*.md` 끝의 coverage 표에 있다.

## 라운드 1 결과

사용자 지시로 루프는 라운드 1에서 끝냈다(라운드 2·3 미실행). conductor 10개(Claude 8, Gemini 2)의 PR을 모두 리뷰하고 develop에 squash 머지했다.

| PR | 배치 | 고친 발견 | 리뷰에서 되돌린 것 |
|---|---|---|---|
| #546 `57f365ca6` | CLI·CI | M6, M7, M12, CG1-2, LG1-2, W2C-11 | — |
| #547 `b89e18556` | conversation 러너 | M16, M24, C-03, W2C-3(conv), W2C-4(conv) | — |
| #548 `ac4052855` | main 배선 | M1(게이트 분리 포함), M2, G2-02, B2-7, L-G2-05, L-G2-06 | — |
| #549 `a03b7289d` | renderer composer | M19, M21, L-G3-4, L-G3-5, L-G3-10, W2R-1, W2R-2 | PRODUCT에 "준비 중 Edit and resend 숨김"을 넣은 수정 → 보이는 변화 없이 다시 고침 |
| #550 `1fd4dfb40` | canvas main | M25, W2M-S1, R-03(텍스트 범위), B2-6, R-04 | — |
| #551 `8b6917c93` | renderer shell | M18, M20, M22, M23, ST-1, SB-3, CC-3, CC-4 | 새 iframe에서 `committedUrls`를 비우지 않던 M22 우회 경로 |
| #552 `c7eff50f6` | eval 러너 (Gemini Neon) | M8–M11, eval Low 10건 | 사용 한도 오분류, 판정 없는 record의 real-state 창 |
| #553 `181a821da` | auth 경계 | M14, M17, L-G2-04/W2A-1, B2-4, B2-5, W2M-O5 | Codex 권한 프로필에 빠지던 `agent-auth/tmp`, 고아 `added` 파라미터 |
| #554 `c94e42402` | 제어 도구 | M3, M4, M5, K-03, A-02, W2M-R2 | id 지정 `status`의 빈 목록 회귀, 남은 절대 경로 인자 3곳 |
| #555 `d9bfd5dff` | exported viewer (Gemini Hydrogen) | M13, W2C-8, W2C-9 | Space를 누른 채 reload할 때 pan 상태가 남던 회귀 |

- 재현되지 않아 고치지 않은 것: M26(W2M-S2), G2-02의 ENOTEMPTY 부분.
- 미루어 BACKLOG로 간 것: R-03의 layout `frames` rect, Locate `clip`의 absolute 탈출, 긴 목록 텍스트 드래그 비용, CDP 없을 때 형제 캔버스 링크, 느린 첫 문서의 viewer 링크 이동(Known defects); Locate가 찾았지만 가려진 대상을 알리는 방식(Undecided); B2-2(Undecided).
- 리드 확인: develop push CI는 연속 머지 중 취소된 run이 없었다(M7 확인). `1fd4dfb40`의 push gate는 shard 2에서 `ShellSidebar.menus.dom.test.ts` 'a file change that moves the focused row keeps focus on it'의 type-ahead 대기가 시간 초과로 실패했다. 다음 커밋들의 gate와 로컬 5회 단독 실행은 통과해 runner 부하의 flake로 판단했다.

### 미검증으로 남은 것
- 실제 한국어 IME 입력(M20), 실제 앱의 M18·ST-1·M19, viewer의 네이티브 드래그와 forced-colors(M13·W2C-8·W2C-9): 단위·DOM 테스트만. 이 머신에서 확인할 수 있지만 시간 문제로 하지 않았다.
- Antigravity 실제 턴(M16, C-03)과 sign-in 뒤 vault 저장(M14): BACKLOG 'Not verified in the real app'에 기록.
- `/agent-eval`은 바뀐 CLI 출력에 닿는 시나리오가 없어 돌리지 않았다(#546). `/control-eval`은 #554가 영향받은 시나리오를 두 번 돌렸다(C5, C11, C12b, C13–C15; 재실행 C12b, C13).

### 사용자 결정 반영 (2026-12-07)

라운드 1 뒤 사용자가 결정 8건을 내렸고, conductor 4개(Gemini 3, Claude 1)의 PR로 구현해 머지했다. 리뷰에서 리드가 정한 세부: box 없는 숨은 대상은 가장 가까운 box 조상(없으면 frame)에 점선, 프로젝트 새 대화 start는 턴당 프로젝트마다 1회, real-state `undetermined`는 `/Applications/Doan.app`의 userData 변경에만.

| PR | 결정 |
|---|---|
| #556 `cc7dde81a` | Locate 숨은 대상 점선 외곽선, find bar는 캔버스 ID를 따름, `doan_change_prototype`이 창을 활성화하지 않음 |
| #557 `c36550192` | Antigravity reuse는 URL 서버만(기존 프로필 사본도 실행 시 정리, 필드 허용 목록), 준비되지 않은 sign-in의 Remove 건너뜀 |
| #558 `173e35bd3` | 질문 카드 답은 항상 텍스트, 프로젝트 대상 제어 요청은 대상 대화마다 1회 |
| #559 `74683d55a` | eval·runtime real-state가 사용자 앱 자신의 변경을 `undetermined`로 판정, 코드 주석 drift 3건 |

최종 확인: develop `173e35bd3`에서 `verify.mjs --eval` PASS(14단계), develop push CI success.
