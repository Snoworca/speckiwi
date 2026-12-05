# Extended Workflow Reference

This file was split from `SKILL.md` for progressive disclosure. Read it only when the active task needs the detailed phases, schemas, reports, fallback rules, or pipeline event instructions listed below.

## Table of Contents
- 6. Phase 3 — 실행 종료 처리
- 6.1 회귀 테스트 (§0.13 의무)
- 6.2 MCP mutation 4종 batch
- 6.3 .kiwi 상태 갱신
- 7. .kiwi/ 상태 스키마 SSOT
- 7.1 state.json 스키마
- 7.2 worklog.jsonl 이벤트 enum 및 호출 사이트
- 7.3 재개 (`--resume`) 로직
- 8. 통합 테스트 (Phase 4, 선택)
- 8.1 조건
- 8.2 플로우 (snoworca-coder §5 차용)
- 8.3 최종 보고서
- 8.4 후속 review-fix-loop handoff
- 9. 호출 예시
- 10. Out of Scope
- 11. v0.x → v1.0 마일스톤 (예고)
- 12. Pipeline event emit (의무)

---

## 6. Phase 3 — 실행 종료 처리

### 6.1 회귀 테스트 (§0.13 의무)

**6.1.0 기준선(baseline) 캡처**: 실행이 **코드를 바꾸기 전에** 전체 회귀 스위트를 1회 실행해 기준선 결과를 저장한다. run 단위 기준선은 §3.5 에서 `state.regression_baseline` 에 이미 고정되어 있으므로, 그것이 존재하고 `head_sha` 가 현재 HEAD 와 같으면 그 값을 그대로 쓴다. 없거나 HEAD 가 다르면 첫 편집 전에 캡처한다.

**6.1.1 영향받는 테스트 (항상 실행)**:
- 바꾼 파일(`--sds` 면 SDS Files)의 각 파일이 의존되는 test 파일을 정적 추론 (import graph / require / package 동일성)
- 추론 어려운 경우 fallback: 최근 1주일 내 수정된 모든 test 파일

**6.1.2 전체 회귀 스위트 (--skip-regression 부재 시)**:
- 프로젝트 표준 명령 (`npm test`, `pytest`, `cargo test`, `go test ./...` 등) 자동 감지
- 실행 시간 추정 ≥10분 시 사용자 동의 게이트 (`--yes-all`/`--auto-cost-warning` skip)
- 결과를 `docs/analysis/kiwi-coder-{run-id}/regression_run.jsonl` 에 append

**6.1.3 회귀 발견 시 처리** — 회귀 여부는 기준선 대비 **델타로 판정**한다:
- 기준선에서 pass 였는데 이번 실행에서 fail 한 test = **신규 실패**. 이 실행이 만든 회귀이므로 kept finding(회귀 출력이 증거) + (Phase 2.c) 재진입
- 기준선에 이미 있던 **기존 실패**는 그대로 보고하고, 현재 실행의 것으로 **귀속하지 않는다** — 남의 실패를 좇는 동안 이 실행의 루프가 발산한다
- 기준선에서 fail 이었는데 이번에 pass 한 test 는 회귀가 아니다 (보고만)
- `state.regression_baseline` 이 null (§3.5 캡처 실패) 이면 델타를 계산하지 않고 실패 전량을 보고하며, 판정이 격하되었음을 함께 적는다
- 2회 연속 동일 파일 신규 실패 → §0.G4 발동 + `state.failed = true`
- 외부 모듈 (cwd 외부) 실패 → WARN 만, 차단 안 함

### 6.2 MCP mutation 4종 batch

**시그니처 SSOT — speckiwi MCP 실제 schema 기준** (호출 인자는 flat 객체. 임의 필드 추가 금지 — 메타 정보는 summary 텍스트 또는 reportPaths 에 인코딩. 스키마에 **없는** 이름은 `USAGE` 로 거부된다):

네 mutation 의 표 셀 필드(`type` · `reference` · `relation` · `covers` · `notes` · `summary` · `target` · `scope` · `requirementIds`)에는 `|` 나 줄바꿈을 넣지 않는다 — SRS 표의 한 셀이 되는 값이라 도구가 거절한다.

