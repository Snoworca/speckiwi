import {
  REQUIREMENT_STATUSES,
  STABILITY_LEVELS,
  type DiagnosticSeverity,
  type RequirementStatus,
  type Stability
} from "../types.js";
import { isDependsOnRelation, requirementDependencyIds } from "../requirement-dependency.js";

/**
 * Requirement readiness — harvest H3 from the deferred multi-root branch's
 * spec-client module, at the two pure functions `06` §3.1 H3 cites at lines 456-557.
 *
 * @req FR-NODE-103 — the two pure functions and their behavioural cases, re-run against a snapshot
 *   obtained from `speckiwi list --json` rather than MCP, which is what proves transport
 *   independence.
 * @req FR-NODE-132 — readiness is derived, never trusted: the three fields are computed from raw
 *   records, so a caller cannot self-attest, and the derivation fails closed on dependency cycles,
 *   duplicate requirement ids and a summary that contradicts the records.
 *
 * What is deliberately not harvested: the 780 lines of per-root MCP client that surrounded these
 * functions on the branch (`06` §3.2). It spawns a `speckiwi mcp` process from Node, which a skill
 * cannot call, which charter C1 makes unnecessary, and which `02:402` already records as
 * prohibited at the CLI surface. The functions here take a snapshot from any transport.
 *
 * This module is pure. It performs no I/O, reads no clock, and imports nothing but the repository's
 * requirement vocabulary.
 */

export const REQUIREMENT_NOT_READY_GATE = "requirement-not-ready";

export interface ReadinessDiagnostic {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly requirementId?: string;
  readonly filePath?: string;
  readonly line?: number;
}

export interface SpecRequirementRecord {
  readonly id: string;
  readonly target: string;
  readonly status: RequirementStatus;
  readonly stability: Stability;
  readonly acceptanceCriteria: readonly { readonly id: string; readonly checked: boolean }[];
  /** @req FR-PARSE-044 AC-3 — ids of expired criteria; a `Covers` cell naming one is history, not stale. */
  readonly expiredAcceptanceCriterionIds?: readonly string[];
  readonly verificationEvidence: readonly {
    readonly id: string;
    readonly type?: string;
    readonly covers: string;
    readonly reference: string;
    readonly notes?: string;
  }[];
  readonly traceLinks: readonly {
    readonly type: string;
    readonly reference: string;
    readonly relation: string;
  }[];
  readonly filePath?: string;
  readonly headingLine?: number;
  readonly blockEndLine?: number;
}

export interface SpecTargetSummary {
  readonly target: string;
  readonly total: number;
  readonly countsByStatus: Readonly<Record<string, number>>;
  readonly countsByStability: Readonly<Record<string, number>>;
  readonly blocked: readonly string[];
  readonly implementedNotVerified: readonly string[];
  readonly missingEvidence: readonly string[];
  readonly draftRequirements: readonly string[];
  readonly deprecatedRequirements: readonly string[];
  readonly stabilityBlockers: readonly string[];
  readonly diagnosticsSummary: { readonly errors: number; readonly warnings: number };
}

/** How many diagnostics a bounded read left out, as `list_requirements` reports it. */
export interface SnapshotDiagnosticsTruncation {
  readonly total: number;
  readonly returned: number;
  readonly limit: number;
}

/**
 * A raw, read-only snapshot. It deliberately carries no readiness booleans: only this module
 * derives those, from the records themselves.
 */
export interface RequirementSnapshot {
  readonly target: string;
  readonly records: readonly SpecRequirementRecord[];
  readonly summary: SpecTargetSummary;
  readonly diagnostics: readonly ReadinessDiagnostic[];
  /** @req FR-NODE-308 AC-1 — present when the diagnostics list is not the whole list. */
  readonly diagnosticsTruncation?: SnapshotDiagnosticsTruncation;
}

export interface DerivedRequirementReadiness {
  readonly id: string;
  readonly target: string;
  readonly status: RequirementStatus;
  readonly stability: Stability;
  readonly hardDependenciesSatisfied: boolean;
  /**
   * Whether the record's OWN `status` and `stability` admit a dispatch. @req FR-FLOW-165 AC-6
   *
   * `hardDependenciesSatisfied` already carries this as a conjunct and keeps carrying it, so this
   * field changes no verdict; what it changes is what the refusal can be attributed to. Folded, a
   * wave's own `draft` requirement with no dependency at all was refused under the name of an
   * unsatisfied dependency, and the agent at the gate went looking for one that does not exist.
   */
  readonly lifecycleReady: boolean;
  readonly evidenceDrift: boolean;
  readonly ownershipVerified: boolean;
}

/** The two shapes the same snapshot content arrives in. A closed vocabulary, declared once. */
export type SnapshotPayload =
  | {
    readonly transport: "speckiwi-list-json";
    readonly target: string;
    readonly list: Record<string, unknown>;
    readonly summary: Record<string, unknown>;
  }
  | {
    readonly transport: "mcp-list-requirements";
    readonly target: string;
    readonly records: readonly unknown[];
    readonly diagnostics: readonly unknown[];
    readonly diagnosticsTruncation?: Record<string, unknown>;
    readonly summary: Record<string, unknown>;
  };

