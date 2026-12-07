// @req FR-NODE-113 — `routing/route.lock.json`, the decision of record
// (`docs/research/kiwi-orchestrator/09.routing-design.md` §9.2, §9.3, §9.5).
//
// `computeRoute` runs exactly once per run. A resumed session has no conversation and no investigators,
// and several probe fields are subagent-derived and not reproducible across a compaction, so a
// recomputation could legally produce a different rung and switch ladders mid-run. The lock is
// content-addressed into the resume card's `frozen.route`, and hence into `invariant_digest`, so a
// post-freeze byte change surfaces as `run-invariant-drift` rather than as a silent second rung.
//
// Writing the lock to disk is the orchestrator's job; this module only builds and addresses it.

import { createHash } from "node:crypto";
import { CLASSIFIER_VERSION, type RouteDecision, type RouteDecisive, type RouteProbe, type RouteRemoval, type Rung } from "./route.js";

export const ROUTE_LOCK_SCHEMA_VERSION = "1.0.0";

/** The gate whose ballot decides which of the classifier's two survivors executes (09 §8.1, §8.3). */
export const ROUTE_PROPOSAL_GATE = "route-proposal";

export interface RouteGateResolution {
  rule: string;
  committee_size: number;
  split?: string;
  marked_by?: string;
}

export interface RouteGateRow {
  gate_id: string;
  severity: string;
  /**
   * 09 §8.3 rule 1: the record names a **selection**, never a rung. `freezeRoute` resolves it against
   * the decision, so no surface can introduce a rung the classifier did not produce.
   */
  selected: "proposed" | "alternative";
  decided_by?: "user" | "committee" | null;
  options?: string[];
  recommended?: boolean;
  withheld_because?: string[];
  resolution: RouteGateResolution;
}

/**
 * `routing/route-gate.json` (09 §8.3, §9.1) — the one input `computeRoute` cannot produce.
 *
 * `run_id`, `probe_path` and `decided_at` ride here rather than being derived: `freezeRoute` is pure, so
 * it has no clock to read `decided_at` from and no filesystem to learn where the probe was written, and
 * a lock that is not reproducible from its inputs cannot be the no-op redo §9.4 promises.
 */
export interface RouteGateRecord {
  schema_version: string;
  run_id: string;
  probe_path: string;
  probe_digest: string;
  decided_at: string;
  gates: RouteGateRow[];
  /** The model's or the user's work judgement, checked by `routeJudgementViolations`. @req FR-NODE-352 */
  judgement?: unknown;
}

/** @req FR-NODE-352 — how a run is carried out: `step` is the R-STEP rung, `req` and `orch` run the R-ORCH rung. */
export const WORK_TIERS = ["step", "req", "orch"] as const;

export type WorkTier = (typeof WORK_TIERS)[number];

/** The floor the model cannot overrule, in the order the codes are written. @req FR-NODE-352 AC-2 */
export const JUDGEMENT_FLOOR_CODES = ["D2", "S10", "irreversible"] as const;

export type JudgementFloorCode = (typeof JUDGEMENT_FLOOR_CODES)[number];

export interface RouteJudgementInput {
  tier: WorkTier;
  reasons: string[];
  decided_by: "model" | "user";
  irreversible?: boolean;
}

export interface RouteJudgement {
  tier: WorkTier;
  reasons: string[];
  decided_by: "model" | "user";
  floor_codes: JudgementFloorCode[];
}

/** The refusal `route freeze` gives a judgement that is malformed, or that the floor or the frozen rung forbids. */
export const ROUTE_JUDGEMENT_REFUSED = "route-judgement-refused";

export interface RouteJudgementViolation {
  code: "judgement-malformed" | "judgement-floor" | "judgement-rung-mismatch";
  message: string;
  floor_codes?: JudgementFloorCode[];
  remedy: string;
}

const TIERS_BY_RUNG: Record<Rung, readonly WorkTier[]> = { "R-STEP": ["step"], "R-ORCH": ["req", "orch"] };

function malformations(judgement: unknown): string[] {
  if (typeof judgement !== "object" || judgement === null || Array.isArray(judgement)) return ["judgement must be an object"];
  const record = judgement as Record<string, unknown>;
  const problems: string[] = [];
  if (!WORK_TIERS.includes(record.tier as WorkTier)) problems.push(`tier must be one of ${WORK_TIERS.join(", ")}`);
  const reasons = record.reasons;
  if (!Array.isArray(reasons) || reasons.length === 0 || reasons.some((reason) => typeof reason !== "string" || reason.trim() === "")) {
    problems.push("reasons must be a non-empty list of non-empty strings");
  }
  if (record.decided_by !== "model" && record.decided_by !== "user") problems.push("decided_by must be model or user");
  if ("irreversible" in record && typeof record.irreversible !== "boolean") problems.push("irreversible must be a boolean when present");
  return problems;
}

