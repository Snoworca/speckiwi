import type { ParsedWorkspace, RequirementRecord, RequirementType, TextFile } from "../types.js";
import { prefixForType } from "./render-requirement.js";

/** SRS-MD Rules §11.2. */
const REQUIREMENT_ID_RE = /^(FR|NFR|IR|DR|SEC|PERF|REL|OBS|OPS|MIG|CON)-([A-Z0-9][A-Z0-9-]{1,24})-([0-9]{3,4})$/;

export type RequirementIdCheck = "format" | "type-prefix" | "scope" | "in-use" | "accept-mention";

export interface RequirementIdRequest {
  id: string;
  /** The requirement's type; without one (a block whose Type cell is not a known type) only the prefix check is skipped. */
  type?: RequirementType;
  scope: string;
  /** Files whose mentions do not count: the step document a promotion copies the block from. */
  ignoreFile?: (relativePath: string) => boolean;
  /**
   * `<filePath>:<line>` of each mention the caller checked: such a mention counts as unused when it is a
   * text line inside another requirement block. Only add_requirement's chosen id passes it. @req FR-NODE-353 AC-1 AC-5
   */
  acceptMentions?: readonly string[];
}

/** What an SRS line that mentions the number is. @req FR-NODE-329 AC-1 */
export const REQUIREMENT_ID_MENTION_KINDS = ["heading", "discarded-heading", "text"] as const;

export type RequirementIdMentionKind = (typeof REQUIREMENT_ID_MENTION_KINDS)[number];

export interface RequirementIdMention {
  filePath: string;
  line: number;
  kind: RequirementIdMentionKind;
  /** The line, trimmed and cut to {@link EXCERPT_LIMIT} characters. */
  excerpt: string;
  /** Why the mention cannot be accepted, present only when the caller listed accepted mentions. @req FR-NODE-353 AC-2 */
  notAccepted?: string;
}

/** Why a mentioned number cannot be chosen. @req FR-NODE-329 AC-3 */
export const REQUIREMENT_ID_IN_USE_REASON =
  "A number an SRS document already uses cannot be chosen: an old mention of it would then silently point at the new requirement (SRS-MD Rules §11.4, FR-NODE-316).";

/** The order that works when every mention is prose. @req FR-NODE-329 AC-4 */
export const REQUIREMENT_ID_FORWARD_REFERENCE_HINT =
  "If the mention is a forward reference to the requirement you are creating, create it first and add the reference afterwards, or remove the mention, create the requirement, then restore it; for two requirements that refer to each other, create A, then B referring to A, then add the reference to B to A.";

/**
 * The tool that edits each block section a text mention can sit in. A section not named here gets no
 * tool, so the hint never names one that cannot edit it. @req FR-NODE-329 AC-4
 */
export const REQUIREMENT_ID_SECTION_TOOLS: Readonly<Record<string, string>> = {
  Requirement: "edit_requirement_fields (statement)",
  Rationale: "append_section_note (section: rationale, mode: replace, confirmReplace: true)",
  "Acceptance Criteria": "edit_acceptance_criterion",
  "Change Notes": "edit_requirement_table_rows (section: change_notes)"
};

/** The note the CLI `--requirement-id` help and the MCP `requirementId` description share. @req FR-NODE-329 AC-6 */
export const REQUIREMENT_ID_OPTION_NOTE =
  "A number another requirement's text already mentions counts as used: create the requirement first, then add the reference.";

/** The note the CLI `--accept-mention` help and the MCP `acceptMentions` description share. @req FR-NODE-353 AC-6 */
export const ACCEPT_MENTIONS_OPTION_NOTE =
  "<filePath>:<line> of a forward mention of the chosen requirementId that you checked; only a text line inside another requirement block can be accepted, every other mention still refuses the number.";

export type RequirementIdAvailability =
  | { ok: true; acceptedMentions?: RequirementIdMention[] }
  | { ok: false; check: RequirementIdCheck; message: string; filePath?: string; line?: number; mentions?: RequirementIdMention[] };

