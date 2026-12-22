# kiwi-orchestrator — 게이트 선언 (§0.G, §0.S)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 0.G-0.S -->
## 0.G `critical_gates[]` (auto-option.md §5 인터페이스)

아래 게이트는 `--auto` 라도 자동 진행을 중단하고 사용자 결정을 받는다 — 결정 서브에이전트로 우회할 수 없다. 표를 **부분만** 선언하면 선언되지 않은 나머지 중단이 `business-decision` 으로 떨어져 위원회 승인 대상이 되므로, 본 표는 도달 가능한 중단을 모두 담는다. 반대로 **술어가 존재하지 않는 게이트를 선언하는 것은 생략보다 나쁘다** — 뒤에 아무것도 없는 식별자가 cross-variant 파리티 단언에 들어간다. `parallel-waves.md §4` 의 게이트 표는 전부 여기에 있다.

| gate_id | reason | location |
|---|---|---|
| `run-root-preflight-mismatch` | MCP `workspaceRoot` 가 git toplevel 과 다르거나 조회 실패 — 복구: 거절의 `recovery` 와 `_shared/kiwi/worktree-lane.md` §1 | Preflight P.1 |
| `invalid-run-scope-option` | 명시된 `--run-id` 가 `^[A-Za-z0-9._-]{1,48}$` 또는 `git check-ref-format --allow-onelevel` 을 통과하지 못하거나, 명시된 `--work` 가 `^[a-z0-9][a-z0-9.-]{2,39}$` 를 통과하지 못함 | Preflight P.2 |
| `terminal-review-loop-missing` | §4.5 가 정한 조건이 충족되지 않은 채 통과 판정이 기록됨 | §4.5 / 각 경계 close-out |
| `unsafe-option-refused` | `--skip-regression` 또는 `--reviewer-off` 요청, 그리고 `--no-review-loop` · `--skip-review-loop` — 종료 hop 은 끌 수 없고, 적용 여부는 커밋 창이 정한다. 조용히 무시하지 않고 이름을 들어 **거부**한다 | Preflight P.2 |
| `wt-delegation-refused` | 요청되어 들어온 `kiwi-pipeline --wt` 위임 — cycle 스코프 worktree 를 lane 스코프 안에 중첩하는 위상 | Preflight P.2 |
| `invalid-loop-option` | `--loops N` 이 정수 1 이상이 아님 | Preflight P.2 |
| `orchestrator-run-lock-held` | 같은 run root(워크트리)의 다른 orchestrator run 이 lease 를 보유 | Preflight P.5 |
| `run-lock-held-by-live-session` | P.5 lease 의 해제(`unlock` 과 abort-run 의 기록)가 Windows 에서 그 fence 를 쥔 다른 살아 있는 프로세스 때문에 거절됨 — 보유 세션 자신의 MCP 호출이나 그 세션을 닫는 것으로만 빠져나간다(§3.1) | Preflight P.5 / §15 |
| `lane-worker-possibly-live` | 워커 워크트리가 `locked` 로 보고되어 그 워커가 살아 있을 수 있음 — 다시 dispatch 하지 않는다(FR-FLOW-118). `--auto` 가 결정하지 않는다 — `NEEDS_USER` | Phase 3.f / 재개 |
| `journal-artifact-lock-held` | run 저널 아티팩트 락을 다른 writer 가 보유 | append 시점 |
| `resume-card-missing-or-invalid` | run 의 이벤트는 있는데 재개 카드가 읽히지 않거나 상한을 넘음 | Phase 0 |
| `ledger-reconciliation-divergent` | 현재 `(wave, stage)` 에 대해 저널·git ref·커밋 trailer 가 불일치. `violations` 의 `evidence.reason` 이 `lane-attribution-unconfirmed` 이면 레인 브랜치가 dispatch base 에 그대로 있는데 시작되지 않았음을 입증하지 못한 것이다 — 병합으로 읽지 않는다. 복구는 `evidence.detail` 이 가리키는 워크트리 상태를 사용자가 확인하는 것이고, 신원 없이 dispatch 한 lane 이면 `orchestrate lane adopt` 다(`run-ledger.md §5`) | Phase 0 |
| `run-invariant-drift` | 재계산한 `invariant_digest` 가 카드가 **현재 지시하는** lock 들과 불일치 | Phase 0 |
| `interrupted-external-action` | externally-visible 동사의 `intent` 에 `result` 가 없고, 그 동사가 선언한 점검으로도 외부 효과가 해소되지 않음. `violations` 의 `klass` 가 `lane-possibly-live` 이고 `evidence.reason` 이 `locked-worktree` 인 lane 은 `lane-worker-possibly-live` 다 — 그 lane 을 다시 dispatch 하지 않고 워크트리의 잠금을 풀지 않으며, 워크트리 경로와 pid(`evidence.lockReason`)를 보고하고 멈춘다(§V.dispatch-lane 복구, `run-ledger.md` 의 `dispatch-lane`) | Phase 0 / 3.f ~ 3.j |
| `integration-branch-unavailable` | run 의 통합 브랜치를 `--base-branch` 에서 생성하거나 채택할 수 없음 | Phase 0.b |
| `bug-not-reproduced` | 버그 입력을 `kiwi-bug-repro` 가 세 단계 끝까지 재현하지 못했거나 자동 테스트 없이만 재현함. 그 스킬의 질문(환경·버전·입력 데이터·재현 절차)을 사용자에게 그대로 낸다. 모자란 정보는 사용자만 갖고 있으므로 `--auto` 도 넘기지 못한다. 자동 테스트 없이 재현됐으면 질문에 재현 스크립트를 근거로 계속하는 선택지를 더한다 | Phase 1.a |
| `bug-not-a-bug` | `kiwi-bug-repro` 가 재현한 동작이 SRS 나 문서화된 계약이 정한 그대로라고 보고함. 고칠 버그가 없다. 요구사항 변경으로 계속할지 사용자에게 묻는다 | Phase 1.a |
| `bug-input-dirty-tree` | 버그 입력인데 run root 에 run 과 그 `kiwi-bug-repro` 가 쓴 것 밖의 추적되는 파일에 커밋하지 않은 변경이 있음. 그 변경이 증상을 가리거나 Phase 1 커밋에 섞일 수 있고, 커밋할지 치울지는 사용자만 정한다. 재현이 git 이 추적하지 않던 기존 파일을 고쳤을 때도 Phase 1 커밋 전에 이 게이트로 멈춘다 | Phase 1.a · Phase 1 끝 |
| `bug-test-unskippable` | R-ORCH 로 가는 버그 입력인데 테스트 도구에 건너뛰기 표시가 없음. 빨간 재현 테스트를 커밋하면 버그를 맡지 않은 wave 의 회귀가 모두 깨지므로, 어떻게 할지는 사용자가 정한다 | Phase 1 끝 |
| `bug-repro-test-unresolved` | 재현 테스트 파일이 정확히 한 wave 의 `files[]` 에 있지 않거나(3.c′), Phase 4 전에 아직 건너뛰기 표시가 남았거나 green 이 아님. 버그가 고쳐지지 않은 채 run 이 완료로 끝나지 않게 한다 | Phase 3.c′ · Phase 4 |
| `route-probe-unreadable` | MCP 불가로 `list_requirements` 와 `get_active_target` 을 모두 읽을 수 없어 D8 이 step rung 을 제거 | Phase 1.c′ |
| `route-escalation-after-landed-state` | 승격이 통합 브랜치의 커밋 뒤에 오거나, 요구의 `status` 또는 `stability` 를 움직인 SRS mutation 뒤에 옴 | any, on escalation |
| `route-deescalation-refused` | Phase 2 이후 rung 을 내리려는 모든 시도 | after 2.e |
| `design-intake-insufficient` | loop D 가 `needs-decision` 또는 `contradicts-existing` 행을 남긴 채 cap 소진 | Phase 1.d |
| `unmarked-normative-prose` | 최하위 heading 아래 문단이 표시 행 밖에서 규범 토큰을 운반 | Phase 1.e |
| `design-not-frozen` | `P-DESIGN-FROZEN` 성립 전에 구현 동사 시도 | any |
| `convergence-without-recipe` | 선언된 수렴점에 닫힌 enum 의 recipe 가 없음 | Phase 2.c |
| `wave-decomposition-coverage-gap` | PRD 항목을 제품 target 의 요구도 다른 어느 target 의 요구도 인용하지 않음(`wave-decomposition.md §5`) | Phase 2.b / 3.i′ |
| `out-of-scope-user-consent` | 설계 항목을 `out_of_scope` 로 배제, 또는 그래프 `scope.requirements` 가 제품 target 의 요구 일부만 남김, 또는 그래프 `scope.acs` 가 요구의 AC 일부만 남김 — `--auto` 라도 사용자 확인 | Phase 2.d / 승격 봉인 |
| `decomposition-input-missing` | 설계도 없고 흡수할 입력도 없음 — 하한에서의 유일한 명시적 거부 | Phase 2.e |
| `child-srs-needs-user-or-failed` | 직접 호출한 `/kiwi-srs` 또는 `/kiwi-srs-feasibility` 가 `NEEDS_USER` 또는 `FAILED` 반환 | Phase 2.a / 2.a′ / 3.c′ / 3.i′ |
| `requirement-not-ready` | 파생 readiness 가 네 원인 중 하나를 보고 (요구 자신의 status·stability 가 디스패치 집합 밖 = `lifecycleReady` 거짓, 미충족 hard dependency = `hardDependenciesSatisfied` 거짓, 증거 드리프트 = `evidenceDrift`, 미검증 소유권 = `ownershipVerified` 거짓), 또는 `schedule waves` 가 요구 ID 를 두 블록이 가졌거나(`duplicated`) 그래프가 기록한 요구가 아니라고 봄(`identity-changed`) | Phase 3.c′ |
| `schedule-cycle` | `depends_on` 사이클 때문에 `orchestrate schedule waves` 가 stage 를 계산하지 못함 | Phase 3.e |
| `files-not-grounded` | wave 선언 항목의 `files[]`(`--sds` 면 SDS 의 Files · Test Plan 경로도)가 기존 경로의 오타로, 또는 `new: true` 로 선언했지만 이미 있는 경로로 판정됨 | Phase 3.e |
| `lane-plan-drift` | 재계산한 stage 계획이 `lanes.lock.json` 과 불일치 — 선언 항목 digest 가 달라지거나, close-out 이 아직 손대지 않은(Status 가 `closed` 가 아니고 지워지지 않은) wave SDS 의 digest 가 달라지거나, 끝나지 않은 wave 의 요구 ID 가 그래프가 기록한 요구를 더는 가리키지 않음 | Phase 3.e / resume |
| `worker-touched-srs` | dispatch 전후 run root 의 `git status --porcelain docs/spec docs/sds` 가 다름 — 워커가 SRS 나 SDS 를 건드림 | Phase 3.g |
| `serial-unit-failed` | wave 의 `verification_cmd` 가 같은 단위로 1회 재시도한 뒤에도 비-0 으로 끝남, 또는 wave 의 워커가 커밋을 만들지 않고 자기 `/kiwi-pm` 실행의 `docs/analysis/` 번들에 `intentionally_empty` 사유도 선언하지 않음, 또는 워커의 `/kiwi-pm` 이 `NEEDS_USER` 또는 `FAILED` 반환 | Phase 3.g / 3.h |
| `lane-design-refuted` | 워커가 동결된 설계 항목을 기술대로 구현할 수 없다고 매니페스트로 보고 | Phase 3.g |
| `child-pipeline-needs-user-or-failed` | 위임한 `/kiwi-sds`(`--sds`) 또는 호스트가 부른 `/kiwi-review-fix-loop` 가 `NEEDS_USER` 또는 `FAILED` 반환, `--sds` 면 wave SDS 들의 `@req` 합집합이 노드의 요구 집합과 다름, 또는 워커 매니페스트의 `review_outcome` 이 중단이거나 kept finding 이 남음 | Phase 3.c / 3.c′ / 3.g / 3.k / 3.l |
| `integration-test-user-consent` | 워커의 `kiwi-coder` 통합 테스트 동의 게이트 — `--auto-integration` 이 명시되지 않으면 `--auto` 라도 정지 | Phase 3.f |
| `cost-warning-large-task` | 워커의 `kiwi-coder` 비용 경고 — `--auto-cost-warning` 이 명시되지 않으면 `--auto` 라도 정지 | Phase 3.f |
| `srs-mutation-replay-failed` | `orchestrate replay apply` 가 워커의 유예 mutation 재생을 거절하거나 실패를 기록 | Phase 3.i |
| `cross-lane-duplication-unresolved` | 중복 감사의 `duplicate` 행이 `issue:{id}` 해소를 갖지 않음 | Phase 3.k |
| `post-merge-index-drift` | `sync_index` 가 실행된 뒤에도 `validate --fail-on-warning` 이 드리프트를 보고 | Phase 3.k / `R-STEP` close-out |
| `wave-verify-kept-finding` | loop P 가 kept finding 을 남긴 채 끝남, 또는 `fail-cap` | Phase 3.l |
| `wave-verify-fail-residual` | loop P 가 상한 전에 미해소 finding 을 남기고 끝남 — 그 wave 는 `complete` 를 append 할 수 없다 | Phase 3.l |
| `wave-verify-cross-wave-fix-required` | 이전 wave 의 요구를 바꿔야 하고 carry-forward 경로가 양쪽 다 불가능 | Phase 3.l |
| `verification-oscillation` | 같은 `finding_id` 가 2 라운드 이상에 걸쳐 닫혔다 다시 열리거나 같은 hunk 가 되돌려졌다 다시 적용됨 | any loop |
| `wave-issues-open` | `P-WAVE-ISSUES-CLOSED` 미충족 상태로 그 wave 에 의존하는 wave 의 워커를 dispatch 하려 함 | Phase 3.m |
| `design-contradiction-at-wave-boundary` | 설계 항목이 구현으로 반증됨, 또는 wave 당 mid-wave 수정 3회째 | Phase 3.m |
| `test-sufficiency-gap` | 테스트 충분성 확인이 한 번 채운 뒤에도 인용 공백을 남김 — `test-sufficiency.md` | Phase 3.n / Phase 4 / `R-STEP` close-out |
| `final-verify-kept-finding` | loop F 가 kept finding 을 남긴 채 끝남, `fail-cap` 또는 `fail-residual` | Phase 4 |
| `wave-append-cap-exhausted` | run 당 wave 추가 상한 **3** 소진 | Phase 3.m / Phase 4 |
| `run-budget-exhausted` | `--run-budget` 벽시계 초과 | 다음 stage 경계 |
| `subagent-budget-exhausted` | `--subagent-budget` spawn 상한 소진 | 다음 stage 경계 |
| `validate-spec-error` | `validate_spec` 가 error 급 진단을 하나라도 돌려줌 — 오류를 안은 요구 위에 증거와 승급을 쌓으면 그 통과가 무엇을 근거로 기록되었는지 되읽을 수 없다 | Phase 3.k activity (3) — `speckiwi validate` |

