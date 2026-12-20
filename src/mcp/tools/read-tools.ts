import { checkWorkspaceCodeSize } from "../../core/code-size/git-sources.js";
import { resolveProjectRoot } from "../../core/project-root.js";
import { parseWorkspace } from "../../core/parser/workspace-parser.js";
import { validateWorkspace } from "../../core/validator/validate-workspace.js";
import { loadStepDesign, loadStepIntent, validateWorkspaceScoped } from "../../core/validator/validate-scoped.js";
import { getWorkMode } from "../../core/mutation/work-mode.js";
import { evaluateVibeGate } from "../../core/query/vibe-gate.js";
import { checkSdsFile, liteSdsValidationDiagnostics } from "../../core/sds/check-sds.js";
import { checkTestSufficiency } from "../../core/testing/test-sufficiency.js";
import { workspaceReviewRoundSources } from "../../core/review/git-sources.js";
import { checkReviewRound } from "../../core/review/review-round.js";
import { getRequirement, listRequirements } from "../../core/query/lookup.js";
import { projectRequirementRecords, searchRequirementIndex, searchRequirementRecords } from "../../core/query/discovery.js";
import { listDirtyEdges, summarizeTarget } from "../../core/query/summary.js";
import { listSteps } from "../../core/query/list-steps.js";
import { listTargets } from "../../core/query/list-targets.js";
import { completedWorkReadModel, type CompletedWorkFilter } from "../../core/query/completed-work.js";
import { splitDiagnostics, summarizeDiagnostics } from "../../core/diagnostic.js";
import type { Diagnostic, ParsedWorkspace } from "../../core/types.js";
import type { McpCallContext, McpDependencies, McpServerHandle, McpToolMetadata } from "../adapter.js";
import { isWorkspaceScope, type WorkspaceRootReason } from "../workspace-root.js";
import { mcpFailure, mcpSuccess } from "../errors.js";
import { createSearchIndexCache } from "../search-index-cache.js";
import { mcpBoundedWorkflowRead, mcpCollisionDiagnosis, mcpReadEnvelope, mcpWorkOrder } from "../read-diagnostics.js";
import {
  workflowArtifacts,
  workflowPipelineCompact,
  workflowPipelineNext,
  workflowPipelineStatus,
  workflowPipelineTail,
  workflowSessionStatus,
  workflowWorklogTail,
  workflowWorkspaceInfo,
  type WorkflowReadOptions
} from "../../core/workflow/read.js";
import { buildNextWorkOrder, type NextWorkOrderOptions } from "../../core/workflow/work-order.js";
import type { WorkflowArtifactKind } from "../../core/workflow/artifacts.js";
import {
  diagnoseRequirementIdCollisions,
  planRequirementIdCollisionRepair,
  type RequirementIdCollisionRepairPlanInput,
  keepReferencesFromInput,
  referenceEditsFromInput,
  type RequirementOccurrenceIdentity
} from "../../core/mutation/repair-requirement-id.js";
import { resultToMcp } from "../errors.js";
import { ORCHESTRATE_TOOL_BINDINGS, orchestrateArgv, type OrchestrateToolBinding } from "../../cli/commands/orchestrate.js";
import { declareSessionProcess } from "../../core/orchestrator/run-lock.js";
import { registerRoadmapTools } from "./roadmap-tools.js";
import { withOtherSrsRoots } from "../../core/other-srs-roots.js";

/**
 * The parsed SRS one read answers from. Like {@link projectRoot}, it takes the per-call root from
 * `context` rather than from `input`, so which tools may name a checkout stays a registration fact.
 * @req FR-MCP-064 AC-3
 */
async function workspace(deps: McpDependencies, context?: McpCallContext) {
  const root = await resolveProjectRoot(process.cwd(), context?.root ?? deps.root);
  return parseWorkspace(root);
}

/**
 * The root one read answers from. Like {@link workspace}, it takes the per-call root from `context`
 * rather than from `input`, so which tools may name a checkout stays a registration fact: a caller
 * that hands it no `context` is one this gate holds to the startup root. @req REL-MCP-005 AC-3
 */