/**
 * Every SRS document of the checkout as text: the index, the scope documents, the completed-work
 * file, the appendix, the completed-work history file and the step documents. A Requirement ID
 * anywhere in them — a heading, a discarded or superseded block, a Trace cell, an expiry marker, a
 * Completed Work Log row — has been used, so a caller may not choose it.
 */
function documentsOf(workspace: ParsedWorkspace): TextFile[] {
  return [...workspace.files, ...(workspace.completedWorkLogFile ? [workspace.completedWorkLogFile] : []), ...(workspace.stepFiles ?? [])];
}

const EXCERPT_LIMIT = 160;
/** How many mentions the message itself lists; the diagnostic lists them all. @req FR-NODE-329 AC-2 */
const MESSAGE_MENTIONS = 3;

/**
 * Every mention of the same number in the same series, in document and line order: FR-ARCH-0001 is the
 * number FR-ARCH-001 holds, since the generator and the status cache count both as 1, so the number is
 * compared, not the spelling. The in-use verdict is whether this list is empty; the list itself only
 * explains a refusal. @req FR-NODE-329 AC-1 AC-2 AC-5
 */
function mentionsOf(workspace: ParsedWorkspace, series: string, number: number, ignoreFile: (relativePath: string) => boolean): RequirementIdMention[] {
  const token = new RegExp(`(?<![A-Za-z0-9-])${series}-([0-9]{3,4})(?![0-9])`, "g");
  // @req FR-NODE-329 AC-1 — the parser decides which lines are block headings; nothing here guesses it.
  const headings = new Map([...workspace.records, ...(workspace.stepRecords ?? [])].map((record) => [`${record.filePath}:${record.headingLine}`, record] as const));
  const mentions: RequirementIdMention[] = [];
  for (const file of documentsOf(workspace)) {
    if (ignoreFile(file.relativePath)) continue;
    file.lines.forEach((text, index) => {
      if (![...text.matchAll(token)].some((match) => Number.parseInt(match[1] ?? "", 10) === number)) return;
      const line = index + 1;
      mentions.push({ filePath: file.relativePath, line, kind: mentionKind(headings.get(`${file.relativePath}:${line}`), series, number), excerpt: excerptOf(text) });
    });
  }
  return mentions;
}

/**
 * The heading of a parsed block that declares this number, live or discarded; any other line, another
 * block's heading that names the number or a title that is no block included, is text. @req FR-NODE-329 AC-1
 */
function mentionKind(block: RequirementRecord | undefined, series: string, number: number): RequirementIdMentionKind {
  const declared = block === undefined ? null : new RegExp(`^${series}-([0-9]{3,4})$`).exec(block.id);
  if (declared === null || Number.parseInt(declared[1] ?? "", 10) !== number) return "text";
  return block?.status === "discarded" ? "discarded-heading" : "heading";
}

function excerptOf(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= EXCERPT_LIMIT ? trimmed : `${trimmed.slice(0, EXCERPT_LIMIT - 1)}…`;
}

const KIND_LABELS: Record<RequirementIdMentionKind, string> = { heading: "heading", "discarded-heading": "discarded heading", text: "text mention" };

/**
 * The section of a body requirement block a line lies in, by the parser's block range and section
 * heading lines. Step blocks are left out: the section tools find body requirements only.
 */
function sectionOf(workspace: ParsedWorkspace, mention: RequirementIdMention): string | undefined {
  const block = workspace.records.find(
    (record) => record.filePath === mention.filePath && (record.blockStartLine ?? Infinity) <= mention.line && mention.line <= (record.blockEndLine ?? -Infinity)
  );
  const starts = Object.entries(block?.sectionLines ?? {}).filter(([, line]) => line < mention.line);
  return starts.sort(([, a], [, b]) => b - a)[0]?.[0];
}

