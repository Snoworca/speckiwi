# Extended Workflow Reference

This file was split from `SKILL.md` for progressive disclosure. Read it only when the active task needs the detailed phases, schemas, reports, fallback rules, or pipeline event instructions listed below.

## Table of Contents
- 9. Phase 4 — SRS write/update (high-reasoning × 1)
- 9.1 작성자 컨텍스트
- 9.2 분류별 MCP 시퀀스
- 9.4 Markdown 반영 (speckiwi 황금률)
- 9.5 산출물
- 10. Phase 5 — Verification
- 10.1 평가자 입력 (§0.2 격리)
- 10.2 검증 축 (10개)
- 10.3 출력 스키마
- 10.4 토폴로지
- 11. Phase 6 — Pass/fail gate + loop
- 11.1 keep / drop
- 11.2 종료 조건
- 11.3 개선 라우팅 (Improvement agent, high-reasoning)
- 11.4 사실 위조 거절 (§0.9)
- 12. Phase 7 — Finalize
- 12.1 검증
- 12.1.5 Pipeline event emit (의무)
- 12.2 사용자 보고 (대화 메시지, 파일 아님)
- kiwi-srs 완료 보고
- MCP 호출 로그
- Unresolved user_required OQs (승급 차단 항목)
- 다음 단계
- 12.3 다음 단계 결정표
- 13. MCP availability and remediation
- 14. 수렴 기준 (Phase 7 객관 메트릭)
- 15. 주의사항

---

## 9. Phase 4 — SRS write/update (high-reasoning × 1)

### 9.1 작성자 컨텍스트

작성자 high-reasoning 서브에이전트에게 전달:
- PRD 경로(요약 금지) — 요구마다 Rationale 에 인용한 PRD 항목(`AC-n ← PRD-m`)이나 `fills:` 근거를 적는다(SKILL.md 핵심 규칙 블록). 그 target 을 저작한 PRD 가 아닌 다른 PRD 의 항목을 덮는 요구는 경로를 붙여 `docs/prd/<file>.prd.md#PRD-<n>` 으로 인용한다 — 번호만 쓴 인용은 그 target 의 PRD 항목으로 읽혀, 다른 PRD 의 `prd coverage` 가 그 항목을 이 target 에 배정된 것으로 세지 않는다.
- 요구 사이 의존 — `depends_on` Trace Link 로 적는다(핵심 규칙 블록 FR-FLOW-208)
- Phase 1/2/3 산출물
- `existing_srs_context.json` (관련 REQ 전체 내용)
- 신규 REQ 초안 (Phase 2의 proposed_*)
- 분류별 MCP 시퀀스 (§9.2)
- §0.G 결정표
- 선언된 사용자 제약 아티팩트 — `--constraints-doc <path>` 로 받은 경로 (미지정 시 없음). 저작 입력에 없는 제약은 검증에서 잡혀도 반영할 근거가 없다

신규 REQ 기본 status: **`planned`** (Status enum 에 미승인을 뜻하는 값은 없다). 사용자 미승인은 Status 가 아니라 `Stability=draft` 가 나타낸다 — `add_requirement` 의 기본 stability 가 `draft` 이고, 그 값이 남아 있는 동안 그 요구는 `summarize_target` 의 `newWorkCandidates` 에 오르지 않는다.

### 9.2 분류별 MCP 시퀀스

#### conflict

1. `get_requirement { id: REQ-X }`
2. `add_requirement` — new REQ
   - `status: "planned"`
   - `tags: ["conflict-with:REQ-X", "feasibility:{level}"]`
   - `rationale: "Conflicts with REQ-X: {reason}. Pending user resolution."`
   - `trace`: 코드 증거
3. `add_trace_link { id: NEW-ID, type: "Requirement", reference: "REQ-X", relation: "conflicts_with", notes: "{reason}; re_stated_from: REQ-X#AC1, REQ-X#AC2; reason_detail: {refinement-detail}" }`
   - `re_stated_from` provenance 는 `notes` 에 grammar `re_stated_from:\s*REQ-ID#ACn(,\s*REQ-ID#ACn)*` 로 인라인 인코딩 (speckiwi `add_trace_link` 가 별도 필드 미지원)
4. `update_stability { id: "REQ-X", stability: "draft", reason: "Conflicts with {NEW-ID}: {reason}. Pending user resolution." }` — 자동 폐기 회피. `Stability` 만 변경하고 `Status` 는 건드리지 않는다. 보류를 뜻하는 Status 값은 존재하지 않으며 `status: "draft"` 는 `update_status` 가 `USAGE` 로 거부한다. `reason` 이 §7 Change Notes 행을 자동 생성하므로 별도 기재하지 않는다. `reason` 은 500 UTF-16 code unit 이내의 한 줄 요약으로 쓴다 — 길이를 넘기거나 제어문자를 담거나 heading 또는 fence 로 시작하는 줄을 넣으면 `update_stability` 가 `USAGE` 로 거부한다. REQ-X 의 status 가 이미 `verified` 이면 이 호출은 `MUTATION_DENIED` 로 거부되므로, 그때는 demote 를 시도하지 않고 3단계의 `conflicts_with` trace link 만 남긴 뒤 6단계 보고에서 "verified REQ 와 충돌하여 보류 불가" 를 사용자에게 함께 보고한다
5. **Final `validate_spec`** — Markdown sync 완료 후 호출
6. **사용자에게 충돌 보고** — `--qna` 미사용 시에도 conflict 발견은 사용자 결정 필요. §6.4 boundary 게이트와 동시 발동 시 §0.G5 적용

