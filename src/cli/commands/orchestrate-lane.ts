import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LaneKey } from "../../core/orchestrator/lane-adoption.js";
import { isLaneRef, LANE_PIN_FILE, runRefPrefixes, samePath, type LaneIdentity, type LanePin } from "../../core/orchestrator/resume.js";
import { git, realOrResolved } from "../../core/root-facts.js";
import { gitCommonDir, parseWorktrees, worktreeIdentity } from "./orchestrate-facts.js";

// @req FR-NODE-362 AC-1 — `orchestrate lane pin`: a lane worktree's identity, fixed at dispatch in the
// worktree's own git directory, where removing the worktree removes it too.

export type PreparedPin = { ok: true; identity: LaneIdentity; pinPath: string; pin: LanePin } | { ok: false; problem: string };

/**
 * The identity a pin of `worktree` would record, or why the worktree cannot be pinned for this lane.
 * Writes nothing: `writeLanePin` does, so a refused or dry call leaves no file.
 */
export async function prepareLanePin(root: string, key: LaneKey, worktree: string): Promise<PreparedPin> {
  const target = await realOrResolved(path.resolve(root, worktree));
  const listed = await git(root, ["worktree", "list", "--porcelain"]);
  if (listed.code !== 0) return { ok: false, problem: "git could not list the repository's worktrees" };
  const tree = parseWorktrees(listed.stdout).find((entry) => samePath(entry.path, target));
  if (tree === undefined) return { ok: false, problem: `${worktree} is not a worktree of this repository` };
  if (tree.primary === true) return { ok: false, problem: `${worktree} is the repository's own worktree, not a lane worktree` };
  if (tree.branch === null || !isLaneRef(tree.branch, key.lane, runRefPrefixes(key.runId))) {
    return { ok: false, problem: `${worktree} is on ${tree.branch ?? "a detached HEAD"}, not on the branch of lane ${key.lane} of run ${key.runId}` };
  }
  const { gitDir } = await worktreeIdentity(tree.path);
  const commonDir = await gitCommonDir(root);
  if (gitDir === undefined || commonDir === undefined) return { ok: false, problem: `the git directory of ${worktree} could not be read` };
  const token = randomUUID();
  return {
    ok: true,
    identity: { worktree: tree.path, git_dir: gitDir, common_dir: commonDir, token },
    pinPath: path.join(gitDir, LANE_PIN_FILE),
    pin: { run_id: key.runId, wave: key.wave, stage: key.stage, lane: key.lane, token }
  };
}

export async function writeLanePin(prepared: Extract<PreparedPin, { ok: true }>): Promise<void> {
  await writeFile(prepared.pinPath, `${JSON.stringify(prepared.pin, null, 2)}\n`, "utf8");
}

/** Takes back a pin whose journal record could not be written, so the lane is left as it was. */
export async function removeLanePin(prepared: Extract<PreparedPin, { ok: true }>): Promise<void> {
  await rm(prepared.pinPath, { force: true });
}
