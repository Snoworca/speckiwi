# kiwi waves event v2.0.0

본 파일은 `kiwi-wave-master`(FR-FLOW-029) 와 `kiwi-orchestrator` 가 멀티-웨이브 진행을 추적하기 위해 append 하는 **wave 진행 이벤트**(`./kiwi/waves.jsonl`) 의 SSOT. `_shared/kiwi/pipeline-event.md` 를 모델로 하며, 변경은 SemVer 를 따른다 (minor: 필드 추가, 그리고 **이미 기록된 이벤트의 해석을 바꾸지 않는** 버전-스코프 규칙 추가 / major: breaking).

**v2.0.0 은 가산이 아니다(major)** — `plan_run_id` · `coverage_residual` · `untested_allowance` 를 필드 집합에서 빼고 `sds_id` 를 더했으며, `lane_disposition.kind` 를 둘로 줄였다. `2.0.0` 보다 낮은 `schema_version` 을 단 줄은 쓰인 그대로 읽고 **새 계약으로 다시 검증하지 않는다** — 이미 기록된 저널의 해석을 소급해 바꾸지 않는다는 이 계약의 원칙은 그대로다. **v1.5.0 확장은 순수 additive 다** — `terminal_review` 와 `outcome` 둘이며 **둘 다 선택 필드**다. **v1.4.0 확장은 순수 additive 다** — 추가된 22개 필드는 전부 **선택 필드**이며, v1.4.0 은 **이미 기록된 이벤트의 해석을** 어떤 방식으로도 **바꾸지 않는다**. 저널은 두 생산자가 공유하지만 파일은 하나이며, 생산자 구분은 §2.2 의 `engine` 필드와 §4 의 재개 술어가 담당한다.

**버전 다운그레이드 가드 (v1.4.0)**: `1.4.0` 이상 줄을 하나라도 포함한 run 안에서, 그 뒤에 오는 줄이 그 run 이 이미 사용한 **가장 높은** `schema_version` 보다 낮은 값을 실으면 `journal-version-downgrade` 진단이다 — `1.5.0` 뒤의 `1.4.0` 도 포함한다. §3 의 run 스코프 downgrade-bypass 폐쇄와 같은 논리다 — 버전은 policing 대상인 생산자가 스스로 쓰는 값이므로, 낮춰 쓰는 것이 곧 우회가 된다.

`./kiwi/pipeline.jsonl`(스킬-간 파이프라인 이벤트) 와는 **별개 파일**이다 — `waves.jsonl` 은 한 실행 안의 wave 별 상태만 담는다.

본 계약 안의 `§n` 은 이 파일의 절을 가리킨다. 다른 문서의 절을 참조할 때는 **문서명을 함께 적는다**(`pipeline-event.md §1`, `kiwi-wave-master §5.5.6`) — 문서명 없는 참조가 이 파일 밖을 가리키면 읽는 쪽이 해소할 수 없다.

---

## 1. 파일 위치

해석 순서 (pipeline-event.md §1 과 동일):

1. `git rev-parse --show-toplevel` exit 0 → `{git_root}/kiwi/waves.jsonl`
2. 위 실패 + cwd 에 `kiwi/` 디렉토리 존재 → `{cwd}/kiwi/waves.jsonl`
3. 둘 다 부재 → `~/.kiwi/waves.jsonl` (홈 fallback)

디렉토리 부재 시 `mkdir -p`.

**Run-root pin**: 위 순서는 run 시작 시 한 번만 평가해 root 를 pin 하고, 그 run 의 이후 emit 마다 재해석하지 않는다 — 실행 도중 cwd 나 git root 가 바뀌어도 한 run 의 저널이 두 저장소로 갈라지지 않게 한다.

---

## 2. 이벤트 JSON schema

각 줄은 정확히 1개의 JSON object (JSONL, 줄 끝 LF 단일).

### 2.1 필수 필드

| 필드 | 타입 | 값 |
|---|---|---|
| `ts` | string (ISO-8601 UTC) | `2026-07-10T13:45:12.345Z` |
| `schema_version` | string (SemVer) | `2.0.0` |
| `run_id` | string | 그 실행(run)의 run_id |
| `wave` | string | `wave-{n}` (예: `wave-1`) |
| `order` | number | wave 실행 순서 (1-based) |
| `target` | string | run 의 제품 target(모든 노드가 같다) |
| `status` | string (enum) | `pending` / `in_progress` / `complete` / `failed` |
| `summary` | string | 1-3 문장 사람-읽기용 요약 |

`journal append` 는 줄을 쓰기 전에 그 줄의 범위가 요구하는 필드를 검사하고, 빠진 필드를 이름으로 대며 거절한다:

| 범위 | 필수 필드 |
|---|---|
| `intent` (`event = "intent"`) | `event` · `schema_version` · `run_id` · `engine` · `verb` · `inputs_digest` |
| `result` (`event = "result"`) | `event` · `schema_version` · `run_id` · `engine` · `verb` · `proof` |
| `wave-state` (`event` · `round` 없음) | `schema_version` · `run_id` · `wave` · `order` · `target` · `status` · `summary` |

`round` 를 실은 줄은 `round record` 가, run 중단 줄은 `run abort` 가 지으므로 이 검사 대상이 아니다. `ts` 는 `journal append` 가 채운다 — 준 값은 그대로 둔다.

### 2.2 선택 필드

