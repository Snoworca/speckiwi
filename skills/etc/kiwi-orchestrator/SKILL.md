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

설계를 동결할 때(1.d 의 run 설계와 loop D) 설계 항목(`[D-nnn]` · `[I-nnn]`)마다 행 끝에 근거 `← PRD-<n>` 또는 `fills: PRD-<n> / <hole|contradiction|defect> / <reason>` 을 적고, 근거가 없거나 exclusion 항목에 걸리는 설계 항목은 loop D 가 동결 전에 지운다. `State` 가 `rejected` 인 PRD 항목은 근거가 되지 못하므로, 거절된 항목만 가리키는 설계 항목도 지운다. 거절된 `intent` · `goal` · `in-scope` 항목은 PRD 커버리지와 사후 검증에서도 fail 로 세지 않는다. `Effect` 가 exclusion 인 확정 proposal 은 exclusion 항목으로, `Effect` 가 in-scope 인 확정 proposal 은 in-scope 항목으로 본다 — 설계 동결과 사후 검증에서도 그렇다. 설계 항목과 PRD 판정이 어긋나면(예: 그 설계 항목에서 나온 요구를 `kiwi-srs` 가 PRD 판정으로 drop 하면) PRD 판정이 이기고, 그 설계 항목은 `design-gap` 으로 되돌아가지 않는다 — 사후 검증(loop P · F)의 범위는 요구의 AC 와 통합 항목이라 설계 항목을 세지 않는다(`verify-loop.md §3`). 빠진 id 와 그 PRD 판정은 run 보고에 적는다. 기록된 `contradiction resolved:` 해소는 `kiwi-srs` · `kiwi-tdd` 와 같은 방식으로 따른다 — 그 해소가 없앤 in-scope 항목은 PRD 커버리지와 사후 검증에서 fail 로 세지 않고, exclusion 을 좁힌 해소가 허용한 설계 항목은 그 exclusion 항목에 걸리지 않는 것으로 보고 지우지 않는다.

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

## Workflow 도구 정책

자식 실행 기록 조회의 정상 경로는 공식 workflow 읽기 도구다 — 복구가 점검하는 자식의 `pipeline.jsonl` 이벤트는 MCP `workflow_pipeline_tail` 로 읽고, 자식의 최신 상태는 `workflow_pipeline_status` 로 조회한다. 파일을 직접 읽는 것은 그 도구를 쓸 수 없을 때의 degraded 폴백이며, 그 실행은 도구 진단·산출물 경로·active target·후속 요구 또는 후보 ID 를 사용자 보고에 함께 남긴다.

---

## 0. 공통 규약 (SSOT)

| 키 | 규칙 |
|---|---|
| §0.1 | **이벤트 SSOT**: `../_shared/kiwi/waves-event.md` v2.0.0 가 `./kiwi/waves.jsonl` 의 schema·파일위치·`complete` 규칙 SSOT. 본 문서는 오케스트레이션 로직만 담당한다. |
| §0.2 | **/snoworca-\* 호출 절대 금지**. kiwi-* 시리즈만 `Skill` 도구로 호출한다. |
| §0.3 | **CLAUDE.md §6 시그니처 금지** + **§7 변경 이력 금지**. 본 스킬 본문에 변경 이력 섹션 없음 — git history 가 SSOT. |
| §0.4 | **--auto 안전 게이트**: 어떤 자식(`$kiwi-srs` · `$kiwi-srs-feasibility` · `$kiwi-sds` · `$kiwi-pm` · `$kiwi-review-fix-loop` · `$kiwi-tdd` · `$kiwi-bug-repro`)이 `NEEDS_USER` 또는 `FAILED` 를 반환하면 `--auto` 라도 부모가 중단하고 사용자 결정을 받는다. 자식이 **자기 게이트 표**의 `gate_id` 를 bubble 하면 §0.G 에 같은 이름의 행이 없어도 무조건 중단한다. |
| §0.5 | **`--auto` 옵션 SSOT**. 본 스킬은 `../_shared/kiwi/auto-option.md` 를 따른다. 중단 게이트 선언은 §0.G, `business-decision` 게이트 선언은 §0.S 를 본다. |
| §0.6 | **`--mini` / `--loops N` 옵션 SSOT**. 본 스킬은 `../_shared/kiwi/loop-option.md` 를 따른다. 상한은 라우팅된 자식과 본 스킬의 D/W/P/F 루프 cap 양쪽에 전파된다. |
| §0.7 | **wave 검증 엔진 SSOT**. 본 스킬은 `../_shared/kiwi/verify-loop.md` v1.0.0 을 따른다 — 기계 검사, 라운드마다 새 검증자, red 테스트만 남는 kept finding, 코드가 없는 루프(loop D · 수렴 레지스트리)의 고정 분모, 종료 조건, **진동 감지**, 개선 위임. 본 스킬 고유의 검증 범위는 §12.1. |
| §0.8 | **요구 분해 SSOT**. 본 스킬은 `../_shared/kiwi/wave-decomposition.md` v1.0.0 을 따른다 — SRS 한 번 뒤의 분해 순서, 그래프 `acs` 가 곧 배정, PRD 커버리지, 재분해 규칙 R1 ~ R5. `artifact_root` 인자로 `docs/research/{work}/` 를 전달한다 — `kiwi-wave-master` 가 `docs/analysis/kiwi-wave-master-{run_id}/` 를 전달하는 자리다. |
| §0.9 | **SRS 저작 계약 SSOT**. 본 스킬은 `../_shared/kiwi/wave-srs-registration.md` v1.0.0 을 따른다 — run 당 한 번의 처음 저작(2.a)과 stage 당 한 번의 워커 델타 증분 저작(3.i′), 두 호출뿐이다. |
| §0.10 | **원장 SSOT**. 본 스킬은 `../_shared/kiwi/run-ledger.md` v1.0.0 을 따른다 — 재개 카드 schema 와 상한, 닫힌 verb enum 과 세 recovery class, write-ahead / write-behind 쓰기 규율, proof kind 표, 대조 술어, 드리프트 다이제스트, 수렴 레시피의 `recipe.kind` enum 과 lane 적격 규칙, 통합 브랜치를 base 브랜치로 병합하지 않는다는 규칙과 그에 따르는 `validate` → `sync-index` 의무. |
| §0.11 | **work-mode 판독**. work-mode 는 MCP `get_work_mode` 로 읽고, MCP 가 없으면 CLI `speckiwi mode`, 둘 다 없으면 `wait`(fail-open)다. 본 스킬 자신의 wave 흐름(`R-ORCH`)은 **body scope** 이므로 `tdd` 모드의 step 스코프 라우팅이 이를 다시 라우팅하지 않는다. run 단위 `kiwi-tdd` 라우팅은 §4 가 지배한다. |
| §0.12 | **pipeline 이벤트 SSOT**: `../_shared/kiwi/pipeline-event.md`. 종료 시 MCP `workflow_pipeline_emit` 으로 이벤트 1건을 emit 한다(§17). |
| §0.13 | **경계 규칙**: 판단이 필요한 것은 에이전트가 표시하고, 도구는 표시된 것의 형식만 검사한다. 본 문서가 "도구가 확인한다"고 적은 곳은 전부 형식 검사이며 내용의 옳고 그름은 검사하지 않는다. |
| §0.14 | **워크트리 레인 SSOT**. 본 스킬은 `../_shared/kiwi/worktree-lane.md` v1.0.0 을 따른다 — run root 와 lane workspace 의 분리, 명시 checkout 의무, 레인이 하지 않는 세 가지, role 게이트, 호스트 판정, 재생 승인. 각 wave 의 워커는 그 계약 아래 자기 워크트리에서 돈다. 호스트는 이동하지 않고, SRS mutation 은 run root 에 남는다. 절차를 본 문서에 다시 적지 않는다. |
| §0.15 | **병렬 wave 실행 SSOT**. 본 스킬은 `../_shared/kiwi/parallel-waves.md` v1.0.0 을 따른다 — 역할과 쓰기 소유, 동시성과 `--serial`, wave 의존과 stage, 계약이 올리는 게이트, stage 한 번의 순서(PW-1 ~ PW-17), 재개. `R-ORCH` 의 3.c ~ 3.n 은 그 순서의 단계이며, 본 문서는 그 사이에 끼우는 자기 훅(3.c′ · 3.m)과 자기 분모(§12)만 적는다. |
| §0.17 | **SDS 는 opt-in**. 사용자가 `--sds` 를 주거나 말로 요청할 때만 R-ORCH 가 wave 마다 SDS 를 쓰고(`parallel-waves.md` PW-2) R-STEP 이 `kiwi-tdd` 에 `--sds` 를 넘긴다 — opt-in 이 없으면 SDS 를 쓰지 않고 SDS 로 구현하지도 않는다. wave 는 선언 파일 `waves/waves.json` 의 항목(`requirements[]`)으로 구현된다. `docs/sds/` 에 SDS 가 있다는 것만으로는 요청이 아니다 |
| §0.16 | **테스트 충분성 SSOT**. 본 스킬은 `../_shared/kiwi/test-sufficiency.md` 를 따른다 — 승급 단계 직전(§14)과 모든 rung 의 종료 코드 리뷰 hop 뒤(§4.5.1 · §V.final-verify)에 부르고, 절차를 다시 적지 않는다. |
| §0.CC | **코드 주석 설정 (FR-FLOW-234)**. 워커가 부르는 `kiwi-coder` 가 코드를 쓰기 전에 MCP `get_work_mode` 의 `codeComments` 를 직접 읽으므로(값이 없으면 `on`) dispatch 카드에 따로 싣지 않는다. `off` 이면 워커는 `_shared/kiwi/code-comments.md` 를 따른다: 설명 주석은 쓰지 않고, `@req`·작업 이름 태그와 시험 줄의 AC 인용, 지시 주석은 그대로 쓴다. 설정은 사용자가 요청할 때만 바꾼다 |

## 0.I 격리(isolation) — 워커는 wave 마다 자기 워크트리에서 돈다

**각 wave 의 워커는 `../_shared/kiwi/worktree-lane.md` 아래 자기 워크트리에서 돌고, `../_shared/kiwi/parallel-waves.md` 가 그 워커를 dispatch 한다.** 호스트는 run root 에 머물고 SRS 를 쓰는 유일한 쪽이다. 격리 워커를 띄울 수 없는 런타임은 직렬로 돌고 그 이유를 기록한다 — Preflight P.6 의 `probe-isolation` 이 `isolation.profile` 을 `worktree-parallel` 또는 `worktree-serial` 로 정하고 `isolation.reason` 을 적으며, 그 값은 `frozen` 안에 있어 `invariant_digest` 가 덮는다.

**이 렌더링은 기본이 직렬이다.** etc 프로파일(`../_shared/kiwi/local-llm-profile.md`)은 워커를 동시에 여럿 띄우지 않으므로 `probe-isolation` 은 `isolation.profile` 을 `worktree-serial` 로, `isolation.reason` 을 그 프로파일로 적는다 — 실행 경로는 같고 동시성만 1 이다.