/** ` To edit those mentions: <section> with <tool>; …` for the sections that have a tool, in first-mention order. @req FR-NODE-329 AC-4 */
function sectionTools(workspace: ParsedWorkspace, mentions: readonly RequirementIdMention[]): string {
  const sections = [...new Set(mentions.map((mention) => sectionOf(workspace, mention)))].filter((section): section is string => section !== undefined && section in REQUIREMENT_ID_SECTION_TOOLS);
  return sections.length === 0 ? "" : ` To edit those mentions: ${sections.map((section) => `${section} with ${REQUIREMENT_ID_SECTION_TOOLS[section]}`).join("; ")}.`;
}

/** `it already appears at <file>:<line> (<kind>: "<excerpt>"), …`, the reason, and the order when every mention is prose. */
function inUseDetail(workspace: ParsedWorkspace, mentions: readonly RequirementIdMention[]): string {
  const shown = mentions.slice(0, MESSAGE_MENTIONS).map((mention) => `${mention.filePath}:${mention.line} (${KIND_LABELS[mention.kind]}: "${mention.excerpt}")`);
  const more = mentions.length > MESSAGE_MENTIONS ? `, and ${mentions.length - MESSAGE_MENTIONS} more` : "";
  const order = mentions.every((mention) => mention.kind === "text") ? ` ${REQUIREMENT_ID_FORWARD_REFERENCE_HINT}${sectionTools(workspace, mentions)}` : "";
  return `it already appears at ${shown.join("; ")}${more}. ${REQUIREMENT_ID_IN_USE_REASON}${order}`;
}

/**
 * @req FR-NODE-312 AC-1 AC-2 AC-7 — the one rule for an id a caller names: `add_requirement`'s
 * `requirementId`, a promoted step requirement's id and the collision repair's replacement id. It is
 * well formed, its prefix is the type's, its scope segment is the scope's, and no SRS document of this
 * checkout mentions it. A number below the series maximum is fine; only a number some document has
 * used is not. Other branches and worktrees are not read — that limit is the caller's to report.
 */
export function checkRequirementIdAvailable(workspace: ParsedWorkspace, request: RequirementIdRequest): RequirementIdAvailability {
  const { id, type, scope } = request;
  const match = REQUIREMENT_ID_RE.exec(id);
  if (!match) return unavailable(id, "format", "it does not match the Requirement ID pattern of SRS-MD Rules §11.2, such as FR-AUTH-001");
  if (type !== undefined && match[1] !== prefixForType(type)) return unavailable(id, "type-prefix", `a ${type} requirement takes the prefix ${prefixForType(type)}, not ${match[1]}`);
  if (match[2] !== scope) return unavailable(id, "scope", `its scope segment ${match[2]} is not the scope ${scope}`);
  const mentions = mentionsOf(workspace, `${match[1]}-${match[2]}`, Number.parseInt(match[3] ?? "", 10), request.ignoreFile ?? (() => false));
  if (request.acceptMentions !== undefined) return judgeAcceptedMentions(workspace, id, mentions, request.acceptMentions);
  const [first] = mentions;
  if (first) return inUse(workspace, id, mentions, "");
  return { ok: true };
}

function inUse(workspace: ParsedWorkspace, id: string, mentions: RequirementIdMention[], suffix: string): RequirementIdAvailability {
  const [first] = mentions;
  return { ...unavailable(id, "in-use", `${inUseDetail(workspace, mentions)}${suffix}`), ...(first ? { filePath: first.filePath, line: first.line } : {}), mentions };
}

const POSITION_RE = /^(.+):([1-9][0-9]*)$/;

/**
 * The caller's list against the mentions: every listed position must be a mention, and every mention
 * must be a listed text line inside a requirement block (another block, since the id has none yet). One
 * mention that fails refuses the number as before, each failing mention carrying its reason.
 * @req FR-NODE-353 AC-1 AC-2 AC-3
 */