#### update

기존 요구를 고치는 update 는 두 갈래다. 정본은 SRS-MD §11.4-3(같은 요구의 문장을 고쳐도 ID 를 유지한다)과 도구의 verified 수정 안내(내리기 → 수정 → Change Note → 재승격)다.

**(1) 제자리 수정 (기본)** — 같은 요구의 문장·AC 를 고칠 때 (SRS-MD §11.4-3)

1. `get_requirement { id: REQ-X }`
2. REQ-X 가 `verified` 면 먼저 `update_status { id: REQ-X, status: "implemented", reason: "{delta}" }` 로 내린다 — 도구는 verified 요구의 세부 편집을 거절한다. `implemented` 이하인 요구는 상태를 바꾸지 않는다.
3. `edit_requirement_fields`(statement 등) · `edit_acceptance_criterion`(기존 AC 문장) · `append_acceptance_criterion`(새 AC) 로 제자리에서 고친다. ID 는 바꾸지 않는다. 체크된 AC 를 `edit_acceptance_criterion` 로 고치면 체크가 남으므로(SRS-W086), 기존 증거가 새 문장을 덮지 않으면 체크를 풀고 증거를 더한다(SRS-MD §21.3-6).
4. `add_change_note { id: REQ-X, change: "{delta}", reason: "{근거}" }`
5. 상태는 내린 `implemented` 로 두고, 재승격은 리뷰 홉 `--close-reqs` 가 한다.
6. 고칠 코드 지점의 Code trace 는 new-feature 와 같이 `add_trace_link` 의 `notes` 에 `trace_intent=<값>` 으로 단다 — 이 갈래는 §0.G3 의 상한 밖이다.
7. **Markdown sync** (§9.4) → **Final `validate_spec`**

**(2) 대체 (쪼개기·다른 요구로 바꾸기)** — 요구를 둘로 쪼개거나 다른 요구로 바꿀 때만 새 ID 를 만든다 (SRS-MD §11.4-4)

1. `get_requirement { id: REQ-X }`
2. `add_requirement` — new REQ
   - `status: "planned"`
   - `tags: ["supersedes:REQ-X", "feasibility:{level}"]`
   - `rationale: "Supersedes REQ-X: {delta}"`
   - **`acceptanceCriteria` 정책**: 원본 REQ-X 의 AC를 재진술 + 신규 AC 추가 (참조 형식 금지). `check_acceptance_criteria` 가 REQ별 독립 AC를 요구하므로 ID-참조는 검증 불가
3. `add_trace_link { id: NEW-ID, type: "Requirement", reference: "REQ-X", relation: "supersedes", notes: "{delta}; re_stated_from: REQ-X#AC1, REQ-X#AC2" }`
4. `update_status { id: REQ-X, status: "discarded" }` — Change Notes에 NEW-ID 참조 (한 번 쓴 ID 는 다시 쓰지 않는다, SRS-MD §11.4-2). status 만 변경, `stability` 불변. REQ-X 가 verified·stable·frozen 이거나 증거가 있는 implemented 면 이 호출은 `confirmDiscardVerified: true` 없이 `MUTATION_DENIED` 로 거절된다 — 그 인자를 준다. 2~4단계 대신 `supersede_requirement` 한 번으로 후속 요구를 만들고 기존 요구를 `discarded` 로 바꿀 수도 있다(그때는 2~4단계를 따로 부르지 않는다)
5. `add_trace_link { id: NEW-ID, type: "Code", reference: "{path:line}", relation: "implements", notes: "trace_intent=verifies|addition_site" }` — `add_trace_link` 에는 `trace_intent` 인자가 없다. 스키마가 받는 것은 `id` · `type` · `reference` · `relation` · `notes` · `dryRun` · `ignoreLock` 이며, 이 일곱에 없는 인자는 조용히 버려진다. intent 는 `notes` 안에 `trace_intent=<값>` 으로 적는다.
6. **Markdown sync** (§9.4)
7. **Final `validate_spec`** — Markdown sync 완료 후 재호출

#### new-feature

1. `add_requirement` — type / scope / target / title / requirement / acceptanceCriteria / trace=[Code, `notes` 에 `trace_intent=<값>`] / status=planned / priority / tags=[feasibility:{level}]
   - **이슈 진입 한정 의무** — `kiwi-pipeline` §2.7 또는 `kiwi-orchestrator` 의 intake-issue 분기에서 출발한 요구는 이슈 링크를 등록 호출에 함께 싣는다. 이슈 없이 시작한 요구에는 그것을 요구하지 않는다 — 이슈 진입 경로에서만 의무다.

     ```
     githubIssue: "https://github.com/{owner}/{repo}/issues/{N}"
     ```

     CLI 는 `--github-issue` 로 같은 값을 준다. 값은 번호가 아니라 위 형식의 URL 이다 — SRS-MD 규칙 §12.3 의 `GitHub Issue` 행이 URL 을 요구하고, 그 형식을 벗어나면 `links check` 가 `SRS-W004` 를 낸다.
