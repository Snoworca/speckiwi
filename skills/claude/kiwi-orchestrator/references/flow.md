# kiwi-orchestrator — Phase 흐름과 라우팅 (§3, §4)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 3-4 -->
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
  2.a  /kiwi-srs 처음 저작 — run 당 한 번, host root (wave-srs-registration.md §1) — `--existing-srs` 면 건너뛴다
                                     게이트: child-srs-needs-user-or-failed         C
  2.a′ /kiwi-srs-feasibility 한 번 (TARGET=<제품 target>) — wave 마다 부르지 않는다
  2.b  PRD 커버리지 (constraints 아티팩트는 loop D 가 비어 있어도 기록했다)
                                     게이트: wave-decomposition-coverage-gap        C
  2.c  수렴 레지스트리 저작 + 검증  게이트: convergence-without-recipe              C
  2.d  영향 분석 → orchestrate wave propose → 메타데이터 → orchestrate wave check → 그래프 커밋
                                     게이트: out-of-scope-user-consent               C
  2.e  거부 하한 평가                게이트: route-downgrade-available  business-decision
                                            decomposition-input-missing             C

Phase 3  stage 마다 — 준비된 wave(의존한 wave 가 모두 complete)들을 parallel-waves.md 의 순서로
  3.c  /kiwi-sds 로 wave 마다 SDS 하나 — --sds 일 때만                           PW-2
  3.c′ readiness 파생 + 노드의 draft 요구 승급 (/kiwi-srs-feasibility --req-filter)   PW-4 앞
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

### 3.1 Preflight P.5 의 run lock — 취득과 해제를 판정하는 명령

P.5 의 lock 은 이 run root(워크트리)의 lock 이다 — 워크트리 자신의 git dir 를 키로 하므로 같은 체크아웃의 두 run 만 하나의 lease 를 두고 경합하고, 같은 저장소의 다른 워크트리에서 도는 run 은 각자 lease 를 잡는다. 그 취득과 해제와 조회는 MCP `orchestrate_run_lock` 에 `action` 을 `lock` · `unlock` · `status` 중 하나로 주어 수행하고, MCP 가 없으면 CLI `speckiwi orchestrate run lock|unlock|status --json` 으로 같은 판정을 받는다. 이미 다른 run 이 lease 를 들고 있으면 `lock` 이 `orchestrator-run-lock-held` 로 거절하며, 거절 응답이 보유자와 lock 파일 경로를 함께 싣는다. 그 게이트를 내는 것은 세 action 가운데 `lock` 뿐이다. `releaseIfAbandoned` 는 Windows 에서 `fence: "free"` 인 거절만 싣고, fence 를 쥔 살아 있는 프로세스가 없다는 뜻이다 — 거절이 실은 `pid`, `host`, `acquiredAt`, `leaseExpiresAt` 을 보여 주고 그 run 이 버려졌는지 사용자에게 묻는다. `run unlock` 이나 MCP `orchestrate_run_lock` 의 `unlock` 은 사용자가 그렇다고 답한 뒤에만 호출한다 — 그 명령은 보유 run 이 버려진 경우에만 쓴다. 살아 있는 run 의 lock 을 풀면 두 run 이 한 체크아웃을 함께 바꾼다. `orchestrator-run-lock-held` 는 `--auto` 여도 critical 이다.

lock 파일이 디스크에 있는지를 읽어 스스로 내리는 판단은 이 판정을 대신하지 못한다. abort 로 끝나는 run 의 해제는 §15 가 지배한다. abort 가 아닌 종료의 해제도 같은 도구의 `unlock` 이며, 그때 응답의 `heldBy` 는 해제 자신이 본 보유자다. `unlock` 은 Windows 에서 lease 의 fence 를 살아 있는 다른 프로세스가 쥐고 있으면 `run-lock-held-by-live-session` 으로 거절할 수 있으므로 그 lease 를 취득한 이 세션의 MCP 로 부르고, 종료 해제는 이 run 이 취득한 lease 에 대해서만 부른다. `status` 는 아무것도 바꾸지 않는 조회이며, 보유자와 함께 lease 만료 시각 `leaseExpiresAt` 과 fence 상태 `fence` 를 보고한다.