/** A refused requirement; `invalidBecause` names why its snapshot was not trusted. @req FR-NODE-298 */
export type NotReadyRequirement = DerivedRequirementReadiness & {
  readonly invalidBecause?: readonly SnapshotInvalidCause[];
  /**
   * Dependency ids, direct or behind a dependency the snapshot holds, that the snapshot does not hold.
   * Not a cause: such a snapshot is valid but incomplete. @req FR-NODE-321 AC-6
   */
  readonly missingDependencies?: readonly string[];
  /**
   * Each dependency the snapshot holds that kept `hardDependenciesSatisfied` false, with the cause the
   * walk judged. Not a snapshot cause and not a missing record. @req FR-NODE-328
   */
  readonly unsatisfiedDependencies?: readonly UnsatisfiedDependency[];
};

/** Why a dependency the snapshot holds is not ready: the causes the dependency walk judges. @req FR-NODE-328 AC-3 */
export const UNSATISFIED_DEPENDENCY_REASONS = ["cycle", "duplicate-record", "invalid-record", "lifecycle-not-ready", "outside-set-not-complete", "evidence-drift"] as const;

export type UnsatisfiedDependencyReason = (typeof UNSATISFIED_DEPENDENCY_REASONS)[number];

/** The way out of an `outside-set-not-complete` dependency. @req FR-NODE-328 AC-1 AC-2 */
export const OUTSIDE_SET_NOT_COMPLETE_HINT =
  "This dependency is outside the checked set and is not implemented or verified yet: wait until it is implemented or verified, or, when it belongs to the checked target, check it in the same --req set (req in MCP) as the requirement that depends on it; a dependency in another target has to be finished first.";

export interface UnsatisfiedDependency {
  readonly id: string;
  readonly status: string;
  readonly stability: string;
  readonly reason: UnsatisfiedDependencyReason;
  /** The dependencies it was reached through, when it is not a direct one. */
  readonly via?: readonly string[];
  readonly hint?: string;
}

export class RequirementNotReadyError extends Error {
  /** §13's critical gate raised at Phase 3.c′ when derived readiness refuses the dispatch. */
  readonly gate = REQUIREMENT_NOT_READY_GATE;
  readonly notReady: readonly NotReadyRequirement[];
  readonly unresolved: readonly string[];

  constructor(notReady: readonly NotReadyRequirement[], unresolved: readonly string[]) {
    super(`Requirements are not ready for dispatch: ${[...notReady.map((entry) => entry.id), ...unresolved].join(", ")}`);
    this.name = "RequirementNotReadyError";
    this.notReady = notReady;
    this.unresolved = unresolved;
  }
}

// -- snapshot parsing ----------------------------------------------------------------------------

function malformed(what: string): never {
  throw new Error(`Malformed requirement snapshot: ${what}`);
}

function objectOf(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) malformed(what);
  return value as Record<string, unknown>;
}

function arrayOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) malformed(what);
  return value;
}

function stringOf(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim() === "") malformed(what);
  return value;
}

function optionalString(value: unknown, what: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return stringOf(value, what);
}

function integerOf(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) malformed(what);
  return value;
}

function optionalInteger(value: unknown, what: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return integerOf(value, what);
}

function stringArrayOf(value: unknown, what: string): string[] {
  return arrayOf(value, what).map((entry) => stringOf(entry, what));
}

function countsOf(value: unknown, what: string): Record<string, number> {
  const raw = objectOf(value, what);
  const counts: Record<string, number> = {};
  for (const [key, count] of Object.entries(raw)) counts[key] = integerOf(count, what);
  return counts;
}

/** A string, empty allowed: a cell the workspace parser read as blank. */
function textOf(value: unknown, what: string): string {
  if (typeof value !== "string") malformed(what);
  return value;
}

/**
 * Where a refused record sits, so the refusal names it: the requirement id (or the record's position
 * when it has none), its file and heading line. Read leniently, because it describes a record that
 * is about to be refused. @req FR-NODE-321 AC-5
 */
function recordLocation(raw: Record<string, unknown>, position: number): string {
  const id = typeof raw.id === "string" && raw.id.trim() !== "" ? raw.id : `record ${position}`;
  if (typeof raw.filePath !== "string") return id;
  return `${id} (${raw.filePath}${typeof raw.headingLine === "number" ? `:${raw.headingLine}` : ""})`;
}

/**
 * Builds the record from the fields this module reads and no others. Anything else the transport
 * carried — including a readiness boolean a caller attached — does not survive parsing, which is
 * what makes self-attestation structurally impossible rather than merely ignored.
 */