2. `add_trace_link` — 관련 REQ 의존성. `depends_on` 은 의존하는 요구 → 의존받는 요구로 적는다(기존 REQ 가 NEW-ID 에 기대면 기존 REQ → NEW-ID). `extends` 는 NEW-ID → 기존 REQ (§0.18)
   - cross-REQ AC 재진술 시 `notes: "{base}; re_stated_from: REQ-X#ACn"` provenance 필수
3. `validate_spec` — pre-check
4. **Markdown sync** (§9.4)
5. **Final `validate_spec`** — Markdown sync 완료 후 재호출

**AC cross-REQ claim 금지**: new-feature 가 `depends_on` 으로 다른 REQ를 참조할 때, 그 의존 REQ의 동작을 AC로 단정 금지. 필요 시 의존 REQ AC를 재진술 + `re_stated_from` 인라인 provenance.

#### new-scope

Phase 2.5에서 scope 파일 + 인덱스 등록 완료. 여기서는 `add_requirement` 실행 (new-feature와 동일).

### 9.4 Markdown 반영 (speckiwi 황금률)

§0.G1 결정표 적용. **speckiwi MCP mutation 호출 = Markdown line-patch 1회. 추가 `apply_patch` manual edit 사용 금지.**

speckiwi 보장 사항:
- `add_requirement` → §4 Requirements 신규 블록 자동 삽입 (`renderRequirementBlock` 결정적 출력)
- `update_status` → Status metadata row 단일 `replaceLine`
- `update_stability` → Stability metadata row 단일 `replaceLine` (+ `draft` 시 §30.2 `[DRAFT]` heading 마커, `reason` 지정 시 §7 Change Notes row 자동 추가)
- `add_trace_link` → Trace Links 테이블 row insert
- `add_completed_work` → `00.index.md` Completed Work Log + Change Notes 자동 row 추가
- 모든 호출은 `apply-patch.ts` SHA256 snapshot stale-check + tmp+rename atomic write

작성자 high-reasoning 서브에이전트 책임:
1. 분류 결과에 따른 §9.2 mutation 시퀀스 호출
2. 시퀀스 종료 후 `validate_spec` 1회 호출 → PASS 확인
3. mutation 도구 외 어떤 방법으로도 `docs/spec/*.srs.md` 파일 수정 금지

**§6.4 게이트 통과 후 §2 Scope Boundaries 변경**: 현재 mutation API 미제공. 사용자 prose 영역으로 간주하여 `apply_patch` manual edit 가능 (§0.G1 예외). 변경 후 `validate_spec` 필수.

### 9.5 산출물

`srs_delta.json`:
```json
{
  "classification": "...",
  "mode": "live|dry-run",
  "mcp_calls": [
    { "tool": "add_requirement", "args": {...}, "result_id": "FR-TODO-004", "ok": true }
  ],
  "scope_doc_edits": [
    { "file": "docs/spec/01.todo-core.srs.md", "section": "§4 Requirements", "op": "append" }
  ],
  "validate_spec_result": { "ok": true, "diagnostics": [] },
  "change_notes_diff": "- 2026-05-13 update: FR-TODO-004 supersedes FR-TODO-001 ...",
  "oos_changes": { "removed": [], "added": [] },
  "added_ids": [],
  "demoted_ids": [],
  "discarded_ids": []
}
```

### 9.6 리서치 문서 기반 SRS 검증/개선 (A/B) 루프 (Phase 4.5)

`kiwi-srs` 는 하나 이상의 **리서치 문서**(연구 문서)를 명시적 `--research-doc <path>` **인자**(반복 지정 가능)로 받거나, 사용자 **프롬프트**에서 **참조**된 경로("docs/research/foo.md 리서치 문서를 사용" 형태)로 해석하여 루프 진입 전에 확보한다. 확보한 리서치 문서는 프로세스 A 로 투입된다. 리서치 문서가 주어지면 kiwi-srs 는 단발 Phase 4→7 패스 대신 아래 A/B 검증/개선 루프를 돈다.

이 루프는 두 개의 독립 서브에이전트 — **프로세스 A**(검증)와 **프로세스 B**(적용) — 가 번갈아 도는 A/B 구조다.

**프로세스 A — 검증.** 프로세스 A 는 리서치 문서를 이미 작성된 SRS 와 대조하여 다음을 보고한다: (i) 리서치에는 있으나 SRS 에 **누락된 요구**사항, (ii) **잘못 작성**된(요구 의도와 어긋나게 기술된) 부정확 요구사항, (iii) 각 요구사항의 현재 아키텍처상 **구현 가능성**(feasibility) — feasibility-policy-schema-v1 의 인라인 feasibility 휴리스틱을 재사용한다(새 dual-mode 인터페이스 없음). 또한 프로세스 A 는 제안된 SRS 변경이 **기존 제품 기능**을 **회귀**(손상)시키는지 플래그한다. 프로세스 A 는 **개선사항 문서**를 run-scoped **임시 디렉터리**(실행 단위 임시 경로, run-id 로 키된 OS temp 경로)에 기록한다. 프로세스 A 가 **kept 개선사항이 없으면** 루프를 **종료**한다 — 개선사항은 증거(도구 진단·실패한 검사·서로 모순되는 두 문장의 인용)가 붙을 때만 keep 하고, 증거 없는 개선사항은 drop 하여 종료를 막지 않고 보고만 한다. 리서치 문서는 미검증 작업 노트(`FR-FLOW-137`)이므로, 어떤 finding 도 0 이 될 때까지 도는 종료 조건은 아무도 세우지 않은 기준으로 수렴하는 것이며 실제로는 언제나 발산 가드까지 돈다.

