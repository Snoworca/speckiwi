import { SAFETY_BYPASS_OPTION_HELP } from "../safety-bypass-options.js";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Command } from "commander";
import { resolveProjectRoot } from "../../core/project-root.js";
import {
  applyRequirementIdCollisionRepair,
  diagnoseRequirementIdCollisions,
  planRequirementIdCollisionRepair,
  readRequirementIdCollisionRepairPlan,
  writeRequirementIdCollisionRepairPlan,
  type RequirementIdCollisionRepairPlanInput,
  keepReferencesFromInput,
  referenceEditsFromInput,
  type RequirementKeepReference,
  type RequirementReferenceEdit,
  type RequirementOccurrenceIdentity
} from "../../core/mutation/repair-requirement-id.js";
import { diagnoseReferences, repairReferences } from "../../core/mutation/repair-references.js";
import { repairRulesReferences } from "../../core/mutation/repair-rules-references.js";
import type { CliContext } from "../command.js";
import { writeHuman, writeJson } from "../formatters.js";

function output(context: CliContext, commandOptions: { json?: boolean }, value: unknown): void {
  if (commandOptions.json) writeJson(context.io, value);
  else writeHuman(context.io, value);
}

function parseOccurrence(value: string, command: Command): RequirementOccurrenceIdentity {
  const parts = value.split(":");
  if (parts.length < 3) command.error("occurrence must use <file:line:blockHash>", { exitCode: 2 });
  const blockHash = parts.pop() ?? "";
  const line = Number(parts.pop());
  const filePath = parts.join(":");
  if (!filePath || !Number.isInteger(line) || line <= 0 || !blockHash) command.error("occurrence must use <file:line:blockHash>", { exitCode: 2 });
  return { filePath, headingLine: line, blockHash };
}

function collectReferenceEdit(value: string, previous: RequirementReferenceEdit[]): RequirementReferenceEdit[] {
  const [edit] = referenceEditsFromInput([JSON.parse(value)]);
  if (!edit) throw new Error("reference-edit must be JSON with filePath, line, from, to and an optional occurrence (\"all\" or a match number)");
  previous.push(edit);
  return previous;
}

/** @req FR-NODE-317 AC-6 */
function collectKeepReference(value: string, previous: RequirementKeepReference[]): RequirementKeepReference[] {
  const [keep] = keepReferencesFromInput([JSON.parse(value)]);
  if (!keep) throw new Error("keep-reference must be JSON with filePath and line");
  previous.push(keep);
  return previous;
}

function workspaceRelativeFile(rootPath: string, value: string, command: Command): string {
  const normalized = value.replace(/\\/g, "/");
  if (path.isAbsolute(normalized) || normalized.split("/").includes("..") || normalized.length === 0) {
    // @req IR-CLI-128 AC-4
    command.error("plan path must be a workspace-relative path without traversal: write it inside the workspace, such as repair/plan.json, and delete it before you commit", { exitCode: 2 });
  }
  return path.join(rootPath, normalized);
}

async function rootFrom(command: Command): Promise<string> {
  return (await resolveProjectRoot(process.cwd(), command.opts().root)).root;
}

