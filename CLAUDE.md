# TD v0: 에이전트 작업 규칙

작은 타워디펜스. 목표는 게임 자체보다 **플레이 → 피드백 → 하네스 개선 → 검증** 루프를 다듬는 것.

## 구조
- `src/sim/`: 게임 규칙. **순수 TypeScript, 결정적.** DOM, `Date`, `performance`, `Math.random` 사용 금지.
  - 고정 틱(`DT = 1/60`)으로만 진행. 모든 플레이어 입력은 `applyCommand`를 거치고 `state.log`에 기록됨.
  - 랜덤이 필요하면 시드 기반 RNG(`mulberry32`)를 상태/러너에 넣어서 쓸 것.
- `src/game/main.ts`: 브라우저 셸(입력, 렌더링, 루프). **게임 규칙을 여기 넣지 말 것.**
- `data/balance.json`: 모든 수치. 코드에 매직 넘버로 밸런스 값을 넣지 말 것.
- `src/sim/runner.ts`: 헤드리스 봇과 리플레이 러너. `botsFor(world)`가 `idle`, `random`, `mixed`(잘하는 플레이어 대용), 타워 종류별 `only-<kind>`를 만든다. 타워를 추가하면 `only-*` 봇과 "지배적 타워 없음" 게이트가 자동으로 따라온다. 봇은 건설 단계와 웨이브 도중(1초마다) 모두 호출된다. `comboBot([...])`으로 특정 조합을 측정.
- `src/sim/gates.ts`: 밸런스 게이트 목록(데이터). 게이트마다 `source`에 그 게이트를 만든 피드백 출처를 적는다. 테스트, 리포트, 튜닝이 모두 이 목록을 쓴다.
- `tests/`: `sim.test.ts`(규칙, 결정성), `balance.test.ts`(gates.ts의 게이트를 하나씩 테스트로 실행).

## 명령어
- `npm run dev`: http://localhost:5173 개발 서버 (esbuild)
- `npm run check`: 타입체크 + 테스트 + 밸런스 리포트. **작업 끝나면 항상 실행하고 결과를 보고할 것.**
- `npm run sim -- --seeds 50 --json`: 밸런스 지표 JSON. `peakWave`(손실이 가장 큰 웨이브와 비중), `lateLoss`(마지막 2웨이브 손실), `timeouts` 포함
- `npm run sim -- --gates`: 게이트별 값과 여유. PASS / THIN(여유가 warn보다 작음) / FAIL
- `npm run tune -- --sweep <path>=a,b --show <gate>`: balance.json을 안 고치고 수치 후보 비교
- `npm run sim -- --replay replays/<file>.json`: 사용자 플레이 리플레이 재현

## 검증 규칙
- 규칙을 바꾸면 `tests/sim.test.ts`에 테스트를 추가. 테스트는 `tiny` 같은 자체 balance를 써서 실제 수치 튜닝에 깨지지 않게.
- 수치를 바꿀 때는 `/balance` 스킬(`.claude/skills/balance/`)을 따른다: 기준선 → 스윕 → 여유 있는 후보 → 전후 보고. 게이트 기준을 옮겨서 통과시키지 말 것.
- 화면에 보이는 변경은 브라우저에서 직접 확인. 디버그 훅 `window.__td`(`state`, `act(cmd)`, `restart()`, `setSpeed(n)`)로 조작하고 스크린샷 확인.

## 환경 메모
- 이 PC는 Windows 애플리케이션 제어 정책이 서명 안 된 네이티브 `.node` 모듈을 차단함 → Vite 8/rolldown, vitest 사용 불가. esbuild + `node:test`(tsx) 사용. 새 의존성을 추가할 때 네이티브 바이너리 여부를 먼저 확인할 것.

- 리플레이는 기록 당시의 `balance.json`에서만 똑같이 재현된다. 수치를 바꾸면 이전 리플레이는 참고용.

## 피드백 루프
- 사용자가 플레이 감상을 말하면 `/feedback` 스킬(`.claude/skills/feedback/`)을 따른다: 기록 → 숫자 대조 → 게이트 후보 → 다음 범위 제안.
- 같은 종류의 지적이 두 번 나오면 게이트(확정적 검증)나 이 파일의 규칙, 새 스킬로 승격할 것.
- 에이전트가 브라우저에서 직접 플레이하다 발견한 문제도 같은 방식으로 기록하고, 가능하면 게이트로 만든다.
