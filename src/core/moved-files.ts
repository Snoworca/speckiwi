import { stat } from "node:fs/promises";
import path from "node:path";
import { environmentWithoutRepositoryLocation, git, type GitAnswer } from "./root-facts.js";

// @req FR-NODE-335 AC-2 AC-3
//
// Where git says a missing file went: a move whose every step is confirmed, or the reason it is not.
// Nothing here guesses, because a caller rewrites verified requirements by the answer.

/** One rename git recorded. */
export interface FileMove {
  from: string;
  to: string;
  /** The commit that renamed the file, or `staged` for a rename not committed yet. */
  commit: string;
  /** Percent, as git measured it; 100 when the content is identical. */
  similarity: number;
}

export type MoveAnswer = { moved: true; to: string; moves: FileMove[] } | { moved: false; reason: string };

/** Answers where the file that is missing at a project-relative path went. */
export type MoveFinder = (missingPath: string) => Promise<MoveAnswer>;

const STAGED = "staged";
const UNREADABLE_HISTORY = "git could not read the history of the path";

/** `-l0` lifts the limit past which git stops pairing files in a large commit. */
const DIFF_FORMAT = ["-r", "-M", "-l0", "--raw", "-z", "--no-abbrev"];

interface DiffEntry {
  status: string;
  similarity: number;
  /** The path before the change; the same as `to` unless git paired two files. */
  from: string;
  to: string;
  oldBlob: string;
  newBlob: string;
}

/** The entries of a `--raw -z` diff: `:modes blobs status NUL path NUL`, with two paths for a rename. */
function parseRawDiff(output: string): DiffEntry[] {
  const fields = output.split("\0");
  const entries: DiffEntry[] = [];
  let index = 0;
  while (fields[index]?.startsWith(":")) {
    const [, , oldBlob = "", newBlob = "", code = ""] = (fields[index] ?? "").split(" ");
    const paths = code.startsWith("R") ? 2 : 1;
    entries.push({ status: code.charAt(0), similarity: Number(code.slice(1)), from: fields[index + 1] ?? "", to: fields[index + paths] ?? "", oldBlob, newBlob });
    index += 1 + paths;
  }
  return entries;
}

/** The rename of `missing` in one diff, or why it is not certain enough to follow. */
function renameIn(entries: readonly DiffEntry[], missing: string, commit: string): FileMove | string {
  const rename = entries.find((entry) => entry.status === "R" && entry.from === missing);
  if (!rename) {
    return commit === STAGED
      ? "git has no staged rename of the file; if it moved, git add the old and the new path and run this again"
      : `${commit} removed the file and git records no rename of it`;
  }
  const keepsName = (file: string): boolean => path.posix.basename(file) === path.posix.basename(missing);
  if (!keepsName(rename.to) && rename.oldBlob !== rename.newBlob) {
    return `${commit} changed both the file name and the content (${rename.to}, ${rename.similarity}% similar)`;
  }
  // git pairs identical files by name and then arbitrarily, so it can cross two of them: the files
  // that left with this content, and those that arrived with the new one, have to be one each.
  const severalAlike = (files: readonly string[]): boolean => {
    const named = files.filter(keepsName);
    return (named.length > 0 ? named : files).length > 1;
  };
  const left = entries.filter((entry) => "RD".includes(entry.status) && entry.oldBlob === rename.oldBlob).map((entry) => entry.from);
  const arrived = entries.filter((entry) => "RA".includes(entry.status) && entry.newBlob === rename.newBlob).map((entry) => entry.to);
  if (severalAlike(left) || severalAlike(arrived)) return `${commit} moved or removed several files with the same content, so git cannot tell them apart`;
  return { from: missing, to: rename.to, commit, similarity: rename.similarity };
}

