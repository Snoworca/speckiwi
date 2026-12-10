import path from "node:path";
import { diagnostic, summarizeDiagnostics } from "../diagnostic.js";
import { readUtf8File } from "../fs/read-text.js";
import { resolveInsideRoot } from "../fs/safe-path.js";
import { applyPatchPlan, isStalePatchError } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { summarizePatch } from "../patch/hunk-summary.js";
import { SRS_RECORD_LINES } from "../parser/document-lines.js";
import { parseTopLevelSectionTitle } from "../parser/block-scanner.js";
import { linesOutsideFences } from "../parser/index-parser.js";
import { parseWorkspace } from "../parser/workspace-parser.js";
import { isCanonicalStability, isKnownStability, isRequirementStatus, isRequirementType } from "../schema.js";
import type { Diagnostic, EvidenceRow, MutationResult, ParsedWorkspace, Priority, ProjectRoot, RequirementRecord, RequirementType, Risk, ScopeEntry, Stability, TextFile } from "../types.js";
import { REQUIREMENT_STATUSES, REQUIREMENT_TYPES, STABILITY_LEVELS } from "../types.js";
import { oneOf } from "../closed-values.js";
import { mutationFail, mutationOk } from "./guards.js";
import { priorityRiskRefusal } from "./priority-risk.js";
import { getWorkMode } from "./work-mode.js";
import { mutationEnvelopeFromPlan } from "./envelope.js";
import { criterionTextsWithoutHead, DEFAULT_REQUIREMENT_STABILITY, defaultChangeNotes, headRemovedDiagnostics, isCriterionChecked, prefixForType, refuseToolOnlyMarkers, renderRequirementBlock, traceRowCells, type RenderRequirementInput } from "./render-requirement.js";
import { refuseDiscardedTraceTargets, refuseDiscardedTraceTargetsBeforeLock } from "./add-trace.js";
import { judgeWrittenEvidence } from "./add-evidence.js";
import { normalizeSeedRows, type ChangeNotesSurface } from "./seed-rows.js";
import { assertOpensNoBlockBoundary, assertPromotableBlock, assertRequirementTitle } from "./block-prose.js";
import { assertSafeMarkdownTableCells } from "./table-cell.js";
import { checkIndexRollupsWritableAt, syncIndexRollupsAfterWrite } from "./sync-index.js";
import { allocateRequirementIdFromStatusCache } from "../status-cache.js";
import { withSrsMutationLock } from "./srs-lock.js";
import { collectEvidenceReferenceIssuesForRecord, describeEvidenceRefusal, unnamedNonTestCriteria } from "../workflow/release-readiness.js";
import { checkRequirementIdAvailable, nextFreeRequirementId, noFreeRequirementIdMessage, type RequirementIdAvailability, type RequirementIdMention } from "./requirement-id-availability.js";

export interface AddRequirementInput extends Omit<RenderRequirementInput, "id" | "type" | "target" | "changeNotes"> {
  type: RequirementType;
  scope: string;
  target?: string;
  /**
   * `[{change, reason, date?}]` rows, or the string `date | change | reason`; any other value is refused
   * by the seed-row normalizer with both forms named. @req FR-NODE-305
   */
  changeNotes?: unknown;
  /** The surface that handed in `changeNotes`; the CLI takes only the string form. Default `mcp`. */
  changeNotesSurface?: ChangeNotesSurface;
  /**
   * A free Requirement ID the caller chose: parallel worktrees that agreed their numbers beforehand.
   * Omitted, the next id of the series is allocated exactly as before. @req FR-NODE-312 AC-1 AC-3
   */
  requirementId?: string;
  /**
   * `<filePath>:<line>` of each forward mention of `requirementId` the caller checked; only text lines
   * inside another requirement block can be accepted. @req FR-NODE-353 AC-1 AC-3
   */
  acceptMentions?: readonly string[];
  dryRun?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
}

/** The input once the seed-row normalizer has read its rows, Change Notes included. */
type NormalizedAddRequirementInput = Omit<AddRequirementInput, "changeNotes"> & Pick<RenderRequirementInput, "changeNotes">;

export interface AddRequirementOutput {
  requirementId: string;
  filePath: string;
  written: boolean;
  targetSource: "explicit" | "active-target";
  record: RequirementRecord;
  /** Present only when the caller named the id. @req FR-NODE-312 AC-1 */
  idSource?: "caller";
  /** Present only when the caller named the id: what the availability check could not see. @req FR-NODE-312 AC-4 */
  idNotice?: string;
  /** Present only when the caller listed acceptMentions: the mentions that now refer to the new id. @req FR-NODE-353 AC-1 */
  acceptedMentions?: RequirementIdMention[];
}

const CALLER_ID_NOTICE =
  "Availability was checked against this checkout's SRS documents only; other branches and worktrees were not consulted, so the agreement that reserved this number is what keeps them apart.";

/** The caller's acceptMentions as a request field; absent when the caller listed none. @req FR-NODE-353 AC-5 */
function acceptList(input: Pick<AddRequirementInput, "acceptMentions">): { acceptMentions?: readonly string[] } {
  return input.acceptMentions === undefined ? {} : { acceptMentions: input.acceptMentions };
}

