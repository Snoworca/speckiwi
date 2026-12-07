import { readFile } from "node:fs/promises";
import path from "node:path";
import { environmentWithoutRepositoryLocation, git } from "../root-facts.js";

/**
 * @req FR-NODE-348 — which side of history wrote a line that names a duplicate Requirement ID. A hint
 * for the person mapping the line; nothing reads it to decide or rewrite a line (FR-NODE-032 AC-5).
 */
export interface ReferenceOrigin {
  /** The commit that wrote the line, or null when none did (not committed, or git could not say). */
  commit: string | null;
  side: "keep" | "rename" | "unknown";
  reason: string;
}

export interface OriginLine {
  filePath: string;
  line: number;
}

/** An object name in a SHA-1 or a SHA-256 repository. */
const OBJECT_NAME = "(?:[0-9a-f]{40}|[0-9a-f]{64})";
const UNCOMMITTED = /^0+$/;

/** `<file>` blamed once: final line number to commit. */
async function blame(root: string, filePath: string, env: NodeJS.ProcessEnv): Promise<Map<number, string> | string> {
  const answer = await git(root, ["blame", "--porcelain", "--", filePath], env);
  if (answer.code !== 0) return (answer.stderr.split(/\r?\n/).find((text) => text.trim() !== "") ?? "git blame failed").trim();
  const header = new RegExp(`^(${OBJECT_NAME}) \\d+ (\\d+)(?: \\d+)?$`);
  const lines = new Map<number, string>();
  for (const text of answer.stdout.split("\n")) {
    const match = header.exec(text);
    if (match) lines.set(Number(match[2]), match[1]!);
  }
  return lines;
}

