---
name: kiwi-tdd
description: "tdd work-mode의 step 단위 TDD First 사이클(acceptance 줄 → red 테스트 → green 구현 → 회귀 → 후행 SRS 승격)을 오케스트레이션하는 스킬. Mode: tdd 확인(아니면 halt) → claim_step 선점 → intent.md `## Acceptance` 에 EARS acceptance 줄 기록 + step validate(--sds 면 SDS-MD Rules 기반 design.md 저작) → acceptance 줄을 실패 테스트로 번역(red) → 테스트 약화 없이 green → 회귀 → synthesize + promote_step_requirement(검증 증거 필수). 트리거 — kiwi tdd, tdd 모드, TDD First, tdd step, /kiwi-tdd. 옵션 — --sds (step SDS design.md — 사용자가 요청할 때만)."
---

# kiwi-tdd v0.1

tdd work-mode에서 step 하나를 **acceptance 선행 TDD First 사이클**로 완주시키는 오케스트레이션 스킬. `kiwi-step`(step-local 저작 규약)의 확장으로, acceptance 줄 기록(`--sds` 면 SDS design.md 저작)·red/green 규율·후행 SRS 승격까지를 한 흐름으로 묶는다.

근거 요구: FR-FLOW-037 · FR-FLOW-196 (acceptance 계약 FR-PARSE-042, SDS 표준 FR-FLOW-036, 게이트 IR-CLI-072 / FR-NODE-072 / FR-NODE-074, 합성 FR-NODE-073).

## 핵심 규칙 — 컴팩션 뒤에도 남는 PRD 판정 (FR-FLOW-204 AC-10 AC-12)

이 블록은 아래 본문보다 앞선다. 판정할 PRD 는 `PRD_PATH` 로 받은 PRD 이고, 없으면 입력이 가리키는 `docs/prd/` 의 PRD 다. 둘 다 없으면 Phase 2 보다 먼저 `kiwi-prd` 를 불러 입력(작업 개요·연구 문서·이슈)을 `U-1` 의 원천으로 PRD 를 만들고 그 PRD 로 판정한다 — PRD 없이 acceptance 줄을 쓰는 경로는 없다. `--auto` 는 `kiwi-prd` 에 그대로 넘긴다. `Status` 행이 승인 값이 아닌 PRD 로는 판정하지 않고 `NEEDS_USER` 로 끝난다 — `--auto` 에서도 그렇게 끝나며 결정 위원회가 정하지 않는다(critical gate `prd-unapproved-user-decision`). 예외는 `kiwi-prd` 가 `--auto` 로 만든 PRD(`Status` 행이 `unapproved` 이고 승인 행에 `--auto` 가 적힌 PRD) 하나이며, 그 PRD 로 판정했으면 완료 보고에 `Status` 행 값을 그대로 싣는다.

Phase 2 에서 쓴 acceptance 줄은 Phase 3 에서 테스트로 옮기기 전에 그 PRD 로 판정한다. 줄마다 근거를 intent.md 의 설명 문단에 `AC-<n> ← PRD-<m>` 또는 `AC-<n> fills: PRD-<m> / <hole|contradiction|defect> / <reason>` 으로 적는다. (a) `intent` · `goal` · `in-scope` 항목을 근거로 인용한 줄이 없거나 그 항목과 반대로 말하는 줄이 있으면 fail 이고, 줄을 고쳐 다시 판정해 통과하기 전에는 Phase 3 으로 가지 않는다. `State` 가 `rejected` 인 항목은 이 fail 검사에서 빠진다. `Effect` 가 in-scope 인 확정 proposal 은 in-scope 항목처럼 이 fail 검사를 받는다. (b) 근거가 없거나 exclusion 항목에 걸리는 줄은 지우고 사유를 보고한다 — 필요하다는 주장이 메우는 구멍을 대지 못하면 지우지 않고 `NEEDS_USER` 로 멈춘다 — `--auto` 에서도 멈추며 결정 위원회가 정하지 않는다(critical gate `prd-residual-user-decision`). `State` 가 `rejected` 인 항목은 근거가 되지 못하므로, 거절된 항목만 인용한 줄도 지운다. `Effect` 가 exclusion 인 확정 proposal 은 exclusion 항목으로 작동하므로, 그 proposal 에 걸리는 줄도 지운다. (c) `fills:` 근거가 있는 줄만 메우기로 받아들이고, 항목 사이의 모순은 의도 항목에 맞는 쪽으로 직접 풀어 `kiwi-prd` 를 통해 PRD 에 `Reason` 이 `contradiction resolved:` 로 시작하는 proposal 로 기록한다 — 그 해소가 in-scope 항목을 없애거나 exclusion 을 좁혀도 그렇게 한다. 해소 proposal 은 확정되지 않은 채 `State` 를 바꾸지 않고, `State` 가 아니라 기록된 해소로서 효력을 가진다. 기록된 해소의 `Removes` 행에 적힌 in-scope 항목은 (a) 의 fail 로 세지 않고, exclusion 을 좁힌 해소가 허용한 줄은 그 exclusion 항목에 걸리지 않는 것으로 보고 (b) 로 지우지 않는다. PRD 는 `kiwi-prd` 만 고친다. 요청에 관한 질문(`NEEDS_USER` 로 멈춘 질문 포함)에 사용자가 답하면 그 답을 쓰기 전에 `kiwi-prd` 를 통해 PRD 의 다음 `U-<n>` 으로 원문 그대로 덧붙인다(FR-FLOW-204 AC-11) — 답이 더한 범위는 그래야 PRD 에 근거를 갖는다.