**리서치에만 있는 요구는 근거가 없다.** 프로세스 A 가 "리서치에는 있으나 SRS 에 없다"고 보고한 요구도 PRD 항목 인용이나 `fills:` 가 없으면 핵심 규칙 블록의 (b) 로 drop 한다. kiwi-srs 가 만든 리서치 문서(SKILL.md §5.1)는 근거가 되지 못하고, 사용자가 넘긴 문서는 `kiwi-prd` 가 그 경로와 sha256 을 `U` 블록에 적은 뒤에만 PRD 항목의 출처가 된다.

**리서치 문서는 고치지 않는다.** 프로세스 A 는 리서치 문서를 **입력으로 읽을 뿐**이며, 대조에서 나온 지적을 그 문서에 반영하지 않는다 — 반영은 SRS 쪽에만 한다.

리서치 문서는 **미검증 작업 노트**다(`FR-FLOW-137`). 루프가 그것을 다듬으면 문장이 매끄러워질 뿐인데 읽는 사람에게는 **검증된 것처럼** 보이게 되고, 다음 사람이 그것을 사실로 딛고 선다.

**프로세스 B — 적용.** 프로세스 B 는 개선사항 문서를 읽어 개선 내용을 Phase 4 speckiwi MCP mutation 시퀀스(§9.2)로 SRS 에 **반영/적용**한 뒤, 재검증을 위해 **제어권을 프로세스 A 로 반환**한다.

**발산 가드(divergence guard).** A/B 루프는 최대 반복(maximum-iteration) 발산 가드로 상한을 둔다: **5 (기본) / 8 (--max)** 회 반복에서 멈춘다. 상한 도달 시 루프를 중단하고 잔여 개선사항을 사용자 결정용으로 보고한다.

**검증 팬아웃(fan-out).**
- 기본(비-max): 프로세스 A 는 리서치 문서 수와 무관하게 검증 서브에이전트 **1개**를 돌리며, 그 서브에이전트 하나가 모든 리서치 문서를 SRS 와 대조한다(FR-FLOW-180). 기본 모드는 라운드마다 이 검증 서브에이전트 하나만 띄운다.
- `--max`, 단일 문서 기준: 프로세스 A 는 그 단일 문서에 대해 검증 **서브에이전트 3개**(3 verification subagents)를 교차 검증에 투입한다.
- 다중 리서치 문서, `--max`: 프로세스 A 는 문서 수와 무관하게 검증 서브에이전트 **3개**를 투입하고 문서 전체를 그 셋에 나눈다 — **문서 수로 곱하지 않는다**. 미검증 노트마다 교차검증을 사는 것은 권위 없는 입력에 비용을 곱하는 것이다.

---

## 10. Phase 5 — Verification

### 10.1 평가자 입력 (§0.2 격리)

**허용 — 평가자가 보는 사실 입력**:
- 원본 `REQ_TEXT`/`REQ_PATH` 내용
- PRD 경로(`REQ_PATH` 또는 `PRD_PATH`) — 요약하지 않고 경로로 넘긴다. 평가자는 파일을 직접 읽고 핵심 규칙 블록의 판정을 `prd_items[]` · `srs_items[]` 에 적는다
- `intent.json.summary` + `intent.json.ambiguities` 만
- `existing_srs_context.json.candidate_matches[]`
- `classification.json.classification` (라벨만) + `affected_existing_reqs[]`
- `feasibility.json.implementability` + `product_fit` + `code_evidence[]`
- 새로 작성된 SRS Markdown 전체
- `list_requirements { scope, target }` 현재 상태
- `srs_delta.json.scope_doc_edits[]` + `srs_delta.json.mcp_calls[*].{tool, args.id, args.reference, result_id, ok}` (axis 10 검출용 메타데이터)
- 직전 `eval_iter{N-1}.json` (있을 때, escalation 판정용)

**금지 — 평가자에게 다음 필드 strip**:
- `srs_delta.json.mcp_calls[*].args.rationale` (작성자 정당화)
- `classification.json.rationale` (분류 정당화)
- `feasibility.json.rationale` (구현 가능성 정당화)
- Phase 4 작성자의 내부 모놀로그/메모

### 10.2 검증 축 (10개)

각 평가자가 독립 검토:

