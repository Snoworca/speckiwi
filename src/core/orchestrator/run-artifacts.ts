// @req FR-NODE-366 AC-8 — the files of the journaled runs that can name a requirement ID: each run's
// current work graph, the SDS files its nodes name and the resume card. Read only; the caller decides
// which lines matter.
import { readFile } from "node:fs/promises";
import { resolveInsideRoot } from "../fs/safe-path.js";
import type { ProjectRoot } from "../types.js";
import { resumeCardPath } from "./resume-card.js";
import { parseWorkGraph } from "./wave-declaration.js";
import { latestGraphReference, parseAllWavesJournalRuns } from "./waves-journal.js";
import { computeRunProgress, isRunAborted } from "./waves-validate.js";

export interface RunArtifact {
  readonly runId: string;
  readonly kind: "graph" | "sds" | "resume-card";
  readonly relativePath: string;
  readonly lines: readonly string[];
  /** Neither complete nor aborted. */
  readonly open: boolean;
}

/** A file under the root, or `null` when it is gone or a journal line names a path outside the root. */
async function readUnderRoot(root: ProjectRoot, relativePath: string): Promise<string | null> {
  const absolute = await resolveInsideRoot(root.root, relativePath).catch(() => null);
  return absolute === null ? null : readFile(absolute, "utf8").catch(() => null);
}

/** The SDS files the graph's nodes name; none for a text that is no 2.0.0 graph. */
function sdsFilesOf(graphText: string): string[] {
  let value: unknown;
  try {
    // JSON.parse has no non-throwing form; a graph that does not parse names no SDS file.
    value = JSON.parse(graphText) as unknown;
  } catch {
    return [];
  }
  const parsed = parseWorkGraph(value);
  return parsed.ok ? [...new Set(parsed.graph.nodes.flatMap((node) => node.sds ?? []))] : [];
}

export interface JournaledRunArtifacts {
  readonly artifacts: readonly RunArtifact[];
  /** Why the run journal could not be read, when it could not: the caller's own work goes on without it. */
  readonly unreadable?: string;
}

export async function journaledRunArtifacts(root: ProjectRoot): Promise<JournaledRunArtifacts> {
  const read = await parseAllWavesJournalRuns(root).then((views) => ({ views }), (error: unknown) => ({ unreadable: (error as Error).message }));
  if ("unreadable" in read) return { artifacts: [], unreadable: read.unreadable };
  const artifacts: RunArtifact[] = [];
  for (const view of read.views) {
    const { runId } = view;
    const open = !computeRunProgress(view).runComplete && !isRunAborted(view);
    const add = async (kind: RunArtifact["kind"], relativePath: string): Promise<string | null> => {
      const text = await readUnderRoot(root, relativePath);
      if (text !== null) artifacts.push({ runId, kind, relativePath, lines: text.split(/\r?\n/), open });
      return text;
    };
    const graphPath = latestGraphReference(view)?.path;
    const graphText = graphPath === undefined ? null : await add("graph", graphPath);
    for (const sds of graphText === null ? [] : sdsFilesOf(graphText)) await add("sds", sds);
    await add("resume-card", resumeCardPath(runId));
  }
  return { artifacts };
}