function parseRecord(value: unknown, index: number): SpecRequirementRecord {
  const raw = objectOf(value, `requirement record ${index + 1}`);
  const where = recordLocation(raw, index + 1);
  const at = (what: string): string => `${where}: ${what}`;
  const status = stringOf(raw.status, at("requirement status"));
  if (!(REQUIREMENT_STATUSES as readonly string[]).includes(status)) malformed(at(`unknown status ${status}`));
  const stability = stringOf(raw.stability, at("requirement stability"));
  if (!(STABILITY_LEVELS as readonly string[]).includes(stability)) malformed(at(`unknown stability ${stability}`));

  const filePath = optionalString(raw.filePath, at("requirement filePath"));
  const headingLine = optionalInteger(raw.headingLine, at("requirement headingLine"));
  const blockEndLine = optionalInteger(raw.blockEndLine, at("requirement blockEndLine"));
  const expiredIds = raw.expiredAcceptanceCriteria === undefined
    ? []
    : arrayOf(raw.expiredAcceptanceCriteria, at("expiredAcceptanceCriteria")).map((entry) =>
      stringOf(objectOf(entry, at("expired acceptance criterion")).id, at("expired acceptance criterion id")));

  return {
    id: stringOf(raw.id, at("requirement id")),
    target: stringOf(raw.target, at("requirement target")),
    status: status as RequirementStatus,
    stability: stability as Stability,
    acceptanceCriteria: arrayOf(raw.acceptanceCriteria, at("acceptanceCriteria")).map((entry) => {
      const criterion = objectOf(entry, at("acceptance criterion"));
      if (typeof criterion.checked !== "boolean") malformed(at("acceptance criterion checked"));
      return { id: stringOf(criterion.id, at("acceptance criterion id")), checked: criterion.checked };
    }),
    verificationEvidence: arrayOf(raw.verificationEvidence, at("verificationEvidence")).map((entry) => {
      const row = objectOf(entry, at("verification evidence row"));
      // @req FR-NODE-321 AC-4 — blank Type and Notes cells are accepted, as the other cells of the row are.
      const type = row.type === undefined || row.type === null ? undefined : textOf(row.type, at("evidence type"));
      const notes = row.notes === undefined || row.notes === null ? undefined : textOf(row.notes, at("evidence notes"));
      return {
        id: textOf(row.id, at("evidence id")),
        covers: textOf(row.covers, at("evidence covers")),
        reference: textOf(row.reference, at("evidence reference")),
        ...(type === undefined ? {} : { type }),
        ...(notes === undefined ? {} : { notes })
      };
    }),
    traceLinks: arrayOf(raw.traceLinks, at("traceLinks")).map((entry, rowIndex) => {
      const row = objectOf(entry, at(`trace link row ${rowIndex + 1}`));
      const rowAt = (what: string): string =>
        at(`trace link row ${typeof row.line === "number" ? `at line ${row.line}` : rowIndex + 1}: ${what}`);
      // @req FR-NODE-321 AC-4 — a blank cell is accepted, as an evidence row's blank cells are; only a
      // depends_on row with no reference is refused, because that is a dependency the cell lost.
      const link = {
        type: textOf(row.type, rowAt("type")),
        reference: textOf(row.reference, rowAt("reference")),
        relation: textOf(row.relation, rowAt("relation"))
      };
      if (isDependsOnRelation(link) && link.reference.trim() === "") malformed(rowAt("a depends_on row has an empty reference"));
      return link;
    }),
    ...(expiredIds.length === 0 ? {} : { expiredAcceptanceCriterionIds: expiredIds }),
    ...(filePath === undefined ? {} : { filePath }),
    ...(headingLine === undefined ? {} : { headingLine }),
    ...(blockEndLine === undefined ? {} : { blockEndLine })
  };
}

function parseDiagnostic(value: unknown): ReadinessDiagnostic {
  const raw = objectOf(value, "diagnostic");
  const severity = stringOf(raw.severity, "diagnostic severity");
  if (severity !== "error" && severity !== "warning" && severity !== "info") {
    malformed(`unknown diagnostic severity ${severity}`);
  }
  const requirementId = optionalString(raw.requirementId, "diagnostic requirementId");
  const filePath = optionalString(raw.filePath, "diagnostic filePath");
  const line = optionalInteger(raw.line, "diagnostic line");
  return {
    code: stringOf(raw.code, "diagnostic code"),
    severity,
    message: typeof raw.message === "string" ? raw.message : malformed("diagnostic message"),
    ...(requirementId === undefined ? {} : { requirementId }),
    ...(filePath === undefined ? {} : { filePath }),
    ...(line === undefined ? {} : { line })
  };
}

function parseSummary(value: unknown): SpecTargetSummary {
  const raw = objectOf(value, "target summary");
  const diagnostics = objectOf(raw.diagnosticsSummary, "target summary diagnosticsSummary");
  return {
    target: stringOf(raw.target, "target summary target"),
    total: integerOf(raw.total, "target summary total"),
    countsByStatus: countsOf(raw.countsByStatus, "target summary countsByStatus"),
    countsByStability: countsOf(raw.countsByStability, "target summary countsByStability"),
    blocked: stringArrayOf(raw.blocked, "target summary blocked"),
    implementedNotVerified: stringArrayOf(raw.implementedNotVerified, "target summary implementedNotVerified"),
    missingEvidence: stringArrayOf(raw.missingEvidence, "target summary missingEvidence"),
    draftRequirements: stringArrayOf(raw.draftRequirements, "target summary draftRequirements"),
    deprecatedRequirements: stringArrayOf(raw.deprecatedRequirements, "target summary deprecatedRequirements"),
    stabilityBlockers: stringArrayOf(raw.stabilityBlockers, "target summary stabilityBlockers"),
    diagnosticsSummary: {
      errors: integerOf(diagnostics.errors, "target summary diagnostics errors"),
      warnings: integerOf(diagnostics.warnings, "target summary diagnostics warnings")
    }
  };
}