/** @req FR-NODE-353 AC-1 — the notice names each accepted position, since those lines now mean the new id. */
function callerIdNotice(id: string, accepted: readonly RequirementIdMention[] | undefined): string {
  if (accepted === undefined || accepted.length === 0) return CALLER_ID_NOTICE;
  return `${CALLER_ID_NOTICE} The mentions at ${accepted.map((mention) => `${mention.filePath}:${mention.line}`).join(", ")} were accepted and now refer to ${id}.`;
}

/**
 * A refused caller-chosen id: a malformed, mistyped or misscoped id is the caller's argument error; an id
 * already in use is a state refusal that names where it appears. @req FR-NODE-312 AC-2
 */
function chosenIdRefusal<T>(availability: Extract<RequirementIdAvailability, { ok: false }>): MutationResult<T> {
  if (availability.check !== "in-use") return mutationFail("USAGE", availability.message) as MutationResult<T>;
  const where = availability.filePath === undefined ? {} : { filePath: availability.filePath, ...(availability.line === undefined ? {} : { line: availability.line }) };
  // @req FR-NODE-329 AC-2 — every mention, with its kind and excerpt, rides on the diagnostic.
  const details = availability.mentions === undefined ? undefined : { mentions: availability.mentions };
  return mutationFail("MUTATION_DENIED", availability.message, [diagnostic("SRS-E002", "error", availability.message, where, details)]) as MutationResult<T>;
}

type ResolvedAddRequirementInput = NormalizedAddRequirementInput & { target: string };

/**
 * @req FR-NODE-316 AC-1 AC-2 AC-4 — the next free id of a type and scope by the one allocator, which
 * skips a number any SRS document mentions; null when the series has no free number up to 9999.
 */
export function generateNextRequirementId(workspace: ParsedWorkspace, type: RequirementType, scopePrefix: string): string | null {
  return nextFreeRequirementId(workspace, `${prefixForType(type)}-${scopePrefix}`, scopePrefix);
}

/** @req FR-NODE-316 AC-4 — a series with no free number left is refused, never given an id the pattern forbids. */
function seriesFullFailure(type: RequirementType, scopePrefix: string): MutationResult<AddRequirementOutput> {
  const series = `${prefixForType(type)}-${scopePrefix}`;
  const message = noFreeRequirementIdMessage(series);
  return mutationFail("GENERATED_ID_COLLISION", message, [diagnostic("SRS-E032", "error", message, {}, { series })]) as MutationResult<AddRequirementOutput>;
}

/**
 * @req FR-NODE-174 AC-7 — the prose fields render verbatim, so a Markdown heading in one of them
 * opens a section or a whole requirement block the caller never declared. Rejected for every status,
 * not only `verified`: the sharper bypass created at `planned` precisely so the verified gate would
 * not run, and smuggled the verified row inside the statement.
 */
function assertProseOpensNoSection(input: ResolvedAddRequirementInput): MutationResult<AddRequirementOutput> | undefined {
  const fields: Array<[string, string | undefined]> = [
    ["statement", input.statement],
    ["rationale", input.rationale],
    ["research", input.research],
    ["implementationNotes", input.implementationNotes]
  ];
  for (const [name, value] of fields) {
    const opensSection = assertOpensNoBlockBoundary<AddRequirementOutput>(name, value);
    if (opensSection) return opensSection;
  }
  // Each criterion renders as `- [ ] AC-N: ${text}`, so only its FIRST line stays inside the bullet.
  // `replace_acceptance_criteria` writes the same field through the same renderer and has refused
  // this since the guard existed; this route never got the rule. Measured: one criterion ending in an
  // unclosed fence deleted two requirements and turned `ready` false into true with zero validation
  // errors. Third instance in this requirement of one field having two writers and one rule.
  for (const [index, criterion] of input.acceptanceCriteria.entries()) {
    const opensBoundary = assertOpensNoBlockBoundary<AddRequirementOutput>(`acceptanceCriteria[${index}]`, criterion);
    if (opensBoundary) return opensBoundary;
  }
  // supersede_requirement writes its successor through this call, so this one guard covers both.
  const forged = refuseToolOnlyMarkers<AddRequirementOutput>("acceptanceCriteria", input.acceptanceCriteria);
  if (forged) return forged;
  // `title` is the fifth caller-supplied string on this call and was the only one left open. It is
  // written into `### ID — <title>`, so a newline in it puts the remainder at column zero; measured,
  // that landed a body `| Status | verified |` row whose evidence pointed outside the checkout, and
  // `assertEditable` then refused every granular repair. `supersede_requirement` reaches this same
  // call with its own title, so guarding here closes both.
  // @req FR-NODE-266 AC-1 — and nothing the parser would report as SRS-E020.
  return assertRequirementTitle<AddRequirementOutput>("title", input.title);
}

