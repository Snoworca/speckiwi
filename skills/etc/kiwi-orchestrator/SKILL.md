---
name: kiwi-orchestrator
description: "OpenCode/Hermes local-LLM variant of the design-first orchestrator. Takes a thin intent, a research document, or a GitHub issue and drives one resumable run through intake, routing, design freeze, one SRS authoring, decomposition of the requirements into a work graph (one SDS per wave under --sds), a published stage plan, one worker per wave in its own worktree, host merge and replay, post-execution verification, a test-sufficiency check, and requirement promotion. Judges scale and scope itself and routes to R-STEP ($kiwi-tdd) or R-ORCH (the shared wave engine). A simple change to a few existing requirements is handed to kiwi-pipeline with the PRD, without creating a run. Progress is persisted in ./kiwi/waves.jsonl and a resume card, so a compacted session resumes. Requires working `speckiwi mcp` when SRS state is touched. Defaults to --max and runs its waves one at a time, because this profile never fans out to multiple workers. Triggers: kiwi orchestrator, orchestrate run, design-to-implementation run, large task orchestration. Options: --auto (auto-decide user gates, safety gates still apply), --max, --mini / --loops N, --serial, --work, --base-branch, --lanes N."
---

# kiwi-orchestrator v0.1

> etc local-LLM profile: read ../_shared/kiwi/local-llm-profile.md before executing. It requires working `speckiwi mcp`, treats --max as the default, disables multi-worker fanout, uses one delegated worker/evaluator at a time, and advances only after three consecutive no-improvement evaluations.

**etc override:** If any legacy section below appears to allow CLI mutation fallback or direct normal SRS Markdown mutation, the shared etc local-LLM profile wins: normal SRS operations require `speckiwi mcp`; CLI is diagnostic/remediation only, except one worktree case outside orchestrator runs (root instructions, Per-call workspace root item 4).

## 핵심 규칙 — 컴팩션 뒤에도 남는 PRD 규칙 (FR-FLOW-204)

intake 가 받은 요청에 PRD 경로가 없으면 조사보다 먼저 `kiwi-prd` 를 불러 승인된 PRD 를 만든다. 요청이 이미 `docs/prd/` 의 PRD 를 가리키면 그 PRD 를 쓴다. 모든 `kiwi-srs` 호출 — 설계 동결 뒤의 처음 저작과 stage 마다의 증분 저작 — 에 그 PRD 경로를 `PRD_PATH` 로 넘긴다. wave 의 PRD 항목은 그 wave 요구들이 Rationale 에서 인용한 항목의 합집합이고 `speckiwi orchestrate wave show` 로 읽는다 — wave 마다 PRD 항목을 적는 발췌를 쓰지 않는다. 저작이 끝날 때마다 run 의 PRD 커버리지를 `speckiwi prd coverage` 로 확인한다(`wave-decomposition.md §5`). `--auto` 면 `kiwi-prd` 가 `Status` 행을 `unapproved` 로 둔 채 돌려준 PRD 를 쓰고 run 보고에 미승인임을 적는다. PRD 는 `kiwi-prd` 만 고친다 — intake 기록(`01.intake.md`)이 요청을 요약하더라도 판정 기준은 PRD 다.

`R-STEP` 으로 라우팅하면 `kiwi-tdd` 호출에도 그 PRD 경로를 `PRD_PATH` 로 넘긴다 — `kiwi-tdd` 는 step 의 acceptance 줄을 그 PRD 로 판정한 뒤에야 테스트로 옮기며, 작업 개요(`01.intake.md`)는 무엇을 만들지 정하지 않는다.

