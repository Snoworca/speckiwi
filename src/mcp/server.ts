import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { access } from "node:fs/promises";
import { realOrResolved } from "../core/root-facts.js";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { acceptedSectionsText } from "../core/rules/section-allowlist.js";
import { oneOf } from "../core/closed-values.js";
import { ACCEPT_MENTIONS_OPTION_NOTE, REQUIREMENT_ID_OPTION_NOTE } from "../core/mutation/requirement-id-availability.js";
import { CODE_COMMENT_MODES, PRIORITY_LEVELS, REQUIREMENT_STATUSES, REQUIREMENT_TYPES, RISK_LEVELS, SIZE_GATE_MODES, STABILITY_LEVELS, WORK_MODES } from "../core/types.js";
import { STEP_STATE_STATUSES } from "../core/mutation/update-step-state.js";
import { SDS_STATUS_ORDER } from "../core/mutation/set-sds-status.js";
import { TARGET_TYPES } from "../core/target-types.js";
import { REPORT_PATH_TOKEN_REGEX } from "../core/completed-work/report-paths.js";
import { createTestMcpServer, WRITE_TOOL_WORKSPACE_ROOT_REFUSAL, type McpDependencies, type McpServerHandle, type McpToolHandler } from "./adapter.js";
import { mcpFailure } from "./errors.js";
import { getServerMetadata, type PackageInfo } from "./metadata.js";
// @req FR-MCP-060 — imported for its side-effect-free projection only, and read inside a function
// body: `schemas.ts` imports this module back for `toolSchemas` and `isReadOnlyTool`, so a top-level
// read here would run against a half-initialised module.
import { renderToolDescriptions } from "./schemas.js";
import { perCallWorkspaceRootTools, registerReadTools } from "./tools/read-tools.js";
import {
  ADD_CHANGE_NOTE_SCHEMA,
  ADD_RELATED_DOC_SCHEMA,
  APPEND_ACCEPTANCE_CRITERION_SCHEMA,
  EDIT_ACCEPTANCE_CRITERION_SCHEMA,
  EXPIRE_ACCEPTANCE_CRITERION_SCHEMA,
  NON_TEST_MARK_SCHEMA,
  RENAME_SCOPE_SCHEMA,
  RETARGET_REQUIREMENTS_SCHEMA,
  registerMutationTools
} from "./tools/mutation-tools.js";
import { PRD_TOOL_SCHEMAS, registerPrdTools } from "./tools/prd-tools.js";
import { ROADMAP_TOOL_SCHEMAS } from "./tools/roadmap-tools.js";
import { registerResources } from "./resources.js";
import { MCP_READ_DIAGNOSTICS_LIMIT } from "./read-diagnostics.js";
import { optionScopeText, ORCHESTRATE_TOOL_BINDINGS } from "../cli/commands/orchestrate.js";
import { ROADMAP_BINDINGS } from "../cli/commands/roadmap.js";
import { CHANGE_NOTES_FORMS } from "../core/mutation/seed-rows.js";
import { LOCAL_REFERENCE_FORMS } from "../core/parser/file-references.js";

// IR-CLI-045 / REL-MCP-004: MCP 서버 기동 표면은 root 파라미터를 노출하지 않는다 (cwd discovery 전용).
export interface McpServerOptions {
  transport?: "stdio";
}

const requirePackage = createRequire(import.meta.url);
const MCP_SERVER_METADATA = getServerMetadata(requirePackage("../../package.json") as PackageInfo);

export function createMcpServer(deps: McpDependencies): McpServerHandle {
  const server = createTestMcpServer(deps);
  // @req FR-NODE-281 AC-7 — every mutation tool is registered through this one seam, whichever file
  // registers it, so a tool added later refuses an undeclared argument without being listed here.
  // @req FR-MCP-074 AC-3 — and says, when handed workspaceRoot, why a write stays in this checkout;
  // `kind` cannot decide that, because writers such as supersede_requirement register without one.
  const registrar: McpServerHandle = {
    ...server,
    registerTool: (name, handler, metadata) =>
      isReadOnlyTool(name)
        ? server.registerTool(name, handler, { ...metadata, readOnly: true })
        : server.registerTool(name, refusingUndeclaredArguments(name, handler), {
          ...metadata,
          workspaceRootRefusal: metadata?.workspaceRootRefusal ?? WRITE_TOOL_WORKSPACE_ROOT_REFUSAL
        })
  };
  registerReadTools(registrar, deps);
  registerMutationTools(registrar, deps);
  registerPrdTools(registrar, deps);
  registerResources(registrar, deps);
  registrar.registerTool("declare_working_root", declareWorkingRootHandler(server), { fenceExempt: true });
  return server;
}

/**
 * A session working in another root tells the server so, and the server fences its own writes;
 * the root it answers for never moves. @req FR-MCP-079 AC-1 AC-2 AC-5
 */
function declareWorkingRootHandler(server: McpServerHandle): McpToolHandler {
  return async (input) => {
    const workingRoot = input.workingRoot;
    if (typeof workingRoot !== "string" || workingRoot.trim().length === 0 || !path.isAbsolute(workingRoot)) {
      return mcpFailure("USAGE", "declare_working_root needs workingRoot, the absolute path workspace.root of `speckiwi doctor --json` reports in the session's working directory; nothing was changed");
    }
    return { ok: true, value: await server.declareWorkingRoot(workingRoot) };
  };
}

/**
 * A mutation tool's handler that refuses, writing nothing, an argument the tool does not declare.
 *
 * Dropping it was the alternative, and it loses the caller's value while the write goes ahead:
 * `add_requirement` with `traceLinks` (its trace input is `trace`) wrote the requirement with no
 * trace rows and answered ok. The workspace gate runs before this handler, so `root` and an
 * undeclared `workspaceRoot` are still answered by the gate, and a tool that admits `workspaceRoot`
 * declares it in its schema. A read-only tool is not wrapped and keeps ignoring an undeclared
 * argument. @req FR-NODE-281 AC-7
 */
