# kiwi-orchestrator — 동사 절 (§V)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: V -->
## §V — 동사 색인

닫힌 enum 이다. **동사마다 스킬 섹션 하나**이므로 재개된 에이전트는 문서 전체가 아니라 섹션 하나를 읽는다. 각 섹션은 recovery class 를 선언한다. wave 워커를 다루는 동사는 여섯 lane 동사 — `dispatch-lane` · `collect-lane` · `verify-lane` · `remediate-lane` · `integrate-lane` · `release-lane` — 와 `probe-isolation` · `replay-deferred-mutations` 이며, 절차는 `parallel-waves.md §5` 가 소유한다. **enum 밖의 동사는 재개 시 즉시 정지다.** 라운드를 기록하는 동사 — `verify-design` · `verify-lane` · `post-merge-verify` · `final-verify` — 는 루프가 끝나 다음 단계로 넘어가기 전에 자기 `result` 를 `orchestrate journal append` 로 덧붙인다. 라운드 기록은 동사를 닫지 않는다(`verify-loop.md §5`).

### §V.probe-isolation

recovery class **externally-visible**. Preflight P.6. 런타임이 워크트리 격리 워커를 띄울 수 있는지와 `.claude/worktrees/` 가 무시 등록되어 있는지를 판정하고, `isolation.profile` 을 `worktree-parallel` 또는 `worktree-serial` 로, `isolation.reason` 에 근거(`--serial`, 자연어 요청, 런타임 사유)를 기록한다. 그 값은 `frozen` 에 들어간다. 조용히 직렬로 내리지 않는다.
복구: 저널의 `probe-isolation` result 와 카드의 `frozen.isolation_profile` 을 읽는다 — 이미 있으면 다시 판정하지 않는다.

### §V.create-integration-branch

recovery class **externally-visible**. Phase 0.b. `--base-branch` 위에 `kiwi/orch/{run_id}/integration` 을 만들거나 채택하고 `frozen` 에 기록한다.
복구: `git rev-parse --verify {frozen.integration_branch}` — 있으면 채택, 없으면 `--base-branch` 에서 생성. 채택은 이 run 의 재개에만 한다. 재개 카드 `kiwi/orchestrator/{run_id}/resume-card.json` 이 `frozen.integration_branch` 를 기록했으면 그 브랜치를 채택한다. 카드에 기록이 없는데 `kiwi/orch/{run_id}/` 아래 브랜치가 이미 있으면, 그 브랜치가 `kiwi/orch/{run_id}/integration` 하나뿐이고, 이 run root 의 저널 `kiwi/waves.jsonl` 에 그 `run_id` 의 짝 없는 `create-integration-branch` intent 가 있고, 그 끝이 `--base-branch` 의 조상일 때(`git merge-base --is-ancestor kiwi/orch/{run_id}/integration <base-branch>` 가 0)만 채택한다 — 브랜치를 만든 뒤 result 를 쓰기 전에 끊긴 이 run 의 것이고, 자기 커밋이 없어 새로 만든 것과 같다. 그 밖의 경우는 같은 `run_id` 로 돈 다른 run 의 것으로 보고 채택하지 않고 `integration-branch-unavailable` 로 멈춘다 — 이어 쓰면 남의 통합 브랜치에 병합하고, 재시도가 남의 `-r2` 브랜치를 조용히 옮긴다. 짝 없는 intent 만으로는 가르지 않는다 — 이 게이트로 멈춘 run 도 그 intent 를 남기고, `--resume` 은 그 run 을 다시 이 검사로 데려온다. 저널의 다른 줄로도 가르지 않는다 — Preflight 가 0.b 전에 이미 쓴다.
게이트: `integration-branch-unavailable`.

### §V.commit-run-artifacts

recovery class **externally-visible**. §15 의 일정대로 `docs/research/{work}/` 아래 아티팩트를 명시 pathspec 으로 커밋한다. 버그 입력이면 Phase 1 커밋에 재현 테스트 파일과 `kiwi-bug-repro` 보고서 디렉토리를 넣고, R-ORCH 면 그 전에 §5.3 대로 재현 케이스 하나에만 건너뛰기 표시를 달고 기존 요구 인용을 걷는다(테스트 도구에 표시가 없으면 `bug-test-unskippable` 로 멈춘다). 재현이 git 이 추적하지 않던 기존 파일을 고쳤으면 커밋하지 않고 `bug-input-dirty-tree` 로 멈춘다(`--auto` 에서도). 사용자가 그 파일을 함께 커밋해도 된다고 답하면 그대로 커밋하고, 아니라고 답하면 그 파일을 커밋하지 않은 채 사용자가 재현 케이스를 정리한 뒤 재개하게 한다. 재개하면 `01.intake.md` 의 재현 기록을 지우고 `kiwi-bug-repro` 를 다시 부른다.
복구: `git log` 에서 `Orch-Run: {run_id}` 와 `Orch-Verb: commit-run-artifacts` 와 `Orch-Artifacts` 의 아티팩트 집합 digest 를 운반하는 커밋을 점검한다.

### §V.intake-qna