| 필드 | 타입 | 용도 |
|---|---|---|
| `scope` | string | wave 에 지정한 작업 범위 (해당 wave 로 한정) |
| `pipeline_run_id` | string | 2.0.0 이전 run 에서 wave 가 돌린 `/kiwi-pipeline` 사이클 run_id — 옛 줄을 읽기 위해 남는다. 2.0.0 run 의 wave 는 pipeline 사이클을 돌리지 않으므로 이 필드를 쓰지 않는다 |
| `req_ids` | string[] | 그 wave 에서 다룬 REQ-ID 목록 |
| `notes` | string | 자유 텍스트 부연 |
| `phase` | string (enum) | `pipeline` / `srs-authoring` / `sds` / `worker` / `wave-verify` / `final-verify` / `intake` / `design` / `wave-design` / `schedule` / `handoff` / `lane` / `integrate` / `stage-close` / `redecompose` — `in_progress` 이벤트가 어느 단계에 있는지. `redecompose` 는 남은 노드를 다시 나눈 줄이며 그 판의 `graph` 를 싣고 어느 wave 의 상태도 바꾸지 않는다(`wave-decomposition.md §6`). `sds`(SDS 작성)와 `worker`(워커 dispatch)는 2.0.0 신설이고, `pipeline` 과 `handoff` 는 2.0.0 미만 줄을 읽기 위해서만 남고, 2.0.0 이상 줄이 실으면 `vocabulary-retired-in-4-0-0` 이다 — `journal append` 는 최신 줄에서 거절하고 `orchestrate resume` 은 심각도와 무관하게 거절한다. `intake` 부터 뒤의 8개는 v1.4.0 신설 (오케스트레이터 단계) |
| `terminal_review` | object | 그 run 을 닫는 줄이 싣는 종료 리뷰 기록 — `{skill, base, head, verdict}`. `base` 는 같은 줄의 `run_diff_window.base_sha` 와 **같아야 하고**, `head` 는 실제로 심판한 범위의 head 다 — 리뷰가 고친 것을 커밋한 뒤 종료 줄을 쓰므로 run head 는 그보다 앞서 있는 것이 정상이며, head 까지 일치를 요구하면 올바른 run 이 거부된다. verdict 은 `pass` / `residual` / `not-applicable-empty-window` / `skipped-run-halted` 중 하나이며, 완료를 방면하는 값은 `pass` 와 `not-applicable-empty-window` 이고, 방면하지 않는 값은 `residual` 과 `skipped-run-halted` 이다. `phase="final-verify"` 종료 줄에 이 필드를 실을 때는 같은 줄에 `run_diff_window` 를 **반드시 함께** 싣는다 — 없으면 창 대조가 수행되지 않아 임의의 창을 적어도 통과한다 (1.5.0~, FR-NODE-188) |
| `outcome` | string | `dispatch-route` result 줄이 그 rung 의 위임 결과를 싣는 값 — `delegated-complete` 는 그 줄이 run 종료 줄임을 뜻한다. 그 줄이 `status` 를 싣지 않을 때 완료 보고 여부를 결정하는 값이 이것이며, `status` 가 있으면 `status` 가 우선한다 (1.5.0~, FR-NODE-188) |
| `verification` | object | 웨이브 종료 상호검증 결과. 아래 §2.3 |
| `design_baseline` | object | 그 wave 의 설계 기준선 포인터. 아래 §2.4 |
| `constraints_path` | string | 선언된 사용자 제약 아티팩트 경로 |
| `srs_authored` | bool | 그 wave 의 SRS 저작 완료 표식. `phase="srs-authoring"` 이벤트에만 싣는다 |
| `diff_window` | object | `{ base_sha, head_sha }` — 그 wave 의 diff 창을 여는 git ref 쌍 (v1.3.0 신설) |
| `pipeline_run_ids` | string[] | 2.0.0 이전 run 에서 그 wave 가 실행한 **모든** `/kiwi-pipeline` run_id — 옛 줄을 읽기 위해 남는다 (v1.3.0 신설) |
| `sds_id` | string | 그 wave 의 **단위 id** — `{run_id}-wave-{n}` 이고, SDS 유무와 관계없이 dispatch · `complete` · wave-verify 줄에 싣는다. `docs/sds/{sds_id}.sds.md` 는 그 파일이 있을 때만(`--sds`) 이 값이 이름 짓는 SDS 다. 조각(`…-{k}`)과 재진입(`…-r{m}`)의 id 는 그 id 로 시작한다 — 그래서 wave 의 증거 창은 `sds_id` 가 그 wave 의 id 이거나 그 id 에 `-` 가 이어지는 줄 전부다(`parallel-waves.md §3`). 기본 값의 쓰임: 그 wave 워커의 세션(`kiwi-pm --run-id`)을 여는 키이고, 그 파일이 있으면 `docs/sds/{sds_id}.sds.md` 를 가리키며, 이미 `--sds` 로 opt-in 한 run 의 재개가 `--sds-id` 로 되돌려 줄 값이다. 그 wave 에 dispatch 한 **모든** run — 워커, 재진입, 개선 서브에이전트 — 을 dispatch 시점에 이 값을 실은 줄로 기록한다 (2.0.0 신설) |
| `run_diff_window` | object | `{ base_sha, head_sha }` — run 전체의 diff 창. `phase="final-verify"` 이벤트에만 싣는다 (v1.3.0 신설) |
| `engine` | string (enum) | `kiwi-wave-master` / `kiwi-orchestrator` — 이 줄을 쓴 **생산자**. **부재 ⇒ `kiwi-wave-master`** 로 읽는다. §4 의 재개 술어가 이 값으로 필터한다 (v1.4.0 신설) |
| `writer` | string | `speckiwi-orchestrate/{pkgVersion}` — 도구가 **매 write 마다** 찍는 스탬프. `schema_version` **1.4.0 이상** 줄에만 요구하며, 그보다 낮은 줄은 `unstamped` 로 보고하고 **실패하지 않는다** (v1.4.0 신설) |
| `event` | string (enum) | `intent` / `result` — write-ahead intent 와 write-behind fact 의 짝. 어떤 `(verb, wave, lane)` 키의 마지막 줄이 `intent` 면 그 verb 는 중단된 것이다 (v1.4.0 신설) |
| `verb` | string (enum) | 이 줄이 다루는 프로그램 카운터 값. 닫힌 verb enum 은 오케스트레이터 스킬 본문이 SSOT 다. `node-complete-action` 은 노드의 `complete` 뒤 완료 행동 하나의 intent 와 result 를 싣는다(`parallel-waves.md §5.1`) (v1.4.0 신설) |
| `inputs_digest` | string | intent 시점의 그 verb 선언 입력들에 대한 sha256 (v1.4.0 신설) |
| `lane` | string | `lane-{waveId}` — 이 줄이 특정 lane, 곧 wave 하나의 워커를 다룰 때 (v1.4.0 신설) |
| `stage` | number | 이 줄이 다루는 stage — 서로 독립인 wave 들을 함께 dispatch 하는 묶음. stage 에 묶이지 않는 줄에는 싣지 않는다 (v1.4.0 신설) |
| `lane_plan` | object | `{ lock_path, digest, lane_count, stage_count }` — `freeze-lane-plan` **result** 줄 (v1.4.0 신설) |
| `partition_review` | object | `{ doc_path, digest, lane_plan_digest, reviewer, verdict }` — `review-partition` **result** 줄. `lane_plan_digest` 는 `freeze-lane-plan` 이 기록한 값이며 이것이 판정을 정확히 그 고정된 계획에 묶는다. `verdict` ∈ `pass` / `revise` / `abort`, `reviewer` 는 `"user"`, 또는 `--auto` 에서 결정 위원회가 기록했을 때 `"committee"` (v1.4.0 신설) |
| `isolation` | object | `{ profile, reason, rejected[], workspace_ref, base_sha, head_sha, merge_sha, probe_evidence }` — `profile` 은 `worktree-parallel` 또는 `worktree-serial` 이고, `reason` 과 `rejected[]` 가 격리 프로파일 **선택 기록**을 싣는다. `base_sha` 는 그 wave 의 dispatch base 다 (v1.4.0 신설) |
| `lane_layer` | object | 검증자-1 의 다섯째 분모 — 단위 계층, 곧 그 wave 의 워커 하나의 `{ expected, checked, rows }` (v1.4.0 신설) |
| `wave_issues` | object | `{ doc_path, digest, open, planned, resolved, deferred }` — wave 종료 시 정리한 이슈 문서 포인터. 산출물이 **wave 스코프**(`waves/wave-{n}/issues.md`) 이므로 이름도 wave 스코프다 (v1.4.0 신설) |
| `convergence` | object | `{ registry_digest, recipes_applied[], validate_exit, sync_index_changed }` (v1.4.0 신설) |
| `allocation` | object | `{ target, pre_snapshot_digest, requirement_ids[], design_item_map }` — `register-wave-srs` **result** 줄. `unallocated-req-id` 검사가 비교하는 3.b 할당 집합이며, `design_item_map` 은 `{req_id: string[]}` 로 lane 별 설계 항목의 생산자다 (v1.4.0 신설) |
| `decision` | object | `{ question, options, decision, rule, committee_size, confidence, origin }` — 위원회가 결정한 intake 행마다 1건, lane 결정 재생마다 1건, `--drive` 가 자동으로 해소한 게이트마다 1건 (FR-FLOW-119). `origin: "intake"` 인 결정 줄은 그래프가 생기기 전의 run 전체 줄이라 `wave: "all"` 을 싣는다(`kiwi-orchestrator` §5.2). 심의 없이 내려진 결정이야말로 증거를 남기지 않는 결정이다 (v1.4.0 신설) |
| `deadline_at` | string (ISO-8601 UTC) | `dispatch-lane` **intent** 줄의 lane 마감 시각 (v1.4.0 신설) |
| `postmortem` | object | `{ doc_path, digest }` — 그 wave 의 포스트모템 기록 (v1.4.0 신설) |
| `lane_disposition` | object | `{ kind, reason, at }` — lane 이 병합 없이 run 을 떠날 때의 **종국 처분**. `kind` 는 `quarantined` / `refuted` 의 **닫힌 2값 enum** 이다. 이 필드가 없으면 격리·반증된 lane 이 재개 시 병합 가능으로 읽혀 run 이 버린 작업을 다시 병합한다 (v1.4.0 신설, 2.0.0 에서 두 값으로) |
| `card_digest` | string | 이 줄 직후에 쓴 재개 카드의 sha256 (v1.4.0 신설) |
| `proof` | object \| object[] | `{ kind, ref? }` — 그 줄이 싣는 주장을 뒷받침하는 **증명**. §4.3 write discipline 의 `result` 줄에 싣는다. `kind` 는 아래에 선언한 `proof_kind` 값 중 하나이고, `ref` 는 그 종류가 재계산에 쓰는 인자(브랜치·sha·경로·digest)다. 증명이 여럿이면 배열로 싣는다 (v1.4.0 신설) |
| `strict_grounding` | bool | `--strict-grounding` 이 적용된 채로 그 verb 를 실행했다는 기록. `freeze-lane-plan` **intent** 줄에 싣는다 — 판정을 조인 옵션은 판정 자체의 일부이므로, 저널 밖에만 있으면 재개하는 쪽이 그 run 이 어느 기준으로 경로를 거절했는지 알 수 없다 (v1.4.0 신설) |
| `abort_gate` | string (enum) | `abort-run` 줄이 run 을 끝낸 게이트를 지명한다. 값은 `GateId` 어휘의 원소다. 중첩 `verification.residual[]` 의 `reason_class` 와 이름을 공유하지 않는 별개 어휘이며, 최신 줄에서 어휘 밖 값은 `abort-gate-outside-vocabulary` 오류이고 그 이전 줄에서는 경고다 (v1.4.0 신설) |
| `takeover` | object | `abort_gate` 가 `human-takeover` 인 `abort-run` 줄만 싣는다. `{ completed: [...], remaining: [...] }` — 사람이 run 을 이어받을 때 이미 끝난 단계와 남은 단계의 journal verb 목록이다. `abort-run` 과 `halt` 는 단계가 아니고, 한 단계를 두 번 적거나 두 목록에 함께 적을 수 없으며, `remaining` 에는 단계가 하나 이상 있어야 한다. 어긋나면 최신 줄에서 `takeover-malformed` 오류이고 그 이전 줄에서는 경고다 (FR-NODE-351) |
| `tier` | string (enum) | `freeze-route` result 줄만 싣는다. run 의 작업 판정이 고른 실행 방식으로, `step` · `req` · `orch` 가운데 하나다. `step` 은 `R-STEP` rung 을, `req` 와 `orch` 는 `R-ORCH` rung 을 실행한다. 판정이 `req` 인 run 은 재개 카드를 쓰지 않으므로, `orchestrate resume` 은 카드가 없을 때 마지막 `freeze-route` result 의 `tier` 를 읽어 그 run 이 어디까지 왔는지 답한다. 어휘 밖 값이나 다른 줄에 실린 `tier` 는 최신 줄에서 `route-tier-invalid` 오류이고 그 이전 줄에서는 경고다 |
| `round` | number | 검증 라운드 기록의 1-기반 라운드 번호. **이 필드가 그 줄을 라운드 기록으로 만든다** — wave 별 최신 status 계산과 run-scope 최종 검증 판정은 둘 다 이 필드를 실은 줄을 제외한다. 라운드 기록은 루프가 어디까지 갔는지를 보고할 뿐 run 이 무엇인지를 단언하지 않기 때문이다 (v1.4.0 신설) |
| `graph` | object | `{ path, digest }` — run 의 작업 그래프(schema 2.0.0) 경로와 그 파일 바이트의 sha256. run 의 첫 graph 줄(그래프를 커밋한 뒤 처음 쓰는 저널 줄)과 `redecompose` 줄에만 싣는다. run 의 최신 그래프는 최신 `redecompose` 줄의 것, 없으면 첫 graph 줄의 것이다 (2.0.0 신설) |
| `done_when_confirmed` | string[] | `complete` 줄이 싣는, 호스트가 확인한 노드 완료 조건의 `DW-<n>` id 목록 (2.0.0 신설) |
| `action_id` | string | `node-complete-action` 줄의 행동 id — 노드 `on_complete` 의 `id` (2.0.0 신설) |
| `completion_ref` | string | `node-complete-action` 줄이 가리키는 노드 `complete` 줄 — 멱등 키 `{run_id}:{wave}:{action_id}:L{n}` 의 `L{n}` (2.0.0 신설) |
| `attempt` | number | `node-complete-action` 줄의 시도 번호, 1 부터 (2.0.0 신설) |
| `result` | string (enum) | `node-complete-action` result 줄의 결과 — `sent` / `failed` / `waived`. 이 필드가 없는 `node-complete-action` 줄이 intent 다 (2.0.0 신설) |
| `error` | string | `node-complete-action` result 줄이 `failed` 일 때의 사유 — 예: 전역 에이전트 지침에 주소가 없는 채널 별칭 (2.0.0 신설) |