```
1. add_trace_link (Code anchor — 선택)
   args: { id: "FR-X-001",                         # REQ id (요구 집합, --sds 면 SDS @req 집합)
           type: "Code",                            # target type
           reference: "src/x.ts:45-67",             # target reference (path:line_range)
           relation: "implements",                  # 관계
           [notes: "..."] }                         # 선택
   조건: 변경 파일의 line_range 를 확정할 수 있을 때만 호출.
         REQ 1개당 그 REQ 를 구현한 변경 파일별 1건(--sds 면 그 REQ 를 @req 로 지명한 SDS Files 파일별).

2. add_verification_evidence (type=test)
   args (각 PASS 한 테스트 인용별 1건):
   { id: "FR-X-001",                                # REQ id
     type: "test",
     reference: "tests/x.test.ts:12",             # 테스트 파일(경로, 경로:줄 또는 경로:줄-줄) — verified 전이가 줄 표기를 떼고 파일 경로로 해석한다
     [covers: "AC-1", notes: "FR-X-001 AC-1 rejects invalid input"] }   # 선택 — covers 는 AC id 명시 권장, 테스트 제목은 notes 에

3. update_status
   args: { id: "FR-X-001", status: <전이값> }       # dryRun 인자 없음 (호출 시점 적용)
   전이 규칙:
   - 실행 시작 시 → "in_progress" (kiwi-coder 권한)
   - 해당 REQ 의 모든 ac 가 green_evidence 보유 → "implemented"
   - 일부 ac 만 pass → "implemented"
   - 회귀 발생 → "blocked"
   - 기존 status 보다 backward 면 §0.G5 자체 차단 (호출 안 함)

   `verified` 전이는 `$kiwi-review-fix-loop --close-reqs` 만 수행한다. `kiwi-coder` 는 per-REQ evidence 를 남기더라도 verified, bulk finalize, bulk archive 를 직접 실행하지 않는다. 본 스킬은 `check_acceptance_criteria` 를 부르지 않으므로, `verified` 를 시도하면 `update-status.ts` 의 게이트가 AC 전량 체크를 못 찾아 `MUTATION_DENIED` 를 돌려준다 — 그것이 이 규칙의 목표가 `implemented` 인 이유다.

4. add_completed_work — 실행 종료 시 1건 (실행 요약, --sds 면 SDS 실행 요약)
   args: { date: "YYYY-MM-DD",                      # 필수 (today)
           summary: "<요구 집합 + green 결과 + AC 결과 요약>",  # 필수 — --sds 면 sds_id / files / SDS-AC 도 인코딩
           [requirementIds: ["FR-X-001", ...],      # 요구 집합(--sds 면 SDS @req 집합)
            target: "<active target slug>",
            scope: "<scope id>",
            reportPaths: ["<repo-relative POSIX path>"],   # 선택 — 보고서/test log
            allowIncomplete: false,
            dryRun: <--dry-run 플래그 전파>] }

   summary 인코딩 예:
     "[req] FR-X-001,FR-X-002 — 할 일 저장소 구현. green=PASS (7/7). files: src/service.ts, test/service.test.ts. AC: FR-X-001 AC-1..3 PASS"
     (--sds 면 머리가 [sds] <sds-id>, 끝이 SDS-AC: …. summary 셀은 줄바꿈을 거절하므로 한 줄로 쓴다)

   ⚠️ speckiwi schema 에 sds_id / req_ids / files_changed / completed_at 같은
      임의 필드 직접 전달 불가. summary 텍스트에 인코딩하거나 reportPaths 로 detail md 첨부.
```

각 호출은 state.json `mcp_call_log[]` 에 `{tool, args, args_hash: sha1(canonicalJson(args)), ok, response_hash, dry_run, called_at}` append. 동일 args_hash 중복 호출 skip (멱등).

`--dry-run` 시 mutation 4종 모두 호출 skip + `mcp_call_log[]` 에 `dry_run: true` 만 기록. `add_completed_work` 는 schema 가 `dryRun` 옵션을 직접 지원하므로 호출 자체는 시도하고 `dryRun:true` 인자 전달 (실 적용 없음). 다른 3종 (`add_trace_link` / `add_verification_evidence` / `update_status`) 은 dryRun 옵션이 없으므로 호출 자체를 skip.