recovery class **pure-reauthor**. Phase 1.a 의 얇은 의도 분기, Phase 1.c, 그리고 loop D 가 `needs-decision` 행을 되돌려 보낼 때마다. 갭을 사용자 질문으로 낸다.
1.a 분기에서는: **버그 판정과 재현**(§5.3): 입력이 버그 보고인지 판정하고, 애매하면 서브에이전트 1개가 입력만 받아 판정하며, 판정과 이유를 `01.intake.md` 에 적는다. 버그 입력이면 1.b 전에, run 과 그 `kiwi-bug-repro` 가 쓴 것 밖의 추적되는 파일에 커밋하지 않은 변경이 없을 때 `kiwi-bug-repro` 를 `--no-pipeline-emit` 과 함께 부르고(있으면 `bug-input-dirty-tree` 로 멈춘다) 결과를 `01.intake.md` 에 기록한다. `01.intake.md` 에 자동 테스트가 있는 재현, 재현 스크립트로 계속한다는 사용자 결정, 또는 요구사항 변경으로 계속한다는 사용자 결정이 이미 기록되어 있으면 버그 판정을 다시 하지 않고 `kiwi-bug-repro` 도 다시 부르지 않는다. 사용자가 `bug-not-reproduced` 나 `repro-input-insufficient` 질문, 또는 `kiwi-bug-repro` 의 그 밖의 질문(`repro-restore-conflict` 등)에 답한 뒤 재개한 run 이면 그 답을 입력에 더해 `kiwi-bug-repro` 를 다시 부른다.
복구: 그냥 다시 한다. 이미 `01.intake.md` 에 있는 답은 반복이 아니라 입력이다. `01.intake.md` 의 버그 판정과 재현 기록도 지우지 않고 입력으로 읽는다.

### §V.intake-document

recovery class **pure-reauthor**. Phase 1.a 의 문서 소스 분기. `--design-doc` 를 읽어 `01.intake.md` 를 만든다.
**버그 판정과 재현**(§5.3): 입력이 버그 보고인지 판정하고, 애매하면 서브에이전트 1개가 입력만 받아 판정하며, 판정과 이유를 `01.intake.md` 에 적는다. 버그 입력이면 1.b 전에, run 과 그 `kiwi-bug-repro` 가 쓴 것 밖의 추적되는 파일에 커밋하지 않은 변경이 없을 때 `kiwi-bug-repro` 를 `--no-pipeline-emit` 과 함께 부르고(있으면 `bug-input-dirty-tree` 로 멈춘다) 결과를 `01.intake.md` 에 기록한다. `01.intake.md` 에 자동 테스트가 있는 재현, 재현 스크립트로 계속한다는 사용자 결정, 또는 요구사항 변경으로 계속한다는 사용자 결정이 이미 기록되어 있으면 버그 판정을 다시 하지 않고 `kiwi-bug-repro` 도 다시 부르지 않는다. 사용자가 `bug-not-reproduced` 나 `repro-input-insufficient` 질문, 또는 `kiwi-bug-repro` 의 그 밖의 질문(`repro-restore-conflict` 등)에 답한 뒤 재개한 run 이면 그 답을 입력에 더해 `kiwi-bug-repro` 를 다시 부른다.
복구: 그냥 다시 한다. `01.intake.md` 의 버그 판정과 재현 기록은 지우지 않고 입력으로 읽는다.

### §V.intake-issue

recovery class **externally-visible**. Phase 1.a 의 GitHub 이슈 분기. `gh issue view {N} --json title,body,comments` 로 이슈를 읽어 `01.intake.md` 를 만든다. 그 명령은 읽기 전용이지만 `/kiwi-srs-research` 가 노트를 영속시켰을 수 있다.
**버그 판정과 재현**(§5.3): 입력이 버그 보고인지 판정하고, 애매하면 서브에이전트 1개가 입력만 받아 판정하며, 판정과 이유를 `01.intake.md` 에 적는다. 버그 입력이면 1.b 전에, run 과 그 `kiwi-bug-repro` 가 쓴 것 밖의 추적되는 파일에 커밋하지 않은 변경이 없을 때 `kiwi-bug-repro` 를 `--no-pipeline-emit` 과 함께 부르고(있으면 `bug-input-dirty-tree` 로 멈춘다) 결과를 `01.intake.md` 에 기록한다. `01.intake.md` 에 자동 테스트가 있는 재현, 재현 스크립트로 계속한다는 사용자 결정, 또는 요구사항 변경으로 계속한다는 사용자 결정이 이미 기록되어 있으면 버그 판정을 다시 하지 않고 `kiwi-bug-repro` 도 다시 부르지 않는다. 사용자가 `bug-not-reproduced` 나 `repro-input-insufficient` 질문, 또는 `kiwi-bug-repro` 의 그 밖의 질문(`repro-restore-conflict` 등)에 답한 뒤 재개한 run 이면 그 답을 입력에 더해 `kiwi-bug-repro` 를 다시 부른다.
복구: `docs/research/` 와 그 스킬 자신의 이벤트를 먼저 점검한다. `01.intake.md` 의 버그 판정과 재현 기록은 지우지 않는다.

### §V.intake-investigate

recovery class **pure-reauthor**. Phase 1.b. intent 와 code-context 와 architecture-fit 조사자 3 기를 병렬로 실행한다 — `--serial` 이면 하나씩.
복구: 그냥 다시 한다.

### §V.probe-route

recovery class **idempotent-by-key**. Phase 1.c′, `routing/probe.json` 을 키로 한다. `pure-reauthor` 가 아니다 — S5 와 S6 은 서브에이전트 파생이라 컴팩션을 넘어 재현되지 않으므로 다시 하면 다른 rung 이 나올 수 있다.
`routing/probe.json` 은 MCP `orchestrate_route_probe` 에 `payload` 로 probe 문서를 주어 쓰고, MCP 가 없으면 CLI `speckiwi orchestrate route probe --payload <payload> --out <path> --json` 으로 같은 판정을 받는다. `--out` 은 `routing/probe.json` 이다. 파서가 읽지 못한 필드를 `unreadable[]` 에 모으고, 그것이 비어 있지 않으면 이 호출은 `route-probe-unreadable` 로 거절하며 거절 응답은 그 필드들을 `violations[].field` 로 싣는다 — 성공 응답의 `probe.unreadable` 이 언제나 빈 배열인 것은 그래서다. 읽지 못한 필드를 기본값으로 채운 채 진행하지 않는다.
복구: **영속된 probe 를 읽고 다시 판단하지 않는다.** 짝 없는 `intent` 는 probe 파일이 부분적일 수 있다는 뜻이므로 스키마로 검증하고 `unreadable[]` 로 표시된 필드만 다시 읽는다.
게이트: `route-probe-unreadable`.

