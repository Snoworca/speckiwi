// @req FR-NODE-141, FR-NODE-142, FR-NODE-143, FR-NODE-139, FR-NODE-152 — the journal validator.
//
// Every rule here is mechanical: it reads a recorded object and refuses a shape, never a judgment.
// The two rule tables it implements are declared as data in `journal-schema.ts` so the contract-parity
// class can enumerate them by measurement rather than against a count.
//
// The validator is hosted by `orchestrate journal append`, which validates on every write, so two
// exclusions are load-bearing (@req FR-NODE-139): an unmatched `intent` is never a diagnostic, and the
// v1.4.0 lane-terminality rule fires only on a wave `complete` or a `final-verify` line. Either one
// applied per line would refuse the very first write of every verb.
import type { Diagnostic, DiagnosticSeverity } from "../types.js";
import { GATE_IDS, GATE_IDS_RETIRED_IN_4_0_0 } from "./auto-gate.js";
import { firstGraphLineIndex, isRoundRecord, isWaveStateLine, type WavesJournalView } from "./waves-journal.js";
import {
  COMPLETION_STATUS,
  DONE_WHEN_ID,
  EVENT_STATUSES,
  EXCLUSION_CLASSES,
  EXTERNAL_PROOF_KINDS,
  LANE_DISPOSITION_KINDS_RETIRED_IN_4_0_0,
  NODE_COMPLETE_ACTION_REQUIRED,
  NODE_COMPLETE_ACTION_RESULTS,
  NODE_COMPLETE_ACTION_VERB,
  REASON_CLASSES,
  REDECOMPOSE_PHASE,
  VERBS_RETIRED_IN_4_0_0,
  VERIFICATION_VERDICTS,
  WAVE_PHASES_RETIRED_IN_4_0_0,
  WRITER_REQUIRED_FROM,
  compareSchemaVersions,
  graphReferenceOf,
  schemaVersionOf,
  sameWave,
  waveNumber,
  writtenBefore400,
  type EventStatus,
  type JournalProof,
  type WavesEvent,
  type WavesRuleCode,
  TERMINAL_REVIEW_VERDICTS,
  TERMINAL_REVIEW_DISCHARGING_VERDICTS,
  HUMAN_TAKEOVER_GATE,
  takeoverProblem,
  type Takeover
} from "./journal-schema.js";

/**
 * A journal diagnostic. `code` is the named violation code rather than an `SRS-*` registry code: the
 * registry catalogues SRS-document diagnostics, and these are journal-contract violations whose names
 * are themselves the contract (05 §10.1's two rule tables).
 */
export interface WavesDiagnostic extends Diagnostic {
  code: WavesRuleCode;
}

