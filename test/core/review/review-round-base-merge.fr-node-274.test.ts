import { describe, expect, it } from "vitest";
import { checkReviewRound, type ReviewRoundSources } from "../../../src/core/review/review-round.js";
import { objectTypesFrom } from "./support/object-types.js";

// FR-NODE-274 AC-9 — the optional head_sha and the base-merge guidance, judged over recorded state and a
// fake git. The guidance only adds to the scope report: every verdict, reason and count stays what the
// same state without head_sha gets. The real-git run is in test/cli/review-round-base-merge.fr-node-274.test.ts.

const RUN = "run-1";
const TREES = ["1", "2", "3"].map((digit) => digit.repeat(40));
const HEADS = ["a", "b", "c"].map((digit) => digit.repeat(40));
const MERGE = "d".repeat(40);
const MISSING_DIFF = { [`${TREES[0]}..${TREES[1]}`]: ["src/a.ts", "src/other.ts"] };

function round(n: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    round: n,
    tree_sha: TREES[n - 1],
    scope: n === 1 ? "full" : "since-prev",
    scope_widen_reason: null,
    files: ["src/a.ts"],
    tokens_used: 100,
    residual_count: 0,
    coverage_passed: true,
    findings: [],
    ...over
  };
}

function withHeads(rounds: Record<string, unknown>[]): Record<string, unknown>[] {
  return rounds.map((entry, index) => ({ ...entry, head_sha: HEADS[index] }));
}

function state(rounds: unknown[], limits: Record<string, unknown> = {}): Record<string, unknown> {
  return { limits: { round_cap: 5, token_budget: null, ...limits }, rounds };
}

interface Git {
  diffs?: Record<string, string[]>;
  merges?: Record<string, string[] | undefined>;
  commits?: readonly string[];
}

function sources(value: unknown, git: Git = {}): ReviewRoundSources & { mergeCalls: string[] } {
  const mergeCalls: string[] = [];
  return {
    mergeCalls,
    readState: async () => JSON.stringify(value),
    objectTypes: objectTypesFrom(TREES, git.commits ?? [...HEADS, MERGE]),
    changedPaths: async (from, to) => (git.diffs ?? MISSING_DIFF)[`${from}..${to}`] ?? [],
    mergeCommits: async (from, to) => {
      mergeCalls.push(`${from}..${to}`);
      const key = `${from}..${to}`;
      return git.merges !== undefined && key in git.merges ? git.merges[key] : [MERGE];
    },
    firstLine: async () => undefined
  };
}

async function reportOf(value: unknown, git: Git = {}) {
  const result = await checkReviewRound(RUN, sources(value, git));
  if (!result.ok) throw new Error(`expected a verdict, got ${result.error.code}: ${result.error.message}`);
  return result.value;
}

describe("FR-NODE-274 AC-9 — a full round with no widen reason gets no base-merge guidance", () => {
  // @req FR-NODE-274 AC-9
  it("leaves the guidance out of a full round whose widen reason is empty, below the cap and at it", async () => {
    for (const roundCap of [5, 2]) {
      for (const reason of ["", "  ", null]) {
        const report = await reportOf(state(withHeads([round(1), round(2, { scope: "full", scope_widen_reason: reason })]), { round_cap: roundCap }));
        expect(report.reasons).toContain("scope");
        expect(report.scope.widenReasonMissing).toBe(true);
        expect("mergeGuidance" in report.scope).toBe(false);
      }
    }
  });
});