/** @req FR-NODE-308 AC-1 — the bounded-read descriptor, carried so readiness can name the truncation. */
function parseTruncation(value: unknown, what: string): { diagnosticsTruncation?: SnapshotDiagnosticsTruncation } {
  if (value === undefined || value === null) return {};
  const raw = objectOf(value, what);
  return {
    diagnosticsTruncation: {
      total: integerOf(raw.total, `${what}.total`),
      returned: integerOf(raw.returned, `${what}.returned`),
      limit: integerOf(raw.limit, `${what}.limit`)
    }
  };
}

/**
 * The one entry point that turns a transport payload into a snapshot. Both shapes normalise to the
 * identical `RequirementSnapshot`, which is what makes the MCP and CLI readings provably the same
 * question rather than two similar ones.
 */
export function parseRequirementSnapshot(payload: SnapshotPayload): RequirementSnapshot {
  const target = stringOf(payload?.target, "snapshot target");
  if (payload.transport === "speckiwi-list-json") {
    const list = objectOf(payload.list, "speckiwi list --json envelope");
    return {
      target,
      records: arrayOf(list.records, "speckiwi list --json records").map(parseRecord),
      diagnostics: arrayOf(list.diagnostics ?? [], "speckiwi list --json diagnostics").map(parseDiagnostic),
      ...parseTruncation(list.diagnosticsTruncation, "speckiwi list --json diagnosticsTruncation"),
      summary: parseSummary(payload.summary)
    };
  }
  if (payload.transport === "mcp-list-requirements") {
    return {
      target,
      records: arrayOf(payload.records, "MCP list_requirements records").map(parseRecord),
      diagnostics: arrayOf(payload.diagnostics ?? [], "MCP diagnostics").map(parseDiagnostic),
      ...parseTruncation(payload.diagnosticsTruncation, "MCP diagnosticsTruncation"),
      summary: parseSummary(payload.summary)
    };
  }
  return malformed(`unknown transport ${String((payload as { transport: string }).transport)}`);
}

// -- derivation ----------------------------------------------------------------------------------

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === left.length && b.size === right.length && a.size === b.size &&
    [...a].every((value) => b.has(value));
}