---

## 0. 공통 규약 (SSOT)

| 키 | 규칙 |
|---|---|
| §0.1 | **모드 확인 우선**. 시작 전 `speckiwi mode`로 현재 work-mode를 읽는다. `Mode: tdd`가 아니면 즉시 halt(중단)하고 사용자에게 `speckiwi mode tdd` 전환 또는 sdd 워크플로(kiwi-srs 계열)를 안내한다. |
| §0.2 | **claim 우선**. 어떤 산출물(intent.md · design.md 포함)도 작성하기 전에 `claim_step`(MCP 우선) 또는 CLI `speckiwi step claim`(fallback)으로 대상 step을 선점한다. MCP·CLI 둘 다 부재 시 즉시 halt. 호출자가 넘긴 버그 재현 테스트(§0.4 의 예외)는 claim 전에 다른 스킬이 쓴 것이라 이 step 의 산출물이 아니다. claim 뒤 §2.4 에서 채택한다. |
| §0.3 | **step 디렉터리 한정**. 모든 스펙 산출물은 `docs/spec/steps/<task>/` 아래에만 쓴다. body-scope SRS 파일(`docs/spec/*.srs.md`)은 절대 수정하지 않는다 — 승격은 오직 promote 도구로만. |
| §0.4 | **acceptance 계약 선행**. step 의 acceptance 계약이 생기기 전에는 테스트를 쓰지 않는다 — `step validate` 가 확인한 intent.md `## Acceptance`, 또는 `--sds` 면 design.md. 테스트만이 스펙이 되는 순간 reward-hacking에 노출된다. acceptance 줄이 없으면 `speckiwi step validate` 가 `STEP_ACCEPTANCE_MISSING` 오류로 막는다. **예외 하나**: 호출자(`kiwi-orchestrator` 의 R-STEP)가 넘긴 버그 재현 테스트는 acceptance 줄을 먼저 쓴 뒤 그 줄의 테스트로 채택한다(§2.4). 그 테스트는 보고된 증상에서 나왔고 acceptance 줄이 생긴 뒤에야 인용되므로, 테스트만이 스펙이 되지 않는다. |
| §0.5 | **테스트 불가침**. 테스트를 먼저 커밋하고, green 단계에서 테스트를 약화(weaken)·수정해 통과시키는 행위를 절대 금지한다. 계약 변경이 필요하면 고친 acceptance 줄(`--sds` 면 SDS supersede)로 돌아가 red부터 다시 간다. |
| §0.6 | **증거 없는 승격 금지**. `promote_step_requirement`는 Verification Evidence(검증 증거) 1건 이상을 가진 블록만 승격한다(FR-NODE-074가 tdd 모드에서 하드 거부). |
| §0.7 | **경계 준수(sdd redirect)**. 기존 body 요구(existing body REQ)의 수정과 대형(large)·아키텍처 변경은 본 스킬 범위 밖이다 — sdd 모드(SRS 선행 — `kiwi-srs` → `kiwi-pm` 사슬)로 리다이렉트한다. |
| §0.8 | **CLAUDE.md §6 시그니처 금지 / §7 변경 이력 금지**. |
| §0.9 | `--mini` / `--loops N` 수용 — `_shared/kiwi/loop-option.md` 관례. 본 스킬의 자체 검증-개선 루프는 red→green 반복뿐이므로 라운드 캡은 회귀 수정 반복에만 적용된다. |
| §0.10 | **코드 추적성은 후행(post-promote)·비차단**. 코드 Trace Links(`add_trace_link` Code anchor)·`@req` 태그는 Phase 6 promote가 body REQ ID를 확정한 **뒤에만** 복원한다 — Phase 2/4 부착은 금지한다. Code anchor가 **권위** traceability SSOT, `@req` breadcrumb는 **보조**이며 둘 다 **비차단**이다(누락·stale이 promote를 막지 않고 FR-NODE-074 EVIDENCE_REQUIRED 게이트와 **분리**). FR-FLOW-020 관례를 재사용하고, 태그 형식·면제는 kiwi-coder §0.17만 인용한다(운영 훅 수입 금지). |
| §0.11 | **`--auto` 옵션 SSOT**. 본 스킬은 `_shared/kiwi/auto-option.md` v1.0 을 따른다. 본 스킬의 `critical_gates[]` 는 §0.AG (아래) 참조 — 표를 선언했으므로 공용 안전 기본값(`auto-option.md` §1) 에 따른 `--auto` **비활성**은 더 이상 적용되지 않는다. |
| §0.12 | **step SDS 는 opt-in**. design.md 는 사용자가 `--sds` 를 주거나 말로 요청할 때만 쓴다 — opt-in 이 없으면 SDS 를 쓰지 않고 SDS 로 구현하지도 않는다. 기본 계약은 intent.md `## Acceptance` 다(§2.3). |
| §0.CC | **코드 주석 설정 (FR-FLOW-234)**. 코드를 쓰기 전에 MCP `get_work_mode` 의 `codeComments` 를 읽는다(MCP 가 없으면 CLI `speckiwi mode --json`, 값이 없으면 `on`). `off` 이면 `_shared/kiwi/code-comments.md` 를 따른다: 설명 주석은 쓰지 않고, `@req`·작업 이름 태그와 시험 줄의 AC 인용, 지시 주석은 그대로 쓴다. 설정은 사용자가 요청할 때만 바꾼다 |
| §0.CP | **코드 위치 (FR-FLOW-249)**. 코드를 쓰기 전과 쓴 뒤에 `_shared/kiwi/code-placement.md` 를 따른다: 쓰기 전에 새 책임마다 넣을 파일을 정해 보고에 적고, 쓴 뒤에 `speckiwi code-size check` 로 확인한다 |