#### `--defer-srs-mutation <path>` — 호출하지 않고 큐에 기록 (FR-FLOW-121)

이 플래그가 있으면 위 mutation 4종을 **호출하지 않고** 인자가 가리킨 큐 파일에 **기록만 한다**. 기록 형식은 이미 쓰는 `mcp_call_log[]` entry 그대로이고 `args_hash` 멱등 dedupe 도 그대로다 — 새 형식을 만들지 않는다.

**기록은 skip 이 아니다.** 네 mutation 은 그대로 회계되며, 오케스트레이터가 host root 에서 **재생(replay)** 한다. 건너뛰면 traceability 가 끊기고, 레인 안에서 호출하면 차터 C1 이 깨진다 — 레인의 MCP 쓰기는 자기 워크트리가 아니라 host root 에 착지하기 때문이다. 이 플래그가 그 둘 사이의 유일한 경로다.

도달 경로는 `kiwi-pm` 의 spawn 프롬프트 하나뿐이다 (`kiwi-pm --defer-srs-mutation <path>` 가 그대로 전달한다). 직접 호출은 지원 경로가 아니다.

**적용하는 소비자는 오케스트레이터다.** 큐를 읽어 재생 계획을 세우는 쪽(`speckiwi orchestrate replay plan`)과 그 계획을 host root 에서 실제 호출로 적용하는 쪽(`speckiwi orchestrate replay apply`, MCP `orchestrate_replay_apply`)이 모두 이 타깃에서 착지했다. 그러나 둘을 부르는 것은 오케스트레이터이므로, 큐를 **수확해 적용하는 오케스트레이터 run 밖에서 이 플래그를 쓰면 네 mutation 은 그대로 소실된다** — 적용 경로가 실재한다는 사실과 지금 이 run 이 그 경로 위에 있다는 사실은 별개다. 수확 경로가 확보되지 않은 맥락에서는 쓰지 않는다.

**`--dry-run` 과 상호 배타다.** 둘을 함께 주면 거부하고 사유를 기록한다. dry-run 은 `dry_run: true` entry 만 남기는데 그 entry 를 host 에서 실제 호출로 재생할지가 정의돼 있지 않다 — 정의되지 않은 것을 조용히 한쪽으로 고르는 대신 거부한다.

큐 경로는 **인자로 받는다 — 기본값을 만들지 않는다.** 레인마다 다른 파일이어야 하고, 기본값은 두 레인을 한 큐에 몰아넣는다.

**큐를 다 쓴 워커는 자기 큐를 확인한다.** `speckiwi orchestrate replay plan --queue <path> --json` 을 돌려 `inputRefusals` 가 빈 목록인지 보고(스키마에 없는 인자 이름도 여기에 나온다), 항목이 있으면 그 call 의 인자를 고쳐 큐를 다시 쓴다. 호스트의 `replay apply` 는 남은 call 중 하나라도 입력 검사에 걸리면 아무것도 적용하지 않고 `srs-mutation-replay-failed` 로 멈추기 때문이다(IR-CLI-118).

### 6.3 .kiwi 상태 갱신

```
state.json:
  - phase = "done" | "failed"
  - mcp_call_log[] += (위 호출들)
  - updated_at = ISO-8601
  - next_resume_hint = null

worklog.jsonl 이벤트:
  - run_done { sds_id, green: true, regression: "pass"|"partial"|"skip", duration_ms }
```

state.json 쓰기는 atomic (tmp → rename). 쓰기 실패 시 `.kiwi/logs/append-errors.log` 에 기록 + 사용자 알림.

---

## 7. .kiwi/ 상태 스키마 SSOT

### 7.1 state.json 스키마