설계를 동결할 때(1.d 의 run 설계와 loop D) 설계 항목(`[D-nnn]` · `[I-nnn]`)마다 행 끝에 근거 `← PRD-<n>` 또는 `fills: PRD-<n> / <hole|contradiction|defect> / <reason>` 을 적고, 근거가 없거나 exclusion 항목에 걸리는 설계 항목은 loop D 가 동결 전에 지운다. `State` 가 `rejected` 인 PRD 항목은 근거가 되지 못하므로, 거절된 항목만 가리키는 설계 항목도 지운다. 거절된 `intent` · `goal` · `in-scope` 항목은 PRD 커버리지와 사후 검증에서도 fail 로 세지 않는다. `Effect` 가 exclusion 인 확정 proposal 은 exclusion 항목으로, `Effect` 가 in-scope 인 확정 proposal 은 in-scope 항목으로 본다 — 설계 동결과 사후 검증에서도 그렇다. 설계 항목과 PRD 판정이 어긋나면(예: 그 설계 항목에서 나온 요구를 `kiwi-srs` 가 PRD 판정으로 drop 하면) PRD 판정이 이기고, 그 설계 항목은 `design-gap` 으로 되돌아가지 않는다 — 사후 검증(loop P · F)의 범위는 요구의 AC 와 통합 항목이라 설계 항목을 세지 않는다(`verify-loop.md §3`). 빠진 id 와 그 PRD 판정은 run 보고에 적는다. 기록된 `contradiction resolved:` 해소는 `kiwi-srs` · `kiwi-tdd` 와 같은 방식으로 따른다 — 그 해소의 `Removes` 행에 적힌 in-scope 항목은 PRD 커버리지와 사후 검증에서 fail 로 세지 않고, exclusion 을 좁힌 해소가 허용한 설계 항목은 그 exclusion 항목에 걸리지 않는 것으로 보고 지우지 않는다.

요청에 관한 질문에 사용자가 답하면(1.c 의 QnA, loop D 가 되돌린 `needs-decision` 질문 포함) 그 답을 쓰기 전에 `kiwi-prd` 를 통해 PRD 의 다음 `U-<n>` 으로 원문 그대로 덧붙인다 — 답이 더한 범위는 그래야 PRD 에 근거를 갖는다.

---

하나의 작업 의도를 받아 **설계를 먼저 저작하고 동결한 뒤** SRS 를 한 번 저작하고, 그 요구 집합을 작업 그래프로 분해하고(`--sds` 면 wave 마다 SDS 도 쓰고), stage 계획을 공개한 뒤 **wave 하나를 워커 하나에 맡겨** 워크트리에서 실행하고, 호스트가 판정·병합·재생한 결과를 동결된 분모에 대해 검증하고, 요구를 승급시키는 오케스트레이터. 한 stage 의 wave 워커는 **기본이 병렬**이고 `--serial` 이면 하나씩이다 — 단 이 etc 렌더링은 프로파일이 워커를 동시에 여럿 띄우지 않아 기본이 직렬이다(§0.I). 모든 진행은 `./kiwi/waves.jsonl` 과 재개 카드에 영속되어 세션이 컴팩션되어도 이어진다.

이 스킬은 *직접 코드를 구현하지 않는다* — 의도를 판정하고, 설계를 동결하고, 작업을 wave 로 나누고, 각 wave 를 워커의 `$kiwi-pm` 에 위임하고, 결과를 검증한다. 자체 fixer 를 두지 않는다.

wave 의 실행 절차 — (`--sds` 면) SDS 작성, stage 계산, 워커 dispatch, join, 판정, 병합, 재생, 설계 적합 검증, 테스트 충분성, 승급 — 는 `_shared/kiwi/parallel-waves.md` 가 소유하고 본 문서는 그것을 지목한다. lane 하나는 wave 하나의 워커다.

**run 의 target 은 제품 target 하나다.** 요구는 모두 제품 target 에 저작하고, 재생(PW-10)이 `--frozen-target` 으로 동결하는 것도 제품 target 이다 — `wave-{n}` 은 노드 이름이지 target 이 아니다. 제품 target 의 요구가 이미 PRD 를 덮으면 `--existing-srs <제품 target>` 으로 들어와 2.a 처음 저작을 건너뛴다(§16).

---

## 판정 — run 을 만들기 전에 넘길지 정한다 (FR-FLOW-242)

§1 재개 절차의 3 단계가 재개할 run 이 없다고 답한 새 호출이면, Preflight P.1 · P.2 를 거친 뒤 핵심 규칙대로 `kiwi-prd` 로 PRD 를 받고(`--auto` 면 `kiwi-prd` 가 돌려준 직후), run lock(P.5) · 통합 브랜치(0.b) · 재개 카드 · 저널보다 먼저, 값싼 조사(요구 검색과 읽기, 관련 파일 검색, `get_work_mode`)만으로 이 작업을 `kiwi-pipeline` 에 넘길지 판정한다. 아래가 모두 참이면 넘긴다.

- 기존 요구 몇 개를 고치는 일이고 scope 하나 안이다.
- 정할 설계가 없다: 공개 인터페이스, 저장 형식, 모듈 경계를 바꾸지 않는다.
- 나눠서 병렬로 돌릴 이유가 없다.
- 요청에 모호한 곳이 남아 있지 않다.

