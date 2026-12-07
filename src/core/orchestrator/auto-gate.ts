// @req FR-NODE-124, FR-NODE-122 — the `--auto` gate kernel and the gate-id vocabulary it closes over.
//
// 05 §12 states the contract in force, as amended by `08` §2: a gate offering a recommended option
// adopts it immediately with no committee; otherwise a committee of 3 — 5 under `--max` — decides by
// simple majority; if no majority exists the gate escalates to critical and halts for the user; and
// gates in `critical_gates[]` halt regardless of `--auto`.

/**
 * Every gate id a phase-1 refusal can emit at exit 2, in §13's own four groups.
 *
 * @req FR-NODE-122 — 05 §13's 39 orchestrator-owned phase-1 rows, the four `business-decision`
 * routing gates, and the three groups §13 requires the phase-1 skill to declare alongside them: the
 * ids inherited verbatim from `kiwi-wave-master`, the two never auto-granted by `--auto` alone, and
 * the three adopted as-is from `auto-option.md` §`critical_gates[]`.
 *
 * §13's 20 phase-2 rows are **not** members: an undeclared gate falls to `business-decision`, which a
 * committee auto-approves at confidence at or above 0.7, so declaring a gate whose machinery does not
 * exist is worse than omitting it. The parity assertion runs the other way — what a variant declares
 * must be **in** this union — so an id the skill is required to declare and this union omits fails
 * the harness on correct text.
 *
 * Deliberately **not** registered in `journal-schema.ts`'s closed-enum list. The stated reason used
 * to be that the v1.4.0 table carries no `gate` field; that is no longer true — `FR-NODE-167` added
 * `abort_gate`, whose declared value space IS this union. The reason that still holds is narrower:
 * the enum census is a parity check between a TypeScript constant and a §2.2 *type* cell, and
 * `abort_gate`'s cell names the vocabulary in prose rather than enumerating it. So `abort_gate` is
 * today the one §2.2 enum field with no parity assertion binding it to its union, which is a gap
 * rather than a decision. Do not restate the old reason.
 */
