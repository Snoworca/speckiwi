import { existsSync, readFileSync, realpathSync } from "node:fs";
import { appendFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ArtifactLock from "../../src/core/workflow/artifact-lock.js";
import type * as Mutation from "../../src/core/workflow/mutation.js";

const journalLock = vi.hoisted(() => ({ refuse: false, taken: 0, beforeAcquire: null as null | (() => Promise<void>), appendThrows: false }));

vi.mock("../../src/core/workflow/mutation.js", async (importOriginal) => {
  const real = await importOriginal<typeof Mutation>();
  return {
    ...real,
    appendUtf8LineAndSync: async (...args: Parameters<typeof Mutation.appendUtf8LineAndSync>) => {
      if (journalLock.appendThrows && String(args[0]).endsWith("waves.jsonl")) throw Object.assign(new Error("EIO: i/o error, write"), { code: "EIO" });
      return real.appendUtf8LineAndSync(...args);
    }
  };
});

vi.mock("../../src/core/workflow/artifact-lock.js", async (importOriginal) => {
  const real = await importOriginal<typeof ArtifactLock>();
  return {
    ...real,
    acquireArtifactLock: async (input: Parameters<typeof ArtifactLock.acquireArtifactLock>[0]) => {
      if (!String(input.artifactPath).endsWith("waves.jsonl")) return real.acquireArtifactLock(input);
      const before = journalLock.beforeAcquire;
      journalLock.beforeAcquire = null;
      if (before !== null) await before();
      if (journalLock.refuse) return { ok: false, reason: "held", holder: { owner: "another writer" } } as never;
      const acquired = await real.acquireArtifactLock(input);
      if (acquired.ok) journalLock.taken += 1;
      return acquired;
    }
  };
});

import { createMcpServer } from "../../src/mcp/server.js";
import { BRANCH, cli, git, LANE, LANE_OPTIONS, laneCommitElsewhere, pin, pinnedRun, recordPinnedDispatch, resume, RUN, sharedRun, TRAILERS, V20, type Payload, type Run } from "./support/orchestrate-lane-run.js";

// @req FR-NODE-362 AC-1 AC-4 AC-5 — in real repositories shared with unrelated worktrees, a lane pinned
// at dispatch or adopted afterwards resumes, and every way its worktree can stop being provably the
// dispatched one refuses.

afterEach(() => {
  journalLock.refuse = false;
  journalLock.taken = 0;
  journalLock.beforeAcquire = null;
  journalLock.appendThrows = false;
});

function sameDirectory(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(realpathSync(b)).toLowerCase();
}

function expectDispatch(answer: { exit: number; payload: Payload }, run: Run): void {
  expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
  const next = answer.payload.resume?.nextAction;
  expect(next?.verb).toBe("dispatch-lane");
  expect(next?.args.base_sha).toBe(run.base);
  expect(sameDirectory(next?.args.worktree as string, run.worktree)).toBe(true);
}

function expectUnconfirmed(answer: { exit: number; payload: Payload }, detail: string): void {
  expect(answer.exit, JSON.stringify(answer.payload)).toBe(2);
  expect(answer.payload.gate).toBe("ledger-reconciliation-divergent");
  expect(answer.payload.violations?.[0]?.klass).toBe("divergent");
  expect(answer.payload.violations?.[0]?.evidence).toMatchObject({ reason: "lane-attribution-unconfirmed", detail });
}

describe("FR-NODE-362 AC-1 — lane pin records the worktree's identity in its own git directory", () => {
  it("returns the identity and refuses the repository's own worktree, a path that is no worktree and a worktree off the lane's branch", async () => {
    const run = await sharedRun();
    const pinned = await pin(run);
    expect(pinned.exit, JSON.stringify(pinned.payload)).toBe(0);
    const identity = pinned.payload.lane_identity;
    expect(identity?.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(sameDirectory(identity?.worktree as string, run.worktree)).toBe(true);
    expect(sameDirectory(identity?.git_dir as string, git(run.worktree, "rev-parse", "--absolute-git-dir"))).toBe(true);
    expect(sameDirectory(identity?.common_dir as string, path.resolve(run.root, git(run.root, "rev-parse", "--git-common-dir")))).toBe(true);
    const file = path.join(identity?.git_dir as string, "speckiwi-lane-pin.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ run_id: RUN, wave: 1, stage: 1, lane: LANE, token: identity?.token });

    for (const target of [run.root, path.join(run.root, "src"), path.join(run.root, ".others", "feature")]) {
      const refused = await pin(run, target);
      expect(refused.exit, target).not.toBe(0);
    }
    expect(existsSync(path.join(git(run.root, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);
    expect(existsSync(path.join(git(path.join(run.root, ".others", "feature"), "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);

    // The repository's own worktree is refused even when it is on the lane's branch.
    git(run.root, "worktree", "remove", "--force", run.worktree);
    git(run.root, "stash", "-q", "--include-untracked");
    git(run.root, "checkout", "-q", BRANCH);
    expect((await pin(run, run.root)).exit).not.toBe(0);
    expect(existsSync(path.join(git(run.root, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);
  }, 120_000);
});

describe("FR-NODE-362 AC-5 — a pinned lane resumes beside unrelated worktrees and refuses every unproved state", () => {
  it("dispatches a pinned lane again while other worktrees hold other branches, other commits and changes", async () => {
    const run = await pinnedRun();
    expectDispatch(await resume(run), run);
  }, 120_000);

  it.each([
    ["is detached", "worktree-moved", (run: Run) => git(run.worktree, "checkout", "-q", "--detach")],
    ["moved to another branch", "worktree-moved", (run: Run) => git(run.worktree, "switch", "-q", "-c", "wip")],
    ["holds an uncommitted change", "uncommitted-change", (run: Run) => writeFile(path.join(run.worktree, "half.ts"), "export const half = 1;\n")],
    [
      "holds a new commit",
      "worktree-moved",
      async (run: Run) => {
        git(run.worktree, "checkout", "-q", "--detach");
        await writeFile(path.join(run.worktree, "done.ts"), "export const done = 1;\n");
        git(run.worktree, "add", "done.ts");
        git(run.worktree, "commit", "-q", "-m", "work");
      }
    ],
    [
      "was removed and added again at the same path",
      "worktree-recreated",
      (run: Run) => {
        git(run.root, "worktree", "remove", "--force", run.worktree);
        git(run.root, "worktree", "add", "-q", run.worktree, BRANCH);
      }
    ],
    [
      "left a commit of the lane on a side branch and came back clean",
      "lane-work-elsewhere",
      async (run: Run) => {
        git(run.worktree, "switch", "-q", "-c", "wip/side");
        await writeFile(path.join(run.worktree, "done.ts"), "export const done = 1;\n");
        git(run.worktree, "add", "done.ts");
        git(run.worktree, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
        git(run.worktree, "switch", "-q", BRANCH);
      }
    ],
    ["sits beside a commit of the lane on another worktree's detached HEAD", "lane-work-elsewhere", (run: Run) => laneCommitElsewhere(run, "lane-detached", true)],
    [
      "left a commit of the lane on a detached HEAD and came back clean",
      "lane-work-elsewhere",
      async (run: Run) => {
        git(run.worktree, "switch", "-q", "--detach");
        await writeFile(path.join(run.worktree, "done.ts"), "export const done = 1;\n");
        git(run.worktree, "add", "done.ts");
        git(run.worktree, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
        git(run.worktree, "switch", "-q", BRANCH);
      }
    ],
    [
      "left a commit of the lane on a side branch it then deleted",
      "lane-work-elsewhere",
      async (run: Run) => {
        git(run.worktree, "switch", "-q", "-c", "wip/gone");
        await writeFile(path.join(run.worktree, "done.ts"), "export const done = 1;\n");
        git(run.worktree, "add", "done.ts");
        git(run.worktree, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
        git(run.worktree, "switch", "-q", BRANCH);
        git(run.worktree, "branch", "-q", "-D", "wip/gone");
      }
    ]
  ])("refuses a lane whose worktree %s", async (_case, detail, change) => {
    const run = await pinnedRun();
    await change(run);
    expectUnconfirmed(await resume(run), detail);
  }, 120_000);

  it("refuses a locked lane worktree as possibly live", async () => {
    const run = await pinnedRun();
    git(run.root, "worktree", "lock", "--reason", "pid 4242", run.worktree);
    const refused = await resume(run);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(refused.payload.gate).toBe("interrupted-external-action");
    expect(refused.payload.violations?.[0]?.klass).toBe("lane-possibly-live");
    git(run.root, "worktree", "unlock", run.worktree);
  }, 120_000);

  it("refuses a recorded identity that lacks a field", async () => {
    const run = await sharedRun();
    const pinned = await pin(run);
    const partial: Record<string, unknown> = { ...pinned.payload.lane_identity };
    delete partial.token;
    await recordPinnedDispatch(run, partial);
    expectUnconfirmed(await resume(run), "identity-incomplete");
  }, 120_000);
});

describe("FR-NODE-362 AC-4 — lane adopt pins a lane dispatched without an identity, only on the run's evidence", () => {
  async function adopt(run: Run) {
    return cli(["--root", run.root, "orchestrate", "lane", "adopt", ...LANE_OPTIONS, "--worktree", run.worktree, "--json"]);
  }

  it("turns the unattributed stop into a dispatch once the lane is adopted", async () => {
    const run = await sharedRun();
    expectUnconfirmed(await resume(run), "unattributed-worktree");
    const adopted = await adopt(run);
    expect(adopted.exit, JSON.stringify(adopted.payload)).toBe(0);
    const lines = readFileSync(path.join(run.root, "kiwi", "waves.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    const last = lines[lines.length - 1] as { verb: string; event: string; isolation: { base_sha: string; adopted: boolean; lane_identity: unknown } };
    expect(lines[lines.length - 2]).toMatchObject({ verb: "dispatch-lane", event: "intent", lane: LANE });
    expect(last).toMatchObject({ verb: "dispatch-lane", event: "result", isolation: { base_sha: run.base, adopted: true } });
    expect(last.isolation.lane_identity).toEqual(adopted.payload.lane_identity);
    expectDispatch(await resume(run), run);

    const again = await adopt(run);
    expect(again.exit).toBe(2);
    expect(again.payload.violations?.map((entry) => entry.condition)).toContain("already-pinned");
  }, 120_000);

  it.each([
    ["the lane worktree holds an uncommitted change", "worktree-not-clean", (run: Run) => writeFile(path.join(run.worktree, "half.ts"), "export const half = 1;\n")],
    ["a commit past the base carries the lane's trailers", "lane-commit-past-base", (run: Run) => laneCommitElsewhere(run, "lane-work", false)],
    ["a commit carrying the lane's trailers sits on another worktree's detached HEAD", "lane-commit-past-base", (run: Run) => laneCommitElsewhere(run, "lane-detached", true)],
    ["the lane worktree is locked", "worktree-locked", (run: Run) => git(run.root, "worktree", "lock", "--reason", "pid 4242", run.worktree)],
    ["the lane worktree is detached", "worktree-not-on-lane-branch", (run: Run) => git(run.worktree, "checkout", "-q", "--detach")]
  ])("refuses, writing nothing, when %s", async (_case, condition, change) => {
    const run = await sharedRun();
    await change(run);
    const journal = path.join(run.root, "kiwi", "waves.jsonl");
    const before = readFileSync(journal, "utf8");
    const refused = await adopt(run);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(refused.payload.gate).toBe("ledger-reconciliation-divergent");
    expect(refused.payload.violations?.map((entry) => entry.condition)).toContain(condition);
    expect(readFileSync(journal, "utf8")).toBe(before);
    expect(existsSync(path.join(git(run.worktree, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);
  }, 120_000);

  it("writes neither the pin nor a journal line when the journal lock cannot be taken, and appends both lines under one lock", async () => {
    const run = await sharedRun();
    const journal = path.join(run.root, "kiwi", "waves.jsonl");
    const before = readFileSync(journal, "utf8");
    journalLock.refuse = true;
    const refused = await adopt(run);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(refused.payload.gate).toBe("journal-artifact-lock-held");
    expect(readFileSync(journal, "utf8")).toBe(before);
    expect(existsSync(path.join(git(run.worktree, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);

    journalLock.refuse = false;
    const adopted = await adopt(run);
    expect(adopted.exit, JSON.stringify(adopted.payload)).toBe(0);
    expect(journalLock.taken).toBe(1);
    expectDispatch(await resume(run), run);
  }, 180_000);

  it("rechecks the journal under its lock: an integrate-lane result appended after its first reading refuses it, writing nothing", async () => {
    const run = await sharedRun();
    const journal = path.join(run.root, "kiwi", "waves.jsonl");
    const integrated = [
      { ...V20, ts: "2026-12-18T00:02:00.000Z", wave: "wave-1", stage: 1, lane: LANE, verb: "integrate-lane", event: "intent", inputs_digest: "sha256:x" },
      { ...V20, ts: "2026-12-18T00:02:01.000Z", wave: "wave-1", stage: 1, lane: LANE, verb: "integrate-lane", event: "result" }
    ];
    journalLock.beforeAcquire = () => appendFile(journal, `${integrated.map((line) => JSON.stringify(line)).join("\n")}\n`);
    const refused = await adopt(run);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(refused.payload.violations?.map((entry) => entry.condition)).toContain("integrated");
    const tail = readFileSync(journal, "utf8").trim().split("\n").slice(-2).map((line) => (JSON.parse(line) as { verb: string }).verb);
    expect(tail).toEqual(["integrate-lane", "integrate-lane"]);
    expect(existsSync(path.join(git(run.worktree, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);
  }, 180_000);

  it("removes the pin when the journal write throws after the pin was written", async () => {
    const run = await sharedRun();
    const journal = path.join(run.root, "kiwi", "waves.jsonl");
    const before = readFileSync(journal, "utf8");
    journalLock.appendThrows = true;
    const failed = await adopt(run);
    expect(failed.exit).not.toBe(0);
    expect(readFileSync(journal, "utf8")).toBe(before);
    expect(existsSync(path.join(git(run.worktree, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json"))).toBe(false);
  }, 180_000);

  it("lets one of two concurrent adopts through and refuses the other as already pinned, writing one pair", async () => {
    const run = await sharedRun();
    const journal = path.join(run.root, "kiwi", "waves.jsonl");
    const before = readFileSync(journal, "utf8").trim().split("\n").length;
    const answers = await Promise.all([adopt(run), adopt(run)]);
    expect(answers.map((answer) => answer.exit).sort(), JSON.stringify(answers.map((answer) => answer.payload))).toEqual([0, 2]);
    const refused = answers.find((answer) => answer.exit === 2);
    expect(refused?.payload.violations?.map((entry) => entry.condition)).toContain("already-pinned");
    const lines = readFileSync(journal, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { isolation?: { lane_identity?: { token: string } } });
    expect(lines.length).toBe(before + 2);
    const pinFile = path.join(git(run.worktree, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json");
    expect((JSON.parse(readFileSync(pinFile, "utf8")) as { token: string }).token).toBe(lines[lines.length - 1]?.isolation?.lane_identity?.token);
    expect(answers.find((answer) => answer.exit === 0)?.payload.lane_identity?.token).toBe(lines[lines.length - 1]?.isolation?.lane_identity?.token);
    expectDispatch(await resume(run), run);
  }, 180_000);
});

describe("FR-NODE-362 AC-1 AC-4 — the MCP tools reach the same verbs", () => {
  const key = { runId: RUN, wave: "1", stage: "1", lane: LANE };

  it("adopts through orchestrate_lane_adopt, writing nothing on a dry run, and pins through orchestrate_lane_pin", async () => {
    const run = await sharedRun();
    const server = createMcpServer({ root: run.root });
    const journal = path.join(run.root, "kiwi", "waves.jsonl");
    const pinFile = path.join(git(run.worktree, "rev-parse", "--absolute-git-dir"), "speckiwi-lane-pin.json");
    const before = readFileSync(journal, "utf8");

    const dry = (await server.callTool("orchestrate_lane_adopt", { ...key, worktree: run.worktree, dryRun: true })) as Record<string, unknown>;
    expect(dry.exitCode, JSON.stringify(dry)).toBe(0);
    expect(dry.applied).toBe(false);
    expect(readFileSync(journal, "utf8")).toBe(before);
    expect(existsSync(pinFile)).toBe(false);

    const adopted = (await server.callTool("orchestrate_lane_adopt", { ...key, worktree: run.worktree })) as Record<string, unknown>;
    expect(adopted.exitCode, JSON.stringify(adopted)).toBe(0);
    expect(adopted.applied).toBe(true);
    expect(existsSync(pinFile)).toBe(true);
    expectDispatch(await resume(run), run);

    const pinned = (await server.callTool("orchestrate_lane_pin", { ...key, worktree: run.worktree })) as { exitCode: number; lane_identity?: { token: string } };
    expect(pinned.exitCode, JSON.stringify(pinned)).toBe(0);
    expect(JSON.parse(readFileSync(pinFile, "utf8")).token).toBe(pinned.lane_identity?.token);

    const primary = (await server.callTool("orchestrate_lane_pin", { ...key, worktree: run.root })) as Record<string, unknown>;
    expect(primary.exitCode).not.toBe(0);
  }, 120_000);
});