### §V.freeze-route

recovery class **idempotent-by-key**. 게이트 뒤 `routing/route.lock.json` 을 쓴다. 내용 주소화되어 digest 가 같으면 다시 해도 no-op 다.
lock 은 MCP `orchestrate_route_freeze` 에 `probe`·`gate`·`out` 을 주어 쓰고, MCP 가 없으면 CLI `speckiwi orchestrate route freeze --probe <path> --gate <path> --out <path> --json` 이며 세 경로는 차례로 `routing/probe.json` 과 `routing/route-gate.json` 과 `routing/route.lock.json` 이다. 재개 카드의 경로는 이 도구의 MCP 인자가 아니다 — run id 에서 파생된 기본 경로를 쓰며, 그 경로를 지정하는 플래그는 CLI 에만 있다. 이 호출은 probe 를 다시 파싱하므로 `unreadable[]` 이 비지 않으면 여기서도 거절한다. 응답의 `noop` 이 참이면 digest 가 같아 lock 이 다시 쓰이지 않은 것이고, `card` 가 null 이 아니면 재개 카드가 같은 호출에서 함께 갱신된 것이다 — 카드 갱신은 `noop` 과 무관하다. lock 을 손으로 쓰지 않는다.
복구: 다시 실행하면 분류기의 제안이 아니라 **override 를 재현한다** — 게이트 결과가 `routing/route-gate.json` 에 영속되어 세 번째 인자로 다시 읽히기 때문이다.
gate 기록을 쓰기 전에 probe 응답의 `proposal.recommended` 를 읽는다 — `false` 면 `route-proposal` 을 `recommended-fastpath` 로 정하지 않고 사용자 답이나 위원회 다수결로 정한다. gate 기록의 `probe_path` 는 `--probe` 와 같은 파일이고 `probe_digest` 는 probe 응답의 `probe_digest`(그 파일 바이트의 `sha256:<hex>`)를 그대로 옮겨 쓴다 — 다르면 `route-gate-probe-mismatch` 로 거절되며, 거절의 `expected` 값을 그대로 옮겨 쓰고 다시 동결한다.
게이트: `route-probe-unreadable` · `route-gate-fastpath-withheld` · `route-gate-probe-mismatch`.

### §V.dispatch-route

recovery class **externally-visible**. 자식이 변경을 만든다.
복구: 자식 자신의 `pipeline.jsonl` 이벤트를 점검하고 그 다음 MCP `list_steps` 를 점검한 뒤 재진입한다. **실행 중일 수 있는 자식을 다시 dispatch 하지 않는다.**

### §V.escalate-route

recovery class **externally-visible**. §4.7 의 E1. lock 을 다시 쓰고, 작업을 `out_of_scope` 로 봉인할 수 있고, `/kiwi-srs` 에 재진입할 수 있다. `routing/misroute-{n}.json` 을 쓴다.
복구: `list_requirements --target …` 과 가장 최근 `freeze-route` result 를 먼저 점검한다.
게이트: `route-escalation-after-landed-state`.

### §V.downgrade-route

recovery class **externally-visible**. 2.e 의 `downgrade-to-step` 해소 전용. append-new-artifact 규칙으로 새 `route.lock.json` 을 쓰고 `frozen.route` 를 새 lock 으로 옮긴 뒤 `invariant_digest` 를 뺀 카드 페이로드로 `card write` 가 그 값을 다시 계산하게 하고 `dispatch-route` 로 넘긴다.
복구: 가장 최근 저널의 route lock 을 읽는다 — rung 은 읽고 다시 계산하지 않는다 — 그리고 자식의 `pipeline.jsonl` 을 점검한 뒤 재진입한다.

### §V.author-design

recovery class **pure-reauthor**. Phase 1.d. `design/00.design.md` 를 §6.1 의 표시 규칙대로 영문으로 저작한다.
복구: 그냥 다시 한다. 라운드 카운터는 누적된다.

### §V.verify-design

recovery class **idempotent-by-key**. loop D 의 라운드. §6.2 의 세 동결 분모 위에서 검증한다. `needs-decision` 행은 `intake-qna` 로 되돌아간다.
복구: 라운드를 다시 한다.
게이트: `design-intake-insufficient`.

### §V.freeze-design

recovery class **idempotent-by-key**. Phase 1.e. `design/00.design.lock.json` 을 쓰고 `design_items[]` 와 `integration_items[]` 와 `out_of_scope[]` 를 산출한다. 내용 주소화되어 digest 가 같으면 no-op 다.
게이트: `unmarked-normative-prose`, 그리고 하류의 `design-not-frozen`.

### §V.decompose-waves

recovery class **pure-reauthor**. Phase 2.d. `wave-decomposition.md §2` 의 영향 분석 → `orchestrate wave propose` → 메타데이터 → `orchestrate wave check` 를 artifact root `docs/research/{work}/` 로 실행한다. 버그 입력의 R-ORCH 면 재현 테스트 파일을 그 버그를 맡는 wave 하나의 `files[]` 에만 넣는다(§5.3).
복구: 그냥 다시 한다.
게이트: `wave-decomposition-coverage-gap` · `out-of-scope-user-consent`.