1. **Classification correctness** — 4-way 라벨 적합?
2. **Conflict integrity** — conflict 시 상대 REQ-ID 명시 + status 갱신?
3. **Trace link validity** — 코드 path:line 실존?
4. **AC verifiability** — AC 코드/테스트 검증 가능? `[NON-TEST]` 표식 AC 는 표식 사유가 이 저장소의 자동 시험으로 재현할 수 없는 확인(실제 외부 서비스, 사람의 눈)인지 검토한다 — 테스트로 할 수 있는 확인이면 표식이 틀린 것이다. 다른 시스템의 동작이나 한계·범위 진술은 AC 로 쓰지 않는다 — 다른 시스템의 동작은 그 시스템의 요구로 옮기고, 한계·범위 진술은 Rationale·Implementation Notes·Out of Scope 에 둔다.
5. **Scope fit** — 할당 scope 적합? cross-scope 누수 없음?
6. **Incremental delta consistency** — update 시 제자리 수정은 Change Note, 대체는 supersede 명시? 용어 일관성?
7. **Feasibility grounding** — 구현 가능성/제품 적합성 코드 증거 뒷받침?
8. **MCP call completeness + SRS-MD compliance** — 필수 MCP 호출 완료? §10-11 준수?
9. **Requirement internal coherence** — 작성된 신규/갱신 REQ 자체의 내부 일관성 검증:
   - (a) **모호 어휘**: "빠르게", "적절한", "사용자 친화적", "fast", "appropriate", "user-friendly" 같이 측정 불가 형용사·부사가 statement 또는 AC에 있는가?
   - (b) **statement ↔ AC 모순**: REQ 본문 단언과 AC 항목이 충돌? (예: "삭제할 수 없다" + "AC: DELETE 호출 시 204 반환")
   - (c) **AC 간 모순**: AC #N과 AC #M이 동시 만족 불가? (예: #1 "빈 title 거부" + #2 "title 없으면 자동 채움")
   - (d) **타입/제약 자가 모순**: `type=functional` 인데 statement가 "성능"만 기술, `priority=critical` 인데 rationale 이 "nice-to-have"
   - (e) **trace ↔ statement 모순**: trace 가 가리키는 코드 동작이 statement 와 정반대 (코드 1초 timeout, statement 무한 대기)

   판정 (keep / drop):
   - (b)/(c)/(e) → 서로 모순되는 두 문장(또는 trace 가 가리키는 코드 줄과 statement)을 인용하면 **keep**, 인용하지 못하면 drop
   - (a)/(d) → **drop** (사유와 함께 보고) — 단 statement 나 AC 의 `{{OQ-N}}` 자리표시가 §6 에 없거나, §6 의 `[NEEDS-USER]` OQ 를 아무 요구도 가리키지 않으면 그 대조가 실패한 검사이므로 **keep**

10. **Golden rule violation (§0.G1)** — speckiwi MCP mutation 호출 후 동일 SRS 파일에 `apply_patch` manual edit 사용 흔적 검출. `srs_delta.json.scope_doc_edits` 또는 운영 로그에서 mutation 직후 동일 path `apply_patch` manual edit = **keep** (mutation 로그와 git diff 대조가 증거). 예외: §0.G1 표의 허용 행만.

### 10.3 출력 스키마

```json
{
  "evaluator": "verify-pass-1|verify-pass-2",
  "iter": N,
  "findings": [
    {
      "id": "{axis}-{iter}-{seq}",
      "finding_hash": "sha1(f\"{req_id or '_'}|{axis}|{evidence_path or '_'}\")",
      "disposition": "keep|drop",
      "evidence": { "kind": "tool-diagnostic|failing-check|contradicting-quotes|none", "detail": "명령과 출력 | 검사 결과 | file:line 두 인용" },
      "axis": "classification|conflict|trace|ac|scope|delta|feasibility|mcp_srsmd|internal_coherence|golden_rule",
      "req_id": "FR-TODO-004 | null",
      "evidence_path": "src/...:L45-67 | null",
      "description": "...",
      "suggested_action": "fix_via_mcp|reclassify|discard|escalate"
    }
  ],
  "prd_items": [
    { "id": "PRD-1", "kind": "intent|user|goal|in-scope|exclusion|proposal", "verdict": "accepted|fail|respected|violated|other-wave|not-applicable|resolved", "refs": ["FR-X-001#AC-2"], "note": "..." }
  ],
  "srs_items": [
    { "id": "FR-X-001 | FR-X-001#AC-2", "verdict": "grounded|fills|drop|residual", "basis": "PRD-4 | fills: PRD-4 / hole / for AC-2, ...", "note": "..." }
  ],
  "summary": { "kept": N, "dropped": N }
}
```

메인이 병합 (동일 `finding_hash` 는 하나로 합치고 증거가 붙은 쪽을 keep, OR 합집합).

### 10.4 토폴로지

평가·검증은 **단일 검증 서브에이전트**가 수행하며 기본적으로 **현재 세션 모델(current session model)**을 상속한다. `--model <name>` (또는 사용자가 지명한 모델) 로 이 검증 서브에이전트의 모델을 override 한다.

| 모드 | 검증 서브에이전트 | 모델 |
|---|---|---|
| Normal | 단일 검증 서브에이전트 × 1 | 현재 세션 모델 (`--model` override) |
| --max | 단일 검증 서브에이전트 + 독립 2차 검증 패스 | 현재 세션 모델 (`--model` override) |

---

## 11. Phase 6 — Pass/fail gate + loop

### 11.1 keep / drop

finding 은 증거가 붙을 때만 keep 한다(핵심 규칙 블록 **종료**). 심각도 라벨은 쓰지 않는다.