async function projectRoot(deps: McpDependencies, context?: McpCallContext) {
  return resolveProjectRoot(process.cwd(), context?.root ?? deps.root);
}

/** @req FR-MCP-058 AC-1 — the `workflow_*` read family declares itself worktree-local. */
const WORKTREE_LOCAL_READ = { readOnlyHint: true, workspaceScope: "worktree-local" } as const;

function workflowOptions(input: Record<string, unknown>): WorkflowReadOptions {
  return {
    ...(typeof input.path === "string" ? { path: input.path } : {}),
    ...(typeof input.runId === "string" ? { runId: input.runId } : {}),
    ...(typeof input.target === "string" ? { target: input.target } : {}),
    ...(typeof input.kind === "string" ? { kind: input.kind as WorkflowArtifactKind } : {}),
    ...(input.includeBody === true ? { includeBody: true } : {}),
    ...(input.includeDeleted === true ? { includeDeleted: true } : {}),
    ...(input.allowAmbiguous === true ? { allowAmbiguous: true } : {}),
    ...(typeof input.limit === "number" ? { limit: input.limit } : {}),
    ...(typeof input.offset === "number" ? { offset: input.offset } : {})
  };
}

function workOrderOptions(input: Record<string, unknown>): NextWorkOrderOptions {
  return {
    ...workflowOptions(input),
    ...(input.measure === true ? { measure: true } : {}),
    ...(typeof input.pipelinePath === "string" ? { pipelinePath: input.pipelinePath } : {}),
    ...(input.explain === true ? { explain: true } : {}),
    ...(input.profile === "compact" || input.profile === "explain" || input.profile === "default" ? { profile: input.profile } : {}),
    ...(input.contextProfile === "compact" || input.contextProfile === "default" ? { contextProfile: input.contextProfile } : {})
  };
}

function readDiagnostics(workspace: ParsedWorkspace): Diagnostic[] {
  return [...workspace.diagnostics, ...validateWorkspace(workspace).diagnostics];
}

function completedWorkFilter(input: Record<string, unknown>): CompletedWorkFilter {
  return {
    ...(typeof input.target === "string" ? { target: input.target } : {}),
    ...(typeof input.scope === "string" ? { scope: input.scope } : {}),
    ...(typeof input.since === "string" ? { since: input.since } : {}),
    ...(typeof input.limit === "number" && Number.isInteger(input.limit) && input.limit > 0 ? { limit: input.limit } : {}),
    ...(typeof input.offset === "number" && Number.isInteger(input.offset) && input.offset >= 0 ? { offset: input.offset } : {}),
    ...(input.order === "file" ? { order: "file" as const } : {})
  };
}

function occurrenceInput(value: unknown): RequirementOccurrenceIdentity | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Partial<RequirementOccurrenceIdentity>;
  if (typeof record.filePath !== "string" || typeof record.headingLine !== "number" || typeof record.blockHash !== "string") return null;
  return { filePath: record.filePath, headingLine: record.headingLine, blockHash: record.blockHash };
}

function repairPlanInput(input: Record<string, unknown>): RequirementIdCollisionRepairPlanInput | null {
  const keep = occurrenceInput(input.keep);
  const rename = occurrenceInput(input.rename);
  if (typeof input.duplicateId !== "string" || !keep || !rename) return null;
  if (typeof input.replacementId !== "string" && input.allocationStrategy !== "next_available") return null;
  return {
    duplicateId: input.duplicateId,
    keep,
    rename,
    ...(typeof input.replacementId === "string" ? { replacementId: input.replacementId } : { allocationStrategy: "next_available" as const }),
    referenceEdits: referenceEditsFromInput(input.referenceEdits),
    keepReferences: keepReferencesFromInput(input.keepReferences)
  };
}