P.5 에서 `lock` 이 성공하면 그 응답이 방금 취득한 lease 의 `holder` 를 함께 싣는다 — `owner` · `pid` · `host` · `acquiredAt` 네 값이다. 그 넷을 P.5 pin 으로 `00.run-contract.md` 에 적어 둔다 — 대화에만 남긴 값은 컴팩션에서 없어지고, §1 의 고정 절차가 그 파일을 첫 단계로 읽으므로 재개한 세션이 대조의 한쪽을 그 파일에서 되찾는다. §15 의 abort 를 포함해 P.5 의 lease 를 해제하는 모든 자리 앞에서 `status` 를 불러 그 응답의 `holder` 를 P.5 pin 과 대조한다. 네 값이 전부 같을 때에만 `unlock` 을 부른다. 하나라도 다르면 그 lease 는 이 run 이 취득한 것이 아니고, `holder` 가 `null` 이면 보유자를 이름 붙일 근거가 없으므로, 두 경우 모두 해제 대상에서 제외한다. 재개된 run 이 stale 회수로 교체된 lease 를 만나는 것이 그 대표적인 경우다. `owner` 하나로는 갈리지 않는다 — 그 기본값이 모든 run 에서 같은 문자열이기 때문이다.
- `holderUnreadable: true`: lock 파일이 막 쓰이는 중이라 읽히지 않는다 — 5 초 이상 기다린 뒤 한 번 다시 시도한다.
- `fence: "held-by-this-session"`: 답한 MCP 서버, 곧 이 세션이 fence 를 쥐고 있다 — 이 세션의 MCP `orchestrate_run_abort` 나, 위의 run lock 도구에 `action` 을 `unlock` 으로 준 호출로 해제한다.
- `fence: "held-by-another-session"`: 다른 세션이 쥐고 있다 — 사용자에게 그 세션에서 해제하거나 그 세션을 닫으라고 요청한다.
- `fence: "held"`: CLI 프로세스의 답이라 이 세션인지 다른 세션인지 가르지 못한다 — 보유자를 모르는 것으로 보고 사용자에게 묻는다. 이 세션이 쥔 것이면 이 세션의 MCP 로 해제하고, 아니면 그 세션에서 해제하거나 그 세션을 닫는다.
- `fence: "not-applicable"`: POSIX 라 fence 가 없어 살아 있는 보유자를 확인할 수 없다 — 거절이 주는 `run unlock` 명령은 보유 run 이 버려진 경우에만, 사용자가 그렇다고 답한 뒤에만 쓴다. 살아 있는 run 의 lock 을 풀면 두 run 이 한 체크아웃을 함께 바꾼다.
- `fence` 가 held 값(`held-by-this-session`, `held-by-another-session`, `held`)인데 보유자 필드가 모두 `null` 이다(`owner` 도 `null`): lock 파일 없이 fence 만 남은 상태(ghost)다 — 몇 초 넘게 이어지면 열린 세션이 lock 을 쥔 것이므로, 그 세션에서 해제하거나 그 세션을 닫는다.
- `run-lock-held-by-live-session` 거절: 빠져나가는 길은 보유 세션 자신의 MCP 호출과 그 세션을 닫는 것 둘뿐이다. lock 파일을 손으로 지우지 않고, 다른 프로세스에서 다시 시도하지 않는다.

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
| rung `R-STEP`, `S1.mode == "tdd"` | `/kiwi-tdd` 를 dispatch | `route.lock.json` |
| D1–D4 가 step rung 을 제거해 rung 이 `R-STEP` 이 아님, mode tdd | 그대로 라우팅 | 비치명 WARN 1건 — 모드와 rung 을 지명. lock 의 `work_mode.divergence` 는 `step-rung-removed` |
| `R-STEP` 은 생존했으나 게이트가 대안 `R-ORCH` 를 골라 rung 이 `R-ORCH`, mode tdd | `R-ORCH` 로 라우팅 | 비치명 WARN 1건 — 모드·rung·무효화된 라우팅 절을 지명. lock 의 `work_mode.divergence` 는 `step-rung-overridden` — 두 rung 사다리에서는 step rung 이 순서로 지지 않으므로 이 경우는 override 로만 생긴다 |
| rung `R-STEP`, `S1.mode` 가 tdd 가 아님 | `route-step-requires-mode-switch` 발화 | 게이트의 결정·선택지·해소 규칙 |

`route-step-requires-mode-switch` 는 `business-decision` 이고 `critical_gates[]` 밖이며 세 선택지를 갖는다.

