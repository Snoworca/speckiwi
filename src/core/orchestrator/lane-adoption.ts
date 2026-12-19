// @req FR-NODE-362 AC-4 — the evidence `orchestrate lane adopt` checks before it pins a lane that was
// dispatched without an identity. Pure: the CLI collects every git fact and passes it in.
import { sameWave, type WavesEvent } from "./journal-schema.js";
import { mergeWitnessOf, readLaneDisposition } from "./lane-state.js";
import { isLaneRef, runRefPrefixes, samePath, type GitFacts } from "./resume.js";
import type { WavesJournalView } from "./waves-journal.js";

export interface LaneKey {
  runId: string;
  wave: number;
  stage: number;
  lane: string;
}

export interface AdoptionProblem {
  condition: string;
  detail?: string;
}

export interface AdoptionInput {
  view: WavesJournalView;
  key: LaneKey;
  gitFacts: GitFacts;
  /** The worktree to adopt, as the caller named it, already resolved to an absolute path. */
  worktree: string;
  /** Commits reachable from a branch and not from the base that carry this run's and lane's trailers. */
  laneCommitsPastBase: readonly string[];
}

/** The lane's `dispatch-lane` lines, oldest first. */
export function laneDispatches(view: WavesJournalView, key: LaneKey): WavesEvent[] {
  return laneEvents(view, key).filter((event) => event.verb === "dispatch-lane");
}

function laneEvents(view: WavesJournalView, key: LaneKey): WavesEvent[] {
  return view.lines.filter((event) => event.lane === key.lane && sameWave(event.wave, `wave-${key.wave}`) && (typeof event.stage !== "number" || event.stage === key.stage));
}

/**
 * Every reason the lane cannot be adopted; empty when it can. Adoption is the person's statement that
 * the worktree is the lane's, so each condition is one a resume would otherwise have had to prove: the
 * dispatch finished, nothing landed or settled the lane, no commit anywhere carries its work, and the
 * worktree sits on the lane branch at the base, clean and unlocked.
 */
export function adoptionProblems(input: AdoptionInput): AdoptionProblem[] {
  const { view, key, gitFacts } = input;
  const problems: AdoptionProblem[] = [];
  const dispatches = laneDispatches(view, key);
  const last = dispatches[dispatches.length - 1];
  if (last === undefined) return [{ condition: "no-dispatch" }];
  if (last.event !== "result") problems.push({ condition: "dispatch-interrupted", detail: `journal line ${last.journalLine}` });
  if (last.isolation?.lane_identity !== undefined) problems.push({ condition: "already-pinned" });
  const recorded = last.isolation?.base_sha;
  const base = typeof recorded === "string" ? gitFacts.resolvedShas?.[recorded] : undefined;
  if (typeof recorded !== "string") problems.push({ condition: "base-unrecorded" });
  else if (base === undefined) problems.push({ condition: "base-unresolved", detail: recorded });

  // @req FR-NODE-363 AC-4 — an unanswered list reads as none below; adoption needs it to be known.
  if ((gitFacts.unanswered ?? []).length > 0) problems.push({ condition: "git-unanswered", detail: (gitFacts.unanswered ?? []).join(", ") });

  const events = laneEvents(view, key);
  if (events.some((event) => event.verb === "integrate-lane" && event.event === "result")) problems.push({ condition: "integrated" });
  const disposition = readLaneDisposition(view.lines, { wave: key.wave, stage: key.stage, lane: key.lane });
  if (!disposition.ok || disposition.disposition !== null) problems.push({ condition: "disposition" });
  const witness = mergeWitnessOf(gitFacts.integrationCommits ?? [], key.runId, key);
  if (witness !== undefined) problems.push({ condition: "merge-witness", detail: witness.commit });
  if (input.laneCommitsPastBase.length > 0) problems.push({ condition: "lane-commit-past-base", detail: input.laneCommitsPastBase.join(", ") });

  const prefixes = runRefPrefixes(key.runId);
  const branch = gitFacts.branches.find((entry) => isLaneRef(entry.name, key.lane, prefixes));
  if (branch === undefined) problems.push({ condition: "branch-missing" });
  else if (base !== undefined && branch.sha !== base) problems.push({ condition: "branch-not-at-base", detail: branch.sha });

  const tree = gitFacts.worktrees.find((entry) => samePath(entry.path, input.worktree));
  if (tree === undefined || tree.primary === true) {
    problems.push({ condition: "worktree-missing", detail: input.worktree });
  } else {
    if (branch === undefined || tree.branch !== branch.name || tree.head !== base) problems.push({ condition: "worktree-not-on-lane-branch", detail: tree.branch ?? "detached" });
    if (tree.clean !== true) problems.push({ condition: "worktree-not-clean" });
    if (tree.locked) problems.push({ condition: "worktree-locked", ...(tree.lockReason ? { detail: tree.lockReason } : {}) });
  }
  const others = gitFacts.worktrees.filter((entry) => entry !== tree && entry.branch !== null && isLaneRef(entry.branch, key.lane, prefixes));
  if (others.some((entry) => entry.clean !== true)) problems.push({ condition: "lane-worktree-not-clean" });
  return problems;
}