export const GATE_IDS = [
  // — Orchestrator-owned, §13's rows marked phase 1 —
  "run-root-preflight-mismatch",
  "invalid-run-scope-option",
  "orchestrator-run-lock-held",
  // @req FR-NODE-221 — a release from a process other than the holder while the holder's Windows
  // fence is live. Removing the file there is what left a lock nobody could name or take.
  "run-lock-held-by-live-session",
  // @req FR-NODE-197 — contention on the run JOURNAL, which is a different artifact from the run
  // lock above. Both were reported as `run-invariant-drift`, which asserts the run's invariants have
  // moved; a busy journal is not that, and an operator reading it goes looking for a corrupted file
  // instead of a concurrent writer. `run abort` is the verb that carried it most often.
  "journal-artifact-lock-held",
  "route-probe-unreadable",
  // @req FR-NODE-339 — a route-proposal resolved by recommended-fastpath that the classifier withheld.
  "route-gate-fastpath-withheld",
  // @req FR-NODE-352 AC-3 — a work judgement that is malformed, or that the floor or the frozen rung forbids.
  "route-judgement-refused",
  "route-escalation-after-landed-state",
  "route-deescalation-refused",
  "partition-review-unrecorded",
  "serial-unit-failed",
  "resume-card-missing-or-invalid",
  "ledger-reconciliation-divergent",
  "run-invariant-drift",
  "interrupted-external-action",
  "integration-branch-unavailable",
  "design-intake-insufficient",
  "unmarked-normative-prose",
  "design-not-frozen",
  "wave-design-insufficient",
  "convergence-without-recipe",
  "unallocated-req-id",
  "requirement-not-ready",
  "schedule-cycle",
  "files-not-grounded",
  // @req FR-NODE-247 AC-4, AC-12 — the two refusals `wave propose` computes from the SRS, raised as
  // `files-not-grounded` is: the input is well formed and the tool declines to draw a graph from it.
  "requirement-cycle-over-cap",
  "requirement-without-live-ac",
  "lane-plan-drift",
  "dispatch-base-dirty",
  "lane-design-refuted",
  "post-merge-index-drift",
  "cross-lane-duplication-unresolved",
  "verification-oscillation",
  "wave-issues-open",
  "design-contradiction-at-wave-boundary",

  // — `business-decision` routing gates: severities are declared, `critical_gates[]` membership is
  //   deliberately withheld because `route-proposal` fires on every run and promoting it would stall
  //   every unattended run at its first decision (§13, `09` §8.1) —
  "route-proposal",
  "route-step-requires-mode-switch",
  "tdd-route-unattended",
  "route-downgrade-available",

  // — Inherited verbatim from `kiwi-wave-master` (§13) —
  "unsafe-option-refused",
  "wt-delegation-refused",
  "decomposition-input-missing",
  "wave-decomposition-coverage-gap",
  "out-of-scope-user-consent",
  "wave-append-cap-exhausted",
  "wave-verify-kept-finding",
  "wave-verify-fail-residual",
  "wave-verify-cross-wave-fix-required",
  "final-verify-kept-finding",
  "child-pipeline-needs-user-or-failed",
  "child-srs-needs-user-or-failed",
  "invalid-loop-option",

  // @req FR-NODE-195 — the two budget stops. `abort_gate` is closed over this union, so a run that
  // ended because a budget ran out could previously either be refused at append or borrow an
  // unrelated gate and record a false cause; the journal is what a resuming session reads. Two
  // identifiers rather than one because the remedies differ — wall clock is raised by a deadline,
  // fan-out by a spawn allowance — and one name would leave the line unable to say which ran out.
  "run-budget-exhausted",
  "subagent-budget-exhausted",

  // @req FR-NODE-351 AC-1, AC-4 — a run a person took over ends under its own gate, so the journal
  // no longer records a borrowed, false cause; a `--reason` outside this union is refused under its
  // own gate rather than as `run-invariant-drift`, which reads as a broken run.
  "human-takeover",
  "abort-reason-outside-vocabulary",

  // — Never auto-granted by `--auto` alone; each needs its own explicit pass-through option (§13) —
  "integration-test-user-consent",
  "cost-warning-large-task",

  // — Adopted as-is from `auto-option.md` §`critical_gates[]` (§13) —
  "external-module-impact",
  "mcp-cli-both-unavailable",
  "self-recursive-spawn",

  // — Declared by skills, but absent from `auto-option.md` — inherited from a sibling skill —
  //
  // @req FR-FLOW-164 — the SRS validator's stop. Its FOOTING is the group above: declared by skills
  // rather than raised by this kernel, and a union member for the reason that group's header gives
  // — the parity assertion runs `declared ⊆ union`, so an id the chain skills are required to
  // declare and this union omitted would fail the harness on correct skill text. Its PROVENANCE is
  // not that group's, which is why it carries its own heading: `auto-option.md` §5.1's catalogue
  // lists those three and lists no `validate-spec-error`. Its only prior home is `kiwi-srs-sync`'s
  // own table, which has carried it since `a6276c4` (2026-06-01), well before this union existed;
  // the seven skills of the implementation, review and promotion chain joined it there.
  "validate-spec-error",

  // — Emitted by a phase-1 kernel but absent from §13's table (@req FR-NODE-166) —
  //
  //   Both reach exit 2 from a live CLI path — `handoff-pin-untrusted` from `pinning.ts` at
  //   `orchestrate freeze <target>`, `lane-plan-incomplete` from `lane-plan.ts` at
  //   `orchestrate schedule waves` — and both were outside this union until `refuse()` stopped
  //   accepting a bare string. They stay out of every variant's `critical_gates[]`, which leaves
  //   their `--auto` classification at `business-decision` exactly as it already was: that
  //   classification is keyed on the skill tables, not on this union, so admission here changes no
  //   `--auto` behaviour. Declaring them is a separate decision, and taking it means adding a §13
  //   row across three variants plus the `.agents` mirror.
  "handoff-pin-untrusted",
  "lane-plan-incomplete",
  // @req FR-NODE-188 — the run-close refusal both orchestrating skills declare. It is here, not
  // only in their gate tables, because a gate id no refusal can carry is prose with a machine
  // costume: `refuse()` rejects a bare string, and the declared-subset assertion over each
  // variant's `critical_gates[]` reads this union.
  "terminal-review-loop-missing",
  // @req FR-FLOW-134 — kiwi-wave-master spawns the run-scope review loop itself, so the
  // pipeline gate cannot cover it. Every sibling child gate is a member; without membership
  // the halt falls to `business-decision` and a committee approves skipping it.
  "child-review-fix-loop-needs-user-or-failed",
  // @req FR-FLOW-198 AC-5 — skill-declared and critical: a lane whose worktree is locked may still have
  // a live worker, so neither `--auto` nor a committee re-dispatches it. No tool raises it; it is a
  // member for the same reason the declared-by-skills group above is.
  "lane-worker-possibly-live",

  // — The 4.0.0 parallel-waves run (@req FR-NODE-122 AC-2) —
  //
  // @req FR-FLOW-188 AC-6 — the host found a change under `docs/spec` or `docs/sds` that a worker made.
  "worker-touched-srs",
  // @req FR-FLOW-186 — a scope whose requirements are not cited by enough tests.
  "test-sufficiency-gap",
  // @req IR-CLI-092 — `replay-apply.ts` already raises it; a refusal the union omits cannot reach
  // `refuse()` and is enforced nowhere a reader can see.
  "srs-mutation-replay-failed",

  // @req FR-FLOW-200 AC-4 — a bug input that kiwi-bug-repro could not reproduce, or found to be
  // specified behaviour. Skill-declared and critical; no tool raises them. They are members for the
  // reason the declared-by-skills group gives: the orchestrator's `critical_gates[]` must be a
  // subset of this union.
  "bug-not-reproduced",
  "bug-not-a-bug",
  // The stop before a bug input is reproduced in a run root holding uncommitted changes, which can
  // hide the symptom and which the Phase 1 commit could carry.
  "bug-input-dirty-tree",
  // The wave route commits the reproduction test skipped; these stop a test tool with no skip marker,
  // and a reproduction test that no single wave owns or that is still skipped or red at the run's end.
  "bug-test-unskippable",
  "bug-repro-test-unresolved"
] as const;