/** @req FR-NODE-352 AC-2 — from the probe and the judgement alone, in `JUDGEMENT_FLOOR_CODES` order. */
export function judgementFloor(probe: RouteProbe, judgement: RouteJudgementInput): JudgementFloorCode[] {
  const codes: JudgementFloorCode[] = [];
  if (probe.externalPaths.length > 0) codes.push("D2");
  if (probe.blockedStability.length > 0) codes.push("S10");
  if (judgement.irreversible === true) codes.push("irreversible");
  return codes;
}

/**
 * @req FR-NODE-352 AC-3 — the model judges and the tool keeps the judgement's shape, its fit to the
 * frozen rung and the floor. An absent judgement is no violation: the lock then records none.
 */
export function routeJudgementViolations(probe: RouteProbe, rung: Rung, judgement: unknown): RouteJudgementViolation[] {
  if (judgement === undefined) return [];
  const problems = malformations(judgement);
  if (problems.length > 0) {
    return [{ code: "judgement-malformed", message: problems.join("; "), remedy: "Write judgement as {tier: step|req|orch, reasons: [why], decided_by: model|user, irreversible?: boolean} and freeze again." }];
  }
  const valid = judgement as RouteJudgementInput;
  const violations: RouteJudgementViolation[] = [];
  if (!TIERS_BY_RUNG[rung].includes(valid.tier)) {
    violations.push({
      code: "judgement-rung-mismatch",
      message: `tier ${valid.tier} does not run the frozen rung ${rung}`,
      remedy: `On ${rung} the tier is ${TIERS_BY_RUNG[rung].join(" or ")}; judge again within that and freeze again.`
    });
  }
  const floor = judgementFloor(probe, valid);
  if (valid.tier === "req" && floor.length > 0) {
    violations.push({
      code: "judgement-floor",
      message: `the req tier is closed by ${floor.join(", ")}`,
      floor_codes: floor,
      remedy: "Judge the run orch: a run that writes outside the repository, touches a requirement of blocked stability or does irreversible work takes the staged path."
    });
  }
  return violations;
}

export interface RouteLockGate {
  gate_id: string;
  severity: string;
  options: string[];
  recommended: boolean;
  withheld_because: string[];
  resolution: RouteGateResolution;
}

export interface RouteLock {
  schema_version: string;
  classifier_version: string;
  run_id: string;
  rung: Rung;
  proposed_rung: Rung;
  overridden_by: "user" | "committee" | null;
  decisive: RouteDecisive | null;
  removed: RouteRemoval[];
  alternative: Rung | null;
  work_mode: { value: string; source: string; divergence: string | null };
  gates: RouteLockGate[];
  probe_path: string;
  probe_digest: string;
  decided_at: string;
  /** Present only when the gate record carried one, so a lock frozen without it keeps its bytes. @req FR-NODE-352 AC-1 */
  judgement?: RouteJudgement;
}

/** The `frozen.route` block of the resume card (09 §9.3). */
export interface FrozenRoute {
  rung: Rung;
  lock: string;
  probe_digest: string;
}

export interface RouteDrift {
  code: "run-invariant-drift";
  field: "probe_digest" | "lock";
  recorded: string;
  observed: string;
}

/**
 * 09 §4.3. The work-mode is never neutralised and never mutated by the router; where the executed rung
 * and the persisted mode disagree, the lock records which of the four cases this run is.
 */
function modeDivergence(probe: RouteProbe, rung: Rung, removed: readonly RouteRemoval[]): string | null {
  if (rung === "R-STEP") return probe.mode === "tdd" ? null : "step-rung-requires-mode-switch";
  if (probe.mode !== "tdd") return null;
  // Mode `tdd` on `R-ORCH`: conformance when D1–D4 removed the step rung (`kiwi-pipeline` §2.7.2 keeps
  // those on the sdd chain regardless of mode). With two rungs the step rung cannot lose on order, so a
  // surviving step rung reaches `R-ORCH` only through the gate's alternative. @req FR-NODE-212 AC-1
  return removed.some((entry) => entry.rung === "R-STEP") ? "step-rung-removed" : "step-rung-overridden";
}

/** The rung the gate record selects from the classifier's two survivors (09 §8.3 rule 1). */
export function selectedRung(decision: RouteDecision, gate: RouteGateRecord): Rung {
  const selected = gate.gates.find((row) => row.gate_id === ROUTE_PROPOSAL_GATE)?.selected ?? "proposed";
  if (selected !== "alternative") return decision.rung;
  if (decision.alternative === null) {
    throw new Error(`${ROUTE_PROPOSAL_GATE} selected the alternative, but the classifier produced no alternative rung`);
  }
  return decision.alternative;
}

/**
 * @req FR-NODE-113 — the lock, from the classifier's outputs plus the gate-resolution record.
 *
 * `RouteDecision` is a closed field set and carries none of `proposed_rung`, `overridden_by` or
 * `gates[].resolution`, which is why the gate record is a separate argument rather than a wider decision.
 */
