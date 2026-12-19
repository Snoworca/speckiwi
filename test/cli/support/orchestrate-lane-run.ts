import { execFileSync } from "node:child_process";
import { appendFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, expect } from "vitest";
import { main } from "../../../src/cli/index.js";
import { resumeCardPath, type ResumeCard } from "../../../src/core/orchestrator/resume-card.js";
import { frozenBlock, minimalCard } from "../../core/orchestrator/resume-fixtures.js";
import { sdsWorkspace, writeUnder } from "../../core/orchestrator/sds-fixtures.js";
import { pinResumeRunRoot } from "./resume-run-root.js";

// A real repository holding one orchestrator run whose wave-1 lane was dispatched, shared with another
// session's worktrees, for the CLI tests of `orchestrate resume` and `orchestrate lane pin|adopt`.

const created: string[] = [];

afterAll(async () => {
  for (const directory of created) await rm(directory, { recursive: true, force: true });
});

export function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { stdio: "pipe" }).toString().trim();
}

export interface Payload {
  gate?: string;
  violations?: Array<{ klass?: string; evidence?: { reason?: string; detail?: string; facts?: string[] }; condition?: string }>;
  lane_identity?: { worktree: string; git_dir: string; common_dir: string; token: string };
  resume?: { nextAction: { verb: string | null; args: { lane?: string; base_sha?: string; worktree?: string } } };
}

export async function cli(argv: string[]): Promise<{ exit: number; payload: Payload }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(argv, pipes);
  const text = pipes.stdout.read()?.toString() ?? "";
  return { exit, payload: text.length > 0 ? (JSON.parse(text) as Payload) : {} };
}

export const RUN = "r1";
export const LANE = `lane-${RUN}-wave-1`;
export const BRANCH = `kiwi/orch/${RUN}/w1s1/${LANE}`;
export const V20 = { schema_version: "2.0.0", run_id: RUN, engine: "kiwi-orchestrator", writer: "speckiwi-orchestrate/test" } as const;
export const LANE_LINE = { ...V20, ts: "2026-12-18T00:00:00.000Z", wave: "wave-1", stage: 1, lane: LANE, verb: "dispatch-lane" };
export const LANE_OPTIONS = ["--run-id", RUN, "--wave", "1", "--stage", "1", "--lane", LANE];
export const TRAILERS = `Orch-Run: ${RUN}\nOrch-Wave: 1\nOrch-Stage: 1\nOrch-Lane: ${LANE}`;

export interface Run {
  root: string;
  base: string;
  worktree: string;
  /** The integration branch's name. */
  integration: string;
}

/** A commit carrying the lane's trailers, made in a new worktree from the base: on a branch, or detached on none. */
export async function laneCommitElsewhere(run: Run, name: string, detached: boolean): Promise<void> {
  const elsewhere = path.join(run.root, ".others", name);
  git(run.root, "worktree", "add", "-q", ...(detached ? ["--detach"] : ["-b", `wip/${name}`]), elsewhere, run.base);
  await writeFile(path.join(elsewhere, "done.ts"), "export const done = 1;\n");
  git(elsewhere, "add", "done.ts");
  git(elsewhere, "commit", "-q", "-m", "lane work", "-m", TRAILERS);
}

/**
 * A run whose lane was dispatched from the seed commit, without an identity, in a repository that also
 * holds another session's worktrees: one on its own branch with a commit, one detached at a later commit,
 * one with an uncommitted change. `cardPosition` moves the resume card to another wave and stage.
 */
export async function sharedRun(cardPosition?: ResumeCard["position"]): Promise<Run> {
  const root = await sdsWorkspace([]);
  created.push(root);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "seed");
  const base = git(root, "rev-parse", "HEAD");
  const integration = git(root, "rev-parse", "--abbrev-ref", "HEAD");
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
  const frozen = frozenBlock({ integration_branch: integration, design_lock: pointer(design.payload), waves_lock: undefined, lane_lock: { "wave-1": pointer(scheduled.payload) } } as never);
  delete (frozen as Record<string, unknown>).waves_lock;
  const card = await pinResumeRunRoot(minimalCard({ run_id: RUN, frozen, ...(cardPosition ? { position: cardPosition } : {}) } as Partial<ResumeCard>), root);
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
  return { root, base, worktree, integration };
}

export async function pin(run: Run, worktree = run.worktree) {
  return cli(["--root", run.root, "orchestrate", "lane", "pin", ...LANE_OPTIONS, "--worktree", worktree, "--json"]);
}

/** The host's record of a dispatch that pinned the lane: a new dispatch-lane pair carrying the identity. */
export async function recordPinnedDispatch(run: Run, identity: Record<string, unknown>): Promise<void> {
  const lines = [
    { ...LANE_LINE, ts: "2026-12-18T00:01:00.000Z", event: "intent", inputs_digest: "sha256:in" },
    { ...LANE_LINE, ts: "2026-12-18T00:01:00.000Z", event: "result", isolation: { profile: "worktree-parallel", base_sha: run.base, lane_identity: identity }, proof: { kind: "git-ref", ref: BRANCH } }
  ];
  await appendFile(path.join(run.root, "kiwi", "waves.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

export async function pinnedRun(): Promise<Run> {
  const run = await sharedRun();
  const pinned = await pin(run);
  expect(pinned.exit, JSON.stringify(pinned.payload)).toBe(0);
  await recordPinnedDispatch(run, pinned.payload.lane_identity as unknown as Record<string, unknown>);
  return run;
}

export async function resume(run: Run) {
  return cli(["--root", run.root, "orchestrate", "resume", "--json"]);
}