### §0.AG — `--auto` critical_gates[] 선언

본 스킬의 `--auto` 활성 시 사용자 강제 HALT 게이트 (SSOT `auto-option.md` §5 인터페이스 준수). 아래 게이트는 `--auto` **무관 항상** 사용자 결정이 필요하며, 자동 결정 서브에이전트로 우회할 수 없다:

| gate_id | reason | 발생 위치 |
|---|---|---|
| `step-claim-write-skew` | `claim_step` 이 write-skew(동일 REQ 를 건드리는 다른 step 의 선점)로 거부 — 두 step 이 같은 요구를 저작하는 것을 자동 승인할 수 없다 | Phase 1 (§2.2) |
| `promote-evidence-required` | `promote_step_requirement` 가 검증 증거 0건으로 `EVIDENCE_REQUIRED` 거부 (§0.6) — 증거 없는 승격은 우회 대상이 아니라 채워야 할 결함이다 | Phase 6 (§2.7) |
| `step-completion-gate-blocked` | `update_step_state(merged)` 가 `COMPLETION_GATE_BLOCKED` 로 거부 (FR-NODE-078) — 비-clean 호환 엣지를 `acknowledged` 로 명시 승인하는 것은 비가역 판단이다 | Phase 7 (§2.8) |
| `test-sufficiency-gap` | 승격 직전 테스트 충분성 확인의 채우기 1회 뒤에도 인용 gap 이 남음 — gap 이 남은 요구는 승격하지 않는다 (`_shared/kiwi/test-sufficiency.md`) | Phase 6 — `promote_step_requirement` 직전 (§2.7) |
| `validate-spec-error` | `validate_spec` 가 error 급 진단을 하나라도 돌려줌 — 오류를 안은 요구 위에 증거와 승급을 쌓으면 그 통과가 무엇을 근거로 기록되었는지 되읽을 수 없다 | Phase 6 — `promote_step_requirement` 직전 |
| `prd-residual-user-decision` | Phase 3 이전 PRD 판정 (b) 에서 필요하다는 주장이 메우는 구멍을 대지 못한 acceptance 줄이 남음 — 지우지 않고 `NEEDS_USER` 로 멈추며 `--auto` 에서도 결정 위원회가 정하지 않는다 (FR-FLOW-205) | 핵심 규칙 블록 — Phase 3 이전 |
| `prd-unapproved-user-decision` | 판정할 PRD 의 `Status` 행이 승인 값이 아니고 `--auto` PRD(`Status` 행이 `unapproved` 이고 승인 행에 `--auto` 가 적힌 PRD)도 아님 — 판정하지 않고 `NEEDS_USER` 로 끝나며 `--auto` 에서도 결정 위원회가 정하지 않는다 (FR-FLOW-205) | 핵심 규칙 블록 — PRD 판정 이전 |

