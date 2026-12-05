import { createHash } from "node:crypto";
import path from "node:path";
import { diagnostic } from "../diagnostic.js";
import { COVERS_ACCEPTED_FORMS, coversRangeIn } from "../evidence-covers.js";
import { parseReportPathCell } from "../completed-work/report-paths.js";
import { TARGET_STATUS_ACTIVE, TARGET_STATUS_RELEASED } from "../target-types.js";
import {
  PREFIX_TYPE,
  LEGACY_STABILITY_LEVELS,
  PRIORITY_LEVELS,
  REQUIREMENT_STATUSES,
  REQUIREMENT_TYPES,
  RISK_LEVELS,
  STABILITY_LEVELS,
  type Diagnostic,
  type ParsedWorkspace,
  type RequirementRecord
} from "../types.js";
import { successorProblem } from "../parser/ac-parser.js";
import { judgeDiscardedTraceTargets } from "../discarded-trace-target.js";
import { workspaceConflictMarkers } from "../parser/conflict-markers.js";
import { REQUIREMENT_ID_SOURCE } from "../testing/test-citations.js";
import { isDependsOnRelation, isRequirementDependency, requirementDependencyIds } from "../requirement-dependency.js";
import { LONG_CRITERION_THRESHOLD } from "./criterion-length.js";
import { registerValidationRule } from "./rule-registry.js";
import { collectSsotLiteralDrift, type SsotLiteralFinding, type SsotTextSpan } from "./ssot-literal-drift.js";
import {
  findReferenceStyleRulesLines,
  findRulesPointers,
  pointerNeedsRefresh,
  referenceStyleRulesLinePointsAtBundled,
  rulesPointerLines,
  specDocumentRole
} from "../bootstrap/rules-references.js";
import { BUNDLED_RULES_VERSION, BUNDLED_SRS_RULES_FILENAME } from "../bootstrap/templates.js";

function includes(values: readonly string[], value: string): boolean {
  return values.includes(value);
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
}

/**
 * @req FR-PARSE-034 — group scope documents by the ordering number their file name leads with.
 * The number is compared by value, so `01.` and `1.` are one position rather than two, and the
 * returned file names are the bare names a reader sees in docs/spec. Documents with no leading
 * number carry no ordering position and are left out.
 */
function scopeDocumentsByLeadingNumber(relativePaths: Iterable<string>): Map<number, string[]> {
  const byNumber = new Map<number, string[]>();
  for (const relativePath of relativePaths) {
    // Only files that sit directly in docs/spec hold an ordering position, so two files with the same
    // name in different directories are not a collision (FR-NODE-088 AC-6). The caller decides which
    // of those files to consider; filtering to .srs.md here would silently drop the numbered sidecars
    // it deliberately passes in.
    if (!/^docs\/spec\/[^/]+$/.test(relativePath.replace(/\\/g, "/"))) continue;
    const fileName = relativePath.slice(relativePath.lastIndexOf("/") + 1);
    const match = /^(\d+)\./.exec(fileName);
    if (!match) continue;
    const value = Number.parseInt(match[1] ?? "", 10);
    if (!Number.isFinite(value)) continue;
    const bucket = byNumber.get(value);
    if (bucket) bucket.push(fileName);
    else byNumber.set(value, [fileName]);
  }
  for (const documents of byNumber.values()) documents.sort();
  return byNumber;
}