### §V.author-convergence-registry

recovery class **pure-reauthor**. Phase 2.c. `design/convergence-registry.json` 을 저작하고 모든 수렴점에 §7.2 의 닫힌 enum 에서 `recipe.kind` 를 붙인다.
복구: 그냥 다시 한다.

### §V.verify-convergence-registry

recovery class **idempotent-by-key**. Phase 2.c. 모든 선언된 수렴점이 닫힌 enum 의 recipe 를 갖는지 검사한다.
복구: 라운드를 다시 한다.
게이트: `convergence-without-recipe`.

### §V.author-wave-design

recovery class **pure-reauthor**. 5.3.0 부터 생산하지 않는다 — wave 설계 문서가 없다(§8). 옛 run 의 저널 줄을 읽을 때만 이 이름을 본다.
복구: 다시 하지 않는다.

### §V.verify-wave-design

recovery class **idempotent-by-key**. 5.3.0 부터 생산하지 않는다(§8). 옛 run 의 저널 줄을 읽을 때만 이 이름을 본다.
복구: 다시 하지 않는다.

### §V.register-wave-srs

recovery class **externally-visible**. Phase 2.a 의 처음 저작과 3.i′ 의 증분 저작. `/kiwi-srs` 가 요구를 저작했을 수 있다. 버그 입력의 R-ORCH 면 그 버그를 맡는 wave 의 요구 Implementation Notes 에 재현 테스트 경로와 red 출력을 적어 그 요구의 실패하는 테스트로 지정한다(§5.3, `kiwi-coder` §0.20.5).
복구: `list_requirements --target <제품 target>` 과 커밋된 그래프를 점검한 뒤 재진입한다 — 그래프가 커밋되어 있으면 처음 저작은 끝났다.
게이트: `child-srs-needs-user-or-failed`.
stability 승급 홉(`/kiwi-srs-feasibility`, 2.a′ 와 3.c′)도 이 동사가 덮는다 — 그 홉이 요구의 stability 를 움직였을 수 있어 recovery class 가 같고 재진입 점검도 같은 조회이므로, `§V` 동사를 새로 만들지 않는다.

### §V.sds-wave

recovery class **externally-visible**. Phase 3.c, `--sds` 일 때만. wave 마다 `/kiwi-sds` 가 `docs/sds/{run_id}-wave-{n}.sds.md` 를 쓴다(§9) — 준비 집합의 wave 들은 독립 서브에이전트가 병렬로, `--serial` 이면 하나씩.
복구: `docs/sds/{run_id}-wave-{n}.sds.md` 가 있고 Status 가 `agreed` 이면 `kiwi-sds` 가 그것을 재사용한다 — 다시 저작하지 않는다. 없거나 `draft` 이면 그 wave 만 다시 부른다.
게이트: `child-pipeline-needs-user-or-failed`.

### §V.derive-readiness

recovery class **idempotent-by-key**. Phase 3.c′. 새 스냅샷 위의 순수 재계산이다. 버그 입력의 R-ORCH 면 재현 테스트 파일이 정확히 한 wave 의 `files[]` 에 있는지도 보고, 아니면 `bug-repro-test-unresolved` 로 멈춘다(`--auto` 에서도).
readiness 는 MCP `orchestrate_readiness_check` 에 `target`·`snapshot`·`req` 를 주어 파생하고, MCP 가 없으면 CLI `speckiwi orchestrate readiness check --target <t> --snapshot <path> --req <id> --json` 이며 `--target` 은 제품 target 이다. `--req` 에는 노드의 요구 집합을 그대로 준다 — 빈 목록은 target 전수 훑기가 아니라 오류다. 이 도구가 올리는 게이트는 `requirement-not-ready` 하나이고, 스냅샷이 담지 않은 id 도 그 게이트로 온다.
스냅샷 파일은 저장소 전체의 요구 레코드와 제품 target 의 요약(`summarize_target` 응답과 같은 것)을 한 JSON 문서로 합친 것이며, 레코드는 요약 투영이 아니라 전체 투영으로 받는다 — 기본 투영은 요구마다의 수용 기준과 검증 증거를 빼고 답하므로 그 응답으로 만든 문서는 게이트에 닿지 못한 채 스냅샷 해석 오류로 끝난다.
레코드에는 노드 요구가 의존하는 모든 요구의 레코드가 있어야 한다 — 의존 대상은 다른 target 에 있을 수 있고, 스냅샷에 없는 의존은 충족되지 않은 것으로 판정되며 거절 항목의 `missingDependencies` 에 그 id 가 실린다. 그래서 레코드는 target 필터 없이 `speckiwi list --format=full --json` 으로, 요약은 `speckiwi summary --target <t> --json` 으로 받는다. 저장소 전체 응답은 커서 컨텍스트에 싣지 않으므로, 아래 명령으로 두 CLI 출력을 합쳐 스냅샷 파일에 바로 쓴다(셸 리디렉션은 PowerShell 에서 UTF-16 으로 쓰므로 쓰지 않는다). CLI 가 오류 응답을 내면 명령은 그 응답을 출력하고 0 이 아닌 코드로 끝나며 파일을 쓰지 않는다. 그 파일 경로를 `snapshot` 으로 준다.