**`--wt` 는 절대 전달하지 않는다.** 오케스트레이터는 `kiwi-pipeline` 에 wave 를 위임하지 않고(§4.5.3), 맨 앞 「판정」 절의 넘기기에도 `--wt` 를 붙이지 않는다. 사용자가 `kiwi-pipeline --wt` 위임을 **요청해 오면** Preflight P.2 에서 `wt-delegation-refused` 로 거부한다 — 이 게이트의 술어는 우리가 만드는 위임이 아니라 들어오는 요청이다. 근거는 본 스킬 자신의 것이다: **cycle 스코프 worktree 를 lane 스코프 worktree 안에 중첩시키는 위상**을 이 설계가 지원하지 않는다.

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
| `ledger-reconciliation-divergent` | 현재 `(wave, stage)` 에 대해 저널·git ref·커밋 trailer 가 불일치 | Phase 0 |
| `run-invariant-drift` | 재계산한 `invariant_digest` 가 카드가 **현재 지시하는** lock 들과 불일치 | Phase 0 |
| `interrupted-external-action` | externally-visible 동사의 `intent` 에 `result` 가 없고, 그 동사가 선언한 점검으로도 외부 효과가 해소되지 않음 | Phase 0 / 3.f ~ 3.j |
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
| `child-srs-needs-user-or-failed` | 직접 호출한 `$kiwi-srs` 또는 `$kiwi-srs-feasibility` 가 `NEEDS_USER` 또는 `FAILED` 반환 | Phase 2.a / 2.a′ / 3.c′ / 3.i′ |
| `requirement-not-ready` | 파생 readiness 가 네 원인 중 하나를 보고 (요구 자신의 status·stability 가 디스패치 집합 밖 = `lifecycleReady` 거짓, 미충족 hard dependency = `hardDependenciesSatisfied` 거짓, 증거 드리프트 = `evidenceDrift`, 미검증 소유권 = `ownershipVerified` 거짓) | Phase 3.c′ |
| `schedule-cycle` | `depends_on` 사이클 때문에 `orchestrate schedule waves` 가 stage 를 계산하지 못함 | Phase 3.e |
| `files-not-grounded` | wave 선언 항목의 `files[]`(`--sds` 면 SDS 의 Files · Test Plan 경로도)가 기존 경로의 오타로, 또는 `new: true` 로 선언했지만 이미 있는 경로로 판정됨 | Phase 3.e |
| `lane-plan-drift` | 재계산한 stage 계획이 `lanes.lock.json` 과 불일치 — 선언 항목 digest 가 달라지거나, close-out 이 아직 손대지 않은(Status 가 `closed` 가 아니고 지워지지 않은) wave SDS 의 digest 가 달라짐 | Phase 3.e / resume |
| `worker-touched-srs` | dispatch 전후 run root 의 `git status --porcelain docs/spec docs/sds` 가 다름 — 워커가 SRS 나 SDS 를 건드림 | Phase 3.g |
| `serial-unit-failed` | wave 의 `verification_cmd` 가 같은 단위로 1회 재시도한 뒤에도 비-0 으로 끝남, 또는 wave 의 워커가 커밋을 만들지 않고 자기 `$kiwi-pm` 실행의 `docs/analysis/` 번들에 `intentionally_empty` 사유도 선언하지 않음, 또는 워커의 `$kiwi-pm` 이 `NEEDS_USER` 또는 `FAILED` 반환 | Phase 3.g / 3.h |
| `lane-design-refuted` | 워커가 동결된 설계 항목을 기술대로 구현할 수 없다고 매니페스트로 보고 | Phase 3.g |
| `child-pipeline-needs-user-or-failed` | 위임한 `$kiwi-sds`(`--sds`) 또는 호스트가 부른 `$kiwi-review-fix-loop` 가 `NEEDS_USER` 또는 `FAILED` 반환, `--sds` 면 wave SDS 들의 `@req` 합집합이 노드의 요구 집합과 다름, 또는 워커 매니페스트의 `review_outcome` 이 중단이거나 kept finding 이 남음 | Phase 3.c / 3.c′ / 3.g / 3.k / 3.l |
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

## 1. 재개 절차 — 본 스킬에서 가장 먼저 수행하는 것

컴팩션된 세션이 행동하기 전에 필요한 것은 이 고정 절차뿐이다. 순서가 고정이며, 아래 단계 밖의 어떤 것도 먼저 읽지 않는다.

```
1. docs/research/{work}/00.run-contract.md
2. speckiwi orchestrate preflight --mcp-root <path>
                                  --git-root <git rev-parse --show-toplevel> --json
3. speckiwi orchestrate resume --json
4. blocking 이면: next_action.verb 만 수행한다.
   아니면:       references/verbs.md §V.<next_action.verb> — 그 섹션만 읽는다.
5. 그 섹션이 지명한 아티팩트 2~3 개를 읽는다.
6. 행동한다.
```

컴팩션 뒤에는 이 진입 문서만 다시 붙는다 — 재개한 세션은 행동하기 전에 4 단계가 지명한 `references/verbs.md` 의 절과, 이 문서의 가리킴 줄(지도) 가운데 지금 상황에 맞는 references 파일을 다시 읽는다.

1 단계에서 `{work}` 가 없으면 2 단계로 가서 **재개 카드의 `work_root` 를 읽는다** — 경로를 추측하지 않는다.

2 단계가 3 단계보다 먼저인 이유: **run-root 검사가 저널 경로 해소보다 먼저** 일어나야 한다. 불일치한 root 에서 저널을 해소하면 run 이 잘못된 저장소에 고정된다.

2 단계의 두 값은 세션이 스스로 읽어서 넘긴다 — `--mcp-root` 는 MCP `mcp_workspace_info` 의 `workspaceRoot`, `--git-root` 는 `git rev-parse --show-toplevel` 의 출력이다. `--mcp-root` 와 `--git-root` 는 **둘 다 필수이며 어느 쪽도 기본값을 갖지 않는다**: P.1 은 한쪽을 다른 쪽과 대조하는 검사이므로, 한쪽을 도구가 스스로 채우게 두면 대조의 두 변이 한 출처에서 나오고 P.1 이 잡으려는 불일치는 영원히 발화하지 못한다.

4 단계에서 결과가 blocking 이면 세션은 `next_action.verb` 만 수행하고 **그 밖의 어떤 것도 하지 않는다**. blocking 이 아니면 `§V.<next_action.verb>` 를 읽되 **그 섹션만** 읽고, 그 섹션이 지명한 아티팩트만 읽는다.

진행 상황과 재개 상태는 `speckiwi orchestrate wave status --json` 으로 읽고, `kiwi/waves.jsonl` 과 그래프 파일을 손으로 읽지 않는다 — 카드가 가리키는 wave 의 상태도 그 출력으로 확인한다.

**재개 세션은 대화에서 run 상태를 복원하지 않는다.** 재개 도구의 시그니처가 대화 상태를 받지 못하게 되어 있고, 절차상으로도 금지한다. 600 줄을 다시 읽는 대신 동사 섹션 하나를 읽는 것이 이 계약이 컴팩션을 견디는 이유다.

3 단계는 **rung 을 읽지, 다시 계산하지 않는다**. `orchestrate resume` 은 재개 카드의 `frozen.route.rung` 을 돌려주고 `frozen.route.probe_digest` 를 디스크의 `routing/probe.json` 과 대조하며, 불일치는 `run-invariant-drift` 다. `computeRoute` 는 run 당 **정확히 한 번** 실행된다.

### 1.1 `00.run-contract.md`

Phase 0 에 만들고 **정확히 두 지점**에서만 수정한다 — Phase 1 끝(`intake_autonomy`)과 Phase 2.d 커버리지 게이트 뒤(불변 wave 순서). 수정마다 저널에 기록하고 `commit-run-artifacts` 로 다시 커밋하며 재개 카드의 `run_contract` 해시를 다시 쓴다. 매 재개 시 디스크 파일을 카드가 현재 지시하는 값과 대조하고 불일치는 `run-invariant-drift` 다. 담기는 것은 닫힌 목록이다.

- `run_id`, `work_root`, 저널 경로, 고정된 run root, 동결된 `isolation_profile` 값(`worktree-parallel` 또는 `worktree-serial`)과 그 `isolation.reason`, **`base_branch` 와 `integration_branch`**;
- **P.5 pin** — Preflight P.5 의 `lock` 이 돌려준 holder 넷(`owner` · `pid` · `host` · `acquiredAt`). Phase 0 의 생성 시점에 적으며, 종료 해제 앞의 대조가 이 값을 입력으로 쓴다(§3.1);
- **`clean_code_skip`** — 사용자 요청이나 호출 인자가 빠른 처리를 요구하거나 클린 코드 원칙을 지키지 않아도 된다고 하면(`kiwi-review-fix-loop` 클린 코드 라운드 블록의 신호) Phase 0 에서 이 파일을 만들기 전에 클린 코드 검사를 건너뛸지 한 번만 묻고(`--auto` 면 묻지 않고 건너뛴다), 그 답을 생성 시점에 `true` 또는 `false` 로 적는다. `true` 면 `--skip-clean-code` 를, `false` 면 `--keep-clean-code` 를 이 run 이 부르는 모든 리뷰 hop — R-STEP 리뷰 hop(§4.5.1), 3.k 호스트 hop, 3.m 과 `verify-loop.md` §7 의 위임, run 창 종료 리뷰(§V.final-verify), 그리고 dispatch 카드로 받는 워커의 자기 창 리뷰(`parallel-waves.md` PW-6) — 의 args 에 더한다. 재개는 다시 묻지 않고 이 값을 따른다;
- run 의 **고정 경로 규약** — `design/00.design.lock.json`, `design/constraints.json`, `design/convergence-registry.json`, `waves/waves.lock.json`, `docs/research/{work}/waves/stage-{s}/lanes.lock.json`(stage lock 은 도구 인자로 넘기고 도구는 경로를 run root 기준으로 풀므로 전체 경로로 적는다), 그리고 wave SDS 경로 `docs/sds/{run_id}-wave-{n}.sds.md`;
- **wave 순서** — 2.d 수정에서 기록. dispatch 한 wave 의 순서·범위·의존은 바뀌지 않고 남은 wave 는 `wave-decomposition.md §6` 의 규칙으로만 바뀐다. `R-STEP` 에는 없다(wave 를 나누지 않는다);
- **`intake_autonomy` 블록** — Phase 1 끝 수정에서 기록(§5.2);
- **금지 행동의 닫힌 목록**: dispatch 한 wave 의 재분해 금지; Phase 2.a 와 3.i′ 밖에서 Requirement ID 할당 금지; 완료된 wave 편집 금지; 살아 있을 수 있는 워커 재-dispatch 금지; 워커의 SRS·`docs/spec/`·`docs/sds/` 쓰기 금지; 테스트 약화·삭제 금지; lease 밖 쓰기 금지; `kiwi/waves.jsonl` 직접 append 금지; **`git add -A` 와 `git commit -a` 절대 금지 — 모든 커밋은 명시 pathspec 으로 stage 한다**; **`integration_branch` 를 `base_branch` 로 병합 금지, PR 생성 금지**;
- 정확한 재개 명령.

---

## 2. 저널 쓰기 규율

동사마다 **네 단계**를 이 순서로 수행한다.

```
1. orchestrate journal append  {event:"intent",  schema_version, verb, run_id, engine, wave, lane?, inputs_digest}
2. …동사를 수행한다…
3. orchestrate journal append  {event:"result", schema_version, verb, run_id, engine, …, outputs, proof, card_digest}
4. orchestrate card write      (전체 재작성, 상한 검사, 스키마 검증)
```

`journal append` 는 줄을 쓰기 전에 그 줄의 범위가 요구하는 필드를 검사하고, 빠진 필드를 이름으로 대며 거절한다:

| 범위 | 필수 필드 |
|---|---|
| `intent` (`event = "intent"`) | `event` · `schema_version` · `run_id` · `engine` · `verb` · `inputs_digest` |
| `result` (`event = "result"`) | `event` · `schema_version` · `run_id` · `engine` · `verb` · `proof` |
| `wave-state` (`event` · `round` 없음) | `schema_version` · `run_id` · `wave` · `order` · `target` · `status` · `summary` |

`round` 를 실은 줄은 `round record` 가, run 중단 줄은 `run abort` 가 지으므로 이 검사 대상이 아니다. `ts` 는 `journal append` 가 채운다 — 준 값은 그대로 둔다. 줄은 `--payload` 대신 `--payload-file <path>` 로 넘길 수 있다. `invariant_digest` 와 `written_at` 은 카드 페이로드에서 빼고 `card write` 가 채운다 — 이전 카드에서 옮겨 적지 않는다. 도구는 받은 `invariant_digest` 를 그대로 두고 대조하므로 옮겨 적은 옛 값은 `invariant-digest-mismatch` 로 거절된다.

`intent` 는 동사 **앞**에, `result` 는 동사 **뒤**에 붙는다. 두 저널 쓰기는 모두 `orchestrate journal append` 도구를 통과하며 에이전트가 `kiwi/waves.jsonl` 에 **직접 append 하지 않는다**.

재개 세션이 가장 먼저 평가하는 불변식:

- 현재 run 에 대해 각 `(verb, wave, lane)` 키의 **마지막 줄은 `result`** 여야 한다. `result` 가 짝지어지지 않은 `intent` 는 그 동사가 **중단**되었다는 뜻이다.

