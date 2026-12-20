import { applyPatchPlan } from "../patch/apply-patch.js";
import { createPatchPlan, type PatchOperation } from "../patch/patch-plan.js";
import { parseStepState } from "../parser/index-parser.js";
import { parseMarkdownTable } from "../parser/table.js";
import { parseWorkspace } from "../parser/workspace-parser.js";
import { mutationFail, mutationOk } from "./guards.js";
import { assertSafeStateCell } from "./table-cell.js";
import { CODE_COMMENT_MODES, DEFAULT_CODE_LINE_LIMIT, SIZE_GATE_MODES, WORK_MODES, type CodeCommentMode, type MutationResult, type ProjectRoot, type SizeGateMode, type StepStateMode, type TextFile } from "../types.js";
import { oneOf } from "../closed-values.js";
import { parseCodeLineLimit, STEP_CODE_COMMENTS_RE, STEP_CODE_LINE_LIMIT_RE, STEP_SIZE_GATE_RE } from "../parser/index-parser.js";

// @req FR-NODE-050 @req FR-NODE-071
/**
 * FR-NODE-050 / FR-NODE-071 — work-mode model over docs/spec/steps/state.md.
 *
 * getWorkMode reads the top-of-file work-mode metadata block (the Mode and, for
 * the task-scoped modes vibe and tdd, the Active Task lines above the
 * step-state table) and is fail-open: an absent or invalid state.md (missing
 * file, missing/malformed Mode, or a Mode value outside {sdd, vibe, wait, tdd})
 * yields Mode=wait via parseStepState rather than throwing. setWorkMode
 * persists Mode and, for vibe/tdd, the Active Task name back into that same
 * metadata block.
 */
export interface WorkMode {
  mode: StepStateMode;
  activeTask?: string;
  /** @req IR-CLI-121 AC-4 — the code-comment setting, read from the same block. */
  codeComments: CodeCommentMode;
  /** @req IR-CLI-131 AC-4 — the pre-commit size gate switch and the code line limit, read from the same block. */
  sizeGate: SizeGateMode;
  codeLineLimit: number;
}

export interface SetWorkModeInput {
  mode: StepStateMode;
  activeTask?: string;
  dryRun?: boolean;
}

export interface SetWorkModeValue {
  mode: StepStateMode;
  activeTask?: string;
  written: boolean;
}

// @req FR-NODE-050
/**
 * AC-1 / AC-2 — return the persisted Mode (and, for vibe/tdd, the Active Task)
 * read from the state.md metadata block, falling open to wait when state.md is
 * absent or invalid. parseStepState already encodes the fail-open contract, so an
 * absent stateFile is treated identically to an unparseable one.
 */
export async function getWorkMode(root: ProjectRoot): Promise<WorkMode> {
  const workspace = await parseWorkspace(root);
  const stateFile = workspace.stateFile;
  if (!stateFile) {
    return { mode: "wait", codeComments: "on", sizeGate: "off", codeLineLimit: DEFAULT_CODE_LINE_LIMIT };
  }
  const parsed = parseStepState(stateFile.lines);
  const settings = { codeComments: parsed.codeComments, sizeGate: parsed.sizeGate, codeLineLimit: parsed.codeLineLimit };
  return parsed.activeTask !== undefined && (parsed.mode === "vibe" || parsed.mode === "tdd")
    ? { mode: parsed.mode, activeTask: parsed.activeTask, ...settings }
    : { mode: parsed.mode, ...settings };
}

// @req FR-NODE-050
/** The 1-based exclusive end of the work-mode metadata block: the line above the
 * step-state table header, or the whole file when there is no table. */
function metadataEndLine(stateFile: TextFile): number {
  const table = parseMarkdownTable(stateFile.lines, 0, { skipNonTableLeading: true });
  return table ? table.startLine : stateFile.lines.length + 1;
}

// @req FR-NODE-050
/** First line in [1, limit) whose text matches `prefix` (e.g. "Mode:"), or -1. */
function findMetadataField(stateFile: TextFile, limit: number, regex: RegExp): number {
  for (let line = 1; line < limit; line += 1) {
    if (regex.test(stateFile.lines[line - 1] ?? "")) return line;
  }
  return -1;
}

/**
 * @req FR-MCP-076 AC-2 — the refusal of a mode outside WORK_MODES, for set_work_mode and `speckiwi mode`
 * alike; `undefined` for a mode it takes. The wording is the one both surfaces wrote by hand before.
 */
