import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/index.js";

// FR-NODE-364 — `orchestrate journal append` refuses a wave `complete` while a verb of that wave is
// still open, and `orchestrate validate` reports the same state in history as a warning (GitHub issue 90).

vi.setConfig({ testTimeout: 60_000 });

const created: string[] = [];

afterAll(async () => {
  for (const directory of created) await rm(directory, { recursive: true, force: true });
});

const RUN = "run-i";
const BASE = { schema_version: "2.0.0", run_id: RUN, engine: "kiwi-orchestrator" } as const;
const CODE = "wave-complete-with-open-intent";

const INTENT = { ...BASE, wave: "wave-1", stage: 2, verb: "post-merge-verify", event: "intent", inputs_digest: "sha256:pmv-in" };
const ROUND = {
  ...BASE,
  wave: "wave-1",
  order: 1,
  target: "wave-1",
  status: "in_progress",
  phase: "wave-verify",
  round: 1,
  verb: "post-merge-verify",
  event: "result",
  summary: "P round 1: pass",
  proof: { kind: "digest", ref: "sha256:round-1" },
  verification: { verdict: "pass", rounds: 1, cap: 3, residual: [], findings: { kept: 0, dropped: 0 } }
};
const RESULT = { ...BASE, wave: "wave-1", stage: 2, verb: "post-merge-verify", event: "result", proof: { kind: "digest", ref: "sha256:pmv-out" } };
const COMPLETE = { ...BASE, wave: "wave-1", order: 1, target: "wave-1", status: "complete", summary: "wave 1 done" };

async function gitRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-fr-node-364-"));
  created.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  return root;
}

async function run(args: string[]): Promise<{ exit: number; payload: Record<string, unknown> }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main([...args, "--json"], pipes);
  const text = pipes.stdout.read()?.toString() ?? "";
  return { exit, payload: text.length > 0 ? JSON.parse(text) : {} };
}

function append(root: string, line: Record<string, unknown>) {
  return run(["--root", root, "orchestrate", "journal", "append", "--run-id", RUN, "--payload", JSON.stringify(line)]);
}

function messagesOf(payload: Record<string, unknown>, code: string): string[] {
  const entries = (payload.violations ?? []) as Array<{ code: string; message: string }>;
  return entries.filter((entry) => entry.code === code).map((entry) => entry.message);
}

describe("FR-NODE-364 AC-1 — journal append refuses the complete and names the open key", () => {
  it("FR-NODE-364 AC-1: a verb closed only by round records keeps its wave from completing", async () => {
    const root = await gitRoot();
    for (const line of [INTENT, ROUND]) expect((await append(root, line)).exit).toBe(0);
    const refused = await append(root, COMPLETE);
    expect(refused.exit).toBe(2);
    expect(messagesOf(refused.payload, CODE).join("\n")).toContain("post-merge-verify|wave-1|2|");
  });
});

describe("FR-NODE-364 AC-3 — closing the verb lets the wave complete", () => {
  it("FR-NODE-364 AC-3: the verb's own result, appended after its rounds, closes it", async () => {
    const root = await gitRoot();
    for (const line of [INTENT, ROUND, RESULT]) expect((await append(root, line)).exit).toBe(0);
    const accepted = await append(root, COMPLETE);
    expect(accepted.exit, JSON.stringify(accepted.payload)).toBe(0);
  });
});

describe("FR-NODE-364 AC-2 AC-3 — a journal ending in that complete is read, not refused", () => {
  it("FR-NODE-364 AC-3: resume does not refuse on it, while validate reports what append would refuse (FR-NODE-127 AC-5)", async () => {
    const root = await gitRoot();
    await mkdir(path.join(root, "kiwi"), { recursive: true });
    await writeFile(path.join(root, "kiwi", "waves.jsonl"), [INTENT, ROUND, COMPLETE].map((line) => JSON.stringify({ ...line, writer: "speckiwi-orchestrate/5.12.5" })).join("\n") + "\n", "utf8");
    const validated = await run(["--root", root, "orchestrate", "validate", "--run-id", RUN]);
    expect(validated.exit).toBe(2);
    expect(messagesOf(validated.payload, CODE)).toHaveLength(1);
    const resumed = await run(["--root", root, "orchestrate", "resume", "--run-id", RUN]);
    expect(messagesOf(resumed.payload, CODE)).toEqual([]);
  });
});

describe("FR-NODE-364 AC-2 — validate reports history as a warning and does not fail", () => {
  it("FR-NODE-364 AC-2: with --strict the run validates, carrying the warning", async () => {
    const root = await gitRoot();
    await mkdir(path.join(root, "kiwi"), { recursive: true });
    const later = { ...BASE, wave: "wave-2", order: 2, target: "wave-2", status: "in_progress", summary: "wave 2 started" };
    await writeFile(path.join(root, "kiwi", "waves.jsonl"), [INTENT, ROUND, COMPLETE, later].map((line) => JSON.stringify({ ...line, writer: "speckiwi-orchestrate/5.12.5" })).join("\n") + "\n", "utf8");
    const validated = await run(["--root", root, "orchestrate", "validate", "--run-id", RUN, "--strict"]);
    expect(validated.exit, JSON.stringify(validated.payload)).toBe(0);
    const diagnostics = ((validated.payload.diagnostics ?? []) as Array<{ code: string; severity: string }>).filter((entry) => entry.code === CODE);
    expect(diagnostics.map((entry) => entry.severity)).toEqual(["warning"]);
  });
});