### 2.1 세 recovery class 와 중단 복구

`recovery_class` 는 닫힌 enum 이고 원소는 정확히 `pure-reauthor` · `idempotent-by-key` · `externally-visible` 셋이다.

- 중단된 `pure-reauthor` 와 `idempotent-by-key` 는 **게이트 없이 그냥 다시 한다**.
- 중단된 `externally-visible` 은 **자기 §V 섹션이 지명한 점검을 재진입 전에 먼저 실행하고**, 그 점검으로도 외부 효과가 **해소되지 않을 때에만** `interrupted-external-action` 을 올린다. 이 게이트는 `--auto` 라도 중단한다 — 반쯤 끝난 외부 행위가 무엇을 했는지 위원회는 알 수 없다. 점검이 상태를 확정하면 남은 부분만 게이트 없이 재진입한다.

**커밋 식별은 git trailer 로 하고 subject 텍스트로 하지 않는다.** `git log` 를 점검하는 동사는 모두 `Orch-*` trailer 튜플로 거른다. 커밋 제목에 단계 표식을 넣는 것은 상시 금지 사항이고, 이 설계가 복구 기제를 그 위반으로 사서는 안 된다. trailer 는 구조화된 값이고 subject 는 rebase 나 amend 가 바꿔 쓸 수 있는 자유 텍스트다.

```
git log --format='%H%x00%(trailers:key=Orch-Verb,valueonly)%x00%(trailers:key=Orch-Run,valueonly)%x00%(trailers:key=Orch-Wave,valueonly)%x00%(trailers:key=Orch-Stage,valueonly)'
```

---

## 3. Phase 흐름

```
Preflight
  P.0  run-id + {work} 해소 (§16)
  P.1  run-root preflight            게이트: run-root-preflight-mismatch            C
  P.2  옵션 거부                     게이트: unsafe-option-refused                  C
                                            wt-delegation-refused (자식 --wt)       C
                                            invalid-loop-option                     C
                                            invalid-run-scope-option                C
  P.2′ (새 호출: §1 3 단계의 resume 이 재개할 run 이 없다고 답했을 때) PRD → 판정 — 맨 앞 「판정」 절. 넘기면 Skill(kiwi-pipeline) 한 번으로 끝나고, 아래는 넘기지 않을 때만 돈다
  P.3  work-mode READ                (읽기 전용 — probe 필드 S1. rung 을 제거하지 않고,
                                      오케스트레이터는 set_work_mode 를 스스로 호출하지 않는다)
  P.4  회귀 baseline pin             (baseline 부재는 기록하되 치명적이지 않다)      W
  P.5  orchestrator run lock         게이트: orchestrator-run-lock-held             C
  P.6  isolation probe (probe-isolation) — 격리 워커를 띄울 수 있으면 worktree-parallel,
       없거나 --serial 이면 worktree-serial. 이유를 isolation.reason 에 적는다 (§0.I)

Phase 0  재개 / run 생성
  0.a  orchestrate resume            게이트: resume-card-missing-or-invalid         C
                                            ledger-reconciliation-divergent         C
                                            run-invariant-drift                     C
                                            interrupted-external-action             C
  0.b  통합 브랜치 kiwi/orch/{run_id}/integration 을 --base-branch 에서 생성 또는 채택,
       frozen 블록에 기록          게이트: integration-branch-unavailable           C

Phase 1  intake → route → design                                  [loop D]
  1.a  소스 분류: 얇은 의도 | 연구·설계 문서 | GitHub 이슈, 그리고 버그 보고인지 판정 (§5.3)
       버그 입력이면 Skill(kiwi-bug-repro) 로 먼저 재현하고, 자동 테스트로 재현되거나 사용자가 재현 스크립트로 계속하기로 해야 1.b 로 간다 (§5.3)
                                     게이트: bug-not-reproduced                     C
                                            bug-not-a-bug                           C
                                            bug-input-dirty-tree                    C
                                            bug-test-unskippable                    C
  1.b  조사자 3 기 병렬 (intent / code-context / architecture-fit) — --serial 이면 하나씩
  1.c  갭 열거 → 조사자가 닫지 못한 갭은 전부 사용자 QnA
  1.c′ 라우팅 분류 (§4)
       동사 probe-route  → routing/probe.json      (게이트 전에 기록)
       산문             → routing/00.routing.md    (게이트 전에 기록, 영문)
       동사 freeze-route → routing/route.lock.json (게이트 후에 기록)
                                     게이트: route-proposal        business-decision
                                            route-probe-unreadable                  C
                                     조건부: route-step-requires-mode-switch  business-decision
                                            tdd-route-unattended             business-decision
       ├─ R-STEP → dispatch-route → Skill(kiwi-tdd) → Skill(kiwi-review-fix-loop) → 테스트 충분성 확인
       │            → validate/sync-index → emit-and-finish
       └─ R-ORCH → 1.d 로 진행 — 아래 전부는 이 rung 에서만 실행된다
  1.d  설계 저작 루프 → design/00.design.md
  1.e  freeze-design                 게이트: design-intake-insufficient             C
                                            unmarked-normative-prose                C
                                            design-not-frozen (하류)                C

Phase 2  SRS 한 번과 요구 분해 (R-ORCH 전용) — wave-decomposition.md §2
  2.a  $kiwi-srs 처음 저작 — run 당 한 번, host root (wave-srs-registration.md §1) — `--existing-srs` 면 건너뛴다
                                     게이트: child-srs-needs-user-or-failed         C
  2.a′ $kiwi-srs-feasibility 한 번 (TARGET=<제품 target>) — wave 마다 부르지 않는다
  2.b  PRD 커버리지 (constraints 아티팩트는 loop D 가 비어 있어도 기록했다)
                                     게이트: wave-decomposition-coverage-gap        C
  2.c  수렴 레지스트리 저작 + 검증  게이트: convergence-without-recipe              C
  2.d  영향 분석 → orchestrate wave propose → 메타데이터 → orchestrate wave check → 그래프 커밋
                                     게이트: out-of-scope-user-consent               C
  2.e  거부 하한 평가                게이트: route-downgrade-available  business-decision
                                            decomposition-input-missing             C

Phase 3  stage 마다 — 준비된 wave(의존한 wave 가 모두 complete)들을 parallel-waves.md 의 순서로
  3.c  $kiwi-sds 로 wave 마다 SDS 하나 — --sds 일 때만                           PW-2
  3.c′ readiness 파생 + 노드의 draft 요구 승급 ($kiwi-srs-feasibility --req-filter)   PW-4 앞
                                     게이트: requirement-not-ready ·
                                            bug-repro-test-unresolved               C
  3.d  wave 입력 커밋 (명시 pathspec) — 그 sha 가 그 wave 의 dispatch base            PW-3
  3.e  freeze-lane-plan — orchestrate schedule waves --waves docs/research/{work}/waves/waves.json --run-id {run_id} --lanes N --out docs/research/{work}/waves/stage-{s}/lanes.lock.json  PW-4
                                     게이트: schedule-cycle · files-not-grounded ·
                                            lane-plan-drift                         C
  3.e′ 분할 공개 + 검토: lanes.lock.json + waves/stage-{s}/partition.md
                                     게이트: partition-review-unrecorded  business-decision
  3.f  워커 dispatch — stage 의 wave 전부를 한 번에, --serial 이면 하나씩 (§10)       PW-5 · PW-6
                                     게이트: integration-test-user-consent ·
                                            cost-warning-large-task                 C
  3.g  join + 호스트 판정 (collect-lane · verify-lane · remediate-lane)               PW-7 · PW-8
                                     게이트: worker-touched-srs · serial-unit-failed ·
                                            lane-design-refuted ·
                                            interrupted-external-action             C
  3.h  wave 순서로 병합 (integrate-lane) + 병합 뒤 전체 회귀                          PW-9
                                     게이트: serial-unit-failed                     C
  3.i  유예 SRS mutation 재생 (replay-deferred-mutations)                              PW-10
                                     게이트: srs-mutation-replay-failed             C
  3.i′ SRS 증분 저작 — 워커 srs_deltas[] 를 stage 당 한 번 (wave-srs-registration.md §2)  PW-1
                                     게이트: child-srs-needs-user-or-failed ·
                                            wave-decomposition-coverage-gap         C
  3.j  워크트리 반납 (release-lane) — 수확 뒤에만                                      PW-11
  3.k  stage 마감 (§11):                                                                PW-12
       (1) 레지스트리의 수렴 레시피 실행;
       (2) 이 stage 에서 병합된 wave 들의 중복 감사 (§11.1);
       (3) validate 다음 sync-index (§11.3);
       (4) run 자신의 아티팩트 커밋;
       (5) 병합 뒤 호스트가 만든 커밋 창의 코드 리뷰 (§11.2)
                                     게이트: cross-lane-duplication-unresolved ·
                                            post-merge-index-drift ·
                                            child-pipeline-needs-user-or-failed     C
  3.l  wave 마다 실행 후 검증  [loop P]                                                 PW-13
                                     게이트: wave-verify-kept-finding ·
                                            wave-verify-fail-residual ·
                                            wave-verify-cross-wave-fix-required     C
  3.m  wave 경계 이슈 분류 + 해소    게이트: wave-issues-open ·
                                            design-contradiction-at-wave-boundary   C
  3.n  wave 하나씩: 테스트 충분성 → (--sds) SDS close-out → 요구 승급 → (--sds) SDS 삭제 (§14)  PW-14 ~ PW-17
                                     게이트: test-sufficiency-gap                   C
  3.o  waves.jsonl 에 complete append (3.l verdict = pass 인 뒤에만)

Phase 4  run 최종: run 창 종료 코드 리뷰 → 테스트 충분성 확인 → loop F   [loop F]
                                     게이트: test-sufficiency-gap ·
                                            final-verify-kept-finding ·
                                            wave-append-cap-exhausted ·
                                            bug-repro-test-unresolved               C
Phase 5  MCP workflow_pipeline_emit 으로 pipeline 이벤트 1건 emit
Phase 6  run 처분 (§15): 통합 브랜치는 그대로 두고 run 리포트에 지명한다.
```

3.c–3.o 는 stage 마다 반복되고, stage 가 끝나면 준비 집합을 다시 계산한다. SRS 는 2.a 에서 한 번 저작되었고, stage 는 워커 델타만 3.i′ 에서 증분으로 반영한다(`wave-srs-registration.md §2`). 오른쪽 `PW-n` 은 그 단계가 이행하는 `parallel-waves.md §5` 의 단계다. 3.c′ · 3.m 은 본 스킬의 훅이다.

> 이 절은 [references/recovery.md](references/recovery.md) 의 「3.1」에 있다 — run lock 을 잡거나 풀 때, lock 거절이 났을 때 읽는다.

### 3.2 다섯 동결 target — 하나의 도구로 잠그고 하나의 철자로 부른다

run 이 내용 주소화하는 아티팩트 집합은 다섯이다 — `design`(1.e) · `waves`(Phase 2 끝) · `lanes`(3.e, stage 마다) · `issues`(3.m) · `postmortem`(3.k activity (4)). 다섯 전부를 MCP `orchestrate_freeze` 에 `target` 과 `body` 와 `document` 와 `head` 를 주어 동결하고, MCP 가 없으면 CLI `speckiwi orchestrate freeze design|waves|lanes|issues|postmortem --body <path> --document <path> --head <sha> --run-id <id> --out <path> --json` 으로 같은 판정을 받는다. 그 kind 가 요구하는 필드를 빠뜨린 body 는 `design-not-frozen` 으로 거절되고, 지명한 문서는 git blob id 로, 선언된 입력은 digest 로 고정된다.

lock 파일을 직접 저작하지 않는다. `--out` 은 target 마다 준다 — 도구 기본값 `kiwi/orchestrator/{run_id}/{target}.lock.json` 에는 wave 성분도 stage 성분도 없으므로, 한 run 이 같은 target 을 여러 번 동결하면 뒤엣것이 앞엣것을 덮어쓴다.

---

## 4. 라우팅 — 규모와 범위 판정

### 4.1 위치: Phase 1.c′