```bash
node -e "const r=c=>{const j=JSON.parse(require('child_process').spawnSync('speckiwi'+' '+c,{shell:true,maxBuffer:1<<30}).stdout);if(j.ok===false){console.error(JSON.stringify(j));process.exit(1)}return j};const [t,o]=process.argv.slice(1);require('fs').mkdirSync(require('path').dirname(o),{recursive:true});require('fs').writeFileSync(o,JSON.stringify({transport:'speckiwi-list-json',target:t,list:r('list --format=full --json'),summary:r('summary --target '+t+' --json')}))" <t> kiwi/orchestrator/{run_id}/readiness-snapshot.json
```
MCP 로 만드는 것은 CLI 를 실행할 수 없을 때뿐이다 — 그 응답은 에이전트 컨텍스트를 거쳐 파일에 옮겨 써야 하므로 큰 저장소에서는 비싸다. 그때는 `list_requirements` 를 target 없이 `includeAllDiagnostics: true` 와 함께 부른다 — 기본 응답은 진단을 20개까지만 담으므로, 진단이 그보다 많은 SRS 에서 만든 스냅샷은 게이트가 `diagnostics-truncated` 로 거절한다. 응답에 `diagnosticsTruncation` 이 있으면 그 키도 스냅샷 최상위에 그대로 옮긴다.
머리줄은 최상위 키 이름이고, 이어지는 두 줄은 판별자 값마다 그 문서가 함께 실어야 하는 것을 적는다 — `target` 은 제품 target 이며 마지막 칸에 적힌 이름들이 그대로 최상위 키다. 판별자가 없거나 그 줄의 키를 빠뜨린 문서는 게이트가 아니라 스냅샷 해석 오류로 끝난다. 빈 줄 뒤의 마지막 줄은 그 전체 투영의 이름과, 그것을 지정하는 MCP 인자 이름과 CLI 플래그다.

```
transport               target  그 밖의 최상위 키
mcp-list-requirements   <t>     records diagnostics summary
speckiwi-list-json      <t>     list summary

레코드 투영 full         MCP projection      CLI --format
```

복구: 다시 계산한다.
게이트: `requirement-not-ready`.

### §V.commit-wave-inputs

recovery class **externally-visible**. Phase 3.d. 선언 파일 `waves/waves.json`·(`--sds` 면) SDS(`docs/sds/{run_id}-wave-{n}.sds.md`)·증분 저작이 바꾼 SRS·제약·레지스트리를 명시 pathspec 으로 wave 마다 커밋한다. 버그 입력의 재현 테스트 파일은 Phase 1 끝의 커밋으로 이미 dispatch base 에 있으므로 여기서 다시 커밋하지 않는다. 그 커밋의 sha 가 그 wave 의 dispatch base 이며, 저널의 `isolation.base_sha` 와 재개 카드의 `open[].base_sha` 에 기록한다.
복구: `git log` 에서 `Orch-Run` 과 `Orch-Verb: commit-wave-inputs` 와 `Orch-Wave: {n}` trailer 를 점검한다.

### §V.freeze-lane-plan

recovery class **idempotent-by-key**. Phase 3.e. wave 선언 파일로 stage 계획을 쓰고 동결한다:

```
speckiwi orchestrate schedule waves --waves <path> --run-id <id> --lanes N --out <path> --json
speckiwi orchestrate freeze lanes --body <path> --document <path> --head <sha> --run-id <id> --out <path> --json
```

`--waves` 는 선언 파일 `docs/research/{work}/waves/waves.json` 이다. 도구가 준비 집합만 계획하고(`orchestrate wave status` 의 `ready[]` 와 같은 술어), `files[]` 를 dispatch base 의 추적 경로와 스스로 대조한다. 선언 항목이 `sds[]` 를 실은 wave(`--sds`)는 도구가 그 SDS 쓰기 집합을 합친다. 동결의 `--body` 와 `--document` 는 그 lock, `--head` 는 그 lock 을 명시 pathspec 으로 커밋한 sha, `--out` 은 `docs/research/{work}/waves/stage-{s}/lanes.freeze.json` 이다 — 동결은 커밋된 문서를 고정하므로 커밋이 먼저다. `--strict-grounding` 은 사용자가 줬을 때만 더한다. **`--out` 은 `docs/research/{work}/waves/stage-{s}/lanes.lock.json` 이고 생략하지 않는다** — 도구는 경로를 run root 기준으로 풀므로 `docs/research/{work}/` 를 빼면 lock 이 run 디렉터리 밖에 쓰인다 — 도구 기본값에는 stage 성분이 없어 뒤 stage 가 앞 stage 를 덮어쓴다. lock 이 stage 를 여럿 내면 첫 stage 만 dispatch 한다(`parallel-waves.md §3`).
다시 계산한 결과가 바이트 동일해야 하며 아니면 `lane-plan-drift` 다.
게이트: `schedule-cycle` · `files-not-grounded` · `lane-plan-drift`.

### §V.review-partition

recovery class **pure-reauthor**. Phase 3.e′. `waves/stage-{s}/partition.md` 를 공개하고 verdict 를 받아 `partition_review` result object 로 기록한다. verdict 어휘는 닫혀 있다: `pass` · `revise` · `abort`. 게이트는 `business-decision` 이므로 `--auto` 에서는 결정 위원회가 verdict 를 기록한다.
복구: 그냥 다시 한다. 이전 verdict 는 반복이 아니라 입력이며, 현재 lane 계획 digest 에 대해 다시 묻는다.
게이트: `partition-review-unrecorded`(business-decision).

### §V.dispatch-lane