`sds_id` 는 dispatch · `complete` · `phase=wave-verify` 이벤트에서는 SDS 유무와 관계없이 사실상 필수다 — 그 wave 의 워커 세션과 증거 창(그리고 있으면 SDS)을 여는 키이기 때문이다. wave 시작 시의 첫 `in_progress` 에서는 아직 dispatch 하지 않았으므로 생략한다.

`diff_window` 도 `phase=wave-verify` 와 `complete` 이벤트에서는 **사실상 필수**다 — 보존 계층의 분모가 이 값에서 도출되므로, 없으면 그 라운드의 판정을 재개 후 재구성할 수 없다.

증거 창은 그 wave 의 `sds_id` 로 기록된 **모든** run 을 합집합으로 연다 — 가장 최근 run 하나만 보면 재진입이 만든 새 run 의 산출물이 창 밖으로 떨어져, 수정 전 증거로 재검증하거나 낡은 clean 증거로 통과한다.

`srs_authored` 가 `true` 인 `phase="srs-authoring"` 기록이 그 wave 의 저작 완료 표식이며, 저작 **진행 중인 것과 구분된다** — `phase` 만으로는 저작 시작 시점의 줄과 구분되지 않는다.

`proof_kind` ∈ `git-ancestor` / `git-ref` / `git-trailer` / `digest` / `mcp-state` / `fs-exists` / `journal` — **신뢰 순서**다(앞쪽이 강하다). 저널 없이 재계산 가능한 종류의 비중을 최대화한다 — 저널은 잘려 나가기 가장 쉬운 산출물이기 때문이다.

