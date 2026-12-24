import { existsSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { parseRawDiff, type RawDiffEntry } from "../git-raw-diff.js";
import { getWorkMode } from "../mutation/work-mode.js";
import { fail, ok, type Result } from "../result.js";
import { environmentWithoutRepositoryLocation, git, type GitAnswer } from "../root-facts.js";
import { DEFAULT_CODE_LINE_LIMIT, type ProjectRoot } from "../types.js";
import { checkCodeSize, type CodeSizeChange, type CodeSizeReport, type CodeSizeSources, type FileText } from "./check.js";

// @req IR-CLI-130 AC-1 AC-3 AC-4 AC-5 — the code-size check's reads of a repository. Every git call reads
// under `--no-optional-locks`, `hash-object` runs without `-w`, and the working tree is compared with
// `diff-index`, which unlike `git diff` never refreshes the index file, so no index entry, object or ref
// changes. Only the index target keeps GIT_INDEX_FILE, the index a pre-commit hook of `git commit -a`
// names; every other read finds the repository from the root alone (FR-NODE-227).

export interface WorkspaceCodeSizeOptions {
  readonly base?: string;
  readonly head?: string;
  readonly staged?: boolean;
}

type Target = { kind: "worktree" } | { kind: "index" } | { kind: "commit"; rev: string };

/** A file larger than this is not read and is reported unchecked; a long hand-written source file stays well under it. */
const READ_CAP_BYTES = 16 * 1024 * 1024;
const REGULAR_FILE_MODES: ReadonlySet<string> = new Set(["100644", "100755"]);
/** The tree of an empty repository: the base of a first commit. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/**
 * @req IR-CLI-130 AC-1 AC-6 — the one entry the CLI, MCP and the pre-commit runner share: the code line
 * limit state.md holds (IR-CLI-131), HEAD as the base unless one is named, and the target the options name.
 */
export async function checkWorkspaceCodeSize(root: ProjectRoot, options: WorkspaceCodeSizeOptions): Promise<Result<CodeSizeReport>> {
  if (options.staged === true && options.head !== undefined) return fail("USAGE", "--staged and --head name two targets; give one");
  const base = options.base ?? "HEAD";
  const target: Target = options.head !== undefined ? { kind: "commit", rev: options.head } : options.staged === true ? { kind: "index" } : { kind: "worktree" };
  // A checkout of the repository that holds no SRS has no code line limit set, so the default applies.
  const codeLineLimit = existsSync(path.join(root.root, "docs", "spec", "00.index.md")) ? (await getWorkMode(root)).codeLineLimit : DEFAULT_CODE_LINE_LIMIT;
  const label = target.kind === "commit" ? target.rev : target.kind;
  const top = await topLevelOf(root.root, target);
  if (!top.ok) return top;
  return checkCodeSize({ limit: codeLineLimit, base, target: label }, gitCodeSizeSources(top.value, base, target));
}

/**
 * @req IR-CLI-130 AC-7 — the directory every read runs in. A diff names paths from the git top level while
 * `ls-files`, `hash-object` and `check-attr` take them from the current directory; only at the top level are
 * the two the same path. Two commits compare without a work tree, as in a bare repository, where git names
 * paths alike from anywhere, so there the root serves; the other targets need the top level and stop without it.
 */
async function topLevelOf(root: string, target: Target): Promise<Result<string>> {
  const answer = await git(root, ["--no-optional-locks", "rev-parse", "--show-toplevel"], environmentWithoutRepositoryLocation());
  if (answer.code === 0) return ok(answer.stdout.replace(/\r?\n$/, ""));
  return target.kind === "commit" && answer.failure === undefined ? ok(root) : unanswered("find the top level of the repository", answer);
}

function unanswered(what: string, answer: GitAnswer): Result<never> {
  const said = answer.stderr.split(/\r?\n/).find((line) => line.trim() !== "")?.trim();
  const reason =
    answer.failure === "timeout" ? "git timed out" : answer.failure === "unavailable" ? "git could not be started" : `git exited ${answer.code ?? "without a code"}${said === undefined ? "" : `: ${said}`}`;
  return fail("IO", `could not ${what}: ${reason}`);
}

/** The commit `rev` names, the empty tree when HEAD is unborn, or a USAGE refusal when it names none. */
async function resolveCommit(root: string, rev: string, env: NodeJS.ProcessEnv): Promise<Result<string>> {
  if (rev === "" || rev.startsWith("-")) return fail("USAGE", `'${rev}' is not a revision`);
  const answer = await git(root, ["--no-optional-locks", "rev-parse", "--verify", "--quiet", `${rev}^{commit}`], env);
  if (answer.code === 0) return ok(answer.stdout.trim());
  if (answer.code !== 1) return unanswered(`resolve ${rev}`, answer);
  if (rev === "HEAD" && (await git(root, ["--no-optional-locks", "symbolic-ref", "--quiet", "HEAD"], env)).code === 0) return ok(EMPTY_TREE);
  return fail("USAGE", `${rev} names no commit`);
}

/** A change the check can judge; a symbolic link or other non-regular file becomes `X`, which it leaves out. */
function toChange(entry: RawDiffEntry): CodeSizeChange {
  if (entry.status !== "D" && !REGULAR_FILE_MODES.has(entry.dstMode)) return { status: "X", path: entry.dstPath, basePath: null };
  if (entry.status === "A") return { status: "A", path: entry.dstPath, basePath: null };
  return { status: entry.status, path: entry.dstPath, basePath: entry.srcPath };
}

/** `root` is a git top level, so a path git answers with joins onto it as it is. */
function gitCodeSizeSources(root: string, base: string, target: Target): CodeSizeSources {
  const env = environmentWithoutRepositoryLocation();
  const hookIndex = process.env.GIT_INDEX_FILE;
  // git gives a hook this path from the top level, wherever the hook has moved to since.
  const readEnv = target.kind === "index" && hookIndex !== undefined && hookIndex !== "" ? { ...env, GIT_INDEX_FILE: path.resolve(root, hookIndex) } : env;
  let baseCommit = base;
  let targetCommit = target.kind === "commit" ? target.rev : "";

  async function readBlob(spec: string, what: string): Promise<Result<FileText>> {
    const size = await git(root, ["--no-optional-locks", "cat-file", "-s", spec], readEnv);
    if (size.code !== 0) return unanswered(`read the size of ${what}`, size);
    if (Number(size.stdout.trim()) > READ_CAP_BYTES) return ok({ unchecked: `larger than ${READ_CAP_BYTES} bytes` });
    const blob = await git(root, ["--no-optional-locks", "cat-file", "blob", spec], readEnv);
    return blob.code === 0 ? ok({ text: blob.stdout }) : unanswered(`read ${what}`, blob);
  }

  /**
   * `diff-index` does not refresh the index, so a file whose time changed but whose content did not comes
   * back modified with an unknown working-tree object; hashing it tells the two apart.
   */
  async function withoutUnchanged(entries: readonly RawDiffEntry[]): Promise<Result<RawDiffEntry[]>> {
    const unknown = entries.filter((entry) => entry.status === "M" && /^0+$/.test(entry.dstOid));
    if (unknown.length === 0) return ok([...entries]);
    const hashed = await git(root, ["--no-optional-locks", "hash-object", "--stdin-paths"], env, unknown.map((entry) => `${entry.dstPath}\n`).join(""));
    if (hashed.code !== 0) return unanswered("hash the changed files", hashed);
    const oids = hashed.stdout.split(/\r?\n/).filter((line) => line !== "");
    const unchanged = new Set(unknown.filter((entry, index) => oids[index] === entry.srcOid).map((entry) => entry.dstPath));
    return ok(entries.filter((entry) => !unchanged.has(entry.dstPath)));
  }

  /** Untracked files; one whose content equals a file deleted from the working tree is that file moved. */
  async function untrackedChanges(deleted: ReadonlyMap<string, string>): Promise<Result<CodeSizeChange[]>> {
    const listed = await git(root, ["--no-optional-locks", "ls-files", "--others", "--exclude-standard", "-z"], env);
    if (listed.code !== 0) return unanswered("list the untracked files", listed);
    const changes: CodeSizeChange[] = [];
    const regular: string[] = [];
    for (const file of listed.stdout.split("\0").filter((entry) => entry !== "")) {
      if ((await lstat(path.join(root, file))).isFile()) regular.push(file);
      else changes.push({ status: "X", path: file, basePath: null });
    }
    const movedFrom = new Map<string, string>();
    if (deleted.size > 0 && regular.length > 0) {
      const hashed = await git(root, ["--no-optional-locks", "hash-object", "--stdin-paths"], env, regular.map((file) => `${file}\n`).join(""));
      if (hashed.code !== 0) return unanswered("hash the untracked files", hashed);
      const oids = hashed.stdout.split(/\r?\n/).filter((line) => line !== "");
      const deletedByOid = new Map([...deleted].map(([file, oid]) => [oid, file] as const));
      regular.forEach((file, index) => {
        const source = deletedByOid.get(oids[index] ?? "");
        if (source !== undefined) movedFrom.set(file, source);
      });
    }
    for (const file of regular) {
      const source = movedFrom.get(file);
      changes.push(source === undefined ? { status: "A", path: file, basePath: null } : { status: "R", path: file, basePath: source });
    }
    return ok(changes);
  }

  return {
    async changes() {
      const resolvedBase = await resolveCommit(root, base, env);
      if (!resolvedBase.ok) return resolvedBase;
      baseCommit = resolvedBase.value;
      const verb = target.kind === "worktree" ? "diff-index" : "diff";
      const args = ["--no-optional-locks", verb, "--raw", "-z", "-M", "--no-abbrev", "--no-ext-diff", "--no-relative", "--ignore-submodules=all"];
      if (target.kind === "commit") {
        const resolvedTarget = await resolveCommit(root, target.rev, env);
        if (!resolvedTarget.ok) return resolvedTarget;
        targetCommit = resolvedTarget.value;
        args.push(baseCommit, targetCommit);
      } else {
        if (target.kind === "index") args.push("--cached");
        args.push(baseCommit);
      }
      const diff = await git(root, [...args, "--"], readEnv);
      if (diff.code !== 0) return unanswered("list the changed files", diff);
      if (target.kind !== "worktree") return ok(parseRawDiff(diff.stdout).map(toChange));
      const changed = await withoutUnchanged(parseRawDiff(diff.stdout));
      if (!changed.ok) return changed;
      const entries = changed.value;
      const deleted = new Map(entries.filter((entry) => entry.status === "D").map((entry) => [entry.srcPath, entry.srcOid] as const));
      const untracked = await untrackedChanges(deleted);
      if (!untracked.ok) return untracked;
      const moved = new Set(untracked.value.flatMap((change) => (change.status === "R" && change.basePath !== null ? [change.basePath] : [])));
      return ok([...entries.filter((entry) => !(entry.status === "D" && moved.has(entry.srcPath))).map(toChange), ...untracked.value]);
    },

    async generated(paths) {
      if (paths.length === 0) return ok(new Set<string>());
      const args = ["--no-optional-locks", "check-attr", "-z", "--stdin", ...(target.kind === "index" ? ["--cached"] : []), "linguist-generated"];
      const answer = await git(root, args, readEnv, paths.map((file) => `${file}\0`).join(""));
      if (answer.code !== 0) return unanswered("read the linguist-generated attribute", answer);
      const fields = answer.stdout.split("\0");
      const marked = new Set<string>();
      for (let index = 0; index + 2 < fields.length; index += 3) {
        if (fields[index + 2] === "set" || fields[index + 2] === "true") marked.add(fields[index] as string);
      }
      return ok(marked);
    },

    readBase: (file) => readBlob(`${baseCommit}:${file}`, `${file} at ${base}`),

    async readTarget(file) {
      if (target.kind === "index") return readBlob(`:${file}`, `${file} in the index`);
      if (target.kind === "commit") return readBlob(`${targetCommit}:${file}`, `${file} at ${target.rev}`);
      const full = path.join(root, file);
      if ((await lstat(full)).size > READ_CAP_BYTES) return ok({ unchecked: `larger than ${READ_CAP_BYTES} bytes` });
      return ok({ text: await readFile(full, "utf8") });
    }
  };
}