recovery class **externally-visible**. Phase 3.f, `parallel-waves.md` PW-5. dispatch 직전에 run root 의 `git status --porcelain docs/spec docs/sds` 를 기록하고, 워커 입력 카드 `waves/stage-{s}/{laneId}.dispatch.json` 을 쓴 뒤 그 stage 의 워커를 한 번에 — `--serial` 이면 하나씩 — 워크트리 격리로 띄운다. 워커는 §10 의 실행자를 부른다. 워커를 띄우기 전에 lane 워크트리마다 `speckiwi orchestrate lane pin --run-id {run_id} --wave N --stage S --lane L --worktree <path> --json` 을 부르고, 응답의 `lane_identity` 를 그 lane 의 `dispatch-lane` result 줄 `isolation.lane_identity` 에 그대로 싣는다 — 재개가 공유 저장소의 다른 워크트리와 이 lane 의 워크트리를 구분하는 근거다(`run-ledger.md §5`).
복구: `git worktree list --porcelain` 에서 그 lane 의 워크트리가 `locked … (pid N)` 이면 그 워커는 살아 있을 수 있다(FR-FLOW-118: 살아 있을 수 있는 워커는 다시 dispatch 하지 않는다) — 그 lane 을 **다시 dispatch 하지 않고** 그 워크트리의 잠금도 풀지 않으며, critical 게이트 `lane-worker-possibly-live` 로 멈춘다(`--auto` 가 결정하지 않는다 — `NEEDS_USER`). drift 게이트(`run-invariant-drift` 등)가 먼저 걸리지 않는 한 도구로는 `orchestrate resume` 이 이 경우를 `interrupted-external-action` 으로 거절하고, `violations` 에 그 lane 을 `klass` 가 `lane-possibly-live` 이고 `evidence.reason` 이 `locked-worktree` 인 항목(워크트리 경로 `evidence.worktree`, 잠금 사유 `evidence.lockReason`)으로 싣는다 — 그 항목이 이 `lane-worker-possibly-live` 게이트다. 보고에는 워크트리 경로, pid N, 생존 확인 힌트(Windows `tasklist /FI "PID eq N"`, POSIX `kill -0 N`)를 적고, pid N 이 어느 프로세스인지는 확정되지 않았으며 WSL 이나 다른 namespace 의 pid 는 죽은 것처럼 보일 수 있다고 덧붙인다. 다시 dispatch 하거나 잠금을 푸는 것은 사용자의 답이 있을 때만이며, 그 절차는 `run-ledger.md` 의 `dispatch-lane` 이 소유한다. 워커 브랜치 `kiwi/orch/{run_id}/{laneId}` 에 trailer 커밋이 있거나 매니페스트가 있으면 `collect-lane` 으로 넘어간다.
게이트: `integration-test-user-consent` · `cost-warning-large-task` · `interrupted-external-action` · `lane-worker-possibly-live`.

### §V.collect-lane

recovery class **idempotent-by-key**. Phase 3.g, PW-7. stage 의 워커가 모두 돌아오기를 기다리고 결과는 반환값이 아니라 매니페스트 파일에서 읽는다. `waves/stage-{s}/{laneId}/` 로 수확한다 — 무엇을 수확하는지는 `parallel-waves.md` PW-7 이 정한다(큐·매니페스트와, 워크트리에만 있는 세션 worklog · `pm-state.json` · `docs/analysis/kiwi-pm-…` 번들 · 리뷰 분석 디렉터리).
복구: 다시 수확한다 — 같은 파일을 같은 곳에 복사한다.

### §V.verify-lane

recovery class **idempotent-by-key**. Phase 3.g, PW-8. 호스트가 워커마다 판정을 낸다 — 워커의 green 은 판정이 아니다. 판정 항목은 `parallel-waves.md` PW-8 이 소유한다. dispatch 전후 `docs/spec` · `docs/sds` 상태가 다르면 `worker-touched-srs`, 매니페스트가 `design-refuted` 면 `lane-design-refuted` 이고, 그 lane 의 result line 에 `lane_disposition` 종단값 `refuted` 를 기록한다.
복구: 다시 판정한다 — 호스트가 워크트리에서 `verification_cmd` 를 다시 실행한다.
게이트: `worker-touched-srs` · `lane-design-refuted` · `serial-unit-failed`.

### §V.remediate-lane

recovery class **externally-visible**. Phase 3.g ~ 3.h. 판정 실패, 병합 충돌, 병합 뒤 회귀의 신규 실패는 같은 단위로 새 워커를 **한 번** 다시 띄운다 — 판정 실패는 같은 base, 병합 문제는 새 base 위에서, 브랜치 `kiwi/orch/{run_id}/{laneId}-r2`. 다시 실패하면 `serial-unit-failed` 다.
복구: `-r2` 브랜치와 그 워크트리를 점검한다 — 살아 있으면 다시 띄우지 않는다.
게이트: `serial-unit-failed`.

### §V.integrate-lane

recovery class **externally-visible**. Phase 3.h, PW-9. 판정을 통과한 워커 브랜치를 **wave 순서로** `frozen.integration_branch` 에 `--no-ff` 병합하고 stage 병합 뒤 전체 회귀를 돈다.
복구: `git merge-base --is-ancestor <워커 head> {frozen.integration_branch}` — 이미 조상이면 병합된 것이다. 병합 중단 상태면 `interrupted-external-action` 이다.
게이트: `serial-unit-failed` · `interrupted-external-action`.

### §V.replay-deferred-mutations

recovery class **idempotent-by-key**. Phase 3.i, PW-10. 수확한 큐를 `orchestrate replay plan` 으로 계획하고 호스트 root 에서 `orchestrate replay apply --plan <path> --applied kiwi/orchestrator/{run_id}/replay-applied.jsonl --frozen-target <제품 target>` 으로 적용한다.
복구: `replay-applied.jsonl` 의 시도 기록에서 남은 호출만 환원한다 — append 인 두 도구의 행이 중복되지 않는다. 기록이 실패로 남긴 호출은 조용히 재시도하지 않는다.
게이트: `srs-mutation-replay-failed`.

