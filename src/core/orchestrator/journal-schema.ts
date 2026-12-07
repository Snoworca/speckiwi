// @req FR-NODE-140, FR-NODE-141, FR-NODE-142, FR-NODE-143, FR-NODE-144, FR-NODE-150, FR-NODE-151,
// @req FR-NODE-152 — the `waves.jsonl` v1.4.0 schema as data, and every closed enum the orchestrator
// journal, the resume card and the verification gate draw on.
//
// The vocabularies live here once rather than beside each consumer, because the contract-parity test
// class asserts them set-equal to the field tables and bullet invariants in the four shipped copies of
// `skills/**/\_shared/kiwi/waves-event.md`. A second declaration would let one copy drift silently,
// which is the drift class the parity test exists to catch.

// ---------------------------------------------------------------------------------------------
// Journal identity
// ---------------------------------------------------------------------------------------------

/** The closed set of schema versions the reader accepts (waves-event.md v1.0.0 through v2.0.0). */
export const WAVES_SCHEMA_VERSIONS = ["1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0", "1.5.0", "2.0.0"] as const;
export type WavesSchemaVersion = (typeof WAVES_SCHEMA_VERSIONS)[number];

/**
 * The version this tool stamps on the lines it writes. @req FR-NODE-213 AC-6 — raised to 2.0.0 when
 * the field set dropped `plan_run_id` and `coverage_residual` and gained `sds_id`. A line carrying an
 * earlier version is read as it was written and is not re-validated against this field set.
 */
export const CURRENT_WAVES_SCHEMA_VERSION: WavesSchemaVersion = "2.0.0";

/** The producing skill. @req FR-NODE-140 — a line with no `engine` field is `kiwi-wave-master`. */
export const ENGINES = ["kiwi-wave-master", "kiwi-orchestrator"] as const;
export type Engine = (typeof ENGINES)[number];
export const DEFAULT_ENGINE: Engine = "kiwi-wave-master";

