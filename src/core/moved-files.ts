import { stat } from "node:fs/promises";
import path from "node:path";
import { environmentWithoutRepositoryLocation, git, type GitAnswer } from "./root-facts.js";

// @req FR-NODE-335 AC-2 AC-3, FR-NODE-354 AC-2
//
// Where git says a missing file went: a move whose every step is confirmed, or the reason it is not,
// with the removal when git recorded the file as deleted.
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

/** A removal git recorded with no rename of the file. @req FR-NODE-354 AC-2 */
export interface FileDeletion {
  /** The commit that removed the file; never a merge commit, never `staged`. */
  commit: string;
  /** The recorded renames before the removal, with paths from the repository's top level. */
  moves: FileMove[];
  /** Files the removing commit added, at most five, with paths from the repository's top level. */
  added: string[];
}

/**
 * An unconfirmed move carries `deletion` exactly when git records the file as deleted, and `timedOut`
 * exactly when git ran out of time reading its history, so a rerun may confirm it.
 */
export type MoveAnswer = { moved: true; to: string; moves: FileMove[] } | { moved: false; reason: string; deletion?: FileDeletion; timedOut?: true };

/**
 * How the history was read: from the whole-history index, path by path after the index could not be
 * built, or not at all because no path needed it. @req FR-NODE-358 AC-2
 */
export type HistoryIndexUse = "used" | "fallback" | "not-read";

/** Answers where the file that is missing at a project-relative path went. */
export interface MoveFinder {
  (missingPath: string): Promise<MoveAnswer>;
  historyIndex(): HistoryIndexUse;
}

const STAGED = "staged";
const PATHSPEC_VARIABLES = ["GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS"];
const UNREADABLE_HISTORY = "git could not read the history of the path";
// @req FR-NODE-358 AC-1
const TIMED_OUT_HISTORY = `${UNREADABLE_HISTORY}: git ran out of time, so running this again may confirm the path`;

/** Why a history walk gave no answer: git failed, or git ran out of time. */
type UnreadHistory = "unreadable" | "timed-out";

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

/** Why a rename is not followed; `deleted` when the commit removed exactly this file and renamed nothing from it. */
interface Unfollowed {
  reason: string;
  deleted?: true;
}

/** The rename of `missing` in one diff, or why it is not certain enough to follow. */
function renameIn(entries: readonly DiffEntry[], missing: string, commit: string): FileMove | Unfollowed {
  const rename = entries.find((entry) => entry.status === "R" && entry.from === missing);
  if (!rename) {
    if (commit === STAGED) return { reason: "git has no staged rename of the file; if it moved, git add the old and the new path and run this again" };
    // A directory has no entry of its own: its files may have moved, so only a removed file counts.
    const removed = entries.some((entry) => entry.status === "D" && entry.from === missing);
    return { reason: `${commit} removed the file and git records no rename of it`, ...(removed ? { deleted: true as const } : {}) };
  }
  const keepsName = (file: string): boolean => path.posix.basename(file) === path.posix.basename(missing);
  if (!keepsName(rename.to) && rename.oldBlob !== rename.newBlob) {
    return { reason: `${commit} changed both the file name and the content (${rename.to}, ${rename.similarity}% similar)` };
  }
  // git pairs identical files by name and then arbitrarily, so it can cross two of them: the files
  // that left with this content, and those that arrived with the new one, have to be one each.
  const severalAlike = (files: readonly string[]): boolean => {
    const named = files.filter(keepsName);
    return (named.length > 0 ? named : files).length > 1;
  };
  const left = entries.filter((entry) => "RD".includes(entry.status) && entry.oldBlob === rename.oldBlob).map((entry) => entry.from);
  const arrived = entries.filter((entry) => "RA".includes(entry.status) && entry.newBlob === rename.newBlob).map((entry) => entry.to);
  if (severalAlike(left) || severalAlike(arrived)) return { reason: `${commit} moved or removed several files with the same content, so git cannot tell them apart` };
  return { from: missing, to: rename.to, commit, similarity: rename.similarity };
}

