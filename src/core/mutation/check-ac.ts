import { nonTestCriterionText } from "../parser/ac-parser.js";
import { applyPatchPlan } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { summarizePatch } from "../patch/hunk-summary.js";
import { diagnostic } from "../diagnostic.js";
import type { AcceptanceCriterion, Diagnostic, MutationResult, ProjectRoot, RequirementRecord } from "../types.js";
import { mutationEnvelopeFromPlan, withMutationEnvelope } from "./envelope.js";
import { mutationFail, mutationOk } from "./guards.js";
import { assertEditable } from "./edit-requirement.js";
import { loadRecord } from "./internal.js";
import { acceptanceCriterionLine, criterionTextsWithoutHead, headRemovedDiagnostics, refuseToolOnlyMarkers, withoutOwnHead } from "./render-requirement.js";
import { withSrsMutationLock } from "./srs-lock.js";

/** @req FR-NODE-243 AC-4 — the refusal for a named expired criterion, or undefined when none is named. */
function expiredAmong(record: RequirementRecord, acIds: readonly string[]): MutationResult | undefined {
  const named = (record.expiredAcceptanceCriteria ?? []).filter((criterion) => acIds.includes(criterion.id));
  if (named.length === 0) return undefined;
  return mutationFail("MUTATION_DENIED", `${named.map((criterion) => criterion.id).join(", ")} ${named.length === 1 ? "is" : "are"} expired; an expired criterion cannot be checked or edited`);
}

export interface SetAcCheckedInput {
  id: string;
  acIds: string[];
  checked: boolean;
  dryRun?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
}

export async function setAcceptanceCriteriaChecked(root: ProjectRoot, input: SetAcCheckedInput): Promise<MutationResult> {
  return withSrsMutationLock(root, { operation: "check_acceptance_criteria", dryRun: input.dryRun, ignoreLock: input.ignoreLock, skipLock: input.skipLock }, () => setAcceptanceCriteriaCheckedUnlocked(root, input));
}

async function setAcceptanceCriteriaCheckedUnlocked(root: ProjectRoot, input: SetAcCheckedInput): Promise<MutationResult> {
  const loaded = await loadRecord(root, input.id);
  if (!loaded) return mutationFail("NOT_FOUND", `Requirement not found: ${input.id}`);
  // @req FR-NODE-243 AC-4 — an expired criterion's box is frozen history; `all` reaches live ones only.
  const expired = expiredAmong(loaded.record, input.acIds);
  if (expired) return expired;
  const all = input.acIds.includes("all");
  const selected = loaded.record.acceptanceCriteria.filter((criterion) => all || input.acIds.includes(criterion.id));
  if (selected.length === 0) return mutationFail("MUTATION_DENIED", "No matching Acceptance Criteria");
  const operations: PatchOperation[] = selected.map((criterion) => {
    const original = loaded.file.lines[criterion.line - 1] ?? "";
    return {
      type: "replaceLine",
      line: criterion.line,
      original,
      replacement: original.replace(/-\s+\[( |x|X)]/, `- [${input.checked ? "x" : " "}]`)
    };
  });
  const dryRun = input.dryRun ?? false;
  const plan = createPatchPlan(loaded.file, operations);
  const applied = await applyPatchPlan(plan, { dryRun });
  return withMutationEnvelope(
    mutationOk({ id: input.id, acIds: selected.map((criterion) => criterion.id), checked: input.checked, written: applied.written }),
    mutationEnvelopeFromPlan("check_acceptance_criteria", plan, dryRun, applied.written)
  );
}

// FR-NODE-041 — edit_acceptance_criteria mutation.
//
// Replaces the prose text of a single targeted acceptance criterion, preserving its
// checked/unchecked state and its `AC-N:` id prefix, and leaving sibling criteria and every
// other section (Requirement statement, Trace Links, …) byte-for-byte intact. `text` is
// written verbatim onto the AC line, so it is rejected (USAGE, no write) when empty or carrying
// a newline / control character that would corrupt the row (FND-005).

// eslint-disable-next-line no-control-regex
const AC_UNSAFE_TEXT_RE = /[\x00-\x1F\x7F]/;