/** waves-event.md §2.1 `status`. */
export const EVENT_STATUSES = ["pending", "in_progress", "complete", "failed"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** `status` is the only positive completion signal (waves-event.md §2.3 last bullet). */
export const COMPLETION_STATUS: EventStatus = "complete";

/** waves-event.md §2.2 `phase`, plus the eight members v1.4.0 adds (05 §4.2). */
export const WAVE_PHASES = [
  "pipeline",
  "srs-authoring",
  "wave-verify",
  "final-verify",
  "intake",
  "design",
  "wave-design",
  "schedule",
  "handoff",
  "lane",
  "integrate",
  "stage-close",
  // @req FR-FLOW-051 AC-6 — the two stages between a wave's SRS authoring and its verification.
  "sds",
  "worker",
  // @req FR-NODE-250 AC-2 — a run rewrote its work graph; the line carries the new version's graph.
  "redecompose"
] as const;
export type WavePhase = (typeof WAVE_PHASES)[number];

/**
 * @req FR-NODE-213 AC-6, FR-FLOW-104 AC-6 — the phases no 4.0.0 stage produces: `handoff` left with
 * loop H and the English handoff documents, `pipeline` with the per-wave pipeline cycle a wave no
 * longer runs. They stay in {@link WAVE_PHASES} only so a line below 2.0.0 still reads.
 */
export const WAVE_PHASES_RETIRED_IN_4_0_0 = ["pipeline", "handoff"] as const satisfies readonly WavePhase[];

/** 05 §4.3's write-ahead / write-behind pair. */
export const EVENT_KINDS = ["intent", "result"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

// ---------------------------------------------------------------------------------------------
// Verbs and recovery classes — 05 §4.4
// ---------------------------------------------------------------------------------------------

export const RECOVERY_CLASSES = ["pure-reauthor", "idempotent-by-key", "externally-visible"] as const;
export type RecoveryClass = (typeof RECOVERY_CLASSES)[number];

/**
 * The closed verb enum and each verb's recovery class. `halt` is terminal and declares none, which is
 * why the map's value type admits `null` rather than defaulting a class onto it.
 */
export const VERB_RECOVERY_CLASS = {
  "probe-isolation": "externally-visible",
  "create-integration-branch": "externally-visible",
  "commit-run-artifacts": "externally-visible",
  "intake-qna": "pure-reauthor",
  "intake-document": "pure-reauthor",
  "intake-issue": "externally-visible",
  "intake-investigate": "pure-reauthor",
  "probe-route": "idempotent-by-key",
  "freeze-route": "idempotent-by-key",
  "dispatch-route": "externally-visible",
  "escalate-route": "externally-visible",
  "downgrade-route": "externally-visible",
  "author-design": "pure-reauthor",
  "verify-design": "idempotent-by-key",
  "freeze-design": "idempotent-by-key",
  "decompose-waves": "pure-reauthor",
  "author-convergence-registry": "pure-reauthor",
  "verify-convergence-registry": "idempotent-by-key",
  "author-wave-design": "pure-reauthor",
  "verify-wave-design": "idempotent-by-key",
  "register-wave-srs": "externally-visible",
  // @req FR-NODE-213 AC-5 — was `plan-wave`: a wave is designed by one SDS, not planned.
  "sds-wave": "externally-visible",
  "derive-readiness": "idempotent-by-key",
  "commit-wave-inputs": "externally-visible",
  "freeze-lane-plan": "idempotent-by-key",
  "review-partition": "pure-reauthor",
  // @req FR-NODE-163 — `author-handoff`, `verify-handoff`, `commit-dispatch-base`, `execute-unit`
  // and `run-serial-epilogue` retired in 4.0.0 with the handoff documents, the serial epilogue and
  // the phase-1 unit executor; a wave's worker is journalled by the six lane verbs below.
  "dispatch-lane": "externally-visible",
  "collect-lane": "idempotent-by-key",
  "verify-lane": "idempotent-by-key",
  "remediate-lane": "externally-visible",
  "release-lane": "externally-visible",
  "integrate-lane": "externally-visible",
  "replay-deferred-mutations": "idempotent-by-key",
  "post-merge-verify": "idempotent-by-key",
  "wave-issue-triage": "pure-reauthor",
  "resolve-wave-issues": "externally-visible",
  "amend-design": "externally-visible",
  "promote-requirements": "externally-visible",
  "final-verify": "idempotent-by-key",
  "emit-and-finish": "idempotent-by-key",
  "abort-run": "externally-visible",
  // @req FR-NODE-250 AC-3 — a node's completion action, performed by the host outside the run.
  "node-complete-action": "externally-visible",
  halt: null
} as const satisfies Record<string, RecoveryClass | null>;

export type VerbName = keyof typeof VERB_RECOVERY_CLASS;
export const VERBS = Object.keys(VERB_RECOVERY_CLASS) as VerbName[];

/** The gate a run ends under when a person takes it over; the only abort line that carries `takeover`. @req FR-NODE-351 */
export const HUMAN_TAKEOVER_GATE = "human-takeover";

/** The steps a takeover may name: every journal verb except the two that end a run rather than do a step of it. */
export const TAKEOVER_STEPS: readonly string[] = VERBS.filter((verb) => verb !== "abort-run" && verb !== "halt");

export interface Takeover {
  completed: string[];
  remaining: string[];
}

/**
 * What is wrong with a takeover's two step lists, or null when nothing is: each a list of distinct
 * takeover steps, `remaining` naming at least one, and no step in both. Shared by `run abort`, which
 * checks the options before it touches the journal, and the journal validation, which checks every
 * writer. @req FR-NODE-351 AC-2, AC-3
 */
export function takeoverProblem(completed: unknown, remaining: unknown, names: readonly [string, string] = ["completed", "remaining"]): string | null {
  for (const [name, list] of [[names[0], completed], [names[1], remaining]] as const) {
    if (!Array.isArray(list) || list.some((step) => typeof step !== "string")) return `${name} is not a list of steps`;
    const unknown = list.find((step) => !TAKEOVER_STEPS.includes(step));
    if (unknown !== undefined) return `${name} names ${unknown === "" ? "an empty entry" : `"${unknown}"`}, which is not a step (a journal verb other than abort-run and halt)`;
    const repeated = list.find((step, index) => list.indexOf(step) !== index);
    if (repeated !== undefined) return `${name} names "${repeated}" twice`;
  }
  if ((remaining as string[]).length === 0) return `${names[1]} names no step: a run with nothing left was not taken over`;
  const both = (completed as string[]).find((step) => (remaining as string[]).includes(step));
  return both === undefined ? null : `"${both}" is both completed and remaining`;
}

/**
 * @req FR-NODE-163 — the verb set a resume card is checked against, which the shipped skill body
 * declares one `§V.<verb>` section per member of. From 4.0.0 no verb is deferred, so the journal's
 * vocabulary and the resume vocabulary are one set. @req FR-NODE-213 AC-5
 */
export function isVerb(value: string): value is VerbName {
  return Object.prototype.hasOwnProperty.call(VERB_RECOVERY_CLASS, value);
}

export function recoveryClassOf(verb: string): RecoveryClass | null {
  return isVerb(verb) ? VERB_RECOVERY_CLASS[verb] : null;
}

// ---------------------------------------------------------------------------------------------
// Proofs, dispositions and the rest of the closed vocabularies
// ---------------------------------------------------------------------------------------------

/** 05 §4.5, ordered by trust. */
export const PROOF_KINDS = ["git-ancestor", "git-ref", "git-trailer", "digest", "mcp-state", "fs-exists", "journal"] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];

/**
 * The five kinds recomputable without the journal. @req FR-NODE-152 — a verdict-bearing line needs at
 * least one of these; `fs-exists` is absent because a file's presence witnesses no verdict.
 */
export const EXTERNAL_PROOF_KINDS = ["git-ancestor", "git-ref", "git-trailer", "digest", "mcp-state"] as const;
export type ExternalProofKind = (typeof EXTERNAL_PROOF_KINDS)[number];

/**
 * 05 §5.2 — re-exported from `conflict.ts`, which owns both vocabularies because `analyzeConflicts`
 * is what produces a reason and `resolveRecipeKind` is what ranks a kind.
 *
 * Both were restated here and both had drifted, which makes them the third and fourth instance of
 * the failure the `REASON_CLASSES` comment below documents. The copy carried **ten** reasons against
 * the owner's eleven — `learned-coupling`, a live member of `SAME_LANE_REASONS`, was missing — and
 * `RECIPE_KINDS` was set-equal but in a **different order**, which is not cosmetic: `resolveRecipeKind`
 * picks the most restrictive kind by `RECIPE_KINDS.indexOf`, so the order is the ranking.
 *
 * Neither copy had a consumer under `src/` — `lane-plan.ts` imports both from `conflict.ts` — so the
 * drift was latent rather than live. What it would have reached is `FR-NODE-129`'s parity harness,
 * which imports them from here: the check that exists to catch drift was wired to the drifted side.
 */
export { CONFLICT_REASONS, RECIPE_KINDS, type ConflictReason, type RecipeKind } from "./conflict.js";

/** waves-event.md §2.4 — the closed reason a top-level section is out of every wave's scope. */
export const EXCLUSION_CLASSES = ["already-implemented", "superseded", "external-ownership", "user-excluded", "non-normative"] as const;
export type ExclusionClass = (typeof EXCLUSION_CLASSES)[number];

/**
 * waves-event.md §2.3 — why an unresolved finding is still open at termination.
 *
 * Re-exported from `issue-ledger.ts`, which owns the vocabulary because `deferIssue` is what refuses
 * a value outside it. It was restated here and had already drifted: this copy carried six values
 * while the shipped `waves-event.md` v1.4.0 carries eight, so `oscillation` and `budget-exhausted` —
 * the two the orchestrator's own oscillation and budget stops write — were diagnosed as invalid by
 * `waves-validate`. Two spellings of one vocabulary is how that happens.
 */
export { DEFERRAL_REASON_CLASSES as REASON_CLASSES, type DeferralReasonClass as ReasonClass } from "./issue-ledger.js";

/** 05 §8 — the wave-boundary issue vocabulary, owned by the module whose predicates enforce it. */
export { ISSUE_CLASSES, type IssueClass } from "./issue-ledger.js";

/** 05 §3.4's closed seven-value lane-manifest status enum. */
export const MANIFEST_STATUSES = [
  "complete",
  "complete-unreported",
  "dead",
  "lease-breach-requested",
  "needs-user",
  "design-refuted",
  "no-response"
] as const;
export type ManifestStatus = (typeof MANIFEST_STATUSES)[number];

/**
 * 05 §4.2 — a lane leaving the run without merging. Every member is terminal. @req FR-NODE-107 AC-2 —
 * `demoted` and `coupling-reset` left in 4.0.0 with the handoff layer and the stage coupling check.
 */
export const LANE_DISPOSITION_KINDS = ["quarantined", "refuted"] as const;
export type LaneDispositionKind = (typeof LANE_DISPOSITION_KINDS)[number];

/**
 * @req FR-NODE-107 AC-2, FR-NODE-213 AC-6 — the two kinds that left in 4.0.0. A line below
 * {@link FIRST_4_0_0_SCHEMA_VERSION} was written under the four-value enum and keeps it: its
 * `demoted` or `coupling-reset` is still terminal, and reading it as invalid would re-dispatch a lane
 * that left the run.
 */
export const LANE_DISPOSITION_KINDS_RETIRED_IN_4_0_0 = ["demoted", "coupling-reset"] as const;
export type RetiredLaneDispositionKind = (typeof LANE_DISPOSITION_KINDS_RETIRED_IN_4_0_0)[number];

/** @req FR-NODE-163, FR-NODE-213 AC-5 — the verbs 4.0.0 retired or renamed (`plan-wave` became `sds-wave`). */
export const VERBS_RETIRED_IN_4_0_0 = ["plan-wave", "author-handoff", "verify-handoff", "commit-dispatch-base", "execute-unit", "run-serial-epilogue"] as const;

/** waves-event.md §2.3 — the verdict a `verification` object records. */
export const VERIFICATION_VERDICTS = ["in-progress", "pass", "fail-residual", "fail-cap"] as const;
export type VerificationVerdict = (typeof VERIFICATION_VERDICTS)[number];

/**
 * @req FR-NODE-188 — what a run-closing record says about the review loop that covered it.
 *
 * `residual` and `skipped-run-halted` are recordable but do not discharge the obligation: the first
 * is a review that ran and still found CRITICAL or HIGH, the second a run that halted after commits
 * landed, and neither is a run that may report itself complete. `not-applicable-empty-window` is the
 * branch that keeps the gate's predicate honest — a run that wrote no code owes no review, and
 * without it the gate would fire on every requirements-only run, which the orchestrator's own gate
 * table names as worse than omitting the gate.
 */
export const TERMINAL_REVIEW_VERDICTS = [
  "pass",
  "residual",
  "not-applicable-empty-window",
  "skipped-run-halted"
] as const;
export type TerminalReviewVerdict = (typeof TERMINAL_REVIEW_VERDICTS)[number];

/** The verdicts a run-closing record may carry while still recording completion. */
export const TERMINAL_REVIEW_DISCHARGING_VERDICTS: readonly TerminalReviewVerdict[] = [
  "pass",
  "not-applicable-empty-window"
];

/**
 * `evaluateRound`'s verdict vocabulary (05 §10.1). Deliberately wider than the journal's: `invalid`
 * is a round the denominator mismatch voided, which consumes the cap without failing the round, and
 * `pass-with-residual` is Normal's early exit.
 */
export const ROUND_VERDICTS = ["pass", "pass-with-residual", "fail-residual", "fail-cap", "invalid"] as const;
export type RoundVerdict = (typeof ROUND_VERDICTS)[number];

/** @req FR-NODE-144 — supplied by the caller, never inferred from the round's other fields. */
export const LOOP_MODES = ["normal", "max", "mini", "explicit"] as const;
export type LoopMode = (typeof LOOP_MODES)[number];

/**
 * The consecutive clean rounds each mode requires, from `kiwi-wave-master §5.5.4`, which
 * `waves-event.md` names as the SSOT for the value. `mini` and `explicit` vary the cap, not the gate,
 * so they carry Normal's requirement.
 */
export const REQUIRED_CLEAN_STREAK: Record<LoopMode, number> = { normal: 1, max: 2, mini: 1, explicit: 1 };

/**
 * The execution profiles a run may declare on a round. `etc-local-llm` is the etc single-worker
 * profile (`skills/etc/_shared/kiwi/local-llm-profile.md`), which requires three consecutive clean
 * evaluations. @req FR-NODE-264
 */
export const EXECUTION_PROFILES = ["etc-local-llm"] as const;
export type ExecutionProfile = (typeof EXECUTION_PROFILES)[number];

const PROFILE_CLEAN_STREAK: Record<ExecutionProfile, number> = { "etc-local-llm": 3 };

/**
 * The consecutive clean rounds a round needs: its mode's, raised to its profile's when one is given.
 * @req FR-NODE-264 AC-1 AC-2
 */
export function requiredCleanStreak(mode: LoopMode, profile?: ExecutionProfile): number {
  const byMode = REQUIRED_CLEAN_STREAK[mode];
  return profile === undefined ? byMode : Math.max(byMode, PROFILE_CLEAN_STREAK[profile]);
}

/**
 * The distinct verifiers a round must name: one, and two under `--max`. `mini` and `explicit` vary
 * the cap, not the verifier count. @req FR-NODE-254 AC-2
 */
export const REQUIRED_VERIFIER_COUNT: Record<LoopMode, number> = { normal: 1, max: 2, mini: 1, explicit: 1 };

/**
 * 05 §4.1 property 1 — the resume card's precondition vocabulary. @req FR-NODE-151 AC-2 — four values
 * since `P-HANDOFF-VERIFIED` left in 4.0.0 with the English handoff documents (FR-FLOW-187 AC-4).
 */
export const CARD_PRECONDITIONS = [
  "P-DESIGN-FROZEN",
  "P-LANE-PLAN-FROZEN",
  "P-WAVE-ISSUES-CLOSED",
  "P-PRIOR-STAGES-INTEGRATED"
] as const;
export type CardPrecondition = (typeof CARD_PRECONDITIONS)[number];

/** @req FR-NODE-151 AC-2 — the card precondition that left in 4.0.0 with the handoff documents. */
export const CARD_PRECONDITIONS_RETIRED_IN_4_0_0 = ["P-HANDOFF-VERIFIED"] as const;

/**
 * 05 §10.1 — `decideAutoGate`'s action vocabulary, registered here so the parity test covers it.
 *
 * Declared on `auto-gate.ts` and re-exported rather than restated. `GateId` is deliberately **not**
 * registered alongside it: this list is asserted set-equal to `waves-event.md`'s field tables, and
 * the v1.4.0 table carries no `gate` field.
 */
export { AUTO_GATE_ACTIONS, type AutoGateAction } from "./auto-gate.js";

/** 05 §4.6's reduction outcomes. */
export const RECONCILIATION_OUTCOMES = [
  "consistent",
  "card-stale",
  "interrupted-external-action",
  "ledger-reconciliation-divergent"
] as const;
export type ReconciliationOutcome = (typeof RECONCILIATION_OUTCOMES)[number];

/** 05 §4.7 — a drift digest's three outcomes. */
export const DRIFT_OUTCOMES = ["match", "stale-not-wrong", "drift"] as const;
export type DriftOutcome = (typeof DRIFT_OUTCOMES)[number];

/**
 * The gates `computeResumeState` can block on. A superset lives in `auto-gate.ts`'s `GateId`; this is
 * the subset resume itself emits, declared here so `ResumeState.blocking` has a closed type without
 * this module depending on the gate census.
 */
export const RESUME_BLOCKING_GATES = [
  "run-invariant-drift",
  "lane-plan-drift",
  "interrupted-external-action",
  "ledger-reconciliation-divergent"
] as const;
export type ResumeBlockingGate = (typeof RESUME_BLOCKING_GATES)[number];

/** 05 §4.6's per-lane classification, first match wins. */
export const LANE_CLASS_NAMES = [
  "lane-possibly-live",
  "lane-quarantined",
  "not-dispatched",
  "lane-collectable",
  "lane-integrable",
  "lane-landed",
  "journal-behind-git",
  "divergent"
] as const;
export type LaneClassName = (typeof LANE_CLASS_NAMES)[number];

/** 05 §4.1 — the writer-enforced hard cap on the serialised resume card. */
export const RESUME_CARD_MAX_BYTES = 8192;

/** The version at and above which `writer` is required, and the terminality rule applies (05 §4.2). */
export const WRITER_REQUIRED_FROM: WavesSchemaVersion = "1.4.0";

// ---------------------------------------------------------------------------------------------
// The event shape
// ---------------------------------------------------------------------------------------------

export interface JournalProof {
  kind: string;
  ref?: string;
}

/**
 * One parsed `waves.jsonl` line. Every schema field is optional because the reader spans five schema
 * versions and a v1.0.0 line carries none of the v1.4.0 additions; the validator is what refuses a
 * field a rule requires.
 *
 * `journalLine` is attached by the parser rather than read from the line — it is provenance, not a
 * journal field, which is why `WAVES_EVENT_FIELDS` below does not list it.
 */
export interface WavesEvent {
  journalLine: number;
  ts?: string;
  schema_version?: string;
  run_id?: string;
  wave?: string;
  order?: number;
  target?: string;
  status?: string;
  summary?: string;
  engine?: string;
  writer?: string;
  event?: string;
  verb?: string;
  stage?: number;
  lane?: string;
  phase?: string;
  proof?: JournalProof | JournalProof[];
  /** The gate that ended the run, on an `abort-run` line. Closed over `GateId`. @req FR-NODE-167 */
  abort_gate?: string;
  /** The steps done and left when a person took the run over, on a `human-takeover` abort line. @req FR-NODE-351 */
  takeover?: unknown;
  /** The 1-based round index, and the mark that makes a line a round record. @req FR-NODE-168 */
  round?: number;
  verification?: Record<string, unknown>;
  design_baseline?: Record<string, unknown>;
  lane_plan?: Record<string, unknown>;
  lane_disposition?: Record<string, unknown>;
  isolation?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * The v1.4.0 field set, per event scope. The parity test asserts this set-equal to `waves-event.md`'s
 * field tables; nothing at runtime reads it, which is the point — it is the contract, as data.
 */
export const WAVES_EVENT_FIELDS = {
  required: ["ts", "schema_version", "run_id", "wave", "order", "target", "status", "summary"],
  optional: [
    // @req FR-NODE-188 — declared because the validator refuses a run-close without it. A field
    // the tool enforces and the contract does not declare is enforced nowhere a reader can see.
    "terminal_review",
    // @req FR-NODE-188 — read by the run-close predicate, so it is declared for the same
    // reason terminal_review is: a field the tool keys on and the contract omits is enforced
    // nowhere a reader can see.
    "outcome",
    "scope",
    "pipeline_run_id",
    "req_ids",
    "notes",
    "phase",
    "verification",
    "design_baseline",
    "constraints_path",
    "srs_authored",
    "diff_window",
    "pipeline_run_ids",
    // @req FR-NODE-213 AC-6 — the wave's SDS id, in place of the plan run id.
    "sds_id",
    "run_diff_window",
    "engine",
    "writer",
    "event",
    "verb",
    "inputs_digest",
    "lane",
    "stage",
    "lane_plan",
    "partition_review",
    "isolation",
    "lane_layer",
    "wave_issues",
    "convergence",
    "allocation",
    "lane_disposition",
    "decision",
    "deadline_at",
    "postmortem",
    "card_digest",
    "proof",
    "strict_grounding",
    // @req FR-NODE-167 — the abort line's own field. `reason_class` was written here verbatim from
    // `--reason`, colliding with the name `verification.residual[]` owns over a different closed
    // vocabulary, and enforced nowhere because it was declared nowhere.
    "abort_gate",
    // @req FR-NODE-351 AC-3 — the steps done and left on a `human-takeover` abort line.
    "takeover",
    // @req FR-NODE-352 AC-4 — the judged work tier, on a `freeze-route` result.
    "tier",
    // @req FR-NODE-168 — the round index, and the field both run-state readers key on to tell a
    // round record from a compliant status assertion. Written today and declared nowhere.
    "round",
    // @req FR-NODE-250 AC-1, AC-2 — the work graph's reference and a node's confirmed DW ids.
    "graph",
    "done_when_confirmed",
    // @req FR-NODE-250 AC-3 — the node-complete-action line's own fields.
    "action_id",
    "completion_ref",
    "attempt",
    "result",
    "error"
  ]
} as const;

/**
 * @req FR-NODE-218 AC-5 — the fields `journal append` requires, per event scope, as data. `ts` is in
 * no set because the tool fills it; `wave` is not in the intent set because run-scope verbs have none.
 * A round record and a run-abort line are composed by `round record` and `run abort` and have no scope
 * here.
 */
export const WAVES_EVENT_REQUIRED_BY_SCOPE = {
  intent: ["event", "schema_version", "run_id", "engine", "verb", "inputs_digest"],
  result: ["event", "schema_version", "run_id", "engine", "verb", "proof"],
  "wave-state": ["schema_version", "run_id", "wave", "order", "target", "status", "summary"]
} as const;

export type WavesEventScope = keyof typeof WAVES_EVENT_REQUIRED_BY_SCOPE;

/**
 * The scope whose required set a caller-assembled line must carry, or `null` for a line no set covers:
 * a round record, a run-abort line, and an `event` outside the two kinds (the validator judges that).
 * @req FR-NODE-218 AC-5
 */
export function eventScopeOf(line: Readonly<Record<string, unknown>>): WavesEventScope | null {
  // @req FR-NODE-250 AC-3 — a node-complete-action line has its own required set, which the validator
  // checks (`node-complete-action-malformed`); its `result` field, not `event`, makes it a result.
  if (line.round !== undefined || line.verb === "abort-run" || line.verb === NODE_COMPLETE_ACTION_VERB) return null;
  if (line.event === undefined) return "wave-state";
  return line.event === "intent" || line.event === "result" ? line.event : null;
}

// ---------------------------------------------------------------------------------------------
// The two rule tables — 05 §10.1
// ---------------------------------------------------------------------------------------------

/**
 * @req FR-NODE-141 — the eleven violation codes, in the order 05 §10.1's table states them. Nine are
 * sourced from `waves-event.md`'s round-record bullets; `fix-in-clean-round` and `cap-exhausted` come
 * from `kiwi-wave-master §5.5.4`.
 */
export const VIOLATION_CODES = [
  "unmapped-design-item",
  "constraint-violation",
  "unapproved-damage",
  "new-regression",
  "no-baseline-nonzero-exit",
  "denominator-mismatch",
  "truncated-residual",
  "complete-without-verification",
  "verification-without-status",
  "fix-in-clean-round",
  "cap-exhausted"
] as const;
export type ViolationCode = (typeof VIOLATION_CODES)[number];

export const JOURNAL_RULE_CODES = [
  "complete-without-latest-pass",
  "cross-run-complete",
  "final-verify-not-passed-complete",
  // @req FR-NODE-188 — the run-close review obligation. The first is the gate both
  // orchestrating skills declare; the other two refuse a record that carries the field but
  // says nothing checkable with it.
  "terminal-review-loop-missing",
  "terminal-review-verdict-outside-vocabulary",
  "terminal-review-window-missing",
  "terminal-review-run-window-missing",
  "terminal-review-window-mismatch",
  "reason-class-outside-vocabulary",
  "exclusion-class-outside-vocabulary",
  "unstamped-writer",
  "journal-version-downgrade",
  "lane-not-terminal",
  "integrated-lane-without-merge-sha",
  "journal-only-verdict",
  "abort-gate-outside-vocabulary",
  // @req FR-NODE-351 AC-3 — a human-takeover abort line without its steps, or steps anywhere else.
  "takeover-malformed",
  // @req FR-NODE-352 AC-4 — a tier outside step, req and orch, or a tier on any line but a freeze-route result.
  "route-tier-invalid",
  // @req FR-NODE-213 AC-6 — a verb, lane disposition or phase 4.0.0 retired, on a 2.0.0 line.
  "vocabulary-retired-in-4-0-0",
  // @req FR-NODE-250 — the work-graph lines.
  "journal-graph-malformed",
  "journal-graph-misplaced",
  "done-when-confirmed-malformed",
  "node-complete-action-malformed"
] as const;
export type JournalRuleCode = (typeof JOURNAL_RULE_CODES)[number];

export type WavesRuleCode = ViolationCode | JournalRuleCode;

export interface WavesRule {
  code: WavesRuleCode;
  /** What the rule refuses, in one sentence. */
  rule: string;
  /** Where the rule comes from, for the citation the parity test resolves. */
  source: string;
  /**
   * Distinctive substrings of the `waves-event.md` §2.3 bullets this rule is drawn from. Absent when
   * the source is outside that bullet list. A snippet that no longer resolves is red, so the anchor
   * is maintained with the contract rather than drifting behind a line number.
   */
  sourceBullets?: readonly string[];
  /**
   * `diagnostic` rules emit their code; `by-construction` rules are enforced by the parser's run
   * filter and have no diagnostic to emit. Stating this is what stops a test asserting a code that
   * can never be produced.
   */
  enforcement: "diagnostic" | "by-construction";
  /** Which module produces the code. `round` codes need a mode or a fix flag no journal line carries. */
  producer: "journal" | "round";
}

export const VIOLATION_RULES: readonly WavesRule[] = [
  {
    code: "unmapped-design-item",
    rule: "one design_layer.unmapped entry forbids ALL_MATCH",
    source: "waves-event.md §2.3",
    sourceBullets: ["`design_layer.unmapped` 에 **1건이라도**"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "constraint-violation",
    rule: "one constraint_layer.violations entry forbids ALL_MATCH",
    source: "waves-event.md §2.3",
    sourceBullets: ["`constraint_layer.violations` 에 **1건이라도** 항목이 있으면"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "unapproved-damage",
    rule: "one preservation_layer row with verdict unapproved-damage forbids pass",
    source: "waves-event.md §2.3",
    sourceBullets: ["`preservation_layer.rows` 에 `verdict` 가 `unapproved-damage`"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "new-regression",
    rule: "failing_tests not a subset of baseline_failing_tests forbids pass",
    source: "waves-event.md §2.3",
    sourceBullets: ["`regression.failing_tests` 가 `baseline_failing_tests` 의 부분집합이 아니면"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "no-baseline-nonzero-exit",
    rule: "with no baseline captured, a pass requires exit_code 0",
    source: "waves-event.md §2.3",
    sourceBullets: ["기준선 **캡처에 실패**해"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "denominator-mismatch",
    rule: "an UNDECLARED enumerated count differing from frozen_denominator invalidates the round",
    source: "waves-event.md §2.3",
    // The second anchor is the `invalid_round` bullet: the rule is drawn from it too, because that
    // bullet is what says a declared void round is not refused. @req FR-NODE-170 AC-1
    sourceBullets: ["열거한 **행 수**가 `frozen_denominator`", "`invalid_round` 은 그 라운드가 **무효**임을"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "truncated-residual",
    rule: "residual and unmapped are complete, never truncated",
    source: "waves-event.md §2.3",
    sourceBullets: ["`residual` 은 **전량**이어야 하며", "`unmapped` 은 **전량**이어야 하며"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "complete-without-verification",
    rule: "a complete with no verification object reads as unverified, not as clean",
    source: "waves-event.md §2.3",
    sourceBullets: ["`complete` 이벤트에 `verification` 이 **부재**하면"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "verification-without-status",
    rule: "verification is evidence, not authority: a verification-bearing line needs a valid status",
    source: "waves-event.md §2.3",
    sourceBullets: ["`verification` 은 **증거일 뿐 권한이 아니다**"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "fix-in-clean-round",
    rule: "a round that applied a fix cannot be the passing round",
    source: "kiwi-wave-master §5.5.4",
    enforcement: "diagnostic",
    producer: "round"
  },
  {
    code: "cap-exhausted",
    rule: "reaching the cap is not a pass",
    source: "kiwi-wave-master §5.5.4",
    enforcement: "diagnostic",
    producer: "journal"
  }
];

export const JOURNAL_RULES: readonly WavesRule[] = [
  {
    code: "complete-without-latest-pass",
    rule: "a complete needs its own run's own wave's latest wave-verify record to have verdict pass",
    source: "waves-event.md §3",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "cross-run-complete",
    rule: "run scoping carries no version exemption: another run's complete is never this run's",
    source: "waves-event.md §4",
    enforcement: "by-construction",
    producer: "journal"
  },
  {
    code: "final-verify-not-passed-complete",
    rule: "a final-verify that did not pass is written status=failed, never complete",
    source: "waves-event.md §3",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "reason-class-outside-vocabulary",
    rule: "a residual reason_class outside the closed vocabulary",
    source: "waves-event.md §2.3",
    sourceBullets: ["`reason_class` ∈ `draft-stability-skip`"],
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "exclusion-class-outside-vocabulary",
    rule: "an out_of_scope exclusion_class outside the closed vocabulary",
    source: "waves-event.md §2.4",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "unstamped-writer",
    rule: "writer is required on a 1.4.0 or higher line",
    source: "05 §4.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "journal-version-downgrade",
    rule: "a lower schema_version after a 1.4.0 line in the same run",
    source: "05 §4.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "lane-not-terminal",
    rule: "on a complete or final-verify line only, every lane of lane_plan has a terminal state",
    source: "05 §4.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "integrated-lane-without-merge-sha",
    rule: "on a complete or final-verify line only, an integrated lane carries a merge_sha",
    source: "05 §4.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "journal-only-verdict",
    rule: "a verdict-bearing line carrying proofs needs one externally recomputable kind",
    source: "05 §4.5",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    // No `sourceBullets`: the field is declared in §2.2's table, and the anchor set the parity test
    // resolves is the §2.3 bullet list. `exclusion-class-outside-vocabulary` is the same shape.
    code: "abort-gate-outside-vocabulary",
    rule: "an abort_gate outside the GateId vocabulary — error on the newest line, warning on history",
    source: "waves-event.md §2.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "takeover-malformed",
    rule: "a human-takeover abort line without takeover, a takeover on any other line, or a takeover whose step lists break the takeover rules — error on the newest line, warning on history",
    source: "FR-NODE-351 AC-3",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "route-tier-invalid",
    rule: "a tier outside step, req and orch, or a tier on any line but a freeze-route result — error on the newest line, warning on history",
    source: "FR-NODE-352 AC-4",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    // A retired gate is not here: FR-NODE-167 AC-4 keeps it under `abort-gate-outside-vocabulary`.
    code: "vocabulary-retired-in-4-0-0",
    rule: "a verb, lane_disposition.kind or phase 4.0.0 retired, on a 2.0.0 or later line — error on the newest line, warning on history",
    source: "FR-NODE-213 AC-6",
    enforcement: "diagnostic",
    producer: "journal"
  },
  // The four work-graph rules, positional like the two above. @req FR-NODE-250
  {
    code: "journal-graph-malformed",
    rule: "a graph that is not {path, digest} with a sha256 hex digest, or a redecompose line without one — error on the newest line, warning on history",
    source: "FR-NODE-250 AC-1, AC-2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "journal-graph-misplaced",
    rule: "a graph on a line that is neither the run's first graph line nor a redecompose line — error on the newest line, warning on history",
    source: "FR-NODE-250 AC-1",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "done-when-confirmed-malformed",
    rule: "a done_when_confirmed that is not a list of DW-<n> ids — error on the newest line, warning on history",
    source: "FR-NODE-250 AC-1",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "node-complete-action-malformed",
    rule: "a node-complete-action line missing wave, action_id, completion_ref or attempt, or with a result outside sent/failed/waived or a non-string error — error on the newest line, warning on history",
    source: "FR-NODE-250 AC-3",
    enforcement: "diagnostic",
    producer: "journal"
  },
  // The five terminal-review rules. Declaring a code in `JOURNAL_RULE_CODES` and not here exempts it
  // from the fixture harness whose denominator is these tables — the rule ships, the union accepts
  // it, and nothing ever demands the violating-plus-legal pair every other journal rule pays for.
  // @req FR-NODE-188
  {
    code: "terminal-review-loop-missing",
    rule: "a run-closing record that reports completion needs a terminal_review whose verdict discharges it",
    source: "waves-event.md §2.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "terminal-review-verdict-outside-vocabulary",
    rule: "a terminal_review verdict outside the closed four",
    source: "waves-event.md §2.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "terminal-review-window-missing",
    rule: "a terminal_review carrying no base/head window of its own",
    source: "waves-event.md §2.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "terminal-review-run-window-missing",
    rule: "a final-verify close stating a terminal_review window with no run_diff_window to check it against",
    source: "waves-event.md §2.2",
    enforcement: "diagnostic",
    producer: "journal"
  },
  {
    code: "terminal-review-window-mismatch",
    rule: "a terminal_review window that does not start where the run window on its own line starts",
    source: "waves-event.md §2.2",
    enforcement: "diagnostic",
    producer: "journal"
  }
];

/**
 * The `waves-event.md` §2.3 bullets that are deliberately *not* violation sources: three state that a
 * denominator is fixed externally, one requires an empty-array artifact, one describes a cross-wave
 * carry-forward field. Declared so the parity test can assert that every measured bullet is either
 * cited by a rule or listed here — a new bullet lands in neither and fails.
 */
export const WAVES_EVENT_NON_VIOLATION_BULLETS = [
  "`design_layer.expected` 는 그 wave 의 `design_items` 길이로",
  "`constraint_layer.expected` 는 최신 `constraints_path`",
  "이벤트의 `design_layer.expected` 는 모든 wave",
  "제약이 선언되지 않은 run 도 **빈 배열**",
  "`cross_wave` 가 `true` 인 항목은"
] as const;

// ---------------------------------------------------------------------------------------------
// Small shared predicates
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// The work-graph lines — FR-NODE-250
// ---------------------------------------------------------------------------------------------

/** The phase a work-graph redecomposition line carries. @req FR-NODE-250 AC-2 */
export const REDECOMPOSE_PHASE: WavePhase = "redecompose";

/** @req FR-NODE-250 AC-3 */
export const NODE_COMPLETE_ACTION_VERB: VerbName = "node-complete-action";

/** The fields a node-complete-action line must carry beyond the line stamp. @req FR-NODE-250 AC-3 */
export const NODE_COMPLETE_ACTION_REQUIRED = ["wave", "action_id", "completion_ref", "attempt"] as const;

/** A result line's closed outcome; a line without `result` is the intent. @req FR-NODE-250 AC-3 */
export const NODE_COMPLETE_ACTION_RESULTS = ["sent", "failed", "waived"] as const;
export type NodeCompleteActionResult = (typeof NODE_COMPLETE_ACTION_RESULTS)[number];

/** A done_when id, as the work graph declares it. @req FR-NODE-250 AC-1 */
export const DONE_WHEN_ID = /^DW-[1-9][0-9]*$/;

/** A journal line's reference to the work-graph file it ran from. */
export interface GraphReference {
  readonly path: string;
  /** sha256 of the graph file's bytes, lowercase hex. */
  readonly digest: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * The `graph` value as a reference, or `null` when it is not exactly `{path, digest}` with a non-empty
 * path and a sha256 hex digest. The one reading both the validator and the latest-reference reader use.
 * @req FR-NODE-250 AC-1, AC-2
 */
export function graphReferenceOf(value: unknown): GraphReference | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "path" && key !== "digest")) return null;
  const { path, digest } = record;
  if (typeof path !== "string" || path.length === 0 || typeof digest !== "string" || !SHA256_HEX.test(digest)) return null;
  return { path, digest };
}

/** The schema version the first 4.0.0 lines carry. @req FR-NODE-213 AC-6 */
export const FIRST_4_0_0_SCHEMA_VERSION = "2.0.0";

/** A line's schema version; a line that carries none was written under 1.0.0. */
export function schemaVersionOf(event: WavesEvent): string {
  return typeof event.schema_version === "string" ? event.schema_version : "1.0.0";
}

/**
 * @req FR-NODE-213 AC-6 — whether a line was written before 4.0.0, so it keeps the vocabulary it was
 * written under rather than being re-validated against the 4.0.0 contract.
 */
export function writtenBefore400(event: WavesEvent): boolean {
  return compareSchemaVersions(schemaVersionOf(event), FIRST_4_0_0_SCHEMA_VERSION) < 0;
}

/** Compares two dotted SemVer-ish schema versions. Returns <0, 0 or >0. */
export function compareSchemaVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10));
  const right = b.split(".").map((part) => Number.parseInt(part, 10));
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** `wave-{n}` -> n. `"all"` and anything unparseable -> null, which is what excludes run-scope lines. */
export function waveNumber(wave: string | undefined): number | null {
  if (typeof wave !== "string") return null;
  const match = /^wave-(\d+)$/.exec(wave);
  if (!match) return null;
  return Number.parseInt(match[1] as string, 10);
}

/**
 * Whether two wave names name the same wave, read by {@link waveNumber}: `wave-01` is `wave-1`. The one
 * judgment every reader that joins a journal line to a work-graph node makes, so a line the status
 * reader attributes to a node is that node's line everywhere. @req IR-CLI-113 AC-1, IR-CLI-114 AC-3,
 * FR-NODE-251 AC-3, FR-NODE-246 AC-9
 */
export function sameWave(left: string | undefined, right: string | undefined): boolean {
  const number = waveNumber(left);
  return number !== null && number === waveNumber(right);
}
