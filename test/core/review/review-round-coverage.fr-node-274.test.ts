import { describe, expect, it } from "vitest";
import { checkReviewRound, type ReviewRoundSources } from "../../../src/core/review/review-round.js";
import { objectTypesFrom } from "./support/object-types.js";

// FR-NODE-274 AC-4 (GitHub issue 72) — a latest round recorded with `coverage_passed: false` names
// `coverage` among the reasons, read as recorded (AC-7: the check runs no comparison). Verdicts,
// counts and the other reasons are what they were.

const RUN = "run-1";
const TREES = ["1", "2", "3", "4", "5"].map((digit) => digit.repeat(40));

function round(n: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    round: n,
    tree_sha: TREES[n - 1],
    scope: n === 1 ? "full" : "since-prev",
    scope_widen_reason: null,
    files: [],
    tokens_used: 100,
    residual_count: 0,
    coverage_passed: true,
    findings: [],
    ...over
  };
}

function state(rounds: unknown[], limits: Record<string, unknown> = {}): Record<string, unknown> {
  return { limits: { round_cap: 5, token_budget: null, ...limits }, rounds };
}

function sources(value: unknown, diffs: Record<string, string[]> = {}): ReviewRoundSources {
  return {
    readState: async () => JSON.stringify(value),
    objectTypes: objectTypesFrom(TREES),
    changedPaths: async (from, to) => diffs[`${from}..${to}`] ?? [],
    mergeCommits: async () => undefined,
    firstLine: async () => undefined
  };
}

async function verdictOf(value: unknown, diffs: Record<string, string[]> = {}) {
  const result = await checkReviewRound(RUN, sources(value, diffs));
  if (!result.ok) throw new Error(`expected a verdict, got ${result.error.code}: ${result.error.message}`);
  return result.value;
}

const blocking = { id: "B-1", tier: "block", family: "f", introduced_by_round: null };

describe("FR-NODE-274 AC-4 — a recorded coverage failure is a reason", () => {
  // @req FR-NODE-274 AC-4
  it("continues with reason coverage when nothing blocks, no residual remains and coverage failed", async () => {
    const report = await verdictOf(state([round(1, { coverage_passed: false })]));
    expect(report.verdict).toBe("CONTINUE");
    expect(report.reasons).toEqual(["coverage"]);
  });

  // @req FR-NODE-274 AC-4
  it("stops NEEDS_USER at the cap with coverage before round-cap", async () => {
    const rounds = [1, 2, 3, 4].map((n) => round(n, { coverage_passed: false }));
    const report = await verdictOf(state([...rounds, round(5, { coverage_passed: false })]));
    expect(report.verdict).toBe("NEEDS_USER");
    expect(report.reasons).toEqual(["coverage", "round-cap"]);
  });

  // @req FR-NODE-274 AC-4
  it("names coverage beside a blocking finding and before the token-budget stop", async () => {
    const open = await verdictOf(state([round(1, { coverage_passed: false, findings: [blocking] })]));
    expect(open).toMatchObject({ verdict: "CONTINUE", reasons: ["coverage"] });
    const spent = await verdictOf(state([round(1, { coverage_passed: false, tokens_used: 301 })], { token_budget: 300 }));
    expect(spent).toMatchObject({ verdict: "NEEDS_USER", reasons: ["coverage", "token-budget"] });
  });

  // @req FR-NODE-274 AC-4
  it("puts coverage after a scope failure and before the earlier-fix majority stop", async () => {
    const diff = { [`${TREES[0]}..${TREES[1]}`]: ["src/a.ts"] };
    const scoped = await verdictOf(state([round(1), round(2, { coverage_passed: false })]), diff);
    expect(scoped).toMatchObject({ verdict: "CONTINUE", reasons: ["scope", "coverage"] });
    const earlier = { id: "B-2", tier: "block", family: "f", introduced_by_round: 1 };
    const majority = await verdictOf(state([round(1), round(2, { files: ["src/a.ts"], coverage_passed: false, findings: [earlier] })]), diff);
    expect(majority).toMatchObject({ verdict: "NEEDS_USER", reasons: ["coverage", "earlier-fix-majority"] });
  });

  // @req FR-NODE-274 AC-4
  it("names no coverage reason when the latest round's coverage passed, even if an earlier round's failed", async () => {
    const passed = await verdictOf(state([round(1, { coverage_passed: false, findings: [blocking] }), round(2, { files: [] })]));
    expect(passed).toMatchObject({ verdict: "PASS", reasons: [] });
    const blocked = await verdictOf(state([round(1, { coverage_passed: false }), round(2, { findings: [blocking] })]));
    expect(blocked).toMatchObject({ verdict: "CONTINUE", reasons: [] });
  });

  // @req FR-NODE-274 AC-4 AC-7
  it("leaves the verdict and the counts what they were without the reason", async () => {
    const failed = await verdictOf(state([round(1, { coverage_passed: false, findings: [blocking] })], { round_cap: 1 }));
    const passed = await verdictOf(state([round(1, { findings: [blocking] })], { round_cap: 1 }));
    expect(failed.verdict).toBe(passed.verdict);
    expect(failed.counts).toEqual(passed.counts);
    expect(failed.reasons).toEqual(["coverage", "round-cap"]);
    expect(passed.reasons).toEqual(["round-cap"]);
  });
});