**이 게이트를 관측하는 자리**: 위 표에서 이 행의 세 번째 칸이 가리키는 홉에서 MCP `validate_spec` 을 실행한다 — MCP 가 없으면 CLI `speckiwi validate --json` 이다. error 급 진단이 하나라도 남아 있으면 그 홉을 진행하지 않고 `validate-spec-error` 로 중단하며, `--auto` 도 이 중단을 덮지 못한다. 실행하지 않은 채 통과로 기록하지 않는다.

표를 선언하기 전까지 본 스킬은 `auto-option.md` §1 의 **안전 기본값**에 따라 `--auto` 가 **비활성**이었다 — 실패가 아니라 조용한 무시였으므로, 무인 실행이 자기 게이트 앞에서 멈춰도 그것이 정지인지 정상 중단인지 구분되지 않았다. 아래 두 문단이 그 구분을 만든다.

**`--auto` 가 해결할 수 없는 것**: 위 게이트들. 선언 여부와 무관하게 항상 HALT 하며, 결정 위원회로 넘기지 않는다.

**`--auto` 가 해결할 수 있는 것**: `sds-architecture-decision-approval` — SDS 가 있는 run 에서만 발동한다(`--sds`). §2.3.1 체크리스트 5 의 Architecture Decisions 사용자 승인은 severity `business-decision` 이므로 `--auto` 에서 결정 위원회의 **자동 결정** 대상이다 (confidence < 0.7 이면 critical 로 격상). critical 로 선언하지 않는 이유: 실질 결정이 있는 모든 SDS 가 무인 실행에서 죽는 정지점이 되기 때문이다.

**나머지 두 상호작용 지점**은 올바르게 dispatch 된 실행에서는 발동하지 않으므로 표에 넣지 않는다 — Phase 0 모드 halt (§2.1) 는 mode ≠ `tdd` 일 때만, task 이름 질의 (§1.1) 는 `<task>` 가 없을 때만 발동하는데, 라우팅된 dispatch 는 둘 다 사전에 해소한다.

---

## 1. 입력 / 출력

### 1.1 입력

| 신호 | 의미 |
|---|---|
| task 이름 `<task>` | 작업 대상 step. 부재 시 사용자에게 질의. |
| 작업 개요 | 작업 설명(연구/의도). 무엇을 만들지는 이것이 아니라 PRD 가 정한다 — `PRD_PATH` 가 없으면 `kiwi-prd` 가 이것을 `U-1` 로 PRD 를 만든다(핵심 규칙). intent.md 는 그 PRD 로 판정한다. |
| `PRD_PATH` | 판정할 PRD 경로. 받으면 그 PRD 로, 없으면 `kiwi-prd` 가 먼저 만든 PRD 로 acceptance 줄을 테스트로 옮기기 전에 판정한다(핵심 규칙). |
| `--review-hop-owned-by-parent` | 부모가 이 step 창의 리뷰를 이미 소유한다는 **명시** 신호. 받으면 Phase 5.5 의 자체 홉을 건너뛴다(§2.6.1). |
| `--no-pipeline-emit` | 위임 실행 표식. 받으면 Phase 7 의 파이프라인 이벤트를 append 하지 않는다(§2.8). |
| `--sds` | off — 사용자가 step SDS 를 원할 때만 켠다("SDS 로", "SDS 써서", "SDS 를 써", "use SDS", "with an SDS"). 켜면 design.md 를 SDS 규칙대로 저작하는 §2.3.1 경로로 돈다 |

### 1.2 출력

- `docs/spec/steps/<task>/intent.md` 의 `## Acceptance` — EARS acceptance 줄 (`step validate` 가 확인)
- (`--sds` 만) `docs/spec/steps/<task>/design.md` — SDS (SDS-MD Authoring Rules v2.6.0 준수)
- red→green 테스트 + 구현 코드
- `docs/spec/steps/<task>/<task>.srs.md` — 합성된 step SRS
- body scope로 승격된 요구 블록(증거 포함)

---

## 2. Phase 흐름