판정(verdict)을 싣는 줄에서 `journal` 은 **단독 증명이 될 수 없다**. 루프의 통과, lane 의 병합, wave 의 완료처럼 판정을 기록하는 줄은 외부에서 재계산 가능한 종류를 최소 1개 함께 실어야 한다: `git-ancestor`, `git-ref`, `git-trailer`, `digest`, `mcp-state` 다섯 중 하나다. `fs-exists` 는 그 다섯에 들지 않는다 — 파일이 존재한다는 사실은 어떤 판정도 증언하지 않는다. §2.2 의 `writer` 스탬프는 줄이 **어느 경로로** 쓰였는지를 인증할 뿐 **무엇을 실었는지**를 인증하지 않으므로, `journal` 단독 판정은 증인이 아예 없는 주장이 된다.


### 2.3 `verification` object (선택, v1.1.0 신설)

| 키 | 타입 | 값 |
|---|---|---|
| `rounds` | number | 실제 수행한 라운드 수 |
| `cap` | number | 그 run 에 적용된 라운드 상한 (기본 5 / `--max` 8 / `--mini` 3 / `--loops N`) |
| `verdict` | string (enum) | `in-progress` / `pass` / `fail-residual` / `fail-cap` — `in-progress` 는 루프가 아직 도는 **비종료** 라운드, `fail-cap` 은 상한 소진, `fail-residual` 은 상한 전에 미해소 finding 을 남기고 끝낸 경우 |
| `findings` | object | `{ kept: n, dropped: n }` — 그 라운드에서 검증자가 쓴 테스트 가운데 red 로 남은 것(kept)과 버린 것(dropped)의 수. `round record` 가 채운다 |
| `red_tests` | string[] | kept finding 마다 그것을 입증한 red 테스트 — 테스트 식별자와 red 출력 요약. `axis_a` · `axis_b` 를 대신하며, 그 둘은 5.3.0 이전 줄만 싣는다 |
| `design_layer` | object | 5.3.0 이전 줄만 싣는다. `{ expected: n, mapped: n, unmapped: [...] }` — 설계 기준선 범위의 설계 항목 분모 (v1.2.0 신설) |
| `constraint_layer` | object | 5.3.0 이전 줄만 싣는다. `{ expected: n, checked: n, violations: [...] }` — 선언된 사용자 제약 분모 (v1.3.0 신설) |
| `preservation_layer` | object | 5.3.0 이전 줄만 싣는다. `{ expected: n, checked: n, rows: [{ item, verdict, evidence }] }` — 행마다의 판정은 `intended-improvement` / `unapproved-damage` 두 값이며, `evidence` 는 그 판정의 근거 REQ-ID 또는 SDS-AC id (v1.2.0 신설, `evidence` 는 v1.3.0 신설) |
| `regression` | object | `{ command, exit_code, failing_tests: [...], baseline_failing_tests: [...] }` — 그 wave 의 head 에서 실행한 전체 회귀 스위트와 run 시작 시 pin 한 기준선 (v1.2.0 신설, `baseline_failing_tests` 는 v1.3.0 신설) |
| `frozen_denominator` | object | `{ round: n, req_ac: n }` — 그 라운드 진입 시 고정한 개수(검증자가 쓴 테스트 수). 5.3.0 이전 줄은 `design_items` · `preservation` · `constraints` 도 싣는다 (v1.3.0 신설) |
| `residual` | array | 종료 시점의 미해소 finding **전량**. 각 항목 `{ id, summary, reason_class, cross_wave, carried_into }` |
| `report_path` | string | 상호검증 보고서 경로 |