export type GateId = (typeof GATE_IDS)[number];

/**
 * @req FR-NODE-213 AC-6 — the gates 4.0.0 retired with the plan rung (FR-NODE-212), the handoff
 * validator, the coupling check and the task-level conflict reasons (FR-NODE-213 AC-3). A run written
 * before 4.0.0 may have ended on one, and its lines are not re-validated against the 4.0.0 contract,
 * so the journal validator still reads them on a line stamped with an earlier schema version.
 */
export const GATE_IDS_RETIRED_IN_4_0_0 = [
  "plan-coverage-unclosed",
  "handoff-not-english",
  "handoff-unresolvable-reference",
  "handoff-untested-ac-over-cap",
  "handoff-verify-failed",
  "stage-coupling-unresolved",
  "tdd-pair-split",
  "unknown-write-set-refused",
  "non-code-write-set-refused"
] as const;

/**
 * The closed action vocabulary.
 *
 * `add-two-and-revote` is a member because a reversal of `08` §2 would return it; no phase-1 branch
 * produces it, which is the mechanical form of "no tie rung ships".
 */
export const AUTO_GATE_ACTIONS = ["adopt-recommended", "adopt-default-if-auto", "adopt-majority", "escalate-critical", "add-two-and-revote"] as const;

export type AutoGateAction = (typeof AUTO_GATE_ACTIONS)[number];