라우팅 분류는 **1.c′** 에 있다. 1.b 의 조사자 3 기 뒤, 1.c 의 갭 QnA 뒤, **1.d 의 설계 저작 앞**, 그리고 어떤 SRS mutation·target 등록보다도(`--sds` 면 SDS 저작보다도) 앞이다.

1.c′ 이 쓰는 아티팩트는 셋이다. `routing/probe.json` 은 동사 `probe-route` 가 게이트 **전에** 쓴다. 영문 산문 `routing/00.routing.md` 도 게이트 **전에** 쓴다 — 사용자가 프롬프트가 아니라 문서를 읽게 하기 위해서다. `routing/route.lock.json` 은 동사 `freeze-route` 가 게이트 **후에** 쓴다. 게이트에서의 해소 기록은 `routing/route-gate.json` 에 게이트 시점에 쓰고 `freeze-route` 의 세 번째 인자로 넘긴다.

**1.c′ 에서 아직 일어나지 않은 것**: `add_requirement` · `update_status` · `update_stability` 호출 없음, target 등록 없음, SDS 저작 없음(`--sds` 여도), 라우팅 아티팩트 커밋 없음. run 의 **첫 SRS mutation 은 Phase 2.a** 다.

**1.c′ 까지 이미 일어난 것**: run root 고정(P.1), 회귀 baseline 포착·고정(P.4), run root 의 run lock 보유(P.5), 통합 브랜치 `kiwi/orch/{run_id}/integration` 생성 또는 채택(0.b)과 그 위의 `commit-run-artifacts` 커밋 2건, 그리고 work-mode 를 **읽었고 쓰지 않았음**(P.3).

> 이 절은 [references/routing.md](references/routing.md) 의 「4.2-4.4」에 있다 — 1.c′ 에서 route probe 를 채울 때와 work-mode 충돌이 났을 때 읽는다.

### 4.5 rung 별 경로표

**종료 hop 의무** — 통과 판정을 기록하는 모든 경계는 `kiwi-review-fix-loop` 을 **정확히 한 번** 거친다. R-STEP 은 그런 경계가 run 종료 하나, R-ORCH 는 각 wave 마감과 run 최종 검증이다. 두 rung 어디에도 **예외는 없다** — rung 별 면제를 쓰면 분류기의 크기 술어를 되풀이하게 되어 이후의 모든 step 라우트가 스스로를 면제한다. R-ORCH 의 wave 마감이 심판하는 커밋 창은 둘로 나뉘고 각 커밋은 정확히 한 번 리뷰된다 — 워커가 만든 커밋은 그 워커가 자기 창에서(§10), 병합 뒤 호스트가 만든 커밋은 3.k 의 호스트 hop 이(§11.2) — 호스트 커밋에 코드 파일이 없으면 hop 대신 `no-host-code-commits` 를 기록한다(§11.2).

이 의무는 자식의 **반환값에 조건 걸지 않는다**. `TASK_DONE` 이어야 도는 것이 아니고, `NEEDS_USER` · `FAILED` 는 §0.4 가 부모를 중단시키므로 애초에 hop 에 닿지 않는다 — §0.4 halt 가 **반환값으로 정해지는 유일한** 비실행 경로다. 아래의 `not-applicable-empty-window` 와 `no-host-code-commits` 도 hop 을 부르지 않지만 반환값이 아니라 **창으로 정해진다** — 앞은 창에 커밋이 없을 때, 뒤는 R-ORCH 호스트 창의 diff 에 코드 파일이 없을 때다. "무조건 실행한다"라고 쓰지 않는 이유가 이것이다: 그렇게 쓰면 §0.4 와 정면으로 부딪힌다.

경계가 심판하는 커밋 창이 비어 있으면 `terminal_review.verdict = "not-applicable-empty-window"` 로 기록하고 게이트는 **발동하지 않는다** — 코드를 한 줄도 쓰지 않은 run 은 리뷰를 빚지지 않으며, 이 분기가 없으면 요구만 저작한 run 마다 술어가 소음인 게이트가 울린다. R-ORCH 의 wave 마감에서 병합 뒤 호스트 창에 커밋은 있지만 그 diff 에 `kiwi-review-fix-loop` §11 의 부류로 코드 파일이 하나도 없으면 — 수렴 레시피·재생·인덱스 동기화 커밋뿐이면 — hop 대신 `no-host-code-commits` 를 그 stage 마감의 저널 줄 `notes` 와 run 리포트에 기록하고(§11.2) 게이트는 마찬가지로 **발동하지 않는다** — `terminal_review.verdict` 의 값이 아니다. 커밋이 착지한 **뒤** run 이 게이트에서 멈췄으면 hop 을 자동 실행하지 않고 `terminal_review.verdict = "skipped-run-halted"` 로 기록하며, 그 run 은 **완료로 보고하지 않는다** — resume 의 첫 동작이 이 hop 이다.

기록은 `waves.jsonl` 의 run 종료 줄에 `terminal_review {skill, base, head, verdict}` 로 남긴다(FR-NODE-188). 위임 유닛은 `--no-pipeline-emit` 로 돌므로 `pipeline.jsonl` 에 근거를 두면 resume 뒤에 증명할 수 없다. 이 hop 은 심판이 아니라 심판의 **선행 조건**이다 — 자신의 PASS 가 wave 게이트를 충족하지는 않는다.

모든 rung 은 종료 코드 리뷰 hop **뒤에** 테스트 충분성 확인을 한 번 돌고(`../_shared/kiwi/test-sufficiency.md`), run 리포트에 그 결과를 적는다.


#### 4.5.1 `R-STEP` → `kiwi-tdd`

**호출 전에 존재해야 하는 것**: 동결된 `routing/probe.json` 과 `rung = "R-STEP"` 인 `routing/route.lock.json`; intake 요약에서 결정론적으로 파생한 **40자 이하 kebab** `<task>` 이름; 1.c 에서 이미 쓴 작업 개요 문단 `docs/research/{work}/01.intake.md`; 핵심 규칙이 만든 PRD `docs/prd/{prd}.prd.md`; `S1.mode == "tdd"`; 그리고 **설계 문서 없음** — 1.d 는 실행되지 않았고 실행되어서도 안 된다. `kiwi-tdd` 가 자기 acceptance 줄을(`--sds` 면 자기 SDS 를) 저작하기 때문이다.

```
Skill({ skill: "kiwi-tdd", args: "<task> PRD_PATH=docs/prd/{prd}.prd.md --review-hop-owned-by-parent --no-pipeline-emit [--auto] [--max] [--mini | --loops N] [--model <name>]" })
```

run 이 `--sds` 로 시작했으면 위 args 에 `--sds` 를 더한다 — `kiwi-tdd` 는 그때만 step SDS(design.md)를 쓴다.

**플래그**: `--mini` 와 `--loops N` 은 전파한다. `--model` 은 사용자가 지정했을 때 전파한다. `--max` 는 **아래 리뷰 hop 의 자식에게 전파한다** — 리뷰 루프 자신의 옵션이다. `--regression-baseline` 은 **주지 않는다**: `기존` 은 baseline 커밋 시점에 이미 있던 것으로 판정되고(kiwi-coder §0.20.1), 자식의 불가침 게이트는 `기존` 만 보호한다. run 시작에 고정된 P.4 pin 을 주면 kiwi-tdd 가 방금 쓴 red 단계 테스트가 `기존` 이 **아니게 되어 보호 밖으로 나간다**. 주지 않으면 자식이 hop 직전에 스스로 baseline 을 잡아 그 테스트들이 `기존` 이 되고, §0.17 이 삭제·약화를 막는다. `--auto-cost-warning` · `--auto-integration` · `--force` 는 전파하지 않는다 — 리뷰 루프에 그 옵션이 없다. 그것들은 `kiwi-pm` 을 거쳐 `kiwi-coder` 에 닿는 게이트이고 이 rung 에는 그 경로가 없다. `--auto` 와 `--max` 는 **`kiwi-tdd` 자신에게도 전달한다**: `kiwi-tdd` 는 `_shared/kiwi/auto-option.md` 를 따르고 자기 `critical_gates[]`(§0.AG)를 선언했으므로 `--auto` 는 자식에서 **활성**이다. 그 표 밖의 `sds-architecture-decision-approval` 은 business-decision 이라 `--auto` 에서 결정 위원회가 정하고, 그 위원회는 `--auto --max` 에서 **5인**이다(auto-option.md §2 · §7) — `--max` 를 빼면 무인 run 의 SDS 설계 결정이 3인 위원회로 조용히 줄어든다. `kiwi-tdd` 자신에게는 네 pass-through 를 전파하지 않는다 — 그 자식에게는 해당 게이트가 없다. 리뷰 hop 의 자식에 대한 전파는 이 문단 앞부분이 정한다. `--review-hop-owned-by-parent` 와 `--no-pipeline-emit` 는 반대로 **언제나 준다**: 앞의 것은 이 rung 의 step 창 리뷰를 아래 hop 이 소유한다는 뜻이므로 자식이 자기 홉을 한 번 더 돌려 §4.5 의 "정확히 한 번"을 깨지 않게 하고, 뒤의 것은 위임 유닛의 종료 줄이 `pipeline.jsonl` 에 섞이지 않게 한다. 둘은 위 "전파하지 않는" 열거에 속하지 않는다 — 자식이 그 두 인자를 **명시적으로** 받았을 때만 억제하므로, 여기서 빠지면 자식은 추론하지 않고 자기 홉을 돌린다.

**리뷰 hop** — 승급 여부와 무관하게, 아래 close-out 보다 **먼저** 이 step 의 커밋 창을 리뷰한다:

```
Skill({ skill: "kiwi-review-fix-loop", args: "--base {step_window_base} --head {step_window_head} --no-pipeline-emit [--auto] [--max] [--mini|--loops N] [--model <name>] [--skip-clean-code | --keep-clean-code]" })
```

`--close-reqs` 는 **주지 않는다** — `kiwi-tdd` 가 이미 `promote_step_requirement` 로 승급했고, 리뷰 루프의 `denominator` 는 `implemented` 요구만 담으므로 이미 승급된 step 요구는 애초에 그 안에 없고, 따라서 `scoped` 가 비어 `TASK_DONE` 이 정당하다 — 스킵이 아니라 셀 것이 없는 것이다. 창을 명시하는 이유도 같다: 범위를 주지 않으면 커밋이 끝난 깨끗한 트리에서 직전 5커밋으로 폴백한다.

리뷰가 고친 것은 close-out **앞에서 커밋한다** — 커밋하지 않으면 아래 종료 줄의 `terminal_review.head` 가 자기 결과를 담지 않은 커밋을 가리킨다. 이 hop 은 **red 단계에서 저작한 테스트를 수정하지 않는다**. `kiwi-tdd` 는 red 테스트 약화를 금지하지만 리뷰 루프의 시니어 fixer 에게는 그 제약이 없어서, 명시하지 않으면 이 rung 이 존재하는 이유인 규율을 합법적으로 무를 수 있다.

**테스트 충분성 확인** — 리뷰 hop 이 커밋한 **뒤**, 이 step 의 요구 ID 를 범위로(run 이 `--sds` 로 시작했으면 `--sds docs/spec/steps/<task>/design.md` 도) `../_shared/kiwi/test-sufficiency.md` 를 돈다. 리뷰가 테스트를 고쳤을 수 있으므로 `kiwi-tdd` 가 승급 직전에 돈 확인으로 대신하지 않는다. 공백이 남으면 `test-sufficiency-gap` 으로 멈춘다.

**반환 후 네 결과**:

- *승급됨*: `dispatch-route` result line 에 `outcome: "delegated-complete"` 와 `status: "complete"` 를 함께 기록하고, **P.5 run lock 을 해제**하고, 통합 브랜치를 그대로 두고 run 리포트에 지명하고, `validate` → `sync-index` → `validate --fail-on-warning` 을 실행한다. 살아남은 드리프트는 `post-merge-index-drift`(critical)다. run 리포트에 테스트 충분성 확인 결과를 적는다. 그 뒤 `next_hint: null` 과 rung 및 step 을 지명하는 summary 로 `pipeline.jsonl` 이벤트 1건을 emit 하고 중단한다.
- *자식 자신의 게이트에서 정지*: 그대로 보고하고 멈춘다. **다시 라우팅하지 않는다.** 그것들은 misroute 가 아니라 run 안의 결함이다.
- *경계 redirect 발화*: E1 로 승격한다(§4.7).
- *리뷰 hop 이 `NEEDS_USER` · `FAILED` 를 반환하거나 kept finding 을 남기고 끝남*: `child-pipeline-needs-user-or-failed` 로 중단한다. 덮는 실행이 아니므로 run 은 완료로 보고하지 않는다.