```json
{
  "schema_version": "1.0.0",
  "run_id": "4.0.0-todo-service",
  "sds_path": "docs/sds/4.0.0-todo-service.sds.md",
  "sds_sha256": "abcdef0123...",
  "target": "4.0.0",
  "req_ids": ["FR-TODO-001", "FR-TODO-002"],
  "write_set": ["src/service.ts", "test/service.test.ts"],
  "mode": "normal|max|reviewer-off|model|dry-run",
  "flags": ["--max"],
  "spawn_context": "standalone",   // "standalone" | "pm-child" — §3.0 에서 입력 SPAWN_CONTEXT 기반 결정. §8.4 자동 시작 게이트 분기에 사용
  "started_at": "ISO-8601",
  "updated_at": "ISO-8601",
  "frozen_at": null,

  "phase": "phase-2",
  "next_resume_hint": "phase-2.c (impl)|phase-1.2 (tdd-review)|phase-3.1 (regression)|...",
  "failed": false,

  "loop_counters": {
    "phase1": {"kept": 1, "dropped": 0, "rounds": 1},
    "phase2": {"kept": 0, "dropped": 1, "rounds": 0}
  },

  "red_evidence": { "command": "...", "exit_code": 1, "captured_failure": "...", "timestamp": "ISO-8601", "kind": "failing-test" },
  "green_evidence": { "command": "...", "exit_code": 0, "timestamp": "ISO-8601" },

  "regression_baseline": {
    "command": "npm test",
    "exit_code": 1,
    "passed": 140, "failed": 2,
    "failed_test_ids": ["src/a.test.ts > x", "src/b.test.ts > y"],
    "head_sha": "abc1234",
    "captured_at": "ISO-8601"
  },

  "regression_summary": {
    "last_run_at": "ISO-8601",
    "scope": "full|impacted-only|skipped",
    "passed": 142, "failed": 0,
    "regressed_files": []
  },

  "mcp_call_log": [
    {
      "called_at": "ISO-8601",
      "tool": "add_verification_evidence",
      "args": { "...": "원본" },
      "args_hash": "sha1...",
      "ok": true,
      "response_hash": "sha1...",
      "dry_run": false
    }
  ],

  "pending_mutations": [],

  "tool_versions": {
    "kiwi_coder": "0.1.0",
    "speckiwi": "2.2.3"
  }
}
```

### 7.2 worklog.jsonl 이벤트 enum 및 호출 사이트

각 이벤트는 본문 명시 단계 종료 직후 append 의무.

| event | append 위치 | payload |
|---|---|---|
| `phase_start` | §3.2 .kiwi init 완료 직후 | { run_id, sds_path, target, mode, flags } |
| `run_start` | §4.1.1 실행 시작 | { sds_id } |
| `tdd_draft_done` | §4.1.3 테스트 작성 완료 후 | { sds_id, iter, file_paths[] } |
| `tdd_review_done` | §4.2 TDD 검증 결과 통합 후 | { sds_id, iter, finding_summary {kept, dropped} } |
| `tdd_red_confirmed` | §4.4 red 확정 후 | { sds_id, exit_code, test_names[] } |
| `impl_done` | §5.1.(c) 시니어 구현 완료 후 | { sds_id, iter, files_changed[] } |
| `formal_review_done` | §5.1.(e) 정형 검사 완료 후 | { sds_id, iter, finding_summary {kept, dropped} } |
| `prickly_review_done` | §5.1.(f) 까칠 리뷰 완료 후 | { sds_id, iter, finding_summary {kept, dropped} } |
| `test_green` | §5.1.(h) green 확정 후 | { sds_id, exit_code } |
| `test_fail` | §5.1.(h) fail 시 ((g) 루프 직전) | { sds_id, exit_code, failed_test_names[] } |
| `regression_done` | §6.1.2 회귀 스위트 종료 후 | { sds_id, scope, passed, failed } |
| `mcp_call` | §6.2 각 mutation 호출 직후 | { sds_id, tool, ok } |
| `run_done` | §6.3 실행 종료 처리 후 | { sds_id, duration_ms } |
| `run_failed` | §0.G4 4옵션 abandon-run 또는 §6.1.3 회귀 2연속 시 | { sds_id, cause } |
| `need_user` | Codex clarification gate 호출 직후 | { sds_id, reason, options[] } |
| `checkpoint` | `/clear` 사전 또는 사용자 요청 시 강제 1회 | { sds_id, resume_hint } |
| `phase_end` | §8 통합 테스트 완료 (skip 포함) 후 | { run_id, summary } |
| `req_tag_exempted` | §0.17.2 면제 적용 시 (Phase 2.c) | { sds_id, member_path, reason_enum_id, raw_reason? } |
| `req_tag_position_ambiguous` | §0.17.4 append 위치 모호 시 (Phase 2.c) | { sds_id, member_path } |
| `req_tag_missing_observed` | §0.17.7 시니어 코더 자기 점검 (Phase 2.c, 정보성, 선택) | { sds_id, member_path } |

