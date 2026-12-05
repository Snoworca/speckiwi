import type { ParsedWorkspace, TextFile } from "../types.js";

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
 * @req FR-NODE-343 AC-1 AC-2 — the one reading of merge conflict markers in an SRS document.
 * `<<<<<<<`, `|||||||` and `>>>>>>>` lines are markers wherever they stand; a `=======` line is one only
 * inside an open conflict, because on its own it is a Markdown setext heading underline.
 */
export function conflictMarkers(file: { readonly relativePath: string; readonly text: string }): ConflictMarker[] {
  const markers: ConflictMarker[] = [];
  let open = false;
  for (const [index, raw] of file.text.split("\n").entries()) {
    const line = raw.replace(/\r$/, "");
    const marker = OPEN.test(line) || BASE.test(line) || CLOSE.test(line) || (open && SPLIT.test(line));
    if (!marker) continue;
    markers.push({ filePath: file.relativePath, line: index + 1 });
    if (OPEN.test(line)) open = true;
    if (CLOSE.test(line)) open = false;
  }
  return markers;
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
