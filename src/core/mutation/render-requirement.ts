import { renderHeadingLine } from "../parser/heading-render.js";
import { TYPE_PREFIX, type ChangeNoteRow, type EvidenceRow, type RequirementStatus, type RequirementType, type TraceLink } from "../types.js";
import { todayStamp } from "../date-stamp.js";
import { isExpiredCriterionText, isNonTestCriterionText } from "../parser/ac-parser.js";
import type { Diagnostic, MutationResult } from "../types.js";
import { diagnostic } from "../diagnostic.js";
import { mutationFail } from "./guards.js";

export const DEFAULT_REQUIREMENT_STABILITY = "draft";

/** A seeded Trace row's cells as the block writes them, with an omitted cell's default filled in. */
export function traceRowCells(row: Partial<TraceLink>): { type: string; reference: string; relation: string; notes: string } {
  return { type: row.type ?? "Requirement", reference: row.reference ?? "", relation: row.relation ?? "related_to", notes: row.notes ?? "-" };
}

export interface RenderRequirementInput {
  id: string;
  type: RequirementType;
  target: string;
  title: string;
  statement: string;
  acceptanceCriteria: string[];
  checkedAcceptanceCriteria?: string[];
  status?: RequirementStatus;
  priority?: string;
  tags?: string[];
  risk?: string;
  stability?: string;
  verificationMethod?: string;
  githubIssue?: string;
  relatedDocs?: string[];
  rationale?: string;
  implementationNotes?: string;
  research?: string;
  /** The Change Notes rows; absent, the one default `Created | add-requirement` row. @req FR-NODE-305 AC-1 */
  changeNotes?: readonly ChangeNoteRow[] | undefined;
  evidence?: Array<Partial<EvidenceRow>>;
  trace?: Array<Partial<TraceLink>>;
}

/**
 * @req FR-NODE-243 AC-1 @req FR-NODE-315 AC-4 — the guard every acceptance-criterion text writer
 * calls. Text in the expired grammar would expire the criterion with any date, no Change Notes reason
 * and possibly no live criterion left; text in the non-test grammar would take the criterion out of
 * the test-sufficiency gaps with no recorded reason. Only their own tools write either marker.
 */
export function refuseToolOnlyMarkers<T = void>(label: string, texts: readonly string[]): MutationResult<T> | undefined {
  if (texts.some(isExpiredCriterionText)) {
    return mutationFail("USAGE", `${label} is written in the expired-criterion grammar; expire a criterion with expire_acceptance_criterion instead`) as MutationResult<T>;
  }
  if (texts.some(isNonTestCriterionText)) {
    return mutationFail(
      "USAGE",
      `${label} is written in the non-test marker grammar; mark a criterion with mark_acceptance_criterion_non_test (CLI mark-ac-non-test) instead`
    ) as MutationResult<T>;
  }
  return undefined;
}

/** The rows a new block's Change Notes holds: the given ones, or the one default creation row. */
export function defaultChangeNotes(rows: readonly ChangeNoteRow[] | undefined): readonly ChangeNoteRow[] {
  return rows ?? [{ date: todayStamp(), change: "Created", reason: "add-requirement" }];
}

function linesOrDash(value?: string): string[] {
  if (!value) return ["- -"];
  return value.split(/\r?\n/).map((line) => (line.startsWith("- ") ? line : `- ${line}`));
}

/** One acceptance-criterion line, the shape every writer of a criterion uses. @req FR-MCP-072 AC-2 */
export function acceptanceCriterionLine(acId: string, text: string, checked: boolean): string {
  return `- [${checked ? "x" : " "}] ${acId}: ${text}`;
}

const LEADING_CRITERION_HEAD = /^\s*AC-(\d+):\s*/;

function numberOfCriterion(acId: string): number {
  return Number(acId.slice("AC-".length));
}

/** The text with a leading head naming `acId` removed once; any other text is returned as it is. */
export function withoutOwnHead(acId: string, text: string): string {
  const head = LEADING_CRITERION_HEAD.exec(text);
  return head !== null && Number(head[1]) === numberOfCriterion(acId) ? text.slice(head[0].length) : text;
}

/** One criterion a writer is about to put on a line: the id the tool gives it and the caller's text. */
export interface CriterionToWrite {
  readonly acId: string;
  readonly text: string;
}

/**
 * @req FR-NODE-331 AC-1 AC-2 AC-3 — the one rule every acceptance-criterion writer applies to the
 * caller's text before it builds the line. The tool writes the `AC-<n>:` head itself, so a head that
 * repeats the id is removed (the caller copied an intent.md line) and one naming another id is refused:
 * removing it would guess which number was meant, and keeping it binds `Covers` cells and test
 * citations to the wrong criterion.
 */