| 선택지 | 행동 | 결과 문장 | recommended |
|---|---|---|---|
| **`switch-and-step`** | `set_work_mode(mode="tdd")` 뒤 `/kiwi-tdd` dispatch | 영속 프로젝트 전역 work-mode 를 `docs/spec/steps/state.md` 에 기록한다 | 없음 |
| **`stay-and-orchestrate`** | 가장 가까운 생존 rung 으로 라우팅, 모드 그대로 | 작업은 step 형태지만 run 은 sdd 사슬로 진행한다 | **있음** |
| **`abort`** | 중단하고 probe 와 run 리포트를 기록 | 요구·target·SDS·work-mode 를 하나도 변경하지 않는다 | 없음 |

`S1.source` 가 `default-wait` 이면 이 게이트의 `recommended` 표식을 **통째로 보류**한다 — 읽히지 않은 설정이 어느 방향으로도 **무숙고 경로**를 사지 못하게 한다. 선택지가 셋이므로 1-1-1 분할은 다수가 없고, 다수가 없으면 게이트는 critical 로 격상되어 중단한다.

`--auto` 아래에서 `R-STEP` 이 살아남으면 `tdd-route-unattended` 를 올린다. 이 게이트는 `route-step-requires-mode-switch` **뒤에** 평가되고 그 게이트가 `switch-and-step` 으로 해소되지 않았을 때에만 발화한다. 선택지는 `proceed-step` 과 `orchestrate-instead` 둘이며 `recommended: true` 는 `orchestrate-instead` 에 붙는다. rung 을 실격시키는 대신 게이트로 올린다.

**오케스트레이터는 `set_work_mode` 를 자기 권한으로 호출하지 않는다.** 모드를 쓰는 유일한 경로는 사람 또는 위원회가 게이트에서 `switch-and-step` 을 고르는 것이다.

**모드가 무력화되는 것이 아니라 그 라우팅 절만 무효화된다.** `R-ORCH` 로 라우팅되어도 모든 wave 는 테스트 먼저 구현된다 — `kiwi-coder` 는 언제나 TDD 다.

### 4.5 rung 별 경로표

**종료 hop 의무** — 통과 판정을 기록하는 모든 경계는 `kiwi-review-fix-loop` 을 **정확히 한 번** 거친다. R-STEP 은 그런 경계가 run 종료 하나, R-ORCH 는 각 wave 마감과 run 최종 검증이다. 두 rung 어디에도 **예외는 없다** — rung 별 면제를 쓰면 분류기의 크기 술어를 되풀이하게 되어 이후의 모든 step 라우트가 스스로를 면제한다. R-ORCH 의 wave 마감이 심판하는 커밋 창은 둘로 나뉘고 각 커밋은 정확히 한 번 리뷰된다 — 워커가 만든 커밋은 그 워커가 자기 창에서(§10), 병합 뒤 호스트가 만든 커밋은 3.k 의 호스트 hop 이(§11.2) — 호스트 커밋에 코드 파일이 없으면 hop 대신 `no-host-code-commits` 를 기록한다(§11.2).

이 의무는 자식의 **반환값에 조건 걸지 않는다**. `TASK_DONE` 이어야 도는 것이 아니고, `NEEDS_USER` · `FAILED` 는 §0.4 가 부모를 중단시키므로 애초에 hop 에 닿지 않는다 — §0.4 halt 가 **반환값으로 정해지는 유일한** 비실행 경로다. 아래의 `not-applicable-empty-window` 와 `no-host-code-commits` 도 hop 을 부르지 않지만 반환값이 아니라 **창으로 정해진다** — 앞은 창에 커밋이 없을 때, 뒤는 R-ORCH 호스트 창의 diff 에 코드 파일이 없을 때다. "무조건 실행한다"라고 쓰지 않는 이유가 이것이다: 그렇게 쓰면 §0.4 와 정면으로 부딪힌다.

경계가 심판하는 커밋 창이 비어 있으면 `terminal_review.verdict = "not-applicable-empty-window"` 로 기록하고 게이트는 **발동하지 않는다** — 코드를 한 줄도 쓰지 않은 run 은 리뷰를 빚지지 않으며, 이 분기가 없으면 요구만 저작한 run 마다 술어가 소음인 게이트가 울린다. R-ORCH 의 wave 마감에서 병합 뒤 호스트 창에 커밋은 있지만 그 diff 에 `kiwi-review-fix-loop` §11 의 부류로 코드 파일이 하나도 없으면 — 수렴 레시피·재생·인덱스 동기화 커밋뿐이면 — hop 대신 `no-host-code-commits` 를 그 stage 마감의 저널 줄 `notes` 와 run 리포트에 기록하고(§11.2) 게이트는 마찬가지로 **발동하지 않는다** — `terminal_review.verdict` 의 값이 아니다. 커밋이 착지한 **뒤** run 이 게이트에서 멈췄으면 hop 을 자동 실행하지 않고 `terminal_review.verdict = "skipped-run-halted"` 로 기록하며, 그 run 은 **완료로 보고하지 않는다** — resume 의 첫 동작이 이 hop 이다.