function positiveCounts(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

function sameCounts(left: Readonly<Record<string, number>>, right: Readonly<Record<string, number>>): boolean {
  const normalize = (input: Readonly<Record<string, number>>): [string, number][] => Object.entries(input)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function rawMissingEvidence(record: SpecRequirementRecord): boolean {
  return (record.status === "implemented" || record.status === "verified") &&
    record.verificationEvidence.length === 0;
}

/**
 * The only function in this module that reads the target summary, and it never contributes to a
 * ready verdict: a summary that disagrees with the records makes the whole snapshot untrustworthy.
 * Everything the three readiness fields are computed from is a raw record.
 */
function summaryContradictions(snapshot: RequirementSnapshot, target: string): string[] {
  const summary = snapshot.summary;
  // A summary of another target says nothing about these records, so nothing else is compared.
  if (snapshot.target !== target || summary.target !== target) return ["target"];
  const records = snapshot.records.filter((record) => record.target === target);
  const errors = snapshot.diagnostics.filter((item) => item.severity === "error").length;
  const warnings = snapshot.diagnostics.filter((item) => item.severity === "warning").length;
  const checks: Array<[string, boolean]> = [
    ["total", summary.total === records.length],
    ["countsByStatus", sameCounts(summary.countsByStatus, positiveCounts(records.map((record) => record.status)))],
    ["countsByStability", sameCounts(summary.countsByStability, positiveCounts(records.map((record) => record.stability)))],
    ["blocked", sameStringSet(summary.blocked, records.filter((record) => record.status === "blocked").map((record) => record.id))],
    ["implementedNotVerified", sameStringSet(summary.implementedNotVerified, records.filter((record) => record.status === "implemented").map((record) => record.id))],
    ["missingEvidence", sameStringSet(summary.missingEvidence, records.filter(rawMissingEvidence).map((record) => record.id))],
    ["draftRequirements", sameStringSet(summary.draftRequirements, records.filter((record) => record.stability === "draft").map((record) => record.id))],
    ["deprecatedRequirements", sameStringSet(summary.deprecatedRequirements, records.filter((record) => record.stability === "deprecated").map((record) => record.id))],
    [
      "stabilityBlockers",
      sameStringSet(
        summary.stabilityBlockers,
        records
          .filter((record) => record.status !== "discarded" && (record.stability === "draft" || record.stability === "deprecated"))
          .map((record) => record.id)
      )
    ],
    // @req FR-NODE-308 AC-2 — a list the snapshot marks as truncated cannot match the summary's
    // counts; the truncation is its own cause, so these two are not compared.
    ...(snapshot.diagnosticsTruncation
      ? []
      : ([
        ["diagnosticsSummary.errors", summary.diagnosticsSummary.errors === errors],
        ["diagnosticsSummary.warnings", summary.diagnosticsSummary.warnings === warnings]
      ] as Array<[string, boolean]>))
  ];
  return checks.filter(([, agrees]) => !agrees).map(([field]) => field);
}

function isLifecycleReady(record: SpecRequirementRecord): boolean {
  return ["planned", "in_progress", "implemented", "verified"].includes(record.status)
    && ["evolving", "stable", "frozen"].includes(record.stability);
}

function hardDependencyIds(record: SpecRequirementRecord): string[] {
  return requirementDependencyIds(record);
}

function isSubstantiveEvidence(row: SpecRequirementRecord["verificationEvidence"][number]): boolean {
  return row.id.trim() !== "" && row.reference.trim() !== "";
}

function hasSubstantiveEvidence(evidence: SpecRequirementRecord["verificationEvidence"]): boolean {
  return evidence.some(isSubstantiveEvidence);
}

function evidenceCoverTokens(covers: string): string[] {
  return covers
    .split(/[,;\s]+/u)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
    .flatMap((value) => {
      const range = /^ac-(\d+)\.\.ac-(\d+)$/u.exec(value);
      if (!range) return [value];
      const first = Number.parseInt(range[1]!, 10);
      const last = Number.parseInt(range[2]!, 10);
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first || last - first > 999) {
        return [value];
      }
      return Array.from({ length: last - first + 1 }, (_, index) => `ac-${first + index}`);
    });
}

function evidenceCovers(evidence: SpecRequirementRecord["verificationEvidence"], acId: string): boolean {
  const expected = acId.trim().toLowerCase();
  return evidence.some((row) => isSubstantiveEvidence(row)
    && evidenceCoverTokens(row.covers).some((value) => value === "all" || value === expected));
}

function legacyEvidenceMarker(row: SpecRequirementRecord["verificationEvidence"][number]): boolean {
  return [row.id, row.type ?? "", row.covers, row.reference, row.notes ?? ""]
    .some((value) => /(^|[^a-z0-9])legacy([^a-z0-9]|$)/iu.test(value));
}

/**
 * Verification Evidence is append-only, so a later substantive `covers=all` row is the canonical
 * proof generation for the current AC set and earlier AC-specific rows are history. Rows appended
 * *after* that proof stay security-significant.
 */
function authoritativeEvidence(record: SpecRequirementRecord): SpecRequirementRecord["verificationEvidence"] {
  let start = 0;
  for (const [index, row] of record.verificationEvidence.entries()) {
    if (isSubstantiveEvidence(row) && !legacyEvidenceMarker(row) && evidenceCoverTokens(row.covers).includes("all")) {
      start = index;
    }
  }
  return record.verificationEvidence.slice(start);
}

function hasLegacyOrStaleEvidence(
  evidence: SpecRequirementRecord["verificationEvidence"],
  acceptanceCriteria: SpecRequirementRecord["acceptanceCriteria"],
  expiredIds: readonly string[] = []
): boolean {
  if (evidence.length === 0) return false;
  const current = new Set(acceptanceCriteria.map((criterion) => criterion.id.trim().toLowerCase()));
  // @req FR-PARSE-044 AC-3 — an expired id is still a known id: the row predates the expiry.
  const known = new Set([...current, ...expiredIds.map((id) => id.trim().toLowerCase())]);
  return evidence.some((row) => {
    if (legacyEvidenceMarker(row)) return true;
    const acceptanceTokens = evidenceCoverTokens(row.covers)
      .filter((value) => value === "all" || value.startsWith("ac-"));
    if (acceptanceTokens.length === 0 || current.size === 0) return true;
    return acceptanceTokens.some((value) => value !== "all" && !known.has(value));
  });
}

/** Computed from the record alone; `snapshotInvalid` is the fail-closed flag, not a data source. */
function recordEvidenceDrift(record: SpecRequirementRecord, snapshotInvalid: boolean): boolean {
  if (snapshotInvalid) return true;
  const evidence = authoritativeEvidence(record);
  if (hasLegacyOrStaleEvidence(evidence, record.acceptanceCriteria, record.expiredAcceptanceCriterionIds)) return true;
  if (rawMissingEvidence(record)) return true;
  if ((record.status === "planned" || record.status === "in_progress") && record.verificationEvidence.length > 0) {
    return !evidence.some((row) => isSubstantiveEvidence(row) && evidenceCoverTokens(row.covers).includes("all"));
  }
  if (record.status === "implemented") return !hasSubstantiveEvidence(evidence);
  if (record.status !== "verified") return false;
  return record.acceptanceCriteria.length === 0
    || !hasSubstantiveEvidence(evidence)
    || record.acceptanceCriteria.some((criterion) => !criterion.checked || !evidenceCovers(evidence, criterion.id));
}

function deterministicOccurrence(records: readonly SpecRequirementRecord[]): SpecRequirementRecord {
  return [...records].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))[0]!;
}

