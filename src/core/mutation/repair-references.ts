import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { todayStamp } from "../date-stamp.js";
import { judgeDiscardedTraceTargets, type DiscardedTraceTargetJudge } from "../discarded-trace-target.js";
import { applyPatchPlans } from "../patch/apply-patch-plans.js";
import { isStalePatchError } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { createMoveFinder, type FileMove, type HistoryIndexUse, type MoveFinder } from "../moved-files.js";
import { renameReferencePaths, traceLinkPaths, writtenTracePath, type WrittenPath } from "../parser/file-references.js";
import { parseWorkspace } from "../parser/workspace-parser.js";
import { missingTracePaths } from "../query/links.js";
import type { MutationResult, ParsedWorkspace, ProjectRoot, RequirementRecord, RequirementStatus, TextFile, TraceLink } from "../types.js";
import { mutationFail, mutationOk } from "./guards.js";
import { findSectionTable, planSectionRowsInsert } from "./internal.js";
import { withSrsMutationLock } from "./srs-lock.js";
import { replaceTableCell, tableCellText } from "./table-cell.js";
import { collectEvidenceReferenceIssuesForRecord, evidenceReferenceParts, lookedForEvidencePath, writtenEvidencePath } from "../workflow/release-readiness.js";

// @req FR-NODE-334, FR-NODE-335, FR-NODE-354
//
// A reference in a requirement can go stale while nothing in the requirement changes: the requirement
// it names is discarded, or the file it names is moved or deleted. Correcting that is a repair, as a renamed rules document is (FR-NODE-092), so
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
  /** Set when git ran out of time reading the path's history, so a rerun may confirm it. @req FR-NODE-358 AC-1 */
  timedOut?: true;
}

/** A Trace Links path whose file git records as deleted. @req FR-NODE-354 AC-1 */
export interface DeletedTraceFinding {
  requirementId: string;
  status: RequirementStatus;
  /** Workspace-relative path and 1-based line of the row. */
  filePath: string;
  line: number;
  type: string;
  relation: string;
  /** The project-relative path the row names. */
  path: string;
  commit: string;
  /** The recorded renames before the removal, with paths from the repository's top level. */
  moves: FileMove[];
  /** At most five files the removing commit added, with paths from the repository's top level: where the code may have gone. */
  added: string[];
}

/** What to repair. Each kind is repaired only when it is asked for. */
export interface ReferenceRepairSelection {
  /** Discarded requirements whose reported Trace Link rows are removed. */
  dropTracesTo?: readonly string[];
  /** Correct the paths of files git records as moved. */
  movedFiles?: boolean;
  /** Project-relative paths of files git records as deleted, removed from the Trace Links rows that name them. */
  dropTracesToDeleted?: readonly string[];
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
  /** A diagnosis lists every deleted Trace Links path; an apply lists the ones it removed. */
  deletedTraces: DeletedTraceFinding[];
  /** Requirements an apply left with no Trace Links row of a file path. @req FR-NODE-354 AC-6 */
  leftWithoutPathTrace: string[];
  /** Requirement ids written, and those among them whose Status is `verified`. */
  repaired: string[];
  verifiedRepaired: string[];
  /** How many `unconfirmed` paths are `timedOut`. @req FR-NODE-358 AC-1 */
  historyTimedOut: number;
  /** Whether the whole-history index answered the run. @req FR-NODE-358 AC-2 */
  historyIndex: HistoryIndexUse;
}

/** One row's repair: the line it changes and how the Change Notes row names it. */
interface RowRepair {
  record: RequirementRecord;
  operation: PatchOperation;
  changes: string[];
  /** For a Trace Links row that loses deleted paths: how many file paths the row keeps (0 when it is deleted). */
  pathsLeft?: number;
}

interface PathFindings {
  moved: MovedPathFinding[];
  unconfirmed: UnconfirmedPathFinding[];
  deleted: DeletedTraceFinding[];
  repairs: RowRepair[];
}

