# 오케스트레이션: sidebar-virtualization

- 원본: [spec.md](./spec.md), [design.md](./design.md), [tasks.md](./tasks.md)
- 시작 해시: `cb7c903c7` (origin/develop, PR #515 행 동작 포함)
- 통합 브랜치: `feat/sidebar-virtualization` (lead가 만듦), PR 대상 develop

## 결정 기록

- 방식 B + 시계 tick 수정 — 사용자 확인(design.md).
- 평평한 트리에서 대화 목록 그룹 이름과 폴더 `aria-owns`를 어떻게 유지할지 — 지휘자 판단: 구현 batch(SB)가 정한다. 기준은 spec의 스크린 리더 조건(이름, 레벨, 펼침, 위치, 그룹 이름이 지금과 같게 읽힘)이고, 8번 CDP 접근성 트리 비교로 확인한다.
- 캡처 고정 데이터 — 지휘자 판단: CAP가 데이터 생성 스크립트와 표본 행 선택을 캡처 디렉터리에 함께 남기고, RT가 같은 스크립트로 다시 만든다.
- 파일 변경으로 포커스한 행이 움직일 때 — 사용자 결정: 지금 동작 유지(포커스만 유지, 스크롤 없음). spec 완료 조건 문장을 고쳤다.
- SB 리뷰(Opus medium): 🔴 0, 🟡 3, ⚪ 5. 🟡1(데이터 이동 때 앵커가 따라감)·🟡2(측정 보정이 포커스 행을 밀어냄)·⚪1·⚪3을 SB 수정 1회차로 보냈다. 4px 미만 누름은 `within` 고정으로 이미 덮인다는 리뷰 판단에 따라 고치지 않고 8번에서 한 번 확인한다.
- 8번 스크롤 측정 미달(중앙값 67ms, 83/67/67, 60Hz 화면; 펼침 56ms 통과, DOM 1301) — 사용자 결정: 원인을 프로파일한 뒤 최적화 여부를 정한다. RT가 코드 변경 없이 프로파일하고 check 2를 이어서 한다.
- 프로파일 결과(긴 작업 52–73ms: 그려진 행 전부 재렌더 ~30%, 보정 effect의 두 번째 동기 렌더 ~40%, 대화 찾기 O(대화×캔버스) ~17%) — 사용자 결정: 셋 다 고치고 다시 잰다(SB 수정 3회차).
- 사이드바 오류 줄(Details) — 사용자 결정: 확정된 초안 `sidebar-row-marks`가 오류 줄을 행 slot의 경고 아이콘으로 바꾸므로 여기서 고치지 않는다. `5af9b65f8`을 되돌리고, 180px에서 오류 행이 그려질 때만 가로 스크롤바 띠가 생기는 것은 그 기능이 들어올 때까지 한계로 둔다.
- 1000행 동작 확인(check 2): 29개 중 28개 통과, 페이지 잠김으로 드래그 취소는 probe로 재현하지 못해 단위 테스트에만 기댄다.
- 3회차 리뷰(Opus medium): 🔴 0, 🟡 0, ⚪ 5. ⚪1(목록 위치가 version에 없음)·⚪4(memo 갱신 테스트)는 SB 수정 4회차로, ⚪2(칩 지운 뒤 행 draggable이 늦게 갱신)·⚪3(드래그 중 행 재렌더, 이전과 같음)·⚪5(창 크기 변경 클램프는 프레임 안에서 다시 그리지 않음)는 한계로 둔다.
- PR #518(`sidebarRowActions.ts`, `ds/surfaces.css`, export viewer CSS)과 겹치지 않게 그 파일들은 건드리지 않는다. 필요하면 #518이 들어간 뒤 origin/develop을 병합한다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 | 상태 |
|---|---|---|---|---|---|---|
| CAP | tasks 3 | `.scratch/runtime-test/sidebar-virtualization/`만 (코드 없음) | 없음 | Sonnet high — 단계는 많고 판단은 적다 | 220/180/360px 캡처 파일과 생성 스크립트 존재 | 끝남 — 지휘자 checkout `.scratch/runtime-test/sidebar-virtualization/before/`, 39/39 표본, 재실행 동일, real-state 같음 |
| CLK | tasks 5 | `conversationList.ts`, `conversationList.test.ts` | 없음 | Sonnet medium — 한 함수의 조건 분기 | 테스트 커밋 red(새 테스트만), 수정 커밋 `npm --prefix app test` 통과 | 통합 `4b6c388fc`, `bfb9e8f3f` — red 1/21193, 수정 뒤 verify PASS. 리뷰는 SB 리뷰에 함께 |
| SB | tasks 4, 6, 7 | `ShellSidebar.tsx`, `ShellSidebar*.test.tsx`, `useProjectDrag.ts`, `projectOrder.ts`(+테스트), `styles.css` 사이드바 부분, 새 순수 함수 모듈과 테스트 | 없음(내부 4 → 6 → 7 순서) | Opus medium — 접근성·포커스·드래그가 얽혀 틀리면 사이드바 규칙이 깨진다 | 4: develop에서 test 통과, 6: 새 테스트만 red, 7: `verify.mjs` 통과 | 대기 |
| RT | tasks 8 | `.scratch/`만 | CAP, CLK, SB 통합 | Opus medium — 측정 해석과 접근성 비교 판단 | `/runtime-test` 항목 통과, real-state 전후 같음, 스크롤 최장 프레임 ≤ 50ms | 끝남(`3c30fdf10` 기준) — 스크롤 최장 프레임 33.4ms(33.4/32.7/33.7, 60Hz), 펼침 long task 66ms, DOM 1301. 수십 행 220/360px 스크린샷 바이트 동일, AX 값 같음. 1000행 동작 28/29 통과, 페이지 잠김 드래그 취소는 실행 못 함 |
| DOC | tasks 9 | `docs/ARCHITECTURE.md`, `docs/design/shell.md`, 이 디렉터리 삭제 | RT | 지휘자 | ARCHITECTURE 재확인, `verify.mjs`, 디렉터리 없음 | 대기 |

리뷰: SB 통합 전 독립 리뷰 worker(Opus medium, `/code-review`), CLK는 Sonnet medium 리뷰.

## 파일 겹침과 순서

- CAP, CLK, SB는 파일이 겹치지 않아 병렬. CAP만 GUI를 띄운다(SB, CLK는 jsdom 테스트뿐).
- RT는 세 배치를 통합한 뒤 시작한다. 8번에서 스크롤이 50ms를 넘으면 범위를 넓히지 않고 멈춰서 사용자에게 보고한다.

## 캡처 한계 (CAP)

- 잡지 못한 상태: 예약, 대화 기반 작업 중, 읽는 중 spinner, "new" 표시, hover, 키보드 포커스, 열린 메뉴, 드래그, 다크·강제 색상·줌. 8번이 1000행 프로젝트에서 동작으로 확인한다.
- posinset/setsize는 CDP가 주지 않아 AX 구조에서 계산했다.
- 캡처 중 설치된 Doan이 켜져 있었다(real-state는 같음). 8번 시간 측정은 끄고 한다.