/** The commits `git rev-list` prints for these arguments, or undefined when git refuses. */
async function revList(root: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<Set<string> | undefined> {
  const answer = await git(root, ["rev-list", ...args], env);
  return answer.code === 0 ? new Set(answer.stdout.split(/\r?\n/).filter((text) => text !== "")) : undefined;
}

/**
 * The earliest merge commit holding both heading commits, with the parent each heading came through
 * alone. Undefined when no merge joins them (squash, rebase, a heading rewritten after the merge) or
 * when no parent holds only one heading.
 */
async function joiningMerge(
  root: string,
  keep: string,
  rename: string,
  env: NodeJS.ProcessEnv
): Promise<{ merge: string; keepParent: string; renameParent: string } | undefined> {
  const merges = await git(root, ["rev-list", "--merges", "--topo-order", "--reverse", "--ancestry-path", `${keep}..HEAD`], env);
  if (merges.code !== 0) return undefined;
  const holdsRename = await revList(root, ["--ancestry-path", `${rename}..HEAD`], env);
  const merge = merges.stdout.split(/\r?\n/).find((candidate) => candidate !== "" && holdsRename?.has(candidate));
  if (merge === undefined) return undefined;
  const parents = (await git(root, ["rev-list", "--parents", "-n", "1", merge], env)).stdout.trim().split(" ").slice(1);
  let keepParent: string | undefined;
  let renameParent: string | undefined;
  for (const parent of parents) {
    const behind = await revList(root, [parent], env);
    if (behind === undefined) continue;
    if (behind.has(keep) && !behind.has(rename)) keepParent ??= parent;
    if (behind.has(rename) && !behind.has(keep)) renameParent ??= parent;
  }
  return keepParent && renameParent ? { merge, keepParent, renameParent } : undefined;
}

/**
 * @req FR-NODE-348 AC-1 AC-2 AC-3 — the origin of each line. Only a merge joining the two headings can
 * place a line: a line takes a side when that merge holds its commit, the commit is reachable from one
 * side's parent alone, and that side's version of the file does not hold the same line as the other's.
 * Everything else is unknown with its reason, since a guess would read as the answer. The commit sets
 * are listed once, so the cost does not grow with the number of lines.
 */
export async function referenceOrigins(rootPath: string, keep: OriginLine, rename: OriginLine, lines: readonly OriginLine[]): Promise<ReferenceOrigin[]> {
  const env = environmentWithoutRepositoryLocation();
  const unknown = (reason: string, commit: string | null = null): ReferenceOrigin => ({ commit, side: "unknown", reason });
  const blamed = new Map<string, Map<number, string> | string>();
  const commitOf = async (target: OriginLine): Promise<string> => {
    if (!blamed.has(target.filePath)) blamed.set(target.filePath, await blame(rootPath, target.filePath, env));
    const file = blamed.get(target.filePath)!;
    if (typeof file === "string") throw new Error(file);
    return file.get(target.line) ?? "";
  };
  let keepCommit: string;
  let renameCommit: string;
  try {
    keepCommit = await commitOf(keep);
    renameCommit = await commitOf(rename);
  } catch (error) {
    return lines.map(() => unknown(`git could not say who wrote the lines: ${(error as Error).message}`));
  }
  if (keepCommit === "" || renameCommit === "" || UNCOMMITTED.test(keepCommit) || UNCOMMITTED.test(renameCommit)) {
    return lines.map(() => unknown("a heading is not committed, so neither side can be told"));
  }
  if (keepCommit === renameCommit) return lines.map(() => unknown("both headings come from one commit, so no history tells the sides apart"));
  const joined = await joiningMerge(rootPath, keepCommit, renameCommit, env);
  if (joined === undefined) {
    return lines.map(() => unknown("no merge joins the two headings with each on its own side, as after a squash, a rebase or a heading rewritten after the merge"));
  }
  const [beforeMerge, keepOnly, renameOnly] = await Promise.all([
    revList(rootPath, [joined.merge], env),
    revList(rootPath, [joined.keepParent, "--not", joined.renameParent], env),
    revList(rootPath, [joined.renameParent, "--not", joined.keepParent], env)
  ]);
  if (!beforeMerge || !keepOnly || !renameOnly) return lines.map(() => unknown("git could not list the two sides of the joining merge"));
  const top = (await git(rootPath, ["rev-parse", "--show-toplevel"], env)).stdout.trim();
  const shown = new Map<string, string[] | null>();
  const sideLines = async (parent: string, filePath: string): Promise<string[] | null> => {
    const key = `${parent}:${filePath}`;
    if (!shown.has(key)) {
      const relative = path.relative(top, path.join(rootPath, filePath)).split(path.sep).join("/");
      const answer = await git(rootPath, ["show", `${parent}:${relative}`], env);
      shown.set(key, answer.code === 0 ? answer.stdout.split(/\r?\n/) : null);
    }
    return shown.get(key)!;
  };
  const current = new Map<string, string[]>();
  const lineText = async (target: OriginLine): Promise<string> => {
    if (!current.has(target.filePath)) current.set(target.filePath, (await readFile(path.join(rootPath, target.filePath), "utf8")).split(/\r?\n/));
    return current.get(target.filePath)![target.line - 1] ?? "";
  };
  // A side that already holds the other heading, as after a cherry-pick or a copy, holds both
  // requirements, so a line written there may mean either; reachability cannot tell.
  const [renameSideHasKeep, keepSideHasRename] = await Promise.all([
    sideLines(joined.renameParent, keep.filePath).then(async (side) => side?.includes(await lineText(keep)) ?? false),
    sideLines(joined.keepParent, rename.filePath).then(async (side) => side?.includes(await lineText(rename)) ?? false)
  ]);
  if (renameSideHasKeep || keepSideHasRename) {
    return lines.map(() => unknown("a side of the joining merge already holds the other heading, as after a cherry-pick or a copy, so a line there may mean either"));
  }
  const origins: ReferenceOrigin[] = [];
  for (const target of lines) {
    let commit: string;
    try {
      commit = await commitOf(target);
    } catch (error) {
      origins.push(unknown(`git could not say who wrote the line: ${(error as Error).message}`));
      continue;
    }
    if (commit === "" || UNCOMMITTED.test(commit)) {
      origins.push(unknown("the line is not committed yet"));
      continue;
    }
    if (commit === joined.merge) {
      origins.push(unknown("the merge that joined the two headings wrote the line, as when a conflict is resolved", commit));
      continue;
    }
    if (!beforeMerge.has(commit)) {
      origins.push(unknown("the line is not behind the merge that joined the two headings: it was written after that merge or alongside it", commit));
      continue;
    }
    const inKeep = keepOnly.has(commit);
    const inRename = renameOnly.has(commit);
    if (inKeep === inRename) {
      origins.push(unknown("the line's commit is reachable from both sides of the joining merge or from neither", commit));
      continue;
    }
    // Both sides writing the same line merge into one, which blame gives to one of them; a side whose
    // file cannot be read under this path (renamed since) cannot rule that out.
    const [keepLines, renameLines] = await Promise.all([sideLines(joined.keepParent, target.filePath), sideLines(joined.renameParent, target.filePath)]);
    if (keepLines === null || renameLines === null) {
      origins.push(unknown("a side of the joining merge holds no file at this path, so a line both sides wrote cannot be ruled out", commit));
      continue;
    }
    const text = await lineText(target);
    if (keepLines.includes(text) && renameLines.includes(text)) {
      origins.push(unknown("both sides of the joining merge hold this same line", commit));
      continue;
    }
    origins.push({ commit, side: inKeep ? "keep" : "rename", reason: `written on the ${inKeep ? "kept" : "renamed"} heading's side of merge ${joined.merge.slice(0, 12)}` });
  }
  return origins;
}
