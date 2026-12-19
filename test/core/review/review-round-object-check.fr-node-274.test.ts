import { describe, expect, it } from "vitest";
import { checkReviewRound, type ObjectTypes, type ReviewRoundSources } from "../../../src/core/review/review-round.js";

// FR-NODE-274 AC-11 — the recorded objects are checked with one read, and a read git did not answer is
// IO, not VALIDATION: an object that exists must not be reported missing because git timed out or failed.

const RUN = "run-1";
const TREES = ["1".repeat(40), "2".repeat(40)];
const HEADS = ["a".repeat(40), "b".repeat(40)];

function state(): string {
  const rounds = TREES.map((tree, index) => ({
    round: index + 1,
    tree_sha: tree,
    head_sha: HEADS[index],
    scope: index === 0 ? "full" : "since-prev",
    scope_widen_reason: null,
    files: [],
    tokens_used: 1,
    residual_count: 0,
    coverage_passed: true,
    findings: []
  }));
  return JSON.stringify({ skill: "kiwi-review-fix-loop", phase: "review", limits: { round_cap: 5, token_budget: null }, rounds });
}

function sources(answer: ObjectTypes, asked: string[][] = []): ReviewRoundSources {
  return {
    readState: async () => state(),
    objectTypes: async (shas) => {
      asked.push([...shas]);
      return answer;
    },
    changedPaths: async () => [],
    mergeCommits: async () => [],
    firstLine: async () => undefined
  };
}

const PRESENT: ObjectTypes = { answered: true, types: Object.fromEntries([...TREES.map((sha) => [sha, "tree"]), ...HEADS.map((sha) => [sha, "commit"])]) };

describe("FR-NODE-274 AC-11 — one read of every recorded object; no answer is IO", () => {
  it("FR-NODE-274 AC-11: asks for every tree_sha and head_sha in one read and passes when all exist", async () => {
    const asked: string[][] = [];
    const result = await checkReviewRound(RUN, sources(PRESENT, asked));
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(asked).toHaveLength(1);
    expect([...(asked[0] ?? [])].sort()).toEqual([...TREES, ...HEADS].sort());
  });

  it("FR-NODE-274 AC-11: reports IO, naming the reason and asking for a rerun, when git did not answer", async () => {
    const result = await checkReviewRound(RUN, sources({ answered: false, reason: "git timed out after 10 s" }));
    if (result.ok) throw new Error(`expected a refusal, got ${result.value.verdict}`);
    expect(result.error.code).toBe("IO");
    expect(result.error.message).toContain("git timed out after 10 s");
    expect(result.error.message).toContain("run the check again");
    expect(result.error.message).not.toContain("names no");
  });

  it("FR-NODE-274 AC-5: a tree_sha git reports missing stays VALIDATION", async () => {
    const result = await checkReviewRound(RUN, sources({ answered: true, types: { ...PRESENT.answered ? PRESENT.types : {}, [TREES[1] as string]: "missing" } }));
    if (result.ok) throw new Error(`expected a refusal, got ${result.value.verdict}`);
    expect(result.error.code).toBe("VALIDATION");
    expect(result.error.message).toContain(`rounds[1].tree_sha ${TREES[1]} names no tree object`);
  });

  it("FR-NODE-274 AC-9: a head_sha that names a tree, not a commit, stays VALIDATION", async () => {
    const result = await checkReviewRound(RUN, sources({ answered: true, types: { ...(PRESENT.answered ? PRESENT.types : {}), [HEADS[0] as string]: "tree" } }));
    if (result.ok) throw new Error(`expected a refusal, got ${result.value.verdict}`);
    expect(result.error.code).toBe("VALIDATION");
    expect(result.error.message).toContain(`rounds[0].head_sha ${HEADS[0]} names no commit object`);
  });
});