function canBeVerified(input: NormalizedAddRequirementInput): boolean {
  if (input.status !== "verified") return true;
  const acCount = input.acceptanceCriteria.length;
  const checked = input.checkedAcceptanceCriteria ?? [];
  return acCount > 0 && input.acceptanceCriteria.every((criterion, index) => isCriterionChecked(checked, `AC-${index + 1}`, criterion)) && (input.evidence ?? []).some((row) => (row.reference ?? "").trim() !== "");
}

/**
 * The evidence rows the block will hold. The defaults MUST match renderRequirementBlock's, or a check
 * judges a row the document never contains.
 */
function renderedEvidenceRows(input: NormalizedAddRequirementInput): EvidenceRow[] {
  return (input.evidence ?? []).map((row, index) => ({
    id: String(row.id ?? `VE-${index + 1}`),
    type: String(row.type ?? "test"),
    reference: String(row.reference ?? ""),
    covers: String(row.covers ?? "all"),
    notes: String(row.notes ?? "-")
  }));
}

const REQUIREMENTS_SECTION_TITLE = "4. Requirements";

function findRequirementsAppendLine(lines: string[]): number {
  // Headings are read outside code fences, as the parser reads them: a fenced example can neither be
  // the section nor end it, which would put the new block inside the fence. Section boundaries are the
  // scanner's own (parseTopLevelSectionTitle), so the block lands where the scanner will read it.
  const outside = linesOutsideFences(lines, SRS_RECORD_LINES);
  let inRequirements = false;
  for (let index = 0; index < lines.length; index += 1) {
    const title = outside[index] === true ? parseTopLevelSectionTitle(lines[index] ?? "") : undefined;
    if (title === undefined) continue;
    if (inRequirements) return index + 1;
    inRequirements = title === REQUIREMENTS_SECTION_TITLE;
  }
  return lines.length + 1;
}

function insertLinesOperation(file: TextFile, line: number, lines: string[]): PatchOperation {
  const operation: PatchOperation = { type: "insertLines", line, lines };
  const expectedBefore = file.lines[line - 2];
  if (expectedBefore !== undefined) operation.expectedBefore = expectedBefore;
  const expectedAfter = file.lines[line - 1];
  if (expectedAfter !== undefined) operation.expectedAfter = expectedAfter;
  return operation;
}

function findWorkspaceFile(workspace: ParsedWorkspace, root: ProjectRoot, filePath: string): TextFile | undefined {
  const relativePath = path.relative(root.root, filePath).replace(/\\/g, "/");
  return workspace.files.find((file) => file.relativePath === relativePath);
}

function stalePatchMutationFailure<T>(error: unknown, filePath: string): MutationResult<T> | undefined {
  if (!isStalePatchError(error)) return undefined;
  const message = `Mutation snapshot is stale for ${filePath}; rerun the command to retry against the latest file.`;
  const staleDiagnostic = diagnostic("SRS-E032", "error", message, { filePath });
  return mutationFail("STALE_PATCH", message, [staleDiagnostic], { staleGuard: { filePath, retry: "rerun the command" } }) as MutationResult<T>;
}

function generatedIdConflictFailure(id: string, filePath: string): MutationResult<AddRequirementOutput> {
  const message = `Generated Requirement ID ${id} is no longer available; rerun the command to retry against the latest file.`;
  const staleDiagnostic = diagnostic("SRS-E032", "error", message, { filePath });
  return mutationFail("STALE_PATCH", message, [staleDiagnostic], { staleGuard: { filePath, retry: "rerun the command" } }) as MutationResult<AddRequirementOutput>;
}

/** Each Change Notes row the normalizer read, cell by cell, through the shared table-cell guard. */
function assertSafeChangeNotes(input: NormalizedAddRequirementInput): MutationResult<AddRequirementOutput> | undefined {
  for (const [index, row] of (input.changeNotes ?? []).entries()) {
    const failure = assertSafeMarkdownTableCells<AddRequirementOutput>({
      [`Change Notes row ${index + 1} date`]: row.date,
      [`Change Notes row ${index + 1} change`]: row.change,
      [`Change Notes row ${index + 1} reason`]: row.reason
    });
    if (failure) return failure;
  }
  return undefined;
}

function assertKnownStabilityInput(input: NormalizedAddRequirementInput): MutationResult<AddRequirementOutput> | undefined {
  if (input.stability === undefined) return undefined;
  if (!isKnownStability(input.stability)) return mutationFail("USAGE", `Invalid stability: ${String(input.stability)}; expected ${oneOf(STABILITY_LEVELS)}`);
  if (!isCanonicalStability(input.stability)) return mutationFail("MUTATION_DENIED", `Legacy stability is not valid for new requirements: ${input.stability}`);
  return undefined;
}