- 5.3.0 이전 줄: `design_layer.expected` 는 그 wave 의 `design_items` 길이로 외부에서 고정하며, 검증자가 스스로 산정하지 않는다.
- 5.3.0 이전 줄: `constraint_layer.expected` 는 최신 `constraints_path` 아티팩트의 항목 수로 외부에서 고정하며, 검증자가 스스로 산정하지 않는다.
- 5.3.0 이전 줄: `wave="all"` 이벤트의 `design_layer.expected` 는 모든 wave `design_items` 의 **합집합** 크기에 `integration_items` 길이를 더한 값이다 — 어느 한 wave 의 분모도 아니다.
- `constraint_layer.violations` 에 **1건이라도** 항목이 있으면 `axis_a.roll_up` 을 `ALL_MATCH` 로 기록할 수 없다(`axis_a` 를 실은 5.3.0 이전 줄) — 제약 위반은 요구 실현 여부와 별개의 실패다.
- 제약이 선언되지 않은 run 도 **빈 배열** 아티팩트를 쓰고 `constraints_path` 를 기록한다 — 빈 배열은 반증 가능한 주장이고 필드 부재는 침묵이다.
- `residual` 은 **전량**이어야 하며 잘라내지 않는다 — 상위 N 건만 남기면 "전부 커버했다"로 읽힌다. 미해소 건이 정말로 없으면 빈 배열을 명시한다(빈 배열은 반증 가능한 주장이고, 필드 부재는 침묵이다).
- `reason_class` ∈ `draft-stability-skip` / `task-failure-skip` / `scope-boundary-deferred` / `srs-level-unclosable` / `design-gap` / `cross-wave-carry-forward` / `oscillation` / `budget-exhausted` — 하위 스킬이 skip 하거나 보류한 REQ 가 왜 남았는지를 자유 텍스트가 아니라 분류로 남긴다. 뒤의 두 값은 v1.4.0 신설이며, 각각 라운드가 진동해 수렴하지 못한 경우와 `--subagent-budget` / `--run-budget` 상한이 소진된 경우를 가리킨다.
- `invalid_round` 은 그 라운드가 **무효**임을 선언한다 — 열거 개수가 `frozen_denominator` 와 어긋나 라운드 자체가 성립하지 않은 경우다. 선언된 무효 라운드는 `denominator-mismatch` 로 거절하지 않는다: 그것이 무효 라운드의 유일한 정직한 기록이기 때문이다. 선언하지 않은 불일치는 종전대로 거절한다 (v1.4.0 신설)
- `cross_wave` 가 `true` 인 항목은 이전 wave 가 만든 산출물을 건드리는 finding 이며, `carried_into` 에 그것을 이월한 wave id 를 적는다.
- **미매핑 설계 항목**이 `design_layer.unmapped` 에 **1건이라도** 있으면 `axis_a.roll_up` 을 `ALL_MATCH` 로 기록할 수 없다(`axis_a` 를 실은 5.3.0 이전 줄) — REQ·AC 계층이 완결하더라도 마찬가지다.
- 5.3.0 이전 줄: `preservation_layer.rows` 에 `verdict` 가 `unapproved-damage` 인 행이 **1건이라도** 있으면 `verdict` 를 `pass` 로 기록하지 않는다 — 파손을 정직하게 기록한 것이 통과를 막지 못하면 그 계층은 기록 전용이다.
- 5.3.0 이전 줄: `unmapped` 은 **전량**이어야 하며 잘라내지 않는다 — 상위 N 건만 남기면 설계 계층이 커버된 것으로 읽힌다.
- `regression.failing_tests` 가 `baseline_failing_tests` 의 부분집합이 아니면(`failing_tests ⊆ baseline_failing_tests` 위반, 즉 **신규 실패 0 건**이 아니면) `verdict` 를 `pass` 로 기록하지 않는다.
- 기준선 **캡처에 실패**해 `baseline_failing_tests` 가 부재한 라운드에서는 `regression.exit_code` 가 0 이 아니면 `verdict` 를 `pass` 로 기록하지 않는다 — 기준선이 없으면 신규 실패를 분리할 수 없고, 그때의 통과 조건은 `exit_code` 0 하나뿐이다.
- 열거한 **행 수**가 `frozen_denominator` 에 기록된 고정 분모의 개수와 다른 라운드는 그 라운드의 검증자 **모두**에 대해 **무효**이며, cap 은 소비하되 연속 clean 스트릭은 0 으로 되돌린다.
- `complete` 이벤트에 `verification` 이 **부재**하면 clean 이 아니라 **미검증**으로 읽는다. v1.0.0 시절 이벤트가 여기에 해당하며, 하드 실패가 아니라 보고 대상이다.
- `verification` 은 **증거일 뿐 권한이 아니다**. `status` 가 완료의 **유일한 긍정 신호**이고 `verification` 은 그것을 **무효화할 수 있는 선행 조건**일 뿐이다 — 즉 `verification` 만으로 완료를 추론하는 읽기 측은 진실 출처를 둘로 만들지만, §3 대로 선행 기록이 없거나 통과가 아니면 `status=complete` 도 완료로 읽지 않는다.

