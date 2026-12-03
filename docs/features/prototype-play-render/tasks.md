# prototype-play-render — tasks

`/chain`의 링크로 `/orchestrate`가 돌린다. 하위 1 `render-infra`가 develop에 병합된 뒤 시작한다(확인: `grep -n "withRenderLock" app/src/main/renderWindow.ts`가 결과를 낸다). 순서: PoC → 순수 함수 → 셸(세션과 수명) → 셸(조작과 링크) → 문서 승격. 형식 변경이 없어 스키마·fixture 단계는 없다. `── commit ──`은 커밋 경계이고, 코드 커밋 앞에는 `/verify`를 돌린다.

## 0. PoC (`.scratch/prototype-play-render/`, 커밋하지 않음)

1. design.md 'PoC' 1~4를 돌리고 '결과'에 재현 절차와 수치를 적는다.
   - 확인: design.md '결과'에 네 항목의 통과/막힘과 세션 창 메모리 값이 있다. 1이나 2가 막히면 여기서 멈추고 사용자에게 묻는다.

── commit (`docs(feature): prototype-play-render PoC results`) ──

## 1. 순수 함수

2. 테스트를 먼저 쓴다(`/tdd`). 함수는 빈 껍데기로 먼저 두어 기대값 불일치로 실패하게 한다.
   - `parsePlayAction`(`playSession/actions.test.ts`): 선택자 0·1,000·1,001자, 텍스트 2,000·2,001 UTF-16 단위(한글, 이모지), 허용 목록 밖 키(⌘ 조합 포함), `dx`/`dy` ±10,000·±10,001, 뷰포트 0·1·8,191·8,192, 선택자 있는·없는 스크롤, 모르는 종류.
   - `inputPoint`(`playSession/actions.test.ts`): 겹침 없음, 부분 겹침, 크기 0, 뷰포트 경계에 걸친 상자.
   - `parseTargetAnswer`, `parseHitAnswer`(`playSession/answers.test.ts`): 0개·1개·2개, 문법 오류 표시, 너무 긴 답, 범위 밖 숫자, tag 64자 초과, id 200자 초과, text 24자 경계와 surrogate, 제어 문자와 줄바꿈.
   - `playSessions`(`playSession/sessions.test.ts`): 한도 2에서 세 번째 열기가 가장 오래된 유휴 세션을 닫음, 둘 다 도는 중이면 `busy`, 유휴 만료 경계(5분 - 1 ms, 5분), 큐가 도는 중 만료 미룸, 렌더가 사용 시각을 갱신함, 목록에서 빠짐과 unknown, 경로만 바뀐 같은 ID, 종료 시작 뒤 열기 거부, 닫힌 세션 조작.
   - `judgeGoto`(`prototype/windowState.test.ts`): ready 아님, 이전 세대, null, 목록에 없음, 표시가 잘못됨, 캔버스 사라짐, 자기 프레임, 다른 프레임.
   - 확인: `npm --prefix app test -- playSession windowState`에서 새 케이스가 모두 기대값 불일치로 red이고 기존 `windowState.test.ts`는 green이다.

── commit (`test:`) ──

3. 2의 구현. 사람 창의 `goto`가 `judgeGoto`를 쓰게 바꾼다.
   - 확인: `npm --prefix app test`(기존 `windowState.test.ts` 포함), typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`feat:`) ──

## 2. 셸: 세션과 수명

4. 테스트 먼저: 실제 Electron 하네스 `app/src/main/playSession/playSession.pixels.test.ts`(`renderWindow.pixels.test.ts`와 같은 방식, 번들한 main 코드를 Electron에서 직접 부름)를 만든다. 케이스: 열기와 첫 상태 렌더, 세션 창 제목 `Doan play`와 별도 partition과 생성 인자, 한도 밀어내기, 유휴 만료, 캔버스 목록에서 빠짐, 캔버스 iframe 프로세스를 죽였을 때 다음 요청이 `render_failed`이고 세션이 닫힘, 무한 루프 캔버스에서 2 s 상한, 첫 재생 실패에서 `render_failed`와 세션 없음, 열린 세션이 있을 때 앱 종료가 막히지 않음, 30 s Export as WebP가 도는 중 `renderPlay`가 `busy`이고 Export 결과가 바이트 그대로, 렌더 전후로 포커스 창과 앱 활성 상태가 같음, 사람의 프로토타입 창 상태가 그대로.
   - 확인: `npm --prefix app test -- playSession.pixels`에서 새 케이스가 red.