function assertSafeAddRequirementTableCells(input: ResolvedAddRequirementInput): MutationResult<AddRequirementOutput> | undefined {
  const metadataFailure = assertSafeMarkdownTableCells<AddRequirementOutput>({
    "Requirement metadata Type": input.type,
    "Requirement metadata Target": input.target,
    "Requirement metadata Status": input.status ?? "planned",
    "Requirement metadata Priority": input.priority ?? "medium",
    "Requirement metadata Tags": (input.tags ?? []).join(", ") || "-",
    "Requirement metadata Risk": input.risk ?? "medium",
    "Requirement metadata Stability": input.stability ?? DEFAULT_REQUIREMENT_STABILITY,
    "Requirement metadata Verification Method": input.verificationMethod ?? "test",
    "Requirement metadata GitHub Issue": input.githubIssue ?? "-",
    "Requirement metadata Related Docs": (input.relatedDocs ?? []).join(", ") || "-"
  });
  if (metadataFailure) return metadataFailure;

  for (const [index, row] of (input.evidence ?? []).entries()) {
    const evidenceFailure = assertSafeMarkdownTableCells<AddRequirementOutput>({
      [`Evidence row ${index + 1} ID`]: row.id ?? `VE-${index + 1}`,
      [`Evidence row ${index + 1} type`]: row.type ?? "test",
      [`Evidence row ${index + 1} reference`]: row.reference ?? "",
      [`Evidence row ${index + 1} covers`]: row.covers ?? "all",
      [`Evidence row ${index + 1} notes`]: row.notes ?? "-"
    });
    if (evidenceFailure) return evidenceFailure;
  }

  for (const [index, row] of (input.trace ?? []).entries()) {
    const traceFailure = assertSafeMarkdownTableCells<AddRequirementOutput>({
      [`Trace row ${index + 1} type`]: row.type ?? "Requirement",
      [`Trace row ${index + 1} reference`]: row.reference ?? "",
      [`Trace row ${index + 1} relation`]: row.relation ?? "related_to",
      [`Trace row ${index + 1} notes`]: row.notes ?? "-"
    });
    if (traceFailure) return traceFailure;
  }

  return assertSafeChangeNotes(input);
}