function refusingUndeclaredArguments(name: string, handler: McpToolHandler): McpToolHandler {
  return (input, context) => {
    const undeclared = undeclaredArguments(name, input);
    if (undeclared.length === 0) return handler(input, context);
    const named = undeclared.map((key) => `"${key}"`).join(", ");
    return mcpFailure("USAGE", `${name} does not declare ${undeclared.length === 1 ? "the argument" : "the arguments"} ${named}; nothing was written`, {
      metadata: { undeclared }
    });
  };
}

/**
 * The per-call workspace root. Optional everywhere it appears: omitting it reproduces the startup
 * root behaviour exactly, so the argument is additive. @req REL-MCP-005 / FR-MCP-058 AC-1
 */
const WORKSPACE_ROOT_SCHEMA = z
  .string()
  .describe("absolute path of a git top level that is a worktree of the MCP server's own repository")
  .optional();

/** @req FR-NODE-317 AC-2 AC-4 — one reference edit, the same shape on plan and apply. */
const REFERENCE_EDITS_SCHEMA = z
  .array(
    z.object({
      filePath: z.string(),
      line: z.number().int().positive(),
      from: z.string().describe("text on that line containing the duplicate id"),
      to: z.string().describe("from with the duplicate id swapped for the replacement id and nothing else; equal to from confirms the line as kept"),
      occurrence: z
        .union([z.literal("all"), z.number().int().positive()])
        .optional()
        .describe('which matches of from to change, or keep when to equals from: "all", or the n-th from the start of the line; a rewrite needs it when from matches more than once')
    })
  )
  .optional();
/** @req FR-NODE-317 AC-6 — lines confirmed as naming the kept occurrence, by position only. */
const KEEP_REFERENCES_SCHEMA = z
  .array(z.object({ filePath: z.string(), line: z.number().int().positive() }))
  .optional()
  .describe("lines outside the kept block that name the kept occurrence and stay as they are; each must hold the duplicate id");
/** @req FR-MCP-070 AC-3 — the explicit path to every diagnostic entry of a bounded read. */
const INCLUDE_ALL_DIAGNOSTICS_SCHEMA = z.boolean().describe(`return every diagnostic entry instead of the first ${MCP_READ_DIAGNOSTICS_LIMIT}`).optional();

/** @req IR-CLI-118 AC-5 — a value written into one Markdown table cell, which a pipe or a line break would split. */
const TABLE_CELL_RULE = "written into one Markdown table cell, so it may not contain a pipe (|) or a line break";

function tableCell(detail?: string): z.ZodString {
  return z.string().describe(detail === undefined ? TABLE_CELL_RULE : `${detail}; ${TABLE_CELL_RULE}`);
}

const reportPathSchema = z
  .string()
  .trim()
  .min(1)
  .regex(REPORT_PATH_TOKEN_REGEX, { message: "invalid report path" })
  .describe("repository-relative POSIX report path; no absolute paths, traversal, URL schemes, backslash, pipe, comma, newline, or #");

/**
 * The `orchestrate_*` input schemas, derived from the CLI bindings so a tool cannot declare a field
 * the command does not accept. A `selector` becomes a closed enum over the leaves the row admits.
 * @req IR-MCP-003
 */
function orchestrateToolSchemas(): Record<string, Record<string, z.ZodTypeAny>> {
  const out: Record<string, Record<string, z.ZodTypeAny>> = {};
  for (const binding of ORCHESTRATE_TOOL_BINDINGS) {
    const shape: Record<string, z.ZodTypeAny> = {};
    if (binding.selector) {
      shape[binding.selector.dest] = z.enum(binding.selector.values as [string, ...string[]]).optional();
    }
    for (const option of binding.options) {
      const base =
        option.encoding === "boolean" ? z.boolean()
          : option.encoding === "array" ? z.array(z.string())
            : option.encoding === "json" ? z.union([z.string(), z.record(z.string(), z.unknown())])
              : z.string();
      const field = option.required ? base : base.optional();
      // @req IR-MCP-011 AC-4 — the schema is one flat object, so an argument some actions refuse says
      // so on its field; the encoder refuses it for the others.
      // @req FR-MCP-075 AC-2 — and an argument closed by a constant names its values.
      const text = [optionScopeText(binding, option), option.values ? oneOf(option.values) : undefined].filter((part) => part !== undefined).join("; ");
      shape[option.dest] = text ? field.describe(text) : field;
    }
    out[binding.tool] = shape;
  }
  return out;
}

/**
 * Puts `workspaceRoot` on every schema whose tool declares a workspace scope, from that one
 * declaration.
 *
 * The gate in `adapter.ts` reads the same declaration, so a tool cannot advertise a root the gate
 * refuses or honour one it never advertised — a tool that declares no scope and writes the key into
 * its literal by hand would disagree, and FR-MCP-063 AC-4 holds the set of such tools to the empty set
 * since the one it named left with the plan tools (FR-NODE-211 AC-1). A declared name with no schema
 * throws rather than being skipped, so a typo in the declaration is a startup failure instead of a
 * tool that quietly advertises nothing.
 * @req FR-MCP-059 @req FR-MCP-064 AC-1
 */
function withPerCallWorkspaceRoot(
  table: Record<string, Record<string, z.ZodTypeAny>>
): Record<string, Record<string, z.ZodTypeAny>> {
  for (const tool of perCallWorkspaceRootTools()) {
    const shape = table[tool];
    if (shape === undefined) {
      throw new Error(`MCP tool '${tool}' declares a per-call workspace root but has no input schema`);
    }
    table[tool] = { workspaceRoot: WORKSPACE_ROOT_SCHEMA, ...shape };
  }
  return table;
}