### 7.3 재개 (`--resume`) 로직

**resume_hint enum SSOT** (위반 시 차단):
`phase-1.1` (tdd-draft) / `phase-1.2` (tdd-review) / `phase-1.3` (tdd-improve) / `phase-1.4` (red-confirm) / `phase-2.a` (sds-recheck) / `phase-2.b` (mock-scan) / `phase-2.c` (impl) / `phase-2.d` (sds-code-match) / `phase-2.e` (formal-review) / `phase-2.f` (prickly-review) / `phase-2.h` (test-green) / `phase-3.1` (regression) / `phase-3.2` (mcp-mutation).

1. state.json 의 `next_resume_hint` 읽음
2. resume_hint 가 가리키는 단계로 직접 점프 (예: `phase-2.c` → 시니어 구현 재시작)
3. 이전 단계 산출물 (test 파일, 변경된 코드) 은 그대로 유지 — 멱등성:
   - `phase-1.1`: test 파일 SHA256 비교, 변경 없으면 skip
   - `phase-2.c`: 시니어 코더에게 "이전 시도 코드는 디스크에 있음, 검토 후 다음 라운드 작성" 지시
   - `phase-3.1`: 회귀 결과가 24시간 이내면 재사용 (사용자 동의)
4. resume_hint 가 enum 외 값이면 차단 + 사용자에게 state.json 수동 수정 권고

---

## 8. 통합 테스트 (Phase 4, 선택)

### 8.1 조건

- Phase 3 이 끝났다 (`state.phase = "done"`)
- `--skip-integration` 부재
- 사용자 동의 (`--auto-integration`/`--yes-all` skip)

진입 게이트 판정의 SSOT 는 `SKILL.md` §8.1 이다. `state.spawn_context == "pm-child"` (SKILL.md §3.0) 인 경우 본 동의 게이트를 발동하지 않는다 — 자식이 동의를 요구하면 부모의 무인 진행이 멈춘다. 자식 컨텍스트에서 통합 테스트 실행 여부는 실행 전체를 본 부모 `kiwi-pm` 가 결정한다.

skip 시(`--skip-integration` 명시 또는 사용자 거부)에도 **§8.3 최종 보고서는 항상 생성**. 보고서 §8 (통합 테스트 보고서) 섹션은 "skipped: {reason}" 으로 채움.

### 8.2 플로우 (snoworca-coder §5 차용)

1. 의도 추출 (target goal + 요구 집합(--sds 면 SDS `@req` 집합) 요구의 AC 합집합)
2. 통합 테스트 작성 (high-reasoning 시니어, 모듈 간 연계 / end-to-end / 경계)
3. 정형 + 까칠 리뷰 (Phase 2.e/f 동일)
4. 개선 루프 (kept finding 0 까지, 통합 시도 단위)
5. 실행 → 실패 시 관련 Phase 역순 재진입 (최대 3회)
6. 4회차 진입 직전 4지선다: 중단 / 추가 1회 / REWORK 모드 (요구 집합 실행이면 `$kiwi-srs` 로 그 요구의 AC 를 다시 쓰도록 권고, --sds 실행이면 `$kiwi-sds` 로 SDS 재작성 권고) / kiwi-srs-research 호출

### 8.3 최종 보고서

`cwd/.kiwi/sessions/{run-id}/reports/coder-{run-id}.md`:

frontmatter:
```yaml
---
run_id: ...
sds_path: ...
target: ...
last_phase: phase-N | done
next_skill: kiwi-coder (재개 필요) | kiwi-srs-research (검증 필요) | null
state_ref: ./state.json
---
```

본문 9개 섹션 (snoworca-coder §8.2 와 동일 구조):
1. 사용된 플래그 + 비용 배수
2. Phase 별 진행 상태
3. SDS-코드 매핑 결과 (Files · 심볼 · `← caller` 연결)
4. TDD 검증 통계 (round별)
5. 까칠 리뷰 findings 통계 (kept · dropped)
6. 테스트 결과 (SDS-AC 별 + 통합)
7. 회귀 결과 (passed/failed/regressed 파일)
8. MCP mutation 요약 (4종별 호출 수)
9. 메타 (mode, 실측 토큰 추정, 총 소요 시간)

