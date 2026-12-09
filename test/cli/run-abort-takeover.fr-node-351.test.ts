import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/index.js";
import { GATE_IDS } from "../../src/core/orchestrator/auto-gate.js";
import { WAVES_EVENT_FIELDS } from "../../src/core/orchestrator/journal-schema.js";
import { createMcpServer } from "../../src/mcp/server.js";

// @req FR-NODE-351 — GitHub issue 45: a run a person took over after its design and requirement steps
// could only be closed by borrowing an unrelated gate, which recorded a false cause, and a reason
// outside the vocabulary was reported as run-invariant-drift.

vi.setConfig({ testTimeout: 120_000 });

const execFileAsync = promisify(execFile);
const JOURNAL = "kiwi/waves.jsonl";
const TAKEOVER = "human-takeover";
const OTHER = "design-contradiction-at-wave-boundary";
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

interface Run {
  readonly exit: number;
  readonly payload: Record<string, unknown>;
}

async function run(argv: string[]): Promise<Run> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main([...argv, "--json"], pipes);
  const text = pipes.stdout.read()?.toString() ?? "";
  return { exit, payload: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

/** A throwaway repository holding the run lock, never this one: the run lock lives inside `.git`. */
async function lockedRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-takeover-"));
  await execFileAsync("git", ["init", "--quiet"], { cwd: root });
  await mkdir(path.join(root, "kiwi"), { recursive: true });
  await writeFile(path.join(root, JOURNAL), "", "utf8");
  const locked = await run(["--root", root, "orchestrate", "run", "lock", "--owner", "fr-node-351-test"]);
  expect(locked.exit, JSON.stringify(locked.payload)).toBe(0);
  return root;
}

const journal = (root: string) => readFile(path.join(root, JOURNAL), "utf8");
const lastLine = async (root: string) => JSON.parse((await journal(root)).trim().split("\n").at(-1) ?? "{}") as Record<string, unknown>;
const holder = async (root: string) => ((await run(["--root", root, "orchestrate", "run", "status"])).payload.holder as { owner?: string } | null)?.owner;
const abort = (root: string, ...rest: string[]) => run(["--root", root, "orchestrate", "run", "abort", "--run-id", "run-a", ...rest]);
const codes = (payload: Record<string, unknown>) => ((payload.violations as Array<{ code?: string }>) ?? []).map((entry) => entry.code);

describe("FR-NODE-351 AC-1 — a person taking over closes the run with the steps done and left", () => {
  it("FR-NODE-351 AC-1: run abort --reason human-takeover records both lists on the abort line and releases the run lock", async () => {
    expect(GATE_IDS as readonly string[]).toContain(TAKEOVER);
    const root = await lockedRoot();
    const done = await abort(root, "--reason", TAKEOVER, "--completed", "intake-document,freeze-design", "--remaining", "dispatch-lane,promote-requirements");
    expect(done.exit, JSON.stringify(done.payload)).toBe(0);
    const line = await lastLine(root);
    expect(line.verb).toBe("abort-run");
    expect(line.abort_gate).toBe(TAKEOVER);
    expect(line.takeover).toEqual({ completed: ["intake-document", "freeze-design"], remaining: ["dispatch-lane", "promote-requirements"] });
    expect(await holder(root)).toBeUndefined();
  });

  it("FR-NODE-351 AC-1: the MCP tool takes the same lists and writes the same line", async () => {
    const root = await lockedRoot();
    const answer = (await createMcpServer({ root }).callTool("orchestrate_run_abort", { reason: TAKEOVER, runId: "run-a", completed: "intake-document", remaining: "dispatch-lane" })) as { ok: boolean };
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect((await lastLine(root)).takeover).toEqual({ completed: ["intake-document"], remaining: ["dispatch-lane"] });
    expect(await holder(root)).toBeUndefined();
  });
});