#### 4.5.3 `R-ORCH` → 공용 wave 엔진을 직접 구동

**진입 전에 probe 말고 존재해야 하는 것은 없다.** 이 rung 은 자기 전제조건을 스스로 생산한다 — 1.d 의 설계, 2.a 의 SRS 처음 저작, 2.d 의 작업 그래프, 3.c 의 (`--sds` 면) wave 별 SDS.

**`R-ORCH` 는 스킬 호출이 아니다.** 오케스트레이터는 자기 흐름을 계속하면서 `_shared/kiwi/wave-decomposition.md` 와 `_shared/kiwi/parallel-waves.md` 와 `_shared/kiwi/verify-loop.md` 와 `_shared/kiwi/run-ledger.md` 를 호출하고, artifact root 로 `docs/research/{work}/` 를 넘긴다 — `kiwi-wave-master` 가 `docs/analysis/kiwi-wave-master-{run_id}/` 를 넘기는 자리다.

**`kiwi-orchestrator` 는 `kiwi-wave-master` 를 결코 호출하지 않는다.** 근거 네 가지:

1. 추출 뒤에는 형제 스킬을 호출하는 것이 **중복 경로**다 — 이미 참조하는 모듈에 닿으려고 스킬을 하나 더 거치는 것이기 때문이다;
2. 형제의 **입력 계약이 맞지 않는다** — 자기가 쓰지 않은 입력 문서를 요구하고, 오케스트레이터가 저작해 동결한 기준선에서 설계 항목을 다시 파생시킨다;
3. 형제의 **run 스코프 pin 이 충돌한다** — 저널 root 와 회귀 baseline 이 오케스트레이터 자신의 P.4 pin 과 부딪힌다;
4. 중첩 run 은 하나의 논리적 run 에 대해 **두 번째 `run_id` 와 두 번째 engine 값**으로 한 저널에 줄을 쓴다 — v1.4.0 이 추가한 판별자를 무력화한다.

**사용자가 `kiwi-wave-master` 를 명시적으로 지목한 요청은 가로채지 않는다.** 분류하지도 않고 run 을 시작하지도 않는다 — 요청이 형제 스킬을 지목했다고 보고하고 멈춘다.

**wave 마다의 위임은 이름으로 개별 호출한다** — 이 rung 의 wave 위임은 `kiwi-pipeline` 을 **어떤 호출 형태로도** 거치지 않는다. `05` 의 흐름이 SDS 작성(`--sds`)과 구현 사이에 `derive-readiness`(3.c′)와 `commit-wave-inputs`(3.d)를 끼우는데 파이프라인의 고정 사슬에는 그 이음매가 없기 때문이다. `--none-cycle` 도 해법이 아니다 — 단일 다음-단계 조언자 역시 이 rung 의 동작이 아니므로, 거부의 대상은 플래그가 아니라 스킬이다.

```
Skill({ skill: "kiwi-srs", args: "PRD_PATH=docs/prd/{prd}.prd.md TARGET=<제품 target> --research-doc design/00.design.md
        --constraints-doc design/constraints.json [--auto] [--max] [--mini|--loops N]" })   (2.a — run 당 한 번)
Skill({ skill: "kiwi-srs-feasibility", args: "TARGET=<제품 target> [--auto] [--max] [--mini|--loops N]" })   (2.a′ — run 당 한 번)
speckiwi orchestrate wave propose --target <t> --files <path> --run-id {run_id} --json
(2.d — `<t>` 는 제품 target, `<path>` 는 `waves/expected-files.json`)
Skill({ skill: "kiwi-sds", args: "TARGET=<제품 target> --req-filter <노드의 요구 집합> --sds-id {run_id}-wave-{n}
        --convergence-registry design/convergence-registry.json --existing-modules existing-modules.json --no-pipeline-emit
        [--auto] [--max] [--mini|--loops N] [--model <name>]" })   (--sds 일 때만)
$kiwi-pm --req-filter <요구 하나> --run-id {run_id}-wave-{n}-<요구 ID 소문자> --no-final …   (wave 의 워커가 요구마다 — §10; --sds 면 그 요구를 담은 조각을 --sds 로도)
Skill({ skill: "kiwi-srs", args: "REQ_PATH=waves/stage-{s}/srs-deltas.md PRD_PATH=docs/prd/{prd}.prd.md TARGET=<제품 target> [--auto] [--max] [--mini|--loops N]" })   (3.i′ — stage 당 한 번, 델타가 있을 때만)
Skill({ skill: "kiwi-review-fix-loop", args: "--base {last_merge_commit} --head {host_tip}
        --no-pipeline-emit [--auto] [--max] [--mini|--loops N] [--skip-clean-code | --keep-clean-code]" })   (3.k — 병합 뒤 호스트가 만든 커밋)
```

SRS 저작의 두 호출(2.a 처음 저작, 3.i′ 증분 저작)은 호스트가 하나씩 직렬로 하고(`wave-srs-registration.md`), `--sds` 면 SDS 작성은 wave 마다 독립 서브에이전트가 병렬로 한다 — `--serial` 이면 하나씩(`parallel-waves.md §2`). `kiwi-sds` 가 크기 상한 때문에 SDS 를 조각으로 나눠도(`--sds`) wave 하나 = lane 하나 = 워커 하나이고, 그 워커가 조각 순서대로 `kiwi-pm` 을 한 번씩 부른다(`parallel-waves.md §3`). 각 wave 의 워커는 자기 창을 `--close-reqs` 없이 스스로 리뷰한다(§10). 호스트의 `$kiwi-review-fix-loop` 교정 hop 은 **병합 뒤 호스트가 만든 커밋**에 대해서만 실행하며 **`--commit-lane-work` 도 `--close-reqs` 도 전달하지 않는다** — 워커의 창을 호스트가 다시 리뷰하지 않는다.

3.m 이 §13.2 의 분류로 라우팅하는 호출과 `verify-loop.md` §7 의 개선 위임이 부르는 호출도 위 블록의 호출 형태를 그대로 쓰고 `[--auto] [--max] [--mini|--loops N]` 을 함께 싣는다 — 범위를 좁히려고 `--req-filter` 나 `--sds-id` 를 더한 재실행도 마찬가지다.

**stability 승급은 run 당 한 번(2.a′)과 노드마다의 스케줄 직전(3.c′)이다.** 2.a′ 는 처음 저작 뒤 `$kiwi-srs-feasibility` 를 `TARGET=<제품 target>` 으로 한 번 부르고, wave 마다 부르지 않는다. 뒤 wave 의 요구는 `draft` 로 남아도 되고, 3.c′ 가 그 노드를 스케줄하기 직전에 `--req-filter <그 draft 요구>` 로 올린다(`parallel-waves.md` PW-4). 노드의 요구가 전부 `evolving` 이상이면 그 승급은 건너뛴다 — `kiwi-pipeline` 의 `조건부 feasibility` 절이 이미 쓰는 조건과 같은 조건이며, 승급 판정 기준을 두 벌로 만들지 않으려고 `update_stability` 를 직접 부르지 않고 그 기준을 소유한 스킬을 부른다. **위의 `kiwi-pipeline` 거부는 wave 를 파이프라인에 라우팅하는 것을 막는 것이지 형제 스킬을 이름으로 부르는 것을 막는 것이 아니다** — 뒤 세션이 그 문장을 근거로 이 홉을 지우지 않게 여기 적는다. 그 스킬이 구현 가능성을 낮게 판정해 `draft` 로 남기면 3.c′ 는 여전히 멈추며, 그때 멈추는 것이 옳다 — 그 경우 `update_stability` 시도가 저널과 요구의 Change Notes 에 남으므로, 홉이 실행되지 않은 것과 구분된다.

**wave 의미 게이트는 상속되지 않고 오케스트레이터 자신의 `critical_gates[]` 에 선언되어 있다**(§0.G): `wave-verify-kept-finding` · `wave-verify-fail-residual` · `wave-verify-cross-wave-fix-required` · `final-verify-kept-finding` · `wave-decomposition-coverage-gap` · `out-of-scope-user-consent` · `wave-append-cap-exhausted` · `decomposition-input-missing` · `child-srs-needs-user-or-failed` · `child-pipeline-needs-user-or-failed` · `unsafe-option-refused` · `wt-delegation-refused` · `invalid-loop-option` — **13개 전부**. `parallel-waves.md §4` 의 계약 게이트도 같은 이유로 전부 §0.G 에 있다.

이유를 함께 적는다. **뒤 세션이 중복이라고 지우지 않게** 하기 위해서다. **`_shared` 모듈은 자식이 아니다.** 자식 게이트 상속 규칙의 전제는 *실행 중인 자식 스킬이 `gate_id` 를 bubble 하는 것*인데, `R-ORCH` 의 `_shared` 모듈은 게이트 선언을 담지 않으며 **아무것도 bubble 하지 않는다**. **게이트 선언은 구조상 스킬 단위다.** 그리고 심각도가 선언되지 않은 게이트는 `business-decision` 으로 떨어져 `--auto` 아래에서 위원회가 승인한다.

위임 rung 에 적용되는 **상속 안전 규칙 둘**(§0.4): 자식이 `NEEDS_USER` 또는 `FAILED` 를 반환하면 `--auto` 라도 부모가 중단한다. 자식이 **자기** 게이트 표의 게이트를 bubble 하면 부모 표에 **같은 이름의 행이 없어도 무조건 중단**한다.

> 이 절은 [references/routing.md](references/routing.md) 의 「4.6-4.7」에 있다 — route-proposal 게이트를 처리할 때와 승격·하향을 판단할 때 읽는다.

## 5. Phase 1 — intake

### 5.1 세 단계

1. **소스 분류** — **닫힌 분류**다. **얇은 의도**, **연구 또는 설계 문서**, **GitHub 이슈** 셋뿐이고 각각 자기 동사를 갖는다: `intake-qna` · `intake-document` · `intake-issue`. 같은 단계에서 소스와 무관하게 **입력이 버그를 보고하는지** 판정한다 — 판정 기준과 버그 입력의 처리는 §5.3 이다.
2. **조사** — **조사자 3 기를 병렬로** 실행한다(`--serial` 이면 하나씩). stance 는 **intent** · **code-context** · **architecture-fit** 셋이며 동사는 `intake-investigate` 다.
3. **갭 열거** — **조사자가 닫지 못한 갭은 전부 사용자에게 QnA** 로 낸다.

intake 기록은 `01.intake.md` 에 쓴다. **loop D** 의 열린 질문 **분모**는 이 문서의 미해소 항목에서 계산된다(§6.2).

### 5.2 `--auto` 아래에서 위원회가 답한 intake 질문

`--auto` 때문에 intake 설계 질문을 사용자가 아니라 위원회가 답하면, 그 사실을 **세 곳에** 기록한다. **셋 중 둘만 기록하는 것은 이 규칙을 만족시키지 못한다.**

1. **Phase 0 고지** — run 헤더에 `--auto` 가 유효하며 설계 질문을 사용자가 아니라 위원회가 답한다고 적는다. 그리고 별도로 **Phase 1.c 줄**에 갭 열거가 산출한 **실제 질문 개수**를 적는다. 개수는 갭 열거 전에 존재하지 않으므로 **Phase 0 헤더에 개수를 넣지 않는다**;
2. `00.run-contract.md` 의 **`intake_autonomy` 블록** — **Phase 1 끝** 수정에서 기록하며 세 가지를 담는다: `--auto` 가 설계 질문에 답했는지, **몇 개인지**, per-decision **감사 기록이 어디** 있는지;
3. 위원회가 결정한 intake 행마다 `kiwi/waves.jsonl` 한 줄 — v1.4.0 `decision` 필드 위에 `question` · `options` · `decision` · `rule` · `committee_size` · `confidence` 와 `origin: "intake"` **일곱 키를 전부** 운반한다. 이 줄은 run 전체 줄이라 `wave: "all"` · `order: 0` · `target: "all"` 을 싣는다 — intake 는 그래프가 생기기 전이라 어느 노드의 줄도 아니고, `orchestrate journal append` 는 `wave-<n>`(n≥1) 과 `"all"` 밖의 wave 값을 `journal-wave-invalid` 로 거절한다. 예전 run 이 `wave-0` 으로 쓴 intake 줄은 고치지 않고 그대로 둔다 — `orchestrate wave check` 가 `phase: "intake"` 줄을 노드 대조에서 뺀다.

