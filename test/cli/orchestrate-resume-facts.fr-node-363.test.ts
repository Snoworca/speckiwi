import { realpathSync } from "node:fs";
import { appendFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as RootFacts from "../../src/core/root-facts.js";

const probe = vi.hoisted(() => ({
  calls: [] as Array<{ root: string; args: string[] }>,
  fail: null as null | ((args: readonly string[]) => boolean),
  statusInflight: 0,
  maxStatusInflight: 0
}));

vi.mock("../../src/core/root-facts.js", async (importOriginal) => {
  const real = await importOriginal<typeof RootFacts>();
  return {
    ...real,
    git: async (root: string, args: readonly string[], ...rest: unknown[]) => {
      probe.calls.push({ root, args: [...args] });
      if (probe.fail?.(args) === true) return { code: null, stdout: "", stderr: "", failure: "timeout" };
      const status = args.includes("status");
      if (status) {
        probe.statusInflight += 1;
        probe.maxStatusInflight = Math.max(probe.maxStatusInflight, probe.statusInflight);
      }
      try {
        return await (real.git as (...all: unknown[]) => ReturnType<typeof real.git>)(root, args, ...rest);
      } finally {
        if (status) probe.statusInflight -= 1;
      }
    }
  };
});

import { BRANCH, cli, git, LANE_LINE, LANE_OPTIONS, pinnedRun, resume, RUN, sharedRun, TRAILERS, type Payload, type Run } from "./support/orchestrate-lane-run.js";

// @req FR-NODE-363 AC-1 AC-2 AC-3 AC-4 — orchestrate resume and lane adopt, collecting git facts themselves
// in a repository shared with other runs and sessions, ask git only about the lanes they classify, and
// a question git does not answer stops the lane instead of reading as "not merged".

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  probe.calls = [];
  probe.fail = null;
  probe.statusInflight = 0;
  probe.maxStatusInflight = 0;
});

const COLLECTING = new Set(["for-each-ref", "merge-base", "worktree", "status", "log"]);

/** The git calls of fact collection made since the last reset: the subcommands that read lanes and worktrees. */
function collectionCalls(): Array<{ root: string; args: string[] }> {
  return probe.calls.filter((call) => call.args.some((arg) => COLLECTING.has(arg)));
}

function samePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(realpathSync(b)).toLowerCase();
}

async function resumeProbed(run: Run) {
  probe.calls = [];
  return resume(run);
}

function expectUnanswered(answer: { exit: number; payload: Payload }, fact: string): void {
  expect(answer.exit, JSON.stringify(answer.payload)).toBe(2);
  expect(answer.payload.gate).toBe("ledger-reconciliation-divergent");
  expect(answer.payload.violations?.[0]?.klass).toBe("divergent");
  expect(answer.payload.violations?.[0]?.evidence?.reason).toBe("git-unanswered");
  expect(answer.payload.violations?.[0]?.evidence?.facts).toContain(fact);
}

function expectLandedWithoutResult(answer: { exit: number; payload: Payload }): void {
  expect(answer.exit, JSON.stringify(answer.payload)).toBe(2);
  expect(answer.payload.violations?.[0]?.klass).toBe("journal-behind-git");
}

/** The lane worked on its branch, without trailers, and the branch was merged into the integration branch. */
async function mergedLaneRun(): Promise<Run> {
  const run = await sharedRun();
  await writeFile(path.join(run.worktree, "w1.ts"), "export const w1 = 1;\n");
  git(run.worktree, "add", "w1.ts");
  git(run.worktree, "commit", "-q", "-m", "lane work");
  git(run.root, "merge", "-q", "--no-ff", "-m", "merge lane", BRANCH);
  return run;
}