export function freezeRoute(probe: RouteProbe, decision: RouteDecision, gate: RouteGateRecord): RouteLock {
  const proposal = gate.gates.find((row) => row.gate_id === ROUTE_PROPOSAL_GATE);
  const selected = proposal?.selected ?? "proposed";
  const rung = selectedRung(decision, gate);
  const ballot = [decision.rung, decision.alternative ?? "abort"];

  return {
    schema_version: ROUTE_LOCK_SCHEMA_VERSION,
    classifier_version: CLASSIFIER_VERSION,
    run_id: gate.run_id,
    rung,
    proposed_rung: decision.rung,
    overridden_by: selected === "alternative" ? (proposal?.decided_by ?? null) : null,
    decisive: decision.decisive,
    removed: decision.removed,
    alternative: decision.alternative,
    work_mode: { value: probe.mode, source: probe.modeSource, divergence: modeDivergence(probe, rung, decision.removed) },
    gates: gate.gates.map((row) => ({
      gate_id: row.gate_id,
      severity: row.severity,
      options: row.options ?? (row.gate_id === ROUTE_PROPOSAL_GATE ? ballot : []),
      recommended: row.gate_id === ROUTE_PROPOSAL_GATE ? decision.recommended : (row.recommended ?? false),
      withheld_because: row.gate_id === ROUTE_PROPOSAL_GATE ? decision.withheld_because : (row.withheld_because ?? []),
      resolution: row.resolution
    })),
    probe_path: gate.probe_path,
    probe_digest: gate.probe_digest,
    decided_at: gate.decided_at,
    ...(gate.judgement === undefined ? {} : { judgement: recordedJudgement(probe, gate.judgement as RouteJudgementInput) })
  };
}

/** The judgement as the lock records it; the caller has already refused one `routeJudgementViolations` rejects. */
function recordedJudgement(probe: RouteProbe, judgement: RouteJudgementInput): RouteJudgement {
  return { tier: judgement.tier, reasons: [...judgement.reasons], decided_by: judgement.decided_by, floor_codes: judgementFloor(probe, judgement) };
}

/** The refusal `route freeze` gives a gate record that took the fast path the classifier did not open. */
export const ROUTE_GATE_FASTPATH_WITHHELD = "route-gate-fastpath-withheld";

export interface RouteGateFastpathViolation {
  gate_id: string;
  selected: "proposed" | "alternative";
  rule: string;
  recommended: boolean;
  withheld_because: string[];
  remedy: string;
}

/**
 * @req FR-NODE-339 AC-1 — recommended-fastpath adopts the recommended option with no deliberation, so it
 * stands only where the classifier recommended the proposal and the record selected it. Anything else is
 * an undeliberated choice written into the lock as though it had been recommended.
 */
export function routeGateFastpathViolations(decision: RouteDecision, gate: RouteGateRecord): RouteGateFastpathViolation[] {
  return gate.gates
    // The user's own answer is a decision, not the undeliberated fast path, whatever rule it carries.
    .filter((row) => row.gate_id === ROUTE_PROPOSAL_GATE && row.resolution?.rule === "recommended-fastpath" && row.decided_by !== "user")
    .filter((row) => !decision.recommended || row.selected === "alternative")
    .map((row) => ({
      gate_id: row.gate_id,
      selected: row.selected,
      rule: row.resolution.rule,
      recommended: decision.recommended,
      withheld_because: decision.withheld_because,
      remedy:
        "recommended-fastpath applies only to a recommended proposal that is selected. Decide this gate by the user's answer " +
        '(decided_by "user"), or under --auto by the decision committee (resolution.rule "majority", decided_by "committee"), ' +
        "then write the gate record again and freeze."
    }));
}

/** The lock's bytes. One function, so the digest and the file can never be taken over different text. */
export function serializeRouteLock(lock: RouteLock): string {
  return `${JSON.stringify(lock, null, 2)}\n`;
}

export function routeLockDigest(lock: RouteLock): string {
  return `sha256:${createHash("sha256").update(serializeRouteLock(lock), "utf8").digest("hex")}`;
}

/** @req FR-NODE-113 — what the resume card records, so `invariant_digest` covers the route (09 §9.3). */
export function frozenRouteEntry(lockPath: string, lock: RouteLock): FrozenRoute {
  return { rung: lock.rung, lock: `${lockPath}@${routeLockDigest(lock)}`, probe_digest: lock.probe_digest };
}

/**
 * @req FR-NODE-113 — 09 §9.5 step 2: **the rung is read, never recomputed.** The frozen entry is the
 * whole input, so the resume path has no probe in reach and cannot re-judge even by accident.
 */
export function resumeRung(frozen: FrozenRoute): Rung {
  return frozen.rung;
}

/** @req FR-NODE-113 — 09 §9.5 step 3. A digest that no longer matches is drift, not a reclassification. */
export function checkRouteDrift(frozen: FrozenRoute, observed: { probeDigest: string; lockDigest: string }): RouteDrift | null {
  if (frozen.probe_digest !== observed.probeDigest) {
    return { code: "run-invariant-drift", field: "probe_digest", recorded: frozen.probe_digest, observed: observed.probeDigest };
  }
  const recordedLock = frozen.lock.slice(frozen.lock.lastIndexOf("@") + 1);
  if (recordedLock !== observed.lockDigest) {
    return { code: "run-invariant-drift", field: "lock", recorded: recordedLock, observed: observed.lockDigest };
  }
  return null;
}
