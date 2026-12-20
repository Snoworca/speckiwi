---
name: kiwi-step
description: "step-local(docs/spec/steps/<name>/) 요구 초안을 authoring 하는 경량 스킬. claim_step(MCP 우선, CLI `speckiwi step claim` fallback)으로 대상 step 을 선점한 뒤 step 디렉터리에만 요구를 작성하고(body-scope SRS 파일 수정 금지) validate_step 로 step 국소 검증을 수행한다. 트리거 — kiwi step, step 요구 작성, step-local authoring, claim step, kiwi-step, step SRS 초안, step 스코프 요구, /kiwi-step."
---

# kiwi-step v0.1

`docs/spec/steps/<name>/` 아래에 **step-local 요구 초안**을 안전하게 authoring 하는 경량 스킬. body-scope SRS(정규 `docs/spec/*.srs.md`)를 건드리지 않고, step 을 먼저 선점(claim)한 뒤 step 디렉터리에만 작성하며, 작성 후 step 국소 검증을 돌린다.

`kiwi-srs`(body-scope 정규 요구 authoring)의 경량 대응물. step 은 body 로 승격(promote)되기 전의 격리된 초안 작업 공간이다.

---

## 0. 공통 규약 (SSOT)

| 키 | 규칙 |
|---|---|
| §0.1 | **claim 우선**. 어떤 step-local 요구도 작성하기 전에 반드시 `claim_step` 으로 대상 step 을 먼저 선점한다. |
| §0.2 | **step 디렉터리 한정**. 요구 작성은 오직 `docs/spec/steps/<name>/<NN>.<slug>.srs.md` 에만 한다. body-scope SRS 파일(`docs/spec/*.srs.md`)은 절대 수정하지 않는다. |
| §0.3 | **작성 후 검증**. authoring workflow 의 일부로 `validate_step` 을 실행해 step 국소 정합성을 확인한다. |
| §0.4 | **MCP 우선 claim + CLI fallback**. `claim_step` 은 MCP 우선이며, MCP 서버가 없으면 CLI `speckiwi step claim <name> --touches-scope <scope> --touches-req <id>` 로 fallback 한다. MCP 와 CLI 둘 다 부재하면 스킬은 즉시 중단(halt)한다. |
| §0.5 | **CLAUDE.md §6 시그니처 금지 / §7 변경 이력 금지**. 산출물·커밋 어디에도 AI 식별 정보를 남기지 않으며 본 스킬 본문에 변경 이력 섹션을 두지 않는다. |
| §0.6 | **ID·heading 규칙 준수**. step 요구도 SRS-MD Authoring Rules(heading/ID 정규식)를 따른다. body 로 승격되기 전 초안이라도 형식은 정규 규칙과 동일하다. |
| §0.8 | **step SDS 는 opt-in**. design.md 스텁은 사용자가 step SDS 를 요청할 때만 만든다 — 그때 `speckiwi step scaffold <name> --sds` 를 넘긴다. opt-in 이 없으면 SDS 를 쓰지 않고 SDS 로 구현하지도 않는다. |
| §0.7 | `--mini` / `--loops N` 수용(no-op). 본 스킬은 검증-개선 루프가 없어 `_shared/kiwi/loop-option.md` §5 에 따라 문서화된 no-op 으로 수용(오케스트레이터 전파 균일성). |
| §0.9 | **PRD 판정 선행**(FR-FLOW-204 AC-12). 판정할 PRD 는 `PRD_PATH` 로 받은 PRD 이고, 없으면 입력이 가리키는 `docs/prd/` 의 PRD 다. 둘 다 없으면 Phase 2 보다 먼저 `kiwi-prd` 를 불러 입력(작성할 요구 개요)을 `U-1` 의 원천으로 PRD 를 만든다 — PRD 없이 step 요구를 쓰는 경로는 없다. `Status` 행이 승인 값이 아닌 PRD 로는 쓰지 않고 멈춘다. Phase 3 전에 쓴 요구와 AC 를 그 PRD 로 판정한다 — 판정 (a)·(b)·(c) 와 기록된 `contradiction resolved:` 해소의 처리는 `kiwi-tdd` 핵심 규칙과 같다. PRD 는 `kiwi-prd` 만 고친다. 요청에 관한 질문에 사용자가 답하면 그 답을 쓰기 전에 `kiwi-prd` 를 통해 PRD 의 다음 `U-<n>` 으로 원문 그대로 덧붙인다(FR-FLOW-204 AC-11). |
| §0.CC | **코드 주석 설정 (FR-FLOW-234)**. 코드를 쓰기 전에 MCP `get_work_mode` 의 `codeComments` 를 읽는다(MCP 가 없으면 CLI `speckiwi mode --json`, 값이 없으면 `on`). `off` 이면 `_shared/kiwi/code-comments.md` 를 따른다: 설명 주석은 쓰지 않고, `@req`·작업 이름 태그와 시험 줄의 AC 인용, 지시 주석은 그대로 쓴다. 설정은 사용자가 요청할 때만 바꾼다 |
| §0.CP | **코드 위치 (FR-FLOW-249)**. 코드를 쓰기 전과 쓴 뒤에 `_shared/kiwi/code-placement.md` 를 따른다: 쓰기 전에 새 책임마다 넣을 파일을 정해 보고에 적고, 쓴 뒤에 `speckiwi code-size check` 로 확인한다 |

---

## 1. 입력 / 출력

### 1.1 입력