/** A finder for one project, which may be a directory below the top level of its repository. */
export async function createMoveFinder(root: string): Promise<MoveFinder> {
  const env = environmentWithoutRepositoryLocation();
  // These would make git read `:(top,literal)` as a plain name, and every per-path lookup would answer
  // "no removal" while the whole-history index still answered.
  for (const name of PATHSPEC_VARIABLES) delete env[name];
  const run = (...args: string[]): Promise<GitAnswer> => git(root, args, env);
  const unconfirmed = (reason: string): MoveAnswer => ({ moved: false, reason });
  const unread = (why: UnreadHistory): MoveAnswer => (why === "timed-out" ? { moved: false, reason: TIMED_OUT_HISTORY, timedOut: true } : unconfirmed(UNREADABLE_HISTORY));

  const location = await run("rev-parse", "--show-prefix");
  if (location.code !== 0) {
    const outside = async (): Promise<MoveAnswer> => unconfirmed("the project is not in a git repository that git can read, so a move cannot be confirmed");
    return Object.assign(outside, { historyIndex: (): HistoryIndexUse => "not-read" });
  }
  /** Where the project sits in the repository: empty, or a path that ends in `/`. */
  const prefix = location.stdout.replace(/\r?\n$/, "");
  const shallow = (await run("rev-parse", "--is-shallow-repository")).stdout.trim() === "true";
  const pathspec = (file: string): string => `:(top,literal)${file}`;

  async function readDiff(commit: string): Promise<DiffEntry[] | string | { unread: UnreadHistory }> {
    if (commit !== STAGED) {
      const parents = await run("rev-list", "--parents", "-1", commit);
      if (parents.failure === "timeout") return { unread: "timed-out" };
      if (parents.stdout.trim().split(" ").length > 2) return `the merge commit ${commit} removed the file, and git records no rename in a merge`;
    }
    const command = commit === STAGED ? ["diff-index", "--cached", ...DIFF_FORMAT, "HEAD"] : ["diff-tree", "--no-commit-id", ...DIFF_FORMAT, commit];
    const answer = await run(...command);
    if (answer.failure === "timeout") return { unread: "timed-out" };
    return answer.code === 0 ? parseRawDiff(answer.stdout) : `git could not read the changes of ${commit}`;
  }
  const diffOf = remembered(readDiff);

  /**
   * The commits in `range` that removed `file`, children before parents. Every branch is read, since a
   * merge hides the side on which the file came and went; a merge is listed when it alone removed it.
   * Why there is no list when git gave no answer, which is not the same as no removal.
   *
   * @req FR-NODE-358 AC-3 — the walk reads the whole history, so it gets the time of a whole-history
   * read; after one walk has run out of time, every later one would too, so none is started.
   */
  let walkTimedOut = false;
  async function removals(range: string, file: string): Promise<string[] | UnreadHistory> {
    if (walkTimedOut) return "timed-out";
    const pinned = ["-c", "log.follow=false", "-c", "log.showSignature=false"];
    const listing = ["log", "-c", "--full-history", "--topo-order", "--no-renames", "--diff-filter=D", "--name-only", "--format=commit %H"];
    const answer = await git(root, [...pinned, ...listing, range, "--", pathspec(file)], env, undefined, HISTORY_READ_TIMEOUT_MS);
    if (answer.failure === "timeout") {
      walkTimedOut = true;
      return "timed-out";
    }
    if (answer.code !== 0) return "unreadable";
    // A commit with no file under it only passed the path filter.
    return answer.stdout.split(/^commit /m).flatMap((block) => {
      const [commit = "", ...files] = block.split("\n").filter((line) => line !== "");
      return files.length > 0 ? [commit] : [];
    });
  }

  // @req FR-NODE-358 AC-2
  let indexUse: HistoryIndexUse = "not-read";
  const index = once(async () => {
    const built = await readHistoryIndex((timeoutMs, ...args) => git(root, args, env, undefined, timeoutMs));
    indexUse = built ? "used" : "fallback";
    return built;
  });

  /** `removals("HEAD", file)`, answered from the index when git could build it. */
  async function removalsInHistory(file: string): Promise<string[] | UnreadHistory> {
    return (await index())?.removalsAt(file) ?? removals("HEAD", file);
  }

  /** The commit that removed the last file committed at `file`, or why there is not exactly one. */
  async function lastRemoval(file: string): Promise<{ commit: string } | { reason: string } | { unread: UnreadHistory }> {
    const all = await removalsInHistory(file);
    if (typeof all === "string") return { unread: all };
    const [commit, ...earlier] = all;
    if (commit === undefined) return { reason: `git has no record of a file at this path${shallow ? " (the clone is shallow, so its older history is missing)" : ""}` };
    const parallel = earlier.length > 0 ? await removals(`${commit}..HEAD`, file) : [];
    if (typeof parallel === "string") return { unread: parallel };
    const [elsewhere] = parallel;
    return elsewhere === undefined ? { commit } : { reason: `the file was removed on more than one branch (${commit} and ${elsewhere}), so git cannot tell which removal counts` };
  }

  /**
   * @req FR-NODE-358 AC-1 — a lookup git did not finish is no answer: read as "not in HEAD", it would
   * send a file that is still committed down the removal path and confirm a move that never happened.
   */
  async function inHead(file: string): Promise<boolean | UnreadHistory> {
    const indexed = (await index())?.inHead(file);
    if (indexed !== undefined) return indexed;
    // `--verify --quiet` answers 0 for a path in HEAD and 1 for one that is not; anything else is no answer.
    const answer = await run("rev-parse", "--verify", "--quiet", `HEAD:${file}`);
    if (answer.code === 0 || answer.code === 1) return answer.code === 0;
    return answer.failure === "timeout" ? "timed-out" : "unreadable";
  }

  async function follow(missingPath: string): Promise<MoveAnswer> {
    let current = prefix + missingPath;
    const head = await inHead(current);
    if (typeof head === "string") return unread(head);
    const removal = head ? { commit: STAGED } : await lastRemoval(current);
    if ("unread" in removal) return unread(removal.unread);
    if ("reason" in removal) return unconfirmed(removal.reason);
    let { commit } = removal;
    const moves: FileMove[] = [];
    for (;;) {
      const entries = await diffOf(commit);
      if (typeof entries === "string") return unconfirmed(moves.length > 0 ? `the file moved to ${current}, and then ${entries}` : entries);
      if ("unread" in entries) return unread(entries.unread);
      const move = renameIn(entries, current, commit);
      if ("reason" in move) {
        const reason = moves.length > 0 ? `the file moved to ${current}, and then ${move.reason}` : move.reason;
        if (!move.deleted) return unconfirmed(reason);
        const added = entries.filter((entry) => entry.status === "A").map((entry) => entry.to).slice(0, 5);
        return { moved: false, reason, deletion: { commit, moves, added } };
      }
      moves.push(move);
      current = move.to;
      if (!current.startsWith(prefix)) return unconfirmed(`the file moved out of the project, to ${current}`);
      const to = current.slice(prefix.length);
      const present = await stat(path.join(root, to)).then((entry) => entry.isFile(), () => false);
      if (commit === STAGED) return present ? { moved: true, to, moves } : unconfirmed(`the staged rename leads to ${to}, which is not there`);
      // Present or still in HEAD, the file never left; otherwise exactly one later commit removed it.
      const committed = await inHead(current);
      if (typeof committed === "string") return unread(committed);
      const later = await removals(`${commit}..HEAD`, current);
      if (typeof later === "string") return unread(later);
      if (later.length !== (present || committed ? 0 : 1)) return unconfirmed(`the file moved to ${to} and left that path again, so what is there now may be another file`);
      if (present) return { moved: true, to, moves };
      commit = later[0] ?? STAGED;
    }
  }

  const find = remembered(async (missingPath) =>
    path.isAbsolute(missingPath) || missingPath.split("/").includes("..") ? unconfirmed("the path is outside the project") : follow(missingPath)
  );
  return Object.assign(find, { historyIndex: () => indexUse });
}

