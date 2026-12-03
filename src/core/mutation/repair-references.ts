import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { todayStamp } from "../date-stamp.js";
import { judgeDiscardedTraceTargets, type DiscardedTraceTargetJudge } from "../discarded-trace-target.js";
import { applyPatchPlans } from "../patch/apply-patch-plans.js";
import { isStalePatchError } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { createMoveFinder, type FileMove, type MoveFinder } from "../moved-files.js";
import { renameReferencePaths, writtenTracePath, type WrittenPath } from "../parser/file-references.js";
import { parseWorkspace } from "../parser/workspace-parser.js";
import { missingTracePaths } from "../query/links.js";
import type { MutationResult, ParsedWorkspace, ProjectRoot, RequirementRecord, RequirementStatus, TextFile } from "../types.js";
import { mutationFail, mutationOk } from "./guards.js";
import { findSectionTable, planSectionRowsInsert } from "./internal.js";
import { withSrsMutationLock } from "./srs-lock.js";
import { replaceTableCell, tableCellText } from "./table-cell.js";
import { collectEvidenceReferenceIssuesForRecord, evidenceReferenceParts, lookedForEvidencePath, writtenEvidencePath } from "../workflow/release-readiness.js";

// @req FR-NODE-334, FR-NODE-335
//
// A reference in a requirement can go stale while nothing in the requirement changes: the requirement
// it names is discarded, or the file it names is moved. Correcting that is a repair, as a renamed rules document is (FR-NODE-092), so
// Status is not consulted; each changed requirement carries a Change Notes row saying what changed.

/** A Trace Link row SRS-W081 reports. */
export interface DiscardedTraceFinding {
  requirementId: string;
  status: RequirementStatus;
  /** Workspace-relative path and 1-based line of the row. */
  filePath: string;
  line: number;
  relation: string;
  notes: string;
  discardedId: string;
  /** The requirements that supersede the discarded one; empty when none is recorded. */
  successorIds: readonly string[];
}

/** A reference whose file is gone. */
interface StalePathLocation {
  requirementId: string;
  status: RequirementStatus;
  /** Workspace-relative path and 1-based line of the row. */
  filePath: string;
  line: number;
  table: "Trace Links" | "Verification Evidence";
}

/** A stale path whose file git records as moved. */
export interface MovedPathFinding extends StalePathLocation {
  from: string;
  to: string;
  /** The recorded renames from the old path to the new one, with paths from the repository's top level. */
  moves: FileMove[];
}

/** A stale path that is left as it is, and why. */
export interface UnconfirmedPathFinding extends StalePathLocation {
  path: string;
  reason: string;
}

/** What to repair. Each kind is repaired only when it is asked for. */
export interface ReferenceRepairSelection {
  /** Discarded requirements whose reported Trace Link rows are removed. */
  dropTracesTo?: readonly string[];
  /** Correct the paths of files git records as moved. */
  movedFiles?: boolean;
}

export interface RepairReferencesInput extends ReferenceRepairSelection {
  ignoreLock?: boolean;
  /** Change Note date; defaults to today. */
  date?: string;
}

export interface RepairReferencesOutput {
  applied: boolean;
  /** A diagnosis lists every finding; an apply lists the ones it repaired, and the paths it left. */
  moved: MovedPathFinding[];
  unconfirmed: UnconfirmedPathFinding[];
  discardedTraces: DiscardedTraceFinding[];
  /** Requirement ids written, and those among them whose Status is `verified`. */
  repaired: string[];
  verifiedRepaired: string[];
}

/** One row's repair: the line it changes and how the Change Notes row names it. */
interface RowRepair {
  record: RequirementRecord;
  operation: PatchOperation;
  changes: string[];
}

interface PathFindings {
  moved: MovedPathFinding[];
  unconfirmed: UnconfirmedPathFinding[];
  repairs: RowRepair[];
}

/** Reports the references a repair could correct. Takes no lock and writes nothing. @req FR-NODE-334 AC-1, FR-NODE-335 AC-1 */
export async function diagnoseReferences(root: ProjectRoot): Promise<MutationResult<RepairReferencesOutput>> {
  const workspace = await parseWorkspace(root);
  const discardedTraces = findDiscardedTraces(workspace, judgeDiscardedTraceTargets(workspace.records)).map(({ finding }) => finding);
  const { moved, unconfirmed } = await findMovedPaths(workspace, await createMoveFinder(root.root));
  return mutationOk({ applied: false, moved, unconfirmed, discardedTraces, repaired: [], verifiedRepaired: [] });
}