/** Which path repairs a pass plans, and whether it lists every deleted path or the removed ones. */
interface PathAsk {
  moves: boolean;
  /** Normalized project-relative paths to remove from the Trace Links rows. */
  drop: ReadonlySet<string>;
  listEveryDeletion: boolean;
}

const DIAGNOSIS: PathAsk = { moves: true, drop: new Set(), listEveryDeletion: true };

/** Reports the references a repair could correct. Takes no lock and writes nothing. @req FR-NODE-334 AC-1, FR-NODE-335 AC-1, FR-NODE-354 AC-1 */
export async function diagnoseReferences(root: ProjectRoot): Promise<MutationResult<RepairReferencesOutput>> {
  const workspace = await parseWorkspace(root);
  const discardedTraces = findDiscardedTraces(workspace, judgeDiscardedTraceTargets(workspace.records)).map(({ finding }) => finding);
  const find = await createMoveFinder(root.root);
  const { moved, unconfirmed, deleted } = await findMovedPaths(workspace, find, DIAGNOSIS);
  return mutationOk({
    applied: false,
    moved,
    unconfirmed,
    discardedTraces,
    deletedTraces: deleted,
    leftWithoutPathTrace: [],
    repaired: [],
    verifiedRepaired: [],
    ...historyRead(unconfirmed, find)
  });
}

/** How the run read the history, and how many paths it could not read in time. @req FR-NODE-358 AC-1 AC-2 */
function historyRead(unconfirmed: readonly UnconfirmedPathFinding[], find: MoveFinder | undefined): Pick<RepairReferencesOutput, "historyTimedOut" | "historyIndex"> {
  return { historyTimedOut: unconfirmed.filter((finding) => finding.timedOut).length, historyIndex: find?.historyIndex() ?? "not-read" };
}

/** A path as the stale-path check reads it, whatever separator the caller typed. */
function projectPath(text: string): string {
  return path.posix.normalize(text.replaceAll("\\", "/"));
}

/** Repairs the selected references, in every document or in none. @req FR-NODE-334 AC-6 */
export async function repairReferences(root: ProjectRoot, input: RepairReferencesInput): Promise<MutationResult<RepairReferencesOutput>> {
  const deleted = (input.dropTracesToDeleted ?? []).map(projectPath);
  if ((input.dropTracesTo ?? []).length === 0 && input.movedFiles !== true && deleted.length === 0) {
    return mutationFail(
      "USAGE",
      "nothing to repair was named; pass --moved-files, --drop-traces-to <discarded id> once for each discarded requirement, or --drop-traces-to-deleted <path> once for each deleted file"
    );
  }
  const ask: PathAsk = { moves: input.movedFiles === true, drop: new Set(deleted), listEveryDeletion: false };
  const find = ask.moves || deleted.length > 0 ? await createMoveFinder(root.root) : undefined;
  // The finder remembers its answers. They are gathered before the lock is taken, because reading the
  // history of many files can outlast the lock's lease.
  if (find) await findMovedPaths(await parseWorkspace(root), find, ask);
  return withSrsMutationLock(root, { operation: "repair_references", ignoreLock: input.ignoreLock }, () => repairUnlocked(root, input, find, ask));
}

async function repairUnlocked(root: ProjectRoot, input: RepairReferencesInput, find: MoveFinder | undefined, ask: PathAsk): Promise<MutationResult<RepairReferencesOutput>> {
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
  const { moved, unconfirmed, deleted, repairs } = find ? await findMovedPaths(workspace, find, ask) : { moved: [], unconfirmed: [], deleted: [], repairs: [] };
  // @req FR-NODE-354 AC-4 — a named path that no row lost as a deleted file refuses the whole run. The
  // reason is the finder's own answer for the path, whichever other repairs the run was asked for.
  const refused = [...ask.drop].filter((named) => !deleted.some((finding) => finding.path === named));
  if (find && refused.length > 0) {
    const stale = new Set((await findStaleRows(workspace)).filter((row) => row.trace).flatMap((row) => [...row.stale.values()]));
    const reasons = new Map<string, string>();
    for (const named of refused) {
      const answer = stale.has(named) ? await find(named) : undefined;
      reasons.set(named, !answer ? "no Trace Links row names it as a missing file" : answer.moved ? `the file moved to ${answer.to}; correct the path with --moved-files` : answer.reason);
    }
    const why = (named: string): string => reasons.get(named) ?? "";
    return mutationFail(
      "USAGE",
      `--drop-traces-to-deleted takes only Trace Links paths of files git records as deleted; nothing was written: ${refused.map((named) => `${named}: ${why(named)}`).join("; ")}`
    );
  }
  const all = [...droppedRows, ...repairs];
  return writeRepairs(workspace, all, input.date ?? todayStamp(), {
    moved,
    unconfirmed,
    discardedTraces: traces.map(({ finding }) => finding),
    deletedTraces: deleted,
    leftWithoutPathTrace: leftWithoutPathTrace(all),
    ...historyRead(unconfirmed, find)
  });
}