| 신호 | 의미 |
|---|---|
| step 이름 `<name>` | 작업 대상 step. 부재 시 사용자에게 질의. |
| 작성할 요구 개요 | statement + acceptance criteria 초안. |
| `PRD_PATH` | 판정할 PRD 경로. 없으면 §0.9 대로 `kiwi-prd` 가 먼저 PRD 를 만든다. |
| `--sds` | off — 사용자가 step SDS 를 원할 때만 켠다("SDS 로", "SDS 써서", "SDS 를 써", "use SDS", "with an SDS"). 켜면 스캐폴드가 design.md 스텁도 만든다(`speckiwi step scaffold <name> --sds`) |

### 1.2 출력

- `docs/spec/steps/<name>/<NN>.<slug>.srs.md` 내 요구 블록(초안)
- `validate_step` 검증 결과

---

## 2. Phase 흐름

```
Phase 0 : 도구 가용성 확인 (MCP 우선, CLI fallback; 둘 다 부재 시 halt — §0.4)
Phase 1 : claim_step 으로 대상 step 선점 (authoring 전, §0.1)
Phase 2 : step 디렉터리에만 요구 작성 (body-scope 금지, §0.2)
Phase 3 : validate_step 로 step 국소 검증 (§0.3)
```

### 2.1 Phase 0 — 도구 가용성

`claim_step` 은 MCP 우선이다. MCP 서버가 없으면 CLI `speckiwi step claim` 으로 fallback 한다. **MCP 와 CLI 둘 다 없으면 스킬은 즉시 중단(halt)한다.** 사용자에게 MCP 설정 또는 speckiwi CLI 설치를 확인하도록 안내한 뒤 종료한다.

### 2.2 Phase 1 — Claim

대상 step 을 요구 작성 전에 `claim_step`(MCP) 또는 `speckiwi step claim <name> --touches-scope <scope> --touches-req <id>`(CLI fallback) 로 먼저 선점한다 — 즉 어떤 요구도 쓰기 전에 claim 을 완료해야 한다. claim 이 write-skew 게이트(STEP_DIRECT_CONFLICT / STEP_OVERLAP / STEP_SUPERSEDE_PROTECTED)로 거부되면 사유를 사용자에게 보고하고 중단한다.

### 2.3 Phase 2 — Author (step 디렉터리 한정)

요구 블록을 `docs/spec/steps/<name>/<NN>.<slug>.srs.md` 에만 작성한다. **body-scope SRS 파일(`docs/spec/*.srs.md`)에는 절대 쓰지 않는다** — step 은 승격 전 격리 작업 공간이므로 정규 body 문서를 직접 건드리면 거버넌스 위반이다. `docs/spec/steps/` 바로 아래(하위 `<name>/` 없이)에 놓인 파일은 step 파일이 아니라 body scope 로 처리되므로, 반드시 `<name>/` 하위 경로에 작성한다.

**스캐폴드는 빈 골격만, 내용은 직접 저작.** `speckiwi step scaffold <name>`(MCP `scaffold_step`)은 intent.md 빈 스텁(`## Acceptance` 헤딩 포함)만 writeIfMissing 으로 생성하고(기존 파일 절대 덮어쓰지 않음), design.md 스텁은 `--sds`(MCP `sds: true`)로 부를 때만 만든다 — 본 스킬은 사용자가 step SDS 를 요청할 때만 `--sds` 를 넘긴다. step 요구 내용 자체는 여전히 `docs/spec/steps/<name>/<NN>.<slug>.srs.md` 파일을 SRS-MD ID·heading 규칙에 맞춰 직접(Write/Edit) 작성한다. `add_requirement` 는 body scope 에 기록하므로 사용하지 않는다 — step-only 규칙을 위반한다.

### 2.4 Phase 3 — Validate

`validate_step`(MCP 도구, 또는 CLI `speckiwi step validate <name>`)을 실행해 step 국소 정합성을 검증한다. 오류가 있으면 수정 후 재검증한다.

---

## 3. 파이프라인 위치

```
kiwi-step (step-local 초안 authoring) → kiwi-srs-sync (step → body 승격/병합)
```

본 스킬은 승격을 수행하지 않는다. step 요구의 body scope 승격/병합은 기존 `kiwi-srs-sync` 스킬이 담당한다. 오늘 실제로 동작하는 승격 메커니즘은 `promote_step_requirement` MCP 도구이며, step 요구는 이 도구로 body scope 에 승격된다.

---

## 4. 외부 의존성

| 도구 | 용도 | 부재 시 |
|---|---|---|
| `claim_step` (MCP 우선 / CLI `speckiwi step claim`) | step 선점 §0.1 | 둘 다 부재 시 halt |
| `scaffold_step` (MCP / CLI `speckiwi step scaffold <name>`) | intent.md 빈 스텁 생성 — `--sds` 면 design.md 스텁도 (writeIfMissing) | 템플릿 수동 복사 |
| `validate_step` (MCP / CLI `speckiwi step validate <name>`) | step 국소 검증 §0.3 | CLI fallback 시도, 둘 다 부재 시 사용자 안내 |

**스캐폴드는 골격, 저작은 직접.** `scaffold_step` 은 빈 스텁만 만든다. step 요구 내용은 `docs/spec/steps/<name>/<NN>.<slug>.srs.md` 를 Write/Edit 로 직접 작성하며 SRS-MD ID·heading 규칙을 따른다. `add_requirement` 는 body scope 에 쓰므로 사용하지 않는다 — step-only 규칙 위반이다.
