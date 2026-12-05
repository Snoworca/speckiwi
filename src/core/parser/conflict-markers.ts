import type { ParsedWorkspace, TextFile } from "../types.js";
import { classifyDocumentLines, SRS_RECORD_LINES, type DocumentLine } from "./document-lines.js";
import { closingFenceAt, fenceAt } from "./fence.js";

/** One line git wrote for an unresolved merge. */
export interface ConflictMarker {
  readonly filePath: string;
  /** 1-based. */
  readonly line: number;
}

// Seven is git's default; the conflict-marker-size attribute makes them longer.
const OPEN = /^<{7,}(?=\s|$)/;
const BASE = /^\|{7,}(?=\s|$)/;
const SPLIT = /^={7,}(?=\s|$)/;
const CLOSE = /^>{7,}(?=\s|$)/;

/**
 * Whether lines `from`..`to` all lie inside one closed fenced code block as the record parsers read the
 * document (containers, HTML comments, a closing fence followed by spaces only): each is a hidden fence
 * line of a fence that closes, and none is a fence delimiter, so no fence ends or starts between them.
 */
function insideOneClosedFence(lines: readonly string[], classified: readonly DocumentLine[], from: number, to: number): boolean {
  for (let index = from; index <= to; index += 1) {
    const line = classified[index];
    if (line === undefined || line.kind !== "fence" || line.unclosed === true) return false;
    const text = lines[index] ?? "";
    if (fenceAt(text) !== undefined || closingFenceAt(text) !== undefined) return false;
  }
  return true;
}

/**
 * @req FR-NODE-343 AC-1 AC-2 AC-4 — the one reading of merge conflict markers in an SRS document.
 * `<<<<<<<`, `|||||||` and `>>>>>>>` lines are markers wherever they stand; a `=======` line is one only
 * inside an open conflict, because on its own it is a Markdown setext heading underline. A conflict
 * whose `<<<<<<<` and `>>>>>>>` both lie inside one closed fence is an example a document shows, not
 * a merge left unresolved; a fence line inside the conflict ends the fence first, so such a conflict
 * never qualifies.
 */
export function conflictMarkers(file: { readonly relativePath: string; readonly text: string }): ConflictMarker[] {
  const lines = file.text.split("\n").map((raw) => raw.replace(/\r$/, ""));
  const classified = classifyDocumentLines(lines, SRS_RECORD_LINES);
  const insideOneFence = (from: number, to: number) => insideOneClosedFence(lines, classified, from, to);
  const markers: ConflictMarker[] = [];
  let conflict: number[] | undefined;
  const report = (indexes: readonly number[]) => markers.push(...indexes.map((index) => ({ filePath: file.relativePath, line: index + 1 })));
  for (const [index, line] of lines.entries()) {
    if (OPEN.test(line)) {
      if (conflict !== undefined) report(conflict);
      conflict = [index];
    } else if (CLOSE.test(line)) {
      if (conflict === undefined) report([index]);
      else if (!insideOneFence(conflict[0] as number, index)) report([...conflict, index]);
      conflict = undefined;
    } else if (BASE.test(line) || (conflict !== undefined && SPLIT.test(line))) {
      if (conflict === undefined) report([index]);
      else conflict.push(index);
    }
  }
  if (conflict !== undefined) report(conflict);
  return markers.sort((left, right) => left.line - right.line);
}

/**
 * @req FR-NODE-343 AC-1 AC-2 AC-3 — the markers in every document the workspace read under docs/spec:
 * the parsed SRS documents, and the completed-work history, the step state and the step SRS documents,
 * which the parser keeps apart. Both branches append to the history, so it conflicts on such a merge.
 */
export function workspaceConflictMarkers(workspace: ParsedWorkspace): ConflictMarker[] {
  const files: TextFile[] = [
    ...workspace.files,
    ...(workspace.completedWorkLogFile ? [workspace.completedWorkLogFile] : []),
    ...(workspace.stateFile ? [workspace.stateFile] : []),
    ...(workspace.stepFiles ?? [])
  ];
  return files.flatMap(conflictMarkers);
}