describe("FR-NODE-351 AC-2 — the lists are steps, given together, and only with human-takeover", () => {
  it.each([
    ["no --remaining", ["--reason", TAKEOVER, "--completed", "freeze-design"], "--remaining"],
    ["no --completed", ["--reason", TAKEOVER, "--remaining", "dispatch-lane"], "--completed"],
    ["lists with another reason", ["--reason", OTHER, "--completed", "freeze-design", "--remaining", "dispatch-lane"], TAKEOVER],
    ["a step that is not a journal verb", ["--reason", TAKEOVER, "--completed", "write-code", "--remaining", "dispatch-lane"], "write-code"],
    ["a repeated step", ["--reason", TAKEOVER, "--completed", "freeze-design,freeze-design", "--remaining", "dispatch-lane"], "freeze-design"],
    ["a step in both lists", ["--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "freeze-design,dispatch-lane"], "freeze-design"],
    ["an empty entry", ["--reason", TAKEOVER, "--completed", "freeze-design,,decompose-waves", "--remaining", "dispatch-lane"], "--completed"],
    ["an entry that is only spaces after trimming", ["--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "dispatch-lane, "], "--remaining"],
    ["abort-run as a step", ["--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "abort-run"], "abort-run"]
  ])("FR-NODE-351 AC-2: %s is a usage error that writes nothing and keeps the lock", async (_name, args, named) => {
    const root = await lockedRoot();
    const before = await journal(root);
    const refused = await abort(root, ...args);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(1);
    expect(JSON.stringify(refused.payload)).toContain(named);
    expect(await journal(root)).toBe(before);
    expect(await holder(root)).toBe("fr-node-351-test");
  });

  it("FR-NODE-351 AC-2: each entry is trimmed of surrounding spaces, so a list typed with spaces after its commas is taken", async () => {
    const root = await lockedRoot();
    const done = await abort(root, "--reason", TAKEOVER, "--completed", "intake-document, freeze-design", "--remaining", " dispatch-lane ,promote-requirements");
    expect(done.exit, JSON.stringify(done.payload)).toBe(0);
    expect((await lastLine(root)).takeover).toEqual({ completed: ["intake-document", "freeze-design"], remaining: ["dispatch-lane", "promote-requirements"] });
    expect(await holder(root)).toBeUndefined();
  });
});

function line(extra: Record<string, unknown>): string {
  return JSON.stringify({ schema_version: "2.0.0", run_id: "run-a", engine: "kiwi-orchestrator", verb: "abort-run", event: "result", wave: "all", ...extra });
}

describe("FR-NODE-351 AC-3 — the journal declares the takeover field and checks it on every writer", () => {
  it.each([
    ["human-takeover without takeover", { abort_gate: TAKEOVER }],
    ["takeover on another gate", { abort_gate: OTHER, takeover: { completed: ["freeze-design"], remaining: ["dispatch-lane"] } }],
    ["takeover with a list that is not a list of steps", { abort_gate: TAKEOVER, takeover: { completed: "freeze-design", remaining: ["dispatch-lane"] } }],
    ["takeover naming no step left", { abort_gate: TAKEOVER, takeover: { completed: ["freeze-design"], remaining: [] } }]
  ])("FR-NODE-351 AC-3: journal append refuses %s as takeover-malformed", async (_name, extra) => {
    const root = await lockedRoot();
    const refused = await run(["--root", root, "orchestrate", "journal", "append", "--run-id", "run-a", "--payload", line(extra)]);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(codes(refused.payload)).toContain("takeover-malformed");
    expect(await journal(root)).toBe("");
  });

  it("FR-NODE-351 AC-3: journal append accepts a well-formed takeover line", async () => {
    const root = await lockedRoot();
    const accepted = await run(["--root", root, "orchestrate", "journal", "append", "--run-id", "run-a", "--payload", line({ abort_gate: TAKEOVER, takeover: { completed: [], remaining: ["dispatch-lane"] } })]);
    expect(accepted.exit, JSON.stringify(accepted.payload)).toBe(0);
  });

  it("FR-NODE-351 AC-3: the field set and every waves-event.md copy declare takeover", async () => {
    expect(WAVES_EVENT_FIELDS.optional as readonly string[]).toContain("takeover");
    for (const tree of ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"]) {
      const text = await readFile(path.join(REPO_ROOT, tree, "_shared/kiwi/waves-event.md"), "utf8");
      expect(text, tree).toMatch(/^\| `takeover` \| object \|.*human-takeover.*\|$/m);
    }
  });
});

describe("FR-NODE-351 AC-4 — a reason outside the vocabulary is refused under its own gate", () => {
  it("FR-NODE-351 AC-4, FR-NODE-197 AC-2: exit 2 under abort-reason-outside-vocabulary naming human-takeover, the dry run alike, the lock held", async () => {
    expect(GATE_IDS as readonly string[]).toContain("abort-reason-outside-vocabulary");
    const root = await lockedRoot();
    const before = await journal(root);
    for (const extra of [[], ["--dry-run"]]) {
      const refused = await abort(root, "--reason", "human-takeover-no-code-waves", ...extra);
      expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
      expect(refused.payload.gate).toBe("abort-reason-outside-vocabulary");
      expect(codes(refused.payload)).toContain("abort-gate-outside-vocabulary");
      expect(JSON.stringify(refused.payload)).toContain(`--reason ${TAKEOVER}`);
    }
    const mcp = (await createMcpServer({ root }).callTool("orchestrate_run_abort", { reason: "human-takeover-no-code-waves", runId: "run-a" })) as Record<string, unknown>;
    expect(JSON.stringify(mcp)).toContain('"gate":"abort-reason-outside-vocabulary"');
    expect(await journal(root)).toBe(before);
    expect(await holder(root)).toBe("fr-node-351-test");
  });
});

describe("FR-NODE-351 AC-1 — an abort called again answers what the journal holds", () => {
  it("FR-NODE-351 AC-1: a second takeover with other lists records them, and the answer, the journal and wave status agree", async () => {
    const root = await lockedRoot();
    await abort(root, "--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "dispatch-lane");
    await run(["--root", root, "orchestrate", "run", "lock", "--owner", "fr-node-351-test"]);
    const again = await abort(root, "--reason", TAKEOVER, "--completed", "freeze-design,dispatch-lane", "--remaining", "promote-requirements");
    expect(again.exit, JSON.stringify(again.payload)).toBe(0);
    const recorded = (await lastLine(root)).takeover;
    expect(recorded).toEqual({ completed: ["freeze-design", "dispatch-lane"], remaining: ["promote-requirements"] });
    expect(again.payload.takeover).toEqual(recorded);
    const status = await run(["--root", root, "orchestrate", "wave", "status", "--run-id", "run-a"]);
    expect((status.payload.run as { takeover?: unknown }).takeover).toEqual(recorded);
  });
});

describe("FR-NODE-351 AC-1 — only the run's last abort counts as already recorded", () => {
  it.each([
    ["a later takeover", ["--reason", TAKEOVER, "--completed", "freeze-design,dispatch-lane", "--remaining", "promote-requirements"]],
    ["a later abort under another gate", ["--reason", OTHER]]
  ])("FR-NODE-351 AC-1: a takeover repeated after %s is recorded again, and wave status shows it", async (_name, between) => {
    const root = await lockedRoot();
    const first = ["--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "dispatch-lane"];
    await abort(root, ...first);
    await run(["--root", root, "orchestrate", "run", "lock", "--owner", "fr-node-351-test"]);
    await abort(root, ...between);
    await run(["--root", root, "orchestrate", "run", "lock", "--owner", "fr-node-351-test"]);
    const again = await abort(root, ...first);
    expect(again.exit, JSON.stringify(again.payload)).toBe(0);
    expect(again.payload.alreadyRecorded).toBeUndefined();
    expect((await lastLine(root)).takeover).toEqual({ completed: ["freeze-design"], remaining: ["dispatch-lane"] });
    const status = await run(["--root", root, "orchestrate", "wave", "status", "--run-id", "run-a"]);
    expect((status.payload.run as { takeover?: unknown }).takeover).toEqual({ completed: ["freeze-design"], remaining: ["dispatch-lane"] });
  });
});

describe("FR-NODE-351 AC-4 — a reason outside the vocabulary is refused by its gate even with step lists", () => {
  it("FR-NODE-351 AC-4: the issue's human-takeover-no-code-waves with lists exits 2 under abort-reason-outside-vocabulary", async () => {
    const root = await lockedRoot();
    const refused = await abort(root, "--reason", "human-takeover-no-code-waves", "--completed", "", "--remaining", "dispatch-lane");
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(refused.payload.gate).toBe("abort-reason-outside-vocabulary");
    expect(await journal(root)).toBe("");
    expect(await holder(root)).toBe("fr-node-351-test");
  });
});

describe("FR-NODE-351 AC-5 — wave status shows the takeover of an aborted run", () => {
  it("FR-NODE-351 AC-5: a later abort under another gate ends the takeover the status reports", async () => {
    const root = await lockedRoot();
    await abort(root, "--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "dispatch-lane");
    await run(["--root", root, "orchestrate", "run", "lock", "--owner", "fr-node-351-test"]);
    expect((await abort(root, "--reason", OTHER)).exit).toBe(0);
    const status = await run(["--root", root, "orchestrate", "wave", "status", "--run-id", "run-a"]);
    expect(status.payload.run).toMatchObject({ aborted: true });
    expect(Object.keys(status.payload.run as object)).not.toContain("takeover");
  });

  it("FR-NODE-351 AC-5: run.takeover carries both lists after a takeover, and is absent after another abort", async () => {
    const root = await lockedRoot();
    await abort(root, "--reason", TAKEOVER, "--completed", "freeze-design", "--remaining", "dispatch-lane");
    const taken = await run(["--root", root, "orchestrate", "wave", "status", "--run-id", "run-a"]);
    expect(taken.exit, JSON.stringify(taken.payload)).toBe(0);
    expect(taken.payload.run).toMatchObject({ aborted: true, takeover: { completed: ["freeze-design"], remaining: ["dispatch-lane"] } });

    const other = await lockedRoot();
    await abort(other, "--reason", OTHER);
    const ended = await run(["--root", other, "orchestrate", "wave", "status", "--run-id", "run-a"]);
    expect(ended.payload.run).toMatchObject({ aborted: true });
    expect(Object.keys(ended.payload.run as object)).not.toContain("takeover");
  });
});
