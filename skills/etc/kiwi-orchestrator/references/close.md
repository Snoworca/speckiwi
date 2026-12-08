# kiwi-orchestrator — 통합 브랜치, 옵션, emit (§15 – §17)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 15-17 -->
## 15. 통합 브랜치·커밋·중단

run 은 이름 있는 통합 브랜치 `kiwi/orch/{run_id}/integration` 을 갖는다. Phase 0.b 에서 `--base-branch`(기본값은 현재 브랜치) 위에 생성하거나 채택하고 재개 카드의 `frozen` 블록에 기록한다. 생성도 채택도 불가하면 `integration-branch-unavailable` 이다. 워커 브랜치는 `kiwi/orch/{run_id}/{laneId}` 이고 호스트가 통합 브랜치로 `--no-ff` 병합한다.

**오케스트레이터는 그 브랜치를 base 브랜치로 결코 병합하지 않고 pull request 를 결코 열지 않는다.** 이 문장은 본문과 `00.run-contract.md` 의 금지 행동 닫힌 목록 양쪽에 있다. run 리포트에는 **오케스트레이터가 이행할 수 없는 의무** 하나를 적는다: 나중에 통합 브랜치를 **base 브랜치**로 병합하는 사람이 그 직후 base 브랜치에서 `validate` 다음 `sync-index` 를 실행해야 한다.

run 이 `docs/research/{work}/` 아래에 저작하는 모든 아티팩트는 `commit-run-artifacts` 동사 아래 선언된 일정으로 커밋한다. 커밋 지점은 Phase 0(run contract 생성), Phase 1 끝(intake·라우팅·설계와 그 lock, 버그 입력이면 재현 테스트 파일과 `kiwi-bug-repro` 보고서 디렉토리), Phase 2 끝(waves lock·제약·레지스트리), 3.d(wave 입력과 SDS), 3.e(stage lock), 3.k activity (4)(검증 라운드·중복 감사·이슈 문서와 lock·postmortem), 3.n(wave 의 close-out — SDS 삭제 포함), Phase 6(run 리포트)이다. 이 일정의 모든 지점은 **명시 pathspec** 을 stage 한다. 이유는 `git clean -fd` 가 동결된 설계와 재개 카드의 `invariant_digest` 가 지시하는 lock 들을 파괴하지 못하게 하는 것이다.

**`abort-run` 은 `halt` 와 구별되는 동사다.** 병합을 되돌리는 일이 없으므로 `frozen.integration_branch` 를 **있는 그대로** 둔다. `docs/research/{work}/00.run-report.md` 를 쓰고 Preflight P.5 의 run lock 을 해제한다. run 리포트의 내용은 다음과 같다.

- **통합 브랜치와 그 sha**;
- **어느 wave 가 `complete`** 인지;
- run 이 **통합 브랜치에 남긴 커밋**;
- **병합되지 않은 워커 브랜치와, 반납하지 못해 아직 실행 중일 수 있는 워커 워크트리**;
- **테스트 충분성 확인 결과** — wave 마다와 run 최종;
- **run 을 끝낸 게이트**;
- 원인이 고칠 수 있는 것이면 **정확한 재개 명령**.

**사람이 run 을 이어받을 때**(사용자가 남은 단계를 직접 하겠다고 할 때) 중단 기록의 `reason` 은 `human-takeover` 이고, 그 기록 호출의 `completed` 와 `remaining`(CLI 는 `--completed` 와 `--remaining`)에 이미 끝난 단계와 남은 단계의 journal verb 를 쉼표로 이어 적는다. 끝난 단계가 없으면 `completed` 는 빈 문자열이다. 사유에 맞지 않는 다른 게이트를 빌려 적지 않는다 — 저널에 거짓 원인이 남는다. run 리포트에는 **인계** 절을 더해, 이미 만든 산출물의 경로(PRD, 설계 lock `design/00.design.lock.json` 과 동결 설계, 개정한 요구의 ID)와 남은 구현을 이어 가는 명령(`/kiwi-pm --req-filter <요구 ID,...>`)을 적는다. 그 run 의 `orchestrate wave status` 는 두 목록을 `run.takeover` 로 보여 준다.