export function workModeRefusal(mode: string): ReturnType<typeof mutationFail> | undefined {
  if ((WORK_MODES as readonly string[]).includes(mode)) return undefined;
  return mutationFail("INVALID_MODE", `Invalid mode: ${mode} (expected ${workModesText()})`);
}

/** `sdd, vibe, wait, or tdd`, from WORK_MODES: the refusal and the CLI help say it the same way. */
export function workModesText(): string {
  return `${WORK_MODES.slice(0, -1).join(", ")}, or ${WORK_MODES[WORK_MODES.length - 1]}`;
}

// @req FR-NODE-050
/**
 * AC-3 / AC-4 — persist Mode (and, for vibe/tdd, the Active Task name) into the
 * state.md metadata block. An existing Mode / Active Task line is rewritten in
 * place; a missing one is inserted just above the step-state table header so the
 * block keeps the Mode / Active Task ordering. Active Task is only written for
 * the task-scoped modes vibe and tdd (it is meaningful only there per
 * parseStepState).
 */
export async function setWorkMode(
  root: ProjectRoot,
  input: SetWorkModeInput
): Promise<MutationResult<SetWorkModeValue>> {
  // state.md cells are written verbatim above a pipe-delimited table; reject
  // pipe/newline/control-char injection before any write (FND-003 pattern).
  const modeGuard = assertSafeStateCell<SetWorkModeValue>("mode", input.mode);
  if (modeGuard) return modeGuard;
  if (input.activeTask !== undefined) {
    const activeTaskGuard = assertSafeStateCell<SetWorkModeValue>("activeTask", input.activeTask);
    if (activeTaskGuard) return activeTaskGuard;
  }

  const workspace = await parseWorkspace(root);
  const stateFile = workspace.stateFile;
  if (!stateFile) {
    return mutationFail("NOT_FOUND", "docs/spec/steps/state.md not found");
  }

  const limit = metadataEndLine(stateFile);
  const operations: PatchOperation[] = [];

  const modeLineText = `Mode: ${input.mode}`;
  const modeLine = findMetadataField(stateFile, limit, /^\s*Mode:\s*/);
  if (modeLine >= 1) {
    operations.push({
      type: "replaceLine",
      line: modeLine,
      original: stateFile.lines[modeLine - 1] ?? "",
      replacement: modeLineText
    });
  } else {
    operations.push({ type: "insertLines", line: limit, lines: [modeLineText] });
  }

  if ((input.mode === "vibe" || input.mode === "tdd") && input.activeTask !== undefined) {
    const activeLineText = `Active Task: ${input.activeTask}`;
    const activeLine = findMetadataField(stateFile, limit, /^\s*Active Task:\s*/);
    if (activeLine >= 1) {
      operations.push({
        type: "replaceLine",
        line: activeLine,
        original: stateFile.lines[activeLine - 1] ?? "",
        replacement: activeLineText
      });
    } else {
      operations.push({ type: "insertLines", line: limit, lines: [activeLineText] });
    }
  } else {
    // FND-001: switching to a mode without a task (sdd/wait), or vibe/tdd without an Active Task, must
    // drop any existing Active Task line. Otherwise state.md becomes self-inconsistent (e.g. `Mode: wait`
    // left beside a stale `Active Task: T-OLD`) and the vibe-gate would later evaluate the stale task.
    const activeLine = findMetadataField(stateFile, limit, /^\s*Active Task:\s*/);
    if (activeLine >= 1) {
      operations.push({ type: "replaceRange", startLine: activeLine, endLine: activeLine, lines: [] });
    }
  }

  const plan = createPatchPlan(stateFile, operations);
  const applied = await applyPatchPlan(plan, { dryRun: input.dryRun ?? false });

  const value: SetWorkModeValue = { mode: input.mode, written: applied.written };
  if ((input.mode === "vibe" || input.mode === "tdd") && input.activeTask !== undefined) {
    value.activeTask = input.activeTask;
  }
  return mutationOk<SetWorkModeValue>(value);
}

export interface SetCodeCommentsValue {
  codeComments: CodeCommentMode;
  written: boolean;
}

/** @req IR-CLI-121 AC-3 — the refusal of a value outside CODE_COMMENT_MODES, naming the value and the set. */
export function codeCommentsRefusal(value: string): ReturnType<typeof mutationFail> | undefined {
  if ((CODE_COMMENT_MODES as readonly string[]).includes(value)) return undefined;
  return mutationFail("USAGE", `Invalid code comments setting: ${value}; expected ${oneOf(CODE_COMMENT_MODES)}`);
}

/**
 * @req IR-CLI-121 AC-2 AC-3 — `Code Comments: <value>` in the metadata block: an existing line is
 * replaced; otherwise the line goes under the Mode / Active Task lines, or above the table. No other
 * line changes. Without state.md the write is refused, as setWorkMode refuses it.
 */