| 처분 | 증거 | 예 |
|---|---|---|
| **keep** | 도구 진단 — `validate_spec` · `links check` 가 이번 변경으로 새로 낸 진단, 그리고 이번 실행이 추가하거나 바꾼 요구에 남은 FR-PARSE-045 경고(이미 있던 것도, 핵심 규칙 블록 FR-FLOW-208) | REQ-ID 중복, trace path 비존재 |
| **keep** | 실패한 검사 — 입력만 있으면 답이 하나로 정해지는 대조 | 필수 MCP 호출 누락(`srs_delta.json` ↔ §9.2), 황금률 위반(axis 10), conflict 인데 `conflicts_with` 없음, 제자리 수정 update 인데 Change Note 없음, 대체 update 인데 `supersedes` 없음, `{{OQ-N}}` ↔ §6 불일치 |
| **keep** | 서로 모순되는 두 문장의 인용 | 신규 REQ ↔ verified/stable REQ 모순, REQ 내부 모순(axis 9 b/c/e) |
| **drop** | 증거 없음 — 사유와 함께 보고만 한다 | 분류 rationale 약함, 모호 어휘, 제목·tag·Change Notes 형식, wording |

### 11.2 종료 조건

#### Normal
- PRD 판정 통과(핵심 규칙 블록) AND kept finding = 0 → 통과 (즉시 Phase 7)
- 미충족 → Phase 4 재spawn (개선 agent로 라우팅)
- 최대 **5회**
- 루프의 통과 조건(통과 라운드 1회, etc 단일 워커 프로필은 3회 연속 통과)을 채우기 전에 라운드 상한(`--mini`·`--loops N` 이 정한 상한 포함)에 닿으면 통과가 아니다 — `TASK_DONE` 으로 끝내지 않고 `NEEDS_USER` 로 끝나며, 아직 fail 인 PRD 항목과 아직 열린 kept finding 을 모두 이름으로 완료 보고에 적는다 — `--auto` 에서도 그렇게 끝나며 결정 위원회가 정하지 않는다(critical gate `prd-cap-unpassed-user-decision`, 핵심 규칙 블록). Max 도 같다.
- 진동: 같은 `finding_hash` 의 kept finding 이 3회 연속 → 사용자 에스컬레이션
- drop 한 finding 은 사유와 함께 보고만, 블록 안 함

#### Max
- 통과 조건은 Normal 과 같다 — `--max` 는 독립 2차 검증 패스로 검증 강도만 올리고 연속 통과를 요구하지 않는다.
- 최대 **15회**
- 진동: 같은 `finding_hash` 의 kept finding 이 2회 연속 → 사용자 에스컬레이션

### 11.3 개선 라우팅 (Improvement agent, high-reasoning)

kept finding 만 고친다 — drop 한 finding 은 고치지 않는다. 처리:

- **classification 축**: 메인이 Phase 2 복귀 결정. 사용자 확인.
- **trace/ac/scope/delta/feasibility/mcp_srsmd**: 개선 agent가 §9 MCP 보강
  - 누락 trace → `add_trace_link`
  - 누락 evidence → `add_verification_evidence`
  - AC 추가/검증 → `check_acceptance_criteria`
  - status 변경 → `update_status`
  - statement 변경 필요 → §9.2 update 의 제자리 수정 갈래(verified 면 `implemented` 로 내리고 `edit_requirement_fields` + Change Note). 쪼개기·대체일 때만 신규 `add_requirement` + 기존 `update_status(discarded)` (SRS-MD §11.4-3·§11.4-4)
- **golden_rule 축**: 작성자 재spawn, mutation only 강제
- **PRD 판정 (b) drop**: 개선 단계가 drop 된 요구·AC 를 SRS 에서 제거한다 — 이번 실행이 추가한 요구는 `update_status(discarded)` 로, 이번 실행이 더한 AC 는 그 AC 를 뺀 목록의 `replace_acceptance_criteria` 로 지우고, 이번 실행이 바꾼 기존 AC 와 제자리 수정으로 바꾼 기존 요구의 필드는 바꾸기 전 문장으로 되돌린다 — 기존 요구는 폐기하지 않는다.

산출물: `improvement_iter{N}.json`.

### 11.4 사실 위조 거절 (§0.9)

존재하지 않는 코드/함수 등록 요구 → 거절 + `rejected_findings.log`.

---

## 12. Phase 7 — Finalize

### 12.1 검증

1. `validate_spec` — 전체 SRS 구조
2. `summarize_target { target: TARGET }` — 최종 상태 요약

### 12.1.4 로드맵 항목 연결 (FR-FLOW-225)

`ROADMAP_ITEM` 이 있고 이 run 이 §3.1 의 6 으로 새 target 을 등록했으면, run 끝에서 `get_roadmap_item` 으로 그 항목의 `targets` 를 읽고 그 목록에 새 target 을 더한 목록을 `targets` 로 `update_roadmap_item` 을 한 번 부른다. 사유(`reason`)는 `kiwi-srs run {run-id}: target {TARGET} 등록` 이다. 새 target 을 등록하지 않은 run 은 로드맵 도구를 부르지 않는다.

### 12.1.5 Pipeline event emit (의무)

`../../_shared/kiwi/pipeline-event.md` v1.0.0 의 §2 schema 와 §5 emit 패턴을 따라 MCP `workflow_pipeline_emit` 또는 CLI `speckiwi workflow pipeline-emit --json` 으로 정확히 1개 이벤트를 기록. 멱등성: 동일 `run_id` 의 이벤트가 이미 존재하면 skip.

