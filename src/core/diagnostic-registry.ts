import {
  PRIORITY_LEVELS,
  REQUIREMENT_STATUSES,
  RISK_LEVELS,
  STABILITY_LEVELS,
  type DiagnosticDefinition
} from "./types.js";
import { LOCAL_REFERENCE_FORMS } from "./parser/file-references.js";

// @req FR-PARSE-038 — the remediation names the values a field may take, and an agent follows it
// literally. Deriving the list from the constant that defines the field keeps the two from drifting.
// Three had already drifted: SRS-E006 offered P0..P3, which the parser has never accepted; SRS-E005
// offered draft, which is a Stability value, so following it re-raised the same diagnostic; SRS-E007
// omitted a level that live requirements use, so following it downgraded them in silence.
export const ENUM_REMEDIATION_LEVELS = {
  "SRS-E005": REQUIREMENT_STATUSES,
  "SRS-E006": PRIORITY_LEVELS,
  "SRS-E007": RISK_LEVELS,
  "SRS-E011": STABILITY_LEVELS
} as const satisfies Record<string, readonly string[]>;

type EnumRemediationCode = keyof typeof ENUM_REMEDIATION_LEVELS;

const ENUM_REMEDIATION_LABELS: Record<EnumRemediationCode, string> = {
  "SRS-E005": "Status",
  "SRS-E006": "Priority",
  "SRS-E007": "Risk",
  "SRS-E011": "Stability"
};

/**
 * Renders the remediation for a field whose value set is defined by a constant. Exported so a test
 * can render the same label against a different level set: without that, an assertion can only
 * compare the shipped string to itself and a hand-written list passes as a derived one.
 */
export function renderEnumRemediation(label: string, levels: readonly string[]): string {
  return `Set ${label} to a supported value (${levels.join(", ")}).`;
}

// Compatibility-only levels stay out: they are accepted on read but must never be offered as a fix.
function enumRemediation(code: EnumRemediationCode): string {
  return renderEnumRemediation(ENUM_REMEDIATION_LABELS[code], ENUM_REMEDIATION_LEVELS[code]);
}