async function resolveScopeDocumentPath(root: ProjectRoot, document: string): Promise<string> {
  const clean = document.replace(/^\.\//, "");
  const candidate = path.join("docs", "spec", clean);
  const resolved = await resolveInsideRoot(root.root, candidate);
  const specRoot = await resolveInsideRoot(root.root, path.join("docs", "spec"));
  const relative = path.relative(specRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Scope document is outside docs/spec: ${document}`);
  }
  return resolved;
}

function buildOutputRecord(input: ResolvedAddRequirementInput, id: string, filePath: string): RequirementRecord {
  const checked = input.checkedAcceptanceCriteria ?? [];
  const record: RequirementRecord = {
    id,
    title: input.title,
    type: input.type,
    target: input.target,
    status: input.status ?? "planned",
    scope: input.scope,
    filePath,
    headingLine: 0,
    metadata: {
      Type: input.type,
      Target: input.target,
      Status: input.status ?? "planned",
      Priority: input.priority ?? "medium",
      Tags: (input.tags ?? []).join(", ") || "-",
      Risk: input.risk ?? "medium",
      Stability: input.stability ?? DEFAULT_REQUIREMENT_STABILITY,
      "Verification Method": input.verificationMethod ?? "test",
      "GitHub Issue": input.githubIssue ?? "-",
      "Related Docs": (input.relatedDocs ?? []).join(", ") || "-"
    },
    acceptanceCriteria: input.acceptanceCriteria.map((criterion, index) => ({
      id: `AC-${index + 1}`,
      text: criterion,
      checked: isCriterionChecked(checked, `AC-${index + 1}`, criterion),
      line: 0
    })),
    verificationEvidence: (input.evidence ?? []).map((row, index) => ({
      id: row.id ?? `VE-${index + 1}`,
      type: row.type ?? "test",
      reference: row.reference ?? "",
      covers: row.covers ?? "all",
      notes: row.notes ?? "-"
    })),
    traceLinks: (input.trace ?? []).map((row) => ({
      type: row.type ?? "Requirement",
      reference: row.reference ?? "",
      relation: row.relation ?? "related_to",
      notes: row.notes ?? "-"
    })),
    changeNotes: defaultChangeNotes(input.changeNotes).map((row) => ({ date: row.date, change: row.change, reason: row.reason })),
    tags: input.tags ?? [],
    requirement: input.statement
  };
  if (input.priority) record.priority = input.priority as Priority;
  if (input.risk) record.risk = input.risk as Risk;
  record.stability = (input.stability ?? DEFAULT_REQUIREMENT_STABILITY) as Stability;
  if (input.rationale) record.rationale = input.rationale;
  return record;
}

export async function addRequirement(root: ProjectRoot, given: AddRequirementInput): Promise<MutationResult<AddRequirementOutput>> {
  // @req FR-NODE-353 AC-5 AC-6 — an empty list names no mention, so it is no list; the CLI never sends one.
  const { acceptMentions, ...rest } = given;
  const input: AddRequirementInput = acceptMentions === undefined || acceptMentions.length === 0 ? rest : given;
  // @req FR-NODE-281 AC-6 — every channel's rows are read here first, so the discarded-target check
  // below and everything after it see the rows that will be written.
  const rows = normalizeSeedRows(input);
  if (!rows.ok) return mutationFail("USAGE", rows.message);
  const normalizedInput: NormalizedAddRequirementInput = { ...input, evidence: rows.evidence, trace: rows.trace, changeNotes: rows.changeNotes };
  const discardedRefusal = await refuseDiscardedTraceTargetsBeforeLock<AddRequirementOutput>(root, rows.trace.map(traceRowCells));
  if (discardedRefusal) return discardedRefusal;
  // @req FR-NODE-312 AC-2 — an unusable caller id is refused before the lock is taken, so the refusal
  // leaves the status cache as well as the documents untouched; the check runs again under the lock.
  // @req FR-NODE-353 AC-3 — a list without a chosen id would reach allocation, which never takes it.
  if (input.acceptMentions !== undefined && input.requirementId === undefined) return mutationFail("USAGE", "acceptMentions needs requirementId: only a chosen id can accept mentions of its number");
  if (input.requirementId !== undefined && isRequirementType(input.type)) {
    const availability = checkRequirementIdAvailable(await parseWorkspace(root), { id: input.requirementId, type: input.type, scope: input.scope, ...acceptList(input) });
    if (!availability.ok) return chosenIdRefusal(availability);
  }
  return withSrsMutationLock(root, { operation: "add_requirement", dryRun: input.dryRun, ignoreLock: input.ignoreLock, skipLock: input.skipLock }, () => addRequirementUnlocked(root, normalizedInput));
}

async function addRequirementUnlocked(root: ProjectRoot, input: NormalizedAddRequirementInput): Promise<MutationResult<AddRequirementOutput>> {
  if (!isRequirementType(input.type)) return mutationFail("USAGE", `Invalid requirement type: ${String(input.type)}; expected ${oneOf(REQUIREMENT_TYPES)}`);
  // @req FR-NODE-198 — the enum is checked at the entry and not at a use site. `input.status ??
  // "planned"` is re-evaluated everywhere the value is spent — the record's `status`, the metadata
  // `Status` row, the table-cell safety check, and `renderRequirementBlock` — so a guard placed at
  // one of them closes that one and leaves the rest admitting the value.
  if (input.status !== undefined && !isRequirementStatus(input.status)) {
    return mutationFail("USAGE", `Invalid status: ${input.status}; expected ${oneOf(REQUIREMENT_STATUSES)}`);
  }
  if (!input.scope || !input.title || !input.statement || input.acceptanceCriteria.length === 0) {
    return mutationFail("USAGE", "type, scope, title, statement, and acceptanceCriteria are required; target may be omitted only when Active Target is set");
  }
  const workspace = await parseWorkspace(root);
  const explicitTarget = input.target?.trim();
  const resolvedTarget = explicitTarget || workspace.index.activeTarget.trim();
  if (!resolvedTarget) return mutationFail("USAGE", "target is required when Active Target is empty");
  const targetSource: AddRequirementOutput["targetSource"] = explicitTarget ? "explicit" : "active-target";
  // @req FR-NODE-331 AC-1 AC-2 AC-3 — criteria are numbered by position, so each is judged against AC-<position>.
  const withoutHead = criterionTextsWithoutHead<AddRequirementOutput>(
    "acceptanceCriteria",
    input.acceptanceCriteria.map((text, index) => ({ acId: `AC-${index + 1}`, text }))
  );
  if (!withoutHead.ok) return withoutHead.failure;
  const resolvedInput: ResolvedAddRequirementInput = { ...input, acceptanceCriteria: withoutHead.texts, target: resolvedTarget };
  const stabilityFailure = assertKnownStabilityInput(input);
  if (stabilityFailure) return stabilityFailure;
  // @req FR-NODE-319 AC-1 AC-2 — checked at the entry, as the status above is (FR-NODE-198).
  const closedValue = priorityRiskRefusal(input);
  if (closedValue) return closedValue;
  // FR-NODE-174 AC-7 — renderRequirementBlock writes these fields verbatim into the block, so a
  // heading inside one of them opens a section the caller never declared. Measured: a statement
  // carrying `#### Verification Evidence` replaced the table the gate had just judged, and a
  // statement carrying a whole `### FR-…` block landed a verified row from a creation whose own
  // status was `planned`, so the gate's condition was false and it never ran. Every route that can
  // write a verified Status row has to be one the gate sees; a prose field that can open a block is
  // not one of those routes, it is a way around all of them.
  const headingInProse = assertProseOpensNoSection(resolvedInput);
  if (headingInProse) return headingInProse;
  if (!canBeVerified(resolvedInput)) return mutationFail("MUTATION_DENIED", "verified requires all checked AC and evidence");
  // FR-NODE-174 AC-7 — the transition gate is worthless if a row can be minted at `verified` in one
  // call instead of two. Creation applies the same resolver, so both routes refuse the same evidence.
  if (resolvedInput.status === "verified") {
    // The defaults MUST match renderRequirementBlock's, or the gate judges a row the document never
    // contains. Measured: with `type` omitted the gate saw `""` (not path-like) while the document
    // got `test` (path-like), so `Manual QA on staging` landed at `verified` and release readiness
    // then reported it unresolvable — on a row that can no longer be edited.
    const unresolved = collectEvidenceReferenceIssuesForRecord(root.root, { id: "", verificationEvidence: renderedEvidenceRows(resolvedInput) });
    if (unresolved.length > 0) return mutationFail("MUTATION_DENIED", describeEvidenceRefusal(unresolved, root.root, "unwritten"));
  }
  const unsafeCell = assertSafeAddRequirementTableCells(resolvedInput);
  if (unsafeCell) return unsafeCell;

  const scope = workspace.index.scopes.find((candidate) => candidate.prefix === resolvedInput.scope);
  if (!scope) return mutationFail("MUTATION_DENIED", unknownScopeMessage(workspace.index.scopes, resolvedInput.scope));
  if (!workspace.index.targets.some((target) => target.target === resolvedInput.target)) {
    return mutationFail("MUTATION_DENIED", `Unknown target: ${resolvedInput.target}`);
  }
  for (const trace of resolvedInput.trace ?? []) {
    if (trace.type === "Requirement" && trace.reference && !workspace.records.some((record: RequirementRecord) => record.id === trace.reference)) {
      return mutationFail("MUTATION_DENIED", `Trace target not found: ${trace.reference}`);
    }
  }
  const discardedRefusal = refuseDiscardedTraceTargets<AddRequirementOutput>(workspace.records, (resolvedInput.trace ?? []).map(traceRowCells));
  if (discardedRefusal) return discardedRefusal;
  let filePath: string;
  try {
    filePath = await resolveScopeDocumentPath(root, scope.document);
  } catch (error) {
    return mutationFail("MUTATION_DENIED", (error as Error).message);
  }
  const chosenId = input.requirementId;
  // @req FR-NODE-353 AC-4 — the same list judges every re-check, the one under the lock included.
  const checkChosen = (latest: ParsedWorkspace) => checkRequirementIdAvailable(latest, { id: chosenId ?? "", type: resolvedInput.type, scope: resolvedInput.scope, ...acceptList(input) });
  if (chosenId !== undefined) {
    const availability = checkChosen(workspace);
    if (!availability.ok) return chosenIdRefusal(availability);
  }
  let acceptedMentions: RequirementIdMention[] | undefined;
  const cacheAllocation = chosenId === undefined ? await allocateRequirementIdFromStatusCache(root, workspace, resolvedInput.type, resolvedInput.scope) : { id: undefined, diagnostics: [] };
  const diagnostics = [...cacheAllocation.diagnostics];
  // @req FR-NODE-316 AC-2 AC-3 — a generated id passes the rule a chosen one passes: no SRS document may
  // mention it. The cache knows only the series counter, so its candidate is checked here, not trusted.
  const isFree = (latest: ParsedWorkspace, candidate: string) => checkRequirementIdAvailable(latest, { id: candidate, type: resolvedInput.type, scope: resolvedInput.scope }).ok;
  let id: string | null = chosenId ?? cacheAllocation.id ?? generateNextRequirementId(workspace, resolvedInput.type, resolvedInput.scope);
  if (chosenId === undefined && id !== null && !isFree(workspace, id)) {
    diagnostics.push(diagnostic("SRS-W065", "warning", `SRS status cache ignored: cached Requirement ID is already used or mentioned: ${id}`, { filePath: "kiwi/.status.json" }, { reason: "cached-id-collision", requirementId: id, fallback: "full-workspace-parse" }));
    id = generateNextRequirementId(workspace, resolvedInput.type, resolvedInput.scope);
  }
  if (id === null) return seriesFullFailure(resolvedInput.type, resolvedInput.scope);
  // The rollup sync runs after the write; whether it can be written is settled first, so a refusal
  // leaves nothing written instead of failing after the requirement block is already in the document.
  const rollupRefusal = await checkIndexRollupsWritableAt(root);
  if (rollupRefusal) return mutationFail("MUTATION_DENIED", rollupRefusal);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const latestWorkspace = await parseWorkspace(root);
    const relativePath = path.relative(root.root, filePath).replace(/\\/g, "/");
    // @req FR-NODE-312 AC-5 — a caller's id is checked again on the latest documents and refused if it
    // was taken meanwhile: it is never swapped for the next free number the way a generated one is.
    if (chosenId !== undefined) {
      const availability = checkChosen(latestWorkspace);
      if (!availability.ok) return chosenIdRefusal(availability);
      acceptedMentions = availability.acceptedMentions;
    } else if (!isFree(latestWorkspace, id)) {
      if (attempt === 0) {
        id = generateNextRequirementId(latestWorkspace, resolvedInput.type, resolvedInput.scope);
        if (id === null) return seriesFullFailure(resolvedInput.type, resolvedInput.scope);
        continue;
      }
      return generatedIdConflictFailure(id, relativePath);
    }
    const file = findWorkspaceFile(latestWorkspace, root, filePath) ?? (await readUtf8File(filePath, root.root));
    const block = renderRequirementBlock({ ...resolvedInput, id });
    const insertLine = findRequirementsAppendLine(file.lines);
    const lines = insertLine > file.lines.length ? ["", ...block] : [...block, ""];
    const plan = createPatchPlan(file, [insertLinesOperation(file, insertLine, lines)]);
    try {
      const dryRun = input.dryRun ?? false;
      const applied = await applyPatchPlan(plan, { dryRun });
      const rollup = applied.written ? await syncIndexRollupsAfterWrite(root) : undefined;
      // @req FR-NODE-287 AC-5 — a creation that is not verified warns as add_verification_evidence does.
      const evidenceWarnings = judgeWrittenEvidence(root.root, { id, filePath: file.relativePath }, renderedEvidenceRows(resolvedInput)).warnings;
      const mergedDiagnostics = [...headRemovedDiagnostics(id, withoutHead.headRemoved), ...diagnostics, ...evidenceWarnings, ...(rollup?.diagnostics ?? [])];
      return {
        ok: true,
        value: {
          requirementId: id,
          filePath: file.relativePath,
          written: applied.written,
          targetSource,
          record: buildOutputRecord(resolvedInput, id, file.relativePath),
          ...(chosenId === undefined ? {} : { idSource: "caller" as const, idNotice: callerIdNotice(id, acceptedMentions) }),
          ...(acceptedMentions === undefined ? {} : { acceptedMentions })
        },
        diagnostics: mergedDiagnostics,
        diagnosticsSummary: summarizeDiagnostics(mergedDiagnostics),
        patch: summarizePatch(plan, dryRun),
        mutation: mutationEnvelopeFromPlan("add_requirement", plan, dryRun, applied.written),
        ...rollup?.fields
      };
    } catch (error) {
      const staleFailure = stalePatchMutationFailure<AddRequirementOutput>(error, file.relativePath);
      if (staleFailure) return staleFailure;
      throw error;
    }
  }
  return generatedIdConflictFailure(id, path.relative(root.root, filePath).replace(/\\/g, "/"));
}

// FR-NODE-046 — promote_step_requirement mutation.
//
// Promotes a step-scoped requirement into a body scope, inserting the step's pre-minted
// canonical Requirement ID verbatim (no auto-generation) after verifying the id is globally
// unique against the reservation view (HEAD body records). The step block is copied
// byte-for-byte so the promoted body requirement keeps the step's id, title, and content.

/**
 * The refusal of a scope no registered prefix matches: the scopes there are, and the prefix to use when
 * the value is a scope's name, slug or prefix in another case. The prefix stays the only identifier,
 * because the Requirement ID is built from it. @req FR-NODE-324 AC-1 AC-2
 */
export function unknownScopeMessage(scopes: readonly ScopeEntry[], value: string): string {
  const fold = (text: string) => text.trim().toLowerCase();
  const slug = (document: string) => /([^/\\()[\]]+?)\.srs\.md/.exec(document)?.[1]?.replace(/^\d+\./, "") ?? "";
  const listed = scopes.map((scope) => `${scope.prefix} (${scope.scope})`).join(", ");
  const named = scopes.find((scope) => [scope.scope, slug(scope.document), scope.prefix].some((form) => form !== "" && fold(form) === fold(value)));
  return `Unknown scope: ${value}; registered scopes are ${listed === "" ? "none" : listed}${named ? `; use its prefix ${named.prefix}` : ""}`;
}

export interface PromoteStepRequirementInput {
  id: string;
  fromStep: string;
  toScope: string;
  dryRun?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
}

export async function promoteStepRequirement(root: ProjectRoot, input: PromoteStepRequirementInput): Promise<MutationResult<AddRequirementOutput>> {
  return withSrsMutationLock(root, { operation: "promote_step_requirement", dryRun: input.dryRun, ignoreLock: input.ignoreLock, skipLock: input.skipLock }, () => promoteStepRequirementUnlocked(root, input));
}

async function promoteStepRequirementUnlocked(root: ProjectRoot, input: PromoteStepRequirementInput): Promise<MutationResult<AddRequirementOutput>> {
  const workspace = await parseWorkspace(root);

  // Reservation uniqueness: the pre-minted step id must not already exist in the body scope.
  if (workspace.records.some((record) => record.id === input.id)) {
    return mutationFail("MUTATION_DENIED", `Requirement ID already exists in the reservation view: ${input.id}`) as MutationResult<AddRequirementOutput>;
  }

  const stepRecord = (workspace.stepRecords ?? []).find((record) => record.id === input.id && record.stepName === input.fromStep);
  if (!stepRecord) {
    return mutationFail("NOT_FOUND", `Step requirement not found: ${input.id} in step ${input.fromStep}`) as MutationResult<AddRequirementOutput>;
  }
  // @req FR-NODE-312 AC-7 — the id lands verbatim, so it passes the rule a caller-chosen id passes: the
  // target scope's segment, the type's prefix, and no mention in any SRS document but its own step's.
  const stepDirectory = path.posix.dirname(stepRecord.filePath);
  const stepType = isRequirementType(stepRecord.type) ? stepRecord.type : undefined;
  const availability = checkRequirementIdAvailable(workspace, { id: input.id, ...(stepType ? { type: stepType } : {}), scope: input.toScope, ignoreFile: (file) => path.posix.dirname(file) === stepDirectory });
  if (!availability.ok) {
    return mutationFail("MUTATION_DENIED", availability.message) as MutationResult<AddRequirementOutput>;
  }
  if (!stepRecord.markdown) {
    return mutationFail("MUTATION_DENIED", `Step requirement block is empty: ${input.id}`) as MutationResult<AddRequirementOutput>;
  }

  // FR-NODE-074 — evidence gate. A post-hoc SRS promotion without verification
  // evidence reproduces the traceability-loss failure mode, so a tdd-mode flow
  // refuses it outright; other modes keep promoting but surface an advisory
  // warning (enforced-for-mode pattern of the FR-NODE-058 completion gate).
  let advisories: Diagnostic[] = [];
  if ((stepRecord.verificationEvidence ?? []).length === 0) {
    const workMode = await getWorkMode(root);
    if (workMode.mode === "tdd") {
      return mutationFail(
        "EVIDENCE_REQUIRED",
        `Step requirement ${input.id} has no verification evidence; tdd-mode promotion requires at least one evidence entry`
      ) as MutationResult<AddRequirementOutput>;
    }
    advisories = [
      {
        code: "STEP_PROMOTE_NO_EVIDENCE",
        severity: "warning",
        message: `Step requirement ${input.id} was promoted without verification evidence`,
        requirementId: input.id
      }
    ];
  }

  // FR-NODE-174 AC-7 — promotion is the third writer of a body Status row, and it writes the block
  // verbatim. A step block already reading `verified` therefore lands verified with no reference
  // resolution at all, which is the same walk-around the creation path had. Only the `verified` case
  // is gated: any other status is free to land and can be promoted through the guarded transition.
  // Compared case-insensitively so a block reading `Verified` cannot dodge the gate on spelling; the
  // parser does not normalise Status, and an exact match let that through.
  if (String(stepRecord.status ?? "").trim().toLowerCase() === "verified") {
    // @req FR-PARSE-051 AC-5 — the same naming rule as update_status, so promotion is no way around it.
    const unnamed = unnamedNonTestCriteria(stepRecord);
    if (unnamed.length > 0) {
      return mutationFail(
        "MUTATION_DENIED",
        `Cannot promote ${input.id} as verified: non-test criteria ${unnamed.join(", ")} have no evidence row that names them (a row whose Type is not test and whose Covers lists the criterion; all does not name it)`
      ) as MutationResult<AddRequirementOutput>;
    }
    const unresolved = collectEvidenceReferenceIssuesForRecord(root.root, stepRecord);
    if (unresolved.length > 0) {
      return mutationFail("MUTATION_DENIED", describeEvidenceRefusal(unresolved, root.root, "unwritten")) as MutationResult<AddRequirementOutput>;
    }
  }

  const scope = workspace.index.scopes.find((candidate) => candidate.prefix === input.toScope);
  if (!scope) return mutationFail("MUTATION_DENIED", unknownScopeMessage(workspace.index.scopes, input.toScope)) as MutationResult<AddRequirementOutput>;
  let filePath: string;
  try {
    filePath = await resolveScopeDocumentPath(root, scope.document);
  } catch (error) {
    return mutationFail("MUTATION_DENIED", (error as Error).message) as MutationResult<AddRequirementOutput>;
  }

  const promotable = assertPromotableBlock<AddRequirementOutput>("the step requirement block", stepRecord.markdown);
  if (promotable) return promotable;
  // Same order as add_requirement: the rollup sync's feasibility is settled before the promotion writes.
  const rollupRefusal = await checkIndexRollupsWritableAt(root);
  if (rollupRefusal) return mutationFail("MUTATION_DENIED", rollupRefusal) as MutationResult<AddRequirementOutput>;

  const file = findWorkspaceFile(workspace, root, filePath) ?? (await readUtf8File(filePath, root.root));
  const block = stepRecord.markdown.split(/\r?\n/);
  const insertLine = findRequirementsAppendLine(file.lines);
  const lines = insertLine > file.lines.length ? ["", ...block] : [...block, ""];
  const plan = createPatchPlan(file, [insertLinesOperation(file, insertLine, lines)]);
  try {
    const dryRun = input.dryRun ?? false;
    const applied = await applyPatchPlan(plan, { dryRun });
    const rollup = applied.written ? await syncIndexRollupsAfterWrite(root) : undefined;
    return {
      ...mutationOk<AddRequirementOutput>(
        {
          requirementId: input.id,
          filePath: file.relativePath,
          written: applied.written,
          targetSource: "explicit",
          record: stepRecord
        },
        // @req FR-NODE-287 AC-5 — a promotion that is not verified warns as add_verification_evidence does.
        [...advisories, ...judgeWrittenEvidence(root.root, { id: input.id, filePath: file.relativePath }, stepRecord.verificationEvidence).warnings, ...(rollup?.diagnostics ?? [])]
      ),
      patch: summarizePatch(plan, dryRun),
      mutation: mutationEnvelopeFromPlan("promote_step_requirement", plan, dryRun, applied.written),
      ...rollup?.fields
    };
  } catch (error) {
    const staleFailure = stalePatchMutationFailure<AddRequirementOutput>(error, file.relativePath);
    if (staleFailure) return staleFailure;
    throw error;
  }
}