function normalizedDiagnosticPath(value: string): string {
  return value.replaceAll("\\", "/").replace(/^\.\//u, "");
}

function diagnosticRequirementIds(
  diagnostic: ReadinessDiagnostic,
  records: readonly SpecRequirementRecord[]
): ReadonlySet<string> {
  const owners = new Set<string>();
  if (diagnostic.requirementId) owners.add(diagnostic.requirementId);
  if (diagnostic.filePath && diagnostic.line !== undefined) {
    const expectedPath = normalizedDiagnosticPath(diagnostic.filePath);
    const line = diagnostic.line;
    const matches = records.filter((record) =>
      record.filePath !== undefined &&
      normalizedDiagnosticPath(record.filePath) === expectedPath &&
      record.headingLine !== undefined &&
      line >= record.headingLine &&
      (record.blockEndLine === undefined || line <= record.blockEndLine));
    if (matches.length > 1) {
      throw new Error(`Readiness diagnostic ${diagnostic.code} maps to multiple Requirement blocks`);
    }
    if (matches.length === 1) {
      const locatedId = matches[0]!.id;
      if (diagnostic.requirementId !== undefined && diagnostic.requirementId !== locatedId) {
        throw new Error(`Readiness diagnostic ${diagnostic.code} has contradictory Requirement ownership`);
      }
      owners.add(locatedId);
    }
  }
  return owners;
}

/**
 * Keeps errors and warnings deterministically owned by the exact allowlist or its transitive hard
 * dependencies, so an unrelated baseline warning cannot silently widen a lane's requirement scope.
 */
export function scopeRequirementDiagnostics(
  records: readonly SpecRequirementRecord[],
  diagnostics: readonly ReadinessDiagnostic[],
  requirementIds: readonly string[],
  options: { readonly preserveWarningCodes?: ReadonlySet<string> } = {}
): ReadinessDiagnostic[] {
  const byId = new Map<string, SpecRequirementRecord[]>();
  for (const record of records) {
    const occurrences = byId.get(record.id) ?? [];
    occurrences.push(record);
    byId.set(record.id, occurrences);
  }
  const relevantIds = new Set<string>();
  const visit = (id: string): void => {
    if (relevantIds.has(id)) return;
    relevantIds.add(id);
    const occurrences = byId.get(id) ?? [];
    if (occurrences.length !== 1) return;
    for (const dependencyId of hardDependencyIds(occurrences[0]!)) visit(dependencyId);
  };
  for (const id of requirementIds) visit(id);

  return diagnostics.filter((item) => {
    if (item.severity === "error") return true;
    // @req FR-NODE-307 AC-8 — a criterion over the length threshold is a hygiene warning that blocks
    // neither a write nor a dispatch, like the Completed Work Log SRS-W015. @req FR-NODE-331 AC-6 — so
    // is a repeated criterion head (SRS-W084): a repository full of them would block every dispatch.
    if (item.severity !== "warning" || item.code === "SRS-W015" || item.code === "SRS-W083" || item.code === "SRS-W084") return false;
    if (options.preserveWarningCodes?.has(item.code)) return true;
    const owners = [...diagnosticRequirementIds(item, records)];
    if (owners.length > 0) return owners.some((owner) => relevantIds.has(owner));
    // Unknown, source-less and global structural warnings stay fail-closed. Only a precisely
    // located Completed Work history warning is known unrelated baseline debt.
    const provenCompletedWorkBaseline = (item.code === "SRS-W012" || item.code === "SRS-W013")
      && item.filePath !== undefined
      && item.line !== undefined;
    return !provenCompletedWorkBaseline;
  });
}

/**
 * Derives `hardDependenciesSatisfied`, `lifecycleReady`, `evidenceDrift` and `ownershipVerified`
 * from raw records.
 * Extra properties a caller attached are never consulted, so readiness cannot be self-attested.
 */
export function deriveCanonicalRequirementReadiness(
  snapshot: RequirementSnapshot,
  target: string,
  requirementIds: readonly string[]
): DerivedRequirementReadiness[] {
  return judgedReadiness(snapshot, target, requirementIds).derived;
}

/**
 * Why the snapshot, or one requirement in it, is not trusted. @req FR-NODE-298 — a refusal that gave
 * only four false flags was read as "verified is not ready", when the snapshot was what failed.
 */
export interface SnapshotInvalidCause {
  readonly cause: "summary-contradicts-records" | "diagnostics-truncated" | "error-diagnostic" | "unowned-warning" | "requirement-warning";
  /** The summary fields that disagree with the records. */
  readonly fields?: readonly string[];
  /** `diagnostics-truncated`: how many diagnostics exist, how many the snapshot holds, and the bound. */
  readonly total?: number;
  readonly returned?: number;
  readonly limit?: number;
  readonly code?: string;
  readonly count?: number;
  /** The message of the first diagnostic of this code. */
  readonly message?: string;
  /** `unowned-warning`: where the first diagnostic of this code points, and why nothing owns it. @req FR-NODE-321 AC-3 */
  readonly filePath?: string;
  readonly line?: number;
  readonly hint?: string;
}

function causesByCode(cause: SnapshotInvalidCause["cause"], diagnostics: readonly ReadinessDiagnostic[]): SnapshotInvalidCause[] {
  const groups = new Map<string, ReadinessDiagnostic[]>();
  for (const item of diagnostics) groups.set(item.code, [...(groups.get(item.code) ?? []), item]);
  return [...groups].map(([code, items]) => ({ cause, code, count: items.length, message: items[0]!.message }));
}

/**
 * An unowned warning that points at a place names it, and says that the snapshot holds no record
 * there: a snapshot of one target lacks the block of another target the warning sits in.
 * @req FR-NODE-321 AC-3
 */
function unownedCauses(diagnostics: readonly ReadinessDiagnostic[]): SnapshotInvalidCause[] {
  return causesByCode("unowned-warning", diagnostics).map((cause) => {
    const first = diagnostics.find((item) => item.code === cause.code)!;
    if (first.filePath === undefined) return cause;
    const at = first.line === undefined ? first.filePath : `${first.filePath}:${first.line}`;
    return {
      ...cause,
      filePath: first.filePath,
      ...(first.line === undefined ? {} : { line: first.line }),
      hint: `The snapshot holds no record at ${at}, so no requirement owns this warning. If a requirement block is there, build the snapshot from the whole repository (speckiwi list --format=full --json); otherwise fix the warning there.`
    };
  });
}

/**
 * The one judgement of a snapshot: the causes that make every record in it untrusted, and the
 * requirements a warning of their own makes untrusted. The readiness flags and the refusal's causes
 * are both read from it, so a refusal cannot show an invalid snapshot without saying why.
 * @req FR-NODE-298 AC-4
 */
function judgeSnapshot(
  snapshot: RequirementSnapshot,
  target: string,
  requirementIds: readonly string[]
): { global: SnapshotInvalidCause[]; byRequirement: ReadonlyMap<string, SnapshotInvalidCause[]> } {
  const scopedWarnings = scopeRequirementDiagnostics(snapshot.records, snapshot.diagnostics, requirementIds)
    .filter((item) => item.severity === "warning");
  const owned = new Map<string, ReadinessDiagnostic[]>();
  const unowned: ReadinessDiagnostic[] = [];
  for (const item of scopedWarnings) {
    const owners = diagnosticRequirementIds(item, snapshot.records);
    if (owners.size === 0) unowned.push(item);
    for (const id of owners) owned.set(id, [...(owned.get(id) ?? []), item]);
  }
  const fields = summaryContradictions(snapshot, target);
  const truncation = snapshot.diagnosticsTruncation;
  const global: SnapshotInvalidCause[] = [
    // @req FR-NODE-308 AC-1 — a bounded list may have dropped a diagnostic a requirement in scope
    // owns, so the snapshot is not judged; the cause says how to get the whole list.
    ...(truncation
      ? [{
        cause: "diagnostics-truncated" as const,
        ...truncation,
        message: `The snapshot holds ${truncation.returned} of ${truncation.total} diagnostics (bounded to ${truncation.limit}); rebuild it from list_requirements with includeAllDiagnostics: true.`
      }]
      : []),
    ...(fields.length > 0 ? [{ cause: "summary-contradicts-records" as const, fields }] : []),
    ...causesByCode("error-diagnostic", snapshot.diagnostics.filter((item) => item.severity === "error")),
    ...unownedCauses(unowned)
  ];
  return {
    global,
    byRequirement: new Map([...owned].map(([id, items]) => [id, causesByCode("requirement-warning", items)]))
  };
}

function judgedReadiness(
  snapshot: RequirementSnapshot,
  target: string,
  requirementIds: readonly string[]
): {
  derived: DerivedRequirementReadiness[];
  causesOf: (id: string) => SnapshotInvalidCause[];
  missingOf: (id: string) => string[];
  unsatisfiedOf: (id: string) => UnsatisfiedDependency[];
} {
  if (!target.trim()) throw new Error("A target is required for canonical readiness derivation");
  if (requirementIds.length === 0 || !sameStringSet(requirementIds, [...new Set(requirementIds)])) {
    throw new Error("Canonical readiness requires a non-empty, duplicate-free requirement allowlist");
  }
  const byId = new Map<string, SpecRequirementRecord[]>();
  for (const record of snapshot.records) {
    const occurrences = byId.get(record.id) ?? [];
    occurrences.push(record);
    byId.set(record.id, occurrences);
  }

  const judgement = judgeSnapshot(snapshot, target, requirementIds);
  const causesOf = (id: string): SnapshotInvalidCause[] => [...judgement.global, ...(judgement.byRequirement.get(id) ?? [])];
  const recordInvalid = (id: string): boolean => causesOf(id).length > 0;
  const selectedIds = new Set(requirementIds);

  // @req FR-NODE-328 AC-3 AC-4 — the walk returns why each blocking dependency blocks; the boolean is
  // whether it returned anything, so the flag and its causes come from one judgement (FR-NODE-298 AC-4).
  // A dependency with no record blocks too; it is named by missingDependencies, not here.
  type Block = { readonly id: string; readonly reason: UnsatisfiedDependencyReason | "missing-record"; readonly via: readonly string[] };
  const dependencyBlocks = (dependencyId: string, path: readonly string[]): Block[] => {
    const block = (reason: Block["reason"]): Block[] => [{ id: dependencyId, reason, via: path.slice(1) }];
    if (path.includes(dependencyId)) return block("cycle");
    const occurrences = byId.get(dependencyId) ?? [];
    if (occurrences.length === 0) return block("missing-record");
    if (occurrences.length > 1) return block("duplicate-record");
    const dependency = occurrences[0]!;
    if (recordInvalid(dependency.id)) return block("invalid-record");
    if (!isLifecycleReady(dependency)) return block("lifecycle-not-ready");
    if (!selectedIds.has(dependencyId) && dependency.status !== "implemented" && dependency.status !== "verified") {
      return block("outside-set-not-complete");
    }
    if (recordEvidenceDrift(dependency, recordInvalid(dependency.id))) return block("evidence-drift");
    return hardDependencyIds(dependency).flatMap((id) => dependencyBlocks(id, [...path, dependencyId]));
  };
  const blocksOf = (record: SpecRequirementRecord): Block[] => hardDependencyIds(record).flatMap((dependencyId) => dependencyBlocks(dependencyId, [record.id]));

  const derived = requirementIds.flatMap((id) => {
    const occurrences = byId.get(id) ?? [];
    if (occurrences.length === 0) return [];
    const record = deterministicOccurrence(occurrences);
    const invalid = recordInvalid(record.id);
    return [{
      id: record.id,
      target: record.target,
      status: record.status,
      stability: record.stability,
      hardDependenciesSatisfied: !invalid
        && isLifecycleReady(record)
        && blocksOf(record).length === 0,
      lifecycleReady: !invalid && isLifecycleReady(record),
      evidenceDrift: recordEvidenceDrift(record, invalid),
      ownershipVerified: !invalid && occurrences.length === 1 && record.target === target
    }];
  });
  // @req FR-NODE-321 AC-6 — the ids a dependency walk meets that no record answers.
  const missingOf = (id: string): string[] => {
    const missing: string[] = [];
    const seen = new Set<string>();
    const walk = (current: string): void => {
      for (const dependencyId of hardDependencyIds(deterministicOccurrence(byId.get(current)!))) {
        if (seen.has(dependencyId)) continue;
        seen.add(dependencyId);
        if (!byId.has(dependencyId)) missing.push(dependencyId);
        else walk(dependencyId);
      }
    };
    if (byId.has(id)) walk(id);
    return missing;
  };
  // @req FR-NODE-328 AC-1 AC-3 AC-4 — the blocks the flag was judged from, named once each in id order;
  // none when the requirement itself was refused before its dependencies were walked.
  const unsatisfiedOf = (id: string): UnsatisfiedDependency[] => {
    const occurrences = byId.get(id) ?? [];
    if (occurrences.length === 0) return [];
    const record = deterministicOccurrence(occurrences);
    if (recordInvalid(record.id) || !isLifecycleReady(record)) return [];
    const named = new Map<string, UnsatisfiedDependency>();
    for (const block of blocksOf(record)) {
      if (block.reason === "missing-record") continue;
      // Reached by two paths (a diamond), it is one dependency: named once, by the first path walked.
      const key = JSON.stringify([block.id, block.reason]);
      if (named.has(key)) continue;
      const dependency = deterministicOccurrence(byId.get(block.id)!);
      named.set(key, {
        id: block.id,
        status: dependency.status,
        stability: dependency.stability,
        reason: block.reason,
        ...(block.via.length > 0 ? { via: block.via } : {}),
        ...(block.reason === "outside-set-not-complete" ? { hint: OUTSIDE_SET_NOT_COMPLETE_HINT } : {})
      });
    }
    const order = (entry: UnsatisfiedDependency): string => JSON.stringify([entry.id, entry.via ?? [], entry.reason]);
    return [...named.values()].sort((left, right) => (order(left) < order(right) ? -1 : order(left) > order(right) ? 1 : 0));
  };
  return { derived, causesOf, missingOf, unsatisfiedOf };
}

/**
 * Phase 3.c′: refuses the dispatch unless every requested requirement derives as ready. A
 * requirement the snapshot does not carry has no derivation at all, so it is reported unresolved
 * rather than dropped — the drop is what would let an unknown id pass as satisfied.
 */
export function assertRequirementsReady(
  snapshot: RequirementSnapshot,
  target: string,
  requirementIds: readonly string[]
): DerivedRequirementReadiness[] {
  const { derived, causesOf, missingOf, unsatisfiedOf } = judgedReadiness(snapshot, target, requirementIds);
  const resolved = new Set(derived.map((entry) => entry.id));
  const unresolved = requirementIds.filter((id) => !resolved.has(id));
  const notReady = derived
    .filter((entry) => !entry.hardDependenciesSatisfied || entry.evidenceDrift || !entry.ownershipVerified)
    .map((entry): NotReadyRequirement => {
      const causes = causesOf(entry.id);
      const missing = missingOf(entry.id);
      const unsatisfied = unsatisfiedOf(entry.id);
      return {
        ...entry,
        ...(causes.length > 0 ? { invalidBecause: causes } : {}),
        ...(missing.length > 0 ? { missingDependencies: missing } : {}),
        ...(unsatisfied.length > 0 ? { unsatisfiedDependencies: unsatisfied } : {})
      };
    });
  if (notReady.length > 0 || unresolved.length > 0) throw new RequirementNotReadyError(notReady, unresolved);
  return derived;
}