5. 구현: 세션 창, partition, 주입과 세대, host 뷰포트, 세션별 큐, 수명, 상한, `app/runtime/windows.ts`에 `Doan play` 추가.
   - 확인: `npm --prefix app test`, typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`test:`, `feat:`) ──

## 3. 셸: 조작과 링크

6. 테스트 먼저: `playSession.pixels.test.ts`에 조작 케이스를 더한다. 버튼 클릭 뒤 모달이 렌더에 보임, 가린 요소가 받을 때 `hit`이 가린 요소, 선택자 invalid·none·many, 뷰포트 밖 요소 `target_hidden`, 한글과 이모지 입력 뒤 값 일치, Enter로 submit, Tab으로 포커스 이동, 호버 툴팁이 렌더에 보임, 내부 스크롤 뒤 고정 헤더가 남음, 390 → 768 뷰포트 변경 뒤 입력값과 모달 유지와 미디어 쿼리 변경, 링크 `moved`, 자기 링크 `restarted`(입력값 초기화), 목록에 없는 링크 `not_listed`, 값 없는 링크 `empty`, 두 번 연속 이동, 이동 뒤 W×H 유지, 1 s 지연 클릭 링크가 다음 결과에 반영, 이전 세대의 늦은 `goto` 무시, 큐 상한을 넘는 `postMessage` 폭주에도 세션 정상, 이동 중 캔버스가 목록에서 빠짐. 링크 케이스는 `schema/fixtures/prototype-links/clicks.json`에서 선택자로 닿는 부분집합(shadow root, 중첩 iframe, 크기 0 링크, 재생 프레임 밖 링크 제외)을 골라 `posts` → `link.outcome` 대응으로 돌린다. 고른 케이스 id를 테스트에 적는다.
   - 확인: `npm --prefix app test -- playSession.pixels`에서 새 케이스가 red.
7. 구현: 선택자 판정, 입력 지점, `hit`, CDP 입력, 링크 큐와 판정과 이동, 뷰포트 변경.
   - 확인: `npm --prefix app test`, typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.
8. `/runtime-test`: 패키징한 앱에서 같은 하네스로 위 흐름(클릭 → 모달, 입력과 Enter, 호버, 스크롤, 링크 두 번, 뷰포트 변경)을 돌리고, 같은 조작을 사람의 프로토타입 창에서 한 캡처와 비교한다. 에이전트 로그인은 쓰지 않는다.
   - 확인: 단계별 고정 헤더와 모달 위치 차이가 1 px 이하, 세션 창 두 개가 떠 있는 동안 `lsappinfo front` 전후 동일. 수치와 스크린샷 경로를 `.scratch/runtime-test/prototype-play-render/`에 남기고 PR 본문에 적는다.

── commit (`test:`, `feat:`) ──

## 4. 마무리

9. ARCHITECTURE §3 'Prototype window' 뒤에 새 절 'Agent play sessions'를 쓴다(창과 격리, 세대, host 뷰포트, 직렬화, 수명과 상한, 링크 큐와 `judgeGoto`, 조작과 `hit`). PRODUCT와 BACKLOG는 바꾸지 않는다(하위 3이 승격한다). `docs/features/prototype-play-render/`를 지운다.
   - 확인: `grep -n "PLAY_SESSION_LIMIT" docs/ARCHITECTURE.md`와 `grep -n "judgeGoto" docs/ARCHITECTURE.md`가 새 절을 찾고, `git diff --stat origin/develop -- docs/PRODUCT.md`가 비어 있고, `test ! -d docs/features/prototype-play-render`.

── commit (`docs(ARCHITECTURE):`, `docs(feature): remove prototype-play-render`) ──