// ---------------------------------------------------------------------------------------------
// Reading helpers — every one is total, because a v1.0.0 line carries almost none of these fields.
// ---------------------------------------------------------------------------------------------

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function array(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** The highest schema version anywhere in the run. Run-scoped, because the producer writes the field. */
function runSchemaVersion(view: WavesJournalView): string {
  let highest = "1.0.0";
  for (const event of view.lines) {
    const version = schemaVersionOf(event);
    if (compareSchemaVersions(version, highest) > 0) highest = version;
  }
  return highest;
}

function runIsAtLeast(view: WavesJournalView, version: string): boolean {
  return compareSchemaVersions(runSchemaVersion(view), version) >= 0;
}

function verificationOf(event: WavesEvent): Record<string, unknown> | null {
  return record(event.verification);
}

function verdictOf(event: WavesEvent): string | null {
  const verification = verificationOf(event);
  return verification ? text(verification.verdict) : null;
}

function proofsOf(event: WavesEvent): JournalProof[] {
  // 05 §4.3 writes `proof` singular; AC-2 of FR-NODE-152 requires "one additional proof". One field,
  // normalised in one place, rather than two fields that can disagree.
  const raw: unknown = event.proof;
  const candidates = Array.isArray(raw) ? raw : [raw];
  return candidates
    .map((item) => record(item))
    .filter((item): item is Record<string, unknown> => item !== null)
    .map((item) => ({ kind: String(item.kind ?? ""), ...(typeof item.ref === "string" ? { ref: item.ref } : {}) }));
}

function diagnosticFor(
  code: WavesRuleCode,
  severity: DiagnosticSeverity,
  message: string,
  event: WavesEvent | null,
  details?: unknown
): WavesDiagnostic {
  return {
    code,
    severity,
    message,
    ...(event ? { line: event.journalLine } : {}),
    ...(details !== undefined ? { details } : {})
  };
}

// ---------------------------------------------------------------------------------------------
// Round invariants — the eleven-code table, minus the two a journal line cannot express
// ---------------------------------------------------------------------------------------------

function isSubset(subject: unknown[], of: unknown[]): boolean {
  const superset = new Set(of.map((item) => JSON.stringify(item)));
  return subject.every((item) => superset.has(JSON.stringify(item)));
}

/**
 * @req FR-NODE-141 — the mechanical round invariants of `waves-event.md` §2.3.
 *
 * `fix-in-clean-round` is absent by construction: no journal field records whether a fix was applied
 * in a round, so the rule is enforced by `evaluateRound`, which is given that flag. Recording the
 * absence here is what stops a test asserting a code the journal can never produce.
 */
function checkRoundInvariants(event: WavesEvent, diagnostics: WavesDiagnostic[]): void {
  const verification = verificationOf(event);

  if (event.status === COMPLETION_STATUS && !verification) {
    diagnostics.push(
      diagnosticFor(
        "complete-without-verification",
        "warning",
        "complete event carries no verification object and reads as unverified rather than clean",
        event
      )
    );
    return;
  }
  if (!verification) return;

  // `status` is the only positive completion signal; a verification-bearing line with no valid status
  // leaves `verification` as the sole readable signal, which is the second source of truth :101 refuses.
  const status = text(event.status);
  if (status === null || !(EVENT_STATUSES as readonly string[]).includes(status)) {
    diagnostics.push(
      diagnosticFor("verification-without-status", "error", "verification is evidence, not authority: the line records no valid status", event, {
        status: event.status
      })
    );
  }

  const verdict = verdictOf(event);
  const claimsPass = verdict === "pass";
  const rollUp = text(record(verification.axis_a)?.roll_up ?? null);
  const allMatch = rollUp === "ALL_MATCH";

  const designLayer = record(verification.design_layer);
  const unmapped = array(designLayer?.unmapped) ?? [];
  if (unmapped.length > 0 && allMatch) {
    diagnostics.push(
      diagnosticFor("unmapped-design-item", "error", "an unmapped design item forbids ALL_MATCH", event, { unmapped: unmapped.length })
    );
  }

  const constraintLayer = record(verification.constraint_layer);
  const violations = array(constraintLayer?.violations) ?? [];
  if (violations.length > 0 && allMatch) {
    diagnostics.push(
      diagnosticFor("constraint-violation", "error", "a constraint violation forbids ALL_MATCH", event, { violations: violations.length })
    );
  }

  const preservationRows = array(record(verification.preservation_layer)?.rows) ?? [];
  const damaged = preservationRows.filter((row) => text(record(row)?.verdict ?? null) === "unapproved-damage");
  if (damaged.length > 0 && claimsPass) {
    diagnostics.push(
      diagnosticFor("unapproved-damage", "error", "an unapproved-damage preservation row forbids a pass verdict", event, {
        rows: damaged.length
      })
    );
  }

  const regression = record(verification.regression);
  if (regression && claimsPass) {
    const failing = array(regression.failing_tests) ?? [];
    const baseline = array(regression.baseline_failing_tests);
    if (baseline === null) {
      // With no baseline a new failure cannot be separated from a pre-existing one, so the only
      // passing condition left is a zero exit code.
      if ((count(regression.exit_code) ?? 0) !== 0) {
        diagnostics.push(
          diagnosticFor("no-baseline-nonzero-exit", "error", "no regression baseline was captured and the exit code is not zero", event, {
            exit_code: regression.exit_code
          })
        );
      }
    } else if (!isSubset(failing, baseline)) {
      diagnostics.push(
        diagnosticFor("new-regression", "error", "failing tests are not a subset of the baseline failing tests", event, {
          failing_tests: failing
        })
      );
    }
  }

  // @req FR-NODE-170 — a line that declares its round void is not refused for the mismatch that
  // made it void; that record is the only honest one there is. Scoping to terminal verdicts instead
  // was rejected: the verdict map sends both `invalid` and `fail-residual` to `in-progress`, so a
  // terminal-only exemption exempts every non-terminating round line and the journal can no longer
  // tell a void round from a running one — the exact fact the exemption exists to preserve.
  const declaredVoid = verification.invalid_round === true;
  const frozen = record(verification.frozen_denominator);
  if (frozen && !declaredVoid) {
    // The round's declared denominators against the denominators frozen at round entry. The
    // enumerated *arrays* are checked by `truncated-residual` below, which is a different failure.
    const declared: Array<[string, number | null, number | null]> = [
      ["req_ac", count(record(verification.axis_a)?.checked ?? null), count(frozen.req_ac)],
      ["design_items", count(designLayer?.expected ?? null), count(frozen.design_items)],
      ["preservation", count(record(verification.preservation_layer)?.checked ?? null), count(frozen.preservation)],
      ["constraints", count(constraintLayer?.checked ?? null), count(frozen.constraints)]
    ];
    const mismatched = declared.filter(([, enumerated, fixed]) => enumerated !== null && fixed !== null && enumerated !== fixed);
    if (mismatched.length > 0) {
      diagnostics.push(
        diagnosticFor("denominator-mismatch", "error", "an enumerated row count differs from the frozen denominator", event, {
          layers: mismatched.map(([layer, enumerated, fixed]) => ({ layer, enumerated, frozen: fixed }))
        })
      );
    }
  }

  const truncated: string[] = [];
  const expectedDesign = count(designLayer?.expected ?? null);
  const mappedDesign = count(designLayer?.mapped ?? null);
  if (expectedDesign !== null && mappedDesign !== null && unmapped.length !== expectedDesign - mappedDesign) {
    truncated.push("design_layer.unmapped");
  }
  const open = record(record(verification.axis_b)?.open ?? null);
  const residual = array(verification.residual);
  const terminal = verdict !== null && verdict !== "in-progress";
  if (terminal && open && residual !== null) {
    const openTotal = ["critical", "high", "medium", "low"].reduce((sum, key) => sum + (count(open[key]) ?? 0), 0);
    if (residual.length !== openTotal) truncated.push("residual");
  }
  // @req FR-NODE-254 AC-2, AC-3 — the keep/drop rule runs whenever `findings` is present, beside the
  // `axis_b` rule rather than instead of it, so a zero `axis_b` cannot hide a kept finding. Its open
  // findings are its kept ones: a pass holds none, whatever its residual (the carried list) says, and
  // every other terminal verdict lists exactly its kept findings, as `axis_b.open` was listed.
  const kept = count(record(verification.findings)?.kept ?? null);
  if (terminal && kept !== null) {
    if (verdict === "pass" && kept !== 0) truncated.push("findings.kept");
    if (verdict !== "pass" && residual !== null && residual.length !== kept && !truncated.includes("residual")) truncated.push("residual");
  }
  if (truncated.length > 0) {
    diagnostics.push(
      diagnosticFor("truncated-residual", "error", "an enumeration the contract requires in full was truncated", event, { truncated })
    );
  }

  // Rounds beyond the cap can never be a pass, and this needs no mode: it is arithmetic on two
  // recorded numbers. The mode-dependent unreachable-PASS rule stays in `evaluateRound`, which is
  // given the mode, because `cap` alone is ambiguous between `--max` and an explicit `--loops`.
  const rounds = count(verification.rounds);
  const cap = count(verification.cap);
  if (claimsPass && rounds !== null && cap !== null && rounds > cap) {
    diagnostics.push(diagnosticFor("cap-exhausted", "error", "the round cap was exhausted, which is not a pass", event, { rounds, cap }));
  }

  for (const item of residual ?? []) {
    const reasonClass = text(record(item)?.reason_class ?? null);
    if (reasonClass !== null && !(REASON_CLASSES as readonly string[]).includes(reasonClass)) {
      diagnostics.push(
        diagnosticFor("reason-class-outside-vocabulary", "error", "a residual reason_class is outside the closed vocabulary", event, {
          reason_class: reasonClass
        })
      );
    }
  }

  if (verdict !== null && !(VERIFICATION_VERDICTS as readonly string[]).includes(verdict)) {
    diagnostics.push(
      diagnosticFor("verification-without-status", "error", "the verification verdict is outside the closed vocabulary", event, { verdict })
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Journal-level rules
// ---------------------------------------------------------------------------------------------

/**
 * The latest wave-verify record for `wave`, at or before `beforeIndex`: a `phase="wave-verify"` line
 * that carries a `verification`. @req FR-NODE-301 — reading the last line with the phase let the
 * wave-issue-triage and promote-requirements intent/result lines, written after loop P's pass in the
 * order the skill prescribes, stand in for that pass and refuse the `complete`. The test is the
 * `verification` object, not the line's `event`: `round record` itself writes the round as a
 * `result` line that carries one.
 */
function latestWaveVerify(view: WavesJournalView, wave: string, beforeIndex: number): WavesEvent | null {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const candidate = view.lines[index];
    if (!candidate) continue;
    if (candidate.phase !== "wave-verify") continue;
    if (verificationOf(candidate) === null) continue;
    // @req FR-NODE-142 — the record belongs to the wave by the one wave-name rule (`sameWave`).
    if (!sameWave(candidate.wave, wave)) continue;
    return candidate;
  }
  return null;
}

/**
 * @req FR-NODE-142 — the wave completion gate. The 1.1.0 exemption is evaluated per run rather than
 * per line: the schema version is written by the producer being policed, so a per-line exemption is a
 * downgrade bypass. `wave="all"` is exempt because a run-scope line has no wave-verify record of its
 * own and would always be refused.
 */
function checkCompletionGate(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  if (!runIsAtLeast(view, "1.1.0")) return;

  view.lines.forEach((event, index) => {
    if (event.status !== COMPLETION_STATUS) return;
    if (waveNumber(event.wave) === null) return;

    const latest = latestWaveVerify(view, event.wave as string, index);
    if (latest && verdictOf(latest) === "pass") return;

    // @req FR-NODE-301 AC-3 — the refusal says which record it judged by.
    const basis = latest
      ? `the latest wave-verify record for ${String(event.wave)} is journal line ${latest.journalLine} with verdict ${verdictOf(latest) ?? "(none)"}`
      : `${String(event.wave)} has no wave-verify record carrying a verification before this line`;
    diagnostics.push(
      diagnosticFor("complete-without-latest-pass", "error", `complete is not preceded by a passing wave-verify record for this run and wave: ${basis}`, event, {
        wave: event.wave,
        latestVerdict: latest ? verdictOf(latest) : null,
        latestLine: latest ? latest.journalLine : null
      })
    );
  });
}

/** @req FR-NODE-143 — a final verification that did not pass is `failed`, never `complete`. */
function checkFinalVerify(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    if (event.phase !== "final-verify") continue;
    if (event.status !== COMPLETION_STATUS) continue;
    if (verdictOf(event) === "pass") continue;

    diagnostics.push(
      diagnosticFor("final-verify-not-passed-complete", "error", "a final-verify that did not pass is recorded as complete", event, {
        verdict: verdictOf(event)
      })
    );
  }
}

/**
 * @req FR-NODE-188 — the run-close review obligation.
 *
 * A run may not record completion on the strength of a verification pass while no review loop
 * covered the commits that pass judges. Scoped to `final-verify`, not to every `complete`: the
 * per-wave loop is already policed by the wave-verify gate, and duplicating it here would make one
 * obligation refuse n+1 times.
 */
function closesTheRun(event: WavesEvent): boolean {
  // Two shapes, because the rungs end differently and only one shape is a `final-verify` line.
  // R-ORCH and kiwi-wave-master close with the run-scope verification record; R-STEP terminates at
  // its dispatch result and never writes one, so a rule keyed on `final-verify` alone would leave
  // the step rung unpoliced.
  if (event.phase === "final-verify") return true;
  return isDelegatedComplete(event);
}

/**
 * The delegating rungs' close-out: a `dispatch-route` RESULT whose outcome says the delegation
 * finished. The `event` check is not decoration — an unmatched `intent` is what the run ledger
 * defines as an interrupted verb, so a predicate that omits it reads an interrupted dispatch as a
 * completed run. Derived once because two callers need the same shape and the second one drifted.
 */
function isDelegatedComplete(event: WavesEvent): boolean {
  return event.verb === "dispatch-route" && event.event === "result" && text(event.outcome) === "delegated-complete";
}

/**
 * Whether a run-closing line REPORTS COMPLETION, which is what makes an absent review a defect
 * rather than a record of an unfinished run.
 *
 * The two shapes signal it differently, and reading only `status` was the same "one rung of three"
 * error `closesTheRun` exists to avoid: the run-scope line carries `status: "complete"`, while the
 * delegating rungs' close-out is documented to record `outcome: "delegated-complete"` and is never
 * instructed to carry a status at all. Keyed on `status` alone, the refusal cannot fire on R-STEP —
 * a delegating rung whose hop this obligation was written to add.
 */
function reportsCompletion(event: WavesEvent): boolean {
  // The stated status wins wherever there is one. Letting the outcome token override it would make
  // `residual` and `skipped-run-halted` — half the declared verdict vocabulary, and the two that
  // describe a run that did NOT complete — legal on a final-verify close and refused on a
  // dispatch-route close recording the same fact. The token is the fallback for the shape the
  // orchestrator actually documents, whose close-out enumerates what to record and names no status.
  if (text(event.status) !== null) return event.status === COMPLETION_STATUS;
  return isDelegatedComplete(event);
}

function checkTerminalReview(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  // @req FR-NODE-188 — gated like every other rule in this file. Without it a journal completed
  // under an earlier version is refused for lacking a field that did not exist when it was
  // written, which is the retroactive reinterpretation the event contract forbids.
  for (const event of view.lines) {
    if (!closesTheRun(event)) continue;
    // Judged at its OWN version, not the run maximum. `runIsAtLeast` reinterprets a line written
    // before the field existed the moment one newer line joins its run — which is what a resume
    // under a newer release does — and the shipped contract guarantees, in the sentence that
    // introduces every minor, that an already-written event's reading never changes.
    //
    // KNOWN, BOUNDED GAP, recorded rather than closed: the downgrade guard is forward-only, so a
    // close stamped below the gated version with the newer lines AFTER it escapes both checks. The
    // obvious remedy — judge the run's final close at the run maximum — was implemented, went red
    // against the retroactivity case, and was reverted: it closes the gap by doing precisely what
    // the additivity guarantee forbids. Closing it honestly means diagnosing the RUN (a run whose
    // lines continue past its final close has no close at the current version), which is a separate
    // rule about a different subject, not a wider reading of this one. Reaching the gap requires a
    // writer to append newer lines past its own close and never re-close; the wave-append re-entry
    // re-closes, and the append cap bounds the alternative.
    if (compareSchemaVersions(schemaVersionOf(event), "1.5.0") < 0) continue;

    const review = record(event.terminal_review);
    const verdict = review === null ? null : text(review.verdict);

    if (review !== null && verdict !== null && !(TERMINAL_REVIEW_VERDICTS as readonly string[]).includes(verdict)) {
      diagnostics.push(
        diagnosticFor("terminal-review-verdict-outside-vocabulary", "error", "a terminal_review verdict is outside the closed vocabulary", event, { verdict })
      );
      continue;
    }

    // The window is what makes the record mean anything: a review with no stated range cannot be
    // checked against the commits the boundary judges, and the reviewing skill falls back to a
    // five-commit window when it is given none.
    if (review !== null && (text(review.base) === null || text(review.head) === null)) {
      diagnostics.push(
        diagnosticFor("terminal-review-window-missing", "error", "a terminal_review carries no base/head window", event, {
          base: text(review.base),
          head: text(review.head)
        })
      );
      continue;
    }

    // The window has to be the boundary's own, or the record discharges the obligation with a review
    // of commits nobody chose — which is the failure the explicit window exists to prevent one level
    // up. Checked only when the line states its window, so older shapes are untouched.
    const runWindow = record(event.run_diff_window);
    // A `final-verify` line is the only shape the event contract puts `run_diff_window` on, and it
    // is the only thing the comparison below has to compare against. Omitting it does not fail the
    // comparison — it skips it, letting the writer state any window at all. So the field is required
    // exactly where the contract already places it, and nowhere else: a `dispatch-route` close
    // legitimately has no run window and must not be refused for lacking one.
    if (review !== null && runWindow === null && event.phase === "final-verify") {
      diagnostics.push(
        diagnosticFor("terminal-review-run-window-missing", "error", "a final-verify close states a terminal_review window with no run_diff_window to check it against", event, {
          base: text(review.base),
          head: text(review.head),
          run_diff_window: null
        })
      );
      continue;
    }
    if (review !== null && runWindow !== null) {
      const base = text(runWindow.base_sha);
      const head = text(runWindow.head_sha);
      // Base equality, not base-and-head: the review's own fix commit lands after the range it
      // reviewed, so the run head legitimately advances past `terminal_review.head`. Requiring both
      // would make a correct run refuse. Requiring the base still refuses the two shapes that
      // matter — a window that starts somewhere else, and an empty window over a non-empty run.
      const startsWithTheRun = base !== null && text(review.base) === base;
      const empty = text(review.base) !== null && text(review.base) === text(review.head);
      const runIsEmpty = base !== null && base === head;
      if (!startsWithTheRun || (empty && !runIsEmpty)) {
        diagnostics.push(
          diagnosticFor("terminal-review-window-mismatch", "error", "a terminal_review window does not cover the run window on its own line", event, {
            reviewed: `${text(review.base)}..${text(review.head)}`,
            run: `${base}..${head}`
          })
        );
        continue;
      }
    }

    if (!reportsCompletion(event)) continue;

    if (verdict !== null && (TERMINAL_REVIEW_DISCHARGING_VERDICTS as readonly string[]).includes(verdict)) continue;

    diagnostics.push(
      diagnosticFor("terminal-review-loop-missing", "error", "a run-closing record reports completion without a discharging terminal_review", event, {
        verdict
      })
    );
  }
}

function checkExclusionClasses(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    const outOfScope = array(record(event.design_baseline)?.out_of_scope ?? null) ?? [];
    for (const row of outOfScope) {
      const value = text(record(row)?.exclusion_class ?? null);
      if (value !== null && !(EXCLUSION_CLASSES as readonly string[]).includes(value)) {
        diagnostics.push(
          diagnosticFor("exclusion-class-outside-vocabulary", "error", "an out_of_scope exclusion_class is outside the closed vocabulary", event, {
            exclusion_class: value
          })
        );
      }
    }
  }
}

/**
 * The writer stamp is required at 1.4.0 and above only; an older line reports as unstamped in the run
 * report and never fails, so it raises no diagnostic here. The downgrade guard closes the obvious
 * bypass — writing 1.3.0 after a 1.4.0 line in the same run.
 */
function checkWriterStamp(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  // Monotonic from the highest version the run has used, not a boolean about 1.4.0. The boolean form
  // let a writer drop from 1.5.0 back to 1.4.0 silently, and that is not a cosmetic gap: every
  // version-gated rule is judged per line, so writing the close one minor lower would opt the line
  // out of the rules its own run already demonstrated the writer supports.
  let highest: string | null = null;
  for (const event of view.lines) {
    const version = schemaVersionOf(event);
    const atLeastV14 = compareSchemaVersions(version, WRITER_REQUIRED_FROM) >= 0;

    if (atLeastV14 && text(event.writer) === null) {
      diagnostics.push(diagnosticFor("unstamped-writer", "error", "a 1.4.0 or higher line carries no writer stamp", event));
    }
    if (highest !== null && compareSchemaVersions(version, highest) < 0) {
      diagnostics.push(
        diagnosticFor("journal-version-downgrade", "error", "a schema_version below the highest the run has already used", event, {
          schema_version: version,
          highest
        })
      );
    }
    // Activation still requires a 1.4.0 line, as the contract states: a pre-1.4.0 run is not policed
    // for version movement at all.
    if (atLeastV14 && (highest === null || compareSchemaVersions(version, highest) > 0)) highest = version;
  }
}

/**
 * @req FR-NODE-139 — lane terminality, evaluated only on a wave `complete` or a `final-verify` line.
 * A lane is terminal when it carries a `lane_disposition` (every kind is terminal) or an
 * `isolation.merge_sha`. Applied per line this rule would refuse every append made while a unit runs.
 */
function checkLaneTerminality(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  if (!runIsAtLeast(view, "1.4.0")) return;

  const terminalLanes = new Set<string>();
  const integratedLanes = new Map<string, WavesEvent>();
  for (const event of view.lines) {
    const lane = text(event.lane);
    if (lane === null) continue;
    const integrated = event.verb === "integrate-lane" && event.event === "result";
    // Terminal and merge-stamped are two different facts, and conflating them would make one rule
    // fire for the other's fixture: a lane is terminal when it integrated or when a disposition says
    // it never will; whether an integrated lane carries its merge_sha is the rule below.
    if (record(event.lane_disposition) !== null || integrated || text(record(event.isolation)?.merge_sha ?? null) !== null) {
      terminalLanes.add(lane);
    }
    if (integrated) integratedLanes.set(lane, event);
  }

  for (const event of view.lines) {
    const isWaveComplete = event.status === COMPLETION_STATUS && waveNumber(event.wave) !== null;
    if (!isWaveComplete && event.phase !== "final-verify") continue;

    const lanePlan = record(event.lane_plan);
    if (!lanePlan) continue;

    const laneCount = count(lanePlan.lane_count);
    if (laneCount !== null && terminalLanes.size < laneCount) {
      diagnostics.push(
        diagnosticFor("lane-not-terminal", "error", "a lane of the frozen lane plan has no terminal state", event, {
          lane_count: laneCount,
          terminal: terminalLanes.size
        })
      );
    }

    for (const [lane, integration] of integratedLanes) {
      if (text(record(integration.isolation)?.merge_sha ?? null) !== null) continue;
      diagnostics.push(
        diagnosticFor("integrated-lane-without-merge-sha", "error", "an integrated lane carries no merge_sha", event, { lane })
      );
    }
  }
}

/**
 * A wave `complete` line over a verb of that wave whose program-counter bucket, up to that line, ends
 * in an `intent`: resume reads that verb as interrupted, so the wave cannot also be finished. A round
 * record never closes a verb (it is not in `byVerb`, FR-NODE-168 AC-7); a complete that is itself the verb's
 * result closes it. Positional like {@link checkAbortGate} for append and validate (FR-NODE-127 AC-5),
 * and a warning whenever resume reads the journal, so a journal already written resumes as before.
 * @req FR-NODE-364 AC-1 AC-2 AC-3
 */
function checkCompleteOverOpenIntent(view: WavesJournalView, readOnly: boolean, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    const wave = waveNumber(event.wave);
    if (wave === null || event.status !== COMPLETION_STATUS || !isWaveStateLine(event)) continue;
    const open: string[] = [];
    for (const [key, events] of view.byVerb) {
      const before = events.filter((line) => line.journalLine <= event.journalLine);
      const last = before[before.length - 1];
      if (last?.event === "intent" && waveNumber(last.wave) === wave) open.push(key);
    }
    if (open.length === 0) continue;
    diagnostics.push(
      diagnosticFor(
        "wave-complete-with-open-intent",
        readOnly ? "warning" : positionalSeverity(view, event),
        `wave-${wave} cannot complete while a verb of it has an intent with no result: ${open.join(", ")}; append each verb's result with orchestrate journal append first (a round record does not close a verb)`,
        event,
        { open }
      )
    );
  }
}