export async function setCodeComments(root: ProjectRoot, input: { codeComments: string; dryRun?: boolean }): Promise<MutationResult<SetCodeCommentsValue>> {
  const refusal = codeCommentsRefusal(input.codeComments);
  if (refusal) return refusal;
  const written = await writeMetadataFields(root, [{ regex: STEP_CODE_COMMENTS_RE, text: `Code Comments: ${input.codeComments}` }], input.dryRun ?? false);
  if (written === undefined) return mutationFail("NOT_FOUND", "docs/spec/steps/state.md not found");
  return mutationOk<SetCodeCommentsValue>({ codeComments: input.codeComments as CodeCommentMode, written });
}

/** The settings lines a missing one goes under, so the block keeps the order the settings were added in. */
const SETTING_LINES: readonly RegExp[] = [/^\s*Mode:\s*/, /^\s*Active Task:\s*/, STEP_CODE_COMMENTS_RE, STEP_SIZE_GATE_RE, STEP_CODE_LINE_LIMIT_RE];

/**
 * @req IR-CLI-121 AC-2 @req IR-CLI-131 AC-2 — writes each `<Name>: <value>` line of the metadata block:
 * an existing line is replaced, and the missing ones go together under the last settings line, or above
 * the table. No other line changes. Undefined when state.md does not exist.
 */
async function writeMetadataFields(root: ProjectRoot, fields: readonly { regex: RegExp; text: string }[], dryRun: boolean): Promise<boolean | undefined> {
  const stateFile = (await parseWorkspace(root)).stateFile;
  if (!stateFile) return undefined;
  const limit = metadataEndLine(stateFile);
  const operations: PatchOperation[] = [];
  const missing: string[] = [];
  for (const field of fields) {
    const existing = findMetadataField(stateFile, limit, field.regex);
    if (existing >= 1) operations.push({ type: "replaceLine", line: existing, original: stateFile.lines[existing - 1] ?? "", replacement: field.text });
    else missing.push(field.text);
  }
  if (missing.length > 0) {
    const anchor = Math.max(...SETTING_LINES.map((regex) => findMetadataField(stateFile, limit, regex)));
    operations.push({ type: "insertLines", line: anchor >= 1 ? anchor + 1 : limit, lines: missing });
  }
  return (await applyPatchPlan(createPatchPlan(stateFile, operations), { dryRun })).written;
}

export interface SetCodeSizeValue {
  sizeGate: SizeGateMode;
  codeLineLimit: number;
  written: boolean;
}

/**
 * @req IR-CLI-131 AC-2 AC-3 AC-5 — sets the size gate switch, the code line limit, or both; CLI
 * `code-size gate|limit` and MCP set_code_size both write through it. A value outside the set is refused
 * with USAGE before anything is read, and without state.md the write is refused as setWorkMode refuses
 * it. The value reported for a setting not written is the one state.md holds.
 */
export async function setCodeSize(root: ProjectRoot, input: { gate?: string; limit?: string; dryRun?: boolean }): Promise<MutationResult<SetCodeSizeValue>> {
  if (input.gate === undefined && input.limit === undefined) return mutationFail("USAGE", "name the size gate (on or off), the code line limit, or both");
  if (input.gate !== undefined && !(SIZE_GATE_MODES as readonly string[]).includes(input.gate)) {
    return mutationFail("USAGE", `Invalid size gate setting: ${input.gate}; expected ${oneOf(SIZE_GATE_MODES)}`);
  }
  const limit = input.limit === undefined ? undefined : parseCodeLineLimit(input.limit);
  if (input.limit !== undefined && limit === undefined) return mutationFail("USAGE", `Invalid code line limit: ${input.limit}; expected a positive integer`);
  const fields = [
    ...(input.gate !== undefined ? [{ regex: STEP_SIZE_GATE_RE, text: `Size Gate: ${input.gate}` }] : []),
    ...(limit !== undefined ? [{ regex: STEP_CODE_LINE_LIMIT_RE, text: `Code Line Limit: ${limit}` }] : [])
  ];
  const current = await getWorkMode(root);
  const written = await writeMetadataFields(root, fields, input.dryRun ?? false);
  if (written === undefined) return mutationFail("NOT_FOUND", "docs/spec/steps/state.md not found");
  return mutationOk<SetCodeSizeValue>({ sizeGate: (input.gate as SizeGateMode | undefined) ?? current.sizeGate, codeLineLimit: limit ?? current.codeLineLimit, written });
}