```
Phase 0 : 모드·도구 확인 (Mode: tdd 아니면 halt; MCP 부재 시 step CLI fallback, 둘 다 부재 시 halt — §0.1/§0.2)
Phase 1 : claim_step 으로 step 선점 + Active Task 설정
Phase 2 : acceptance 줄 기록 — intent.md `## Acceptance` + step validate (--sds 면 design.md SDS 저작, §2.3.1)
Phase 3 : red — acceptance 줄(--sds 면 SDS-AC)을 실패 테스트로 번역, 실패 확인 후 테스트 먼저 커밋
Phase 4 : green — 테스트 약화 없이 최소 구현으로 통과
Phase 5 : 회귀 — 영향 범위 테스트 전체 + `speckiwi vibe-gate check`
Phase 5.5 : 리뷰 홉 — `kiwi-review-fix-loop` 을 승격 전에 정확히 한 번 (`--review-hop-owned-by-parent` 를 받았으면 건너뛴다)
Phase 6 : 후행 SRS — synthesize → 요구 블록 정리 → 테스트 충분성 확인 → 증거 정리 → promote_step_requirement → 추적성 복원(add_trace_link code/implements + @req reconcile, post-promote·비차단, §0.10)
Phase 7 : update_step_state(merged) + 사용자 보고
```

### 2.1 Phase 0 — 모드·MCP 확인

MCP `get_work_mode`(가용 시 우선) 또는 CLI `speckiwi mode`로 현재 모드를 읽는다. `tdd`가 아니면 **halt**: "현재 모드는 X입니다. TDD First 사이클은 MCP `set_work_mode`(mode=tdd) 또는 `speckiwi mode tdd`로 전환 후 진행하거나, sdd 워크플로를 사용하십시오." MCP 서버가 없으면(unavailable) step 도구는 CLI(`speckiwi step claim/scaffold/synthesize/promote`)로 fallback 하고, MCP·CLI 둘 다 부재 시 즉시 halt.

### 2.2 Phase 1 — Claim

`claim_step`(MCP 우선) 또는 `speckiwi step claim <task> --touches-scope <scope> --touches-req <id>`(CLI fallback)로 대상 step을 선점한다. write-skew 게이트 거부(동일 REQ 충돌 등) 시 사유를 보고하고 중단. 선점 후 `speckiwi mode tdd` 상태에서 Active Task가 대상 task를 가리키도록 한다(vibe-gate가 이 task를 검사한다).

### 2.3 Phase 2 — acceptance 줄 기록

`speckiwi step scaffold <task>`(MCP `scaffold_step`)로 intent.md 빈 스텁을 생성한다(기존 파일은 절대 덮어쓰지 않음 — 스텁은 골격일 뿐, 내용은 직접 저작). 기본 경로는 design.md 를 만들지 않는다. 생략 기록도 쓰지 않는다.

1. `docs/spec/steps/<task>/intent.md` 의 `## Acceptance` 절에 EARS 형식의 acceptance 줄을 하나 이상 쓴다 — `AC-<n>: WHEN … THE SYSTEM SHALL …`. 스캐폴드가 넣은 `<…>` 자리표시 줄은 acceptance 줄이 아니다 — 실제 조건과 동작으로 바꾼다.
2. `speckiwi step validate <task>` 로 확인한다. `STEP_ACCEPTANCE_MISSING` 이 없을 때만 Phase 3 으로 간다 — 있으면 1번으로 돌아간다.

#### 2.3.1 `--sds` — step SDS 저작 (체크리스트 의무)

`--sds` 면 `speckiwi step scaffold <task> --sds`(MCP `scaffold_step` 에 `sds: true`)로 design.md 스텁도 만들고, `docs/spec/steps/<task>/design.md`를 SDS-MD Authoring Rules v2.6.0에 맞춰 저작한다. **아래 체크리스트는 의무이며 건너뛸 수 없다**:

1. 필수 헤딩 7개 존재: Context & Scope / Goals / Non-goals / Architecture Decisions / Interfaces / Acceptance Contracts / Test Plan / Open Questions.
2. Acceptance Contracts는 **EARS** 문형(`SDS-AC-n: WHEN … THE SYSTEM SHALL …`).
3. **모든 SDS-AC가 Test Plan 표에 최소 1행으로 매핑**되는지 확인.
4. 200줄 상한 준수 — 초과 조짐이면 task를 분할.
5. Architecture Decisions에 실질 결정이 있으면 사용자 승인(agreed) 후 진행, 없으면 self-agreed로 진행.
6. `speckiwi step validate <task>`로 대조해 SDS advisory(SDS-W051~W053) 0건을 확인한다.