공식 workflow tools 가 모두 실패한 degraded mode 에서만 raw `./kiwi/pipeline.jsonl` append 를 허용한다. 이때 사용자 보고와 event notes 에 capturing tool diagnostics, affected artifact paths, active target, follow-up requirement or candidate ID 를 반드시 포함한다.

- `skill`: `"kiwi-srs"`
- `status`: 정상 종료 = `TASK_DONE`; 사용자 결정 보류로 종료 = `NEEDS_USER`(PRD 판정 residual 이 남은 경우 포함); 루프의 통과 조건(통과 라운드 1회, etc 단일 워커 프로필은 3회 연속 통과)을 채우기 전에 라운드 상한에 닿아 종료 = `NEEDS_USER`(§11.2, `TASK_DONE` 아님, `--auto` 에서도 critical gate `prd-cap-unpassed-user-decision`); 실패 = `FAILED`; dry-run = `DRY_RUN`
- `next_hint`: 분류 결과 + 신규 REQ stability 기준 — 보통 `"kiwi-srs-feasibility"`. conflict/draft 잔존 시 `null` (사용자 결정 우선)
- `req_ids`: 본 호출에서 신규/갱신한 REQ-ID 배열
- `artifacts.spec_files`: 갱신된 SRS Markdown 경로
- `artifacts.analysis_dir`: `docs/analysis/kiwi-srs-{run-id}/`

emit 실패는 best-effort — 본 작업 (SRS 갱신·사용자 보고) 의 성공 보고는 별도로 출력.

### 12.2 사용자 보고 (대화 메시지, 파일 아님)

```markdown
## kiwi-srs 완료 보고

- run-id: {YYYY-MM-DD}.{slug}.{req-slug}
- target: {TARGET}
- 분류: {classification}
- 신규 REQ-ID: {NEW-ID}
- 영향 받은 기존 REQ: [{ id, status_before, status_after }, ...]
- Feasibility: {implementability} / {product_fit}
- 평가 루프: {N} iter
- finding: kept {n} / drop {n}(사유 목록)
- PRD: {path} (`Status` 행 값 그대로) — (a) fail {n} / drop {n}(사유 목록) / residual {n}(목록) / 모순 해소 {n}(`contradiction resolved:` proposal 목록)
- validate_spec: PASS / FAIL

### MCP 호출 로그
(srs_delta.json 요약)

### Unresolved user_required OQs (승급 차단 항목)
| OQ ID | Linked REQ | 질문 | 차단 status |
|---|---|---|---|
| OQ-1 | FR-TODO-004 | priority 기본값? | planned → in_progress 차단 |
...

(이 표가 비어 있어야만 `planned → in_progress` 승급 가능)

### 다음 단계
{next_steps}
```

`{next_steps}` 는 §12.3 결정표로 분류·상태에서 *도출*. 정적 텍스트 하드코딩 금지.

### 12.3 다음 단계 결정표

본 표는 §12.2 사용자 보고의 `{next_steps}` 섹션 생성 규칙. 작성자(high-reasoning, Phase 4)는 분류 결과 + 신규/영향 REQ 의 현재 status/stability 를 입력으로 본 표를 순회하며 해당하는 모든 권고를 출력. 표가 도출하지 않은 권고는 추가하지 않음 (pipeline SSOT 와의 정합 보장).

**우선순위**: A → B → C → D 순으로 평가, 매칭되는 모든 항목 누적. 자동 chain 호출은 금지 — 본 섹션은 *권고* 만, 사용자 결정 후 별도 호출.

| 우선 | IF (조건) | THEN (권고) | 근거 |
|---|---|---|---|
| A | kept finding > 0, PRD 판정 (a) fail > 0 또는 `validate_spec: FAIL` | "수렴 미달 — 평가 loop 재개 또는 사용자 결정 후 재실행 필요" | §11.2 수렴 기준 |
| A | Unresolved user_required OQ ≥ 1 | "{N}건 OQ 미해결로 `planned → in_progress` 차단. OQ 표 참조 후 답변 제공" | §0.G3 trace 보호 |
| A | §0.G2 외부 모듈 감지 + 사용자 미결정 | "외부 모듈 변경 신호 감지. 작업장 분리 또는 cwd 한정 결정 필요" | §0.G2 |
| B | 분류 = `conflict` 이면서 기존 REQ {X} 의 status ≠ `verified` | "기존 REQ {X} 는 `draft` 로 demote 됨. 폐기/재작성/수동 stable 복원 중 결정 필요" | §9.2 conflict |
| B | 분류 = `conflict` 이면서 기존 REQ {X} 의 status = `verified` | "기존 REQ {X} 는 verified 라 `draft` demote 를 시도하지 않았음 (`update_stability` 가 `MUTATION_DENIED` 로 거부하는 조합). `conflicts_with` trace link 만 등록됨 — 폐기/재작성 결정 필요" | §9.2 conflict |
| B | 분류 = `update` 이면서 영향 REQ status = discarded | "기존 REQ {X} discarded. NEW-ID 가 SoT — 의존 REQ trace 갱신 검토" | §9.2 update |
| B | 분류 = `new-scope` | "신규 scope `{S}` 진입. `set_active_target` 또는 scope 인덱스 갱신 검토" | §7 Scope gate |
| C | 이번 실행이 만든 신규 REQ 중 `addition_site` trace 잔존 | "{N}건 REQ 가 구현 증거 부재로 `planned` 상한. 코드 추가 후 evidence 등록 → `update_status` 가능" | §0.14 trace cap |
| C | 신규 REQ 의 `feasibility.implementability ∈ {high, very-high, infeasible}` OR blocker 모호 | "구현 가능성 모호 — `$kiwi-srs-feasibility` (target 전수 평가) 또는 `$kiwi-srs-research --req-id {NEW-ID}` (블로커 심화)" | pipeline §4.1 |
| C | 신규 REQ 의 `stability = draft` (초기) | "stability 라이프사이클 진행은 `$kiwi-srs-feasibility` 책임. draft → evolving 승급 평가 권장" | pipeline §3.2 |
| D | 위 권고 모두 부재 + 신규 REQ status = `planned` + addition_site 없음 | "AC + trace 검토 후 `update_status(in_progress\|implemented)` 진행 가능. 구현은 `kiwi-srs` → `$kiwi-pm --req-filter <신규 REQ-ID>` (stability ≥ evolving 시)" | pipeline §4.2 |
| D | (최종 catch-all, 다른 항목 매칭 시 생략) | "SRS 갱신 완료. 후속 행동 없음 — 다음 요구사항 대기" | — |

