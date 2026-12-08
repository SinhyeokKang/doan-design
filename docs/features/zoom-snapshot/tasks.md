# zoom-snapshot — tasks

1단계(제스처 중 대체 표시)와 2단계(축소 LOD, 측정 게이트)로 나눈다. `/deliver bypass`는 한 번에 한 단계만 진행한다.

## 1단계: 줌 제스처

1. **PoC 1**: 방식 A(Web Animations로 transform 구동)와 방식 B(`capturePage` 스냅샷)를 survey 픽스처에서 측정한다. 측정 항목은 캔버스 프레임 누락, p95, 래스터 시간, `tile memory` 경고 수, 커밋 순간의 빈 프레임, B의 캡처 지연이다. 커밋 판정 방법과 `SETTLE_MS`를 정하고 design.md에 결과를 적는다.
   - 검증: `.scratch/` 프로브가 완료 표시와 함께 exit 0으로 끝나고, 숫자를 design.md 'PoC 의존'에 기록.
   - — 커밋 경계: `docs(feature): zoom-snapshot PoC 1 results` —
2. **순수 함수**: `zoomGesture.ts`(`step`, `isGestureTarget`, `commitReason`)와 `viewport.ts`의 `relativeTransform`, 적용 뷰 기준 좌표 변환 테스트를 먼저 쓴다(`/tdd`). 2026-12-02 `wheelAt` 앵커 회귀 테스트를 제스처 중 경우로 넓힌다.
   - 검증: `npm --prefix app test` (새 테스트 red 확인 뒤 green).
   - — 커밋 경계: `test:` / 구현 커밋 —
3. **셸**: `CanvasController`에 논리 뷰와 적용 뷰를 나누고, 제스처 진입, 갱신, 커밋, 즉시 커밋 지점을 연결한다. 방식 B를 고르면 main 캡처 IPC를 추가한다(Capture area 검증 재사용). 대체층 스타일을 `styles.css`에 넣는다.
   - 검증: `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint`. `exportViewer.test.ts`의 iframe 조상 clip 검사 green.
4. **런타임 확인**: survey 픽스처와 이 저장소 캔버스에서 핀치(20%→36%, 100%→380%), ⌘휠 연속, 메뉴 연타, 제스처 중 클릭·Find·리로드·창 크기 변경으로 즉시 커밋되는지, 커밋 뒤 화면이 같은 배율로 연 캔버스와 같은지, 빈 프레임이 없는지 확인한다.
   - 검증: `/runtime-test` (앱 stderr `tile memory` 경고 0 유지, 프로브 exit 0, 스크린샷).
5. **문서 (1단계 마감)**: PRODUCT §5 item 2 'Canvas view'에 줌 중의 보임(Q1 결정)을, ARCHITECTURE §3 'Canvas view'에 논리 뷰와 적용 뷰, 제스처, 커밋, 즉시 커밋 사유, 캔버스 좌표 규칙을 현재 규칙으로 적는다. BACKLOG 'Zoom re-raster' 항목을 지운다. 2단계를 하지 않으면 이 feature 디렉터리를 이 단계에서 지운다.
   - 검증: `/doc-check` 대상 문장과 코드 경로를 직접 대조하고, `node .agents/skills/verify/scripts/verify.mjs` PASS.

## 2단계: 축소 LOD (게이트)

6. **PoC 2**: 보드 전체가 들어오는 축소 상태에서 iframe을 숨기고 이미지로 대체했을 때의 GPU 메인 시간과 GPU 프로세스 메모리를 측정한다. 이득이 작으면 여기서 멈추고 BACKLOG 'Zoomed-out snapshot LOD'에 측정치를 남긴 뒤 이 디렉터리를 지운다. 이득이 크면 라이브로 돌아갈 입력 규칙을 사용자에게 묻는다.
   - 검증: 프로브 exit 0, 측정치를 design.md에 기록.
7. **순수 함수**: `lodState`(사용 여부, 다시 캡처할 조건, 라이브 복귀 입력) 테스트를 쓴다.
   - 검증: `npm --prefix app test`.
8. **셸과 런타임 확인**: 스냅샷 표시, 숨김, 다시 캡처, 라이브 복귀를 구현하고, 스냅샷이 같은 배율의 라이브 렌더링과 픽셀 단위로 같은지 확인한다.
   - 검증: `npm --prefix app test` · `typecheck` · `lint` · `/runtime-test` 픽셀 비교.
9. **문서 (마지막)**: PRODUCT와 ARCHITECTURE §3에 LOD 규칙을 현재 규칙으로 적고, BACKLOG 'Zoomed-out snapshot LOD'를 지운 뒤 `docs/features/zoom-snapshot/`을 지운다.
   - 검증: `node .agents/skills/verify/scripts/verify.mjs` PASS.
