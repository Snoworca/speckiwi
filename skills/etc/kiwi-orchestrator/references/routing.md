# kiwi-orchestrator — 라우팅 세부 (§4.2–4.4, §4.6–4.7)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 4.2-4.4 -->
### 4.2 route probe — 12 개 필드

각 필드는 `producer` · `call` · `value` · `read_at` 를 기록한다. **`probe.json` 에 없는 값을 읽는 술어는 허용되지 않는다.**

| id | 필드 | producer — 정확한 호출 |
|---|---|---|
| S1 | `mode`, `active_task`, `source` | MCP `get_work_mode`, 아니면 CLI `speckiwi mode`, 아니면 `wait`(fail-open) |
| S3 | `anchored_reqs[]` | 각 `S5.relevant_files[].path` 에 대해 MCP `list_requirements({ traceReference: p, projection: "compact" })` 의 합집합 |
| S3c | `anchor_coverage` | MCP `list_requirements({ target, fields: [...COMPACT_FIELDS, "traceLinks"] })` 에서 `type == "Code"` 행을 가진 요구의 비율 |
| S4 | `scopes[]`, `scope_req_ids[]`, `unresolved[]` | S3 의 `record.scope` 와 architecture-fit 조사자 보고의 합집합을 CLI `speckiwi scopes --json` 의 등록 어휘로 정규화 |
| S5 | `files`, `modules`, `external_paths[]` | code-context 조사자 — `intake-investigate` 가 띄운 서브에이전트 → `code_context.json` |
| S6 | `ambiguities`, `key_entities[]` | intent 조사자 — `intake-investigate` 가 띄운 서브에이전트 → `intent.json`, 1.c 의 QnA **뒤** |
| S7 | `doc` | 1.a 소스 분류 — 1.a 가 고른 동사(`intake-qna` · `intake-document` · `intake-issue`)가 분류한 입력 자체에서 잰다(`01.intake.md` 요약이 아니다). `ordered_sections` 는 명시 순서 표식을 가진 최상위 섹션만 센다 |
| S8 | `epic` | 입력이 GitHub 이슈일 때 `gh issue view`. **`linked_sub_issues` 는 이슈 본문의 `- [ ] #NNNN` 참조를 세어 얻는다** — `gh issue view --json` 필드 목록에 하위 이슈 필드가 없고, 네이티브 하위 이슈 API 는 이 규칙이 잡으려는 추적 이슈에 **0** 을 돌려준다. 네이티브 0 을 "하위 이슈 없음"으로 읽지 않는다 |
| S9 | `target` | MCP `get_active_target` |
| S10 | `blocked_stability[]` | S3c 와 같은 `list_requirements({target})` 호출에서 `stability` 가 `deprecated` 또는 `frozen` 인 요구 |
| S11 | `unreadable[]` | 읽지 못한 필드 id — probe 를 쓰는 오케스트레이터가 선언한 id 와, route probe 파서 — MCP `orchestrate_route_probe`(CLI `speckiwi orchestrate route probe`) — 가 읽지 못한 필드의 합집합. 비어 있지 않으면 그 호출이 `route-probe-unreadable` 로 거절한다 — D8 의 fail-closed 입력 |
| S12 | `declared_existing_req_edit` | 1.b/1.c 의 기존 SRS 문맥 분석 → `existing_srs_context.json` 을 한 번 읽는다 — 그 `candidate_matches[]` 에 `potential-update` 또는 `potential-conflict` 가 1개 이상 |

**크기 필드는 어떤 임계도 구동하지 않는다.** `S5.files` 는 게이트 증거표와 사용자용 산문에만 기록된다. `existing_srs_context.json` 의 `similarity_score` 는 기록되고 임계를 구동하지 않는다. `S9.summary` 는 들어오는 작업이 아니라 **target 에 이미 있는** 요구를 센다. wave splitter 는 1.c′ 에서 호출되지 않는다.

### 4.3 disqualifier-first — 실격이 먼저다

**모든 술어는 rung 을 제거하고, 어떤 술어도 rung 을 선택하지 않는다.** `id` 와 제거된 rung 과 관측값을 전부 기록한다.