그 중단을 저널에 기록하는 것은 MCP `orchestrate_run_abort` 에 `reason` 을 게이트 id 로, `runId` 를 이 run 으로 주는 호출이고, MCP 가 없으면 CLI `speckiwi orchestrate run abort --reason <id> --run-id <id> --json` 이다. `reason` 은 자유 문장이 아니라 게이트 id 이며 `verification.residual[]` 의 `reason_class` 어휘와 다르다. 기록이 착지한 뒤에만 run lock 이 풀린다 — 저널 쓰기가 막히면 이 호출은 lock 을 쥔 채 `run-invariant-drift` 로, 아티팩트 락 경합이면 `journal-artifact-lock-held` 로, `reason` 이 게이트 id 가 아니면 `abort-reason-outside-vocabulary` 로 거절한다. 자기 종료를 기록하지 못한 run 은 다른 세션이 합류해서는 안 되는 run 이기 때문이다. `abort-run` 의 기록 호출은 P.5 lease 의 fence 를 다른 살아 있는 프로세스가 쥐고 있으면 `run-lock-held-by-live-session` 으로 거절된다 — CLI `run abort` 는 MCP 로 그 lease 를 취득한 이 세션과 다른 프로세스이기 때문이다. 그때 빠져나가는 길은 §3.1 대로 lease 를 취득한 세션 자신의 MCP `orchestrate_run_abort` 호출과 그 세션을 닫는 것뿐이다.

작업이 착지한 뒤 발생하는 **종단 중단**은 `wave-verify-fail-residual` · `post-merge-index-drift` · `design-contradiction-at-wave-boundary` · `srs-mutation-replay-failed` 넷이다.

---

## 16. 옵션

`kiwi-wave-master` 에서 그대로 상속: `--auto` · `--max` · `--mini` / `--loops N` · `--model <name>` · `--resume` · `--run-id` · `--constraint`(반복 가능) · `--serial`. `--drive` (FR-FLOW-119) 는 **상속하지 않는다** — 본 스킬은 자체 게이트 표와 자체 `--auto` 계약을 쓰므로, wave-master 의 함의 집합을 물려받으면 이 표에 없는 게이트를 연 것으로 읽힌다. pass-through 중 `--auto-integration` · `--auto-cost-warning` · `--force` 는 **사용자가 지정했을 때에만** 흐른다. `--regression-baseline` 은 예외로, 사용자가 주었든 아니든 오케스트레이터 자신의 run 전역 P.4 pin 을 운반한다. (etc 프로파일은 `--max` 를 기본으로 둔다.)