이때 Phase 3 의 red 테스트는 `SDS-AC-<n>` 을 인용하고, Phase 6 의 테스트 충분성 확인은 `--sds docs/spec/steps/<task>/design.md` 를 더한다.

### 2.4 Phase 3 — red

`## Acceptance` 의 각 `AC-<n>` 줄을 실패하는 테스트로 번역하고, 테스트 제목 줄에 `<task> AC-<n>` 을 적는다(줄마다 최소 1 케이스, 인용 규약은 `_shared/kiwi/test-sufficiency.md` §1). `--sds` 면 SDS §5의 각 SDS-AC를 같은 방식으로 번역하고 제목 줄에 그 `SDS-AC-<n>` 을 적는다. 테스트를 실행해 **실패(red)를 확인**한 뒤 테스트를 먼저 커밋한다. red 확인 전 구현 착수 금지.

**호출자가 넘긴 재현 테스트**: 작업 개요에 버그 재현 테스트가 있으면 그 증상을 고치는 acceptance 줄을 먼저 쓰고(Phase 2) 그 재현 테스트를 이 줄의 테스트로 채택한다. 재현 테스트의 제목 줄에 그 `<task> AC-<n>` 을 단다. 그 테스트를 다시 돌려 red 를 다시 확인한다. 같은 증상을 단언하는 새 테스트를 쓰지 않는다.

### 2.5 Phase 4 — green

테스트를 수정하지 않은 채 최소 구현으로 통과시킨다. 통과가 어렵다고 테스트를 약화하는 것은 절대 금지(§0.5) — 계약이 틀렸다면 acceptance 줄을 고치고(`--sds` 면 SDS supersede) red부터 재시작. green 동안 새로 정의·수정한 **프로덕션 파일 경로를 touched 목록으로 기록**하고(Phase 6 추적성 스텝이 이 경로들을 인용), 코드에는 FR-FLOW-020 vibe식 active step **task-name** trace 태그 `@step <task-name>: AC-<n>[ AC-<m>…]` 를 그 코드가 구현하는 step AC 번호와 함께 breadcrumb로 남긴다(canonical REQ-ID는 아직 없음 — Phase 6에서 reconcile; AC 번호는 `codeComments` 와 관계없이 늘 쓴다, `_shared/kiwi/code-comments.md` §2).

### 2.6 Phase 5 — 회귀

영향 범위의 기존 테스트 전체를 실행해 0 회귀를 확인하고, `speckiwi vibe-gate check`로 step 게이트를 통과시킨다 — 이 게이트는 합성된 step 디렉터리와 step 의 acceptance 계약(intent.md `## Acceptance`, `--sds` 면 design.md)을 검사한다.

### 2.6.1 Phase 5.5 — 리뷰 홉 (승격 전, 정확히 한 번)

승격보다 **먼저** 이 step 의 커밋 창을 리뷰한다. `promote_step_requirement` 가 요구를 닫는 지점이므로, 닫힌 뒤에 도는 리뷰는 이미 기록된 판정을 뒤집어야 한다.

```
Skill({ skill: "kiwi-review-fix-loop", args: "--base {step_window_base} --head {step_window_head} [--auto] [--max] [--mini | --loops N] [--model <name>] [--skip-clean-code | --keep-clean-code]" })
```

빠른 처리 신호(`kiwi-review-fix-loop` 클린 코드 라운드 블록)가 있으면 Phase 0 에서 클린 코드 검사를 건너뛸지 한 번만 묻는다(`--auto` 면 묻지 않고 건너뛴다). 부모가 `--skip-clean-code` 나 `--keep-clean-code` 를 넘겼으면 묻지 않고 그 인자를 위 args 에 그대로 더하고, 그렇지 않으면 사용자가 확인했을 때 `--skip-clean-code` 를, 거절했을 때 `--keep-clean-code` 를 더한다. 이 스킬에는 재개 상태 파일이 없으므로 그 답의 기록은 이 홉의 `kiwi-review-fix-loop` 가 자기 `state.json` 의 `clean_code_skip` 에 남긴다. `--review-hop-owned-by-parent` 를 받은 실행은 묻지 않는다 — 리뷰 홉과 그 질문은 부모의 것이다.

창은 이 step 이 만든 커밋으로 잡는다 — `{step_window_base}` 는 Phase 3 이 테스트를 먼저 커밋하기 직전의 커밋이고, `{step_window_head}` 는 현재 HEAD 다. 범위를 명시하지 않으면 리뷰 루프가 직전 5커밋으로 폴백해 남의 창을 심판한다.