/** Repairs the selected references, in every document or in none. @req FR-NODE-334 AC-6 */
export async function repairReferences(root: ProjectRoot, input: RepairReferencesInput): Promise<MutationResult<RepairReferencesOutput>> {
  if ((input.dropTracesTo ?? []).length === 0 && input.movedFiles !== true) {
    return mutationFail("USAGE", "nothing to repair was named; pass --moved-files, or --drop-traces-to <discarded id> once for each discarded requirement");
  }
  const find = input.movedFiles === true ? await createMoveFinder(root.root) : undefined;
  // The finder remembers its answers. They are gathered before the lock is taken, because reading the
  // history of many files can outlast the lock's lease.
  if (find) await findMovedPaths(await parseWorkspace(root), find);
  return withSrsMutationLock(root, { operation: "repair_references", ignoreLock: input.ignoreLock }, () => repairUnlocked(root, input, find));
}

async function repairUnlocked(root: ProjectRoot, input: RepairReferencesInput, find: MoveFinder | undefined): Promise<MutationResult<RepairReferencesOutput>> {
  const workspace = await parseWorkspace(root);
  const judge = judgeDiscardedTraceTargets(workspace.records);
  const dropped = new Set(input.dropTracesTo);
  // @req FR-NODE-334 AC-3
  const live = [...dropped].filter((id) => judge.refuses({ type: "Requirement", reference: id, relation: "" }) === undefined);
  if (live.length > 0) {
    return mutationFail("USAGE", `${live.join(", ")} ${live.length === 1 ? "is" : "are"} not a discarded requirement, so no Trace Link row to it is stale; nothing was written`);
  }
  const traces = findDiscardedTraces(workspace, judge).filter(({ finding }) => dropped.has(finding.discardedId));
  const droppedRows: RowRepair[] = traces.map(({ record, finding }) => ({
    record,
    operation: { type: "replaceRange", startLine: finding.line, endLine: finding.line, lines: [] },
    changes: [`Trace Link removed: ${finding.relation} ${finding.discardedId} (discarded)`]
  }));
  const { moved, unconfirmed, repairs } = find ? await findMovedPaths(workspace, find) : { moved: [], unconfirmed: [], repairs: [] };
  return writeRepairs(workspace, [...droppedRows, ...repairs], input.date ?? todayStamp(), { moved, unconfirmed, discardedTraces: traces.map(({ finding }) => finding) });
}

/** The rows the checks report, by their own judgement, so the repair and the report cannot disagree. @req FR-NODE-334 AC-2 */
function findDiscardedTraces(workspace: ParsedWorkspace, judge: DiscardedTraceTargetJudge): Array<{ record: RequirementRecord; finding: DiscardedTraceFinding }> {
  return workspace.records.flatMap((record) =>
    record.traceLinks.flatMap((trace) => {
      const discarded = judge.reports(trace, record);
      if (!discarded || trace.line === undefined) return [];
      const { discardedId, successorIds } = discarded;
      return [
        {
          record,
          finding: { requirementId: record.id, status: record.status, filePath: record.filePath, line: trace.line, relation: trace.relation, notes: trace.notes, discardedId, successorIds }
        }
      ];
    })
  );
}

/** One table row holding stale paths, read by the rules of the check that reports them. */
interface StaleRow {
  record: RequirementRecord;
  table: StalePathLocation["table"];
  line: number | undefined;
  cell: string;
  /** The parts of a Reference cell; joined with `;` they give it back. */
  partsOf: (cell: string) => string[];
  pathIn: (part: string) => WrittenPath | undefined;
  /** Each stale path as written, with the project-relative path it names. */
  stale: ReadonlyMap<string, string>;
}

async function findStaleRows({ root: { root }, records }: ParsedWorkspace): Promise<StaleRow[]> {
  const rows: StaleRow[] = [];
  for (const record of records) {
    for (const trace of record.traceLinks) {
      const stale = new Map((await missingTracePaths(root, trace)).map((written) => [written, path.posix.normalize(written)]));
      rows.push({ record, table: "Trace Links", line: trace.line, cell: trace.reference, partsOf: (cell) => cell.split(";"), pathIn: writtenTracePath, stale });
    }
    // The evidence of a discarded requirement is a historical record that no check reports.
    for (const evidence of record.status === "discarded" ? [] : record.verificationEvidence) {
      const missing = collectEvidenceReferenceIssuesForRecord(root, { id: record.id, verificationEvidence: [evidence] }).filter((issue) => issue.issue === "missing");
      const stale = new Map(missing.map(({ reference }) => [writtenEvidencePath(reference).text, lookedForEvidencePath(root, reference)]));
      rows.push({ record, table: "Verification Evidence", line: evidence.line, cell: evidence.reference, partsOf: evidenceReferenceParts, pathIn: writtenEvidencePath, stale });
    }
  }
  return rows.filter((row) => row.stale.size > 0);
}