/**
 * @req FR-NODE-041 AC-4 · FR-MCP-072 AC-3 · FR-NODE-307 AC-2 — the text rules a criterion written
 * verbatim onto its line must pass; edit and append share them. Length is not one of them: every
 * criterion write route takes the same text, and a long criterion is the SRS-W083 warning.
 */
function refuseUnsafeCriterionText(text: string): MutationResult | undefined {
  if (typeof text !== "string" || text.length === 0) return mutationFail("USAGE", "text is required");
  if (AC_UNSAFE_TEXT_RE.test(text)) return mutationFail("USAGE", "text contains forbidden newline or control characters");
  return refuseToolOnlyMarkers("text", [text]);
}

/** @req FR-NODE-331 AC-1 AC-2 AC-3 — the caller's text as it goes onto the line of `acId`, its own head removed. */
function textForCriterion(acId: string, text: string): { ok: true; text: string; headRemoved: string[] } | { ok: false; failure: MutationResult } {
  const withoutHead = criterionTextsWithoutHead("text", [{ acId, text }]);
  if (!withoutHead.ok) return withoutHead;
  const written = withoutHead.texts[0] ?? "";
  const forged = refuseToolOnlyMarkers("text", [written]);
  return forged ? { ok: false, failure: forged } : { ok: true, text: written, headRemoved: withoutHead.headRemoved };
}

/** The sentence as a reader compares it: outer spacing dropped, every run of spacing one space. */
function sentenceOf(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/**
 * @req FR-NODE-337 AC-1 AC-2 — a checked criterion keeps its tick when its sentence changes, so the
 * evidence that ticked it may not cover the new sentence; the caller is told which steps settle that.
 */
function rewordedCheckedDiagnostics(requirementId: string, criterion: AcceptanceCriterion, written: string): Diagnostic[] {
  // Both sides drop the criterion's own head once, so repairing or resending a line that repeats it (SRS-W084) keeps the sentence.
  if (!criterion.checked || sentenceOf(withoutOwnHead(criterion.id, criterion.text)) === sentenceOf(withoutOwnHead(criterion.id, written))) return [];
  const acId = criterion.id;
  return [
    diagnostic(
      "SRS-W086",
      "warning",
      `${requirementId} ${acId} is checked and its sentence changed; the tick stays. Check that the existing evidence covers the new sentence. ` +
        `If it does not, untick it with speckiwi uncheck-ac ${requirementId} ${acId} or check_acceptance_criteria with checked: false, add evidence that covers it and tick it again; ` +
        `if the meaning changed, record a Change Note.`,
      { requirementId }
    )
  ];
}

export interface EditAcceptanceCriteriaInput {
  id: string;
  acId: string;
  text: string;
  dryRun?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
}

export async function editAcceptanceCriteria(root: ProjectRoot, input: EditAcceptanceCriteriaInput): Promise<MutationResult> {
  return withSrsMutationLock(root, { operation: "edit_acceptance_criteria", dryRun: input.dryRun, ignoreLock: input.ignoreLock, skipLock: input.skipLock }, () => editAcceptanceCriteriaUnlocked(root, input));
}

async function editAcceptanceCriteriaUnlocked(root: ProjectRoot, input: EditAcceptanceCriteriaInput): Promise<MutationResult> {
  const unsafe = refuseUnsafeCriterionText(input.text);
  if (unsafe) return unsafe;
  const text = textForCriterion(input.acId, input.text);
  if (!text.ok) return text.failure;

  const loaded = await loadRecord(root, input.id);
  if (!loaded) return mutationFail("NOT_FOUND", `Requirement not found: ${input.id}`);
  // @req FR-NODE-041 AC-5 — a verified criterion changes only through demote, edit and re-promotion.
  const verified = assertEditable(loaded.record);
  if (verified) return verified;
  const expired = expiredAmong(loaded.record, [input.acId]);
  if (expired) return expired;
  const criterion = loaded.record.acceptanceCriteria.find((entry) => entry.id === input.acId);
  if (!criterion) return mutationFail("MUTATION_DENIED", `Acceptance Criterion not found: ${input.acId}`);

  const original = loaded.file.lines[criterion.line - 1];
  if (original === undefined) return mutationFail("MUTATION_DENIED", "Acceptance Criterion line is outside file");
  const marker = `${criterion.id}:`;
  const markerIndex = original.indexOf(marker);
  if (markerIndex < 0) return mutationFail("MUTATION_DENIED", `Acceptance Criterion prefix not found for ${input.acId}`);
  const prefix = original.slice(0, markerIndex + marker.length);
  // @req FR-NODE-315 AC-4 — rewording a marked criterion keeps its marker; only its own tool removes it.
  const replacement = `${prefix} ${criterion.nonTest === true ? nonTestCriterionText(text.text) : text.text}`;

  const dryRun = input.dryRun ?? false;
  const plan = createPatchPlan(loaded.file, [{ type: "replaceLine", line: criterion.line, original, replacement }]);
  const applied = await applyPatchPlan(plan, { dryRun });
  return {
    ...withMutationEnvelope(
      mutationOk({ id: input.id, acId: input.acId, written: applied.written }, [
        ...headRemovedDiagnostics(input.id, text.headRemoved),
        ...rewordedCheckedDiagnostics(input.id, criterion, text.text)
      ]),
      mutationEnvelopeFromPlan("edit_acceptance_criteria", plan, dryRun, applied.written)
    ),
    patch: summarizePatch(plan, dryRun)
  };
}

export interface AppendAcceptanceCriterionInput {
  id: string;
  text: string;
  dryRun?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
}

export async function appendAcceptanceCriterion(root: ProjectRoot, input: AppendAcceptanceCriterionInput): Promise<MutationResult> {
  return withSrsMutationLock(root, { operation: "append_acceptance_criterion", dryRun: input.dryRun, ignoreLock: input.ignoreLock, skipLock: input.skipLock }, () => appendAcceptanceCriterionUnlocked(root, input));
}

/**
 * The last 1-based line of the list item that starts at `itemLine`: its indented continuation lines
 * (nested bullets, wrapped text) belong to it, so a new criterion goes after them, not between the
 * criterion and its own detail (FR-MCP-072 AC-2). Blank lines count only when indented text follows.
 */
function endOfListItem(lines: readonly string[], itemLine: number): number {
  let end = itemLine;
  for (let index = itemLine; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "") continue;
    if (!/^\s/.test(line)) break;
    end = index + 1;
  }
  return end;
}

