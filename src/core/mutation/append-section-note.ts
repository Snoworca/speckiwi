import { applyPatchPlan } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { acceptedSectionsText, resolveSectionHeading, type AllowedSection } from "../rules/section-allowlist.js";
import type { MutationResult, ProjectRoot } from "../types.js";
import { assertOpensNoBlockBoundary } from "./block-prose.js";
import { mutationEnvelopeFromPlan, mutationNoopEnvelope, withMutationEnvelope } from "./envelope.js";
import { mutationFail, mutationOk } from "./guards.js";
import {
  findSectionBodyRange,
  findSectionInsertionLine,
  loadRecordWithWorkspace
} from "./internal.js";
import { withSrsMutationLock } from "./srs-lock.js";
import { todayStamp } from "../date-stamp.js";

/**
 * FR-MCP-018 — append_section_note mutation.
 * Re-declares MAX/CONTROL constants intentionally (kept in sync with update-status §AC-7).
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/;
/**
 * The bound on ONE appended note, copied from the `update_status.reason` policy it was written to
 * match. It is not a bound on how large a section may be, and applying it before the mode was known
 * made it one: a section whose body already exceeded 500 units could not be re-sent, so the only
 * expressible rewrite was a lossy one. @req FR-NODE-202 AC-2 / AC-6
 */
const MAX_TEXT_LENGTH = 500;

export type AppendSectionMode = "append" | "replace";

const APPEND_SECTION_MODES: readonly AppendSectionMode[] = ["append", "replace"];

function isAppendSectionMode(value: unknown): value is AppendSectionMode {
  return typeof value === "string" && (APPEND_SECTION_MODES as readonly string[]).includes(value);
}

export interface AppendSectionNoteInput {
  id: string;
  section: string;
  text: string;
  mode?: AppendSectionMode;
  /** Lets a `replace` remove at least one item; refused on `append`. @req FR-NODE-270 AC-4 / AC-7 */
  confirmReplace?: boolean;
  dryRun?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
}

export interface AppendSectionNoteOutput {
  id: string;
  section: AllowedSection;
  mode: AppendSectionMode;
  written: boolean;
  /** The number of items a `replace` removes; 0 for an append. @req FR-NODE-270 */
  removedItems: number;
  /** The original lines of those items in document order, never a placeholder or a blank line. */
  removedLines: string[];
}

/**
 * The lines the tool writes into an empty narrative section: `-` into a Rationale, `- -` into a
 * Research / Analysis or Implementation Notes (and the bundled rules template). They hold no note,
 * so counting one would demand confirmation to fill an empty section. @req FR-NODE-270 AC-1
 */
const PLACEHOLDER_LINES: ReadonlySet<string> = new Set(["-", "- -"]);

/**
 * Reads section lines as items, each kept as its original lines. A bullet at column zero starts an
 * item, and so does a non-blank line with no item open above it — at the start of the body or after
 * a blank line. Any other non-blank line continues the open item, because a later line of a
 * multi-line appended note lands at column zero (FR-NODE-174 AC-9). A placeholder closes the open
 * item exactly as a blank line does. @req FR-NODE-270 AC-1
 */
function readItems(lines: readonly string[]): string[][] {
  const items: string[][] = [];
  let open: string[] | undefined;
  for (const line of lines) {
    const trimmed = line.trimEnd();
    if (trimmed === "" || PLACEHOLDER_LINES.has(trimmed)) {
      open = undefined;
      continue;
    }
    if (open === undefined || line.startsWith("- ")) {
      open = [line];
      items.push(open);
    } else {
      open.push(line);
    }
  }
  return items;
}

/**
 * The body lines of a section that holds nothing but placeholders, which the first note replaces; a
 * section with any other line is appended to as before. @req FR-MCP-077 AC-1 AC-2
 */
function placeholderOnlyBody(
  lines: readonly string[],
  range: ReturnType<typeof findSectionBodyRange>
): { startLine: number; endLine: number } | undefined {
  if (!range || range.empty) return undefined;
  const body = lines.slice(range.startLine - 1, range.endLine).map((line) => line.trim());
  return body.every((line) => line === "" || PLACEHOLDER_LINES.has(line)) ? { startLine: range.startLine, endLine: range.endLine } : undefined;
}

function itemKey(item: readonly string[]): string {
  return item.map((line) => line.trimEnd()).join("\n");
}

/**
 * The old items the new text does not carry again. Each new item keeps at most one old item, so a
 * duplicated note written back once still counts its second copy as removed. @req FR-NODE-270 AC-2
 */
function removedItemsOf(oldLines: readonly string[], newLines: readonly string[]): string[][] {
  const unclaimed = readItems(newLines).map(itemKey);
  return readItems(oldLines).filter((item) => {
    const index = unclaimed.indexOf(itemKey(item));
    if (index === -1) return true;
    unclaimed.splice(index, 1);
    return false;
  });
}

