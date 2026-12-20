---
name: kiwi-step
description: "Lightweight step-local SRS authoring skill. Claims the target step via claim_step (MCP-preferred, CLI `speckiwi step claim` fallback) before authoring, writes requirement drafts only under docs/spec/steps/<name>/ (never into body-scope SRS files), and runs validate_step for step-local verification. Triggers — kiwi step, author step requirement, step-local authoring, claim step, kiwi-step, step SRS draft, /kiwi-step."
---

# kiwi-step v0.1

Lightweight skill for authoring **step-local requirement drafts** under `docs/spec/steps/<name>/`. It never edits body-scope SRS documents (`docs/spec/*.srs.md`); it claims the step first, writes only inside the step directory, and then validates the step locally. This is the lightweight counterpart of `kiwi-srs` (which authors body-scope requirements). A step is an isolated draft workspace that is later promoted into body scope.

---

## 0. Rules (SSOT)

| Key | Rule |
|---|---|
| §0.1 | **Claim first.** Before authoring any step-local requirement, claim the target step with `claim_step`. |
| §0.2 | **Step directory only.** Author requirements exclusively under `docs/spec/steps/<name>/<NN>.<slug>.srs.md`. Never write into body-scope SRS files (`docs/spec/*.srs.md`). |
| §0.3 | **Validate after authoring.** Run `validate_step` as part of the authoring workflow to check step-local integrity. |
| §0.4 | **MCP-preferred claim + CLI fallback.** Prefer the `claim_step` MCP tool; if the MCP server is unavailable, fall back to CLI `speckiwi step claim <name> --touches-scope <scope> --touches-req <id>`. If both MCP and CLI are unavailable the skill MUST halt immediately. |
| §0.5 | **No signatures / no changelog.** Never leave AI-identifying information in outputs or commits; this skill contains no changelog section. |
| §0.6 | **ID / heading rules.** Step requirements follow the SRS-MD Authoring Rules (heading / ID regex), identical to body-scope requirements even while still a draft. |
| §0.8 | **The step SDS is opt-in.** The design.md stub is made only when the user asks for a step SDS — then pass `speckiwi step scaffold <name> --sds`. Without the opt-in the run writes no SDS and implements from none. |
| §0.7 | `--mini` / `--loops N` accepted as a no-op. This skill has no verify/improve loop, so per `_shared/kiwi/loop-option.md` §5 it accepts them as a documented no-op (orchestration uniformity). |
| §0.9 | **PRD verdict first** (FR-FLOW-204 AC-12). The PRD to judge against is the one given as `PRD_PATH`, else the `docs/prd/` PRD the input points to. With neither, invoke `kiwi-prd` before Phase 2 with the input (the requirement outline) as the source of block `U-1`, and judge against that PRD — no path writes step requirements without a PRD. Do not author from a PRD unless its `Status` row holds the value `kiwi-prd` writes when the user signs off; stop instead. Before Phase 3, judge the written requirements and acceptance criteria against that PRD — verdicts (a), (b), (c) and the handling of a recorded `contradiction resolved:` resolution are the same as in the `kiwi-tdd` core rule. Only `kiwi-prd` edits the PRD. When the user answers a question about the request, append that answer verbatim to the PRD as the next `U-<n>` block through `kiwi-prd` before acting on it (FR-FLOW-204 AC-11). |
| §0.CC | **Code comments (FR-FLOW-234).** Before writing code, read `codeComments` from MCP `get_work_mode` (CLI `speckiwi mode --json` without MCP; `on` when absent). With `off`, follow `_shared/kiwi/code-comments.md`: write no explanatory comment, and still write the `@req` and task-name tags, the AC citations on test lines and directive comments. Change the setting only when the user asks |
| §0.CP | **Code placement (FR-FLOW-249).** Follow `_shared/kiwi/code-placement.md` before and after writing code: before writing, decide the file for each new responsibility and report it; after writing, check with `speckiwi code-size check` |

---

## 1. Inputs / Outputs

- Input: the step `<name>` (ask the user if absent) and a requirement outline (statement + acceptance criteria draft).
- Output: requirement blocks under `docs/spec/steps/<name>/<NN>.<slug>.srs.md`, plus the `validate_step` result.