| id | 술어 | 제거 |
|---|---|---|
| **D1** `anchored-body-requirement` | `S3` 이 비지 않음 (단위: 요구 개수, 1 이상) — 단 `S3c` 가 0.2 이상일 때 (단위: 비율, 0–1) — 또는 `S12 == true` | `R-STEP` |
| **D2** `unguarded-out-of-cwd-write` | `S5.external_paths[]` 가 비지 않음 (단위: 경로 개수, 1 이상) | `R-STEP` |
| **D3** `multi-scope-write-set` | `S4` 의 크기가 2 이상 (단위: scope 개수) | `R-STEP` |
| **D4** `declared-multi-stage-input` | `S7.ordered_sections` 가 2 이상 (단위: 섹션 개수), 또는 `S8.task_list_groups` 가 1 이상 (단위: 작업 목록 묶음 개수), 또는 `S8.linked_sub_issues` 가 2 이상 (단위: 하위 이슈 개수) | `R-STEP` |
| **D8** `probe-field-unreadable` | `S11.unreadable[]` 의 id 가운데 보호하는 rung 이 있는 것이 1개 이상 (단위: 필드 id 개수) — 각 id 를 그것이 보호하는 rung 으로 보내는 전역 사상 | fail-closed |

**D8 의 사상은 전역(total)이다**: `S3` · `S3c` · `S4` · `S5` · `S7` · `S8` · `S12` 는 `R-STEP` 을 제거하고, `S1` · `S6` · `S9` · `S10` 은 **아무것도 제거하지 않는다**. `S9` 와 `S10` 은 여전히 기록되지만 보호하는 rung 이 없다. `R-ORCH` 는 결코 제거되지 않는다. 보호 rung 이 없는 필드 id 는 빈 목록으로 사상되며 정의되지 않은 값으로 사상되지 않는다.

**선택 순서는 고정이다.**

```
order: R-STEP → R-ORCH        첫 생존 rung 이 이긴다
```

`R-STEP` 이 `R-ORCH` 앞인 이유는 D3 와 D4 가 정확히 "오케스트레이션 형태"를 만드는 폭과 순서 조건에서 `R-STEP` 을 제거하기 때문이다. **`R-ORCH` 는 어떤 술어로도 제거되지 않으므로 사다리는 항상 정확히 하나의 rung 에서 끝난다.**

**분류기 안에는 tie-break 규칙이 없다. 동점이 생길 수 없기 때문이다.** 동점이 생길 수 있는 유일한 자리는 게이트의 위원회 ballot 이다(§4.6).

**잘못된 라우팅은 추적 가능해야 한다.** 두 경로 중 하나로 추적된다: `route.lock.json` 의 `removed[]` 에 기록된 **술어 하나와 관측값 하나**, 또는 게이트가 대안을 골랐을 때 같은 lock 의 `proposed_rung` 과 `overridden_by` 와 ballot 해소 기록.

`route.lock.json` 은 `rung` · `proposed_rung` · `overridden_by` · `alternative` · `decisive` 와 `{rung, by, observed}` 행을 갖는 `removed[]` 배열, 그리고 probe 경로와 probe digest 를 기록한다.

### 4.4 work-mode 충돌

**영속 work-mode 는 `R-STEP` rung 을 제거하지 않는다.** 라우팅 판정은 **오케스트레이터 자신의 판단이지 설정에서 읽은 모드가 아니고**, **기본 모드는 `wait`** 이며 `wait` 은 **fail-open** 값이기도 하다 — 모드가 rung 을 제거하면 `set_work_mode` 를 한 번도 실행하지 않은 저장소에서 사용자가 지목한 경로가 **구조적으로 도달 불가**가 된다.

| 경우 | 동작 | 기록 |
|---|---|---|
| rung `R-STEP`, `S1.mode == "tdd"` | `$kiwi-tdd` 를 dispatch | `route.lock.json` |
| D1–D4 가 step rung 을 제거해 rung 이 `R-STEP` 이 아님, mode tdd | 그대로 라우팅 | 비치명 WARN 1건 — 모드와 rung 을 지명. lock 의 `work_mode.divergence` 는 `step-rung-removed` |
| `R-STEP` 은 생존했으나 게이트가 대안 `R-ORCH` 를 골라 rung 이 `R-ORCH`, mode tdd | `R-ORCH` 로 라우팅 | 비치명 WARN 1건 — 모드·rung·무효화된 라우팅 절을 지명. lock 의 `work_mode.divergence` 는 `step-rung-overridden` — 두 rung 사다리에서는 step rung 이 순서로 지지 않으므로 이 경우는 override 로만 생긴다 |
| rung `R-STEP`, `S1.mode` 가 tdd 가 아님 | `route-step-requires-mode-switch` 발화 | 게이트의 결정·선택지·해소 규칙 |