/** Every value an option was given, so a second one is seen rather than replacing the first. */
function collectEach(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

const ONE_RENAME_PER_PLAN =
  "one plan renames one occurrence: for a group of three or more, plan and apply one rename at a time, and apply reports what remains in pendingDuplicateGroups";

/**
 * @req IR-CLI-128 AC-1 AC-2 — the one value of a single-value option of the collision repair
 * commands. Commander keeps the last of several in silence, which planned one of two renames and said
 * ok (issue #57); every such option here goes through this, so none can drop a value that way.
 */
function single(options: Record<string, unknown>, key: string, flag: string, command: Command, advice = ""): string | undefined {
  const values = options[key];
  if (!Array.isArray(values)) return undefined;
  if (values.length > 1) command.error(`${flag} was given more than once${advice ? `; ${advice}` : ""}`, { exitCode: 2 });
  return values[0] as string;
}

function inputFromOptions(options: Record<string, unknown>, command: Command): RequirementIdCollisionRepairPlanInput {
  const duplicateId = single(options, "duplicateId", "--duplicate-id", command, ONE_RENAME_PER_PLAN);
  const keep = single(options, "keep", "--keep", command, ONE_RENAME_PER_PLAN);
  const rename = single(options, "rename", "--rename", command, ONE_RENAME_PER_PLAN);
  const replacementId = single(options, "replacementId", "--replacement-id", command, ONE_RENAME_PER_PLAN);
  if (duplicateId === undefined) command.error("duplicate-id is required", { exitCode: 2 });
  if (keep === undefined) command.error("keep is required", { exitCode: 2 });
  if (rename === undefined) command.error("rename is required", { exitCode: 2 });
  if (replacementId === undefined && options.allocateNext !== true) command.error("replacement-id or --allocate-next is required", { exitCode: 2 });
  // @req IR-CLI-128 AC-2 — two answers to one question: neither is dropped in silence.
  if (replacementId !== undefined && options.allocateNext === true) command.error("--replacement-id and --allocate-next name the new id two ways; give one of them", { exitCode: 2 });
  return {
    duplicateId,
    keep: parseOccurrence(keep, command),
    rename: parseOccurrence(rename, command),
    ...(replacementId !== undefined ? { replacementId } : { allocationStrategy: "next_available" as const }),
    referenceEdits: Array.isArray(options.referenceEdit) ? (options.referenceEdit as RequirementReferenceEdit[]) : [],
    keepReferences: Array.isArray(options.keepReference) ? (options.keepReference as RequirementKeepReference[]) : []
  };
}

export function registerRepairCommands(command: Command, context: CliContext): void {
  const repair = command.command("repair");
  const collisions = repair.command("requirement-id-collisions");

  // @req IR-CLI-079 — a dangling `Related Docs` link to a renamed rules document. It lives here
  // rather than in `upgrade`, which excludes docs/spec by contract, or in edit_requirement_fields,
  // which refuses verified requirements. CLI-only: it writes inside requirement blocks.
  const rulesReferences = repair.command("rules-references");
  for (const [leaf, apply] of [
    ["diagnose", false],
    ["apply", true]
  ] as const) {
    rulesReferences
      .command(leaf)
      .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
      .option("--json")
      .action(async (options) => {
        const result = await repairRulesReferences(await resolveProjectRoot(process.cwd(), command.opts().root), {
          ...(apply ? { apply: true } : {}),
          ...(options.ignoreLock ? { ignoreLock: true } : {})
        });
        output(context, { json: options.json || command.opts().json }, result);
        if (!result.ok) command.setOptionValue("exitCode", 5);
      });
  }

  // @req IR-CLI-124 — references made stale outside the requirement that holds them.
  const references = repair.command("references");
  references.command("diagnose").option("--json").action(async (options) => {
    const result = await diagnoseReferences(await resolveProjectRoot(process.cwd(), command.opts().root));
    output(context, { json: options.json || command.opts().json }, result);
    if (!result.ok) command.setOptionValue("exitCode", 5);
  });
  references
    .command("apply")
    .option("--moved-files", "correct the Trace Links and Verification Evidence paths of files git records as moved")
    .option("--drop-traces-to <id>", "remove the Trace Link rows to this discarded requirement that SRS-W081 reports; repeatable", (id: string, previous: string[]) => [...previous, id], [])
    .option(
      "--drop-traces-to-deleted <path>",
      "remove this path, of a file git records as deleted, from the Trace Links rows; repeatable. Run diagnose first: code moved into another file without a recorded rename is listed as deleted too",
      (file: string, previous: string[]) => [...previous, file],
      []
    )
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const result = await repairReferences(await resolveProjectRoot(process.cwd(), command.opts().root), {
        dropTracesTo: options.dropTracesTo,
        dropTracesToDeleted: options.dropTracesToDeleted,
        ...(options.movedFiles ? { movedFiles: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  collisions.command("diagnose").option("--json").action(async (options) => {
    const result = await diagnoseRequirementIdCollisions(await resolveProjectRoot(process.cwd(), command.opts().root));
    output(context, { json: options.json || command.opts().json }, result);
  });

  collisions
    .command("plan")
    .requiredOption("--duplicate-id <id>", "the duplicate Requirement ID; once", collectEach)
    .requiredOption("--keep <file:line:blockHash>", "the occurrence that keeps the id; once", collectEach)
    .requiredOption("--rename <file:line:blockHash>", `the occurrence renamed; once — ${ONE_RENAME_PER_PLAN}`, collectEach)
    .option("--replacement-id <id>", "the new id of the renamed occurrence; once", collectEach)
    .option("--allocate-next")
    .option("--reference-edit <json>", 'explicit mapped reference edit {filePath, line, from, to, occurrence?: "all" | n}; to swaps the duplicate id only; repeatable', collectReferenceEdit, [])
    .option("--keep-reference <json>", "line {filePath, line} confirmed as naming the kept occurrence; repeatable", collectKeepReference, [])
    .option("--write-plan <path>", "workspace-relative path to write the plan to; once", collectEach)
    .option("--json")
    .action(async (options) => {
      const rootPath = await rootFrom(command);
      const input = inputFromOptions(options, collisions);
      const writePlan = single(options, "writePlan", "--write-plan", collisions);
      const result = await planRequirementIdCollisionRepair({ root: rootPath }, input);
      if (result.ok && result.value && writePlan !== undefined) {
        const planPath = workspaceRelativeFile(rootPath, writePlan, collisions);
        await mkdir(path.dirname(planPath), { recursive: true });
        await writeRequirementIdCollisionRepairPlan(planPath, result.value);
      }
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  collisions
    .command("apply")
    .requiredOption("--plan <path>", "workspace-relative path of the plan to apply; once", collectEach)
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const rootPath = await rootFrom(command);
      const planPath = workspaceRelativeFile(rootPath, single(options, "plan", "--plan", collisions) ?? "", collisions);
      const input = await readRequirementIdCollisionRepairPlan(planPath);
      const result = await applyRequirementIdCollisionRepair(
        { root: rootPath },
        {
          ...input,
          ...(options.dryRun ? { dryRun: true } : {}),
          ...(options.ignoreLock ? { ignoreLock: true } : {})
        }
      );
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });
}