각 권고는 1줄로 출력. 중복 제거 후 ≤6개 권장. 사용자 가독성을 위해 우선순위 A 항목은 ⚠️ 마커 부착.

---

## 13. MCP availability and remediation

Normal target-scoped SRS reads, mutations, status/stability changes, evidence,
trace links, and completed-work logging require `speckiwi mcp`. CLI commands may
diagnose installation/version/configuration or help the user restore MCP, but
they are not normal fallback mutation paths.

kiwi-srs 가 하는 mutation 가운데 미등록 target 등록만이 이 원칙의 **예외**다(MCP 도구가 없는 target 이름 바꾸기 `speckiwi rename-target` 와 target 상태 설정 `speckiwi set-target-status` 는 루트 지침이 CLI 로 허용하지만, 사용자가 정하는 일이라 kiwi-srs 는 하지 않는다) — MCP 를 쓸 수 없는 degraded 상태에서 `speckiwi set-active-target <t> --create` 로 Target Map 등록을 복구할 수 있다 (SKILL.md "MCP / CLI fallback — target 등록", §3.1 진입 조건). 이 예외는 target 등록 한 가지에만 적용되며, 다른 어떤 SRS mutation 도 CLI 로 대체하지 않는다. 오케스트레이터 run 밖의 워크트리 한 경우는 예외다(루트 지침 Per-call workspace root 4번 항목).

| 작업 | MCP | CLI (원칙: 진단 전용) |
|---|---|---|
| Active target | `get_active_target` | 설치/버전/설정 확인만 |
| Target 활성화 | `set_active_target` (미등록이면 `create`) | `speckiwi set-active-target <t> --create` (미등록 target 등록 한정 예외) |
| REQ 조회 | `get_requirement` | 설치/버전/설정 확인만 |
| REQ 추가 | `add_requirement` | 설치/버전/설정 확인만 |
| Status 변경 | `update_status` | 설치/버전/설정 확인만 |
| Stability 변경 | `update_stability` | 설치/버전/설정 확인만 |
| Trace 추가 | `add_trace_link` | 설치/버전/설정 확인만 |
| Evidence | `add_verification_evidence` | 설치/버전/설정 확인만 |
| AC 체크 | `check_acceptance_criteria` | 설치/버전/설정 확인만 |
| 검증 | `validate_spec` | 설치/버전/설정 확인만 |
| 요약 | `summarize_target` | 설치/버전/설정 확인만 |
| 목록 | `list_requirements` | 설치/버전/설정 확인만 |

---

## 14. 수렴 기준 (Phase 7 객관 메트릭)

§0.1 위배 아님 — MCP 객관 출력 + 결정적 메트릭만.

- `validate_spec` PASS
- Normal: 루프 ≤ 5 iter; Max: ≤ 15 iter
- 종료: PRD 판정 통과 ∧ kept finding = 0 (Normal·Max 공통)
- update 분류 중 대체(쪼개기·다른 요구로 바꾸기) 갈래는 discarded REQ에 NEW-ID 참조 명시, 제자리 수정 갈래는 Change Note 명시
- 신규 REQ trace path 실존 확인

---

## 15. 주의사항

- 신규 REQ 기본 status = `planned`, 기본 stability = `draft`. 사용자 검토 후 `update_stability` 로 `evolving` 승급, 착수 시 `update_status` 로 `in_progress`/`implemented` 승격
- conflict 시 자동 discard 금지 — `draft` demote + 사용자 결정
- update 는 기존 REQ 를 제자리에서 고치고 ID 를 유지한다(SRS-MD §11.4-3). 쪼개기·대체일 때만 기존 REQ 를 `discarded` 로 둔다(SRS-MD §11.4-4)
- Phase 1 분석가 결론은 평가자에게 전달 금지 (§0.2)
- 잔존 모호성은 `kiwi-prd` 가 PRD 의 proposal 로 기록한 뒤 진행
- `/snoworca-*` 호출 절대 금지 (§0.8)
- 검증자 출력은 파일(`eval_iter{N}.json`)로 저장, 메인에는 summary count + kept finding 상위 3개만 로드 (컨텍스트 보호)