/** @req FR-NODE-291 AC-5 — the one wording of the date rule, shared by the CLI help and the MCP description. */
export const APPENDED_NOTE_DATE_RULE =
  "an appended note is stamped with the day's date: when the text starts with that same date and a separator and the rest of that line holds text, the date is written once, and any other date in the text is kept";

/*
 * The separator rule. A separator is spaces or tabs, a `:`, `-` or `—` with a space or tab on both
 * sides, or one of those characters touching the date — except a `-` or `—` touching a bare date,
 * which would read `2026-11-10-01` as a date and a separator. A character with a space on one side
 * only is text, not a separator, so `[D] -1` keeps its `-1`. Each separator takes the spaces or tabs
 * after it. Patterns are tried in order, so a spaced `:`, `-` or `—` wins over the plain spaces.
 */
const AFTER_BARE_DATE = /^(?::[ \t]*|[ \t]+[:\-—][ \t]+|[ \t]+)/;
const AFTER_BRACKETED_DATE = /^(?:[:\-—][ \t]*|[ \t]+[:\-—][ \t]+|[ \t]+)/;
/** Text worth a row: anything on the line but spaces, tabs and separator characters. */
const HOLDS_TEXT = /[^\s:\-—]/;

/**
 * The appended text with a leading copy of the tool's own stamp dropped, so the row carries the date
 * once. Only that same date goes: a different one is the day something happened, not the day the
 * note was written, and stays. The date goes only when the rest of its line holds text, so a line of
 * separators or a line break after the date never pulls the next line up behind the stamp.
 * @req FR-NODE-291 AC-1 AC-2
 */
function withoutLeadingStamp(text: string, stamp: string): string {
  const heads: ReadonlyArray<readonly [string, RegExp]> = [
    [stamp, AFTER_BARE_DATE],
    [`[${stamp}]`, AFTER_BRACKETED_DATE],
    [`(${stamp})`, AFTER_BRACKETED_DATE]
  ];
  for (const [head, separator] of heads) {
    if (!text.startsWith(head)) continue;
    const after = text.slice(head.length);
    const taken = separator.exec(after)?.[0];
    if (taken === undefined) continue;
    const rest = after.slice(taken.length);
    if (HOLDS_TEXT.test(rest.split("\n", 1)[0] ?? "")) return rest;
  }
  return text;
}

export async function appendSectionNote(
  root: ProjectRoot,
  input: AppendSectionNoteInput
): Promise<MutationResult<AppendSectionNoteOutput>> {
  return withSrsMutationLock(root, { operation: "append_section_note", dryRun: input.dryRun, ignoreLock: input.ignoreLock, skipLock: input.skipLock }, () => appendSectionNoteUnlocked(root, input));
}