### §V.release-lane

recovery class **externally-visible**. Phase 3.j, PW-11. **수확이 끝난 뒤에만** `git worktree remove` 로 워커 워크트리를 반납한다. 워커 브랜치는 병합 뒤에도 지우지 않는다 — 증거가 가리킨다.
복구: `git worktree list --porcelain` 에 그 워크트리가 남아 있으면 수확이 끝났는지 먼저 확인하고 다시 반납한다.

### §V.post-merge-verify

recovery class **idempotent-by-key**. Phase 3.l 의 loop P 라운드. `verify-loop.md` 의 기계 검사 뒤 §12.1 의 범위로 새 검증자를 띄운다.
복구: 라운드를 다시 한다.
게이트: `wave-verify-kept-finding` · `wave-verify-fail-residual` · `wave-verify-cross-wave-fix-required` · `verification-oscillation`.

### §V.wave-issue-triage

recovery class **pure-reauthor**. Phase 3.m, loop P 뒤·`promote-requirements` 앞. §13.1 의 입력 합집합을 §13.2 의 닫힌 6값으로 분류해 `issues.md` 와 `issues.lock.json` 을 쓴다.
복구: 그냥 다시 한다. 이슈 문서는 다시 생성된다.
게이트: `wave-issues-open` · `design-contradiction-at-wave-boundary`.

### §V.resolve-wave-issues

recovery class **externally-visible**. Phase 3.m. `local-defect` 는 `/kiwi-review-fix-loop` 로, `missing-task` 는 `--req-filter` 와 kiwi-pm `--run-id {run_id}-wave-{n}-r{m}` 을 준 wave 재진입으로 라우팅한다 — 새 워커를 띄운다. `--sds-id` 는 이미 `--sds` 로 opt-in 한 run 에서만 더하고 그때 `kiwi-sds` 로 빠진 부분의 새 SDS 를 쓴다.
복구: 그 스킬들의 저널을 먼저 점검한다.
게이트: `wave-append-cap-exhausted` · `out-of-scope-user-consent`.

### §V.amend-design

recovery class **externally-visible**. §13.4 의 승인된 mid-wave 수정. 새 `design/00.design.{seq}.md` 와 새 `00.design.lock.json` 을 쓰고 제자리 편집을 하지 않는다.
복구: 새 `00.design.lock.json@sha256` 과 그 저널 줄이 이미 있는지 점검한 뒤 다시 저작한다.

### §V.promote-requirements

recovery class **externally-visible**. Phase 3.n. §14 의 네 단계 — 테스트 충분성 확인, SDS close-out(옮김), 승급, SDS close-out(삭제), close-out 은 `--sds` 만 — 를 host root 에서 wave 하나씩 적용한다. 버그 입력의 R-ORCH 면 재현 테스트에 건너뛰기 표시가 남아 있으면 그 요구를 승급하지 않는다(§5.3).
복구: `get_requirement` 를 먼저 점검한다. `kiwi-sds --close` 는 멱등이므로 다시 부른다.
게이트: `test-sufficiency-gap`.

### §V.final-verify

#### run 창 종료 리뷰 홉 — 이 절이 진술하는 규칙은 `FR-FLOW-131` 이 소유한다

recovery class **idempotent-by-key**. Phase 4 의 loop F 라운드. `verify-loop.md` 의 기계 검사와 검증자 모델을 run 의 모든 AC 와 모든 통합 항목의 합집합에 돈다 — 설계 기준선 분모는 없다. 버그 입력의 R-ORCH 면 이 라운드 전에 재현 테스트에 건너뛰기 표시가 남아 있거나 green 이 아니면 run 을 완료로 끝내지 않고 `bug-repro-test-unresolved` 로 멈춘다(`--auto` 에서도).

**run 창 종료 리뷰** (§4.5 가 선언한 의무의 R-ORCH 쪽 이행) — loop F 가 pass 를 기록하기 **전에** run 전체 커밋 창을 1회 리뷰한다. wave 별 홉의 분모는 그 wave 창 하나이므로, 어느 wave 창에도 온전히 들어가지 않는 결함은 여기서만 보인다:

```
Skill({ skill: "kiwi-review-fix-loop", args: "--base {run_diff_window.base_sha} --head {run_diff_window.head_sha} --no-pipeline-emit --regression-baseline {P.4 pin} [--auto] [--max] [--mini|--loops N] [--skip-clean-code | --keep-clean-code]" })
```

`--close-reqs` 는 주지 않는다 — run 스코프에서 그것은 run 의 모든 요구 status 를 한 호출로 뒤집는 bulk-finalize 다. `--regression-baseline` 은 P.4 가 run 시작에 고정한 값을 준다: 주지 않으면 자식이 run 끝에서 스스로 baseline 을 잡아 wave 1..N 이 만든 실패를 전부 "기존"으로 승격시킨다.

리뷰 뒤 **커밋한 다음** run 의 모든 노드 요구 집합을 범위로 테스트 충분성 확인을 돈다(`~/.claude/skills/_shared/kiwi/test-sufficiency.md`) — 공백이 남으면(그래프에 `scope.acs` 가 있으면 그 밖 AC 의 공백은 세지 않는다) `test-sufficiency-gap` 으로 멈추고 run 리포트에 그 결과를 적는다. 그 뒤 loop F 를 돌리고 run 종료 줄을 쓴다 — 리뷰가 고친 것이 커밋되지 않으면 `terminal_review.head` 가 자기 결과를 담지 않은 커밋을 가리킨다.