### 2.4 `design_baseline` object (선택, v1.2.0 신설 — 5.3.0 이전 줄만 싣는다)

| 키 | 타입 | 값 |
|---|---|---|
| `path` | string | 설계 기준선 아티팩트 경로 (`docs/analysis/kiwi-wave-master-{run_id}/design-baseline.json`) |
| `source_file` | string | 그 wave 를 고정한 입력 문서 경로 |
| `heading_path` | string | 그 wave 가 대응하는 헤딩 경로 |
| `line_start` | number | 소스 범위 시작 줄 |
| `line_end` | number | 소스 범위 끝 줄 |
| `out_of_scope` | array | 어느 wave 에도 배정되지 않고 명시적으로 범위 밖으로 기록한 최상위 섹션 `{ heading, reason, exclusion_class }` **전량** |
| `existing_modules` | string[] | 그 wave 가 건드릴 것으로 예상되는 기존 모듈 |
| `design_items` | array | 그 wave 범위의 설계 항목 **전량**. 각 항목 `{ id, heading_path, line_start, line_end, statement }` (v1.3.0 신설) |
| `excerpt_path` | string | 그 wave 의 설계 **본문 발췌** markdown 경로 (`docs/analysis/kiwi-wave-master-{run_id}/design-baseline/wave-{n}.md`) (v1.3.0 신설) |
| `integration_items` | array | wave 경계를 가로지르는 **통합 항목** 전량 — 어느 한 wave 의 scope 에도 속하지 않는 설계 항목. 각 항목 `{ id, heading_path, line_start, line_end, statement }` (v1.3.0 신설) |

설계 기준선 아티팩트는 `waves.jsonl` 만으로 해소된다 — 대화 상태가 사라진 재개 세션에서도 `design_baseline.path` 하나로 도달할 수 있어야 한다.

`exclusion_class` ∈ `already-implemented` / `superseded` / `external-ownership` / `user-excluded` / `non-normative` — 배제 사유를 **자유 텍스트**가 아니라 닫힌 분류로 남긴다(`reason` 은 그 분류의 부연이다). 목록 밖의 값은 쓰지 않는다.

---

## 3. status 전이 규칙

```
pending → in_progress → complete
                     ↘ failed
```

- wave 시작 시 `in_progress` 1줄 append.
- **`complete` 는 그 wave 의 실행 — 워커의 병합과 재생, 그리고 승급 — 이 성공적으로 끝난 뒤에만** append (mark-complete-only-after-success). 실행 중/실패 wave 는 `complete` 로 기록하지 않는다.
- 실패 시 `failed` append 후 오케스트레이션 중단(사용자 결정).

**검증 게이트 (v1.1.0)**: `complete` 는 그 wave 의 실행 성공에 더해 **웨이브 종료 상호검증 통과**를 함께 요구한다. 같은 run 안에 그 wave 의 **최신** wave-verify 기록의 `verification.verdict` 가 `pass` 가 아니거나 그런 기록 자체가 없는 `complete` 이벤트는 **무효**이며, 재개는 그 wave 를 **미완료**로 간주한다. 루프는 라운드마다 기록을 남기므로 게이트는 항상 **최신 1줄**을 보며, 비종료 라운드의 `in-progress` 는 게이트를 통과시키지 않는다. `verification` 을 싣지 않은 줄 — verb 의 `intent`·`result` 원장 줄 등 — 은 `phase` 를 `wave-verify` 로 달아도 wave-verify 기록이 아니며, 게이트는 `verification` 을 실은 wave-verify 줄(`orchestrate round record` 가 쓰는 라운드 줄) 가운데 최신 1줄만 본다 — `journal append` 의 `complete-without-latest-pass` 거절은 그 줄의 번호와 verdict 를 적는다. 이 조항이 없으면 검증 단계를 통째로 건너뛴 저널이 기존 저널과 바이트 동일해져 사후 탐지가 불가능하다. 이 조항은 `schema_version` **1.1.0 이상** 이벤트에만 적용한다 — 1.1.0 미만으로 기록된 기존 `complete` 는 그대로 완료로 존중하고(멱등 재개 §4 유지) §2.3 대로 **미검증**으로 보고만 한다. 단 이 면제는 **run 단위**로 판정한다: 같은 run 에 1.1.0 이벤트가 하나라도 있으면 그 run 의 `complete` 는 버전 표기와 무관하게 본 조항의 적용을 받는다. 버전은 policing 대상인 생산자가 스스로 쓰는 값이므로, 버전만 보고 면제하면 1.0.0 으로 낮춰 쓰는 것이 곧 우회(downgrade bypass)가 된다.

