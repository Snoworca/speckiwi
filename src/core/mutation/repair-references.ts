import { todayStamp } from "../date-stamp.js";
import { judgeDiscardedTraceTargets, type DiscardedTraceTargetJudge } from "../discarded-trace-target.js";
import { applyPatchPlans } from "../patch/apply-patch-plans.js";
import { isStalePatchError } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { parseWorkspace } from "../parser/workspace-parser.js";
import type { MutationResult, ParsedWorkspace, ProjectRoot, RequirementRecord, RequirementStatus, TextFile } from "../types.js";
import { mutationFail, mutationOk } from "./guards.js";
import { planSectionRowsInsert } from "./internal.js";
import { withSrsMutationLock } from "./srs-lock.js";
import { tableCellText } from "./table-cell.js";

// @req FR-NODE-334
//
// A reference in a requirement can go stale while nothing in the requirement changes: the requirement
// it names is discarded. Correcting that is a repair, as a renamed rules document is (FR-NODE-092), so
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

/** What to repair. Each kind is repaired only when it is asked for. */
export interface ReferenceRepairSelection {
  /** Discarded requirements whose reported Trace Link rows are removed. */
  dropTracesTo?: readonly string[];
}

export interface RepairReferencesInput extends ReferenceRepairSelection {
  ignoreLock?: boolean;
  /** Change Note date; defaults to today. */
  date?: string;
}

export interface RepairReferencesOutput {
  applied: boolean;
  /** A diagnosis lists every finding; an apply lists the ones it repaired. */
  discardedTraces: DiscardedTraceFinding[];
  /** Requirement ids written, and those among them whose Status is `verified`. */
  repaired: string[];
  verifiedRepaired: string[];
}

/** One row's repair: the line it changes and how the Change Notes row names it. */
interface RowRepair {
  record: RequirementRecord;
  operation: PatchOperation;
  change: string;
}

/** Reports the references a repair could correct. Takes no lock and writes nothing. @req FR-NODE-334 AC-1 */
export async function diagnoseReferences(root: ProjectRoot): Promise<MutationResult<RepairReferencesOutput>> {
  const workspace = await parseWorkspace(root);
  const discardedTraces = findDiscardedTraces(workspace, judgeDiscardedTraceTargets(workspace.records)).map(({ finding }) => finding);
  return mutationOk({ applied: false, discardedTraces, repaired: [], verifiedRepaired: [] });
}

/** Repairs the selected references, in every document or in none. @req FR-NODE-334 AC-6 */
export async function repairReferences(root: ProjectRoot, input: RepairReferencesInput): Promise<MutationResult<RepairReferencesOutput>> {
  if ((input.dropTracesTo ?? []).length === 0) {
    return mutationFail("USAGE", "nothing to repair was named; pass --drop-traces-to <discarded id>, once for each discarded requirement");
  }
  return withSrsMutationLock(root, { operation: "repair_references", ignoreLock: input.ignoreLock }, () => repairUnlocked(root, input));
}

async function repairUnlocked(root: ProjectRoot, input: RepairReferencesInput): Promise<MutationResult<RepairReferencesOutput>> {
  const workspace = await parseWorkspace(root);
  const judge = judgeDiscardedTraceTargets(workspace.records);
  const dropped = new Set(input.dropTracesTo);
  // @req FR-NODE-334 AC-3
  const live = [...dropped].filter((id) => judge.refuses({ type: "Requirement", reference: id, relation: "" }) === undefined);
  if (live.length > 0) {
    return mutationFail("USAGE", `${live.join(", ")} ${live.length === 1 ? "is" : "are"} not a discarded requirement, so no Trace Link row to it is stale; nothing was written`);
  }
  const traces = findDiscardedTraces(workspace, judge).filter(({ finding }) => dropped.has(finding.discardedId));
  const repairs: RowRepair[] = traces.map(({ record, finding }) => ({
    record,
    operation: { type: "replaceRange", startLine: finding.line, endLine: finding.line, lines: [] },
    change: `Trace Link removed: ${finding.relation} ${finding.discardedId} (discarded)`
  }));
  return writeRepairs(workspace, repairs, input.date ?? todayStamp(), { discardedTraces: traces.map(({ finding }) => finding) });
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

/**
 * Writes every repair and one Change Notes row per changed requirement. Everything is planned against
 * one snapshot first, and the shared transaction writes every document or restores them all.
 * @req FR-NODE-334 AC-5 AC-6
 */
async function writeRepairs(
  workspace: ParsedWorkspace,
  repairs: readonly RowRepair[],
  date: string,
  findings: Pick<RepairReferencesOutput, "discardedTraces">
): Promise<MutationResult<RepairReferencesOutput>> {
  const byRecord = new Map<RequirementRecord, RowRepair[]>();
  for (const repair of repairs) byRecord.set(repair.record, [...(byRecord.get(repair.record) ?? []), repair]);

  const operationsByFile = new Map<TextFile, PatchOperation[]>();
  for (const [record, rows] of byRecord) {
    const file = workspace.files.find((candidate) => candidate.relativePath === record.filePath);
    if (!file) return mutationFail("MUTATION_DENIED", `${record.filePath} was not read; nothing was written`);
    const note = planSectionRowsInsert(file, record, "Change Notes", [
      { Date: date, Change: tableCellText(rows.map((row) => row.change).join("; ")), Reason: "references repaired; not re-verified" }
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