intake 질문은 게이트 어휘 밖이므로 `orchestrate auto-gate` 로 내지 않는다 — `--auto` 아래에서는 `auto-option.md` §3 의 산문 규칙으로 결정한다.

이 라우팅은 **기록된 이탈**이지 **사용자가 수락한 저하가 아니다**. 어떤 사용자도 수락하지 않았고 설계가 선택했다. 세 기록은 이 이탈의 격상이 어떻게 판정되든 그대로 유지된다. `design-intake-insufficient` 는 loop D 의 **cap 소진**에 `needs-decision` 또는 `contradicts-existing` 행이 열려 있을 때 그대로 발화한다 — 기록은 기존 게이트를 대체하지 않고 보완한다.

> 이 절은 [references/bug-input.md](references/bug-input.md) 의 「5.3」에 있다 — 입력이 버그 보고일 때 읽는다.

## 6. 설계 문서와 loop D

### 6.1 `design/00.design.md` — 표시된 구조

run 의 설계 문서는 **영문**으로, **body scope** 작업으로 저작한다. `tdd` 모드의 step 스코프 라우팅은 오케스트레이터 자신의 wave 흐름을 다시 라우팅하지 않는다.

마킹 규칙:

- 설계 항목은 **최하위 heading 아래의 최상위 목록 행**이며 `[D-nnn]` 로 시작한다. 통합 항목은 `[I-nnn]` 을 쓰고 같은 규칙을 따른다. id 는 **고유하고 연속이며** 한 run 안에서 **재사용되지 않는다**;
- 표시된 항목은 **정확히 한 개의 규범 토큰 출현**을 담는다. `MUST NOT` 은 한 번으로 세고 두 번으로 세지 않는다. **출현이 없는 항목은 거부되고 둘인 항목은 쪼갠다**;
- **인용문과 코드펜스 내용은 항목 스캔과 미표시 산문 스캔 양쪽에서 제외**된다;
- 최하위 heading 아래 문단이 `[D-nnn]` 또는 `[I-nnn]` 행 **밖에서** 규범 토큰을 운반하면 `unmarked-normative-prose` 를 올린다. 경고가 아니라 **critical 게이트**이며 **정확한 줄 번호를 지명**한다. 구제책은 **그 줄을 표시하거나 다시 쓰는 것 둘뿐**이다.

경고가 아니라 게이트인 이유: 누락은 조용하고 개수는 하중을 진다. **적게 센 `design_items[]`** 는 loop D 의 **동결 분모를 줄이는데** `invariant_digest` 는 드리프트를 보고하지 않으므로 설계 안의 다른 어떤 것도 이를 잡지 못한다.

**`P-DESIGN-FROZEN` 이 성립하기 전에는 어떤 구현 동사도 실행되지 않는다.** 위반은 `design-not-frozen` 이다. 순서는 **동결 다음 구현**이며 그 반대가 아니다.

### 6.2 loop D 의 동결 분모

**정확히 세 집합**이며 **라운드 1 전에 외부에서 계산**되고 라운드 진입 시 동결되며 **검증자가 계산하지 않는다**.

1. **열린 질문 집합** — `01.intake.md` 의 모든 미해소 항목, 즉 QnA 잔여분에 `$kiwi-srs-research` 가 보존한 모든 **이견 항목**을 더한 것;
2. **구현가능성 집합** — `[D-nnn]` **설계 항목마다 한 행**, verdict 는 닫힌 3값 `implementable` · `needs-decision` · `contradicts-existing`. **`contradicts-existing` 은** 기존 코드베이스를 가리키는 **`file:line` 포인터를 요구한다** — 없으면 finding 이 아니라 **의견**이다;
3. **제약 집합** — **비어 있어도 항상 기록되는** `design/constraints.json`.

**PASS 는 다섯 연언이 모두 성립할 때다**:

1. 모든 열린 질문이 **답 포인터로 해소**되었거나 지명된 사유로 유예되었을 것;
2. `needs-decision` 0;
3. `contradicts-existing` 0;
4. 제약 위반 0;
5. 그 라운드에서 **어떤 수정도 적용되지 않았을 것**.

**`needs-decision` 행을 낸** `verify-design` 라운드는 그 행을 질문으로 삼아 `intake-qna` 동사로 되돌아가고 루프가 **재진입**한다. 이것이 "설계가 아직 약한 곳은 사용자에게 묻는다"가 실제로 일어나는 자리이며, 열망이 아니라 동사다. cap 이 `needs-decision` 또는 `contradicts-existing` 행을 남긴 채 소진되면 `design-intake-insufficient` 다.

---

## 7. Phase 2 — 분해, 수렴 레시피, 거부 하한

### 7.1 wave 분할

`wave-decomposition.md` §2 의 순서를 그대로 따른다 — 2.a 처음 저작, 2.a′ feasibility 한 번, 2.b PRD 커버리지, 2.d 영향 분석 → `orchestrate wave propose` → 메타데이터 → `orchestrate wave check` → 그래프 커밋. artifact root 는 `docs/research/{work}/` 이고, `constraints_path` 는 loop D 가 비어 있어도 기록하는 `design/constraints.json` 이다.

### 7.2 수렴 레시피와 lane 적격

모든 수렴점은 **닫힌 4값 enum** 에서 `recipe.kind` 를 선언한다: `exclusive-lane` · `orchestrator-only` · `regenerate` · `replay`. 그 enum 의 recipe 를 갖지 않은 수렴점은 Phase 2.c 에서 `convergence-without-recipe` 로 거부한다.

lane 적격은 매칭된 수렴점의 `recipe.kind` 에서 결정하며 **가장 제약적인 것이 이기는 우선순위**를 따른다.

```
orchestrator-only > replay > regenerate > exclusive-lane
```

이 순서는 경로를 레지스트리에 매칭하는 **모든 자리에서 동일하게 적용**한다. lane 하나는 wave 하나의 워커다.

| recipe.kind | lane 적격 | 결과 |
|---|---|---|
| **`exclusive-lane`** | 적격 | wave 전체 **유일성 제약** 아래 — 그 경로를 건드리는 wave 는 모두 그것을 자기 쓰기 집합(`files[]`, `--sds` 면 SDS 쓰기 집합도)에 적으므로, 쓰기 집합 겹침이 그 wave 들을 서로 다른 stage 로 가른다. 한 stage 에서 그 경로를 소유하는 워커는 최대 하나다 |
| **`orchestrator-only`** | 부적격 | wave 항목의 `files[]` 에도 (`--sds` 면) wave SDS 의 Files 에도 적지 않는다. 호스트가 병합 뒤 3.k activity (1) 에서 처리한다 |
| **`regenerate`** | 부적격 | wave 항목의 `files[]` 에도 (`--sds` 면) wave SDS 의 Files 에도 적지 않는다. 생성기는 호스트가 병합 뒤 3.k activity (1) 에서 돌린다 |
| **`replay`** | 부적격 | wave 항목의 `files[]` 에도 (`--sds` 면) wave SDS 의 Files 에도 적지 않는다. 호스트 root 의 재생(3.i)이 적용한다 |

부적격 경로를 노드의 `files` 에서 빼는 것은 2.d 의 영향 분석이(`wave-decomposition.md §2`), `--sds` 면 SDS 에서 빼는 것은 `kiwi-sds` 가 `--convergence-registry design/convergence-registry.json` 으로 받은 레지스트리를 읽어서 한다(`parallel-waves.md §3`). 스케줄 도구는 레지스트리 경로를 빼지 않으므로, 그 경로가 `files[]` 나 SDS 에 남으면 겹친 wave 들이 서로 다른 stage 로 갈라질 뿐 오류는 나지 않는다.

> 이 절은 [references/recovery.md](references/recovery.md) 의 「7.3」에 있다 — Phase 2 에서 거부 하한이나 하향이 문제될 때 읽는다.

## 8. wave 설계 문서는 없다 (FR-FLOW-215)

wave 마다 설계 문서를 쓰지 않는다 — 설계는 1.d 의 run 설계 하나이고, wave 의 범위는 그래프 노드의 `acs` 다. 동사 `author-wave-design` · `verify-wave-design` 은 옛 run 의 저널 줄을 읽기 위해 enum 에만 남는다(§V).

---

> 이 절은 [references/sds.md](references/sds.md) 의 「9」에 있다 — run 이 `--sds` 로 시작했을 때 읽는다.

## 10. Phase 3.f – 3.j — wave 워커 실행

실행 절차는 `../_shared/kiwi/parallel-waves.md` §5 의 PW-5 ~ PW-11 이 소유한다 — dispatch, 워커가 하는 일, join, 판정, 병합, 재생, 반납. 본 절은 그 절차에 대해 이 스킬이 약속하는 것만 적는다.

**lane 하나는 wave 하나의 워커다.** 한 stage 의 워커들은 **기본이 병렬**로 한꺼번에 dispatch 되고, `--serial` 이면 하나씩이다 — 이 etc 렌더링은 기본이 직렬이다(§0.I). 직렬도 같은 실행 경로 — 워크트리 워커를 동시성 1 로 — 이며, 격리 워커를 띄울 수 없는 런타임은 직렬로 돌고 이유를 기록한다(§0.I). stage 계획 lock 의 경로는 `docs/research/{work}/waves/stage-{s}/lanes.lock.json` 하나뿐이고, 그 경로를 읽거나 쓰는 명령에는 언제나 명시적으로 넘긴다.

각 wave 의 워커는 노드의 요구를 `acs` 에서 요구 ID 가 처음 나오는 순서대로 하나씩, 요구마다 이 실행자를 부른다(`parallel-waves.md` PW-6):

```
$kiwi-pm --req-filter <요구 하나> --run-id {run_id}-wave-{n}[-r{m}]-<요구 ID 소문자>
         --session-suffix w{n}s{s}l{k} --no-final --no-pipeline-emit --commit-lane-work --defer-srs-mutation <queue>
         [--sds <그 조각>] [--resume] [--auto] [--max] [--model <name>] [--mini|--loops N]
         [--regression-baseline <the P.4 pin>]
```

`--sds` 면 그 요구를 `@req` 로 담은 SDS 조각을 `--sds` 로 함께 준다. 그 SDS 가 조각으로 나뉜 wave 도 워커 하나다(`parallel-waves.md §3` · PW-6). 앞 요구가 `TASK_DONE` 으로 끝나야 다음 요구로 가고, 요구 하나가 실패하면 노드를 멈춘다. 마지막 요구 뒤에 워커는 자기 창을 `--close-reqs` 없이 한 번 리뷰하고(`parallel-waves.md` PW-6 의 호출, `[--auto] [--max] [--mini|--loops N]` 을 싣는다), wave 범위의 테스트 충분성 확인을 돈다.

노드의 `verification_cmd` 가 있으면 워커는 그 명령을 그 wave 안의 빠른 선행 검사로 먼저 돌릴 수 있다. 판정 · 재시도 · 착지는 여전히 run 이 pin 한 `verification_cmd` 로 한다(`parallel-waves.md`).

### 10.1 워커 실행자의 세 약속

1. **`--commit-lane-work` 는 여전히 필수**다 — 없으면 `kiwi-pm` 이 **아무것도 커밋하지 않아** wave 의 산출물이 워커 워크트리의 커밋되지 않은 변경으로 남고 호스트가 병합할 것이 없다.
2. **커밋은 네 `Orch-*` trailer 를 유지한다** — `Orch-Run` · `Orch-Wave` · `Orch-Stage` · `Orch-Lane` — 그리고 **subject 표식을 담지 않는다**.
3. **`--serial` 은 동시성만 바꾸고 실행자를 바꾸지 않는다** — 직렬 run 도 `--defer-srs-mutation` 을 넘기고, `kiwi-coder` 의 네 의무 MCP mutation 은 호스트의 재생(3.i)이 run root 에서 적용한다.