/** The worker committed its trailered work straight onto the integration branch and left no lane branch. */
async function witnessedRun(): Promise<Run> {
  const run = await sharedRun();
  await writeFile(path.join(run.root, "w1.ts"), "export const w1 = 1;\n");
  git(run.root, "add", "w1.ts");
  git(run.root, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
  git(run.root, "worktree", "remove", "--force", run.worktree);
  git(run.root, "branch", "-q", "-D", BRANCH);
  return run;
}

const isIntegrationGrep = (args: readonly string[]) => args[0] === "log" && !args.includes("--all") && args.some((arg) => arg.startsWith("--grep="));
const isAncestry = (args: readonly string[]) => args[0] === "merge-base" || args.some((arg) => arg.startsWith("--merged"));
const isWorktreeList = (args: readonly string[]) => args[0] === "worktree" && args[1] === "list";

describe("FR-NODE-363 AC-1 — no git question for lanes the card does not classify", () => {
  it("runs no lane fact collection when the journal names no lane for the card's wave and stage", async () => {
    const run = await sharedRun({ wave: 1, stage: 2, phase: "execute" });
    const answer = await resumeProbed(run);
    expect(answer.payload.resume?.nextAction, JSON.stringify(answer.payload)).toBeDefined();
    expect(collectionCalls()).toEqual([]);
  });

  it("runs no lane-commit scan when the classified lane's branch has moved past its base", async () => {
    const run = await mergedLaneRun();
    expectLandedWithoutResult(await resumeProbed(run));
    expect(probe.calls.filter((call) => call.args.includes("--reflog"))).toEqual([]);
  });
});

describe("FR-NODE-363 AC-1 — the facts are collected for the dispatch the classification reads", () => {
  it("stops a lane whose last dispatch, in a later stage of the card's wave, left work past its base elsewhere", async () => {
    const run = await sharedRun();
    const side = git(run.root, "rev-parse", "feature/other");
    git(run.worktree, "reset", "-q", "--hard", side);
    const elsewhere = path.join(run.root, ".others", "elsewhere");
    git(run.root, "worktree", "add", "-q", "--detach", elsewhere, side);
    await writeFile(path.join(elsewhere, "done.ts"), "export const done = 1;\n");
    git(elsewhere, "add", "done.ts");
    git(elsewhere, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
    const later = [
      { ...LANE_LINE, stage: 2, ts: "2026-12-18T00:02:00.000Z", event: "intent", inputs_digest: "sha256:in2" },
      { ...LANE_LINE, stage: 2, ts: "2026-12-18T00:02:00.000Z", event: "result", isolation: { profile: "worktree-parallel", base_sha: side }, proof: { kind: "git-ref", ref: BRANCH } }
    ];
    await appendFile(path.join(run.root, "kiwi", "waves.jsonl"), `${later.map((line) => JSON.stringify(line)).join("\n")}\n`);
    const answer = await resumeProbed(run);
    expect(answer.payload.resume?.nextAction?.verb, JSON.stringify(answer.payload)).not.toBe("dispatch-lane");
    expect(answer.payload.violations?.[0]?.evidence).toMatchObject({ reason: "lane-attribution-unconfirmed", detail: "lane-work-elsewhere" });
  });
});

describe("FR-NODE-363 AC-2 — one ancestry question over the classified lanes' branches only", () => {
  it("names no other run's or other wave's lane branch to git and asks ancestry once", async () => {
    const run = await sharedRun();
    git(run.root, "branch", "kiwi/orch/r2/w1s1/lane-r2-wave-1", run.base);
    git(run.root, "branch", `kiwi/orch/${RUN}/w2s1/lane-${RUN}-wave-2`, run.base);
    const answer = await resumeProbed(run);
    expect(answer.payload.violations?.[0]?.evidence).toMatchObject({ reason: "lane-attribution-unconfirmed", detail: "unattributed-worktree" });
    expect(probe.calls.filter((call) => call.args.some((arg) => arg.includes("lane-r2-wave-1") || arg.includes(`lane-${RUN}-wave-2`)))).toEqual([]);
    expect(probe.calls.filter((call) => call.args[0] === "merge-base")).toEqual([]);
    expect(probe.calls.filter((call) => call.args.some((arg) => arg.startsWith("--merged")))).toHaveLength(1);
  });
});

describe("FR-NODE-363 AC-3 — git status only where a rule reads it, without optional locks, at most 8 at once", () => {
  it("reads only the pinned worktree of a pinned lane", async () => {
    const run = await pinnedRun();
    await resumeProbed(run);
    const statuses = probe.calls.filter((call) => call.args.includes("status"));
    expect(statuses.map((call) => call.root).every((root) => samePath(root, run.worktree)), JSON.stringify(statuses)).toBe(true);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((call) => call.args.includes("--no-optional-locks"))).toBe(true);
  });

  it("reads the lane worktree and the unattributed worktrees at the base of an unpinned lane, and no other", async () => {
    const run = await sharedRun();
    await resumeProbed(run);
    const roots = probe.calls.filter((call) => call.args.includes("status")).map((call) => call.root);
    const expected = [run.worktree, path.join(run.root, ".others", "dirty")];
    expect(roots).toHaveLength(expected.length);
    for (const tree of expected) expect(roots.some((root) => samePath(root, tree)), `${tree} in ${JSON.stringify(roots)}`).toBe(true);
  });

  it("keeps at most 8 status calls running at once", async () => {
    const run = await sharedRun();
    for (let index = 0; index < 12; index += 1) git(run.root, "worktree", "add", "-q", "--detach", path.join(run.root, ".others", `at-base-${index}`), run.base);
    await resumeProbed(run);
    expect(probe.calls.filter((call) => call.args.includes("status")).length).toBeGreaterThan(8);
    expect(probe.maxStatusInflight).toBeLessThanOrEqual(8);
  });
});

describe("FR-NODE-363 AC-4 — an unanswered git question stops the lane instead of reading as not merged", () => {
  it("stops a merged lane whose ancestry question went unanswered", async () => {
    const run = await mergedLaneRun();
    expectLandedWithoutResult(await resumeProbed(run));
    probe.fail = isAncestry;
    expectUnanswered(await resumeProbed(run), "lane-branches");
  });

  it("stops a witnessed lane whose integration-branch grep went unanswered", async () => {
    const run = await witnessedRun();
    expectLandedWithoutResult(await resumeProbed(run));
    probe.fail = isIntegrationGrep;
    expectUnanswered(await resumeProbed(run), "integration-commits");
  });

  it("stops an unpinned lane at its base when the worktree list went unanswered", async () => {
    const run = await sharedRun();
    probe.fail = isWorktreeList;
    expectUnanswered(await resumeProbed(run), "worktrees");
  });

  it("stops a merged lane whose integration-branch rev-parse went unanswered", async () => {
    const run = await mergedLaneRun();
    probe.fail = (args) => args[0] === "rev-parse" && args.includes(`${run.integration}^{commit}`);
    const answer = await resumeProbed(run);
    expect(answer.payload.resume?.nextAction?.verb, JSON.stringify(answer.payload)).not.toBe("dispatch-lane");
    expectUnanswered(answer, "lane-branches");
  });

  it("stops a merged lane whose integration branch exists but whose tip commit cannot be read", async () => {
    const run = await mergedLaneRun();
    const tip = git(run.root, "rev-parse", run.integration);
    await rm(path.join(run.root, ".git", "objects", tip.slice(0, 2), tip.slice(2)), { force: true });
    const answer = await resumeProbed(run);
    expect(answer.payload.resume?.nextAction?.verb, JSON.stringify(answer.payload)).not.toBe("dispatch-lane");
    expectUnanswered(answer, "lane-branches");
  });

  it("stops a lane at its base whose dispatch-base resolution went unanswered", async () => {
    const run = await sharedRun();
    const side = git(run.root, "rev-parse", "feature/other");
    git(run.worktree, "reset", "-q", "--hard", side);
    const elsewhere = path.join(run.root, ".others", "elsewhere");
    git(run.root, "worktree", "add", "-q", "--detach", elsewhere, side);
    await writeFile(path.join(elsewhere, "done.ts"), "export const done = 1;\n");
    git(elsewhere, "add", "done.ts");
    git(elsewhere, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
    const redispatch = [
      { ...LANE_LINE, ts: "2026-12-18T00:02:00.000Z", event: "intent", inputs_digest: "sha256:in2" },
      { ...LANE_LINE, ts: "2026-12-18T00:02:00.000Z", event: "result", isolation: { profile: "worktree-parallel", base_sha: side }, proof: { kind: "git-ref", ref: BRANCH } }
    ];
    await appendFile(path.join(run.root, "kiwi", "waves.jsonl"), `${redispatch.map((line) => JSON.stringify(line)).join("\n")}\n`);
    probe.fail = (args) => args[0] === "rev-parse" && args.includes(`${side}^{commit}`);
    const answer = await resumeProbed(run);
    expect(answer.payload.resume?.nextAction?.verb, JSON.stringify(answer.payload)).not.toBe("dispatch-lane");
    expectUnanswered(answer, "dispatch-bases");
  });

  it("refuses lane adopt when the integration-branch grep went unanswered", async () => {
    const run = await sharedRun();
    probe.fail = isIntegrationGrep;
    const answer = await cli(["--root", run.root, "orchestrate", "lane", "adopt", ...LANE_OPTIONS, "--worktree", run.worktree, "--json"]);
    expect(answer.exit, JSON.stringify(answer.payload)).toBe(2);
    expect(answer.payload.violations?.map((entry) => entry.condition)).toContain("git-unanswered");
  });
});
