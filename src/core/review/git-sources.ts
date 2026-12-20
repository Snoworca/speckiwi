import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { environmentWithoutRepositoryLocation, git, type GitAnswer } from "../root-facts.js";
import type { ObjectTypes, ReviewRoundSources } from "./review-round.js";

// @req FR-NODE-274 AC-2 AC-5 AC-6 AC-9 — the review-round check's reads of a workspace: the state file, and
// git's read verbs (`cat-file --batch-check`, `cat-file blob`, `diff --name-only`, `rev-list --parents --ancestry-path`, `rev-list --merges`) under `--no-optional-locks`, so
// neither the index nor the object store nor a ref is touched. The repository is the one `-C` finds
// (FR-NODE-227).

/**
 * `cat-file --batch-check` answers each line it reads with `<sha> <type>`, or `<sha> missing` for an
 * object it does not have; only that line makes an object missing. Anything short of exit 0 with a line
 * for every sha asked is no answer. @req FR-NODE-274 AC-11
 */
function objectTypesOf(answer: GitAnswer, shas: readonly string[]): ObjectTypes {
  if (answer.failure === "timeout") return { answered: false, reason: "git timed out" };
  if (answer.failure === "unavailable") return { answered: false, reason: "git could not be started or its output could not be read to the end" };
  if (answer.code !== 0) {
    const first = answer.stderr.split(/\r?\n/).find((line) => line.trim() !== "");
    return { answered: false, reason: `git exited ${answer.code ?? "without a code"}${first === undefined ? "" : `: ${first.trim()}`}` };
  }
  const types: Record<string, string> = {};
  for (const line of answer.stdout.split(/\r?\n/)) {
    const [sha, type] = line.trim().split(" ");
    if (sha !== undefined && type !== undefined) types[sha] = type;
  }
  const unanswered = shas.filter((sha) => types[sha] === undefined);
  return unanswered.length === 0 ? { answered: true, types } : { answered: false, reason: `git gave no answer for ${unanswered.join(", ")}` };
}

export function workspaceReviewRoundSources(root: string): ReviewRoundSources {
  const env = environmentWithoutRepositoryLocation();
  return {
    readState: async (relativePath) => {
      const file = path.join(root, relativePath);
      return existsSync(file) ? readFile(file, "utf8") : undefined;
    },
    objectTypes: async (shas) => objectTypesOf(await git(root, ["--no-optional-locks", "cat-file", "--batch-check=%(objectname) %(objecttype)"], env, shas.map((sha) => `${sha}\n`).join("")), shas),
    mergeCommits: async (fromCommit, toCommit) => {
      const ancestry = await ancestryPath(root, fromCommit, toCommit, env);
      if (ancestry !== undefined) return ancestry === "rewritten" ? mergesSince(root, fromCommit, toCommit, env) : ancestry.merges;
      return undefined;
    },
    changedPaths: async (fromTree, toTree) => {
      const answer = await git(root, ["--no-optional-locks", "diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-relative", fromTree, toTree, "--"], env);
      return answer.code === 0 ? answer.stdout.split("\0").filter((entry) => entry !== "") : undefined;
    },
    firstLine: async (tree, posixPath) => {
      const answer = await git(root, ["--no-optional-locks", "cat-file", "blob", `${tree}:${posixPath}`], env);
      return answer.code === 0 ? answer.stdout.split(/\r?\n/, 1)[0] : undefined;
    }
  };
}

/**
 * @req FR-NODE-274 AC-9 — the merges among the commits descended from `fromCommit` that `toCommit`
 * reaches, or "rewritten" when `fromCommit` is not an ancestor of `toCommit`.
 */
async function ancestryPath(root: string, fromCommit: string, toCommit: string, env: NodeJS.ProcessEnv): Promise<{ merges: string[] } | "rewritten" | undefined> {
  const answer = await git(root, ["--no-optional-locks", "rev-list", "--parents", "--ancestry-path", `${fromCommit}..${toCommit}`, "--"], env);
  if (answer.code !== 0) return undefined;
  const merges: string[] = [];
  let reachesTo = toCommit === fromCommit;
  for (const line of answer.stdout.split(/\r?\n/)) {
    const [sha, ...parents] = line.split(" ").filter((part) => part !== "");
    if (sha === undefined) continue;
    if (sha === toCommit) reachesTo = true;
    if (parents.length > 1) merges.push(sha);
  }
  return reachesTo ? { merges } : "rewritten";
}

async function mergesSince(root: string, fromCommit: string, toCommit: string, env: NodeJS.ProcessEnv): Promise<string[] | undefined> {
  const answer = await git(root, ["--no-optional-locks", "rev-list", "--merges", `${fromCommit}..${toCommit}`, "--"], env);
  return answer.code === 0 ? answer.stdout.split(/\r?\n/).filter((line) => line !== "") : undefined;
}