### 8.4 후속 review-fix-loop handoff

단독 실행이 빠른 처리 신호(`kiwi-review-fix-loop` 클린 코드 라운드 블록)를 받으면 Phase 0 에서 클린 코드 검사를 건너뛸지 한 번만 묻고(`--auto` 면 묻지 않고 건너뛴다) 답을 받은 즉시 `state.json` 의 `clean_code_skip` 에 `true` 또는 `false` 로 기록한다. `true` 면 이 절의 모든 `kiwi-review-fix-loop` 호출에 `--skip-clean-code` 를, `false` 면 `--keep-clean-code` 를 더하고, `--resume` 은 다시 묻지 않고 기록된 값을 따른다. `pm-child` 실행은 묻지 않는다 — 리뷰 hop 과 그 질문은 부모 `kiwi-pm` 의 것이다. 부모가 `--skip-clean-code` 나 `--keep-clean-code` 를 넘긴 단독 실행은 묻지 않고 그 답을 `state.json` 의 `clean_code_skip` 에 기록하고, 이 절의 모든 `kiwi-review-fix-loop` 호출에 그 인자를 그대로 더한다.

단독 실행이 green + 회귀 PASS 로 끝나고 `state.failed` 가 false 이면(`CLOSE_SAFE`), 후속 close 검증을 권고한다. 순서는 `kiwi-pm` §6.4 와 같은 close-out 순서다 — 옮기기는 승급보다 먼저여야 한다(FR-FLOW-183 AC-1):

SDS 없는 실행은 `kiwi-sds --close` 를 부르지 않는다 — 3지선다 없이 끝에서 **항상** `kiwi-review-fix-loop` 로 넘긴다: `Use $kiwi-review-fix-loop with --req-filter <요구 집합> [--close-reqs 는 CLOSE_SAFE 일 때만] [--skip-clean-code | --keep-clean-code]` 하나만 부른다. 아래 세 호출은 `--sds` 실행의 순서다:

```text
Use $kiwi-sds with --close <sds_id>                                         # CLOSE_SAFE 일 때만 — 옮기기
MOVED = CLOSE_SAFE AND check_sds(SDS_PATH).status == "closed"
Use $kiwi-review-fix-loop with --req-filter <SDS @req 집합> --sds <SDS_PATH> [--close-reqs 는 MOVED 일 때만] [--skip-clean-code | --keep-clean-code]
Use $kiwi-sds with --close <sds_id>                                         # MOVED 일 때만 — 삭제
```

`sds_id` 는 SDS 파일 이름에서 `.sds.md` 를 뺀 값이다(`SKILL.md` §0.14). 첫 호출 뒤 SDS Status 가 `closed` 가 아니면 옮기기가 끝나지 않은 것이다 — 리뷰는 `--close-reqs` 없이 돌고, 두 번째 `$kiwi-sds` 호출은 하지 않으며, 멈춘 gate id 를 보고서에 적는다. 두 번째 호출이 지운 SDS 파일은 커밋하지 않으므로 보고서에 그렇게 적는다.

`--auto` 활성 시에는 `../../_shared/kiwi/auto-option.md` 에 따라 위 순서를 자동 선택할 수 있다 — 세 호출 모두 `--auto` 를 붙인다.

전파 규칙 (리뷰 호출의 `--close-reqs` 는 MOVED 일 때만 붙는다):

| Current flags | Handoff flags (세 호출 모두) |
|---|---|
| `--auto` | `--auto` |
| `--auto --model <name>` | `--auto --model <name>` |
| `--auto --max` | `--auto --max` |

다음 중 하나라도 참이면 자동 handoff 금지:

- 실행 실패 (`state.failed`)
- 회귀 실패 잔존
- MCP preflight 실패
- implemented 상태가 아닌 REQ만 영향 후보로 남음
- 사용자가 close 검증을 원하지 않는다고 명시

`--close-reqs` 의 verified 전이는 전적으로 `$kiwi-review-fix-loop` 책임이다.
`kiwi-coder` 는 verified 전이, bulk finalize, bulk archive 를 직접 수행하지 않는다.

---

## 9. 호출 예시