describe("FR-NODE-274 AC-9 — the base-merge guidance on a since-prev scope failure", () => {
  // @req FR-NODE-274 AC-9
  it("lists the merge commits between the two heads and tells the lead to review the round again over the full scope", async () => {
    const report = await reportOf(state(withHeads([round(1), round(2)])));
    expect(report.verdict).toBe("CONTINUE");
    expect(report.reasons).toEqual(["scope"]);
    expect(report.scope.missingFiles).toEqual(["src/other.ts"]);
    expect(report.scope.mergeGuidance?.mergeCommits).toEqual([MERGE]);
    const text = report.scope.mergeGuidance?.text ?? "";
    expect(text).toContain("base branch");
    expect(text).toContain('scope "full"');
    expect(text).toContain("scope_widen_reason");
    expect(text).toContain("cannot tell which missing files those merges brought in");
    expect(text).toContain("add to that round's files[] every missing file this branch changed, committed or not");
    expect(Object.keys(report.scope.mergeGuidance ?? {}).sort()).toEqual(["mergeCommits", "text"]);
  });

  // @req FR-NODE-274 AC-9
  it("asks git for the merges reachable from round N's head and not from round N-1's", async () => {
    const value = state(withHeads([round(1), round(2), round(3)]));
    const git = sources(value, { diffs: { [`${TREES[1]}..${TREES[2]}`]: ["src/other.ts"] } });
    const result = await checkReviewRound(RUN, git);
    expect(result.ok && result.value.scope.mergeGuidance?.mergeCommits).toEqual([MERGE]);
    expect(git.mergeCalls).toEqual([`${HEADS[1]}..${HEADS[2]}`]);
  });

  // @req FR-NODE-274 AC-9
  it("leaves an old record without head_sha exactly as it was reported before", async () => {
    const report = await reportOf(state([round(1), round(2)]));
    expect(report).toEqual({
      statePath: `.kiwi/sessions/${RUN}/state.json`,
      round: 2,
      verdict: "CONTINUE",
      reasons: ["scope"],
      scope: { checked: true, scope: "since-prev", failed: true, missingFiles: ["src/other.ts"], widenReasonMissing: false },
      counts: { block: 0, record: 0, blockIntroducedEarlier: 0, residual: 0, tokensUsed: 200, tokenBudget: null, roundCap: 5 }
    });
    expect("mergeGuidance" in report.scope).toBe(false);
  });

  // @req FR-NODE-274 AC-9
  it("adds no guidance when either head is absent or null, no merge lies between them, or git cannot list them", async () => {
    const cases: [string, Record<string, unknown>, Git][] = [
      ["round N-1 without head_sha", state([round(1), round(2, { head_sha: HEADS[1] })]), {}],
      ["round N with a null head_sha", state([round(1, { head_sha: HEADS[0] }), round(2, { head_sha: null })]), {}],
      ["no merge commit", state(withHeads([round(1), round(2)])), { merges: { [`${HEADS[0]}..${HEADS[1]}`]: [] } }],
      ["git cannot list", state(withHeads([round(1), round(2)])), { merges: { [`${HEADS[0]}..${HEADS[1]}`]: undefined } }]
    ];
    for (const [name, value, git] of cases) {
      const report = await reportOf(value, git);
      expect({ name, guidance: "mergeGuidance" in report.scope }).toEqual({ name, guidance: false });
      expect({ name, verdict: report.verdict, reasons: report.reasons }).toEqual({ name, verdict: "CONTINUE", reasons: ["scope"] });
    }
  });

  // @req FR-NODE-274 AC-9
  it("adds the guidance to a scope failure that stops the run NEEDS_USER, without changing the verdict", async () => {
    const capped = await reportOf(state(withHeads([round(1), round(2)]), { round_cap: 2 }));
    expect({ verdict: capped.verdict, reasons: capped.reasons }).toEqual({ verdict: "NEEDS_USER", reasons: ["scope", "round-cap"] });
    expect(capped.scope.mergeGuidance?.mergeCommits).toEqual([MERGE]);
    expect(capped.scope.mergeGuidance?.text).toContain("round cap");
    const earlier = { id: "B", tier: "block", family: "f", introduced_by_round: 1 };
    const majority = await reportOf(state(withHeads([round(1), round(2, { findings: [earlier] })])));
    expect({ verdict: majority.verdict, reasons: majority.reasons }).toEqual({ verdict: "NEEDS_USER", reasons: ["scope", "earlier-fix-majority"] });
    expect(majority.scope.mergeGuidance?.mergeCommits).toEqual([MERGE]);
  });

  // @req FR-NODE-274 AC-9
  it("adds no guidance to a round whose scope holds or that is recorded full", async () => {
    const covered = await reportOf(state(withHeads([round(1), round(2, { files: ["src/a.ts", "src/other.ts"] })])));
    expect(covered.verdict).toBe("PASS");
    expect("mergeGuidance" in covered.scope).toBe(false);
    const full = await reportOf(state(withHeads([round(1), round(2, { scope: "full", scope_widen_reason: "merged main" })])));
    expect(full.verdict).toBe("PASS");
    expect("mergeGuidance" in full.scope).toBe(false);
    const blocked = await reportOf(state(withHeads([round(1), round(2, { files: ["src/a.ts", "src/other.ts"], findings: [{ id: "B", tier: "block", family: "f", introduced_by_round: null }] })])));
    expect({ verdict: blocked.verdict, reasons: blocked.reasons }).toEqual({ verdict: "CONTINUE", reasons: [] });
    expect("mergeGuidance" in blocked.scope).toBe(false);
  });

  // @req FR-NODE-274 AC-9
  it("never changes the verdict, the reasons or the counts: no state passes with head_sha that fails without it", async () => {
    const rounds2: Record<string, unknown>[][] = [];
    for (const scope of ["since-prev", "full"]) {
      for (const files of [["src/a.ts"], ["src/a.ts", "src/other.ts"]]) {
        for (const findings of [[], [{ id: "B", tier: "block", family: "f", introduced_by_round: 1 }], [{ id: "R", tier: "record", family: "f", introduced_by_round: null }]]) {
          for (const residual of [0, 1]) {
            for (const coverage of [true, false]) {
              rounds2.push([round(1), round(2, { scope, scope_widen_reason: scope === "full" ? "merged" : null, files, findings, residual_count: residual, coverage_passed: coverage })]);
            }
          }
        }
      }
    }
    for (const limits of [{}, { round_cap: 2 }, { token_budget: 150 }]) {
      for (const rounds of rounds2) {
        const plain = await reportOf(state(rounds, limits));
        const headed = await reportOf(state(withHeads(rounds), limits));
        expect({ verdict: headed.verdict, reasons: headed.reasons, counts: headed.counts, failed: headed.scope.failed, missing: headed.scope.missingFiles }).toEqual({
          verdict: plain.verdict,
          reasons: plain.reasons,
          counts: plain.counts,
          failed: plain.scope.failed,
          missing: plain.scope.missingFiles
        });
      }
    }
  });
});

describe("FR-NODE-274 AC-9 — a recorded head_sha must name a commit", () => {
  // @req FR-NODE-274 AC-9 AC-5
  it("refuses a head_sha that is not an object ID or names no commit, naming the entry's head_sha", async () => {
    for (const [value, expected] of [
      ["HEAD", "rounds[1].head_sha must be a git commit object ID or null"],
      [42, "rounds[1].head_sha must be a git commit object ID or null"],
      ["e".repeat(40), `rounds[1].head_sha ${"e".repeat(40)} names no commit object in the repository`]
    ] as const) {
      const result = await checkReviewRound(RUN, sources(state([round(1, { head_sha: HEADS[0] }), round(2, { head_sha: value })])));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("VALIDATION");
        expect(result.error.message).toContain(".kiwi/sessions/run-1/state.json");
        expect(result.error.message).toContain(expected);
      }
    }
  });
});