### 10.2 `serial-unit-failed` 의 세 disjunct

- wave 의 `verification_cmd` 가 **같은 단위로 1회 재시도한 뒤에도** 비-0 으로 끝났다;
- wave 의 워커가 **커밋을 하나도 만들지 않았고** 워커가 그 `$kiwi-pm` 실행 자신의 `docs/analysis/` 번들에 `intentionally_empty` 사유를 선언하지도 않았다;
- 워커의 `$kiwi-pm` 이 `NEEDS_USER` 또는 `FAILED` 를 반환했다.

### 10.3 `intentionally_empty` 처분

**wave 단위**이며 운반체는 워커의 `docs/analysis/kiwi-pm-…` 번들이다. 항목은 그 wave 의 단위 id 와 **20자 이상의 `reason`** 을 담는다.

**허용 조건은 두 연언이다**: 그 wave 의 `verification_cmd` 가 0 으로 끝나고, 그 wave 의 lane 쓰기 집합(lock 의 `writeSet`)의 어떤 경로도 워커의 base 와 head 사이에서 **달라지지 않았을 것**. 두 번째 연언은 **워커의 주장이 아니라 호스트가 트리에서 다시 계산한다**.

**처분은 `checked` 이지 `expected` 에서의 제거가 아니다.** wave 는 `expected` 에 남고 위 두 연언 위에서 `checked` 에 들어간다. 승급(§14)에서는 **landed** 로 세되 `type="test"` 증거만 갖고 **`type="commit"` 참조는 없다**.

### 10.4 분할 공개와 재개 계약

stage 계획은 **3.e 에서 동결되고 3.e′ 에서 dispatch 전에 공개된다.** `partition-review-unrecorded` 는 `business-decision` 게이트이며(§0.S), **3.e** 에서 동결된 lane 계획 **digest** 와 같은 digest 를 기록하고 verdict 가 `pass` 인 `review-partition` result line 이 없는 wave 를 거부한다.

실행자의 재개 계약: 복구는 `Orch-Run` · `Orch-Wave` · `Orch-Stage` · `Orch-Lane` 과 요구 ID trailer 를 읽는다 — 요구의 구현 커밋이 이번 dispatch base 이후(`<base_sha>..`)의 **워커 브랜치나 `frozen.integration_branch`** 에 이미 있으면 그 요구의 `$kiwi-pm` 을 다시 돌리지 않고, 테스트 커밋만 있으면 그 구현부터 잇는다(`parallel-waves.md §6`). 그 요구의 `pm-state.json` 이 있으면 `$kiwi-pm` 에 `--resume` 을 준다. 살아 있는 워커는 다시 dispatch 하지 않는다(`parallel-waves.md §6`).

---

## 11. Phase 3.k — stage 마감

### 11.1 중복 감사

charter 의 무-중복 요구는 **선적된 탐지 기제 하나와 기록된 부재 하나**로 이행한다.

중복 감사는 **Phase 3.k activity (2) 에서**, 그 wave 의 작업이 `frozen.integration_branch` 에 착지한 뒤에 실행된다. 입력은 `frozen.integration_branch` 위 **그 wave 자신의 커밋 범위와, 같은 stage 의 다른 wave 들 중 착지한 것들의 커밋 범위**이며, 각 범위는 lanes lock 이 기록한 자기 wave 의 쓰기 집합으로 제한한다 — 비교되는 lane 은 한 stage 의 워커들이다. 한 stage 의 쓰기 집합은 서로소이므로 감사가 찾는 것은 같은 파일의 겹침이 아니라 **서로 다른 파일에 같은 심볼이나 블록이 두 번 생긴 것**이다. 워커 자신의 브랜치에서 입력을 가져오지 않는다.

산출물은 `waves/wave-{n}/duplication-audit.md` 이고 finding 마다 한 행이 `symbol_or_block` · `lanes[]` · `paths[]` · `verdict` 를 담는다. verdict 는 **닫힌 3값** `duplicate` · `parallel-evolution` · `acceptable` 이다.

`duplicate` 행의 해소는 **정확히 한 형태**만 허용한다: `issue:{id}` — 그 wave 의 `issues.md` 에 열린 `local-defect` 행을 지명하는 것. **메모는 해소가 아니다.** 그 형태가 아닌 `duplicate` 행에서 `cross-lane-duplication-unresolved` 가 발화한다.

verdict 는 **기록된 서브에이전트 판단이고, 도구는 산출된 후보마다 닫힌 enum 의 verdict 가 기록되었는지만 검사한다**.

**무-중복의 예방 절반은 주장하지 않고 부재로 기록한다.** 파일 수준에서는 한 stage 의 wave 들이 이미 서로소인 쓰기 집합을 갖고, 심볼 수준에서는 wave 들이 선언한 심볼(`--sds` 면 SDS Interfaces)을 wave 사이에서 비교하는 검사가 **없다**. 이 부재는 **X-04** 로 격상되어 있다. `shared-substrate` 충돌 사유도 그에 딸린 게이트도 선언하지 않는다.

### 11.2 병합 뒤 호스트가 만든 커밋의 리뷰

3.k activity (5) 는 병합 뒤 **호스트가 만든 커밋만** 리뷰한다 — 수렴 레시피, 재생, 인덱스 동기화가 만든 커밋이다. 워커의 창은 그 워커가 이미 리뷰했으므로 다시 보지 않는다. 호출은 §4.5.3 의 마지막 줄이며 `--base` 는 그 stage 의 마지막 병합 커밋, `--head` 는 호스트의 tip 이다. 호스트가 만든 커밋이 없으면 창이 비고 `not-applicable-empty-window` 다. 커밋은 있지만 그 창의 파일을 `kiwi-review-fix-loop` §11 의 부류 표로 걸렀을 때 코드 파일이 하나도 없으면 — 수렴 레시피·재생·인덱스 동기화의 `docs/spec/` · 인덱스 · README · 스킬 미러 커밋뿐이면 — hop 을 부르지 않고 `no-host-code-commits`(호스트 코드 커밋 없음)를 그 stage 마감의 저널 줄 `notes` 와 run 리포트에 적는다(`parallel-waves.md` PW-12). 그 스킬은 코드 전용이라 불러도 `empty-code-scope` 로 멈출 뿐이고, 워커 창은 워커가, run 전체는 run 창 종료 리뷰가 본다. 리뷰가 고친 것은 3.l 앞에서 커밋한다.

### 11.3 stage 마감의 `validate` → `sync-index`

`speckiwi validate` 다음 `sync-index` 를 **Phase 3.k activity (3)** 에서 stage 마다 정확히 한 번 실행한다 — 그 stage 의 모든 wave 의 워커가 병합되고(3.h) 그 유예 SRS mutation 이 재생된(3.i) **뒤**, 그리고 **3.l 의 loop P 앞**이다. 그래서 각 wave 는 자기 착지 뒤에 이 실행을 정확히 한 번 거친다.

두 명령의 순서는 **`validate` 가 먼저, `sync-index` 가 나중**이다.

`sync_index` 가 실행된 뒤에도 `validate --fail-on-warning` 이 드리프트를 보고하면 `post-merge-index-drift` 로 run 을 중단한다.

이 실행은 **wave 워커의 병합과 그 유예 SRS mutation 의 재생 뒤**에 오므로, charter C4 의 "모든 병합 뒤" 의무가 붙는 자리가 바로 여기다. lane 하나가 wave 하나의 워커이므로 lane 의 병합이 곧 wave 의 병합이다.

---

## 12. Phase 3.l — loop P

### 12.1 검증 범위와 착지

loop P 는 `verify-loop.md` 의 wave 종료 검증을 그대로 돈다 — 기계 검사가 먼저이고(그 문서 §2), 라운드마다 새 검증자가 red 테스트만 kept finding 으로 남긴다(§3 · §4). 검증자에게 주는 것은 그 문서 §3 의 목록뿐이다 — 그 노드의 `prd_items` 와 요구 ID · AC(`orchestrate wave show`), run 의 PRD 경로와 제외 항목, 그 wave 의 diff 창, 통합 항목, run 의 제약 파일(`constraints_path`). `00.charter.md` · `01.intake.md` · 설계 문서 · `lanes.lock.json` · 워커 매니페스트는 호스트가 기계 검사와 착지 판정에 읽고 검증자에게 넘기지 않는다. SDS 가 있으면 3.n 의 close-out 이 지우기 전에 읽는다.

**착지는 기계 판정이다** — 검증자가 아니라 호스트가 센다.

- `expected` = `lanes.lock.json` 이 그 wave 에 배정한 lane — 그 wave 의 워커 하나;
- `checked` = 그 wave 의 `Orch-Wave` 와 `Orch-Lane` trailer 를 운반하는 구현 커밋이 통합 head 에서 도달 가능하고 **그리고** `verification_cmd` 가 통과한 그 lane, 또는 허용 가능한 `intentionally_empty` 선언을 운반하는 그 wave. 그런 wave 는 `expected` 에 남고 `checked` 에 들어가며 **`expected` 에서 제거되지 않는다**.

스케줄되었으나 **착지하지 않은 워커 하나가 통과를 금지한다**. 워커 자신의 **worklog `TASK_DONE` 은 착지의 증거로 인정하지 않는다** — 같은 주체가 쓴 것이므로 독립성을 더하지 않는다.

loop P 의 단위 계층과 착지 판정이 세는 명령은 run 이 pin 한 `verification_cmd` 다 — 노드의 `verification_cmd` 는 wave 안의 빠른 선행 검사일 뿐 loop P 의 판정에 들지 않는다.

**loop P 가 병합된 결과를 SRS · SDS · 기록된 결정과 다르다고 판정하면, 원래 워커가 아닌 독립 서브에이전트가 고치고 loop P 가 다시 검증한다** — 경로는 `verify-loop.md` §7 이다(`parallel-waves.md` PW-13).

### 12.2 진동

공용 검증 엔진(`verify-loop.md`)은 같은 `finding_id` 가 2 라운드 이상에 걸쳐 닫혔다 다시 열리거나 같은 hunk 가 되돌려졌다 다시 적용되면 남은 라운드 cap 을 소진하지 않고 **즉시 종료**한다. `verdict = fail-residual` 과 `reason_class` 값 `oscillation` 을 함께 기록하고 `verification-oscillation` 을 올린다. 이 규칙은 엔진에 있으므로 D·W·P·F 모든 루프에 도달한다.

---

## 13. Phase 3.m — wave 경계 이슈 프로토콜

### 13.1 입력 합집합

3.m 의 분류 입력은 loop P 의 `verification.residual[]` 만이 아니라 run 이 산출한 **모든 pre-merge 검증 루프의 잔여분** — **loop D · W** — 을 함께 담는다. 공용 엔진에 **pass-with-residual** 로 닫는 경로가 있고 모든 루프가 그것을 쓰므로 **통과한 루프도 잔여를 운반할 수 있다** — 합집합은 깨끗한 run 에서도 **공허하지 않다**. 워커 매니페스트가 보고한 `out_of_lease_paths[]` 와 워커 리뷰 보고서의 잔여도 합집합에 들어간다.

합집합에 들어온 잔여는 아래 **닫힌 6값 분류**를 받고 `P-WAVE-ISSUES-CLOSED` 의 적용을 받는다. 분류되지 않은 잔여는 3.m 에서 `wave-issues-open` 을 발화시킨 채로 남는다.

### 13.2 닫힌 분류 목록

`wave-issue-triage` 는 **3.m 에서, loop P 뒤·`promote-requirements` 앞**에 실행되며 `waves/wave-{n}/issues.md` 와 생성된 `issues.lock.json` 을 쓴다. 이 verb 와 `promote-requirements` 의 줄이 loop P 의 `pass` 를 가리지 않는다: `verification` 을 싣지 않은 줄 — verb 의 `intent`·`result` 원장 줄 등 — 은 `phase` 를 `wave-verify` 로 달아도 wave-verify 기록이 아니며, 게이트는 `verification` 을 실은 wave-verify 줄(`orchestrate round record` 가 쓰는 라운드 줄) 가운데 최신 1줄만 본다 — `journal append` 의 `complete-without-latest-pass` 거절은 그 줄의 번호와 verdict 를 적는다. **모든 이슈는 정확히 하나의 분류를 받고 목록은 닫혀 있다.**