#### run 종료 줄과 그것을 판정하는 검증기 — 이 절이 진술하는 규칙은 `FR-FLOW-155` 가 소유한다

run 종료 줄에는 `terminal_review {skill, base, head, verdict}` 를 싣는다. `base` 는 그 줄의 `run_diff_window.base_sha` 와 같아야 한다. `head` 는 심판한 범위의 head 이며 run head 와 같을 필요가 없다 — 리뷰의 수정을 커밋한 뒤 이 줄을 쓰기 때문이다. verdict 은 완료를 방면하는 `pass` 와 `not-applicable-empty-window`, 그리고 방면하지 않는 `residual` 과 `skipped-run-halted` 로 갈린다(FR-NODE-188). 창이 비면 `not-applicable-empty-window`, 커밋 착지 뒤 중단이면 `skipped-run-halted`.

종료 줄을 쓴 직후 그 줄을 검증기에 통과시킨다 — `terminal_review` 가 계약대로 실렸는지는 이 절의 산문이 아니라 `validateWavesJournal` 이 판정한다. `kiwi-orchestrator` 가 쓴 저널이면 MCP `orchestrate_validate` 를 `runId` 와 `strict: true` 로 부르고, MCP 가 없으면 CLI `speckiwi orchestrate validate --run-id {run_id} --strict --json` 으로 같은 판정을 받는다. `kiwi-wave-master` 가 쓴 저널은 **MCP 로 검증하지 않는다** — 그 도구에는 엔진 인자가 없다. 그 저널은 CLI 로만 검증하며 `--engine kiwi-wave-master` 를 함께 준다. error 급 진단이 하나라도 나오면 `terminal-review-loop-missing` 으로 run 을 중단하고 **종료 줄을 다시 쓰지 않는다** — 거부를 없애려는 재작성은 결함을 고치는 것이 아니라 기록을 고치는 행위다. MCP 로 보내면 기본값 `kiwi-orchestrator` 로 파싱되어 그 run 의 줄을 한 줄도 보지 않은 채 깨끗하다고 답한다.

복구: 라운드를 다시 한다.
게이트: `final-verify-kept-finding` · `wave-append-cap-exhausted`.

### §V.emit-and-finish

recovery class **idempotent-by-key**. Phase 5. MCP `workflow_pipeline_emit` 으로 이벤트 1건을 emit 한다. 키로 멱등하며 재개 시 `{run_id}#r{n}` 을 쓴다.
복구: 같은 키로 다시 emit 한다.

### §V.abort-run

recovery class **externally-visible**. §15. `halt` 의 동의어가 **아니다** — 사용자가 어떤 저장소 상태에 남는지를 지명하고 run 리포트에 쓴다. `frozen.integration_branch` 를 그대로 두고 P.5 의 run lock 을 해제한다. `00.run-report.md` 를 쓴다.
중단 기록은 MCP `orchestrate_run_abort` 에 `reason` 을 게이트 id 로 주어 저널에 쓰고, MCP 가 없으면 CLI `speckiwi orchestrate run abort --reason <id> --run-id <id> --json` 으로 같은 판정을 받는다. 그 기록이 막히면 run lock 은 풀리지 않은 채 남는다. 거절: `run-lock-held-by-live-session` — abort-run 은 P.5 lease 를 취득한 세션 자신의 MCP `orchestrate_run_abort` 로 다시 부르거나 그 세션을 닫는다(§3.1). lock 파일을 손으로 지우지 않는다.
복구: `00.run-report.md` 가 이미 있는지 점검한다.
게이트: `run-invariant-drift` · `abort-reason-outside-vocabulary`.

### §V.node-complete-action

recovery class **externally-visible**. 노드의 `complete` 줄 뒤, `parallel-waves.md §5.1`. `speckiwi orchestrate wave actions` 가 낸 `due` 행동마다 intent 줄 → 행동 → result 줄(`sent` · `failed` · `waived`)을 `orchestrate journal append` 로 쓴다. 채널 별칭은 사용자의 전역 에이전트 지침에서 주소로 풀고, 주소가 없으면 `failed` 로 기록하며 짐작하지 않는다.
복구: `orchestrate wave actions` 를 다시 부른다 — intent 뒤 result 가 없는 행동은 `interrupted` 로 보고되며 다시 보내지 않고 사용자에게 보고한다.
게이트: 없음 — `blocking: false` 행동의 실패는 run 을 멈추지 않고 최종 보고에 적으며, `blocking: true` 행동이 `failed` 인 동안 run 을 완료로 보고하지 않는다.

### §V.halt

종단. recovery class 를 선언하지 않는다. 중단 사유가 된 게이트를 그대로 보고하고 멈춘다. 저장소 상태를 지명해야 하는 중단은 `halt` 가 아니라 `abort-run` 이다.
P.5 의 lease 는 해제하지 않는다 — 멈춘 run 은 재개할 수 있고, lease 를 놓으면 다른 run 이 그 아래에서 이 체크아웃을 바꿀 수 있다. 보고에는 P.5 lease 가 아직 잡혀 있다고 적고 두 길을 준다. 계속 — `--resume`, 이 세션에서 또는 이 세션을 닫은 뒤. 버림 — 이 세션에서 MCP `orchestrate_run_abort` 에 `reason` 을 멈춘 게이트로, `runId` 를 이 run 의 `run_id` 로 주어 부른다 — abort-run 이 버림을 기록하고 P.5 를 해제한다.