/**
 * @req FR-NODE-152 — a verdict-bearing line whose proofs are all of kind `journal` is refused.
 *
 * The rule's subject is a line that *carries* proofs: `journal` is the only proof with no external
 * witness, so a verdict resting on it alone is a claim nothing can recompute. A verdict-bearing line
 * that carries no proof at all is outside this rule's stated subject and is not refused here.
 */
function checkJournalOnlyProofs(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    const proofs = proofsOf(event);
    if (proofs.length === 0) continue;

    const bearsVerdict =
      verificationOf(event) !== null ||
      event.status === COMPLETION_STATUS ||
      (event.verb === "integrate-lane" && event.event === "result");
    if (!bearsVerdict) continue;

    if (proofs.some((proof) => (EXTERNAL_PROOF_KINDS as readonly string[]).includes(String(proof.kind)))) continue;

    diagnostics.push(
      diagnosticFor("journal-only-verdict", "error", `a verdict-bearing line carries no externally recomputable proof; one proof must be of kind ${EXTERNAL_PROOF_KINDS.join(", ")}`, event, {
        kinds: proofs.map((proof) => proof.kind)
      })
    );
  }
}

// ---------------------------------------------------------------------------------------------
// The public surface
// ---------------------------------------------------------------------------------------------

/**
 * `abort_gate` names the gate that ended the run and is closed over `GateId`. @req FR-NODE-167
 *
 * The severity is positional, and that is the whole point. `appendWavesLine` validates the entire
 * resulting journal and refuses on any error, so an error over history would refuse every append
 * into a run holding one non-conforming line — `run abort` included, which would leave the run lock
 * held with nothing able to release it. During an append the newest line IS the candidate, so error
 * there and warning everywhere else refuses the write being attempted and nothing else.
 */
