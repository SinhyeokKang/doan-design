# zoom-snapshot — tasks

1단계(줌 제스처)와 2단계(축소 LOD, 게이트)로 나눈다. `/deliver bypass`는 한 번에 한 단계만 진행한다.

## 1단계: 줌 제스처

1. **PoC 1**: design.md 'PoC 의존'의 변형(`style`, `will-change`, A1 `scrub`, A2 `paused`, A3 `effect`)을 선행 조건에 맞춰 측정하고, 채택 기준으로 하나를 고른다. `isGestureTarget` 기준값을 정하고, `SETTLE_MS` 후보를 사용자에게 확인받는다. 하나도 기준을 넘지 못하면 BACKLOG 'Zoom re-raster'에 측정치를 더하고 6번(2단계 게이트)으로 간다.
   - 검증: `.scratch/` 프로브가 완료 표시와 함께 exit 0으로 끝나고, 변형별 3회 수치와 고른 변형, 기준값, `SETTLE_MS`를 design.md에 기록.
   - — 커밋 경계: `docs(feature): zoom-snapshot PoC 1 results` —
2. **순수 함수**: `zoomGesture.ts`의 `step`, `isGestureTarget`, `opensGesture`, `commitReason`, `midCommit` 테스트를 먼저 쓴다(`/tdd`). 다음 경우를 넣는다.
   - 배율 한계에 막힌 입력(열지도 연장하지도 않음)
   - 진입 금지 상태(텍스트·선택 드래그, Picker, Capture area, Option 측정, Space·Hand 드래그, 리로드 hold, 로딩·실패·너비 없음)
   - 프레임 없는 캔버스(보드 면적으로만 판정)
   - 2배와 1/2 경계의 중간 커밋
   - 제스처 중 즉시 커밋 사유 각각
   - 커밋 전 캔버스 닫힘과 dispose
   - `SETTLE_MS` 만료 전 새 입력(연장)
   - 2026-12-02 `wheelAt` 앵커 회귀 테스트를 제스처 중 경우로 넓힌다.
   - 검증: `npm --prefix app test` (새 테스트 red 확인 뒤 green).
   - — 커밋 경계: `test(renderer): zoom gesture rules` —
3. **셸**: `CanvasController`에 제스처 진입, 애니메이션 값 갱신, 커밋(인라인 쓰기와 cancel을 한 태스크에서), 중간 커밋, 즉시 커밋 지점, 커밋 뒤 호버·측정 재계산을 연결한다. `zoomControl.ts`와 `canvasTool.ts`의 단계 줌을 제스처 입력으로 표시한다.
   - 검증: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint`, `git diff --stat`에 `cli/internal/export/viewer`와 프로토타입 창 파일이 없음.
   - — 커밋 경계: `perf(renderer): drive large-canvas zoom gestures with one compositor animation` —
4. **런타임 확인**: spec 완료 조건 1–7을 survey 픽스처와 이 저장소 캔버스에서 확인한다. 다음 경우를 포함한다.
   - 핀치(20%↔36%, 100%→380%), ⌘휠 연속, ⌘=/⌘- 연타
   - 제스처 중 클릭, 키, Find 이동, 리로드, 캔버스 전환, 창 크기 변경, 패널 접기, Following 이동
   - Capture area, Picker, 텍스트 드래그, Hand·Space 팬 중의 줌(제스처를 열지 않음)
   - 빈 캔버스와 작은 캔버스(보임이 그대로)
   - 결과 비교: 같은 배율로 연 캔버스와 스크린샷 비교(영역 픽셀 차이 0.5% 이하)
   - 검증: `/runtime-test`. 프로브 exit 0, 앱 stderr `tile memory` 경고 0, 완료 조건 1의 수치(누락 중앙값 기준선 50% 이하, p95 50 ms 이하, `actionMs` 3.6초 이하)를 기록.
5. **문서 (1단계 마감)**: 다음을 현재 규칙으로 적는다.
   - PRODUCT §5 item 2 'Canvas view'에 줌 중의 보임과 적용 대상
   - item 4의 호버 재계산 사유에 제스처 커밋
   - ARCHITECTURE §3 'Canvas view'에 제스처 규칙
   - BACKLOG 'Zoom re-raster' 항목을 지운다.
   - feature 디렉터리는 2단계 판단(6번)까지 남긴다.
   - 검증: 문서가 가리키는 코드 경로를 `rg`로 확인하고, `node .agents/skills/verify/scripts/verify.mjs` PASS.
   - — 커밋 경계: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …` 문서마다 하나 —

## 2단계: 축소 LOD (게이트)

6. **PoC 2**: 보드 전체가 들어오는 축소 상태에서 iframe을 숨기고 이미지로 대체했을 때의 GPU 메인 스레드 시간과 GPU 프로세스 메모리를 survey 픽스처로 3회 잰다(memory-infra).
   - 게이트 미달(둘 다 30% 미만 감소)일 때:
     - BACKLOG 'Zoomed-out snapshot LOD'에 측정치를 남긴다.
     - `docs/features/zoom-snapshot/`을 지운다.
     - 검증: BACKLOG 문장과 측정치 확인, `node .agents/skills/verify/scripts/verify.mjs` PASS.
     - 커밋: `docs(BACKLOG): …`, `docs(feature): remove zoom-snapshot`.
   - 게이트 통과일 때:
     - 라이브 복귀 입력, 프레임 단위 호버, 캡처 방법, IPC를 사용자에게 묻고 design.md에 적는다.
     - 검증: 프로브 exit 0, 수치와 결정을 design.md에 기록.
     - 커밋: `docs(feature): zoom-snapshot PoC 2 results`.
7. **순수 함수**: `lodState` 테스트를 쓴다(스냅샷 사용 경계, 다시 캡처할 조건: 리로드·DPR·창 크기, 라이브 복귀 입력).
   - 검증: `npm --prefix app test`.
   - — 커밋 경계: `test(renderer): zoomed-out snapshot rules` —
8. **셸과 런타임 확인**: 스냅샷 표시, iframe 숨김, 다시 캡처, 라이브 복귀를 구현하고, 스냅샷이 같은 배율의 라이브 렌더링과 같은지(영역 픽셀 차이 0.5% 이하) 확인한다. 캡처 IPC를 넣으면 `captureRequest` 검증과 sender 검사를 main 테스트로 고정한다.
   - 검증: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint` · `/runtime-test`.
   - — 커밋 경계: `perf(renderer): draw a snapshot when the whole board fits` —
9. **문서 (마지막)**: PRODUCT와 ARCHITECTURE §3에 LOD 규칙을 현재 규칙으로 적고, BACKLOG 'Zoomed-out snapshot LOD'를 지운 뒤 `docs/features/zoom-snapshot/`을 지운다.
   - 검증: 문서가 가리키는 코드 경로를 `rg`로 확인하고, `node .agents/skills/verify/scripts/verify.mjs` PASS.
   - — 커밋 경계: 문서마다 하나, 마지막에 `docs(feature): remove zoom-snapshot` —