/** A finder for one project, which may be a directory below the top level of its repository. */
export async function createMoveFinder(root: string): Promise<MoveFinder> {
  const env = environmentWithoutRepositoryLocation();
  const run = (...args: string[]): Promise<GitAnswer> => git(root, args, env);
  const unconfirmed = (reason: string): MoveAnswer => ({ moved: false, reason });

  const location = await run("rev-parse", "--show-prefix");
  if (location.code !== 0) return async () => unconfirmed("the project is not in a git repository that git can read, so a move cannot be confirmed");
  /** Where the project sits in the repository: empty, or a path that ends in `/`. */
  const prefix = location.stdout.replace(/\r?\n$/, "");
  const shallow = (await run("rev-parse", "--is-shallow-repository")).stdout.trim() === "true";
  const pathspec = (file: string): string => `:(top,literal)${file}`;

  async function readDiff(commit: string): Promise<DiffEntry[] | string> {
    if (commit !== STAGED && (await run("rev-list", "--parents", "-1", commit)).stdout.trim().split(" ").length > 2) {
      return `the merge commit ${commit} removed the file, and git records no rename in a merge`;
    }
    const command = commit === STAGED ? ["diff-index", "--cached", ...DIFF_FORMAT, "HEAD"] : ["diff-tree", "--no-commit-id", ...DIFF_FORMAT, commit];
    const answer = await run(...command);
    return answer.code === 0 ? parseRawDiff(answer.stdout) : `git could not read the changes of ${commit}`;
  }
  const diffOf = remembered(readDiff);

  /**
   * The commits in `range` that removed `file`, children before parents. Every branch is read, since a
   * merge hides the side on which the file came and went; a merge is listed when it alone removed it.
   * Undefined when git gave no answer, which is not the same as no removal.
   */
  async function removals(range: string, file: string): Promise<string[] | undefined> {
    const pinned = ["-c", "log.follow=false", "-c", "log.showSignature=false"];
    const listing = ["log", "-c", "--full-history", "--topo-order", "--no-renames", "--diff-filter=D", "--name-only", "--format=commit %H"];
    const answer = await run(...pinned, ...listing, range, "--", pathspec(file));
    if (answer.code !== 0) return undefined;
    // A commit with no file under it only passed the path filter.
    return answer.stdout.split(/^commit /m).flatMap((block) => {
      const [commit = "", ...files] = block.split("\n").filter((line) => line !== "");
      return files.length > 0 ? [commit] : [];
    });
  }

  /** The commit that removed the last file committed at `file`, or why there is not exactly one. */
  async function lastRemoval(file: string): Promise<{ commit: string } | { reason: string }> {
    const all = await removals("HEAD", file);
    if (!all) return { reason: UNREADABLE_HISTORY };
    const [commit, ...earlier] = all;
    if (commit === undefined) return { reason: `git has no record of a file at this path${shallow ? " (the clone is shallow, so its older history is missing)" : ""}` };
    const parallel = earlier.length > 0 ? await removals(`${commit}..HEAD`, file) : [];
    if (!parallel) return { reason: UNREADABLE_HISTORY };
    const [elsewhere] = parallel;
    return elsewhere === undefined ? { commit } : { reason: `the file was removed on more than one branch (${commit} and ${elsewhere}), so git cannot tell which removal counts` };
  }

  async function inHead(file: string): Promise<boolean> {
    return (await run("rev-parse", "--verify", "--quiet", `HEAD:${file}`)).code === 0;
  }

  async function follow(missingPath: string): Promise<MoveAnswer> {
    let current = prefix + missingPath;
    const removal = (await inHead(current)) ? { commit: STAGED } : await lastRemoval(current);
    if ("reason" in removal) return unconfirmed(removal.reason);
    let { commit } = removal;
    const moves: FileMove[] = [];
    for (;;) {
      const entries = await diffOf(commit);
      const move = typeof entries === "string" ? entries : renameIn(entries, current, commit);
      if (typeof move === "string") return unconfirmed(moves.length > 0 ? `the file moved to ${current}, and then ${move}` : move);
      moves.push(move);
      current = move.to;
      if (!current.startsWith(prefix)) return unconfirmed(`the file moved out of the project, to ${current}`);
      const to = current.slice(prefix.length);
      const present = await stat(path.join(root, to)).then((entry) => entry.isFile(), () => false);
      if (commit === STAGED) return present ? { moved: true, to, moves } : unconfirmed(`the staged rename leads to ${to}, which is not there`);
      // Present or still in HEAD, the file never left; otherwise exactly one later commit removed it.
      const committed = await inHead(current);
      const later = await removals(`${commit}..HEAD`, current);
      if (!later) return unconfirmed(UNREADABLE_HISTORY);
      if (later.length !== (present || committed ? 0 : 1)) return unconfirmed(`the file moved to ${to} and left that path again, so what is there now may be another file`);
      if (present) return { moved: true, to, moves };
      commit = later[0] ?? STAGED;
    }
  }

  return remembered(async (missingPath) =>
    path.isAbsolute(missingPath) || missingPath.split("/").includes("..") ? unconfirmed("the path is outside the project") : follow(missingPath)
  );
}

/** `ask`, asked once for each argument. */
function remembered<T>(ask: (argument: string) => Promise<T>): (argument: string) => Promise<T> {
  const answers = new Map<string, Promise<T>>();
  return (argument) => {
    const answer = answers.get(argument) ?? ask(argument);
    answers.set(argument, answer);
    return answer;
  };
}