function checkAbortGate(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    // Absent is legal; present-but-not-a-string is not. Reading the field through `text()` alone
    // conflated the two, because `text()` returns null for a number, a boolean or an object — so a
    // numeric `abort_gate` was as far outside `GateId` as a wrong string and raised nothing.
    const raw = event.abort_gate;
    if (raw === undefined || raw === null) continue;
    const gate = text(raw);
    if (gate !== null && (GATE_IDS as readonly string[]).includes(gate)) continue;
    // @req FR-NODE-213 AC-6 — a line written before 4.0.0 keeps the vocabulary it was written under.
    if (
      gate !== null &&
      (GATE_IDS_RETIRED_IN_4_0_0 as readonly string[]).includes(gate) &&
      writtenBefore400(event)
    ) {
      continue;
    }
    diagnostics.push(
      diagnosticFor("abort-gate-outside-vocabulary", positionalSeverity(view, event), "an abort_gate is outside the GateId vocabulary", event, {
        abort_gate: gate ?? raw
      })
    );
  }
}

/**
 * `takeover` belongs to a `human-takeover` abort line and that line needs it, its two step lists
 * under the rules `run abort` checks before writing. Positional like {@link checkAbortGate}, so a
 * hand-written bad line in history never blocks the abort that ends the run. @req FR-NODE-351 AC-3
 */