이 게이트는 `wave="all"` 인 run-scope 이벤트에는 **적용하지 않는다** — run-scope 에는 자기 wave 의 wave-verify 기록이 원리적으로 존재하지 않아 항상 무효가 된다. run-scope 완료의 선행 조건은 §4 의 최종 검증 술어다.

**run-scope 최종 검증 이벤트 (v1.2.0)**: 전체 wave 최종 검증 결과는 하나의 wave 가 아니라 **run 전체**에 붙는다: 그 이벤트는 `wave` 는 `"all"`, `order` 는 `0`, `phase` 는 `"final-verify"` 를 싣고, `target` 도 `"all"` 로 쓴다 — run-scope 에는 단일 wave target 이 없다. wave 별 최신 상태를 계산할 때는 `wave="all"` 이벤트를 **제외**한다 — 포함하면 존재하지 않는 wave 하나가 영원히 미완료로 읽힌다.

`final-verify` 이벤트가 **통과하지 못한** 경우 그 이벤트의 `status` 는 `failed` 로 쓴다 — `complete` 는 통과한 최종 검증에만 쓴다.

---

## 4. 재개 (resume) 규약

`waves.jsonl` 에서 **현재 run 의 `run_id` 와 일치하는 이벤트만**을 골라 각 wave 의 **마지막(latest)** 이벤트 status 를 계산한다. 이 계산에서 `wave="all"` 인 run-scope 최종 검증 이벤트는 **제외**한다(§3) — 그것은 어느 wave 의 상태도 아니다:

- 모든 wave 가 `complete` 이고 **그리고** 최신 `final-verify` 이벤트의 `verification.verdict` 가 `pass` → 전체 완료.
- 그 외 → status 가 `complete` 가 아닌 **첫 번째 미완료(first incomplete) wave** 부터 재개한다. 이미 `complete` 인 앞 wave 는 건너뛴다. 그 wave 가 든 stage 의 준비 집합은 `parallel-waves.md §3` 이 다시 계산한다 — 의존이 모두 `complete` 인 wave 들이다.

최종 검증이 통과하지 않은 run 은 완료로 보고하지 않고 **최종 검증으로 재개한다** — 모든 wave 가 `complete` 여도 마찬가지다.

append-only 이므로 최신 상태는 항상 각 `wave` 의 마지막 줄이다.

**엔진 필터 (v1.4.0)**: 재개는 현재 run 의 `run_id` 와 일치하고 **그리고** 자기 `engine` 과 일치하는 줄만 읽는다 — 두 필터는 **모두** 적용되며, 엔진 필터는 위 run 스코프 필터를 **대체하지 않는다**(추가 연언지다). `engine` 필드가 없는 줄은 `kiwi-wave-master` 가 쓴 것으로 읽는다: v1.4.0 이전에 기록된 모든 줄은 예외 없이 그 엔진이 쓴 것이므로, 이 기본값은 추정이 아니라 코퍼스에 대한 사실이다.

이 필터가 닫는 결함: 저널에는 오늘 **생산자 판별자**가 없어 `kiwi-wave-master --resume` 이 orchestrator 의 run 을 자기 "가장 최근 미완료 run" 으로 선택할 수 있다. 이는 가설이 아니라 **현존 결함**이며, 본 조항은 `kiwi-wave-master` 와 `kiwi-orchestrator` **양쪽**에 같은 강도로 적용된다 — 두 생산자가 한 파일을 공유하는 한, 한쪽만 필터하면 반대 방향의 오독이 그대로 남는다.

**재개 대상 run 의 선택 (v1.3.0)**: 재개 대상 run 은 **자기 `engine` 이 쓴 run 중** `complete` 로 끝나지 않은 **가장 최근 미완료** run_id 이며, 호출자가 `--run-id` 로 **명시**하면 그것이 우선한다.

**run 스코프 규칙의 버전 스코프 (v1.3.0)**: 본 run 스코프 조항에는 **버전 면제를 두지 않는다** — 면제는 다른 run 의 `complete` 를 자기 것으로 읽는 경로를 이미 기록된 저널에 그대로 남기고, 그 오독의 귀결이 구현 0 건으로 전체 완료를 보고하는 것이기 때문이다. §3 의 1.1.0 게이트나 아래 1.2.0 조항과 달리, 면제가 지키는 것이 없고 잃는 것만 있어 소급 적용한다.

**도달 불가한 PASS 탐지 (v1.3.0)**: 재개 시점에 **남은 라운드** 수(`cap - rounds`)가 그 모드의 연속 clean **스트릭** 요구치에서 이미 쌓인 연속 clean 라운드 수를 뺀 값보다 작으면 PASS 가 산술적으로 불가능하므로, 라운드를 더 돌지 않고 `verdict` 를 `fail-cap` 으로 기록하고 사용자 결정을 받는다. 그 **스트릭 요구치**는 Normal 이 **3** 이고(etc 는 라운드마다 `etc-local-llm` 프로파일을 실어 모드와 관계없이 3라운드 연속을 요구한다), `--max` 의 값은 변형마다 다르므로 같은 폴더의 `verify-loop.md` §5(종료 조건)의 표를 SSOT 로 읽는다.

**최종 검증 조건의 버전 스코프 (v1.2.0)**: 위 술어의 `final-verify` 조건은 `schema_version` **1.2.0 이상** 이벤트에만 적용한다 — 1.2.0 미만으로만 기록된 기존 run 은 모든 wave 가 `complete` 인 것만으로 완료로 존중한다(§3 의 1.1.0 게이트와 같은 논리로, 이미 기록된 저널의 해석을 소급해 바꾸지 않는다). 단 이 면제도 **run 단위**로 판정한다: 같은 run 에 1.2.0 이벤트가 하나라도 있으면 그 run 은 버전 표기와 무관하게 본 조항의 적용을 받는다.