/** Every stale path with where git says its file went, and the row edits for the confirmed ones. @req FR-NODE-335 AC-1 AC-3 */
async function findMovedPaths(workspace: ParsedWorkspace, find: MoveFinder): Promise<PathFindings> {
  const findings: PathFindings = { moved: [], unconfirmed: [], repairs: [] };
  for (const row of await findStaleRows(workspace)) {
    const { moved, unconfirmed, repairs } = await planRow(workspace, row, find);
    findings.moved.push(...moved);
    findings.unconfirmed.push(...unconfirmed);
    findings.repairs.push(...repairs);
  }
  return findings;
}

async function planRow(workspace: ParsedWorkspace, row: StaleRow, find: MoveFinder): Promise<PathFindings> {
  const { record, table, line = record.headingLine } = row;
  const location: StalePathLocation = { requirementId: record.id, status: record.status, filePath: record.filePath, line, table };
  const moved: MovedPathFinding[] = [];
  const unconfirmed: UnconfirmedPathFinding[] = [];
  const renamed = new Map<string, string>();
  for (const [written, from] of row.stale) {
    const answer = await find(from);
    if (answer.moved) {
      moved.push({ ...location, from, to: answer.to, moves: answer.moves });
      renamed.set(written, answer.to);
    } else unconfirmed.push({ ...location, path: from, reason: answer.reason });
  }
  if (moved.length === 0) return { moved, unconfirmed, repairs: [] };

  const file = workspace.files.find((candidate) => candidate.relativePath === record.filePath);
  const column = file ? (findSectionTable(file, record, table)?.headers.indexOf("Reference") ?? -1) : -1;
  const original = file?.lines[line - 1] ?? "";
  const cell = renameReferencePaths(row.partsOf(row.cell), row.pathIn, (text) => renamed.get(text));
  // The new cell has to name the same paths, the moved ones renamed, when it is read again: a space or
  // a parenthesis in a new path can turn a reference into text that no check reads as one.
  const pathsIn = (text: string): Array<string | undefined> => row.partsOf(text).map((part) => row.pathIn(part)?.text);
  const expected = pathsIn(row.cell).map((text) => (text !== undefined ? (renamed.get(text) ?? text) : text));
  const readable = !cell.includes("|") && isDeepStrictEqual(pathsIn(cell), expected);
  const replacement = readable ? replaceTableCell(original, column, row.cell, cell) : undefined;
  if (replacement === undefined) {
    const left = moved.map(({ from, to }) => ({ ...location, path: from, reason: `the file moved to ${to}, but the Reference cell could not be read back with that path in it` }));
    return { moved: [], unconfirmed: [...unconfirmed, ...left], repairs: [] };
  }
  const changes = moved.map(({ from, to, moves }) => `File moved: ${from} -> ${to} (${moves.map((move) => move.commit.slice(0, 10)).join(", ")})`);
  return { moved, unconfirmed, repairs: [{ record, operation: { type: "replaceLine", line, original, replacement }, changes }] };
}

/**
 * Writes every repair and one Change Notes row per changed requirement. Everything is planned against
 * one snapshot first, and the shared transaction writes every document or restores them all.
 * @req FR-NODE-334 AC-5 AC-6
 */
async function writeRepairs(
  workspace: ParsedWorkspace,
  repairs: readonly RowRepair[],
  date: string,
  findings: Pick<RepairReferencesOutput, "moved" | "unconfirmed" | "discardedTraces">
): Promise<MutationResult<RepairReferencesOutput>> {
  const byRecord = new Map<RequirementRecord, RowRepair[]>();
  for (const repair of repairs) byRecord.set(repair.record, [...(byRecord.get(repair.record) ?? []), repair]);

  const operationsByFile = new Map<TextFile, PatchOperation[]>();
  for (const [record, rows] of byRecord) {
    const file = workspace.files.find((candidate) => candidate.relativePath === record.filePath);
    if (!file) return mutationFail("MUTATION_DENIED", `${record.filePath} was not read; nothing was written`);
    const note = planSectionRowsInsert(file, record, "Change Notes", [
      { Date: date, Change: tableCellText([...new Set(rows.flatMap((row) => row.changes))].join("; ")), Reason: "references repaired; not re-verified" }
    ]);
    if (!note.ok) return mutationFail("MUTATION_DENIED", `${record.id}: ${note.message}; nothing was written`);
    operationsByFile.set(file, [...(operationsByFile.get(file) ?? []), ...rows.map((row) => row.operation), note.operation]);
  }
  try {
    await applyPatchPlans([...operationsByFile].map(([file, operations]) => createPatchPlan(file, operations)), { dryRun: false });
  } catch (error) {
    if (isStalePatchError(error)) return mutationFail("STALE_PATCH", "a requirement file changed before the repair was written; nothing was written");
    throw error;
  }
  const changed = [...byRecord.keys()];
  return mutationOk({
    applied: true,
    ...findings,
    repaired: changed.map((record) => record.id),
    verifiedRepaired: changed.filter((record) => record.status === "verified").map((record) => record.id)
  });
}