`--close-reqs` 는 주지 않는다 — 승격은 Phase 6 의 몫이고, 이 홉은 그 승격의 선행 조건이지 심판이 아니다. 이 홉은 red 단계에서 저작한 테스트를 수정하지 않는다(§0.5).

**건너뛰는 조건은 하나뿐이다** — 부모가 `--review-hop-owned-by-parent` 를 **명시적 인자로** 넘겼을 때. 그 인자를 받으면 이 창의 리뷰를 부모가 이미 소유하므로 자체 홉을 돌리지 않는다(`kiwi-orchestrator` §4.5 의 "정확히 한 번"). 그 인자가 없으면 진입 경로를 **추론하지 않고** 언제나 홉을 돌린다 — 부모가 있다고 오판하면 이 홉이 한 번도 돌지 않은 채 조용히 지나간다.

판정은 아래 표가 전부다. 진입 경로도, 부모의 흔적도, 이전 실행 기록도 이 표의 입력이 아니다.

| 부모가 `--review-hop-owned-by-parent` 를 명시적 인자로 넘겼는가 | 자체 홉 |
| --- | --- |
| 예 | 건너뛴다 |
| 아니오 | 돌린다 |

리뷰 hop 이 `TASK_DONE` 이 아닌 상태(`NEEDS_USER` · `FAILED`)로 끝나면 Phase 6 승격으로 넘어가지 않는다 — residual 과 남은 finding 을 지명해 중단한다.

### 2.7 Phase 6 — 후행 SRS 승격

1. `speckiwi step synthesize <task>`(MCP `synthesize_step_srs`)로 step SRS를 합성한다(멱등 — 기존 산출물이 있으면 no-op). 합성 결과 위에서 intent.md 의 `## Acceptance` 줄을 같은 순서와 번호로 요구 블록의 Acceptance Criteria 로 옮긴다(`--sds` 면 design.md 의 SDS-AC 를 이관한다). 요구 블록의 ID 가 정해지면 Phase 3 테스트 제목 줄마다 그 AC 의 `<REQ-ID> AC-<n>` 인용을 덧붙인다 — 제목에 인용만 더하고 단언은 바꾸지 않으므로 §0.5 에 걸리지 않으며, red 를 먼저 본 그 테스트가 요구 AC 의 증거가 된다.
2. **테스트 충분성 확인 (승격 직전)** — `_shared/kiwi/test-sufficiency.md` 를 범위 `--ids <1번 요구 블록의 ID>` 와 `--sds` 없이 따른다(`--sds` 면 `--sds docs/spec/steps/<task>/design.md` 를 더한다). gap 이 남으면 `test-sufficiency-gap` 으로 멈추고 승격하지 않는다. 도구 결과의 `nonTest` 에 `evidenced=false` 인 표식 AC 가 있으면 그 AC 를 사용자 확인 항목으로 보고하고 그 요구를 `verified` 로 승격하지 않는다 — `--auto` 로 풀지 않는다. 표식 도구는 step 요구를 받지 않으므로(`mark-ac-non-test` 는 body 요구만 받는다), 자동 시험으로 재현할 수 없는 AC 가 step 범위에서 gap 으로 남으면 그 AC 를 사용자 확인 항목으로 보고하고 멈춘다 — 사용자가 승격을 정하면 step 요구를 `implemented` 로 승격하고, body 요구에서 표식과 그 AC 를 지명한 비시험 증거를 더한 뒤에 `verified` 로 올린다 — 표식 도구는 `verified` 요구를 거절하므로 `verified` 로 바로 승격하지 않는다.
3. 도구가 AC 마다 돌려준 인용 테스트(Phase 3~5 의 테스트와 채우기로 더한 테스트)를 Verification Evidence 행으로 기록한다.
4. `promote_step_requirement`(MCP) 또는 `speckiwi step promote <id> --from-step <task> --to-scope <scope>`(CLI fallback)로 body scope에 승격한다. **검증 증거 0건이면 tdd 모드에서 EVIDENCE_REQUIRED로 거부된다** — 거부 시 증거를 채우고 재시도한다(우회 금지).
5. **추적성 복원 (post-promote, 비차단, §0.10)** — promote가 body Requirement ID를 확정한 **후에만** 적용한다(Phase 2/4에서는 부착 금지):
   - (a) 승격된 body 요구에 `add_trace_link(type=code, relation=implements, reference=<Phase 4 touched 프로덕션 파일>)`를 호출해 **권위 Trace Links Code anchor**(traceability SSOT)를 남긴다. 여러 파일을 만졌으면 파일마다 1행씩.
   - (b) Phase 4 프로덕션 코드의 vibe식 **task-name** trace 태그를 최종 승격 REQ-ID로 **reconcile(재조정)**해 승격된 요구의 AC 번호를 단 `@req <REQ-ID> AC-<n>` **보조 breadcrumb**로 남긴다 — **FR-FLOW-020** 관례를 따르되, 태그 형식·면제(단일 라인 형식·테스트 파일 면제·부착 위치)는 **kiwi-coder §0.17**만 인용한다(운영 훅 수입 금지).
   - (c) 둘 다 **비차단**이다 — code Trace Link나 `@req`의 누락·stale은 promote를 막지 않으며 EVIDENCE_REQUIRED 게이트와 분리된다(§0.10). Code anchor가 **권위**, `@req`는 **보조 breadcrumb**임을 기억한다.