function checkTakeover(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    const takenOver = event.verb === "abort-run" && event.abort_gate === HUMAN_TAKEOVER_GATE;
    const takeover = event.takeover;
    if (!takenOver && takeover === undefined) continue;
    let problem: string | null;
    if (!takenOver) problem = `takeover belongs only to an abort-run line whose abort_gate is ${HUMAN_TAKEOVER_GATE}`;
    else if (takeover === null || typeof takeover !== "object" || Array.isArray(takeover)) problem = `an abort-run line with abort_gate ${HUMAN_TAKEOVER_GATE} carries takeover {completed, remaining}`;
    else problem = takeoverProblem((takeover as Record<string, unknown>).completed, (takeover as Record<string, unknown>).remaining);
    if (problem !== null) diagnostics.push(diagnosticFor("takeover-malformed", positionalSeverity(view, event), problem, event));
  }
}

/** Error on the newest line — during an append, the candidate — and warning on history. See {@link checkAbortGate}. */
function positionalSeverity(view: WavesJournalView, event: WavesEvent): DiagnosticSeverity {
  return event === view.lines[view.lines.length - 1] ? "error" : "warning";
}

/**
 * @req FR-NODE-213 AC-6 — a line at 2.0.0 or later is written under the 4.0.0 contract, so a verb, a
 * lane disposition or a phase 4.0.0 retired is refused on it; a line below 2.0.0 keeps the vocabulary
 * it was written under. Positional for the reason `checkAbortGate` gives. A retired gate is left to
 * `checkAbortGate` (FR-NODE-167 AC-4), so one fault raises one code.
 */