새 기능은 작아도 넘기지 않고 §4 의 라우팅을 따른다. 하나라도 확신이 없으면 넘기지 않는다.

넘길 때는 판정과 이유를 한 줄로 알리고 묻지 않는다. 알림 끝에 "단계별로 하려면 같은 PRD 로 `--full` 을 주어 다시 부르세요" 를 붙인다. 넘기기 전에 MCP `workflow_pipeline_emit` 으로 판정 줄 하나를 남긴다 — `skill` 은 `kiwi-orchestrator`, `status` 는 `TASK_DONE`, `next_hint` 는 `null`, `notes` 는 `judgement=handoff; reason=<이유>; handed_to=kiwi-pipeline`, `summary` 는 판정 한 줄, `artifacts` 는 `{"spec_files":[],"sds_files":[],"analysis_dir":null}`, `dry_run` 은 `false` 이고, `run_id` 는 호출마다 새로 `handoff-{prd}.{UTC 시각 YYYYMMDDTHHMMSSZ}` 로 만든다 — 같은 `run_id` 의 줄은 중복으로 보고 쓰지 않기 때문이다. 그다음 `Skill({ skill: "kiwi-pipeline", args: "docs/prd/{prd}.prd.md [--auto] [--max] [--mini | --loops N] [--sds] [--model <name>] [--auto-integration] [--auto-cost-warning] [--force] [--regression-baseline <path>]" })` 한 번으로 넘기고 끝난다. `--auto` 는 이 호출이 `--auto` 일 때만 붙이고, 나머지도 이 호출이 받은 것만 그대로 붙인다(`--wt` 는 붙이지 않는다). 넘긴 뒤에는 run lock(P.5) · 통합 브랜치 · 재개 카드 · 저널을 만들지 않고 아무것도 소유하지 않는다. 일이 커지면 같은 PRD 로 `--full` 을 주어 다시 부른다. 넘긴 호출은 §17 의 종료 emit 을 하지 않는다 — 판정 줄이 그것을 대신한다.

바닥에 걸리면 넘기지 않는다: 저장소 밖에 쓰는 작업, Stability 가 `deprecated` 나 `frozen` 인 요구를 고치는 작업, 되돌릴 수 없는 작업이다. 저장소 밖에 쓰는 작업과 되돌릴 수 없는 작업(데이터 이전, 저장된 데이터의 형식 변경, 삭제)은 넘겨받는 쪽에 전용 게이트가 없으므로, 그런 작업인지 확신이 없으면 `--full` 쪽으로 판정한다. 사용자가 `--fast` 를 주면 바닥에 걸리지 않는 한 넘기고, `--full` 을 주면 넘기지 않는다.

---

> 이 절은 [references/conventions.md](references/conventions.md) 의 「W-0」에 있다 — run 을 시작할 때, 하위 스킬을 부르거나 옵션을 넘길 때 읽는다.

> 이 절은 [references/gates.md](references/gates.md) 의 「0.G-0.S」에 있다 — 게이트가 발동했을 때와 게이트 id · 심각도 · `--auto` 중단 여부를 찾을 때 읽는다.

## 1. 재개 절차 — 본 스킬에서 가장 먼저 수행하는 것

컴팩션된 세션이 행동하기 전에 필요한 것은 이 고정 절차뿐이다. 순서가 고정이며, 아래 단계 밖의 어떤 것도 먼저 읽지 않는다.

```
1. docs/research/{work}/00.run-contract.md
2. speckiwi orchestrate preflight --mcp-root <path>
                                  --git-root <git rev-parse --show-toplevel> --json
3. speckiwi orchestrate resume --json
4. blocking 이면: 카드의 동사 대신 게이트 안내를 따른다.
   아니면:       references/verbs.md §V.<next_action.verb> — 그 섹션만 읽는다.
5. 그 섹션이 지명한 아티팩트 2~3 개를 읽는다.
6. 행동한다.
```