| Signal | Argument | Default |
|---|---|---|
| PRD path | `PRD_PATH` — the PRD to judge against; without it `kiwi-prd` writes the PRD first (§0.9) | none |
| "SDS 로", "SDS 써서", "SDS 를 써", "use SDS", "with an SDS" | `--sds` — the scaffold also writes the design.md stub (`speckiwi step scaffold <name> --sds`) | off |

---

## 2. Phase flow

```
Phase 0 : Check tool availability (MCP preferred, CLI fallback; halt if both unavailable — §0.4)
Phase 1 : Claim the target step with claim_step before authoring (§0.1)
Phase 2 : Author only inside the step directory; never body-scope (§0.2)
Phase 3 : Run validate_step for step-local verification (§0.3)
```

### 2.1 Phase 0 — Tool availability
Prefer the `claim_step` MCP tool. If the MCP server is unavailable, fall back to CLI `speckiwi step claim`. If both MCP and CLI are unavailable the skill halts; advise the user to check the MCP configuration or install the speckiwi CLI, then stop.

### 2.2 Phase 1 — Claim
Claim the target step via `claim_step` (MCP) or `speckiwi step claim <name> --touches-scope <scope> --touches-req <id>` (CLI fallback) before authoring — that is, complete the claim before writing any requirement. If the claim is rejected by the write-skew gate (STEP_DIRECT_CONFLICT / STEP_OVERLAP / STEP_SUPERSEDE_PROTECTED), report the reason and stop.

### 2.3 Phase 2 — Author (step directory only)
Write requirement blocks only under `docs/spec/steps/<name>/<NN>.<slug>.srs.md`. **Never write into body-scope SRS files** (`docs/spec/*.srs.md`); a step is a pre-promotion isolated workspace, so touching the canonical body documents directly is a governance violation. A file placed directly under `docs/spec/steps/` (without the `<name>/` subdirectory) is not a step file — it falls back to body scope — so always author under the `<name>/` path.

**Scaffold makes stubs; content is authored directly.** `speckiwi step scaffold <name>` (MCP `scaffold_step`) creates only an empty intent.md stub (with an `## Acceptance` heading) via writeIfMissing, and a design.md stub only when called with `--sds` (MCP `sds: true`) (it never overwrites an existing file) — this skill passes `--sds` only when the user asks for a step SDS. The step requirement content itself is still authored by writing the file directly (Write/Edit) under `docs/spec/steps/<name>/<NN>.<slug>.srs.md`, following the SRS-MD ID/heading rules. Do NOT use `add_requirement` — it writes into body scope and would violate the step-only rule.

### 2.4 Phase 3 — Validate
Run `validate_step` (MCP tool, or CLI `speckiwi step validate <name>`) to verify step-local integrity. Fix and re-validate on error.

---

## 3. Pipeline position

```
kiwi-step (step-local draft authoring) → kiwi-srs-sync (promote / merge step → body)
```

This skill does not perform promotion. Step -> body promotion / merge is handled by the existing `kiwi-srs-sync` skill. The promotion mechanism that actually runs today is the `promote_step_requirement` MCP tool, which promotes a validated step requirement into body scope.

---

## 4. External dependencies

| Tool | Purpose | If absent |
|---|---|---|
| `claim_step` (MCP preferred / CLI `speckiwi step claim`) | Claim the step §0.1 | halt when both are unavailable |
| `scaffold_step` (MCP / CLI `speckiwi step scaffold <name>`) | Create an empty intent.md stub — plus a design.md stub under `--sds` (writeIfMissing) | copy the template manually |
| `validate_step` (MCP / CLI `speckiwi step validate <name>`) | Step-local verification §0.3 | try CLI fallback, otherwise advise the user |

**Scaffold makes skeletons; authoring stays direct.** `scaffold_step` creates empty stubs only. Write the `docs/spec/steps/<name>/<NN>.<slug>.srs.md` content directly with Write/Edit, following the SRS-MD ID/heading rules. Do NOT use `add_requirement` — it writes into body scope and would violate the step-only rule.