**재개 시 상태 처리**: 재개된 오케스트레이션은 **같은 `run_id` 를 그대로 재사용**한다 — 새 run_id 를 발급하면 §3 게이트가 보는 run 과 카운터가 누적된 run 이 갈라져, 누적 자체가 무의미해진다. 라운드 카운터는 재개를 가로질러 **누적**된다 — 크래시 루프가 상한을 리셋하지 못하게 한다. 반대로 통과 verdict 는 **영속되지 않는다** — 부분적으로 기록된 검증은 종료 조건에 산입하지 않으며, 재개된 검증은 항상 라운드 1 의 판정부터 다시 시작한다. 소비는 영속시키고 승인은 영속시키지 않는다.

---

## 5. Emit 패턴

모든 줄은 `orchestrate journal append` 로 쓴다 — `waves.jsonl` 에 셸 리다이렉트로 직접 append 하지 않는다. 도구가 `ts` 와 `writer` 를 찍으므로 페이로드에 싣지 않고, 줄의 범위가 요구하는 필드(§2.1)를 쓰기 전에 검사하며, `--root` · `--journal` 이 가리키는 §1 의 위치에 쓴다. 긴 JSON 은 셸 인용에서 깨지기 쉬우므로 `--payload-file` 로 넘긴다.

`WAVE_ROOT` 와 `JOURNAL` 은 **run 시작 시 1회** 계산해 재사용한다 — emit 마다 다시 풀지 않는다(§1 run-root pin). kiwi-wave-master §5.5.6 이 라운드마다 append 를 요구하므로 이 구분이 중요하다.

```bash
WAVE_ROOT=$(git rev-parse --show-toplevel 2>/dev/null)
if [ -n "$WAVE_ROOT" ]; then JOURNAL="kiwi/waves.jsonl"
elif [ -d "./kiwi" ]; then WAVE_ROOT="$PWD"; JOURNAL="kiwi/waves.jsonl"
else WAVE_ROOT="$HOME"; JOURNAL=".kiwi/waves.jsonl"; fi   # 홈 fallback = $HOME/.kiwi/waves.jsonl
PAYLOAD=$(mktemp)
# 1) 웨이브 종료 상호검증 기록 (§3 이 요구하는 선행 통과 기록). 라운드마다 1줄.
cat > "$PAYLOAD" <<'JSON'
{"schema_version":"2.0.0","engine":"kiwi-wave-master","run_id":"<rid>","wave":"wave-1","order":1,"target":"5.3.0","status":"in_progress","phase":"wave-verify","sds_id":"<rid>-wave-1","diff_window":{"base_sha":"<sha>","head_sha":"<sha>"},"verification":{"rounds":2,"cap":5,"verdict":"pass","findings":{"kept":0,"dropped":2},"red_tests":[],"regression":{"command":"npm test","exit_code":0,"failing_tests":[],"baseline_failing_tests":[]},"frozen_denominator":{"round":2,"req_ac":2},"residual":[],"report_path":"docs/analysis/..."},"summary":"<one-liner>"}
JSON
speckiwi orchestrate journal append --root "$WAVE_ROOT" --journal "$JOURNAL" --run-id <rid> --payload-file "$PAYLOAD" --json

# 2) 그 다음에야 complete. verdict 가 pass 가 아니면 이 줄을 쓰지 않는다.
cat > "$PAYLOAD" <<'JSON'
{"schema_version":"2.0.0","engine":"kiwi-wave-master","run_id":"<rid>","wave":"wave-1","order":1,"target":"5.3.0","status":"complete","sds_id":"<rid>-wave-1","done_when_confirmed":["DW-1"],"diff_window":{"base_sha":"<sha>","head_sha":"<sha>"},"verification":{"rounds":2,"cap":5,"verdict":"pass","findings":{"kept":0,"dropped":2},"red_tests":[],"regression":{"command":"npm test","exit_code":0,"failing_tests":[],"baseline_failing_tests":[]},"frozen_denominator":{"round":2,"req_ac":2},"residual":[],"report_path":"docs/analysis/..."},"summary":"<one-liner>"}
JSON
speckiwi orchestrate journal append --root "$WAVE_ROOT" --journal "$JOURNAL" --run-id <rid> --payload-file "$PAYLOAD" --json

# 3) 마지막 wave 의 complete 뒤 1회. run-scope 최종 검증 (§3): wave 는 "all", order 는 0. run 창은 `run_diff_window` 로 싣는다(wave 단위 `diff_window` 는 싣지 않는다).
cat > "$PAYLOAD" <<'JSON'
{"schema_version":"2.0.0","engine":"kiwi-wave-master","run_id":"<rid>","wave":"all","order":0,"target":"all","status":"complete","phase":"final-verify","run_diff_window":{"base_sha":"<sha>","head_sha":"<sha>"},"terminal_review":{"skill":"kiwi-review-fix-loop","base":"<sha>","head":"<sha>","verdict":"pass"},"verification":{"rounds":1,"cap":5,"verdict":"pass","findings":{"kept":0,"dropped":1},"red_tests":[],"regression":{"command":"npm test","exit_code":0,"failing_tests":[],"baseline_failing_tests":[]},"frozen_denominator":{"round":1,"req_ac":1},"residual":[],"report_path":"docs/analysis/..."},"summary":"<one-liner>"}
JSON
speckiwi orchestrate journal append --root "$WAVE_ROOT" --journal "$JOURNAL" --run-id <rid> --payload-file "$PAYLOAD" --json
```

도구가 줄을 **거절**하면(`violations`) 그 줄은 쓰이지 않았다 — 거절 사유를 보고서에 남기고, 거절된 줄이 wave 의 `complete` 나 run 종료 줄이면 run 을 멈춘다. 쓰기 자체의 실패(I/O)만 best-effort 로 stderr WARN 을 남기고 오케스트레이션을 실패시키지 않는다.
