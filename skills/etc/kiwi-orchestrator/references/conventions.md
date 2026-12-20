# kiwi-orchestrator — 공통 규약과 격리 (Workflow 도구 정책, §0, §0.I)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: W-0 -->
## Workflow 도구 정책

자식 실행 기록 조회의 정상 경로는 공식 workflow 읽기 도구다 — 복구가 점검하는 자식의 `pipeline.jsonl` 이벤트는 MCP `workflow_pipeline_tail` 로 읽고, 자식의 최신 상태는 `workflow_pipeline_status` 로 조회한다. 파일을 직접 읽는 것은 그 도구를 쓸 수 없을 때의 degraded 폴백이며, 그 실행은 도구 진단·산출물 경로·active target·후속 요구 또는 후보 ID 를 사용자 보고에 함께 남긴다.

---

## 0. 공통 규약 (SSOT)

| 키 | 규칙 |
|---|---|
| §0.1 | **이벤트 SSOT**: `../_shared/kiwi/waves-event.md` v2.0.0 가 `./kiwi/waves.jsonl` 의 schema·파일위치·`complete` 규칙 SSOT. 본 스킬은 오케스트레이션 로직만 담당한다. |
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
| §0.13 | **경계 규칙**: 판단이 필요한 것은 에이전트가 표시하고, 도구는 표시된 것의 형식만 검사한다. 본 스킬이 "도구가 확인한다"고 적은 곳은 전부 형식 검사이며 내용의 옳고 그름은 검사하지 않는다. |
| §0.14 | **워크트리 레인 SSOT**. 본 스킬은 `../_shared/kiwi/worktree-lane.md` v1.0.0 을 따른다 — run root 와 lane workspace 의 분리, 명시 checkout 의무, 레인이 하지 않는 세 가지, role 게이트, 호스트 판정, 재생 승인. 각 wave 의 워커는 그 계약 아래 자기 워크트리에서 돈다. 호스트는 이동하지 않고, SRS mutation 은 run root 에 남는다. 절차를 본 스킬에 다시 적지 않는다. |
| §0.15 | **병렬 wave 실행 SSOT**. 본 스킬은 `../_shared/kiwi/parallel-waves.md` v1.0.0 을 따른다 — 역할과 쓰기 소유, 동시성과 `--serial`, wave 의존과 stage, 계약이 올리는 게이트, stage 한 번의 순서(PW-1 ~ PW-17), 재개. `R-ORCH` 의 3.c ~ 3.n 은 그 순서의 단계이며, 본 스킬은 그 사이에 끼우는 자기 훅(3.c′ · 3.m)과 자기 분모(§12)만 적는다. |
| §0.17 | **SDS 는 opt-in**. 사용자가 `--sds` 를 주거나 말로 요청할 때만 R-ORCH 가 wave 마다 SDS 를 쓰고(`parallel-waves.md` PW-2) R-STEP 이 `kiwi-tdd` 에 `--sds` 를 넘긴다 — opt-in 이 없으면 SDS 를 쓰지 않고 SDS 로 구현하지도 않는다. wave 는 선언 파일 `waves/waves.json` 의 항목(`requirements[]`)으로 구현된다. `docs/sds/` 에 SDS 가 있다는 것만으로는 요청이 아니다 |
| §0.16 | **테스트 충분성 SSOT**. 본 스킬은 `../_shared/kiwi/test-sufficiency.md` 를 따른다 — 승급 단계 직전(§14)과 모든 rung 의 종료 코드 리뷰 hop 뒤(§4.5.1 · §V.final-verify)에 부르고, 절차를 다시 적지 않는다. |
| §0.CC | **코드 주석 설정 (FR-FLOW-234)**. 워커가 부르는 `kiwi-coder` 가 코드를 쓰기 전에 MCP `get_work_mode` 의 `codeComments` 를 직접 읽으므로(값이 없으면 `on`) dispatch 카드에 따로 싣지 않는다. `off` 이면 워커는 `_shared/kiwi/code-comments.md` 를 따른다: 설명 주석은 쓰지 않고, `@req`·작업 이름 태그와 시험 줄의 AC 인용, 지시 주석은 그대로 쓴다. 설정은 사용자가 요청할 때만 바꾼다 |
| §0.CP | **코드 위치 (FR-FLOW-249)**. 워커가 부르는 `kiwi-coder` 가 `_shared/kiwi/code-placement.md` 를 따르므로 dispatch 카드에 따로 싣지 않는다. 워커는 쓰기 전에 새 책임마다 넣을 파일을 정해 보고에 적고, 쓴 뒤에 lane 의 base 를 `--base` 로 주어 `speckiwi code-size check` 를 돌린다 |

## 0.I 격리(isolation) — 워커는 wave 마다 자기 워크트리에서 돈다

**각 wave 의 워커는 `../_shared/kiwi/worktree-lane.md` 아래 자기 워크트리에서 돌고, `../_shared/kiwi/parallel-waves.md` 가 그 워커를 dispatch 한다.** 호스트는 run root 에 머물고 SRS 를 쓰는 유일한 쪽이다. 격리 워커를 띄울 수 없는 런타임은 직렬로 돌고 그 이유를 기록한다 — Preflight P.6 의 `probe-isolation` 이 `isolation.profile` 을 `worktree-parallel` 또는 `worktree-serial` 로 정하고 `isolation.reason` 을 적으며, 그 값은 `frozen` 안에 있어 `invariant_digest` 가 덮는다.

**이 렌더링은 기본이 직렬이다.** etc 프로파일(`../_shared/kiwi/local-llm-profile.md`)은 워커를 동시에 여럿 띄우지 않으므로 `probe-isolation` 은 `isolation.profile` 을 `worktree-serial` 로, `isolation.reason` 을 그 프로파일로 적는다 — 실행 경로는 같고 동시성만 1 이다.

**`--wt` 는 절대 전달하지 않는다.** 오케스트레이터는 `kiwi-pipeline` 에 wave 를 위임하지 않고(§4.5.3), 맨 앞 「판정」 절의 넘기기에도 `--wt` 를 붙이지 않는다. 사용자가 `kiwi-pipeline --wt` 위임을 **요청해 오면** Preflight P.2 에서 `wt-delegation-refused` 로 거부한다 — 이 게이트의 술어는 우리가 만드는 위임이 아니라 들어오는 요청이다. 근거는 본 스킬 자신의 것이다: **cycle 스코프 worktree 를 lane 스코프 worktree 안에 중첩시키는 위상**을 이 설계가 지원하지 않는다.