export const toolSchemas: Record<string, Record<string, z.ZodTypeAny>> = withPerCallWorkspaceRoot({
  mcp_workspace_info: { includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA },
  declare_working_root: {
    workingRoot: z.string().describe("absolute path: workspace.root of `speckiwi doctor --json` run in the session's working directory")
  },
  list_requirements: {
    target: z.string().optional(),
    status: z.string().optional(),
    type: z.string().optional(),
    scope: z.string().optional(),
    tag: z.string().optional(),
    stability: z.string().optional(),
    priority: z.string().optional(),
    missingEvidence: z.boolean().optional(),
    relatedDoc: z.string().optional(),
    evidenceReference: z.string().optional(),
    traceReference: z.string().optional(),
    newWorkCandidate: z.boolean().optional(),
    projection: z.enum(["ids", "compact", "full"]).optional(),
    fields: z.array(z.string()).or(z.string()).optional(),
    includeMarkdown: z.boolean().optional(),
    limit: z.number().int().positive().optional(),
    offset: z.number().int().nonnegative().optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA
  },
  search_requirements: {
    query: z.string(),
    target: z.string().optional(),
    status: z.string().optional(),
    type: z.string().optional(),
    scope: z.string().optional(),
    tag: z.string().optional(),
    stability: z.string().optional(),
    priority: z.string().optional(),
    missingEvidence: z.boolean().optional(),
    relatedDoc: z.string().optional(),
    evidenceReference: z.string().optional(),
    traceReference: z.string().optional(),
    newWorkCandidate: z.boolean().optional(),
    limit: z.number().int().positive().optional(),
    offset: z.number().int().nonnegative().optional(),
    // @req FR-CLI-001 AC-2
    match: z.enum(["ranked", "exact"]).optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA
  },
  get_requirement: { id: z.string(), includeMarkdown: z.boolean().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA },
  validate_spec: { strict: z.boolean().optional(), failOnWarning: z.boolean().optional() },
  summarize_target: { target: z.string().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA },
  get_active_target: { includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA },
  // @req IR-MCP-010
  list_targets: { includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA },
  list_completed_work: {
    target: z.string().optional(),
    scope: z.string().optional(),
    since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    limit: z.number().int().positive().optional(),
    offset: z.number().int().nonnegative().optional(),
    order: z.enum(["latest", "file"]).optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA
  },
  diagnose_requirement_id_collisions: { dryRun: z.boolean().optional() },
  plan_requirement_id_collision_repair: {
    duplicateId: z.string(),
    keep: z.object({ filePath: z.string(), headingLine: z.number().int().positive(), blockHash: z.string() }),
    rename: z.object({ filePath: z.string(), headingLine: z.number().int().positive(), blockHash: z.string() }),
    replacementId: z.string().optional(),
    allocationStrategy: z.enum(["next_available"]).optional(),
    referenceEdits: REFERENCE_EDITS_SCHEMA,
    keepReferences: KEEP_REFERENCES_SCHEMA,
    dryRun: z.boolean().optional()
  },
  workflow_workspace_info: { workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  workflow_artifacts_list: {
    path: z.string().optional(),
    runId: z.string().optional(),
    target: z.string().optional(),
    kind: z.string().optional(),
    includeBody: z.boolean().optional(),
    allowAmbiguous: z.boolean().optional(),
    limit: z.number().int().positive().optional(),
    offset: z.number().int().nonnegative().optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA,
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_latest_artifact: {
    path: z.string().optional(),
    runId: z.string().optional(),
    target: z.string().optional(),
    kind: z.string().optional(),
    includeBody: z.boolean().optional(),
    allowAmbiguous: z.boolean().optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA,
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_resolve_artifact: {
    path: z.string().optional(),
    runId: z.string().optional(),
    target: z.string().optional(),
    kind: z.string().optional(),
    includeBody: z.boolean().optional(),
    allowAmbiguous: z.boolean().optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA,
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_pipeline_status: { path: z.string().optional(), runId: z.string().optional(), target: z.string().optional(), includeDeleted: z.boolean().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA, workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  workflow_pipeline_tail: { path: z.string().optional(), runId: z.string().optional(), target: z.string().optional(), includeDeleted: z.boolean().optional(), limit: z.number().int().positive().optional(), offset: z.number().int().nonnegative().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA, workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  workflow_pipeline_next: { path: z.string().optional(), runId: z.string().optional(), target: z.string().optional(), includeDeleted: z.boolean().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA, workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  workflow_pipeline_compact: { path: z.string().optional(), runId: z.string().optional(), target: z.string().optional(), includeDeleted: z.boolean().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA, workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  workflow_session_status: { path: z.string().optional(), runId: z.string().optional(), target: z.string().optional(), includeBody: z.boolean().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA, workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  workflow_worklog_tail: { path: z.string().optional(), runId: z.string().optional(), target: z.string().optional(), includeDeleted: z.boolean().optional(), limit: z.number().int().positive().optional(), offset: z.number().int().nonnegative().optional(), includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA, workspaceRoot: WORKSPACE_ROOT_SCHEMA },
  get_next_work_order: {
    target: z.string().optional(),
    path: z.string().optional(),
    runId: z.string().optional(),
    includeBody: z.boolean().optional(),
    allowAmbiguous: z.boolean().optional(),
    measure: z.boolean().optional(),
    pipelinePath: z.string().optional(),
    explain: z.boolean().optional(),
    profile: z.enum(["default", "compact", "explain"]).optional(),
    contextProfile: z.enum(["default", "compact"]).optional(),
    includeAllDiagnostics: INCLUDE_ALL_DIAGNOSTICS_SCHEMA
  },
  sync_index: { expectedSha256: z.string().optional(), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  // FR-MCP-056 — scope creation and registration over MCP.
  scaffold_scope: {
    name: z.string(),
    prefix: z.string(),
    apply: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  register_scopes: { apply: z.boolean().optional(), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  // @req IR-MCP-006 — the inputs of the `rename-scope` CLI command.
  rename_scope: RENAME_SCOPE_SCHEMA,
  retarget_requirements: RETARGET_REQUIREMENTS_SCHEMA,
  // @req FR-NODE-243 AC-6
  expire_acceptance_criterion: EXPIRE_ACCEPTANCE_CRITERION_SCHEMA,
  mark_acceptance_criterion_non_test: NON_TEST_MARK_SCHEMA,
  unmark_acceptance_criterion_non_test: NON_TEST_MARK_SCHEMA,
  // @req FR-MCP-072 AC-1 AC-2
  edit_acceptance_criterion: EDIT_ACCEPTANCE_CRITERION_SCHEMA,
  append_acceptance_criterion: APPEND_ACCEPTANCE_CRITERION_SCHEMA,
  // @req FR-MCP-049 AC-3
  add_related_doc: ADD_RELATED_DOC_SCHEMA,
  add_change_note: ADD_CHANGE_NOTE_SCHEMA,
  // @req IR-MCP-014 AC-1 — the override the refusal names, as on the CLI.
  update_status: {
    id: z.string(),
    status: z.string().describe(oneOf(REQUIREMENT_STATUSES)),
    reason: z.string().max(500).optional(),
    confirmDiscardVerified: z.boolean().describe("true to discard a verified, stable, frozen or evidence-backed requirement, as CLI --confirm-discard-verified").optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  update_stability: {
    id: z.string(),
    stability: z.enum(["draft", "evolving", "stable", "frozen", "deprecated"]),
    reason: z.string().max(500).optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  append_section_note: {
    id: z.string(),
    // @req FR-MCP-018 AC-1 — a string, not an enum: the headings and field names are taken too.
    section: z.string().describe(acceptedSectionsText()),
    // No `.max(500)` here. The 500-unit bound applies to `append` only and lives in the mutation
    // core, which is the single place that knows the mode; a second copy of it on this shape
    // rejected a `replace` before the core could allow it, so the core-side fix alone left every
    // MCP caller blocked. @req FR-NODE-202 AC-2
    text: z.string(),
    mode: z.enum(["append", "replace"]).optional(),
    // @req FR-NODE-270 AC-8
    confirmReplace: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  edit_requirement_fields: {
    id: z.string(),
    title: z.string().optional(),
    statement: z.string().optional(),
    priority: z.string().describe(oneOf(PRIORITY_LEVELS)).optional(),
    risk: z.string().describe(oneOf(RISK_LEVELS)).optional(),
    tags: z.array(z.string()).optional(),
    relatedDocs: z.array(z.string()).optional(),
    verificationMethod: z.string().optional(),
    githubIssue: z.string().optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  replace_acceptance_criteria: {
    id: z.string(),
    items: z.array(z.object({ text: z.string(), checked: z.boolean().optional() })),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  edit_requirement_table_rows: {
    id: z.string(),
    section: z.enum(["verification_evidence", "trace_links", "change_notes"]),
    // @req FR-NODE-093 AC-9 — passthrough, so a key beside values reaches the core refusal instead of being stripped.
    operations: z.array(z.object({ kind: z.enum(["update", "delete"]), rowId: z.string().optional(), rowIndex: z.number().int().nonnegative().optional(), values: z.record(z.string(), z.string()).optional() }).passthrough()),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  check_acceptance_criteria: { id: z.string(), acIds: z.array(z.string()), checked: z.boolean(), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  add_verification_evidence: {
    id: z.string(),
    type: tableCell(),
    // @req FR-NODE-293 AC-7
    reference: tableCell(`a local path relative to the project root, as ${LOCAL_REFERENCE_FORMS}; a test row names the test file and puts the test title after #`),
    covers: tableCell("one criterion such as AC-2, a comma list, or all; no range").optional(),
    notes: tableCell().optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  add_trace_link: { id: z.string(), type: tableCell(), reference: tableCell(), relation: tableCell(), notes: tableCell().optional(), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  set_active_target: {
    target: z.string(),
    create: z.boolean().optional(),
    type: z.enum(TARGET_TYPES).optional(),
    description: z.string().optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  set_target_goal: { target: z.string(), goal: z.string().min(1).max(500), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  // @req FR-NODE-276 AC-2 — the core refuses an empty, piped or control-character description with USAGE.
  set_target_description: { target: z.string(), description: z.string(), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  add_completed_work: {
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    summary: tableCell("one line"),
    target: tableCell().optional(),
    scope: tableCell().optional(),
    requirementIds: z.array(z.string()).describe(TABLE_CELL_RULE).optional(),
    reportPaths: z.array(reportPathSchema).optional(),
    allowIncomplete: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  add_requirement: {
    // @req FR-MCP-075 AC-2 — the values each closed argument takes, read from its guard's constant.
    type: z.string().describe(oneOf(REQUIREMENT_TYPES)),
    scope: z.string(),
    target: z.string().optional(),
    // @req FR-NODE-312 AC-1 — a free id the caller chose; omitted, the next id of the series.
    requirementId: z.string().describe(`a free Requirement ID to use instead of the next one, such as an id parallel worktrees reserved; checked against this checkout's SRS documents only. ${REQUIREMENT_ID_OPTION_NOTE}`).optional(),
    // @req FR-NODE-353 AC-6
    acceptMentions: z.array(z.string()).describe(`with requirementId only: ${ACCEPT_MENTIONS_OPTION_NOTE}`).optional(),
    title: z.string(),
    requirement: z.string(),
    statement: z.string().optional(),
    acceptanceCriteria: z.array(z.string()),
    checkedAcceptanceCriteria: z.array(z.string()).optional(),
    status: z.string().describe(oneOf(REQUIREMENT_STATUSES)).optional(),
    priority: z.string().describe(oneOf(PRIORITY_LEVELS)).optional(),
    tags: z.array(z.string()).optional(),
    risk: z.string().describe(oneOf(RISK_LEVELS)).optional(),
    stability: z.string().describe(oneOf(STABILITY_LEVELS)).optional(),
    verificationMethod: z.string().optional(),
    githubIssue: z.string().optional(),
    relatedDocs: z.array(z.string()).optional(),
    rationale: z.string().optional(),
    implementationNotes: z.string().optional(),
    research: z.string().optional(),
    // @req FR-NODE-305 AC-1 AC-3 AC-5 — the rows of add_change_note, or the older three-cell string; items
    // are unknown, and one bare row object is admitted, so a malformed value reaches the normalizer,
    // which names changeNotes and both forms instead of a bare schema error.
    changeNotes: z.union([z.string(), z.array(z.unknown()), z.record(z.string(), z.unknown())]).describe(CHANGE_NOTES_FORMS).optional(),
    evidence: z.array(z.record(z.string(), z.unknown())).optional(),
    trace: z.array(z.record(z.string(), z.unknown())).optional(),
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  init_project: {
    target: z.string().optional(),
    scope: z.string().optional(),
    force: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  workflow_pipeline_emit: {
    runId: z.string(),
    path: z.string().optional(),
    event: z.record(z.string(), z.unknown()),
    owner: z.string().optional(),
    reqId: z.string().optional(),
    reason: z.string().optional(),
    expectedSha256: z.string().optional(),
    idempotencyKey: z.string().optional(),
    dryRun: z.boolean().optional(),
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_worklog_emit: {
    runId: z.string(),
    path: z.string().optional(),
    event: z.record(z.string(), z.unknown()),
    owner: z.string().optional(),
    taskId: z.string().optional(),
    reqId: z.string().optional(),
    reason: z.string().optional(),
    expectedSha256: z.string().optional(),
    idempotencyKey: z.string().optional(),
    dryRun: z.boolean().optional(),
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_repair_record: {
    runId: z.string(),
    path: z.string().optional(),
    event: z.record(z.string(), z.unknown()),
    owner: z.string().optional(),
    taskId: z.string().optional(),
    reqId: z.string().optional(),
    reason: z.string().optional(),
    expectedSha256: z.string().optional(),
    idempotencyKey: z.string().optional(),
    dryRun: z.boolean().optional(),
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_record_reclassification: {
    runId: z.string().refine((value) => value.trim().length > 0, { message: "runId must not be blank" }),
    path: z.string().refine((value) => value.trim().length > 0, { message: "path must not be blank" }).optional(),
    recordType: z.enum(["pipeline", "worklog"]),
    line: z.number().int().positive(),
    byteOffset: z.number().int().nonnegative(),
    rawSha256: z.string().regex(/^[a-f0-9]{64}$/i),
    eventKey: z.string().min(1),
    targetRunId: z.string().min(1),
    preimagePrefixSha256: z.string().regex(/^[a-f0-9]{64}$/i),
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/i),
    owner: z.string().refine((value) => value.trim().length > 0, { message: "owner must not be blank" }),
    reason: z.string().refine((value) => value.trim().length > 0, { message: "reason must not be blank" }),
    taskId: z.string().min(1).optional(),
    reqId: z.string().min(1).optional(),
    idempotencyKey: z.string().min(1).optional(),
    repairToken: z.string().min(1).optional(),
    dryRun: z.boolean(),
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  workflow_logical_delete: {
    runId: z.string(),
    path: z.string().optional(),
    recordType: z.string(),
    recordId: z.string(),
    owner: z.string().optional(),
    taskId: z.string().optional(),
    reqId: z.string().optional(),
    reason: z.string(),
    expectedSha256: z.string().optional(),
    idempotencyKey: z.string().optional(),
    dryRun: z.boolean().optional(),
    workspaceRoot: WORKSPACE_ROOT_SCHEMA
  },
  apply_requirement_id_collision_repair: {
    duplicateId: z.string(),
    keep: z.object({ filePath: z.string(), headingLine: z.number().int().positive(), blockHash: z.string() }),
    rename: z.object({ filePath: z.string(), headingLine: z.number().int().positive(), blockHash: z.string() }),
    replacementId: z.string().optional(),
    allocationStrategy: z.enum(["next_available"]).optional(),
    referenceEdits: REFERENCE_EDITS_SCHEMA,
    keepReferences: KEEP_REFERENCES_SCHEMA,
    dryRun: z.boolean().optional(),
    ignoreLock: z.boolean().optional()
  },
  // FR-MCP-040 — step-scoped validation read tool.
  validate_step: { step: z.string() },
  // FR-MCP-041 — compatibility-check mutation tools and edge read tools.
  add_compatibility_check: { aReqId: z.string(), bReqId: z.string(), dryRun: z.boolean().optional() },
  refresh_compatibility_check: { aReqId: z.string(), bReqId: z.string(), dryRun: z.boolean().optional() },
  revoke_compatibility_check: { aReqId: z.string(), bReqId: z.string(), dryRun: z.boolean().optional() },
  list_dirty_edges: { target: z.string().optional() },
  list_compat_edges: { target: z.string().optional() },
  // FR-MCP-023 — statement and acceptance-criteria gap mutation tools.
  // FR-MCP-042 — step-state tools (claim/update are mutations, list_steps is read-only).
  claim_step: {
    step: z.string(),
    touchesScope: z.string(),
    touchesReq: z.array(z.string()),
    force: z.boolean().optional(),
    supersede: z.string().optional(),
    dryRun: z.boolean().optional()
  },
  update_step_state: { step: z.string(), status: z.string().describe(oneOf(STEP_STATE_STATUSES)).optional(), dependsOn: z.string().optional(), acknowledged: z.boolean().optional(), dryRun: z.boolean().optional() },
  list_steps: { step: z.string().optional(), target: z.string().optional() },
  // FR-MCP-053 — step SRS synthesis mutation tool (forwards to the FR-NODE-041/073 core engine).
  synthesize_step_srs: { task: z.string(), dryRun: z.boolean().optional() },
  // FR-NODE-080/FR-NODE-081 — SDS stub scaffold and lifecycle-status mutation tools.
  // `sds` is read by the handler (FR-NODE-080 AC-5); undeclared, the protocol dropped it and a
  // mutation tool now refuses it (FR-NODE-281 AC-7).
  scaffold_step: { task: z.string(), target: z.string().optional(), sds: z.boolean().optional(), dryRun: z.boolean().optional() },
  set_sds_status: { task: z.string(), status: z.string().describe(oneOf(SDS_STATUS_ORDER)), dryRun: z.boolean().optional() },
  // FR-MCP-052 — work-mode tools (get_work_mode is read-only; set_work_mode is a workspace mutation).
  get_work_mode: {},
  set_work_mode: { mode: z.string().describe(oneOf(WORK_MODES)), activeTask: z.string().optional(), dryRun: z.boolean().optional() },
  // @req IR-CLI-121 AC-6 — the code-comment setting, written only when the user asks.
  set_code_comments: { value: z.string().describe(oneOf(CODE_COMMENT_MODES)), dryRun: z.boolean().optional() },
  // @req IR-CLI-131 AC-5 — the size gate switch and the code line limit, written only when the user asks.
  set_code_size: { gate: z.string().describe(oneOf(SIZE_GATE_MODES)).optional(), limit: z.number().describe("a positive integer").optional(), dryRun: z.boolean().optional() },
  // @req IR-CLI-130 AC-6 — the code-size check of the changed production source files.
  check_code_size: {
    base: z.string().describe("the commit to compare with; HEAD when omitted").optional(),
    head: z.string().describe("judge this commit instead of the working tree").optional(),
    staged: z.boolean().describe("judge the index instead of the working tree").optional()
  },
  // FR-MCP-054 — read-only synthesis-presence gate probe (mirrors `speckiwi vibe-gate check`).
  check_vibe_gate: {},
  // FR-MCP-065 — one lite SDS file's diagnostics and summary (mirrors `speckiwi sds check`).
  check_sds: { path: z.string().describe("SDS file relative to the workspace root, e.g. docs/sds/<sds-id>.sds.md") },
  // FR-MCP-066 — the test-citation coverage of a requirement scope (mirrors `speckiwi coverage --tests`).
  check_test_sufficiency: {
    target: z.string().optional(),
    ids: z.array(z.string()).optional(),
    sds: z.string().optional(),
    testGlob: z.array(z.string()).optional()
  },
  // FR-NODE-274 — the verdict of a review run's latest round (mirrors `speckiwi review-round check`).
  check_review_round: { runId: z.string().describe("the kiwi-review-fix-loop run whose .kiwi/sessions/<runId>/state.json is read") },
  // FR-MCP-043 — supersede and promote mutation tools.
  supersede_requirement: {
    oldId: z.string(),
    scope: z.string(),
    target: z.string(),
    title: z.string(),
    statement: z.string(),
    acceptanceCriteria: z.array(z.string()),
    // FR-NODE-176 — the successor's type decides its ID prefix; optional so an existing caller that
    // sends none keeps minting the `functional` successor it always did.
    type: z.string().describe(oneOf(REQUIREMENT_TYPES)).optional(),
    successorId: z.string().optional(),
    reason: z.string().optional(),
    dryRun: z.boolean().optional()
  },
  // FR-NODE-240 / FR-NODE-241 / FR-NODE-242 — the PRD tools own their input schemas (prd-tools.ts).
  ...PRD_TOOL_SCHEMAS,
  // IR-MCP-009 — the roadmap tools, their schemas derived from the CLI binding table (roadmap-tools.ts).
  ...ROADMAP_TOOL_SCHEMAS,
  promote_step_requirement: { id: z.string(), fromStep: z.string(), toScope: z.string(), dryRun: z.boolean().optional(), ignoreLock: z.boolean().optional() },
  ...orchestrateToolSchemas()
});

/**
 * The two keys the registration gate in `adapter.ts` decides by.
 *
 * Neither is a tool argument — no handler reads either — so neither appears in any tool's declared
 * shape, and a zod object deletes what its shape does not declare. That deletion is what made the
 * gate unreachable over the protocol: it tests `"workspaceRoot" in input`, and the SDK had already
 * removed the key by the time the wrapper ran. @req FR-MCP-063
 */
const GATE_PATH_KEYS: ReadonlySet<string> = new Set(["root", "workspaceRoot"]);

/**
 * The schema the SDK validates one tool's arguments with.
 *
 * The catchall is the whole difference: `toolSchemas[name]` handed over as a raw shape becomes a
 * stripping object, and with the catchall the gate's keys survive to the gate instead. What the
 * catchall additionally lets through is dropped again by {@link narrowToDeclaredAndGateKeys}, so a
 * handler is handed exactly what it was handed before plus the two keys the gate judges.
 * @req FR-MCP-063 AC-5
 */
export function sdkToolInputSchema(name: string): z.ZodTypeAny {
  return z.object(toolSchemas[name] ?? {}).catchall(z.unknown());
}

/**
 * Whether one tool's shape declares this argument.
 *
 * `hasOwnProperty.call`, not `key in declared`: a shape is an ordinary object literal, so `in` walks
 * `Object.prototype` and answers true for each of the eleven data properties it carries —
 * `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`, `constructor`,
 * `hasOwnProperty`, `isPrototypeOf`, `propertyIsEnumerable`, `toLocaleString`, `toString` and
 * `valueOf`. All eleven would then pass the narrow and reach the handler — a widening this seam
 * introduces and the old wiring did not have, because the stripping object deleted them. Measured:
 * with `in`, `list_requirements` was handed `["limit","toString","constructor","hasOwnProperty"]`
 * where the old wiring handed `["limit"]`.
 * `route.ts` guards the same map lookup the same way for the same reason, as do eight other sites.
 * @req FR-MCP-063 AC-3
 */
function declaresArgument(declared: Record<string, z.ZodTypeAny>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(declared, key);
}

/**
 * The arguments a call sent that the tool does not declare, in the order sent: what a mutation tool
 * refuses and a read tool names in `undeclared`. The gate's keys are judged by the gate, never here.
 * @req FR-NODE-281 AC-7 AC-8
 */
function undeclaredArguments(name: string, input: Record<string, unknown>): string[] {
  const declared = toolSchemas[name] ?? {};
  return Object.keys(input).filter((key) => !declaresArgument(declared, key) && !GATE_PATH_KEYS.has(key));
}

/** A read tool's answer with the arguments it ignored named; unchanged when it ignored none. @req FR-NODE-281 AC-8 */
function namingIgnoredArguments(answer: unknown, ignored: readonly string[]): unknown {
  if (ignored.length === 0 || answer === null || typeof answer !== "object" || Array.isArray(answer)) return answer;
  return { ...(answer as Record<string, unknown>), undeclared: ignored };
}

/**
 * The arguments one tool is handed: what its own shape declares, plus the gate's keys when the
 * caller sent them. @req FR-MCP-063 AC-3
 *
 * A mutation tool is handed everything, because its handler refuses an argument it does not declare
 * instead of losing it here. @req FR-NODE-281 AC-7
 */
function narrowToDeclaredAndGateKeys(name: string, input: Record<string, unknown>): Record<string, unknown> {
  if (!isReadOnlyTool(name)) return input;
  const declared = toolSchemas[name] ?? {};
  const narrowed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (declaresArgument(declared, key) || GATE_PATH_KEYS.has(key)) narrowed[key] = value;
  }
  return narrowed;
}

const ORCHESTRATE_READ_TOOLS: readonly string[] = ORCHESTRATE_TOOL_BINDINGS
  .filter((binding) => binding.kind === "read")
  .map((binding) => binding.tool);

/** @req IR-MCP-009 AC-2 — the roadmap readers, read off the binding table like the orchestrate ones. */
const ROADMAP_READ_TOOLS: readonly string[] = ROADMAP_BINDINGS.filter((binding) => binding.kind === "read").map((binding) => binding.tool);

export function isReadOnlyTool(name: string): boolean {
  if (ORCHESTRATE_READ_TOOLS.includes(name) || ROADMAP_READ_TOOLS.includes(name)) return true;
  return [
    "list_requirements",
    "mcp_workspace_info",
    "search_requirements",
    "get_requirement",
    "validate_spec",
    "summarize_target",
    "get_active_target",
    "list_targets",
    "list_completed_work",
    "diagnose_requirement_id_collisions",
    "plan_requirement_id_collision_repair",
    "workflow_workspace_info",
    "workflow_artifacts_list",
    "workflow_latest_artifact",
    "workflow_resolve_artifact",
    "workflow_pipeline_status",
    "workflow_pipeline_tail",
    "workflow_pipeline_next",
    "workflow_pipeline_compact",
    "workflow_session_status",
    "workflow_worklog_tail",
    "get_next_work_order",
    "validate_step",
    "list_dirty_edges",
    "list_compat_edges",
    "list_steps",
    "get_work_mode",
    "check_vibe_gate",
    "check_sds",
    "check_test_sufficiency",
    "check_review_round",
    "check_code_size",
    "check_prd",
    "list_prd_items",
    "get_prd_item",
    "search_prd_items",
    "check_prd_coverage"
  ].includes(name);
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * The internal search seam. @req FR-MCP-067 AC-2 — tests pass a temporary home and ceiling so the
 * real home and anything above the temporary tree are never reached; production passes the user's
 * home and the filesystem root. Not a startup surface: neither `startMcpServer` nor
 * `McpServerOptions` takes it (REL-MCP-005 AC-4).
 */
export interface McpStartupSearchBounds {
  home: string;
  ceiling: string;
}

/** Bound to the directory that holds the SRS index, or unbound with the directory that was checked. */
export type McpStartupDecision = { bound: true; root: string } | { bound: false; checkedCwd: string; initHint: boolean };

/**
 * @req IR-CLI-045 AC-5 AC-6 @req REL-MCP-002 AC-2 @req FR-MCP-067 — searches upward from `start` for
 * docs/spec/00.index.md, stopping at the home directory (never adopting an index there) and at the
 * ceiling. No index means unbound; nothing is created. While searching it notes whether `start` is
 * inside a git work tree, which is the only condition under which the refusal may suggest init.
 */
export async function decideMcpStartupFrom(start: string, bounds: McpStartupSearchBounds): Promise<McpStartupDecision> {
  const home = await realOrResolved(bounds.home);
  const ceiling = await realOrResolved(bounds.ceiling);
  const checkedCwd = await realOrResolved(start);
  let current = checkedCwd;
  let insideGitWorkTree = false;
  while (current !== home) {
    if (await exists(path.join(current, "docs", "spec", "00.index.md"))) return { bound: true, root: current };
    insideGitWorkTree ||= await exists(path.join(current, ".git"));
    const parent = path.dirname(current);
    if (current === ceiling || parent === current) break;
    current = parent;
  }
  return { bound: false, checkedCwd, initHint: insideGitWorkTree && checkedCwd !== home };
}

/** The production startup decision: from the process working directory, bounded by home and the filesystem root. */
export async function resolveMcpStartupRoot(): Promise<McpStartupDecision> {
  const cwd = process.cwd();
  return decideMcpStartupFrom(cwd, { home: os.homedir(), ceiling: path.parse(path.resolve(cwd)).root });
}

/**
 * Builds the SDK server the stdio entry point connects, with every tool and resource registered.
 *
 * Split out of {@link startMcpServer} so the registered surface can be listed over the protocol
 * without spawning a process: what `tools/list` returns is decided here, and a check that reads the
 * registry instead would not notice this loop dropping a field. @req FR-MCP-060
 *
 * Each tool's description is projected from the `ToolSpec` registry, and a registered name the
 * registry does not describe throws rather than registering undescribed — an agent choosing between
 * two tools reads the description, and a missing one is invisible until the wrong one is called.
 *
 * `title` is deliberately not passed: the MCP specification uses `name` for display when `title` is
 * absent, which the SDK's own `getDisplayName` implements, so a title equal to the name is a hundred
 * repetitions of a value the client already holds.
 */
export function createSdkServer(local: McpServerHandle): McpServer {
  const sdk = new McpServer(MCP_SERVER_METADATA);
  const descriptions = renderToolDescriptions();
  for (const [name, handler] of Object.entries(local.tools).filter(([name]) => !name.startsWith("resource:"))) {
    const description = descriptions[name];
    if (description === undefined || description.trim().length === 0) {
      throw new Error(`MCP tool '${name}' is not described by the ToolSpec registry, so it cannot be registered`);
    }
    sdk.registerTool(name, {
      description,
      inputSchema: sdkToolInputSchema(name),
      annotations: { readOnlyHint: isReadOnlyTool(name) }
    }, async (input) => {
      const args = input as Record<string, unknown>;
      const answer = await handler(narrowToDeclaredAndGateKeys(name, args));
      const ignored = isReadOnlyTool(name) ? undeclaredArguments(name, args) : [];
      return { content: [{ type: "text", text: JSON.stringify(namingIgnoredArguments(answer, ignored)) }] };
    });
  }
  registerSdkResources(sdk, local);
  return sdk;
}

export async function startMcpServer(options: McpServerOptions = {}): Promise<void> {
  if (options.transport && options.transport !== "stdio") {
    throw new Error(`Unsupported MCP transport: ${String(options.transport)}`);
  }
  // @req FR-MCP-067 — startup never initialises; a server that finds no SRS is unbound.
  const decision = await resolveMcpStartupRoot();
  const local = decision.bound
    ? createMcpServer({ root: decision.root, rootSource: "server-cwd-discovery" })
    : createMcpServer({ unbound: { checkedCwd: decision.checkedCwd, initHint: decision.initHint } });
  const sdk = createSdkServer(local);
  await sdk.connect(new StdioServerTransport());
}

function registerSdkResources(sdk: McpServer, local: McpServerHandle): void {
  sdk.registerResource("speckiwi-index", "speckiwi://index", { title: "SpecKiwi SRS Index", mimeType: "application/json" }, async (uri) => {
    const value = await local.tools["resource:speckiwi://index"]?.({});
    return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
  });
  sdk.registerResource("speckiwi-active-target", "speckiwi://active-target", { title: "SpecKiwi Active Target", mimeType: "application/json" }, async (uri) => {
    const value = await local.tools["resource:speckiwi://active-target"]?.({});
    return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
  });
  sdk.registerResource("speckiwi-completed-work", "speckiwi://completed-work", { title: "SpecKiwi Completed Work", mimeType: "application/json" }, async (uri) => {
    const value = await local.tools["resource:speckiwi://completed-work"]?.({});
    return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
  });
  sdk.registerResource(
    "speckiwi-completed-work-target",
    new ResourceTemplate("speckiwi://completed-work/{target}", { list: undefined }),
    { title: "SpecKiwi Completed Work by Target", mimeType: "application/json" },
    async (uri, variables) => {
      const value = await local.tools["resource:speckiwi://completed-work/{target}"]?.({ target: variables.target });
      return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
    }
  );
  sdk.registerResource(
    "speckiwi-requirements",
    new ResourceTemplate("speckiwi://requirements/{id}", { list: undefined }),
    { title: "SpecKiwi Requirement", mimeType: "application/json" },
    async (uri, variables) => {
      const value = await local.tools["resource:speckiwi://requirements/{id}"]?.({ id: variables.id });
      return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
    }
  );
  sdk.registerResource(
    "speckiwi-targets",
    new ResourceTemplate("speckiwi://targets/{target}", { list: undefined }),
    { title: "SpecKiwi Target Summary", mimeType: "application/json" },
    async (uri, variables) => {
      const value = await local.tools["resource:speckiwi://targets/{target}"]?.({ target: variables.target });
      return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
    }
  );
  sdk.registerResource(
    "speckiwi-scopes",
    new ResourceTemplate("speckiwi://scopes/{scope}", { list: undefined }),
    { title: "SpecKiwi Scope Requirements", mimeType: "application/json" },
    async (uri, variables) => {
      const value = await local.tools["resource:speckiwi://scopes/{scope}"]?.({ scope: variables.scope });
      return { contents: [{ uri: uri.href, text: JSON.stringify(value), mimeType: "application/json" }] };
    }
  );
}