| 옵션 | 뜻 |
|---|---|
| `--work <name>` | `docs/research/{work}/` 디렉터리. 해소 순서: (1) `--work` 값, (2) intake 소스의 slug, (3) `get_active_target` 이 하나를 돌려줄 때에 한해 이미 활성인 target 이름, (4) `orchestrator-{YYYY-MM-DD}`. Preflight 에서 `^[a-z0-9][a-z0-9.-]{2,39}$` 로 검증한다 |
| `--design-doc <path>` / `--issue <n>` | intake 소스(Phase 1.a) |
| `--base-branch <name>` | run 의 통합 브랜치가 갈라져 나오는 곳. 기본값은 현재 브랜치. 오케스트레이터는 여기에 쓰지 않는다 |
| `--lanes N` | **stage 당** 워커 상한, 기본 4, 최대 8. `orchestrate schedule waves --lanes N --out docs/research/{work}/waves/stage-{s}/lanes.lock.json` 으로 넘긴다 |
| `--sds` | off — 사용자가 SDS 를 원할 때만 켠다("SDS 로", "SDS 써서", "SDS 를 써", "use SDS", "with an SDS"). 켜면 R-ORCH 가 wave 마다 SDS 를 쓰고(PW-2) R-STEP 이 `kiwi-tdd` 에 `--sds` 를 넘긴다 (§0.17) |
| `--serial` | 모든 서브에이전트 분기 — 워커, SDS 작성(`--sds`), 조사자, 검증자 — 를 하나씩 돌린다. 사용자가 "직렬로" · "하나씩" · "순서대로" · "serially" · "one at a time" 이라고 말해도 같다. 실행 경로는 같고 동시성만 1 이다(`parallel-waves.md §2`) |
| `--run-budget <mins>` | run 전체 벽시계. 초과 시 다음 stage 경계에서 `abort_gate` 를 `run-budget-exhausted` 로 놓고 `abort-run` 으로 멈춘다 |
| `--subagent-budget N` | run 전체 서브에이전트 spawn 상한. 소진 시 현재 루프를 `verdict = fail-cap` 과 `reason_class = "budget-exhausted"` 로 닫고, 다음 stage 경계에서 `abort_gate` 를 `subagent-budget-exhausted` 로 놓고 `abort-run` 으로 멈춘다 |
| `--strict-grounding` | wave 선언 항목의 `files[]`(`--sds` 면 SDS 가 선언한 경로도)가 모두 dispatch base 에 존재할 것을 요구한다 — `orchestrate schedule waves --strict-grounding` 으로 넘긴다 |
| `--existing-srs <target>` | off — 제품 target 의 요구가 이미 PRD 를 덮을 때 켠다("이미 저작된 SRS 로", "기존 요구로", "with the existing SRS"). `<target>` 이 제품 target 이 되고, 2.a 처음 저작(`wave-srs-registration.md §1`)을 건너뛰어 SRS 를 바꾸지 않는다 — `kiwi-srs` 의 네 분류가 모두 `add_requirement` 로 시작하므로, 이미 덮인 target 에 2.a 를 돌리면 요구가 새로 생기거나 기존 요구가 대체된다. 2.a′ feasibility · 2.b PRD 커버리지 · 2.d 분해는 그대로 돈다 — 2.b 가 빠진 PRD 항목을 찾으면 `wave-decomposition-coverage-gap` 으로 멈춘다 |
| `--fast` | 간단히 하라는 사용자 선택("간단히", "빠르게", "quick"). 바닥에 걸리지 않으면 run 을 만들지 않고 `kiwi-pipeline` 에 넘긴다 (맨 앞 「판정」 절) |
| `--full` | 단계별로 하라는 사용자 선택("단계별로", "전부 다", "full"). 넘기지 않고 run 을 만든다 (맨 앞 「판정」 절) |

`run_id` 는 기본값 `{YYYY-MM-DD}.{git-toplevel-basename}.{work}` 로 **Preflight P.0 에서** 생성되고 `--run-id` 가 이를 덮어쓴다. `--run-id` 는 `frozen.integration_branch` 에 박히므로 Preflight 에서 검증한다.

---

## 17. Pipeline emit (의무)

종료 시 MCP `workflow_pipeline_emit` 으로 이벤트 **1건**을 emit 한다 — `pipeline-event.md` §5.1 의 손수 만든 bash append 블록은 MCP 와 CLI 를 모두 쓸 수 없을 때의 폴백이다. run 수준 이벤트는 bare `{run_id}` 를 쓰고 재개 시 `{run_id}#r{n}` 을 쓴다. `next_hint` 는 `null` 이다 — run 은 자기 통합 브랜치 위에서 검증된 채로 끝나고, base 브랜치로의 commit·push 와 PR 생성은 의도적으로 자동 연쇄되지 않는다. 워커는 pipeline 이벤트를 쓰지 않는다. 맨 앞 「판정」 절에서 넘긴 호출은 판정 줄이 이 이벤트를 대신하고 더 쓰지 않는다.

---