function checkRetiredVocabulary(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  for (const event of view.lines) {
    if (writtenBefore400(event)) continue;
    const retired: Array<[field: string, value: string | null, vocabulary: readonly string[]]> = [
      ["verb", text(event.verb), VERBS_RETIRED_IN_4_0_0],
      ["lane_disposition.kind", text(record(event.lane_disposition)?.kind ?? null), LANE_DISPOSITION_KINDS_RETIRED_IN_4_0_0],
      ["phase", text(event.phase), WAVE_PHASES_RETIRED_IN_4_0_0]
    ];
    for (const [field, value, vocabulary] of retired) {
      if (value === null || !vocabulary.includes(value)) continue;
      diagnostics.push(
        diagnosticFor("vocabulary-retired-in-4-0-0", positionalSeverity(view, event), `${field} ${value} was retired in 4.0.0 and a line at 2.0.0 or later cannot carry it`, event, {
          field,
          value
        })
      );
    }
  }
}

/**
 * @req FR-NODE-250 AC-1, AC-2, AC-3 — the work-graph lines. Positional for the reason
 * `checkAbortGate` gives: during an append the newest line is the candidate.
 */
function checkWorkGraphLines(view: WavesJournalView, diagnostics: WavesDiagnostic[]): void {
  const firstGraphLine = firstGraphLineIndex(view);
  view.lines.forEach((event, index) => {
    const severity = positionalSeverity(view, event);
    const redecompose = event.phase === REDECOMPOSE_PHASE;
    if (event.graph !== undefined || redecompose) {
      if (graphReferenceOf(event.graph) === null) {
        diagnostics.push(
          diagnosticFor("journal-graph-malformed", severity, redecompose && event.graph === undefined
            ? "a redecompose line needs the graph {path, digest} of the version it wrote"
            : "a graph must be {path, digest} with a non-empty path and a sha256 hex digest", event)
        );
      } else if (index !== firstGraphLine && !redecompose) {
        diagnostics.push(
          diagnosticFor("journal-graph-misplaced", severity, "a graph belongs only on the run's first graph line or on a redecompose line", event)
        );
      }
    }
    const confirmed = event.done_when_confirmed;
    if (confirmed !== undefined && !(Array.isArray(confirmed) && confirmed.every((id) => typeof id === "string" && DONE_WHEN_ID.test(id)))) {
      diagnostics.push(
        diagnosticFor("done-when-confirmed-malformed", severity, "done_when_confirmed must be a list of DW-<n> ids", event, { done_when_confirmed: confirmed })
      );
    }
    if (event.verb === NODE_COMPLETE_ACTION_VERB) {
      const missing = NODE_COMPLETE_ACTION_REQUIRED.filter((field) => event[field] === undefined || event[field] === null);
      const result = event.result;
      const badResult = result !== undefined && !(NODE_COMPLETE_ACTION_RESULTS as readonly unknown[]).includes(result);
      const badError = event.error !== undefined && typeof event.error !== "string";
      if (missing.length > 0 || badResult || badError) {
        diagnostics.push(
          diagnosticFor("node-complete-action-malformed", severity, "a node-complete-action line needs wave, action_id, completion_ref and attempt, a result of sent, failed or waived, and a string error", event, {
            missing,
            ...(badResult ? { result } : {}),
            ...(badError ? { error: "not a string" } : {})
          })
        );
      }
    }
  });
}