// @req IR-MCP-003 — the `orchestrate_*` family. Each tool re-encodes its input as the argv of the
// CLI leaf it mirrors and runs the CLI, so there is exactly one implementation of every verb and the
// two surfaces cannot diverge. The CLI's exit code is carried through: 2 is a gate refusal, 1 an
// operational error, 0 success (FR-NODE-137), and the payload is the CLI's own envelope.
// @req IR-MCP-011 AC-5 — the envelope is standard output alone. Commander writes a usage error to
// standard error beside it, and read together the two parsed as neither, which sent the envelope's
// code and recovery back inside an `error` string.
export async function callOrchestrateTool(
  binding: OrchestrateToolBinding,
  input: Record<string, unknown>,
  deps: McpDependencies,
  context?: McpCallContext
): Promise<unknown> {
  const { main } = await import("../../cli/index.js");
  // @req FR-NODE-221 — this process is a session, so a held run lock fence is this session's or another's.
  declareSessionProcess();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sink = (chunks: string[]) => ({ write: (text: string) => { chunks.push(text); return true; } }) as unknown as NodeJS.WriteStream;
  let argv: string[];
  try {
    // @req FR-MCP-059 AC-1 — an accepted per-call root becomes the CLI's own `--root`, which the
    // leaf already takes as a global option; omitting it leaves the argv exactly as it is today.
    argv = orchestrateArgv(binding, input, context?.root ?? deps.root);
  } catch (error) {
    // @req IR-MCP-011 AC-1 — an argument the chosen leaf does not take; the CLI never ran.
    return mcpFailure("USAGE", (error as Error).message, {
      recovery: { tool: binding.tool, message: "Call again without that argument; each field's description names the actions that take it." }
    });
  }
  const exitCode = await main(argv, { stdout: sink(stdout), stderr: sink(stderr) });
  const text = stdout.join("").trim();
  const errorText = stderr.join("").trim();
  const extra = errorText.length > 0 ? { stderr: errorText } : {};
  if (text.length > 0) {
    try {
      return { ...(JSON.parse(text) as Record<string, unknown>), exitCode, ...extra };
    } catch {
      // falls through to the unreadable-output answer below
    }
  }
  const output = [errorText, text].filter((part) => part.length > 0).join("\n");
  return { ...(mcpFailure("ORCHESTRATE_OUTPUT_UNREADABLE", output.length > 0 ? output : `orchestrate ${binding.path.join(" ")} produced no output`) as Record<string, unknown>), exitCode };
}

/**
 * Registers every `orchestrate_*` binding of the given kind onto the server.
 *
 * Two rows stay host-fixed: `orchestrate_replay_apply`, because replaying a deferred SRS mutation
 * anywhere but the host root is what the deferral exists to prevent, and `orchestrate_preflight`,
 * because it already takes both roots it judges as required arguments. @req FR-MCP-059 AC-3 / AC-4
 */
export function registerOrchestrateTools(server: McpServerHandle, deps: McpDependencies, kind: "read" | "mutation"): void {
  for (const binding of ORCHESTRATE_TOOL_BINDINGS) {
    if (binding.kind !== kind) continue;
    server.registerTool(
      binding.tool,
      async (input, context) => callOrchestrateTool(binding, input, deps, context),
      { ...(kind === "read" ? { readOnlyHint: true } : { kind: "workspace" as const }), ...ORCHESTRATE_WORKSPACE_METADATA[binding.tool] }
    );
  }
}

/** What each `orchestrate_*` row declares about the per-call root. Absence is refusal. */
const ORCHESTRATE_WORKSPACE_METADATA: Readonly<Record<string, {
  workspaceScope?: "worktree-local";
  workspaceRootRefusal?: { reason: WorkspaceRootReason; message: string };
}>> = Object.freeze(
  Object.fromEntries(
    ORCHESTRATE_TOOL_BINDINGS.map((binding) => [
      binding.tool,
      binding.tool === "orchestrate_replay_apply"
        ? {
          workspaceRootRefusal: {
            reason: "workspace-root-forbidden-for-replay-apply" as const,
            message:
              "orchestrate_replay_apply refuses workspaceRoot: a deferred SRS mutation replays only at the host root, which is the rule the deferral exists to enforce."
          }
        }
        : binding.tool === "orchestrate_preflight"
          ? {}
          : { workspaceScope: "worktree-local" as const }
    ])
  )
);