export function normalizeScopeDocument(document: string): string {
  const withoutAnchor = document.trim().replace(/#.*$/, "").replace(/\\/g, "/");
  if (!withoutAnchor) return "";
  const withoutDot = withoutAnchor.replace(/^\.\//, "");
  return withoutDot.startsWith("docs/spec/") ? withoutDot : `docs/spec/${withoutDot}`;
}

function countBy(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

interface DuplicateRequirementOccurrence {
  filePath: string;
  headingLine: number;
  title: string;
  target: string;
  status: string;
  stability?: string;
  marker?: "DISCARDED" | "DRAFT";
  markerState?: "DISCARDED" | "DRAFT";
  blockHash: string;
}

interface DuplicateRequirementDiagnosticDetails {
  duplicateId: string;
  occurrences: DuplicateRequirementOccurrence[];
  nextAction: {
    kind: "select-duplicate-occurrence";
    requiresSelectedOccurrence: true;
    message: string;
  };
}

// @req REL-PARSE-003
function compareRecordLocation(left: RequirementRecord, right: RequirementRecord): number {
  const fileOrder = left.filePath.localeCompare(right.filePath);
  if (fileOrder !== 0) return fileOrder;
  return left.headingLine - right.headingLine;
}

// @req REL-PARSE-003
function blockHashFor(record: RequirementRecord): string {
  const source = record.markdown ?? `${record.id}\n${record.filePath}\n${record.headingLine}\n${record.title}`;
  return createHash("sha256").update(source).digest("hex");
}

// @req REL-PARSE-003
function duplicateRequirementDetails(duplicateId: string, records: RequirementRecord[]): DuplicateRequirementDiagnosticDetails {
  const occurrences = records.map((record) => {
    const occurrence: DuplicateRequirementOccurrence = {
      filePath: record.filePath,
      headingLine: record.headingLine,
      title: record.title,
      target: record.target,
      status: record.status,
      blockHash: blockHashFor(record)
    };
    if (record.stability) occurrence.stability = record.stability;
    if (record.marker) {
      occurrence.marker = record.marker;
      occurrence.markerState = record.marker;
    }
    return occurrence;
  });
  return {
    duplicateId,
    occurrences,
    nextAction: {
      kind: "select-duplicate-occurrence",
      requiresSelectedOccurrence: true,
      message: "Select one duplicate occurrence before repair planning can modify SRS Markdown."
    }
  };
}

interface DiagnosticNextAction {
  recommendedTool: string;
  message: string;
}

interface IndexedRowOccurrence {
  value: string;
  line?: number;
}

interface SummaryDrift {
  key: string;
  expectedCount: number;
  actualCount: number;
  line?: number;
}

// @req REL-PARSE-002
function nextAction(recommendedTool: string, message: string): DiagnosticNextAction {
  return { recommendedTool, message };
}

// @req REL-PARSE-002
function location(filePath: string, line?: number): { filePath: string; line?: number } {
  return {
    filePath,
    ...(typeof line === "number" ? { line } : {})
  };
}

// @req REL-PARSE-002
function duplicateRowDetails(kind: string, field: "target" | "prefix", value: string, occurrences: IndexedRowOccurrence[]): Record<string, unknown> {
  return {
    kind,
    [field]: value,
    occurrences,
    nextAction: nextAction("edit-index-row", `Resolve the duplicate ${field} row before continuing validation repair.`)
  };
}

// @req REL-PARSE-002
function rollupDriftDetails(summary: string, drift: SummaryDrift): Record<string, unknown> {
  return {
    kind: "rollup-drift",
    summary,
    key: drift.key,
    expectedCount: drift.expectedCount,
    actualCount: drift.actualCount,
    nextAction: nextAction("update-index-rollup", `Recalculate the ${summary} row for ${drift.key}.`)
  };
}

// @req REL-PARSE-002
function missingScopeDocumentDetails(scopeDocument: string, scope: string): Record<string, unknown> {
  return {
    kind: "missing-scope-document",
    document: scopeDocument,
    scope,
    nextAction: nextAction("create-scope-document-or-fix-scope-map", "Create the missing SRS file or correct the Scope Map document path.")
  };
}

// @req REL-PARSE-002
function malformedReportPathDetails(token: string, reason: string): Record<string, unknown> {
  return {
    kind: "malformed-completed-work-report-path",
    token,
    reason,
    nextAction: nextAction("fix-completed-work-report-path", "Replace the malformed Completed Work Log report path with a repository-relative POSIX path.")
  };
}

// @req FR-PARSE-021
function duplicateCompletedWorkSourceDetails(sources: string[]): Record<string, unknown> {
  return {
    kind: "duplicate-completed-work-source",
    sources,
    nextAction: nextAction("migrate-completed-work-log", "Keep Completed Work Log rows in one source before continuing.")
  };
}

// @req FR-PARSE-021
function uniqueCompletedWorkSources(entries: Array<{ filePath?: string }>): string[] {
  return [...new Set(entries.map((entry) => entry.filePath ?? "docs/spec/00.index.md"))].sort();
}

// @req REL-PARSE-002
function summaryDrifts<T extends { count: number; line?: number }>(entries: T[], actual: Map<string, number>, keyFor: (entry: T) => string): SummaryDrift[] {
  const expectedKeys = new Set<string>();
  const drifts: SummaryDrift[] = [];
  for (const entry of entries) {
    const key = keyFor(entry).trim();
    if (!key) continue;
    expectedKeys.add(key);
    const actualCount = actual.get(key) ?? 0;
    if (actualCount !== entry.count) {
      drifts.push({
        key,
        expectedCount: entry.count,
        actualCount,
        ...(typeof entry.line === "number" ? { line: entry.line } : {})
      });
    }
  }
  for (const [key, actualCount] of actual) {
    if (!expectedKeys.has(key)) {
      drifts.push({ key, expectedCount: 0, actualCount });
    }
  }
  return drifts;
}

function isKnownStabilityValue(value: string): boolean {
  return includes(STABILITY_LEVELS, value) || includes(LEGACY_STABILITY_LEVELS, value);
}

function isLegacyStabilityValue(value: string): boolean {
  return includes(LEGACY_STABILITY_LEVELS, value);
}

function targetIsActiveOrReleased(status: string): boolean {
  return status === TARGET_STATUS_ACTIVE || status === TARGET_STATUS_RELEASED;
}

export function isRequirementInActiveOrReleasedTarget(workspace: ParsedWorkspace, record: RequirementRecord): boolean {
  if (!record.target) return false;
  if (workspace.index.activeTarget === record.target) return true;
  return workspace.index.targets.some((target) => target.target === record.target && targetIsActiveOrReleased(target.status));
}

export function isDraftImplementationContractBlocked(record: RequirementRecord): boolean {
  return record.stability === "draft" && record.status !== "discarded";
}

function isExplicitChangeNoteCell(value: string): boolean {
  const normalized = value.trim();
  return normalized !== "" && normalized !== "-";
}

function hasExplicitChangeNote(record: RequirementRecord): boolean {
  return (record.changeNotes ?? []).some(
    (row) => isExplicitChangeNoteCell(row.date) && isExplicitChangeNoteCell(row.change) && isExplicitChangeNoteCell(row.reason)
  );
}

export function isVerifiedRequirementValid(record: RequirementRecord): boolean {
  return (
    record.acceptanceCriteria.length > 0 &&
    record.acceptanceCriteria.every((criterion) => criterion.checked) &&
    record.verificationEvidence.some((row) => row.reference.trim() !== "")
  );
}

/**
 * @req FR-PARSE-044 AC-4 — an AC number names one criterion for life: a test line or a `Covers` cell
 * that names it must not silently bind to another criterion, so a number held twice in one block,
 * live or expired, is an error. A successor an expired marker names is a requirement reference and
 * fails the way a dangling trace link does.
 */
function acceptanceCriterionNumberDiagnostics(record: RequirementRecord, records: readonly RequirementRecord[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const expired = record.expiredAcceptanceCriteria ?? [];
  const seen = new Set<string>();
  for (const criterion of [...record.acceptanceCriteria, ...expired].sort((left, right) => left.line - right.line)) {
    if (seen.has(criterion.id)) {
      diagnostics.push(
        diagnostic("SRS-E078", "error", `Duplicate acceptance criterion number ${criterion.id} in ${record.id}`, {
          filePath: record.filePath,
          line: criterion.line,
          requirementId: record.id
        })
      );
    }
    seen.add(criterion.id);
  }
  for (const criterion of expired) {
    const unusable = criterion.successor ? successorProblem(record.id, criterion.successor, records) : undefined;
    if (unusable) {
      diagnostics.push(
        diagnostic("SRS-E012", "error", `Trace target does not exist: ${unusable} (successor of expired ${criterion.id} of ${record.id})`, {
          filePath: record.filePath,
          line: criterion.line,
          requirementId: record.id
        })
      );
    }
  }
  return diagnostics;
}

// @req FR-PARSE-044 AC-6
/**
 * How to clear a stale SRS rules file name, which depends on who owns the line. `speckiwi upgrade`
 * rewrites only the tool-owned rules pointers, so naming it for an author's line would promise a fix
 * the command never makes.
 */
// @req FR-PARSE-044 AC-6
/**
 * A reference-style Rules row or Reference Documents entry is author text the tool does not manage and
 * upgrade leaves alone, so validate reports it on the row's own line, asking the author to check it,
 * unless the line already leads to the bundled rules. A drift finding on its definition line stays as is.
 */
function staleReferenceStyleRulesFindings(workspace: ParsedWorkspace): SsotLiteralFinding[] {
  return workspace.files.flatMap((file) =>
    findReferenceStyleRulesLines(file.lines.join("\n"), specDocumentRole(file.relativePath))
      .filter((found) => !referenceStyleRulesLinePointsAtBundled(found, file.relativePath))
      .map((found) => ({
        filePath: file.relativePath,
        line: found.line,
        constantName: "BUNDLED_SRS_RULES_FILENAME",
        expected: BUNDLED_SRS_RULES_FILENAME,
        found: path.posix.basename(found.destination ?? ""),
        message: `BUNDLED_SRS_RULES_FILENAME is ${BUNDLED_SRS_RULES_FILENAME}, but this reference-style link is not managed by the tool and does not lead to it (${found.destination ?? "no definition"}); check by hand that it points at v${BUNDLED_RULES_VERSION}`
      }))
  );
}

function rulesFileGuidance(workspace: ParsedWorkspace, finding: SsotLiteralFinding): string {
  if (finding.constantName !== "BUNDLED_SRS_RULES_FILENAME") return "";
  const file = workspace.files.find((entry) => entry.relativePath === finding.filePath);
  // "Upgrade rewrites this line" is pointerNeedsRefresh, the verdict upgrade itself applies, so this
  // guidance names upgrade for exactly the lines upgrade rewrites.
  const rewritten =
    file !== undefined &&
    findRulesPointers(file.lines.join("\n"), specDocumentRole(file.relativePath)).some(
      (pointer) => rulesPointerLines(pointer).includes(finding.line) && pointerNeedsRefresh(pointer, file.relativePath)
    );
  return rewritten
    ? ". This line is a rules pointer the tool writes: run `speckiwi upgrade` to point it at the bundled rules."
    : `. This line is author text, which \`speckiwi upgrade\` does not rewrite: change it by hand to ${BUNDLED_SRS_RULES_FILENAME}, in the link target as well.`;
}

/**
 * @req FR-PARSE-039 — the stretches of text that say what is true now.
 *
 * A requirement body is reported at the line the offending text sits on, not at the block
 * heading: two drifted values in one body are two occurrences, and a shared line number would
 * fold them into one. And a reference sample outside any requirement block counts, because it
 * tells a reader what to write rather than what was once written; the appendix carried a stale
 * agent-instruction block that nothing reported while every criterion around it was repaired.
 */
export function collectSsotSpans(workspace: ParsedWorkspace): SsotTextSpan[] {
  const spans: SsotTextSpan[] = [];

  const withLines = (record: RequirementRecord, section: SsotTextSpan["section"], text: string, fallback: number) => {
    const file = workspace.files.find((entry) => entry.relativePath === record.filePath || entry.path === record.filePath);
    const line = file === undefined ? fallback : locateInFile(file.lines, text, record.blockStartLine ?? fallback);
    spans.push({ requirementId: record.id, filePath: record.filePath, line, section, text });
  };

  for (const record of [...workspace.records, ...(workspace.stepRecords ?? [])]) {
    for (const criterion of record.acceptanceCriteria) {
      spans.push({
        requirementId: record.id,
        filePath: record.filePath,
        line: typeof criterion.line === "number" ? criterion.line : record.headingLine,
        section: "acceptanceCriteria",
        text: criterion.text
      });
    }
    for (const link of record.traceLinks ?? []) {
      const reference = String(link.reference ?? "").trim();
      if (reference === "") continue;
      spans.push({
        requirementId: record.id,
        filePath: record.filePath,
        line: typeof (link as { line?: number }).line === "number" ? (link as { line: number }).line : record.headingLine,
        section: "traceLinks",
        text: reference
      });
    }
    if (typeof record.requirement === "string" && record.requirement.trim() !== "") {
      withLines(record, "requirement", record.requirement, record.headingLine);
    }
    // A reference names a file that has to exist. The Notes beside it narrate a run that happened,
    // so naming the value in force at that time is what that column is for.
    for (const row of record.verificationEvidence ?? []) {
      const reference = String(row.reference ?? "").trim();
      if (reference === "") continue;
      spans.push({
        requirementId: record.id,
        filePath: record.filePath,
        line: typeof (row as { line?: number }).line === "number" ? (row as { line: number }).line : record.headingLine,
        section: "evidenceReference",
        text: reference
      });
    }
    // The metadata row, not the block heading. A finding reported thirteen lines above the text it
    // is about sends a reader hunting through a twelve-thousand-line file.
    for (const doc of record.relatedDocs ?? []) {
      const text = String(doc ?? "").trim();
      if (text === "") continue;
      withLines(record, "relatedDocs", text, record.headingLine);
    }
  }

  // Everything in a parsed document that no requirement block covers. A sample block, a table
  // of shipped filenames, a quoted heading: all of them state what the tool produces now.
  const covered = new Map<string, Array<[number, number]>>();
  for (const record of workspace.records) {
    const ranges = covered.get(record.filePath) ?? [];
    ranges.push([record.blockStartLine ?? record.headingLine, record.blockEndLine ?? record.headingLine]);
    covered.set(record.filePath, ranges);
  }
  // The index parser already resolves every Completed Work Log row to a file and a line, and the
  // SRS-W011..W015 diagnostics report on those lines. Excluding them by position needs no vocabulary
  // and cannot drift the way a list of heading names can.
  const loggedLines = new Map<string, Set<number>>();
  for (const entry of workspace.index.completedWork ?? []) {
    if (entry.filePath === undefined || typeof entry.line !== "number") continue;
    const key = entry.filePath.replace(/\\/g, "/");
    const lines = loggedLines.get(key) ?? new Set<number>();
    lines.add(entry.line);
    loggedLines.set(key, lines);
  }

  for (const file of workspace.files) {
    const ranges = covered.get(file.relativePath) ?? covered.get(file.path) ?? [];
    // A document that is a log end to end stays one whatever its headings say; elsewhere a heading
    // opens or closes a retrospective section.
    const logged = loggedLines.get(file.relativePath.replace(/\\/g, "/")) ?? new Set<number>();
    const wholeDocument = isRetrospectiveDocument(file.relativePath);
    let retrospective = wholeDocument;
    // A heading inside a fenced block is a sample of some document, not a heading of this one.
    // Without this, one line in a fenced sample silences every section after it — a recall hole
    // that reports nothing and says nothing about why.
    let fenced = false;
    file.lines.forEach((text: string, index: number) => {
      const line = index + 1;
      if (/^\s*(```|~~~)/.test(text)) { fenced = !fenced; return; }

      const heading = /^#{1,3}\s+(.*)$/.exec(text);
      if (heading && !fenced && !wholeDocument) retrospective = isRetrospectiveHeading(heading[1] ?? "");
      if (retrospective) return;
      if (logged.has(line)) return;
      if (ranges.some(([start, end]) => line >= start && line <= end)) return;
      if (text.trim() === "") return;
      spans.push({ filePath: file.relativePath, line, section: "sample", text });
    });
  }

  return spans;
}

/**
 * Document-level sections that record what was true at the time.
 *
 * A requirement block has its own Change Notes, and those are already exempt. A document has the
 * same thing at the top level — the Completed Work Log and the change history — and treating
 * everything outside a requirement block as a live statement swept them in. It reported nothing
 * only because those sections happened to name no registered constant; the next completed-work row
 * naming one would have been reported, and "fixing" it would mean falsifying the record.
 */
const RETROSPECTIVE_HEADINGS = [
  "change notes",
  "change history",
  "revision history",
  "completed work log",
  "completed work record"
];

function isRetrospectiveHeading(heading: string): boolean {
  const normalized = heading.toLowerCase().replace(/^[\d.\s]+/, "").trim();
  return RETROSPECTIVE_HEADINGS.some((name) => normalized.startsWith(name));
}

/** A document that is a log end to end, rather than one that carries a log section. */
function isRetrospectiveDocument(relativePath: string): boolean {
  return /completed-work-log\.md$/.test(relativePath.replace(/\\/g, "/"));
}

/** The 1-based line `text` starts on, searching from `from`; falls back to `from`. */
function locateInFile(lines: readonly string[], text: string, from: number): number {
  const needle = text.split(/\r?\n/)[0]?.trim();
  if (!needle) return from;
  for (let index = Math.max(0, from - 1); index < lines.length; index += 1) {
    if ((lines[index] ?? "").includes(needle)) return index + 1;
  }
  return from;
}

const PROSE_DEPENDENCY = /\bdepends on\b/i;
const REQUIREMENT_ID_PATTERN = new RegExp(`\\b${REQUIREMENT_ID_SOURCE}\\b`, "g");

/**
 * @req FR-PARSE-045 AC-1, AC-2 — every dependency is a `Requirement` / `depends_on` Trace Link row,
 * which is the only form the readiness and work-graph readers see. A `depends on <ID>` in the prose
 * sections with no such row, and a `depends_on` row naming something other than a requirement, are
 * dependencies no tool can read.
 */
function dependencyTraceDiagnostics(record: RequirementRecord, ids: ReadonlySet<string>, fileLines: readonly string[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  // @req FR-PARSE-045 AC-4 — a verified or discarded block records a closed decision; the rule does not reopen it.
  if (record.status === "verified" || record.status === "discarded") return diagnostics;
  const traced = new Set(requirementDependencyIds(record));
  const proseLines = [record.requirement, record.rationale, record.implementationNotes]
    .flatMap((text) => (text ?? "").split(/\r?\n/))
    .map((text) => ({ text, line: locateInFile(fileLines, text, record.blockStartLine ?? record.headingLine) }));
  const criterionLines = record.acceptanceCriteria.map((criterion) => ({ text: criterion.text, line: criterion.line ?? record.headingLine }));
  const reported = new Set<string>();
  for (const { text, line } of [...proseLines, ...criterionLines]) {
    const phrase = PROSE_DEPENDENCY.exec(text);
    if (phrase === null) continue;
    for (const match of text.slice(phrase.index + phrase[0].length).matchAll(REQUIREMENT_ID_PATTERN)) {
      const id = match[0];
      if (!ids.has(id) || traced.has(id) || reported.has(id)) continue;
      reported.add(id);
      diagnostics.push(
        diagnostic("SRS-W078", "warning", `${record.id} states that it depends on ${id} only in prose; add a Requirement / depends_on Trace Link row for ${id}`, {
          filePath: record.filePath,
          line,
          requirementId: record.id
        })
      );
    }
  }
  for (const trace of record.traceLinks) {
    if (!isDependsOnRelation(trace) || isRequirementDependency(trace)) continue;
    diagnostics.push(
      diagnostic("SRS-W080", "warning", `${record.id} has a depends_on Trace Link row whose target ${trace.reference} is a ${trace.type}, not a requirement`, {
        filePath: record.filePath,
        ...(typeof trace.line === "number" ? { line: trace.line } : {}),
        requirementId: record.id
      })
    );
  }
  return diagnostics;
}

export function registerDefaultRules(): void {
  registerValidationRule((workspace) => {
    const diagnostics: Diagnostic[] = [...workspace.diagnostics];
    const targets = new Set(workspace.index.targets.map((target) => target.target));
    const scopes = new Set(workspace.index.scopes.flatMap((scope) => [scope.prefix, scope.scope]).filter(Boolean));
    const ids = new Set(workspace.records.map((record) => record.id));
    const discardedTargets = judgeDiscardedTraceTargets(workspace.records);
    const recordsById = new Map(workspace.records.map((record) => [record.id, record]));
    const explicitActiveTarget = (workspace.index.metadata["Active Target"] ?? "").trim();
    const indexLocation = { filePath: "docs/spec/00.index.md" };
    const recordsByRequirementId = new Map<string, RequirementRecord[]>();

    for (const record of workspace.records) {
      const records = recordsByRequirementId.get(record.id);
      if (records) records.push(record);
      else recordsByRequirementId.set(record.id, [record]);
    }

    const targetRows = new Map<string, IndexedRowOccurrence[]>();
    for (const entry of workspace.index.targets) {
      const target = entry.target.trim();
      if (!target) continue;
      const rows = targetRows.get(target) ?? [];
      rows.push({ value: target, ...(typeof entry.line === "number" ? { line: entry.line } : {}) });
      targetRows.set(target, rows);
    }
    for (const [target, rows] of targetRows) {
      if (rows.length <= 1) continue;
      const diagnosticLine = rows.at(-1)?.line;
      diagnostics.push(
        diagnostic(
          "SRS-E022",
          "error",
          `Duplicate Target Map target: ${target}`,
          location("docs/spec/00.index.md", diagnosticLine),
          duplicateRowDetails("duplicate-target-row", "target", target, rows)
        )
      );
    }

    const scopeRows = new Map<string, IndexedRowOccurrence[]>();
    for (const entry of workspace.index.scopes) {
      const prefix = entry.prefix.trim();
      if (!prefix) continue;
      const rows = scopeRows.get(prefix) ?? [];
      rows.push({ value: prefix, ...(typeof entry.line === "number" ? { line: entry.line } : {}) });
      scopeRows.set(prefix, rows);
    }
    for (const [prefix, rows] of scopeRows) {
      if (rows.length <= 1) continue;
      const diagnosticLine = rows.at(-1)?.line;
      diagnostics.push(
        diagnostic(
          "SRS-E023",
          "error",
          `Duplicate Scope Map prefix: ${prefix}`,
          location("docs/spec/00.index.md", diagnosticLine),
          duplicateRowDetails("duplicate-scope-row", "prefix", prefix, rows)
        )
      );
    }
    const activeTargets = workspace.index.targets.filter((target) => target.status === "active");
    if (activeTargets.length > 1) {
      diagnostics.push(
        diagnostic(
          "SRS-E024",
          "error",
          "Multiple Target Map rows are marked active",
          location("docs/spec/00.index.md", activeTargets.at(-1)?.line),
          {
            kind: "multiple-active-target-rows",
            occurrences: activeTargets.map((target) => ({ value: target.target, ...(typeof target.line === "number" ? { line: target.line } : {}) })),
            nextAction: nextAction("edit-index-row", "Keep exactly one active target row in the Target Map.")
          }
        )
      );
    }

    // @req FR-NODE-343 AC-2 — a half-merged document parses into rows from both sides without complaint.
    for (const marker of workspaceConflictMarkers(workspace)) {
      diagnostics.push(diagnostic("SRS-E079", "error", "Unresolved Git conflict marker", location(marker.filePath, marker.line)));
    }

    const discoveredScopeDocuments = new Set(workspace.files.map((file) => file.relativePath).filter((filePath) => filePath.endsWith(".srs.md")));
    const registeredScopeDocuments = new Set(workspace.index.scopes.map((scope) => normalizeScopeDocument(scope.document)).filter(Boolean));
    for (const scope of workspace.index.scopes) {
      const document = normalizeScopeDocument(scope.document);
      if (document && !discoveredScopeDocuments.has(document)) {
        diagnostics.push(
          diagnostic(
            "SRS-E025",
            "error",
            `Scope document file is missing: ${scope.document}`,
            location("docs/spec/00.index.md", scope.line),
            missingScopeDocumentDetails(document, scope.scope || scope.prefix)
          )
        );
      }
    }
    for (const filePath of discoveredScopeDocuments) {
      if (!registeredScopeDocuments.has(filePath)) {
        diagnostics.push(diagnostic("SRS-W018", "warning", `Scope SRS document is not registered in Scope Map: ${filePath}`, indexLocation));
      }
    }

    // FR-PARSE-037 — a numbered document that is not a scope SRS document occupies the same ordering
    // position, so sharing a number with a scope document is the same ambiguity. It is a separate code
    // from SRS-W070 because the repair differs: the non-scope document is renamed, while a scope
    // document's number is named by its Scope Map row. The listing comes from the parsed workspace
    // rather than from `files`, which holds only the fixed set the parser reads.
    const scopeNumbers = scopeDocumentsByLeadingNumber(discoveredScopeDocuments);
    for (const [number, documents] of scopeDocumentsByLeadingNumber(
      (workspace.specDocuments ?? []).filter((filePath) => !filePath.endsWith(".srs.md"))
    )) {
      const scopeDocuments = scopeNumbers.get(number);
      if (!scopeDocuments || scopeDocuments.length === 0) continue;
      for (const document of documents) {
        diagnostics.push(
          diagnostic(
            "SRS-W072",
            "warning",
            `${document} shares the leading number ${number} with the scope document ${scopeDocuments.join(", ")}`,
            location(`docs/spec/${document}`),
            { number, document, scopeDocuments }
          )
        );
      }
    }

    // FR-PARSE-034 — two scope documents on one leading number make the ordering ambiguous and are
    // the observable symptom of an allocation that stopped allocating. Reported once per colliding
    // number, as a warning, so a project already in that state can still validate while it is repaired.
    for (const [number, documents] of scopeNumbers) {
      if (documents.length < 2) continue;
      diagnostics.push(
        diagnostic(
          "SRS-W070",
          "warning",
          `Scope SRS documents share the leading number ${number}: ${documents.join(", ")}`,
          indexLocation,
          { number, documents }
        )
      );
    }

    if (workspace.index.statusSummary) {
      const actual = countBy(workspace.records.map((record) => record.status));
      for (const drift of summaryDrifts(workspace.index.statusSummary, actual, (entry) => entry.status)) {
        diagnostics.push(
          diagnostic(
            "SRS-W019",
            "warning",
            `Status Summary count drift for ${drift.key}`,
            location("docs/spec/00.index.md", drift.line),
            rollupDriftDetails("Status Summary", drift)
          )
        );
      }
    }
    if (workspace.index.requirementTypeSummary) {
      const actual = countBy(workspace.records.map((record) => record.type));
      for (const drift of summaryDrifts(workspace.index.requirementTypeSummary, actual, (entry) => entry.type)) {
        diagnostics.push(
          diagnostic(
            "SRS-W020",
            "warning",
            `Requirement Type Summary count drift for ${drift.key}`,
            location("docs/spec/00.index.md", drift.line),
            rollupDriftDetails("Requirement Type Summary", drift)
          )
        );
      }
    }

    if (explicitActiveTarget) {
      const activeTarget = workspace.index.targets.find((target) => target.target === explicitActiveTarget);
      if (!activeTarget) {
        diagnostics.push(diagnostic("SRS-E017", "error", `Active Target is not registered: ${explicitActiveTarget}`, { filePath: "docs/spec/00.index.md" }));
      } else if (activeTarget.status !== "active") {
        diagnostics.push(diagnostic("SRS-W010", "warning", `Active Target row is not marked active: ${explicitActiveTarget}`, { filePath: "docs/spec/00.index.md" }));
      }
    }

    for (const [duplicateId, records] of [...recordsByRequirementId.entries()].sort(([left], [right]) => left.localeCompare(right))) {
      if (records.length <= 1) continue;
      const occurrences = [...records].sort(compareRecordLocation);
      const primary = occurrences[0]!;
      diagnostics.push(
        diagnostic(
          "SRS-E002",
          "error",
          `Duplicate requirement ID: ${duplicateId}`,
          { filePath: primary.filePath, line: primary.headingLine, requirementId: duplicateId },
          duplicateRequirementDetails(duplicateId, occurrences)
        )
      );
    }

    for (const record of workspace.records) {
      for (const field of ["Type", "Target", "Status"]) {
        if (!record.metadata[field]) {
          diagnostics.push(diagnostic("SRS-E003", "error", `Missing required metadata field: ${field}`, { filePath: record.filePath, line: record.headingLine }));
        }
      }

      const prefix = record.id.split("-")[0] as keyof typeof PREFIX_TYPE;
      if (!includes(REQUIREMENT_TYPES, record.type) || PREFIX_TYPE[prefix] !== record.type) {
        diagnostics.push(diagnostic("SRS-E004", "error", `Type does not match ID prefix for ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      if (!includes(REQUIREMENT_STATUSES, record.status)) {
        diagnostics.push(diagnostic("SRS-E005", "error", `Invalid status for ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      if (record.priority && !includes(PRIORITY_LEVELS, record.priority)) {
        diagnostics.push(diagnostic("SRS-E006", "error", `Invalid priority for ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      if (record.risk && !includes(RISK_LEVELS, record.risk)) {
        diagnostics.push(diagnostic("SRS-E007", "error", `Invalid risk for ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      if (record.stability && !isKnownStabilityValue(record.stability)) {
        diagnostics.push(diagnostic("SRS-E011", "error", `Invalid stability for ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      if (record.stability && isLegacyStabilityValue(record.stability)) {
        diagnostics.push(diagnostic("SRS-W022", "warning", `Legacy volatile stability should be migrated: ${record.id}`, { filePath: record.filePath, line: record.headingLine, requirementId: record.id }));
      }
      if (record.status === "verified" && record.stability === "draft") {
        diagnostics.push(diagnostic("SRS-E033", "error", `Verified requirement uses draft stability: ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      } else if (isDraftImplementationContractBlocked(record) && isRequirementInActiveOrReleasedTarget(workspace, record)) {
        diagnostics.push(
          diagnostic("SRS-W023", "warning", `Draft requirement is not ready as an implementation contract: ${record.id}`, {
            filePath: record.filePath,
            line: record.headingLine,
            requirementId: record.id
          })
        );
      }
      if (record.stability === "frozen" && record.status !== "discarded" && !hasExplicitChangeNote(record)) {
        diagnostics.push(diagnostic("SRS-W009", "warning", `Frozen target requirement changed without Change Notes: ${record.id}`, { filePath: record.filePath, line: record.headingLine, requirementId: record.id }));
      }
      if (record.acceptanceCriteria.length === 0) {
        diagnostics.push(diagnostic("SRS-E008", "error", `Acceptance Criteria missing for ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      if (record.status === "verified" && !isVerifiedRequirementValid(record)) {
        diagnostics.push(diagnostic("SRS-E010", "error", `Verified requirement lacks checked AC or evidence: ${record.id}`, { filePath: record.filePath, line: record.headingLine }));
      }
      for (const trace of record.traceLinks) {
        if (trace.type === "Requirement" && trace.reference && !ids.has(trace.reference)) {
          diagnostics.push(diagnostic("SRS-E012", "error", `Trace target does not exist: ${trace.reference}`, {
            filePath: record.filePath,
            ...(typeof trace.line === "number" ? { line: trace.line } : {})
          }));
        }
        // @req FR-PARSE-049 AC-2 — the same rows links check reports, at the row's own line.
        const discarded = discardedTargets.reports(trace, record);
        if (discarded) {
          diagnostics.push(
            diagnostic(
              "SRS-W081",
              "warning",
              `Trace target ${discarded.summary}`,
              { filePath: record.filePath, ...(typeof trace.line === "number" ? { line: trace.line } : {}), requirementId: record.id },
              { discardedId: discarded.discardedId, successorIds: discarded.successorIds }
            )
          );
        }
      }
      diagnostics.push(...acceptanceCriterionNumberDiagnostics(record, workspace.records));
      // @req FR-NODE-307 AC-3 AC-4 — a live criterion over the threshold is reported, never refused;
      // an expired criterion is history and is not.
      for (const criterion of record.acceptanceCriteria) {
        if (criterion.text.length <= LONG_CRITERION_THRESHOLD) continue;
        diagnostics.push(
          diagnostic(
            "SRS-W083",
            "warning",
            `${record.id} ${criterion.id} is ${criterion.text.length} characters, over the ${LONG_CRITERION_THRESHOLD}-character threshold; split it into atomic conditions (SRS-MD Rules §21.3 item 2) with edit_acceptance_criterion and append_acceptance_criterion, and move design prose to Implementation Notes`,
            { filePath: record.filePath, ...(typeof criterion.line === "number" ? { line: criterion.line } : {}), requirementId: record.id }
          )
        );
      }
      // @req FR-NODE-331 AC-5 — a head written twice, reported where the parser keeps it (AC-8); an expired criterion is history.
      for (const criterion of record.acceptanceCriteria) {
        const head = /^AC-(\d+):/.exec(criterion.text.trimStart());
        if (head === null) continue;
        const same = Number(head[1]) === Number(criterion.id.slice("AC-".length));
        diagnostics.push(
          diagnostic(
            "SRS-W084",
            "warning",
            `${record.id} ${criterion.id} text begins with another head AC-${head[1]}: (${same ? "same number" : "different number"}); the tool writes the head, so reword the criterion with edit_acceptance_criterion without it (SRS-MD Rules §21.3 item 10)${same ? "" : ", after checking which number its evidence and tests cite"}`,
            { filePath: record.filePath, ...(typeof criterion.line === "number" ? { line: criterion.line } : {}), requirementId: record.id }
          )
        );
      }
      const recordFile = workspace.files.find((entry) => entry.relativePath === record.filePath || entry.path === record.filePath);
      diagnostics.push(...dependencyTraceDiagnostics(record, ids, recordFile?.lines ?? []));
      // @req FR-NODE-248 AC-2 — an existing range row, written before the writer refused it.
      for (const row of record.verificationEvidence) {
        const range = coversRangeIn(row.covers);
        if (range === null) continue;
        diagnostics.push(
          diagnostic("SRS-W077", "warning", `Verification Evidence ${row.id} of ${record.id} covers the range ${range}; name ${COVERS_ACCEPTED_FORMS}`, {
            filePath: record.filePath,
            ...(typeof row.line === "number" ? { line: row.line } : {}),
            requirementId: record.id
          })
        );
      }
      // @req FR-NODE-321 AC-1 — the record-level warnings name their block, so readiness can tell whose they are.
      if (record.target && !targets.has(record.target)) {
        diagnostics.push(diagnostic("SRS-W002", "warning", `Target is not registered: ${record.target}`, { filePath: record.filePath, line: record.headingLine, requirementId: record.id }));
      }
      if (record.scope && !scopes.has(record.scope)) {
        diagnostics.push(diagnostic("SRS-E015", "error", `Scope prefix is not registered: ${record.scope}`, { filePath: record.filePath, line: record.headingLine }));
      }
      // FR-PARSE-036 — the Rationale section answers why the requirement exists, which is the one
      // thing a later reader cannot reconstruct from the statement. Reported at the heading line,
      // because the absent section has no line of its own.
      if (record.sectionLines?.Rationale === undefined) {
        diagnostics.push(diagnostic("SRS-W001", "warning", `Rationale section missing for ${record.id}`, { filePath: record.filePath, line: record.headingLine, requirementId: record.id }));
      }
      if ((record.risk === "high" || record.risk === "critical") && !record.markdown?.includes("#### Research / Analysis")) {
        diagnostics.push(diagnostic("SRS-W008", "warning", `High risk requirement lacks Research / Analysis: ${record.id}`, { filePath: record.filePath, line: record.headingLine, requirementId: record.id }));
      }
    }
    for (const scope of workspace.index.scopes) {
      if (!scope.document) {
        diagnostics.push(diagnostic("SRS-E016", "error", `Scope document is missing for ${scope.prefix || scope.scope}`, location("docs/spec/00.index.md", scope.line)));
      }
    }
    const completedWorkSources = uniqueCompletedWorkSources(workspace.index.completedWork);
    if (completedWorkSources.includes("docs/spec/00.index.md") && completedWorkSources.includes("docs/spec/05.completed-work.md")) {
      const externalEntry = workspace.index.completedWork.find((entry) => entry.filePath === "docs/spec/05.completed-work.md");
      diagnostics.push(
        diagnostic(
          "SRS-W041",
          "warning",
          "Completed Work Log rows exist in both 00.index.md and 05.completed-work.md",
          location("docs/spec/05.completed-work.md", externalEntry?.line),
          duplicateCompletedWorkSourceDetails(completedWorkSources)
        )
      );
    }
    for (const entry of workspace.index.completedWork) {
      const entryLocation = location(entry.filePath ?? "docs/spec/00.index.md", entry.line);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
        diagnostics.push(diagnostic("SRS-W011", "warning", `Completed Work Log date is not YYYY-MM-DD: ${entry.date}`, entryLocation));
      }
      if (entry.target.trim() && !targets.has(entry.target.trim())) {
        diagnostics.push(diagnostic("SRS-W012", "warning", `Completed Work Log target is not registered: ${entry.target}`, entryLocation));
      }
      for (const scope of splitCsv(entry.scope)) {
        if (!scopes.has(scope)) {
          diagnostics.push(diagnostic("SRS-W013", "warning", `Completed Work Log scope is not registered: ${scope}`, entryLocation));
        }
      }
      for (const id of entry.requirementIds) {
        const record = recordsById.get(id);
        if (!record) {
          diagnostics.push(diagnostic("SRS-W014", "warning", `Completed Work Log requirement does not exist: ${id}`, entryLocation));
        } else if (record.status !== "implemented" && record.status !== "verified" && record.status !== "discarded") {
          // @req FR-PARSE-041 — the log is append-only and no tool edits its rows, so a requirement
          // discarded after it was logged would leave a warning with no remedy.
          diagnostics.push(diagnostic("SRS-W015", "warning", `Completed Work Log requirement is not completed: ${id}`, entryLocation));
        }
      }
      for (const issue of parseReportPathCell(entry.reportPathsCell ?? entry.reportPaths.join(", ")).issues) {
        diagnostics.push(
          diagnostic(
            "SRS-W024",
            "warning",
            `Completed Work Log report path is malformed: ${issue.token || issue.reason}`,
            entryLocation,
            malformedReportPathDetails(issue.token ?? "", issue.reason)
          )
        );
      }
    }
    return diagnostics;
  });
  // @req FR-PARSE-039 — a criterion that quotes a value the tool has since moved keeps reading
  // as evidence. Compare the sections that say what is true now against the shipped constants,
  // and leave the sections that describe what was true then alone.
  registerValidationRule((workspace) => {
    const spans: SsotTextSpan[] = collectSsotSpans(workspace);
    const drift = collectSsotLiteralDrift(spans);

    return [...drift, ...staleReferenceStyleRulesFindings(workspace)].map((finding) =>
      diagnostic(
        "SRS-W073",
        "warning",
        `Stale constant value in ${finding.requirementId ?? finding.filePath}: ${finding.message}${rulesFileGuidance(workspace, finding)}`,
        {
          filePath: finding.filePath,
          line: finding.line,
          ...(finding.requirementId === undefined ? {} : { requirementId: finding.requirementId })
        }
      )
    );
  });
}