/** `readOnly`: the journal is read to resume it, so its newest line is history like any other. */
export interface ValidateWavesJournalOptions {
  readonly readOnly?: boolean;
}

export function validateWavesJournal(view: WavesJournalView, options: ValidateWavesJournalOptions = {}): WavesDiagnostic[] {
  const diagnostics: WavesDiagnostic[] = [];
  for (const event of view.lines) checkRoundInvariants(event, diagnostics);
  checkAbortGate(view, diagnostics);
  checkTakeover(view, diagnostics);
  checkRetiredVocabulary(view, diagnostics);
  checkWorkGraphLines(view, diagnostics);
  checkCompletionGate(view, diagnostics);
  checkFinalVerify(view, diagnostics);
  checkTerminalReview(view, diagnostics);
  checkExclusionClasses(view, diagnostics);
  checkWriterStamp(view, diagnostics);
  checkLaneTerminality(view, diagnostics);
  checkCompleteOverOpenIntent(view, options.readOnly === true, diagnostics);
  checkJournalOnlyProofs(view, diagnostics);
  return diagnostics;
}

/** Whether the run recorded its own end: an `abort-run` result line. @req FR-NODE-217 AC-1, IR-CLI-104 AC-1 */
export function isRunAborted(view: WavesJournalView): boolean {
  return view.lines.some((event) => event.verb === "abort-run" && event.event === "result");
}