/**
 * @req FR-MCP-072 AC-2 — appends one unchecked criterion after the last criterion line, numbered one
 * above the highest number the block has ever used, expired criteria included (SRS-MD §21.2-3), so no
 * number an old test or `Covers` cell cites comes back meaning something else.
 */
async function appendAcceptanceCriterionUnlocked(root: ProjectRoot, input: AppendAcceptanceCriterionInput): Promise<MutationResult> {
  const unsafe = refuseUnsafeCriterionText(input.text);
  if (unsafe) return unsafe;

  const loaded = await loadRecord(root, input.id);
  if (!loaded) return mutationFail("NOT_FOUND", `Requirement not found: ${input.id}`);
  const verified = assertEditable(loaded.record);
  if (verified) return verified;
  const criteria = [...loaded.record.acceptanceCriteria, ...(loaded.record.expiredAcceptanceCriteria ?? [])];
  if (criteria.length === 0) {
    return mutationFail("MUTATION_DENIED", `${input.id} has no acceptance criterion line to append after; write the list with replace_acceptance_criteria`);
  }
  const acId = `AC-${Math.max(...criteria.map((criterion) => Number(criterion.id.slice("AC-".length)))) + 1}`;
  const text = textForCriterion(acId, input.text);
  if (!text.ok) return text.failure;
  const lastLine = endOfListItem(loaded.file.lines, Math.max(...criteria.map((criterion) => criterion.line)));

  const dryRun = input.dryRun ?? false;
  const plan = createPatchPlan(loaded.file, [
    { type: "insertLines", line: lastLine + 1, lines: [acceptanceCriterionLine(acId, text.text, false)], expectedBefore: loaded.file.lines[lastLine - 1] ?? "" }
  ]);
  const applied = await applyPatchPlan(plan, { dryRun });
  return {
    ...withMutationEnvelope(
      mutationOk({ id: input.id, acId, written: applied.written }, headRemovedDiagnostics(input.id, text.headRemoved)),
      mutationEnvelopeFromPlan("append_acceptance_criterion", plan, dryRun, applied.written)
    ),
    patch: summarizePatch(plan, dryRun)
  };
}
