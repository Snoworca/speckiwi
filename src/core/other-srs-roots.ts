import { existsSync } from "node:fs";
import path from "node:path";
import { environmentWithoutRepositoryLocation, git, realOrResolved } from "./root-facts.js";

const INDEX_SUFFIX = "docs/spec/00.index.md";

/**
 * @req FR-NODE-345 AC-1 AC-3 AC-4 — the other directories of the git repository holding `rootPath` that
 * have their own `docs/spec/00.index.md`, tracked or untracked and not ignored, as absolute paths in
 * path order. `rootPath` itself is left out. Outside git, or when git cannot answer, the list is empty:
 * nothing is known, and nothing is read from the roots found either.
 */
export async function otherSrsRootsOf(rootPath: string): Promise<string[]> {
  const env = environmentWithoutRepositoryLocation();
  const toplevel = await git(rootPath, ["rev-parse", "--show-toplevel"], env);
  if (toplevel.code !== 0 || toplevel.stdout.trim() === "") return [];
  const top = toplevel.stdout.trim();
  const listing = await git(top, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", `*${INDEX_SUFFIX}`], env);
  if (listing.code !== 0) return [];
  const own = await realOrResolved(rootPath);
  const roots = new Set<string>();
  for (const entry of listing.stdout.split("\0")) {
    if (entry !== INDEX_SUFFIX && !entry.endsWith(`/${INDEX_SUFFIX}`)) continue;
    // The index still lists a tracked file deleted or moved on disk; a session cannot start there.
    if (!existsSync(path.join(top, entry))) continue;
    const directory = await realOrResolved(path.join(top, entry.slice(0, -INDEX_SUFFIX.length)));
    if (path.relative(own, directory) !== "") roots.add(directory);
  }
  return [...roots].sort((left, right) => left.localeCompare(right));
}

/**
 * @req FR-NODE-345 AC-1 AC-3 — a requirement-not-found recovery with the other roots added, or the
 * recovery unchanged when there are none. The MCP and CLI answers both go through it.
 */
export async function withOtherSrsRoots<T extends { message?: string }>(rootPath: string, recovery: T): Promise<T & { otherSrsRoots?: string[]; otherSrsRootsTruncation?: OtherSrsRootsTruncation }> {
  const roots = await otherSrsRootsOf(rootPath);
  if (roots.length === 0) return recovery;
  // @req FR-NODE-345 AC-5 — a repository that commits fixture SRS roots would otherwise answer a plain NOT_FOUND with dozens of paths.
  const truncation = roots.length > OTHER_SRS_ROOTS_LIMIT ? { otherSrsRootsTruncation: { total: roots.length, returned: OTHER_SRS_ROOTS_LIMIT, limit: OTHER_SRS_ROOTS_LIMIT } } : {};
  return { ...recovery, message: `${recovery.message ?? ""} ${otherSrsRootsSentence(roots)}`.trim(), otherSrsRoots: roots.slice(0, OTHER_SRS_ROOTS_LIMIT), ...truncation };
}

/** @req FR-NODE-345 AC-5 — how many other roots an answer names. */
export const OTHER_SRS_ROOTS_LIMIT = 5;

export interface OtherSrsRootsTruncation {
  total: number;
  returned: number;
  limit: number;
}

/** @req FR-NODE-345 AC-5 — the first {@link OTHER_SRS_ROOTS_LIMIT} of `total` roots, and how many more. */
export function nameOtherSrsRoots(roots: readonly string[], total = roots.length): string {
  const shown = roots.slice(0, OTHER_SRS_ROOTS_LIMIT);
  return total > shown.length ? `${shown.join(", ")} and ${total - shown.length} more` : shown.join(", ");
}

/** @req FR-NODE-345 AC-1 AC-4 AC-5 — what to do about a requirement under one of the other roots, said once. */
export function otherSrsRootsSentence(roots: readonly string[], total = roots.length): string {
  return `This repository holds other SRS roots, which this one does not read: ${nameOtherSrsRoots(roots, total)}. A requirement under one of them is read and written from an agent session started in that directory.`;
}