/** A read that walks the whole history may take far longer than one git call, so it gets more time. */
const HISTORY_READ_TIMEOUT_MS = 120_000;

/** A full commit name, SHA-1 or SHA-256. */
const COMMIT_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** What HEAD holds and what the history removed, read once instead of once for each path. */
interface HistoryIndex {
  /** Whether `HEAD:<file>` names something; undefined sends the caller to git. */
  inHead(file: string): boolean | undefined;
  /** What `removals("HEAD", file)` answers, in the same order; undefined sends the caller to git. */
  removalsAt(file: string): string[] | undefined;
}

/**
 * A path the index answers exactly as git answers `HEAD:<path>` and `:(top,literal)<path>`. Any other
 * spelling — `./`, a doubled or trailing `/` — is left to git, whose reading of it the index would
 * have to copy.
 */
function plainPath(file: string): boolean {
  return file !== "" && file.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * @req FR-NODE-336 AC-1 AC-2
 *
 * Two git processes in all: the HEAD tree and the removals of the whole history, both NUL-separated so
 * any file name reads back. The removal listing uses the flags of the per-path one, so for each path
 * it holds the same commits in the same order. Undefined when either read fails, times out or
 * overflows its buffer: the caller then asks git path by path, as it did before the index.
 */
async function readHistoryIndex(run: (timeoutMs: number, ...args: string[]) => Promise<GitAnswer>): Promise<HistoryIndex | undefined> {
  const tree = await run(HISTORY_READ_TIMEOUT_MS, "ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD");
  if (tree.code !== 0) return undefined;
  // Without a pathspec, `diff.relative` would print paths from the project directory, not the top level.
  const pinned = ["-c", "log.follow=false", "-c", "log.showSignature=false", "-c", "diff.relative=false"];
  const listing = ["log", "-c", "--full-history", "--topo-order", "--no-renames", "--diff-filter=D", "--name-only", "-z", "--format=%x00%H"];
  const history = await run(HISTORY_READ_TIMEOUT_MS, ...pinned, ...listing, "HEAD");
  if (history.code !== 0) return undefined;

  // `HEAD:<path>` names a directory as well as a file, so every directory of a tracked file is in HEAD.
  const head = new Set<string>();
  for (const file of tree.stdout.split("\0")) {
    for (let end = file.length; end > 0; end = file.lastIndexOf("/", end - 1)) head.add(file.slice(0, end));
  }

  const listed = parseRemovalListing(history.stdout);
  if (!listed) return undefined;

  // `:(top,literal)<path>` matches the file at the path and every file below it, so each removed file
  // counts for itself and for each of its directories. Commits are numbered in listing order.
  const commits = listed.map((entry) => entry.commit);
  const removedAt = new Map<string, number[]>();
  const note = (key: string, commit: number): void => {
    const list = removedAt.get(key) ?? [];
    if (list[list.length - 1] !== commit) list.push(commit);
    removedAt.set(key, list);
  };
  for (const [commit, entry] of listed.entries()) {
    for (const file of entry.files) {
      note(file, commit);
      for (let end = file.lastIndexOf("/"); end > 0; end = file.lastIndexOf("/", end - 1)) note(`${file.slice(0, end)}/`, commit);
    }
  }

  return {
    inHead: (file) => (plainPath(file) ? head.has(file) : undefined),
    removalsAt: (file) => {
      if (!plainPath(file)) return undefined;
      const numbers = [...new Set([...(removedAt.get(file) ?? []), ...(removedAt.get(`${file}/`) ?? [])])].sort((a, b) => a - b);
      return numbers.map((number) => commits[number] ?? "");
    }
  };
}

/**
 * The commits and removed files of a `log -c --name-only -z --format=%x00%H` listing, or undefined for
 * output in any other shape. Each commit is an empty field and its hash. Only a commit with a file
 * under it is listed, except a merge, so what follows tells them apart: an ordinary commit's first
 * file comes after a newline; a merge gives one more empty field, then its files, if any, as they are.
 * A file name is never empty, so the next empty field starts the next commit.
 */
function parseRemovalListing(output: string): Array<{ commit: string; files: string[] }> | undefined {
  const fields = output.split("\0");
  const listed: Array<{ commit: string; files: string[] }> = [];
  let at = 0;
  while (at + 1 < fields.length) {
    const commit = fields[at + 1] ?? "";
    if (fields[at] !== "" || !COMMIT_HASH.test(commit)) return undefined;
    at += 2;
    const opening = fields[at];
    if (opening === undefined) return undefined;
    const files: string[] = [];
    if (opening.startsWith("\n")) files.push(opening.slice(1));
    else if (opening !== "") return undefined;
    at += 1;
    while (at < fields.length && fields[at] !== "") files.push(fields[at++] ?? "");
    listed.push({ commit, files });
  }
  return listed;
}

/** `ask`, asked once, when first needed. */
function once<T>(ask: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined;
  return () => (answer ??= ask());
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