/**
 * The SRS query tools that answer from a per-call checkout, named because the requirement names them.
 *
 * Reading is the whole of it. A write is not here and cannot be; FR-MCP-074 states why. The two
 * requirement-id repair readers are absent as well, because both allocate an id, whether or not they
 * write it.
 * @req FR-MCP-064 AC-1
 */
export const SRS_READ_WORKSPACE_SCOPED: readonly string[] = [
  "list_requirements",
  "search_requirements",
  "get_requirement",
  "validate_spec",
  "summarize_target",
  "get_active_target",
  // @req IR-MCP-010 AC-2
  "list_targets",
  // @req IR-MCP-009 AC-2 — the roadmap readers; none takes a caller-supplied path.
  "list_roadmap_items",
  "get_roadmap_item",
  "check_roadmap",
  "list_completed_work",
  "validate_step",
  "get_work_mode",
  "check_vibe_gate",
  "list_dirty_edges",
  "list_compat_edges",
  "list_steps"
];

/**
 * What each of those thirteen declares. `callerPathKeys: []` says the tool takes no caller-supplied
 * path, which is what lets `relatedDoc` and `evidenceReference` carry the `docs/spec` reference they
 * were designed to carry; a tool declaring nothing still has every argument scanned.
 * @req FR-MCP-064 AC-7
 */
const SRS_READ_WORKSPACE_METADATA: Readonly<Record<string, McpToolMetadata>> = Object.freeze(
  Object.fromEntries(
    SRS_READ_WORKSPACE_SCOPED.map((tool) => [
      tool,
      Object.freeze({ readOnlyHint: true, workspaceScope: "srs-read-only" as const, callerPathKeys: Object.freeze([]) })
    ])
  )
);

/**
 * The metadata one of the thirteen is registered with.
 *
 * Throws on a name outside the set rather than falling back to a plain read metadata, because the
 * silent fallback is a refusal — the tool would advertise nothing, accept nothing, and look correct.
 */
function srsReadMetadata(tool: string): McpToolMetadata {
  const declared = SRS_READ_WORKSPACE_METADATA[tool];
  if (!declared) throw new Error(`MCP tool '${tool}' is not one of the SRS query tools FR-MCP-064 names`);
  return declared;
}

/**
 * The SDS readers, which answer from a per-call checkout like the SRS queries (FR-MCP-065 / FR-MCP-066
 * AC-1). Unlike those, they take caller-supplied paths — the SDS file, test globs — so they declare no
 * `callerPathKeys` and every argument stays under the `docs/spec` destination scan (REL-MCP-005 AC-6).
 */
const SDS_READ_WORKSPACE_METADATA: Readonly<Record<string, McpToolMetadata>> = Object.freeze({
  check_sds: Object.freeze({ readOnlyHint: true, workspaceScope: "srs-read-only" as const }),
  check_test_sufficiency: Object.freeze({ readOnlyHint: true, workspaceScope: "srs-read-only" as const })
});

/**
 * The review-round check reads a run state under `.kiwi/sessions` and git objects, not the SRS, so it
 * takes the per-call root the way the workflow_* readers of the same state do: no SRS index is required,
 * and `runId` is one path segment rather than a path. @req IR-MCP-013 AC-3
 */
const REVIEW_READ_WORKSPACE_METADATA: Readonly<Record<string, McpToolMetadata>> = Object.freeze({
  check_review_round: Object.freeze({ readOnlyHint: true, workspaceScope: "worktree-local" as const, callerPathKeys: Object.freeze([]) })
});

/**
 * The code-size check reads git and the code line limit in state.md, not the SRS index, so it takes the
 * per-call root the review-round check takes. @req IR-CLI-130 AC-6
 */