function judgeAcceptedMentions(workspace: ParsedWorkspace, id: string, mentions: RequirementIdMention[], accept: readonly string[]): RequirementIdAvailability {
  const listed = new Set<string>();
  for (const entry of accept) {
    const position = POSITION_RE.exec(entry.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, ""));
    if (!position) return unavailable(id, "accept-mention", `acceptMentions entries are <filePath>:<line>, not "${entry}"`);
    const key = `${position[1]}:${Number.parseInt(position[2] ?? "", 10)}`;
    if (!mentions.some((mention) => `${mention.filePath}:${mention.line}` === key)) {
      return unavailable(id, "accept-mention", `acceptMentions names ${key}, which does not mention ${id}; positions are paths relative to the project root, as a refusal names them`);
    }
    listed.add(key);
  }
  const judged = mentions.map((mention) => {
    const reason = notAcceptedReason(workspace, mention, listed);
    return reason === undefined ? mention : { ...mention, notAccepted: reason };
  });
  const refused = judged.filter((mention) => mention.notAccepted !== undefined);
  if (refused.length === 0) return { ok: true, acceptedMentions: mentions };
  return inUse(workspace, id, judged, ` Not accepted: ${refused.map((mention) => `${mention.filePath}:${mention.line} (${mention.notAccepted})`).join("; ")}.`);
}

function notAcceptedReason(workspace: ParsedWorkspace, mention: RequirementIdMention, listed: ReadonlySet<string>): string | undefined {
  if (mention.kind !== "text") return `a ${KIND_LABELS[mention.kind]}`;
  const blocks = [...workspace.records, ...(workspace.stepRecords ?? [])].filter((record) => record.filePath === mention.filePath);
  // §11.4 item 8: a heading is always a use, another block's heading that names the number in its title included.
  if (blocks.some((record) => record.headingLine === mention.line)) return "another requirement's heading";
  const insideBlock = blocks.some((record) => (record.blockStartLine ?? Infinity) <= mention.line && mention.line <= (record.blockEndLine ?? -Infinity));
  if (!insideBlock) return "outside every requirement block";
  return listed.has(`${mention.filePath}:${mention.line}`) ? undefined : "not listed in acceptMentions";
}

/** The last number SRS-MD Rules §11.2 allows in a Requirement ID (`[0-9]{3,4}`). */
const LAST_REQUIREMENT_NUMBER = 9999;

/**
 * @req FR-NODE-316 AC-1 AC-2 AC-4 — the one allocator of a fresh Requirement ID in a series such as
 * `FR-ARCH`: above the series maximum, the lowest number the in-use rule above finds free, so a number
 * an SRS document already mentions is skipped and allocation and the caller-chosen check cannot
 * disagree. Null when no number up to 9999 is free: the pattern allows no further number.
 */
export function nextFreeRequirementId(workspace: ParsedWorkspace, series: string, scope: string): string | null {
  const own = new RegExp(`^${series.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-([0-9]{3,4})$`);
  const used = workspace.records.map((record) => own.exec(record.id)?.[1]).flatMap((value) => (value === undefined ? [] : [Number.parseInt(value, 10)]));
  for (let number = Math.max(0, ...used) + 1; number <= LAST_REQUIREMENT_NUMBER; number += 1) {
    const id = `${series}-${String(number).padStart(3, "0")}`;
    if (checkRequirementIdAvailable(workspace, { id, scope }).ok) return id;
  }
  return null;
}

/** @req FR-NODE-316 AC-4 — why nextFreeRequirementId found nothing, said once for every caller. */
export function noFreeRequirementIdMessage(series: string): string {
  return `No Requirement ID can be allocated in the series ${series}: no number above the series maximum up to 9999 is free, or ${series} does not form a valid Requirement ID (SRS-MD Rules §11.2)`;
}

function unavailable(id: string, check: RequirementIdCheck, detail: string): { ok: false; check: RequirementIdCheck; message: string } {
  return { ok: false, check, message: `Requirement ID ${id} is not available (check: ${check}): ${detail}` };
}