`route-step-requires-mode-switch` 는 `business-decision` 이고 `critical_gates[]` 밖이며 세 선택지를 갖는다.

| 선택지 | 행동 | 결과 문장 | recommended |
|---|---|---|---|
| **`switch-and-step`** | `set_work_mode(mode="tdd")` 뒤 `$kiwi-tdd` dispatch | 영속 프로젝트 전역 work-mode 를 `docs/spec/steps/state.md` 에 기록한다 | 없음 |
| **`stay-and-orchestrate`** | 가장 가까운 생존 rung 으로 라우팅, 모드 그대로 | 작업은 step 형태지만 run 은 sdd 사슬로 진행한다 | **있음** |
| **`abort`** | 중단하고 probe 와 run 리포트를 기록 | 요구·target·SDS·work-mode 를 하나도 변경하지 않는다 | 없음 |

`S1.source` 가 `default-wait` 이면 이 게이트의 `recommended` 표식을 **통째로 보류**한다 — 읽히지 않은 설정이 어느 방향으로도 **무숙고 경로**를 사지 못하게 한다. 선택지가 셋이므로 1-1-1 분할은 다수가 없고, 다수가 없으면 게이트는 critical 로 격상되어 중단한다.

`--auto` 아래에서 `R-STEP` 이 살아남으면 `tdd-route-unattended` 를 올린다. 이 게이트는 `route-step-requires-mode-switch` **뒤에** 평가되고 그 게이트가 `switch-and-step` 으로 해소되지 않았을 때에만 발화한다. 선택지는 `proceed-step` 과 `orchestrate-instead` 둘이며 `recommended: true` 는 `orchestrate-instead` 에 붙는다. rung 을 실격시키는 대신 게이트로 올린다.

**오케스트레이터는 `set_work_mode` 를 자기 권한으로 호출하지 않는다.** 모드를 쓰는 유일한 경로는 사람 또는 위원회가 게이트에서 `switch-and-step` 을 고르는 것이다.

**모드가 무력화되는 것이 아니라 그 라우팅 절만 무효화된다.** `R-ORCH` 로 라우팅되어도 모든 wave 는 테스트 먼저 구현된다 — `kiwi-coder` 는 언제나 TDD 다.

<!-- block: 4.6-4.7 -->
### 4.6 게이트와 ballot

`route-proposal` 의 ballot 은 선택된 rung 과 `decision.alternative` 이며, `alternative` 가 `null` 이면 선택된 rung 과 `abort` 다. 선택지 둘에 위원 셋이면 **동점은 산술적으로 불가능**하다. 남는 중단 사유는 **degraded quorum** — 한 명이 실패해 둘이 남고 1-1 이 되는 경우 — 이며 **critical 로 격상되어 중단**한다.

`route-proposal` 이 `recommended: true` 를 갖는 것은 **다섯 절이 모두 성립할 때뿐**이다.

1. `probe.unreadable == []` — D8 이 발화하지 않았다;
2. rung 이 `R-ORCH` 일 때 `decision.decisive` 가 `null` 이 아니고, 자기 단위에서 margin 이 1 이상이거나, 함께 발화한 다른 술어가 보강하는 boolean 이다;
3. 1.c 의 QnA 뒤 `S6.ambiguities == 0`;
4. rung 이 `R-STEP` 일 때 모드 출처가 `default-wait` 이 아니다;
5. rung 이 `R-STEP` 이고 D1 이 측정으로 그것을 통과시켰을 때 `anchor_coverage` 가 0.2 이상이다.

성립하지 않으면 표식을 보류하고 `withheld_because[]` 가 실패한 절을 지명한다.

**위원회 입력은 사실만 운반하고** 본 세션의 **잠정 제안을 절대 운반하지 않는다**. 위원은 `gate_id` 와 `severity` 와 `options[]` 와 **probe 표**와 **제거 표**를 받는다. 산문 파일 `routing/00.routing.md` 는 **사용자가 읽는 것**이고 위원회는 증거를 읽는다. fast-path 로 결정된 건은 `{"rule": "recommended-fastpath", "committee_size": 0, "marked_by": …}` 감사 행을 run 의 결정 감사 로그에 기록한다.