컴팩션 뒤에는 이 진입 문서만 다시 붙는다 — 4 단계가 읽기를 좁히는 것은 run 상태를 대화나 다른 절에서 복원하지 말라는 뜻이고, 이 문서의 가리킴 줄이 지명하는 references 파일은 그 제한에 들지 않는다. 재개한 세션은 5 단계까지 마친 뒤 6 단계에서 행동하기 전에, 그 행동이 이 문서의 가리킴 줄(지도)이 적은 상황에 해당하면 그 references 파일을 다시 읽는다. 4 단계가 blocking 이면 응답에 `next_action` 이 없으므로 카드의 동사를 수행하지 않는다 — 그 게이트 이름으로 gates.md 와 지도가 지명한 절을 읽고, 그 절이 시키는 대로 멈추고 보고한다.

1 단계에서 `{work}` 가 없으면 2 단계로 가서 **재개 카드의 `work_root` 를 읽는다** — 경로를 추측하지 않는다.

2 단계가 3 단계보다 먼저인 이유: **run-root 검사가 저널 경로 해소보다 먼저** 일어나야 한다. 불일치한 root 에서 저널을 해소하면 run 이 잘못된 저장소에 고정된다.

2 단계의 두 값은 세션이 스스로 읽어서 넘긴다 — `--mcp-root` 는 MCP `mcp_workspace_info` 의 `workspaceRoot`, `--git-root` 는 `git rev-parse --show-toplevel` 의 출력이다. `--mcp-root` 와 `--git-root` 는 **둘 다 필수이며 어느 쪽도 기본값을 갖지 않는다**: P.1 은 한쪽을 다른 쪽과 대조하는 검사이므로, 한쪽을 도구가 스스로 채우게 두면 대조의 두 변이 한 출처에서 나오고 P.1 이 잡으려는 불일치는 영원히 발화하지 못한다.

4 단계에서 결과가 blocking 이면 세션은 게이트 안내대로 멈추고 보고하는 것 말고는 **그 밖의 어떤 것도 하지 않는다**. blocking 이 아니면 `§V.<next_action.verb>` 를 읽되 **그 섹션만** 읽고, 그 섹션이 지명한 아티팩트만 읽는다.

진행 상황과 재개 상태는 `speckiwi orchestrate wave status --json` 으로 읽고, `kiwi/waves.jsonl` 과 그래프 파일을 손으로 읽지 않는다 — 카드가 가리키는 wave 의 상태도 그 출력으로 확인한다.

**재개 세션은 대화에서 run 상태를 복원하지 않는다.** 재개 도구의 시그니처가 대화 상태를 받지 못하게 되어 있고, 절차상으로도 금지한다. 600 줄을 다시 읽는 대신 동사 섹션 하나를 읽는 것이 이 계약이 컴팩션을 견디는 이유다.

3 단계는 **rung 을 읽지, 다시 계산하지 않는다**. `orchestrate resume` 은 재개 카드의 `frozen.route.rung` 을 돌려주고 `frozen.route.probe_digest` 를 디스크의 `routing/probe.json` 과 대조하며, 불일치는 `run-invariant-drift` 다. `computeRoute` 는 run 당 **정확히 한 번** 실행된다.

> 이 절은 [references/journal.md](references/journal.md) 의 「1.1-2.1」에 있다 — run contract 를 쓰거나 저널에 줄을 쓸 때, 중단에서 복구할 때 읽는다.

> 이 절은 [references/flow.md](references/flow.md) 의 「3-4」에 있다 — Phase 흐름에서 다음 단계를 정할 때와 1.c′ 에서 라우팅할 때 읽는다.

> 이 절은 [references/intake-design.md](references/intake-design.md) 의 「5-9」에 있다 — Phase 1 intake 부터 Phase 2 분해까지 읽는다 — 버그 입력과 `--sds` 도 여기 있다.

> 이 절은 [references/waves.md](references/waves.md) 의 「10-14」에 있다 — Phase 3 에서 wave 를 실행 · 마감 · 검증 · 승급할 때 읽는다.

> 이 절은 [references/close.md](references/close.md) 의 「15-17」에 있다 — 통합 브랜치 · 커밋 · 중단을 다룰 때, 옵션을 해석할 때, pipeline 이벤트를 남길 때 읽는다.

> 이 절은 [references/verbs.md](references/verbs.md) 의 「V」에 있다 — 재개 때 `next_action.verb` 의 절 하나만 읽고, Phase 4 에서 run 창 종료 리뷰를 돌리거나 run 종료 줄을 쓸 때는 §V.final-verify 를 읽는다.

> 이 절은 [references/worktree.md](references/worktree.md) 의 「18」에 있다 — 워커 워크트리를 만들거나 되돌려줄 때 읽는다.