합집합의 잔여는 MCP `orchestrate_issue_open` 에 `payload` 로 행 하나를 주어 원장에 열고, MCP 가 없으면 CLI `speckiwi orchestrate issue open --payload <payload> --ledger <path> --json` 이다. 이 호출은 아래 여섯 밖의 분류를 거절하고, 원장이 이미 들고 있는 `issueId` 도 함께 거절한다 — 같은 id 가 둘이면 중복 감사의 `issue:{id}` 해소가 어느 행을 가리키는지 정해지지 않으며, `orchestrate wave close` 의 분류 검사는 중복 id 를 보지 않는다. 그래서 원장에 행을 더하는 자리는 이 호출이고, 거절은 `wave-issues-open` 으로 온다.

원장 행의 형태: `issueId` 는 비어 있지 않은 문자열이고, `wave` 는 양의 정수 또는 `wave-<n>` 이며 도구가 정수로 저장한다. 나머지 필드(`class` · `source` · `resolutionKind` · `resolutionRef` · `userDecisionRef` · `designLockDigest` · `deferralReason`)는 문자열 또는 null 이다. `issue open` 과 `orchestrate wave close` 에는 같은 `--ledger` 를 준다 — `wave close` 는 원장 파일이 없으면 오류로 거절하므로 run 은 첫 wave 를 dispatch 하기 전에 원장 파일을 내용 `[]` 로 만든다(잔여가 0건인 wave 도 닫을 원장이 있어야 한다). `--wave` 는 `1` 과 `wave-1` 을 둘 다 받으며, `wave` 를 정수로 읽을 수 없는 행이 있으면 거절한다. 경로가 갈리면 `wave close` 가 `issue open` 이 연 행을 보지 못한다.

| class | 뜻 | 경로 |
|---|---|---|
| **`local-defect`** | 코드가 틀렸고 설계는 맞다 | 그 wave 의 커밋 범위에 대한 `$kiwi-review-fix-loop`, **의존하는 wave 의 dispatch 전에 해소** |
| **`missing-task`** | 설계는 맞고 구현 범위(요구 집합, 있으면 SDS)가 불완전하다 | 빠진 요구의 `--req-filter` 와 kiwi-pm `--run-id {run_id}-wave-{n}-r{m}` 를 준 wave 재진입 — 새 워커를 띄운다. `--sds-id` 는 이미 `--sds` 로 opt-in 한 run 에서만 더하고 그때 `kiwi-sds` 로 빠진 부분의 새 SDS 를 쓴다. **의존하는 wave 의 dispatch 전에 해소** |
| **`design-gap`** | 설계가 덜 규정되었다 | 설계 항목을 **새 아티팩트**로 덧붙이고 증분 `$kiwi-srs`, 선언 갱신부터(`--sds` 면 SDS 작성부터) 재진입. 새 `00.design.lock.json` 을 쓰고 `invariant_digest` 가 정당하게 바뀐다 |
| **`new-wave-required`** | 자기 wave 가 필요하다 | wave 를 추가한다. **run 당 3개 상한**, 초과는 `wave-append-cap-exhausted` |
| **`design-contradiction`** | 설계 항목이 **거짓**이다 | `design-contradiction-at-wave-boundary`. 중단하고, 모순되는 두 `[D-nnn]` id 를 **증거와 함께 지명**하고, `abort-run` 으로 run 을 끝낸다. **위원회가 결정할 수 없다** — 위원회는 설계의 어느 쪽 절반을 버릴지에 투표하게 되기 때문이다 |
| **`out-of-run`** | 어느 wave 에도 속하지 않는다 | 닫힌 어휘의 `exclusion_class` 와 함께 기록 |

### 13.3 `P-WAVE-ISSUES-CLOSED`

wave 의 워커 dispatch 는 그 wave 가 의존하는 모든 wave — 선언된 `depends_on[]`, 없으면 앞 wave 전부 — 가 이 전제조건을 통과할 때까지 막히며 **`orchestrate wave close --wave N` 이 평가**한다. **네 연언이다.**

1. 모든 이슈가 **종단 분류**를 갖는다;
2. 모든 `local-defect` 와 `missing-task` 가 **해소 증거** — 해소 가능한 `file:line`, **테스트 id**, 또는 **커밋 sha** — 를 갖는다;
3. 모든 `design-gap` 이 새 설계 lock digest 를 지명한다;
4. 모든 `out-of-run` 과 `new-wave-required` 가 **기록된 사용자 결정**을 갖는다.

**유예는 자유로운 탈출구가 아니다. `out-of-run` 은 `--auto` 라도 사용자 동의를 요구한다.** `--auto` 나 위원회가 이를 대신 이행할 수 없다.

**기록된 한계**: 도구는 분류의 **형식**을 검사하고 그 **옳음**을 검사하지 않는다. 보상 장치는 wave 의 loop P 가 그 wave 가 의존하는 모든 wave 의 `out-of-run` 항목을 다시 검사하는 것이다.

> 이 절은 [references/recovery.md](references/recovery.md) 의 「13.4」에 있다 — 워커가 설계 항목을 반증했을 때 읽는다.

## 14. Phase 3.n — 테스트 충분성, SDS close-out, 요구 승급

승급은 **wave 당 한 번, host root 에서, Phase 3.n 에**, 그리고 **loop P 의 3.l verdict 가 `pass` 인 뒤에만** 일어난다. 한 stage 의 wave 들이 끝나도 3.n 은 wave 하나씩 직렬로 돈다 — SRS 쓰기는 호스트에서 하나씩이다. 순서는 넷이고 바꾸지 않는다: 테스트 충분성 확인 → SDS close-out(옮김) → 승급 → SDS close-out(삭제). 두 SDS close-out 단계는 SDS 파일이 있는 wave(`--sds`)에서만 돈다.

**1. 테스트 충분성 확인** — 승급 **바로 앞**에 `../_shared/kiwi/test-sufficiency.md` 를 그 노드의 요구 집합으로 돈다 — SDS 파일이 있는 wave 면 그 wave 의 SDS 파일마다 `--sds <그 파일>` 을 주어 돈다. 나뉘지 않았으면 `docs/sds/{run_id}-wave-{n}.sds.md` 하나다(`parallel-waves.md §3`). 재진입이 쓴 SDS(`docs/sds/{run_id}-wave-{n}-r{m}.sds.md`)도 그 wave 의 SDS 파일이다. 공백이 남으면 `test-sufficiency-gap` 으로 멈추고 그 wave 의 요구를 `verified` 로 쓰지 않는다. 도구가 AC 마다 돌려준 인용이 아래 `type="test"` 증거의 테스트 식별자다. 도구 결과의 `nonTest` 가운데 `evidenced=false` 인 표식 AC 가 있으면 그 AC 를 사용자 확인 항목으로 보고하고 그 요구를 `verified` 로 쓰지 않는다 — 사람이 해야 하는 확인이라 `--auto` 로 풀지 않는다.

**2. SDS close-out, 옮김 (`--sds` 만)** — SDS-AC 의 해석 결정을 SRS AC 의 명확화로 옮기고, durable 로 표시된 규칙만 제약 요구로 올린다. 그 wave 의 sds-id 마다 부른다 — 기본 id `{run_id}-wave-{n}` 과 저널에 기록된 재진입 id `{run_id}-wave-{n}-r{m}` 각각이며, 아래 호출의 `{run_id}-wave-{n}` 자리에 그 id 를 넣는다(`parallel-waves.md` PW-15). `kiwi-sds --close <base id>` 는 조각만 찾고 재진입 파일은 찾지 않기 때문이다:

```
Skill({ skill: "kiwi-sds", args: "--close {run_id}-wave-{n} --no-pipeline-emit [--auto]" })
```

**3. 승급** — 집합·전이·증거는 아래와 같다.

**집합**: 그 wave 의 한 워커가 착지했을 때 그 노드의 요구 집합, 착지하지 않았을 때 공집합. **landed** 는 그 wave 의 `Orch-Wave` 와 `Orch-Lane` trailer 를 운반하는 워커 커밋이 `frozen.integration_branch` 위에 있고 `verification_cmd` 가 통과한 것, 또는 그 wave 의 허용 가능한 `intentionally_empty` 선언이다. **lane head 에 대한 `git-ancestor` 증명이나 통과한 클레임 감사나 워커 자신의 보고로 landed 를 정의하지 않는다.**

**두 단계 전이**:

| From | To | 조건 |
|---|---|---|
| `planned` / `in_progress` | `implemented` | 3.n 에서 **그 wave 가 landed** |
| `implemented` | `verified` | **추가로** 이 wave 의 **loop P verdict 가 `pass`** 이고 그 요구를 **지명하는 잔여가 없으며**, 그 wave 가 통과한 `verification_cmd` 를 운반 |

그래프에 `scope.acs` 가 있는 run 은 이 전이를 하지 않는다 — 요구의 Status 는 그대로 두고 맡은 AC 만 체크한다(`parallel-waves.md` PW-16).

**증거 두 행**:

- `type="test"` — `test-sufficiency.md` §4 대로 AC 마다 한 행이다 — 참조는 1 이 그 AC 에 돌려준 인용의 테스트 파일(`경로` 또는 `경로:줄`), `covers` 는 그 AC, notes 는 `verification_cmd` 와 워커의 `docs/analysis/kiwi-pm-…` 번들(3.g 에서 수확한 사본)이다. **`verification_cmd` 는 참조에 넣지 않는다** — `verified` 전이는 test 증거의 참조를 파일 경로로 해석해, 파일로 풀리지 않는 명령을 거절한다;
- 표식 AC(`[NON-TEST]`, 1 의 `nonTest`)는 AC 마다 test 한 행의 예외다 — test 행 대신 그 AC 를 지명한 비시험 증거 행(그 항목의 `evidence`)이 증거이고, 그런 행이 없으면(`evidenced=false`) 1 처럼 사용자 확인으로 보고하고 그 요구를 `verified` 로 쓰지 않는다;
- `type="commit"` — 참조는 `frozen.integration_branch` 위 그 wave 의 `Orch-Wave` trailer 가 붙은 워커 커밋 sha 각각.

**lane `audit.json` 이나 `integrate-lane` 병합 sha 를 증거 참조로 지명하지 않는다.** `intentionally_empty` 선언으로 landed 한 wave 는 워커가 커밋을 만들지 않았으므로 **`type="test"` 증거만 운반하고 commit 참조가 없다**.

승급 증거의 `verification_cmd` 는 run 이 pin 한 명령이다 — 노드의 `verification_cmd` 는 wave 안의 빠른 선행 검사라 증거의 notes 에도 전이 조건에도 쓰지 않는다.

**landed 하지 않은 wave 의 요구는 현재 status 에 그대로 두고** 그 wave 의 `issues.md` 에 `missing-task` 로 기록한다. 허용 가능한 `intentionally_empty` 선언을 운반하는 wave 는 **landed 이므로 `missing-task` 가 아니다**.

`add_completed_work` 도 여기서 호스트만 한다.

**4. SDS close-out, 삭제 (`--sds` 만)** — 같은 호출을 2 와 같은 sds-id 마다 한 번 더 한다. `@req` 요구가 모두 `verified` 또는 `discarded` 이면 SDS 파일이 지워지고, 그 삭제를 wave 의 close-out 커밋이 싣는다:

```
Skill({ skill: "kiwi-sds", args: "--close {run_id}-wave-{n} --no-pipeline-emit [--auto]" })
```

---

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

> 이 절은 [references/verbs.md](references/verbs.md) 의 「V」에 있다 — 재개 때 `next_action.verb` 의 절 하나만 읽는다.

> 이 절은 [references/worktree.md](references/worktree.md) 의 「18」에 있다 — 워커 워크트리를 만들거나 되돌려줄 때 읽는다.