const CODE_SIZE_READ_WORKSPACE_METADATA: Readonly<Record<string, McpToolMetadata>> = Object.freeze({
  check_code_size: Object.freeze({ readOnlyHint: true, workspaceScope: "worktree-local" as const, callerPathKeys: Object.freeze([]) })
});

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined;
}

/** Every tool registered here that declares a workspace scope, orchestrate rows and SRS queries alike. */
const WORKSPACE_SCOPED_METADATA: Readonly<Record<string, McpToolMetadata>> = Object.freeze({
  ...ORCHESTRATE_WORKSPACE_METADATA,
  ...SRS_READ_WORKSPACE_METADATA,
  ...SDS_READ_WORKSPACE_METADATA,
  ...REVIEW_READ_WORKSPACE_METADATA,
  ...CODE_SIZE_READ_WORKSPACE_METADATA
});

/** The metadata an SDS reader is registered with; a name outside the set throws, as for the SRS queries. */
function sdsReadMetadata(tool: string): McpToolMetadata {
  const declared = SDS_READ_WORKSPACE_METADATA[tool];
  if (!declared) throw new Error(`MCP tool '${tool}' is not one of the SDS readers FR-MCP-065 / FR-MCP-066 name`);
  return declared;
}

/**
 * Whether a tool takes the per-call root. The registration gate reads the same declaration through
 * `McpToolMetadata`, so the advertised schema and the honoured argument cannot disagree — the one
 * disagreement that survives is named by FR-MCP-063 AC-4 and it is a tool declaring no scope at all.
 * @req FR-MCP-059 @req FR-MCP-064 AC-1
 */
export function acceptsPerCallWorkspaceRoot(tool: string): boolean {
  return isWorkspaceScope(WORKSPACE_SCOPED_METADATA[tool]?.workspaceScope);
}

/** The names {@link acceptsPerCallWorkspaceRoot} answers true for, for deriving the input schemas. */
export function perCallWorkspaceRootTools(): string[] {
  return Object.keys(WORKSPACE_SCOPED_METADATA).filter((tool) => acceptsPerCallWorkspaceRoot(tool));
}