/**
 * The requirements a removal of deleted paths leaves with no Trace Links row of a file path, judged by
 * the rows as the repairs write them. @req FR-NODE-354 AC-6
 */
function leftWithoutPathTrace(repairs: readonly RowRepair[]): string[] {
  const written = new Map<RequirementRecord, Map<number, number>>();
  for (const { record, operation, pathsLeft } of repairs) {
    if (pathsLeft === undefined) continue;
    const line = operation.type === "replaceLine" ? operation.line : operation.type === "replaceRange" ? operation.startLine : -1;
    written.set(record, (written.get(record) ?? new Map()).set(line, pathsLeft));
  }
  return [...written]
    .filter(([record, rows]) => record.traceLinks.every((trace) => ((trace.line !== undefined ? rows.get(trace.line) : undefined) ?? traceLinkPaths(trace).length) === 0))
    .map(([record]) => record.id);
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
  /** The Trace Links row, for a row of that table. */
  trace?: TraceLink;
}

async function findStaleRows({ root: { root }, records }: ParsedWorkspace): Promise<StaleRow[]> {
  const rows: StaleRow[] = [];
  for (const record of records) {
    for (const trace of record.traceLinks) {
      const stale = new Map((await missingTracePaths(root, trace)).map((written) => [written, path.posix.normalize(written)]));
      rows.push({ record, table: "Trace Links", line: trace.line, cell: trace.reference, partsOf: (cell) => cell.split(";"), pathIn: writtenTracePath, stale, trace });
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

/** Every stale path with where git says its file went, and the row edits for the ones asked for. @req FR-NODE-335 AC-1 AC-3, FR-NODE-354 AC-1 */
async function findMovedPaths(workspace: ParsedWorkspace, find: MoveFinder, ask: PathAsk): Promise<PathFindings> {
  const findings: PathFindings = { moved: [], unconfirmed: [], deleted: [], repairs: [] };
  for (const row of await findStaleRows(workspace)) {
    const { moved, unconfirmed, deleted, repairs } = await planRow(workspace, row, find, ask);
    findings.moved.push(...moved);
    findings.unconfirmed.push(...unconfirmed);
    findings.deleted.push(...deleted);
    findings.repairs.push(...repairs);
  }
  return findings;
}

/** How a Change Notes row names a removed deleted path. */
function deletionNote({ type, path: removed, commit, moves }: DeletedTraceFinding): string {
  const moved = moves.map((move) => `moved to ${move.to} in ${move.commit.slice(0, 10)}`);
  return `Trace Link removed: ${type} ${removed} (file ${[...moved, `deleted in ${commit.slice(0, 10)}`].join(", ")})`;
}

async function planRow(workspace: ParsedWorkspace, row: StaleRow, find: MoveFinder, ask: PathAsk): Promise<PathFindings> {
  const { record, table, line = record.headingLine } = row;
  const location: StalePathLocation = { requirementId: record.id, status: record.status, filePath: record.filePath, line, table };
  const moved: MovedPathFinding[] = [];
  const unconfirmed: UnconfirmedPathFinding[] = [];
  const deleted: DeletedTraceFinding[] = [];
  const renamed = new Map<string, string>();
  /** The stale paths as written that leave the cell. */
  const dropped = new Set<string>();
  for (const [written, from] of row.stale) {
    const answer = await find(from);
    if (answer.moved) {
      if (!ask.moves) continue;
      moved.push({ ...location, from, to: answer.to, moves: answer.moves });
      renamed.set(written, answer.to);
      continue;
    }
    // @req FR-NODE-354 AC-1 AC-3 — only a Trace Links path is removed; evidence is re-verified instead.
    if (row.trace && answer.deletion) {
      const finding: DeletedTraceFinding = { requirementId: record.id, status: record.status, filePath: record.filePath, line, type: row.trace.type, relation: row.trace.relation, path: from, ...answer.deletion };
      if (ask.drop.has(from)) {
        deleted.push(finding);
        dropped.add(written);
        continue;
      }
      if (ask.listEveryDeletion) deleted.push(finding);
    }
    unconfirmed.push({ ...location, path: from, reason: answer.reason, ...(answer.timedOut ? { timedOut: true as const } : {}) });
  }
  if (moved.length === 0 && dropped.size === 0) return { moved, unconfirmed, deleted, repairs: [] };

  const file = workspace.files.find((candidate) => candidate.relativePath === record.filePath);
  const pathsIn = (text: string): Array<string | undefined> => row.partsOf(text).map((part) => row.pathIn(part)?.text);
  const kept = row.partsOf(row.cell).filter((part) => !dropped.has(row.pathIn(part)?.text ?? ""));
  const original = file?.lines[line - 1] ?? "";
  const changes = [
    ...deleted.filter((finding) => ask.drop.has(finding.path)).map(deletionNote),
    ...moved.map(({ from, to, moves }) => `File moved: ${from} -> ${to} (${moves.map((move) => move.commit.slice(0, 10)).join(", ")})`)
  ];
  // A row with nothing left once the deleted paths are out goes as a whole; any other text stays.
  if (kept.every((part) => part.trim() === "")) {
    return { moved, unconfirmed, deleted, repairs: [{ record, operation: { type: "replaceRange", startLine: line, endLine: line, lines: [] }, changes, pathsLeft: 0 }] };
  }

  const column = file ? (findSectionTable(file, record, table)?.headers.indexOf("Reference") ?? -1) : -1;
  // Removing the first part would leave the space that followed its `;` at the front of the cell.
  const parts = kept[0] === row.partsOf(row.cell)[0] ? kept : [kept[0]!.trimStart(), ...kept.slice(1)];
  const cell = renameReferencePaths(parts, row.pathIn, (text) => renamed.get(text));
  // The new cell has to name the same paths, the moved ones renamed and the deleted ones gone, when it is
  // read again: a space or a parenthesis in a new path can turn a reference into text that no check reads as one.
  const expected = pathsIn(row.cell)
    .filter((text) => text === undefined || !dropped.has(text))
    .map((text) => (text !== undefined ? (renamed.get(text) ?? text) : text));
  const readable = !cell.includes("|") && isDeepStrictEqual(pathsIn(cell), expected);
  const replacement = readable ? replaceTableCell(original, column, row.cell, cell) : undefined;
  if (replacement === undefined) {
    const left = [
      ...moved.map(({ from, to }) => ({ ...location, path: from, reason: `the file moved to ${to}, but the Reference cell could not be read back with that path in it` })),
      ...deleted.filter((finding) => ask.drop.has(finding.path)).map((finding) => ({ ...location, path: finding.path, reason: "the file was deleted, but the Reference cell could not be read back without it" }))
    ];
    return { moved: [], unconfirmed: [...unconfirmed, ...left], deleted: deleted.filter((finding) => !ask.drop.has(finding.path)), repairs: [] };
  }
  const pathsLeft = dropped.size > 0 ? { pathsLeft: expected.filter((text) => text !== undefined).length } : {};
  return { moved, unconfirmed, deleted, repairs: [{ record, operation: { type: "replaceLine", line, original, replacement }, changes, ...pathsLeft }] };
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
  findings: Omit<RepairReferencesOutput, "applied" | "repaired" | "verifiedRepaired">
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