export const DIAGNOSTIC_DEFINITIONS: DiagnosticDefinition[] = [
  {
    code: "SRS-E001",
    severity: "error",
    title: "Malformed requirement heading",
    messageTemplate: "Malformed requirement heading",
    sourceRule: "FR-PARSE-002",
    since: "v1.0.0",
    remediation:
      "Rewrite the requirement heading to match `### <ID> — <Title>` with the ID, an em dash, and a title."
  },
  {
    code: "SRS-E002",
    severity: "error",
    title: "Duplicate requirement ID",
    messageTemplate: "Duplicate requirement ID: {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation:
      "Resolve the duplicate with `speckiwi repair requirement-id-collisions` so each Requirement ID is unique."
  },
  {
    code: "SRS-E003",
    severity: "error",
    title: "Required metadata field missing",
    messageTemplate: "Missing required metadata field: {field}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Add the missing metadata field to the requirement's metadata table."
  },
  {
    code: "SRS-E004",
    severity: "error",
    title: "Type does not match requirement ID prefix",
    messageTemplate: "Type does not match ID prefix for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Align the Type metadata value with the Requirement ID prefix, or correct the ID prefix."
  },
  {
    code: "SRS-E005",
    severity: "error",
    title: "Invalid requirement status",
    messageTemplate: "Invalid status for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: enumRemediation("SRS-E005")
  },
  {
    code: "SRS-E006",
    severity: "error",
    title: "Invalid requirement priority",
    messageTemplate: "Invalid priority for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: enumRemediation("SRS-E006")
  },
  {
    code: "SRS-E007",
    severity: "error",
    title: "Invalid requirement risk",
    messageTemplate: "Invalid risk for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: enumRemediation("SRS-E007")
  },
  {
    code: "SRS-E008",
    severity: "error",
    title: "Acceptance Criteria section missing",
    messageTemplate: "Acceptance Criteria missing for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Add an Acceptance Criteria section with at least one checkable criterion to the requirement."
  },
  {
    code: "SRS-E010",
    severity: "error",
    title: "Verified requirement lacks checked AC or evidence",
    messageTemplate: "Verified requirement lacks checked AC or evidence: {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Add checked acceptance criteria and verification evidence before marking the requirement verified."
  },
  {
    code: "SRS-E011",
    severity: "error",
    title: "Invalid requirement stability",
    messageTemplate: "Invalid stability for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: enumRemediation("SRS-E011")
  },
  {
    code: "SRS-E012",
    severity: "error",
    title: "Trace requirement reference missing",
    messageTemplate: "Trace target does not exist: {reference}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Point the trace link at an existing Requirement ID, or remove the dangling reference."
  },
  {
    code: "SRS-E013",
    severity: "error",
    title: "Target Map table missing",
    messageTemplate: "Target Map table is missing",
    sourceRule: "FR-PARSE-010",
    since: "v1.0.0",
    remediation: "Add the Target Map table to 00.index.md so targets can be resolved."
  },
  {
    code: "SRS-E014",
    severity: "error",
    title: "Scope Map table missing",
    messageTemplate: "Scope Map table is missing",
    sourceRule: "FR-PARSE-010",
    since: "v1.0.0",
    remediation: "Add the Scope Map table to 00.index.md so scope prefixes can be resolved."
  },
  {
    code: "SRS-E015",
    severity: "error",
    title: "Scope prefix is not registered",
    messageTemplate: "Scope prefix is not registered: {scope}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Register the scope prefix in the Scope Map, or fix the Requirement ID to use a registered prefix."
  },
  {
    code: "SRS-E016",
    severity: "error",
    title: "Scope document is missing",
    messageTemplate: "Scope document is missing for {scope}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Create the scope SRS document referenced by the Scope Map, or correct its path."
  },
  {
    code: "SRS-E017",
    severity: "error",
    title: "Active Target is not registered",
    messageTemplate: "Active Target is not registered: {target}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Register the Active Target in the Target Map, or set the Active Target to a registered target."
  },
  {
    code: "SRS-E018",
    severity: "error",
    title: "Duplicate requirement section",
    messageTemplate: "Duplicate requirement section: {section}",
    sourceRule: "FR-PARSE-012",
    since: "v1.2.0",
    remediation: "Merge or remove the duplicated section so each requirement section appears once."
  },
  {
    code: "SRS-E019",
    severity: "error",
    title: "Nested acceptance criterion",
    messageTemplate: "Nested acceptance criterion is not allowed: {criterionId}",
    sourceRule: "FR-PARSE-012",
    since: "v1.2.0",
    remediation: "Flatten the acceptance criterion to a single top-level list item."
  },
  {
    code: "SRS-E020",
    severity: "error",
    title: "Forbidden requirement heading content",
    messageTemplate: "Requirement heading contains forbidden Markdown content: {requirementId}",
    sourceRule: "FR-PARSE-012",
    since: "v1.2.0",
    remediation: "Remove inline Markdown formatting from the requirement heading; keep it plain ID, dash, and title."
  },
  {
    code: "SRS-E021",
    severity: "error",
    title: "Malformed metadata table row",
    messageTemplate: "Metadata table row cell count does not match header count",
    sourceRule: "FR-PARSE-012",
    since: "v1.2.0",
    remediation: "Fix the metadata table so every row has the same number of cells as the header row."
  },
  {
    code: "SRS-E022",
    severity: "error",
    title: "Duplicate Target Map target",
    messageTemplate: "Duplicate Target Map target: {target}",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Remove the duplicate Target Map row so each target appears exactly once."
  },
  {
    code: "SRS-E023",
    severity: "error",
    title: "Duplicate Scope Map prefix",
    messageTemplate: "Duplicate Scope Map prefix: {prefix}",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Remove the duplicate Scope Map row so each scope prefix appears exactly once."
  },
  {
    code: "SRS-E024",
    severity: "error",
    title: "Multiple active targets",
    messageTemplate: "Multiple Target Map rows are marked active",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Mark exactly one Target Map row as active."
  },
  {
    code: "SRS-E025",
    severity: "error",
    title: "Scope document file missing",
    messageTemplate: "Scope document file is missing: {document}",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Create the missing scope document file, or update the Scope Map path to an existing file."
  },
  {
    code: "SRS-E032",
    severity: "error",
    title: "Stale mutation snapshot",
    messageTemplate: "Mutation snapshot is stale for {filePath}",
    sourceRule: "FR-NODE-013",
    since: "v1.2.0",
    remediation: "Re-read the file to refresh the snapshot before retrying the mutation."
  },
  {
    code: "SRS-E033",
    severity: "error",
    title: "Verified draft requirement",
    messageTemplate: "Verified requirement uses draft stability: {requirementId}",
    sourceRule: "FR-PARSE-015",
    since: "v1.3.0",
    remediation: "Promote the requirement's Stability past draft before marking it verified."
  },
  {
    code: "SRS-W001",
    severity: "warning",
    title: "Rationale section missing",
    messageTemplate: "Rationale section missing for {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Add a Rationale section explaining why the requirement exists."
  },
  {
    code: "SRS-W002",
    severity: "warning",
    title: "Target is not registered",
    messageTemplate: "Target is not registered: {target}",
    sourceRule: "FR-PARSE-010",
    since: "v1.0.0",
    remediation: "Register the target in the Target Map, or correct the referenced target name."
  },
  {
    code: "SRS-W003",
    severity: "warning",
    title: "Related Docs local link missing",
    messageTemplate: "Related Docs local link is missing: {reference}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Create the linked local document, or fix the Related Docs link path."
  },
  {
    code: "SRS-W004",
    severity: "warning",
    title: "GitHub Issue URL format invalid",
    messageTemplate: "GitHub Issue URL format is invalid: {url}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Use a well-formed GitHub issue URL (https://github.com/<owner>/<repo>/issues/<n>)."
  },
  {
    code: "SRS-W008",
    severity: "warning",
    title: "High risk requirement lacks Research / Analysis",
    messageTemplate: "High risk requirement lacks Research / Analysis: {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Add a Research or Analysis section for the high-risk requirement."
  },
  {
    code: "SRS-W009",
    severity: "warning",
    title: "Frozen target changed without Change Notes",
    messageTemplate: "Frozen target requirement changed without Change Notes: {requirementId}",
    sourceRule: "FR-PARSE-009",
    since: "v1.0.0",
    remediation: "Add a Change Notes entry documenting the change to the frozen-target requirement."
  },
  {
    code: "SRS-W010",
    severity: "warning",
    title: "Active Target row is not active",
    messageTemplate: "Active Target row is not marked active: {target}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Mark the Active Target's Target Map row as active."
  },
  {
    code: "SRS-W011",
    severity: "warning",
    title: "Completed Work Log date is invalid",
    messageTemplate: "Completed Work Log date is not YYYY-MM-DD: {date}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Format the Completed Work Log date as YYYY-MM-DD."
  },
  {
    code: "SRS-W012",
    severity: "warning",
    title: "Completed Work Log target is not registered",
    messageTemplate: "Completed Work Log target is not registered: {target}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Register the Completed Work Log target in the Target Map, or correct the target name."
  },
  {
    code: "SRS-W013",
    severity: "warning",
    title: "Completed Work Log scope is not registered",
    messageTemplate: "Completed Work Log scope is not registered: {scope}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Register the Completed Work Log scope in the Scope Map, or correct the scope prefix."
  },
  {
    code: "SRS-W014",
    severity: "warning",
    title: "Completed Work Log requirement is missing",
    messageTemplate: "Completed Work Log requirement does not exist: {requirementId}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Reference an existing Requirement ID in the Completed Work Log, or remove the stale row."
  },
  {
    code: "SRS-W015",
    severity: "warning",
    title: "Completed Work Log requirement is not completed",
    messageTemplate: "Completed Work Log requirement is not completed: {requirementId}",
    sourceRule: "FR-PARSE-010",
    since: "v1.1.0",
    remediation: "Advance the requirement to a completed status, or remove it from the Completed Work Log."
  },
  {
    code: "SRS-W016",
    severity: "warning",
    title: "Malformed Verification Evidence table row",
    messageTemplate: "Verification Evidence table row cell count does not match header count",
    sourceRule: "FR-PARSE-012",
    since: "v1.2.0",
    remediation: "Fix the Verification Evidence table so every row matches the header cell count."
  },
  {
    code: "SRS-W017",
    severity: "warning",
    title: "Malformed Trace Links table row",
    messageTemplate: "Trace Links table row cell count does not match header count",
    sourceRule: "FR-PARSE-012",
    since: "v1.2.0",
    remediation: "Fix the Trace Links table so every row matches the header cell count."
  },
  {
    code: "SRS-W018",
    severity: "warning",
    title: "Unregistered scope SRS document",
    messageTemplate: "Scope SRS document is not registered in Scope Map: {document}",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Register the scope SRS document in the Scope Map, or remove the unregistered file."
  },
  {
    code: "SRS-W019",
    severity: "warning",
    title: "Status Summary drift",
    messageTemplate: "Status Summary count drift for {status}",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Regenerate the Status Summary so its counts match the requirement blocks."
  },
  {
    code: "SRS-W020",
    severity: "warning",
    title: "Requirement Type Summary drift",
    messageTemplate: "Requirement Type Summary count drift for {type}",
    sourceRule: "FR-PARSE-014",
    since: "v1.2.0",
    remediation: "Regenerate the Requirement Type Summary so its counts match the requirement blocks."
  },
  {
    code: "SRS-W022",
    severity: "warning",
    title: "Legacy volatile stability",
    messageTemplate: "Legacy volatile stability should be migrated: {requirementId}",
    sourceRule: "FR-PARSE-015",
    since: "v1.3.0",
    remediation: "Migrate the legacy volatile stability value to a supported stability level."
  },
  {
    code: "SRS-W023",
    severity: "warning",
    title: "Draft requirement in active or released target",
    messageTemplate: "Draft requirement is not ready as an implementation contract: {requirementId}",
    sourceRule: "FR-PARSE-015",
    since: "v1.3.0",
    remediation: "Promote the requirement past draft stability before treating it as an implementation contract."
  },
  {
    code: "SRS-W024",
    severity: "warning",
    title: "Malformed Completed Work Log report path",
    messageTemplate: "Completed Work Log report path is malformed: {path}",
    sourceRule: "FR-PARSE-016",
    since: "v2.1.1",
    remediation: "Fix the Completed Work Log report path to a well-formed workspace-relative path."
  },
  {
    code: "SRS-W025",
    severity: "warning",
    title: "Completed Work Log duplicate across index and history",
    messageTemplate: "Completed Work Log row is duplicated across the index and history file: {row}",
    sourceRule: "FR-PARSE-030",
    since: "v2.3.0",
    remediation: "Keep the Completed Work Log row in a single source and remove the duplicate."
  },
  {
    code: "SRS-W040",
    severity: "warning",
    title: "Target Goal block conflict between index and appendix",
    messageTemplate: "Target Goal block for '{target}' defined in both 00.index.md and 90.appendix.md; appendix value wins",
    sourceRule: "FR-PARSE-018",
    since: "v2.2.2",
    remediation: "Define the Target Goal block in a single file to remove the index/appendix conflict."
  },
  {
    code: "SRS-W041",
    severity: "warning",
    title: "Completed Work Log duplicate source",
    messageTemplate: "Completed Work Log rows exist in both 00.index.md and 05.completed-work.md",
    sourceRule: "FR-PARSE-021",
    since: "v2.3.0",
    remediation: "Consolidate Completed Work Log rows into a single source file."
  },
  {
    code: "SRS-E050",
    severity: "error",
    title: "Workflow artifact path escapes workspace",
    messageTemplate: "Workflow artifact path is outside the project root: {path}",
    sourceRule: "FR-NODE-020",
    since: "v2.3.0",
    remediation: "Move the workflow artifact inside the project root and use a workspace-relative path."
  },
  {
    code: "SRS-E051",
    severity: "error",
    title: "Ambiguous workflow artifact",
    messageTemplate: "Workflow artifact resolution is ambiguous",
    sourceRule: "FR-NODE-020",
    since: "v2.3.0",
    remediation: "Remove duplicate workflow artifacts so a single artifact resolves unambiguously."
  },
  {
    code: "SRS-W050",
    severity: "warning",
    title: "Workflow artifact parse warning",
    messageTemplate: "Workflow artifact parse warning: {path}",
    sourceRule: "FR-NODE-020",
    since: "v2.3.0",
    remediation: "Fix the workflow artifact so it parses cleanly, then re-run validation."
  },
  {
    code: "SRS-W051",
    severity: "warning",
    title: "Workflow artifact companion missing",
    messageTemplate: "Workflow artifact companion is missing: {path}",
    sourceRule: "FR-NODE-020",
    since: "v2.3.0",
    remediation: "Create the missing companion workflow artifact, or remove the reference to it."
  },
  {
    code: "SRS-W052",
    severity: "warning",
    title: "Invalid workflow JSONL line",
    messageTemplate: "Invalid workflow JSONL line",
    sourceRule: "FR-NODE-021",
    since: "v2.3.0",
    remediation: "Fix the malformed JSONL line so it is a single valid JSON object."
  },
  {
    code: "SRS-W053",
    severity: "warning",
    title: "Duplicate workflow JSONL event key",
    messageTemplate: "Duplicate workflow JSONL event key",
    sourceRule: "FR-NODE-021",
    since: "v2.3.0",
    remediation: "Remove the duplicate JSONL event so each event key is unique."
  },
  {
    code: "SRS-W054",
    severity: "warning",
    title: "Invalid workflow JSONL correction chain",
    messageTemplate: "Invalid workflow JSONL correction chain",
    sourceRule: "FR-NODE-021",
    since: "v2.3.0",
    remediation: "Repair the correction chain so each correction references a valid prior event."
  },
  {
    code: "SRS-W055",
    severity: "warning",
    title: "Unsupported workflow JSONL schema version",
    messageTemplate: "Unsupported workflow JSONL schema version",
    sourceRule: "FR-NODE-021",
    since: "v2.3.0",
    remediation: "Migrate the JSONL file to a supported schema version."
  },
  {
    code: "SRS-W056",
    severity: "warning",
    title: "Workflow JSONL missing trailing LF",
    messageTemplate: "Workflow JSONL file is missing trailing LF",
    sourceRule: "FR-NODE-021",
    since: "v2.3.0",
    remediation: "Add a trailing LF newline to the end of the JSONL file."
  },
  {
    code: "SRS-W057",
    severity: "warning",
    title: "Workflow task dependency issue",
    messageTemplate: "Workflow task dependency issue",
    sourceRule: "IR-CLI-031",
    since: "v2.3.0",
    remediation: "Resolve the task dependency conflict or missing dependency in the workflow plan."
  },
  {
    code: "SRS-W058",
    severity: "warning",
    title: "Workflow PM and coder state conflict",
    messageTemplate: "Workflow PM and coder state conflict",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Reconcile the PM and coder state files so their task states agree."
  },
  {
    code: "SRS-W059",
    severity: "warning",
    title: "Workflow artifact hash is stale",
    messageTemplate: "Workflow artifact hash is stale",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Recompute and update the workflow artifact hash to match the current content."
  },
  {
    code: "SRS-W060",
    severity: "warning",
    title: "Workflow plan checkbox drift",
    messageTemplate: "Workflow plan checkbox drift",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Sync the plan checkboxes with the recorded task state."
  },
  {
    code: "SRS-W061",
    severity: "warning",
    title: "Workflow legacy trace field",
    messageTemplate: "Workflow legacy trace field",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Migrate the legacy trace field to the current workflow trace format."
  },
  {
    code: "SRS-W062",
    severity: "warning",
    title: "Workflow stale lock",
    messageTemplate: "Workflow stale lock",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Remove the stale workflow lock after confirming no writer is active."
  },
  {
    code: "SRS-W063",
    severity: "warning",
    title: "Workflow worklog audit mismatch",
    messageTemplate: "Workflow worklog audit mismatch",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Reconcile the worklog with the audit trail to resolve the mismatch."
  },
  {
    code: "SRS-W064",
    severity: "warning",
    title: "Workflow task missing req_ids",
    messageTemplate: "Workflow task missing req_ids",
    sourceRule: "REL-NODE-003",
    since: "v2.3.0",
    remediation: "Add the covering Requirement IDs to the workflow task."
  },
  {
    code: "SRS-E065",
    severity: "error",
    title: "SRS mutation lock active",
    messageTemplate: "SRS mutation lock is active",
    sourceRule: "REL-NODE-005",
    since: "v2.3.0",
    remediation: "Wait for the active SRS mutation to finish, or clear the stale lock before retrying."
  },
  {
    code: "SRS-E070",
    severity: "error",
    title: "Workflow mutation owner denied",
    messageTemplate: "Workflow mutation owner is not allowed",
    sourceRule: "FR-NODE-030",
    since: "v2.3.0",
    remediation: "Perform the mutation as an authorized owner for this workflow artifact."
  },
  {
    code: "SRS-E071",
    severity: "error",
    title: "Invalid workflow mutation request",
    messageTemplate: "Invalid workflow mutation request",
    sourceRule: "FR-NODE-030",
    since: "v2.3.0",
    remediation: "Correct the workflow mutation request payload to match the required schema."
  },
  {
    code: "SRS-E072",
    severity: "error",
    title: "Workflow mutation idempotency mismatch",
    messageTemplate: "Workflow mutation idempotency key is incompatible",
    sourceRule: "FR-NODE-028",
    since: "v2.3.0",
    remediation: "Use a fresh idempotency key, or reuse the original request payload for the existing key."
  },
  {
    code: "SRS-E073",
    severity: "error",
    title: "Workflow logical-delete denied",
    messageTemplate: "Workflow logical-delete request is not permitted",
    sourceRule: "FR-NODE-031",
    since: "v2.3.0",
    remediation: "Use an allowed status transition instead of a logical-delete for this workflow entry."
  },
  {
    code: "SRS-E074",
    severity: "error",
    title: "Workflow dependency blocked",
    messageTemplate: "Workflow mutation is blocked by task dependency state",
    sourceRule: "FR-NODE-030",
    since: "v2.3.0",
    remediation: "Complete the blocking dependency tasks before applying this workflow mutation."
  },
  {
    code: "SRS-E075",
    severity: "error",
    title: "MCP workspace root override rejected",
    messageTemplate: "MCP per-call workspace root override is not supported",
    sourceRule: "REL-MCP-003",
    since: "v2.3.0",
    remediation: "Configure the workspace root at server startup instead of passing a per-call root override."
  },
  {
    code: "SRS-E076",
    severity: "error",
    title: "Ambiguous Requirement ID reference",
    messageTemplate: "Ambiguous Requirement ID references require explicit edits",
    sourceRule: "FR-NODE-032",
    since: "v2.3.0",
    remediation: "Disambiguate the reference by specifying explicit filePath, headingLine, and blockHash."
  },
  {
    code: "SRS-W065",
    severity: "warning",
    title: "SRS status cache fallback",
    messageTemplate: "SRS status cache ignored",
    sourceRule: "FR-NODE-027",
    since: "v2.3.0",
    remediation: "Rebuild the SRS status cache to restore fast-path status resolution."
  },
  {
    code: "SRS-W066",
    severity: "warning",
    title: "SRS status cache write failed",
    messageTemplate: "SRS status cache write failed",
    sourceRule: "FR-NODE-027",
    since: "v2.3.0",
    remediation: "Ensure the cache directory is writable so the SRS status cache can persist."
  },
  {
    code: "SRS-W067",
    severity: "warning",
    title: "SRS mutation lock bypassed",
    messageTemplate: "SRS mutation lock bypassed",
    sourceRule: "REL-NODE-005",
    since: "v2.3.0",
    remediation: "Avoid --ignore-lock unless the lock is confirmed stale; prefer waiting for the writer."
  },
  {
    code: "SRS-W068",
    severity: "warning",
    title: "Stale SRS mutation lock recovered",
    messageTemplate: "Stale SRS mutation lock recovered",
    sourceRule: "REL-NODE-005",
    since: "v2.3.0",
    remediation: "No action needed; confirm no other writer was running when the stale lock was recovered."
  },
  {
    code: "SRS-W069",
    severity: "warning",
    title: "Invalid workflow deleted status",
    messageTemplate: "Workflow JSONL status=DELETED is invalid",
    sourceRule: "FR-NODE-031",
    since: "v2.3.0",
    remediation: "Replace the invalid DELETED status with a supported workflow status value."
  },
  {
    code: "SRS-W070",
    severity: "warning",
    title: "Scope documents share a leading number",
    messageTemplate: "Scope SRS documents share the leading number {number}: {documents}",
    sourceRule: "FR-PARSE-034",
    since: "v2.5.0",
    remediation: "Repairing a collision is the one case where a scope document is renamed: give all but one of the colliding documents an unused number above the highest in use, and update the Scope Map and SRS Documents rows that name them."
  },
  {
    code: "SRS-W071",
    severity: "warning",
    title: "Requirement heading outside a Requirements section",
    messageTemplate: "Requirement heading {id} is outside a Requirements section and is not parsed as a requirement",
    sourceRule: "FR-PARSE-035",
    since: "v2.5.1",
    remediation:
      "Move the block into the document's Requirements section so it is parsed, or rename the heading so it is not requirement-shaped when the block is illustrative."
  },
  // @req FR-NODE-095 — step validation emits these two in the SRS namespace. They were absent from the
  // registry, so `speckiwi explain SRS-W044` reported an unknown code for a code a user can see in
  // output. Registering them does not move them into validate-spec; they are still produced by step
  // validation's advisory helper.
  {
    code: "SRS-W044",
    severity: "warning",
    title: "Step requirement shadows a body requirement id",
    messageTemplate: "Step requirement shadows body requirement id: {requirementId}",
    sourceRule: "FR-PARSE-028",
    since: "v2.3.0",
    remediation:
      "Give the step requirement its own id, or promote it so the body requirement is the only holder of that id."
  },
  {
    code: "SRS-W045",
    severity: "warning",
    title: "Step carries too many requirements",
    messageTemplate: "Step '{step}' carries too many requirements: {count}",
    sourceRule: "FR-PARSE-028",
    since: "v2.3.0",
    remediation: "Split the step so each one carries a reviewable number of requirements."
  },
  {
    code: "SRS-W072",
    severity: "warning",
    title: "Numbered document shares a leading number with a scope document",
    messageTemplate: "{document} shares the leading number {number} with the scope document {scopeDocument}",
    sourceRule: "FR-PARSE-037",
    since: "v2.5.1",
    remediation:
      "Rename the non-scope document to an unused number, since the scope document's number is the ordering key its Scope Map row names."
  },
  {
    code: "SRS-W073",
    severity: "warning",
    title: "Requirement text quotes a stale value of a shipped constant",
    messageTemplate: "Stale constant value in {requirementId}: {message}",
    sourceRule: "FR-PARSE-039",
    since: "v3.0.0",
    remediation:
      "Name the constant instead of its value, or state the value in force. A criterion that spells out a value keeps saying it after the constant moves, and stays checked while becoming false. For a stale SRS rules file name: a document's metadata Rules row and the index's Reference Documents entry are pointers the tool writes, so run `speckiwi upgrade`; any other line is author text that upgrade does not rewrite, so change it by hand to the bundled file name, in the link target as well."
  },
  {
    code: "SRS-W074",
    severity: "warning",
    title: "Trace link path missing",
    messageTemplate: "Trace link path is missing: {reference}",
    sourceRule: "FR-NODE-206",
    since: "v3.1.0",
    remediation:
      "When the file moved, correct the path with `speckiwi repair references apply --moved-files`. When git records the file as deleted and nothing replaced it, remove the row with `speckiwi repair references apply --drop-traces-to-deleted <path>`; both work on a `verified` requirement and leave its Status. Run `speckiwi repair references diagnose` first: a file whose code moved into another file without a recorded rename is listed as deleted too, so add a trace to the new file with `add_trace_link` before you remove the old row. Otherwise point the trace link at a path the repository holds; on a `verified` requirement editing or removing the row by hand takes the downgrade, edit and re-promotion steps. The path is resolved from the workspace root and never by basename, so a designation that names a directory is judged as written."
  },
  {
    code: "SRS-W079",
    severity: "warning",
    title: "PRD reference names a missing file or item",
    messageTemplate: "PRD reference names a missing file or item: {reference}",
    sourceRule: "FR-NODE-242",
    since: "v5.2.0",
    remediation:
      "Point the reference at a PRD file under docs/prd and an item it holds, as docs/prd/<file>.prd.md#PRD-<n>, or remove it. A Trace path whose PRD file is missing is reported as SRS-W074 instead."
  },
  {
    code: "SRS-W077",
    severity: "warning",
    title: "Verification Evidence covers a range of criteria",
    messageTemplate: "Verification Evidence {evidenceId} of {requirementId} covers the range {range}",
    sourceRule: "FR-NODE-248",
    since: "v5.3.0",
    remediation:
      "Replace the row through the evidence tools with one whose Covers names `all` or each criterion, as AC-1, AC-2, AC-3; every coverage reader splits the cell into tokens, so a range counts only its two ends."
  },
  {
    code: "SRS-W078",
    severity: "warning",
    title: "Dependency stated only in prose",
    messageTemplate: "{requirementId} states that it depends on {dependencyId} only in prose",
    sourceRule: "FR-PARSE-045",
    since: "v5.3.0",
    remediation:
      "Add a Trace Link row `Requirement | <ID> | depends_on` with add_trace_link; readiness and the work-graph check read dependencies only from those rows."
  },
  {
    code: "SRS-W080",
    severity: "warning",
    title: "depends_on Trace Link row names no requirement",
    messageTemplate: "{requirementId} has a depends_on Trace Link row whose target {reference} is not a requirement",
    sourceRule: "FR-PARSE-045",
    since: "v5.3.0",
    remediation:
      "Point the row at the requirement that must land first, with Type Requirement, or change its Relation; a dependency on code, a document or a work item is not one the tools can order by."
  },
  {
    code: "SRS-W081",
    severity: "warning",
    title: "Trace Link row points at a discarded requirement",
    messageTemplate: "Trace target {reference} is discarded; superseded by {successorIds}, or no successor is recorded",
    sourceRule: "FR-PARSE-049",
    since: "v5.3.2",
    remediation:
      "Point the row at the requirement that supersedes the target, which the message names, or remove the row with `speckiwi repair references apply --drop-traces-to <discarded id>`, which also works on a `verified` requirement. A row whose relation is supersedes or superseded_by records the supersede and is not reported, nor is a checked_compatible row."
  },
  {
    code: "SRS-W082",
    severity: "warning",
    title: "Verification Evidence reference does not resolve yet",
    messageTemplate: "{requirementId} Verification Evidence does not resolve yet: {evidenceId} {reference} [{issue}] {cause}",
    sourceRule: "FR-NODE-287",
    since: "v5.4.0",
    remediation:
      `Create the file the reference names before promoting the requirement to verified, or correct the reference: a local path is written relative to the project root as ${LOCAL_REFERENCE_FORMS}, a test row names the test file and puts the test title after #, and a command belongs in notes. The verified transition refuses the same reference.`
  },
  {
    code: "SRS-W083",
    severity: "warning",
    title: "Acceptance criterion is longer than the threshold",
    messageTemplate: "{requirementId} {acId} is {length} characters, over the {threshold}-character threshold",
    sourceRule: "FR-NODE-307",
    since: "v5.5.2",
    remediation:
      "Split the criterion into atomic conditions, one expected result each (SRS-MD Rules §21.3 item 2): reword it with edit_acceptance_criterion and add the rest with append_acceptance_criterion, and move design prose to Implementation Notes. The warning never blocks a write."
  },
  {
    code: "SRS-W084",
    severity: "warning",
    title: "Acceptance criterion repeats its line head",
    messageTemplate: "{requirementId} {acId} text begins with another head {head}: ({same number|different number})",
    sourceRule: "FR-NODE-331",
    since: "v5.10.1",
    remediation:
      "Reword the criterion with edit_acceptance_criterion without the repeated head (SRS-MD Rules §21.3 item 10); a head with a different number usually means the criterion was numbered by position, so check which number its evidence and tests cite first. The warning blocks neither a write nor a dispatch."
  },
  {
    code: "SRS-W085",
    severity: "info",
    title: "Acceptance criterion head removed from the written text",
    messageTemplate: "{requirementId} {acId}: the text began with its own head, which the tool writes; the head was removed once",
    sourceRule: "FR-NODE-331",
    since: "v5.10.1",
    remediation: "Send acceptance-criterion text without the `AC-<n>:` head; the tool writes it (SRS-MD Rules §21.3 item 10)."
  },
  {
    code: "SRS-W086",
    severity: "warning",
    title: "Checked acceptance criterion reworded",
    messageTemplate: "{requirementId} {acId} is checked and its sentence changed; the tick stays",
    sourceRule: "FR-NODE-337",
    since: "v5.11.1",
    remediation:
      "Check that the existing evidence covers the new sentence. If it does not, untick the criterion with speckiwi uncheck-ac <id> <AC-n> or check_acceptance_criteria with checked: false, add evidence that covers it, then tick it again; if the meaning changed, record a Change Note. The warning never blocks the write."
  },
  {
    code: "SRS-W087",
    severity: "warning",
    title: "Lines still name the old id after a Requirement ID collision repair",
    messageTemplate: "{count} lines still name {duplicateId} after the repair, which no longer names the renamed requirement",
    sourceRule: "FR-NODE-347",
    since: "v5.11.1",
    remediation:
      "Read each code or test line in followUp.codeReferences and change the ones that meant the renamed requirement to its replacement id by hand; report the completed-work rows in followUp.historyReferences to the user, since the Completed Work Log is not edited by hand. For an open orchestrator run in followUp.runReferences, name the meant requirement in the nodes, the scope and requirement_identities of the work graph and in the SDS files of its nodes, append a redecompose journal line with the graph's new digest, then run orchestrate wave check, schedule waves and card write. The tool does not guess which requirement a line meant. Check the requirements in followUp.rewordedRequirements and record a Change Note where the meaning changed. The warning never blocks the repair."
  },
  {
    code: "SRS-W088",
    severity: "warning",
    title: "Collision repair plan leaves ambiguous references",
    messageTemplate: "{count} ambiguous references remain: apply refuses this plan with SRS-E076 until each line is named",
    sourceRule: "FR-NODE-348",
    since: "v5.11.1",
    remediation:
      "Name each line in ambiguousReferences with --reference-edit when it meant the renamed requirement, or with --keep-reference when it meant the kept one (MCP referenceEdits and keepReferences), and plan again. Each entry's origin says which side of history wrote the line; it is a hint and does not decide what the line means. The warning never blocks the plan."
  },
  {
    code: "SRS-E077",
    severity: "error",
    title: "MCP server unbound",
    messageTemplate: "The MCP server found no SRS at startup and answers no call",
    sourceRule: "FR-MCP-067",
    since: "v4.1.0",
    remediation:
      "Start the agent session, or set the MCP server's working directory, in the project directory, then restart the session; run speckiwi init in a project that has no SRS yet."
  },
  {
    code: "SRS-E078",
    severity: "error",
    title: "Duplicate acceptance criterion number",
    messageTemplate: "Duplicate acceptance criterion number {acId} in {requirementId}",
    sourceRule: "FR-PARSE-044",
    since: "v5.2.0",
    remediation: "Give each acceptance criterion in the block its own number; never reuse a number an expired criterion holds."
  },
  {
    code: "SRS-E079",
    severity: "error",
    title: "Unresolved Git conflict marker",
    messageTemplate: "Unresolved Git conflict marker",
    sourceRule: "FR-NODE-343",
    since: "v5.11.1",
    remediation:
      "Finish the merge: keep the right side of each conflict and delete the <<<<<<<, |||||||, ======= and >>>>>>> lines. In the index rollup tables either side will do; run speckiwi sync-index afterwards, which refuses to write while a marker remains."
  },
  {
    code: "SRS-E080",
    severity: "error",
    title: "MCP write fenced",
    messageTemplate: "{tool} was refused because this session works in another root than the MCP server's startup root",
    sourceRule: "FR-MCP-079",
    since: "v5.12.2",
    remediation:
      "Read and write the working root with the speckiwi CLI run from that root as its working directory; name workspaceRoot on a run-record tool; declare the startup root with declare_working_root, or restart the session, to lift the fence."
  },
  {
    code: "SRS-W076",
    severity: "warning",
    title: "SRS mutation lock left after its mutation",
    messageTemplate: "SRS mutation lock could not be released and is left until it expires",
    sourceRule: "REL-NODE-009",
    since: "v4.1.0",
    remediation: "No action is needed: the lock is recovered when it expires. If it recurs, check permissions on kiwi/."
  },
  {
    code: "SRS-W075",
    severity: "warning",
    title: "Malformed Change Notes table row",
    messageTemplate: "Change Notes table row cell count does not match header count",
    sourceRule: "FR-NODE-220",
    since: "v4.1.0",
    remediation:
      "Rewrite the row so it has exactly the header's cells; a `|` inside a reason splits the cell, so write it as `/` or `-`."
  },
  // @req FR-PARSE-046 FR-NODE-255 AC-9 — the roadmap check's codes, for `docs/roadmap.md`. They are
  // registered so `explain` resolves them; the rules document lists them in its roadmap appendix, not in
  // the validate-spec table, because validate-spec never reads the roadmap.
  ...roadmapDefinitions([
    ["ROADMAP-E001", "error", "Malformed roadmap item heading", "FR-PARSE-046", "Write the item heading as `### RM-<n> — <title>`, with a number from 1 and an em dash."],
    ["ROADMAP-E002", "error", "Roadmap item numbers are not 1..N", "FR-PARSE-046", "Number the items 1..N in document order; the roadmap tools allocate numbers and never reuse one."],
    ["ROADMAP-E003", "error", "Roadmap metadata row or section missing or unknown", "FR-PARSE-046", "Give the item every metadata row, with `-` for an empty value, and only the sections Purpose, Description, Features and Change History."],
    ["ROADMAP-E004", "error", "Invalid roadmap Kind or Lifecycle", "FR-PARSE-046", "Set Kind to milestone or feature and Lifecycle to open, paused or cancelled."],
    ["ROADMAP-E005", "error", "Malformed roadmap date", "FR-PARSE-046", "Write a planned date as -, YYYY-MM-DD, YYYY-MM or YYYY-Qn, and an actual date as - or YYYY-MM-DD."],
    ["ROADMAP-E006", "error", "Roadmap end date earlier than its start", "FR-PARSE-046", "Move the end on or after the start; coarse dates are compared on the day ranges they cover."],
    ["ROADMAP-E007", "error", "Roadmap item reference is invalid", "FR-PARSE-046", "Point Milestone at an existing milestone item and Depends On at existing items; a milestone has Milestone `-`."],
    ["ROADMAP-E008", "error", "Roadmap dependency cycle", "FR-PARSE-046", "Remove a Depends On entry so no item depends on itself through others, and no feature depends on its own milestone."],
    ["ROADMAP-W009", "warning", "Roadmap target is not in the Target Map", "FR-PARSE-046", "Name a target the Target Map registers, or register the target first."],
    ["ROADMAP-W010", "warning", "Roadmap requirement is missing or discarded", "FR-PARSE-046", "Name a requirement that exists and is not discarded, or remove it from Requirements."],
    ["ROADMAP-W011", "warning", "Roadmap PRD path names no PRD file", "FR-PARSE-046", "Name a PRD file as docs/prd/<file>.prd.md, or remove the entry."],
    ["ROADMAP-W012", "warning", "Roadmap item starts before an item it depends on ends", "FR-PARSE-046", "Move the planned start after the planned end of the item it depends on, or drop the dependency."],
    ["ROADMAP-W013", "warning", "Roadmap feature planned outside its milestone", "FR-PARSE-046", "Move the feature's planned dates inside its milestone's planned range, or move the milestone's."],
    ["ROADMAP-W015", "warning", "Roadmap Actual End set on an unfinished item", "FR-NODE-255", "Clear Actual End through the roadmap update, or finish the work the item's requirements and targets record."],
    ["ROADMAP-E016", "error", "Malformed roadmap Change History row", "FR-PARSE-046", "Write each history row as Date | Field | From | To | Reason with a YYYY-MM-DD date."],
    ["ROADMAP-W016", "warning", "Roadmap value differs from its last history row", "FR-PARSE-046", "Change the value through the roadmap update, which records a history row, rather than by hand."],
    ["ROADMAP-E017", "error", "Status or acceptance criterion in the roadmap", "FR-PARSE-046", "Remove it: status is computed from the SRS, and acceptance criteria belong to requirements."]
  ])
];

/** One registry entry per roadmap code; the message is the emitter's own, so the template is the title. */
function roadmapDefinitions(rows: ReadonlyArray<readonly [string, "error" | "warning", string, string, string]>): DiagnosticDefinition[] {
  return rows.map(([code, severity, title, sourceRule, remediation]) => ({ code, severity, title, messageTemplate: title, sourceRule, since: "v5.3.1", remediation }));
}

const definitionsByCode = new Map(DIAGNOSTIC_DEFINITIONS.map((definition) => [definition.code, definition]));

export function getDiagnosticDefinition(code: string): DiagnosticDefinition {
  const definition = definitionsByCode.get(code);
  if (!definition) {
    throw new Error(`Unknown diagnostic code: ${code}`);
  }
  return definition;
}