export function registerReadTools(server: McpServerHandle, deps: McpDependencies): void {
  const searchIndexes = createSearchIndexCache();
  registerOrchestrateTools(server, deps, "read");
  // @req IR-MCP-009 AC-2 — the roadmap readers answer from a per-call checkout like the SRS queries.
  registerRoadmapTools(server, deps, "read", srsReadMetadata);
  server.registerTool("mcp_workspace_info", async (input, context) => {
    const parsed = await workspace(deps);
    const diagnostics = readDiagnostics(parsed);
    return mcpSuccess(
      mcpReadEnvelope(
        parsed,
        {
          workspaceRoot: parsed.root.root,
          // @req REL-MCP-005 AC-2 — the reported source is the one that decided this call's root,
          // never a constant; this tool declares no workspace scope, so `context` is always the
          // startup one. @req FR-MCP-064 AC-5 — a tool whose own answer is which root replied cannot
          // take that root as an argument without making the comparison FR-FLOW-042 requires read
          // one source twice.
          rootSource: context?.rootSource ?? deps.rootSource ?? "server-cwd-discovery",
          indexPath: "docs/spec/00.index.md",
          activeTarget: parsed.index.activeTarget
        },
        diagnostics,
        input
      ),
      diagnostics
    );
  }, { readOnlyHint: true });
  server.registerTool("list_requirements", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    return mcpSuccess(mcpReadEnvelope(parsed, projectRequirementRecords(listRequirements(parsed, input), input), diagnostics, input), diagnostics);
  }, srsReadMetadata("list_requirements"));
  server.registerTool("search_requirements", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    const query = typeof input.query === "string" ? input.query : "";
    const match = input.match === "exact" ? "exact" : "ranked";
    const options = { ...input, query, filter: input, match } as const;
    // @req FR-MCP-071 — exact matching needs no index, so it never builds one.
    const value = match === "exact"
      ? searchRequirementRecords(parsed.records, options)
      : searchRequirementIndex(await searchIndexes.index(parsed), options);
    return mcpSuccess(mcpReadEnvelope(parsed, value, diagnostics, input), diagnostics);
  }, srsReadMetadata("search_requirements"));
  server.registerTool("get_requirement", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    try {
      return mcpSuccess(mcpReadEnvelope(parsed, getRequirement(parsed, String(input.id), { includeMarkdown: Boolean(input.includeMarkdown) }), diagnostics, input), diagnostics);
    } catch (error) {
      // @req FR-MCP-070 AC-2 — the refusal carries the same bounded list a success would.
      const bounded = mcpReadEnvelope(parsed, {}, diagnostics, input);
      return mcpFailure("NOT_FOUND", (error as Error).message, {
        diagnostics: bounded.diagnostics,
        // @req FR-NODE-345 AC-1 AC-3 — the other SRS roots of the repository are named, never read.
        recovery: await withOtherSrsRoots(parsed.root.root, { tool: "search_requirements", message: "Search for the requirement ID or title, then retry get_requirement with the exact ID." }),
        metadata: {
          diagnosticsSummary: bounded.diagnosticsSummary,
          ...(bounded.diagnosticsTruncation ? { diagnosticsTruncation: bounded.diagnosticsTruncation } : {})
        }
      });
    }
  }, srsReadMetadata("get_requirement"));
  server.registerTool("validate_spec", async (_input, context) => {
    const parsed = await workspace(deps, context);
    // @req FR-NODE-209 AC-3 — the same lite SDS diagnostics `speckiwi validate` adds.
    const diagnostics = [...readDiagnostics(parsed), ...(await liteSdsValidationDiagnostics(parsed))];
    const diagnosticsSummary = summarizeDiagnostics(diagnostics);
    // @req FR-MCP-070 AC-1 AC-3 — every entry, once: the CLI's errors/warnings split repeats them, and
    // each entry carries its own severity.
    return mcpSuccess({ diagnostics: splitDiagnostics(diagnostics).diagnostics, summary: diagnosticsSummary, diagnosticsSummary }, diagnostics);
  }, srsReadMetadata("validate_spec"));
  server.registerTool("summarize_target", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    const target = typeof input.target === "string" ? input.target : undefined;
    const summary = typeof target === "string" ? summarizeTarget(parsed, { target, diagnostics }) : summarizeTarget(parsed, { diagnostics });
    return mcpSuccess(mcpReadEnvelope(parsed, summary, diagnostics, input), diagnostics);
  }, srsReadMetadata("summarize_target"));
  server.registerTool("get_active_target", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    const activeTarget = parsed.index.activeTarget;
    const summary = summarizeTarget(parsed, { diagnostics });
    const goal = activeTarget && parsed.index.targetGoals[activeTarget] ? parsed.index.targetGoals[activeTarget] : null;
    return mcpSuccess(mcpReadEnvelope(parsed, { activeTarget, summary, goal }, diagnostics, input), diagnostics);
  }, srsReadMetadata("get_active_target"));
  // @req IR-MCP-010 AC-1 — the same listing `speckiwi targets` prints.
  server.registerTool("list_targets", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    return mcpSuccess(mcpReadEnvelope(parsed, listTargets(parsed, diagnostics), diagnostics, input), diagnostics);
  }, srsReadMetadata("list_targets"));
  server.registerTool("list_completed_work", async (input, context) => {
    const parsed = await workspace(deps, context);
    const diagnostics = readDiagnostics(parsed);
    return mcpSuccess(mcpReadEnvelope(parsed, completedWorkReadModel(parsed, completedWorkFilter(input)), diagnostics, input), diagnostics);
  }, srsReadMetadata("list_completed_work"));
  server.registerTool("diagnose_requirement_id_collisions", async (input) => {
    if ("ignoreLock" in input) {
      return mcpFailure("USAGE", "diagnose_requirement_id_collisions is read-only and does not accept ignoreLock", {
        recovery: { tool: "apply_requirement_id_collision_repair", message: "Use ignoreLock only with the apply mutation when deliberately bypassing an SRS lock." }
      });
    }
    return mcpCollisionDiagnosis(await diagnoseRequirementIdCollisions(await projectRoot(deps)));
  }, { readOnlyHint: true });
  server.registerTool("plan_requirement_id_collision_repair", async (input) => {
    if ("ignoreLock" in input) {
      return mcpFailure("USAGE", "plan_requirement_id_collision_repair is read-only and does not accept ignoreLock", {
        recovery: { tool: "apply_requirement_id_collision_repair", message: "Use ignoreLock only with the apply mutation when deliberately bypassing an SRS lock." }
      });
    }
    const parsed = repairPlanInput(input);
    if (!parsed) {
      return mcpFailure("USAGE", "plan_requirement_id_collision_repair requires duplicateId, keep, rename, and replacementId or allocationStrategy=next_available", {
        recovery: { tool: "diagnose_requirement_id_collisions", message: "Run diagnose first and pass exact occurrence identities to plan." }
      });
    }
    return resultToMcp(await planRequirementIdCollisionRepair(await projectRoot(deps), parsed));
  }, { readOnlyHint: true });
  // FR-MCP-052 — get_work_mode mirrors the argument-less `speckiwi mode` read (fail-open to wait).
  server.registerTool("get_work_mode", async (_input, context) => mcpSuccess(await getWorkMode(await projectRoot(deps, context))), srsReadMetadata("get_work_mode"));
  // FR-MCP-054 — check_vibe_gate mirrors `speckiwi vibe-gate check` (shared core, read-only probe).
  server.registerTool("check_vibe_gate", async (_input, context) => mcpSuccess(await evaluateVibeGate(await projectRoot(deps, context))), srsReadMetadata("check_vibe_gate"));
  server.registerTool("workflow_workspace_info", async (_input, context) => workflowWorkspaceInfo(await projectRoot(deps, context)), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_artifacts_list", async (input, context) => mcpBoundedWorkflowRead(await workflowArtifacts(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_latest_artifact", async (input, context) => mcpBoundedWorkflowRead(await workflowArtifacts(await projectRoot(deps, context), { ...workflowOptions(input), limit: 1 }), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_resolve_artifact", async (input, context) => mcpBoundedWorkflowRead(await workflowArtifacts(await projectRoot(deps, context), { ...workflowOptions(input), limit: 1 }), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_pipeline_status", async (input, context) => mcpBoundedWorkflowRead(await workflowPipelineStatus(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_pipeline_tail", async (input, context) => mcpBoundedWorkflowRead(await workflowPipelineTail(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_pipeline_next", async (input, context) => mcpBoundedWorkflowRead(await workflowPipelineNext(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_pipeline_compact", async (input, context) => mcpBoundedWorkflowRead(await workflowPipelineCompact(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_session_status", async (input, context) => mcpBoundedWorkflowRead(await workflowSessionStatus(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("workflow_worklog_tail", async (input, context) => mcpBoundedWorkflowRead(await workflowWorklogTail(await projectRoot(deps, context), workflowOptions(input)), input), WORKTREE_LOCAL_READ);
  server.registerTool("get_next_work_order", async (input, context) => mcpWorkOrder(await buildNextWorkOrder(await projectRoot(deps), workOrderOptions(input)), context?.workspace, input), { readOnlyHint: true });
  // FR-MCP-040 — validate_step runs the step-local validation pass (W044/W045/STEP_* advisories,
  // plus the FR-PARSE-033 SDS-W05x advisories in tdd mode), scoped to a named step so a
  // body-scope error never leaks into the step diagnostics.
  server.registerTool("validate_step", async (input, context) => {
    const parsed = await workspace(deps, context);
    const stepName = String(input.step);
    // @req FR-PARSE-042 AC-4 — intent.md carries the acceptance lines, so this surface loads it beside
    // design.md; loading only design.md would let the CLI and MCP judge one step differently.
    const root = await projectRoot(deps, context);
    const design = await loadStepDesign(root, stepName);
    const intent = await loadStepIntent(root, stepName);
    const result = validateWorkspaceScoped(parsed, { step: stepName, design, intent });
    const diagnosticsSummary = summarizeDiagnostics(result.diagnostics);
    return mcpSuccess({ ...result, summary: diagnosticsSummary, diagnosticsSummary }, result.diagnostics);
  }, srsReadMetadata("validate_step"));
  // FR-MCP-041 — compatibility edge read tools. listDirtyEdges enumerates every checked_compatible
  // edge with its clean/dirty/orphaned/missing classification; both readers project it.
  server.registerTool("list_dirty_edges", async (input, context) =>
    mcpSuccess(await listDirtyEdges(await projectRoot(deps, context), typeof input.target === "string" ? { target: input.target } : {})),
    srsReadMetadata("list_dirty_edges")
  );
  server.registerTool("list_compat_edges", async (input, context) =>
    mcpSuccess(await listDirtyEdges(await projectRoot(deps, context), typeof input.target === "string" ? { target: input.target } : {})),
    srsReadMetadata("list_compat_edges")
  );
  // FR-MCP-065 — check_sds answers from the same core as `speckiwi sds check`, over the per-call root.
  server.registerTool("check_sds", async (input, context) => {
    const result = await checkSdsFile(await workspace(deps, context), typeof input.path === "string" ? input.path : "");
    return result.ok ? mcpSuccess(result.value, result.value.diagnostics) : resultToMcp(result);
  }, sdsReadMetadata("check_sds"));
  // FR-MCP-066 — check_test_sufficiency answers from the same core as `speckiwi coverage --tests`.
  server.registerTool("check_test_sufficiency", async (input, context) => {
    const ids = stringList(input.ids);
    const testGlobs = stringList(input.testGlob);
    const result = await checkTestSufficiency(await workspace(deps, context), {
      ...(typeof input.target === "string" ? { target: input.target } : {}),
      ...(ids !== undefined ? { ids } : {}),
      ...(typeof input.sds === "string" ? { sds: input.sds } : {}),
      ...(testGlobs !== undefined && testGlobs.length > 0 ? { testGlobs } : {})
    });
    return result.ok ? mcpSuccess(result.value) : resultToMcp(result);
  }, sdsReadMetadata("check_test_sufficiency"));
  // FR-NODE-274 — check_review_round answers from the same core as `speckiwi review-round check`, in the
  // checkout a per-call workspaceRoot names (IR-MCP-013 AC-1).
  server.registerTool("check_review_round", async (input, context) => {
    const root = await projectRoot(deps, context);
    const result = await checkReviewRound(typeof input.runId === "string" ? input.runId : "", workspaceReviewRoundSources(root.root));
    return result.ok ? mcpSuccess(result.value) : resultToMcp(result);
  }, REVIEW_READ_WORKSPACE_METADATA.check_review_round);
  // @req IR-CLI-130 AC-6 — check_code_size answers from the same core as `speckiwi code-size check`.
  server.registerTool("check_code_size", async (input, context) => {
    const root = await projectRoot(deps, context);
    const result = await checkWorkspaceCodeSize(root, {
      ...(typeof input.base === "string" ? { base: input.base } : {}),
      ...(typeof input.head === "string" ? { head: input.head } : {}),
      ...(input.staged === true ? { staged: true } : {})
    });
    return result.ok ? mcpSuccess(result.value) : resultToMcp(result);
  }, CODE_SIZE_READ_WORKSPACE_METADATA.check_code_size);
  // FR-MCP-042 — list_steps returns the Kahn topological order of docs/spec/steps/state.md with
  // cycle detection and advisory-only diagnostics.
  server.registerTool("list_steps", async (input, context) =>
    mcpSuccess(await listSteps(await projectRoot(deps, context), typeof input.target === "string" ? { target: input.target } : {})),
    srsReadMetadata("list_steps")
  );
}