/** The `merge_method.rule` vocabulary from `auto-option.md` §Logging, restated in full (05 §12 edit 12.5). */
export const AUTO_GATE_RULES = ["recommended-fastpath", "default-if-auto", "majority", "escalated"] as const;

export type AutoGateRule = (typeof AUTO_GATE_RULES)[number];

/**
 * `decideAutoGate`'s sole argument — exactly seven fields, so a fixture is constructible from the
 * declaration without reading the implementation.
 *
 * @req FR-NODE-124 AC-8 — there is deliberately **no** field describing *why* an option carries its
 * recommendation. 05 §12 puts that judgment out of scope on the ground that an architecture which
 * cannot express the excluded feature cannot leak it back in, and a schema field for it is exactly
 * the mechanism by which it would.
 */
export interface AutoGateInput {
  gateId: string;
  critical: boolean;
  options: Array<{ id: string; recommended: boolean; defaultIfAuto: boolean }>;
  mode: "auto" | "auto-max";
  votes: Array<{ member: string; optionId: string; confidence: number }> | null;
  quorum: { expected: number; present: number };
  /**
   * 05 §12: constructed `false` at every call site. It is retained so that a reversal of `08` §2 is
   * additive rather than structural — no rung is implemented behind it.
   */
  tieRung: boolean;
}

export interface AutoGateDecision {
  action: AutoGateAction;
  /** Zero on both bypasses, because neither forms a committee. */
  memberCount: number;
  rule: AutoGateRule;
  reason: string;
}

/** 3 under `--auto`, 5 under `--auto --max` (`auto-option.md` §Decision Committee fixes both sizes). */
function committeeSize(mode: AutoGateInput["mode"]): number {
  return mode === "auto-max" ? 5 : 3;
}

/**
 * @req FR-NODE-124 — pure, total, and with the precedence `recommended` > `default_if_auto` >
 * committee. `critical` is checked before both bypasses: a gate in `critical_gates[]` halts for the
 * user regardless of `--auto`, and a recommendation cannot buy past it.
 */
export function decideAutoGate(input: AutoGateInput): AutoGateDecision {
  if (input.critical) {
    return { action: "escalate-critical", memberCount: 0, rule: "escalated", reason: `gate ${input.gateId} is critical and halts regardless of --auto` };
  }

  if (input.options.some((option) => option.recommended)) {
    return { action: "adopt-recommended", memberCount: 0, rule: "recommended-fastpath", reason: "a recommended option adopts immediately, with no committee" };
  }

  if (input.options.some((option) => option.defaultIfAuto)) {
    return { action: "adopt-default-if-auto", memberCount: 0, rule: "default-if-auto", reason: "no recommended option; the default-if-auto option adopts with no committee" };
  }

  const memberCount = committeeSize(input.mode);

  // A committee that produces no majority *including through member failure* escalates: closing only
  // the quorum row would leave the lead-member tie-break live one row below it (05 §12 edit 12.6).
  if (input.quorum.present < input.quorum.expected) {
    return { action: "escalate-critical", memberCount, rule: "escalated", reason: `degraded quorum: ${input.quorum.present} of ${input.quorum.expected} members present` };
  }

  const votes = input.votes ?? [];
  const tally = new Map<string, number>();
  for (const vote of votes) tally.set(vote.optionId, (tally.get(vote.optionId) ?? 0) + 1);

  const leader = [...tally.entries()].reduce<{ optionId: string; count: number }>((best, [optionId, count]) => (count > best.count ? { optionId, count } : best), { optionId: "", count: 0 });

  if (votes.length > 0 && leader.count * 2 > votes.length) {
    return { action: "adopt-majority", memberCount, rule: "majority", reason: `simple majority for ${leader.optionId}: ${leader.count} of ${votes.length}` };
  }

  return { action: "escalate-critical", memberCount, rule: "escalated", reason: `no majority among ${votes.length} votes; the gate halts for the user` };
}