/** The steps a person took the run over with, from its `human-takeover` abort line; null for any other run. @req FR-NODE-351 AC-5 */
export function runTakeover(view: WavesJournalView): Takeover | null {
  // The run's last abort decides: a later abort under another gate ends the takeover.
  const line = [...view.lines].reverse().find((event) => event.verb === "abort-run" && event.event === "result");
  if (line?.abort_gate !== HUMAN_TAKEOVER_GATE) return null;
  const takeover = line.takeover as Record<string, unknown> | undefined;
  if (takeover === undefined || takeoverProblem(takeover.completed, takeover.remaining) !== null) return null;
  return { completed: [...(takeover.completed as string[])], remaining: [...(takeover.remaining as string[])] };
}

export interface RunProgress {
  /** Every wave of the run and its latest recorded status. `wave="all"` is excluded. */
  waveStatuses: Map<number, EventStatus>;
  /** The first wave whose latest status is not `complete`, in ascending wave order. */
  firstIncompleteWave: number | null;
  /** True when the run must resume at the final verification rather than reporting itself done. */
  needsFinalVerify: boolean;
  runComplete: boolean;
}

/**
 * @req FR-NODE-143 — the run-completion predicate: every wave is `complete` **and** the latest
 * `final-verify` verdict is `pass`.
 *
 * Run scoping carries no version exemption at all — the view is scoped to one `run_id`, so another
 * run's `complete` is not reachable from here — while the `final-verify` conjunct keeps its 1.2.0
 * exemption, evaluated per run for the same downgrade-bypass reason as the wave gate.
 */
export function computeRunProgress(view: WavesJournalView): RunProgress {
  const waveStatuses = new Map<number, EventStatus>();
  for (const [wave, event] of view.latestPerWave) {
    const status = text(event.status);
    if (status !== null && (EVENT_STATUSES as readonly string[]).includes(status)) waveStatuses.set(wave, status as EventStatus);
  }

  const waves = [...waveStatuses.keys()].sort((a, b) => a - b);
  const firstIncompleteWave = waves.find((wave) => waveStatuses.get(wave) !== COMPLETION_STATUS) ?? null;
  const allWavesComplete = waves.length > 0 && firstIncompleteWave === null;

  // @req FR-NODE-161 — the sibling of FR-NODE-159, and the half that repair left open. A loop-F round
  // record carries `phase: "final-verify"` and a passing verdict while asserting only that a verb ran,
  // so filtering on the phase alone let a program counter discharge the run's final verification —
  // measured: `needsFinalVerify` true → false and `runComplete` false → true on a run whose run-scope
  // line was never written. Same discriminator as FR-NODE-159, for the same reason: `kiwi-wave-master`
  // writes no `event` field, so no already-recorded line reads differently.
  //
  // @req FR-NODE-168 — the `assertsStatus` half stopped discriminating once a round record had to
  // carry a status, so a loop-F round record is now excluded by name. Both readers call the one
  // predicate, which is what keeps them from disagreeing about what a round record is.
  let latestFinalVerify: WavesEvent | null = null;
  for (const event of view.lines) {
    const assertsStatus = typeof event.status === "string" && (EVENT_STATUSES as readonly string[]).includes(event.status);
    if (event.phase === "final-verify" && assertsStatus && !isRoundRecord(event)) latestFinalVerify = event;
  }

  const conjunctApplies = runIsAtLeast(view, "1.2.0");
  const finalVerifyPassed = verdictOf(latestFinalVerify ?? ({ journalLine: 0 } as WavesEvent)) === "pass";
  const needsFinalVerify = allWavesComplete && conjunctApplies && !finalVerifyPassed;

  return {
    waveStatuses,
    firstIncompleteWave,
    needsFinalVerify,
    runComplete: allWavesComplete && (!conjunctApplies || finalVerifyPassed)
  };
}