export function criterionTextsWithoutHead<T = void>(
  label: string,
  criteria: readonly CriterionToWrite[]
): { ok: true; texts: string[]; headRemoved: string[] } | { ok: false; failure: MutationResult<T> } {
  const texts: string[] = [];
  const headRemoved: string[] = [];
  for (const { acId, text } of criteria) {
    const head = typeof text === "string" ? LEADING_CRITERION_HEAD.exec(text) : null;
    if (head === null) {
      texts.push(text);
      continue;
    }
    const sent = `AC-${head[1]}`;
    if (Number(head[1]) !== numberOfCriterion(acId)) {
      return {
        ok: false,
        failure: mutationFail(
          "USAGE",
          `${label} begins with the head ${sent}:, but the tool writes this criterion as ${acId}; the tool writes the head itself, so send the text without the head`
        ) as MutationResult<T>
      };
    }
    const rest = text.slice(head[0].length);
    if (rest.trim() === "") return { ok: false, failure: mutationFail("USAGE", `${label} is empty once its ${acId}: head is removed; text is required`) as MutationResult<T> };
    texts.push(rest);
    headRemoved.push(acId);
  }
  return { ok: true, texts, headRemoved };
}

/** @req FR-NODE-331 AC-1 — tells the caller the head it sent was the tool's to write, one per criterion. */
export function headRemovedDiagnostics(requirementId: string, acIds: readonly string[]): Diagnostic[] {
  return acIds.map((acId) =>
    diagnostic(
      "SRS-W085",
      "info",
      `${requirementId} ${acId}: the text began with its own head ${acId}:, which the tool writes; the head was removed once`,
      { requirementId }
    )
  );
}

/**
 * @req FR-NODE-331 AC-4 — whether `checked` names the criterion, by its id or by its text. `writtenText`
 * is the text as it goes on the line, its own head already removed once, so it is not stripped again;
 * an entry matches as sent or with its own head removed once, which is how the criterion was sent.
 */
export function isCriterionChecked(checked: readonly string[], acId: string, writtenText: string): boolean {
  return checked.some((entry) => entry === acId || entry === writtenText || withoutOwnHead(acId, entry) === writtenText);
}

export function renderRequirementBlock(input: RenderRequirementInput): string[] {
  const checked = input.checkedAcceptanceCriteria ?? [];
  // @req FR-NODE-094 — the marker states the stability, not how the requirement arrived at it.
  // Rendering a bare heading here while update_stability renders the marker for the same value made
  // the marker a provenance signal, which is the opposite of the job §30.2 gives it.
  const stability = input.stability ?? DEFAULT_REQUIREMENT_STABILITY;
  const metadata = [
    ["Type", input.type],
    ["Target", input.target],
    ["Status", input.status ?? "planned"],
    ["Priority", input.priority ?? "medium"],
    ["Tags", (input.tags ?? []).join(", ") || "-"],
    ["Risk", input.risk ?? "medium"],
    ["Stability", stability],
    ["Verification Method", input.verificationMethod ?? "test"],
    ["GitHub Issue", input.githubIssue ?? "-"],
    ["Related Docs", (input.relatedDocs ?? []).join(", ") || "-"]
  ];
  const acLines = input.acceptanceCriteria.map((criterion, index) => {
    const acId = `AC-${index + 1}`;
    return acceptanceCriterionLine(acId, criterion, isCriterionChecked(checked, acId, criterion));
  });
  const evidenceRows = (input.evidence ?? []).map(
    (row, index) => `| ${row.id ?? `VE-${index + 1}`} | ${row.type ?? "test"} | ${row.reference ?? ""} | ${row.covers ?? "all"} | ${row.notes ?? "-"} |`
  );
  const traceRows = (input.trace ?? []).map(traceRowCells).map((row) => `| ${row.type} | ${row.reference} | ${row.relation} | ${row.notes} |`);
  return [
    renderHeadingLine({ id: input.id, title: input.title, ...(stability === "draft" ? { marker: "DRAFT" as const } : {}) }),
    "",
    "| Field | Value |",
    "| --- | --- |",
    ...metadata.map(([field, value]) => `| ${field} | ${value} |`),
    "",
    "#### Requirement",
    "",
    input.statement,
    "",
    "#### Rationale",
    "",
    ...(input.rationale ? [input.rationale] : ["-"]),
    "",
    "#### Acceptance Criteria",
    "",
    ...acLines,
    "",
    "#### Verification Evidence",
    "",
    "| Evidence ID | Type | Reference | Covers | Notes |",
    "| --- | --- | --- | --- | --- |",
    ...evidenceRows,
    "",
    "#### Trace Links",
    "",
    "| Type | Reference | Relation | Notes |",
    "| --- | --- | --- | --- |",
    ...traceRows,
    "",
    "#### Research / Analysis",
    "",
    ...linesOrDash(input.research),
    "",
    "#### Implementation Notes",
    "",
    ...linesOrDash(input.implementationNotes),
    "",
    "#### Change Notes",
    "",
    "| Date | Change | Reason |",
    "| --- | --- | --- |",
    ...defaultChangeNotes(input.changeNotes).map((row) => `| ${row.date} | ${row.change} | ${row.reason} |`)
  ];
}

export function prefixForType(type: RequirementType): string {
  return TYPE_PREFIX[type];
}