기록은 `waves.jsonl` 의 run 종료 줄에 `terminal_review {skill, base, head, verdict}` 로 남긴다(FR-NODE-188). 위임 유닛은 `--no-pipeline-emit` 로 돌므로 `pipeline.jsonl` 에 근거를 두면 resume 뒤에 증명할 수 없다. 이 hop 은 심판이 아니라 심판의 **선행 조건**이다 — 자신의 PASS 가 wave 게이트를 충족하지는 않는다.

모든 rung 은 종료 코드 리뷰 hop **뒤에** 테스트 충분성 확인을 한 번 돌고(`~/.claude/skills/_shared/kiwi/test-sufficiency.md`), run 리포트에 그 결과를 적는다.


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

**테스트 충분성 확인** — 리뷰 hop 이 커밋한 **뒤**, 이 step 의 요구 ID 를 범위로(run 이 `--sds` 로 시작했으면 `--sds docs/spec/steps/<task>/design.md` 도) `~/.claude/skills/_shared/kiwi/test-sufficiency.md` 를 돈다. 리뷰가 테스트를 고쳤을 수 있으므로 `kiwi-tdd` 가 승급 직전에 돈 확인으로 대신하지 않는다. 공백이 남으면 `test-sufficiency-gap` 으로 멈춘다.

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
/kiwi-pm --req-filter <요구 하나> --run-id {run_id}-wave-{n}-<요구 ID 소문자> --no-final …   (wave 의 워커가 요구마다 — §10; --sds 면 그 요구를 담은 조각을 --sds 로도)
Skill({ skill: "kiwi-srs", args: "REQ_PATH=waves/stage-{s}/srs-deltas.md PRD_PATH=docs/prd/{prd}.prd.md TARGET=<제품 target> [--auto] [--max] [--mini|--loops N]" })   (3.i′ — stage 당 한 번, 델타가 있을 때만)
Skill({ skill: "kiwi-review-fix-loop", args: "--base {last_merge_commit} --head {host_tip}
        --no-pipeline-emit [--auto] [--max] [--mini|--loops N] [--skip-clean-code | --keep-clean-code]" })   (3.k — 병합 뒤 호스트가 만든 커밋)
```

SRS 저작의 두 호출(2.a 처음 저작, 3.i′ 증분 저작)은 호스트가 하나씩 직렬로 하고(`wave-srs-registration.md`), `--sds` 면 SDS 작성은 wave 마다 독립 서브에이전트가 병렬로 한다 — `--serial` 이면 하나씩(`parallel-waves.md §2`). `kiwi-sds` 가 크기 상한 때문에 SDS 를 조각으로 나눠도(`--sds`) wave 하나 = lane 하나 = 워커 하나이고, 그 워커가 조각 순서대로 `kiwi-pm` 을 한 번씩 부른다(`parallel-waves.md §3`). 각 wave 의 워커는 자기 창을 `--close-reqs` 없이 스스로 리뷰한다(§10). 호스트의 `/kiwi-review-fix-loop` 교정 hop 은 **병합 뒤 호스트가 만든 커밋**에 대해서만 실행하며 **`--commit-lane-work` 도 `--close-reqs` 도 전달하지 않는다** — 워커의 창을 호스트가 다시 리뷰하지 않는다.

3.m 이 §13.2 의 분류로 라우팅하는 호출과 `verify-loop.md` §7 의 개선 위임이 부르는 호출도 위 블록의 호출 형태를 그대로 쓰고 `[--auto] [--max] [--mini|--loops N]` 을 함께 싣는다 — 범위를 좁히려고 `--req-filter` 나 `--sds-id` 를 더한 재실행도 마찬가지다.

**stability 승급은 run 당 한 번(2.a′)과 노드마다의 스케줄 직전(3.c′)이다.** 2.a′ 는 처음 저작 뒤 `/kiwi-srs-feasibility` 를 `TARGET=<제품 target>` 으로 한 번 부르고, wave 마다 부르지 않는다. 뒤 wave 의 요구는 `draft` 로 남아도 되고, 3.c′ 가 그 노드를 스케줄하기 직전에 `--req-filter <그 draft 요구>` 로 올린다(`parallel-waves.md` PW-4). 노드의 요구가 전부 `evolving` 이상이면 그 승급은 건너뛴다 — `kiwi-pipeline` 의 `조건부 feasibility` 절이 이미 쓰는 조건과 같은 조건이며, 승급 판정 기준을 두 벌로 만들지 않으려고 `update_stability` 를 직접 부르지 않고 그 기준을 소유한 스킬을 부른다. **위의 `kiwi-pipeline` 거부는 wave 를 파이프라인에 라우팅하는 것을 막는 것이지 형제 스킬을 이름으로 부르는 것을 막는 것이 아니다** — 뒤 세션이 그 문장을 근거로 이 홉을 지우지 않게 여기 적는다. 그 스킬이 구현 가능성을 낮게 판정해 `draft` 로 남기면 3.c′ 는 여전히 멈추며, 그때 멈추는 것이 옳다 — 그 경우 `update_stability` 시도가 저널과 요구의 Change Notes 에 남으므로, 홉이 실행되지 않은 것과 구분된다.

**wave 의미 게이트는 상속되지 않고 오케스트레이터 자신의 `critical_gates[]` 에 선언되어 있다**(§0.G): `wave-verify-kept-finding` · `wave-verify-fail-residual` · `wave-verify-cross-wave-fix-required` · `final-verify-kept-finding` · `wave-decomposition-coverage-gap` · `out-of-scope-user-consent` · `wave-append-cap-exhausted` · `decomposition-input-missing` · `child-srs-needs-user-or-failed` · `child-pipeline-needs-user-or-failed` · `unsafe-option-refused` · `wt-delegation-refused` · `invalid-loop-option` — **13개 전부**. `parallel-waves.md §4` 의 계약 게이트도 같은 이유로 전부 §0.G 에 있다.

이유를 함께 적는다. **뒤 세션이 중복이라고 지우지 않게** 하기 위해서다. **`_shared` 모듈은 자식이 아니다.** 자식 게이트 상속 규칙의 전제는 *실행 중인 자식 스킬이 `gate_id` 를 bubble 하는 것*인데, `R-ORCH` 의 `_shared` 모듈은 게이트 선언을 담지 않으며 **아무것도 bubble 하지 않는다**. **게이트 선언은 구조상 스킬 단위다.** 그리고 심각도가 선언되지 않은 게이트는 `business-decision` 으로 떨어져 `--auto` 아래에서 위원회가 승인한다.

위임 rung 에 적용되는 **상속 안전 규칙 둘**(§0.4): 자식이 `NEEDS_USER` 또는 `FAILED` 를 반환하면 `--auto` 라도 부모가 중단한다. 자식이 **자기** 게이트 표의 게이트를 bubble 하면 부모 표에 **같은 이름의 행이 없어도 무조건 중단**한다.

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

**`R-STEP` 승격의 lease 위생**: 오케스트레이터는 `update_step_state(<task>, "abandoned")` 를 호출하고 `update_step_state(<task>, "merged")` 는 호출하지 않는다. step 의 요구는 대신 `/kiwi-srs` 가 **body scope 에 저작**하기 때문이다.

`route-escalation-after-landed-state` 는 §0.G 에 선언되어 있고, 승격이 통합 브랜치의 커밋 또는 요구의 `status` 나 `stability` 를 움직인 SRS mutation 뒤에 올 때 발화한다. **첫 red 테스트 전에 감지된 승격은 자유이며 게이트가 없다.**

`route-deescalation-refused` 도 §0.G 에 선언되어 있고 Phase 2 이후 rung 을 내리려는 모든 시도에서 발화한다. **유일하게 합법인 하향은 Phase 2 끝의 `route-downgrade-available` 이고 그 뒤로는 없다.** 최종 출구는 `abort-run` 이며, **통합 브랜치와** `docs/research/{work}/` 에 이미 쓰인 모든 것을 그대로 두고 **run lock 을 해제**한 뒤 그 상태를 **run 리포트에 지명**한다.

**재개 시 rung 은 `frozen.route.rung` 에서 읽고 결코 다시 계산하지 않는다.** `frozen.route.probe_digest` 가 `probe.json` 과 불일치하면 `run-invariant-drift`(critical)다. **재개 세션에는 대화도 조사자도 없으므로** `computeRoute` 는 run 당 **정확히 한 번** 실행된다.

---