### 2.8 Phase 7 — 마무리

`update_step_state`(CLI `speckiwi step update-state <task> --status merged`)로 step을 merged로 전이한다. **merged 전이는 완료게이트(FR-NODE-078)를 통과해야 한다** — step의 TouchesReq 폐포에 비-clean 호환 엣지가 남아 있으면 COMPLETION_GATE_BLOCKED 로 거부되므로, 모순을 해소(재호환 검사)하거나 사용자 확인 후 acknowledged 로 명시 승인한다. 이후 산출물 경로·테스트 결과·승격된 REQ ID를 사용자에게 보고한다.

**Pipeline emit (의무)**: 사용자 보고 직후 `_shared/kiwi/pipeline-event.md` v1.0.0 을 따라 종료 이벤트를 정확히 1줄 append 한다(멱등 — `run_id` 기준). `next_hint` 는 그 파일 §4 결정표의 `kiwi-tdd` 행을 적용한다. 필드와 emit 절차는 그 SSOT 가 갖고 있으므로 본문에 다시 적지 않는다. 부모가 `--no-pipeline-emit` 를 넘긴 위임 실행에서는 append 하지 않는다 — 위임 유닛의 줄은 부모 run 의 저널을 오염시킨다.

---

## 3. 경계 (sdd redirect)

다음은 본 스킬로 진행하지 않는다 — 감지 즉시 중단하고 sdd 모드를 안내한다:

- **기존 body 요구(existing body REQ)의 수정**: step↔body 동일 REQ 충돌은 promote 시점에야 MUTATION_DENIED로 표면화되므로, 시작 전에 sdd로 보낸다.
- **대형(large) 기능·아키텍처(architecture) 변경**: acceptance 줄이 한 step 에 담기지 않거나 `--sds` 의 SDS가 200줄 상한에 근접하는 순간이 신호다 — SRS 선행(sdd)이 더 빠르고 안전한 구간이다.

---

## 4. 외부 의존성

| 도구 | 용도 | 부재 시 |
|---|---|---|
| `get_work_mode` / `set_work_mode` (MCP, 우선) 또는 `speckiwi mode` (CLI) | 모드 확인·전환 §0.1 | halt |
| `claim_step` (MCP 우선 / CLI `speckiwi step claim`) | step 선점 §0.2 | 둘 다 부재 시 halt |
| `scaffold_step` (MCP / CLI `speckiwi step scaffold`) | intent 스텁 생성 §2.3 (`--sds` 면 design.md 스텁도, §2.3.1) | 템플릿 수동 복사 |
| `speckiwi step validate` / `validate_step` | acceptance 줄 검사(`STEP_ACCEPTANCE_MISSING`) §2.3, `--sds` 면 SDS advisory §2.3.1 | CLI fallback, 둘 다 부재 시 체크리스트 수동 수행 |
| `check_vibe_gate` (MCP) / `speckiwi vibe-gate check` (CLI) | 합성·acceptance 계약 게이트 §2.6 | 사용자 안내 |
| `synthesize_step_srs` (MCP / CLI `speckiwi step synthesize`) | step SRS 합성 §2.7 | step SRS 직접 정리 |
| `check_test_sufficiency` (MCP) / `speckiwi coverage --tests` (CLI) | 승격 직전 테스트 충분성 확인 §2.7 (`_shared/kiwi/test-sufficiency.md`) | 둘 다 부재 시 계약 §3 대로 `gap` — 승격하지 않는다 |
| `promote_step_requirement` (MCP / CLI `speckiwi step promote`) | 후행 SRS 승격 §2.7 | 둘 다 부재 시 halt + 수동 승격 금지 안내 |
| `add_trace_link` (MCP) | 승격 요구에 code anchor 복원 §2.7 (비차단) | 스킬 계속 — 추적성만 누락, promote 미차단 |
