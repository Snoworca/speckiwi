import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { appendFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { resumeCardPath, type ResumeCard } from "../../src/core/orchestrator/resume-card.js";
import { frozenBlock, minimalCard } from "../core/orchestrator/resume-fixtures.js";
import { sdsWorkspace, writeUnder } from "../core/orchestrator/sds-fixtures.js";
import { pinResumeRunRoot } from "./support/resume-run-root.js";

// @req FR-NODE-362 AC-1 AC-4 AC-5 — in real repositories shared with unrelated worktrees, a lane pinned
// at dispatch or adopted afterwards resumes, and every way its worktree can stop being provably the
// dispatched one refuses.

const created: string[] = [];

afterAll(async () => {
  for (const directory of created) await rm(directory, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { stdio: "pipe" }).toString().trim();
}

interface Payload {
  gate?: string;
  violations?: Array<{ klass?: string; evidence?: { reason?: string; detail?: string }; condition?: string }>;
  lane_identity?: { worktree: string; git_dir: string; common_dir: string; token: string };
  resume?: { nextAction: { verb: string | null; args: { lane?: string; base_sha?: string; worktree?: string } } };
}

async function cli(argv: string[]): Promise<{ exit: number; payload: Payload }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(argv, pipes);
  const text = pipes.stdout.read()?.toString() ?? "";
  return { exit, payload: text.length > 0 ? (JSON.parse(text) as Payload) : {} };
}

const RUN = "r1";
const LANE = `lane-${RUN}-wave-1`;
const BRANCH = `kiwi/orch/${RUN}/w1s1/${LANE}`;
const V20 = { schema_version: "2.0.0", run_id: RUN, engine: "kiwi-orchestrator", writer: "speckiwi-orchestrate/test" } as const;
const LANE_LINE = { ...V20, ts: "2026-12-18T00:00:00.000Z", wave: "wave-1", stage: 1, lane: LANE, verb: "dispatch-lane" };
const LANE_OPTIONS = ["--run-id", RUN, "--wave", "1", "--stage", "1", "--lane", LANE];

interface Run {
  root: string;
  base: string;
  worktree: string;
}

/**
 * A run whose lane was dispatched from the seed commit, without an identity, in a repository that also
 * holds another session's worktrees: one on its own branch with a commit, one detached at a later commit,
 * one with an uncommitted change.
 */
async function sharedRun(): Promise<Run> {
  const root = await sdsWorkspace([]);
  created.push(root);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "seed");
  const base = git(root, "rev-parse", "HEAD");
  const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD");
  const journal = [
    { ...V20, ts: "2026-12-18T00:00:00.000Z", wave: "wave-1", order: 1, target: "5.12.5", status: "in_progress", summary: "in_progress" },
    { ...LANE_LINE, event: "intent", inputs_digest: "sha256:in" },
    { ...LANE_LINE, event: "result", isolation: { profile: "worktree-parallel", base_sha: base }, proof: { kind: "git-ref", ref: BRANCH } }
  ];
  await writeUnder(root, "waves/waves.json", JSON.stringify({ schema_version: "1.0.0", waves: [{ wave: "wave-1", files: ["src/w1.ts"], requirements: ["FR-ARCH-001"] }] }));
  await writeUnder(root, "existing.json", "[]");
  await writeUnder(root, "kiwi/waves.jsonl", `${journal.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  const scheduled = await cli(["--root", root, "orchestrate", "schedule", "waves", "--waves", "waves/waves.json", "--run-id", RUN, "--existing-paths", "existing.json", "--out", "waves/stage-1/lanes.lock.json", "--json"]);
  expect(scheduled.exit, JSON.stringify(scheduled.payload)).toBe(0);
  await writeUnder(root, "design-body.json", JSON.stringify({ design_items: [], integration_items: [], out_of_scope: [] }));
  const design = await cli(["--root", root, "orchestrate", "freeze", "design", "--body", "design-body.json", "--document", "docs/spec/00.index.md", "--head", base, "--run-id", RUN, "--out", "design/00.design.lock.json", "--json"]);
  expect(design.exit, JSON.stringify(design.payload)).toBe(0);
  const pointer = (value: Payload) => (value as unknown as { pointer: string }).pointer;
  const frozen = frozenBlock({ integration_branch: branch, design_lock: pointer(design.payload), waves_lock: undefined, lane_lock: { "wave-1": pointer(scheduled.payload) } } as never);
  delete (frozen as Record<string, unknown>).waves_lock;
  const card = await pinResumeRunRoot(minimalCard({ run_id: RUN, frozen } as Partial<ResumeCard>), root);
  await writeUnder(root, resumeCardPath(RUN), `${JSON.stringify(card, null, 2)}\n`);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "run files");

  const feature = path.join(root, ".others", "feature");
  git(root, "worktree", "add", "-q", "-b", "feature/other", feature, base);
  await writeFile(path.join(feature, "other.ts"), "export const other = 1;\n");
  git(feature, "add", "other.ts");
  git(feature, "commit", "-q", "-m", "other work");
  git(root, "worktree", "add", "-q", "--detach", path.join(root, ".others", "detached"), "HEAD");
  const dirty = path.join(root, ".others", "dirty");
  git(root, "worktree", "add", "-q", "-b", "feature/dirty", dirty, base);
  await writeFile(path.join(dirty, "draft.ts"), "export const draft = 1;\n");

  const worktree = path.join(root, ".lanes", LANE);
  git(root, "worktree", "add", "-q", "-b", BRANCH, worktree, base);
  return { root, base, worktree };
}

async function pin(run: Run, worktree = run.worktree) {
  return cli(["--root", run.root, "orchestrate", "lane", "pin", ...LANE_OPTIONS, "--worktree", worktree, "--json"]);
}

/** The host's record of a dispatch that pinned the lane: a new dispatch-lane pair carrying the identity. */
async function recordPinnedDispatch(run: Run, identity: Record<string, unknown>): Promise<void> {
  const lines = [
    { ...LANE_LINE, ts: "2026-12-18T00:01:00.000Z", event: "intent", inputs_digest: "sha256:in" },
    { ...LANE_LINE, ts: "2026-12-18T00:01:00.000Z", event: "result", isolation: { profile: "worktree-parallel", base_sha: run.base, lane_identity: identity }, proof: { kind: "git-ref", ref: BRANCH } }
  ];
  await appendFile(path.join(run.root, "kiwi", "waves.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

async function pinnedRun(): Promise<Run> {
  const run = await sharedRun();
  const pinned = await pin(run);
  expect(pinned.exit, JSON.stringify(pinned.payload)).toBe(0);
  await recordPinnedDispatch(run, pinned.payload.lane_identity as unknown as Record<string, unknown>);
  return run;
}

async function resume(run: Run) {
  return cli(["--root", run.root, "orchestrate", "resume", "--json"]);
}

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
    const { token: _dropped, ...partial } = pinned.payload.lane_identity as unknown as Record<string, unknown>;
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
    [
      "a commit past the base carries the lane's trailers",
      "lane-commit-past-base",
      async (run: Run) => {
        const elsewhere = path.join(run.root, ".others", "lane-work");
        git(run.root, "worktree", "add", "-q", "-b", "wip/lane", elsewhere, run.base);
        await writeFile(path.join(elsewhere, "done.ts"), "export const done = 1;\n");
        git(elsewhere, "add", "done.ts");
        git(elsewhere, "commit", "-q", "-m", "lane work", "-m", `Orch-Run: ${RUN}\nOrch-Wave: 1\nOrch-Stage: 1\nOrch-Lane: ${LANE}`);
      }
    ],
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