async function appendSectionNoteUnlocked(
  root: ProjectRoot,
  input: AppendSectionNoteInput
): Promise<MutationResult<AppendSectionNoteOutput>> {
  if (typeof input.text !== "string" || input.text.length === 0) {
    return mutationFail("USAGE", "text is required");
  }
  // The CLI has no enum for `--mode` and casts whatever it was given, so an unrecognised value used
  // to fall through to `replace` — the destructive branch — without a word. The default of a typo is
  // not allowed to be the branch that overwrites. @req FR-NODE-202 AC-7
  if (input.mode !== undefined && !isAppendSectionMode(input.mode)) {
    return mutationFail("USAGE", `unknown mode: ${String(input.mode)} (expected ${APPEND_SECTION_MODES.join(" or ")})`);
  }
  const mode: AppendSectionMode = input.mode ?? "append";
  // A flag that confirms nothing is refused rather than ignored, so a caller passing it by habit
  // learns it did nothing. @req FR-NODE-270 AC-7
  if (mode === "append" && input.confirmReplace === true) {
    return mutationFail("USAGE", "--confirm-replace (confirmReplace) applies to --mode replace only");
  }
  if (mode === "append" && input.text.length > MAX_TEXT_LENGTH) {
    return mutationFail("USAGE", `text exceeds ${MAX_TEXT_LENGTH} UTF-16 code units`);
  }
  if (CONTROL_CHAR_RE.test(input.text)) {
    return mutationFail("USAGE", "text contains forbidden control characters (only TAB/LF/CR allowed)");
  }

  const sectionResult = resolveSectionHeading(input.section);
  if (!sectionResult.ok) {
    // @req FR-MCP-018 AC-3 — every spelling of a structured table gets the same refusal and its tools.
    if (sectionResult.reason === "denied") {
      return mutationFail(
        "MUTATION_DENIED",
        `section '${input.section}' is the ${sectionResult.heading} table, which free text cannot reach; use ${sectionResult.tools.join(" or ")}`
      );
    }
    // @req FR-MCP-018 AC-2 — the refusal names what is taken, so nobody reads the source to find it.
    return mutationFail("USAGE", `unknown section: ${input.section}; section takes ${acceptedSectionsText()}`);
  }
  const heading = sectionResult.heading as "Rationale" | "Research / Analysis" | "Implementation Notes";

  // FR-NODE-174 AC-9 — the text lands in the block verbatim in both modes; `append` only prefixes the
  // FIRST line with the bullet, so every later line reaches column zero exactly as `replace` does.
  const opensSection = assertOpensNoBlockBoundary<AppendSectionNoteOutput>("text", input.text);
  if (opensSection) return opensSection;

  const loaded = await loadRecordWithWorkspace(root, input.id);
  if (!loaded) return mutationFail("NOT_FOUND", `Requirement not found: ${input.id}`);

  const operations: PatchOperation[] = [];
  let removed: string[][] = [];

  if (mode === "append") {
    const insertion = findSectionInsertionLine(loaded.file, loaded.record, heading);
    if (!insertion) return mutationFail("MUTATION_DENIED", `cannot locate insertion point for section '${heading}'`);
    const stamp = todayStamp();
    const noteLine = `- [${stamp}] ${withoutLeadingStamp(input.text, stamp)}`;
    const placeholders = placeholderOnlyBody(loaded.file.lines, findSectionBodyRange(loaded.file, loaded.record, heading));
    if (placeholders) {
      operations.push({ type: "replaceRange", startLine: placeholders.startLine, endLine: placeholders.endLine, lines: [noteLine] });
    } else if (insertion.mode === "append") {
      operations.push({ type: "insertLines", line: insertion.line, lines: [noteLine] });
    } else {
      operations.push({
        type: "insertLines",
        line: insertion.insertAtLine,
        lines: [`#### ${heading}`, "", noteLine, ""]
      });
    }
  } else {
    const range = findSectionBodyRange(loaded.file, loaded.record, heading);
    const textLines = input.text.split(/\r?\n/);
    if (!range) {
      const insertion = findSectionInsertionLine(loaded.file, loaded.record, heading);
      if (!insertion || insertion.mode === "append") {
        return mutationFail("MUTATION_DENIED", `replace mode requires existing section heading for '${heading}'`);
      }
      operations.push({
        type: "insertLines",
        line: insertion.insertAtLine,
        lines: [`#### ${heading}`, "", input.text, ""]
      });
    } else if (range.empty) {
      // Inserted under the heading, so every line already there — the next heading above all —
      // stays as it was. A blank line separates the text from both neighbours. @req FR-NODE-270 AC-11
      const lineAfterHeading = loaded.file.lines[range.headingLine];
      const blankFollows = lineAfterHeading !== undefined && lineAfterHeading.trim() === "";
      operations.push({
        type: "insertLines",
        line: range.headingLine + 1,
        lines: ["", ...textLines, ...(blankFollows ? [] : [""])]
      });
    } else {
      // One range operation, not one `replaceLine` per line. `renderPatchedLines` splices a range,
      // so surplus lines are removed; the per-line form could only blank them, which left a
      // five-line section rewritten to one line holding one line and four empty ones. Splitting the
      // text here also means the envelope reports the shrink — the range it covers against the line
      // count it writes — instead of hiding it inside one replacement string. @req FR-NODE-202 AC-3
      operations.push({
        type: "replaceRange",
        startLine: range.startLine,
        endLine: range.endLine,
        lines: textLines
      });
      removed = removedItemsOf(loaded.file.lines.slice(range.startLine - 1, range.endLine), textLines);
    }
  }

  const dryRun = input.dryRun ?? false;
  // A dry run shows the loss without the flag; a write that would lose a note needs it.
  // @req FR-NODE-270 AC-3 / AC-4
  if (removed.length > 0 && !dryRun && input.confirmReplace !== true) {
    const count = `${removed.length} ${removed.length === 1 ? "item" : "items"}`;
    return mutationFail(
      "USAGE",
      `replace would remove ${count} from ${heading} of ${input.id}; run it with --dry-run to see removedLines, then pass --confirm-replace (MCP confirmReplace: true) to write it`
    );
  }
  const loss = { removedItems: removed.length, removedLines: removed.flat() };

  if (operations.length === 0) {
    return withMutationEnvelope(
      mutationOk({ id: input.id, section: normalizeAllowedSection(heading), mode, written: false, ...loss }),
      mutationNoopEnvelope("append_section_note", loaded.file.relativePath, dryRun)
    );
  }

  const plan = createPatchPlan(loaded.file, operations);
  const applied = await applyPatchPlan(plan, { dryRun });
  return withMutationEnvelope(
    mutationOk({ id: input.id, section: normalizeAllowedSection(heading), mode, written: applied.written, ...loss }),
    mutationEnvelopeFromPlan("append_section_note", plan, dryRun, applied.written)
  );
}

function normalizeAllowedSection(heading: string): AllowedSection {
  if (heading === "Rationale") return "rationale";
  if (heading === "Research / Analysis") return "research";
  return "implementation_notes";
}