**어느 override 분기에서도** — 사용자든 위원회든 — lock 은 대안을 `rung` 으로, 분류기의 선택을 `proposed_rung` 으로, `overridden_by` 를 `"user"` 또는 `"committee"` 로, 그리고 ballot 해소 행을 기록한다. **override 뒤에 `computeRoute` 를 다시 실행하지 않는다.** **ballot 은 분류기 자신의 출력 위에서 닫혀 있으므로**, 두 선택지가 모두 **계산된 생존자**이며 override 는 어느 것이 실행될지를 바꿀 뿐 **분류기가 만들지 않은 rung 을 결코 도입하지 못한다**.

### 4.7 승격은 한 방향이다

**승격은 `R-STEP → R-ORCH` 한 방향뿐이다. 하향은 거부된다.** 게이트는 **전이가 아니라 이미 착지한 것**의 함수다. 저널이 하향을 허용하지 않기 때문이다 — `complete` 는 append 전용이고 역방향 간선이 없으며 재개는 완료된 wave 를 영원히 건너뛴다.

**E1 · `R-STEP → R-ORCH`** 의 두 trigger:

| trigger | 관측 시점 | 그 순간의 비용 |
|---|---|---|
| (a) `--sds` 일 때만: SDS 가 200줄 상한에 접근 | 자식 Phase 2, **첫 red 테스트 전** | 거의 0 — 아무것도 커밋되지 않았다 |
| (b) 기존 body 요구 편집이 감지되거나 `promote_step_requirement` 가 `MUTATION_DENIED` 반환 | 자식 **Phase 6**, green 이후 | **구현이 이미 작성되어 있다** |

`--sds` 가 없으면 trigger 는 (b) 하나뿐이다. promote 의 `EVIDENCE_REQUIRED` 와 merge 의 `COMPLETION_GATE_BLOCKED` 는 **trigger 가 아니다**. 그것들은 run 안의 결함이고, **품질 실패로 승격하면** 막힌 run 이 rung 이 떨어질 때까지 기어오른다.

**모든 승격은 `routing/misroute-{n}.json` 을 기록한다** — probe id, trigger, **발화했어야 할 술어**, 그리고 그 술어가 **필요로 했을 값**. E1 의 두 번째 trigger 에서는 anchor 가 맞았어야 할 파일과 관측된 anchor coverage 도 함께 지명한다.

**carry manifest.** step 의 `intent.md`(와, 있으면 `design.md`)는 1.d 의 연구 입력이 되고 그 뒤 2.a 처음 저작의 `--research-doc` 인자가 된다. green 이후 trigger 에서는 병합된 테스트와 구현이 **통합 브랜치에 남고** `R-ORCH` 설계 lock(`design/00.design.lock.json`)의 `out_of_scope` 에 `exclusion_class = "already-implemented"` 로 봉인된다. **green 구현은 결코 wave 에 들어가지 않는다** — 모든 wave 는 테스트 먼저 구현되고 **의무적 red 확인**을 거치는데 옮겨온 green 코드는 그것을 통과하지 못한다. **`already-implemented` 봉인은 `--auto` 라도 `out-of-scope-user-consent` 를 발화시킨다.** 분모에서 작업을 덜어내는 승격은 **조용할 수 없다**.

**`R-STEP` 승격의 lease 위생**: 오케스트레이터는 `update_step_state(<task>, "abandoned")` 를 호출하고 `update_step_state(<task>, "merged")` 는 호출하지 않는다. step 의 요구는 대신 `$kiwi-srs` 가 **body scope 에 저작**하기 때문이다.

`route-escalation-after-landed-state` 는 §0.G 에 선언되어 있고, 승격이 통합 브랜치의 커밋 또는 요구의 `status` 나 `stability` 를 움직인 SRS mutation 뒤에 올 때 발화한다. **첫 red 테스트 전에 감지된 승격은 자유이며 게이트가 없다.**

`route-deescalation-refused` 도 §0.G 에 선언되어 있고 Phase 2 이후 rung 을 내리려는 모든 시도에서 발화한다. **유일하게 합법인 하향은 Phase 2 끝의 `route-downgrade-available` 이고 그 뒤로는 없다.** 최종 출구는 `abort-run` 이며, **통합 브랜치와** `docs/research/{work}/` 에 이미 쓰인 모든 것을 그대로 두고 **run lock 을 해제**한 뒤 그 상태를 **run 리포트에 지명**한다.

**재개 시 rung 은 `frozen.route.rung` 에서 읽고 결코 다시 계산하지 않는다.** `frozen.route.probe_digest` 가 `probe.json` 과 불일치하면 `run-invariant-drift`(critical)다. **재개 세션에는 대화도 조사자도 없으므로** `computeRoute` 는 run 당 **정확히 한 번** 실행된다.

---