```
$kiwi-coder --req-filter FR-TODO-001,FR-TODO-002
$kiwi-coder --sds docs/sds/4.0.0-todo-service.sds.md
$kiwi-coder SDS_PATH=... --max
$kiwi-coder SDS_PATH=... --reviewer-off --skip-regression
$kiwi-coder SDS_PATH=... --model <name>
$kiwi-coder SDS_PATH=... --resume
$kiwi-coder SDS_PATH=... --dry-run
```

---

## 10. Out of Scope

| 범위 밖 | 담당 스킬 |
|---|---|
| SDS 작성·수정 | `kiwi-sds` |
| SRS/요구사항 작성 | `kiwi-srs` |
| 구현 후 코드 리뷰 · 회귀 검증 | `kiwi-review-fix-loop` |
| 구현 결과와 SRS 의 어긋남 반영 | `kiwi-srs-sync` |
| 실현가능성 사전 판단 | `kiwi-srs-feasibility` |
| 외부 도구 비교 / 학습 | `kiwi-srs-research` |
| PR/이슈 생성 | `$kiwi-commit-auto-pr` |
| git commit / push | `$kiwi-commit-auto-push` 또는 `$kiwi-commit-auto-pr` |

---

## 11. v0.x → v1.0 마일스톤 (예고)

- v0.2: `--pm-child` 헤드리스 자식 모드 (kiwi-pm 등장 시)
- v0.3: 통합 테스트 단계 자동 회귀 분배 강화
- v1.0: snoworca-coder 의 모든 호환 채널 제거 확정

---

## 12. Pipeline event emit (의무)

`../../_shared/kiwi/pipeline-event.md` v1.0.0 의 §2 schema 로 이벤트를 작성한 뒤, 단독 호출 종료 직전 MCP `workflow_pipeline_emit` 를 호출한다. 멱등성, source hash, owner, dry-run, stale guard 는 공식 mutation envelope 를 따른다.

CLI `speckiwi workflow pipeline-emit --json` 은 MCP 미가용 진단/복구 중에만 사용한다. 직접 `./kiwi/pipeline.jsonl` 에 append 하는 것은 degraded mode 이며, 사용하려면 captured tool diagnostics, affected artifact paths, active target, follow-up requirement or candidate ID 를 보고서와 worklog 에 남긴다.

**호출 컨텍스트별 정책**:
- **단독 호출 (사용자 직접)**: 본 스킬이 emit. `skill: "kiwi-coder"`, `next_hint`: SDS 없는 실행은 `"kiwi-review-fix-loop"`. `--sds` 실행은 `CLOSE_SAFE`(§8.4) 면 `"kiwi-sds"` — 다음 단계는 승급 전 옮기기 `kiwi-sds --close <sds-id>` 이고 그 뒤가 `kiwi-review-fix-loop --close-reqs` 다(FR-FLOW-183, §8.4). 아니면 `"kiwi-review-fix-loop"` (`--close-reqs` 없이 리뷰). commit 은 review-fix-loop 통과 후 그 `next_hint` 로 진행.
- **kiwi-pm 자식으로 spawn**: 본 스킬은 emit 하지 않는다 — 부모(`kiwi-pm`) 가 실행 종료 시 일괄 emit. 자식의 결과는 부모의 보고에 인용.

- `req_ids`: 본 실행이 영향을 미친 REQ-ID 배열 (요구 집합, `--sds` 면 SDS `@req` 집합)
- `artifacts.sds_files`: `--sds` 실행이면 입력 SDS 경로 하나를 담은 배열, 아니면 빈 배열 (`pipeline-event.md` §2 스키마)
- `artifacts.analysis_dir`: `docs/analysis/kiwi-coder-{run-id}/` 또는 `.kiwi/sessions/{run-id}/`
- `status`: TDD green + 회귀 PASS = `TASK_DONE`; business-decision = `NEEDS_USER`; 회귀 실패 = `FAILED`
- `gate_id`: `NEEDS_USER` 로 종료한 경우 그 중단을 일으킨 §0.G6 게이트의 id. 부모(`kiwi-pm`)는 이 값을 동명 게이트로 매핑한다 — 이 채널이 없으면 어느 게이트가 멈췄는지가 부모에게 전달되지 않는다

emit 실패는 best-effort.