**이 게이트를 관측하는 자리**: 위 표에서 이 행의 세 번째 칸이 가리키는 홉에서 MCP `validate_spec` 을 실행한다 — MCP 가 없으면 CLI `speckiwi validate --json` 이다. error 급 진단이 하나라도 남아 있으면 그 홉을 진행하지 않고 `validate-spec-error` 로 중단하며, `--auto` 도 이 중단을 덮지 못한다. 실행하지 않은 채 통과로 기록하지 않는다.

> **`--auto` 활성 조건**: `auto-option.md` 상 이 표의 미선언은 `--auto` **비활성**을 뜻한다. 본 표의 선언으로 이 스킬의 `--auto` 는 활성이며, 위 게이트들이 그 활성 상태의 HALT 지점이다.

`external-module-impact` · `mcp-cli-both-unavailable` · `self-recursive-spawn` 은 `auto-option.md` 의 공용 목록에서 **있는 그대로 채택**하며 본 표에 다시 전사하지 않는다 — 전사는 공용 목록이 늘어날 때마다 누락된다.

## 0.S 게이트 심각도 — §0.G 표 밖에 선언되는 게이트

아래 다섯 게이트는 심각도를 **명시적으로 선언**하되 §0.G 표에는 넣지 않는다 — 라우팅 게이트 넷과 분할 검토 게이트 하나다. §0.G 표 소속은 `--auto` 와 무관하게 중단한다는 뜻이고, `route-proposal` 은 **모든 run 에서** 발화하므로 이를 승격시키면 무인 실행 100% 가 첫 결정에서 멈춘다. 위원회는 그런 중단을 뒤집지 못한다. 그럼에도 심각도를 선언하는 이유는 따로 있다: **미선언 게이트의 기본값에 맡기지 않고 confidence 하한 0.7 을 고정**하고 confidence 하향 조정을 작동시키기 위해서다. `partition-review-unrecorded` 가 critical 이 아닌 이유는 잘못된 분할이 병합 뒤 판정과 직렬 재실행으로 복구되기 때문이다(`parallel-waves.md §4`) — critical 로 두면 `--auto` 무인 실행이 stage 마다 멈춘다.

| gate_id | severity | 발화 조건 |
|---|---|---|
| `route-proposal` | business-decision | 모든 run, Phase 1.c′ |
| `route-step-requires-mode-switch` | business-decision | rung 이 `R-STEP` 이고 `S1.mode` 가 tdd 가 아님 |
| `tdd-route-unattended` | business-decision | `route-step-requires-mode-switch` 해소 뒤에도 rung 이 여전히 `R-STEP` 이고 `--auto` 활성이며 그 게이트가 `switch-and-step` 으로 해소되지 않음 |
| `route-downgrade-available` | business-decision | Phase 2 끝, §7.3 의 세 조건이 모두 성립 |
| `partition-review-unrecorded` | business-decision | Phase 3.e′ — 3.e 에서 동결된 lane 계획 digest 와 같은 digest 를 기록하고 verdict 가 `pass` 인 `review-partition` result line 이 그 stage 의 wave 에 없음 |

세 critical 라우팅 게이트 — `route-probe-unreadable` · `route-escalation-after-landed-state` · `route-deescalation-refused` — 는 §0.G 표에 사유와 위치를 갖고 들어가 있다.

---
