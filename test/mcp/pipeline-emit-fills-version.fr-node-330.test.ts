import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/index.js";
import { resolveProjectRoot } from "../../src/core/project-root.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { cleanupFixtures, gitWorkspaceRepo, rawGit } from "./support/workspace-root-fixture.js";

// @req FR-NODE-330 — OG front (2026-11-30): 107 of 557 journal lines that workflow_pipeline_emit wrote
// carried no schema_version, every later read repeated SRS-W055 for each, and workflow_pipeline_compact
// stayed blocking: true for good, with no tool able to clear it.

vi.setConfig({ testTimeout: 60_000 });

afterAll(async () => {
  await cleanupFixtures();
});

const JOURNAL = "kiwi/pipeline.jsonl";

interface Answer {
  ok: boolean;
  diagnostics?: Array<{ code: string }>;
  value?: Record<string, unknown>;
}

async function workspace(journal?: string): Promise<string> {
  const directory = await gitWorkspaceRepo("fr-node-330-");
  const root = await resolveProjectRoot(directory);
  expect(path.resolve(root.root)).toBe(path.resolve(directory));
  expect(path.resolve(await rawGit(directory, "rev-parse", "--show-toplevel"))).toBe(path.resolve(directory));
  if (journal !== undefined) {
    await mkdir(path.join(directory, "kiwi"), { recursive: true });
    await writeFile(path.join(directory, JOURNAL), journal);
  }
  return directory;
}

async function cli(root: string, args: readonly string[]): Promise<Answer> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(["--root", root, ...args, "--json"], pipes);
  return JSON.parse(pipes.stdout.read()?.toString() ?? "") as Answer;
}

type Emit = (root: string, runId: string, event: Record<string, unknown>, extra?: Record<string, unknown>) => Promise<Answer>;
const SURFACES: Array<[string, Emit]> = [
  ["MCP", async (root, runId, event, extra = {}) => (await createMcpServer({ root }).callTool("workflow_pipeline_emit", { runId, event, ...extra })) as Answer],
  ["CLI", (root, runId, event, extra = {}) => cli(root, ["workflow", "pipeline-emit", "--run-id", runId, "--event", JSON.stringify(event), ...(typeof extra.idempotencyKey === "string" ? ["--idempotency-key", extra.idempotencyKey] : [])])]
];

async function lines(root: string): Promise<Array<Record<string, unknown>>> {
  const file = path.join(root, JOURNAL);
  if (!existsSync(file)) return [];
  return (await readFile(file, "utf8")).split("\n").filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** An event as the OG front agents sent it: no ts, no schema_version. */
const bare = (extra: Record<string, unknown> = {}) => ({ skill: "kiwi-srs", status: "TASK_DONE", summary: "done", next_hint: null, artifacts: [], dry_run: false, ...extra });

describe("FR-NODE-330 AC-1 — a missing ts and schema_version are filled", () => {
  for (const [surface, emit] of SURFACES) {
    // @req FR-NODE-330 AC-1
    it(`${surface}: writes the tool's time and 1.0.0, and raises no SRS-W055`, async () => {
      const root = await workspace();
      const before = Date.now();
      const answer = await emit(root, "r-fill", bare());
      expect(answer.ok, JSON.stringify(answer)).toBe(true);
      expect((answer.diagnostics ?? []).map((item) => item.code)).not.toContain("SRS-W055");
      const [line] = await lines(root);
      expect(line?.schema_version).toBe("1.0.0");
      expect(typeof line?.ts).toBe("string");
      expect(Date.parse(String(line?.ts))).toBeGreaterThanOrEqual(before - 1000);
      expect(String(line?.ts)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/u);
    });
  }
});

describe("FR-NODE-330 AC-2 — a supplied value is kept", () => {
  for (const [surface, emit] of SURFACES) {
    // @req FR-NODE-330 AC-2
    it(`${surface}: keeps the caller's ts and schema_version byte for byte, an unsupported version still warns`, async () => {
      const root = await workspace();
      await emit(root, "r-keep", bare({ ts: "2026-01-02T03:04:05.000Z", schema_version: "1.0.0" }));
      expect((await lines(root))[0]).toMatchObject({ ts: "2026-01-02T03:04:05.000Z", schema_version: "1.0.0" });
      const odd = await emit(root, "r-odd", bare({ schema_version: "9.9.9" }));
      expect((odd.diagnostics ?? []).map((item) => item.code)).toContain("SRS-W055");
      expect((await lines(root))[1]?.schema_version).toBe("9.9.9");
    });
  }
});

describe("FR-NODE-330 AC-3 — the fill comes after the journal identity", () => {
  for (const [surface, emit] of SURFACES) {
    // @req FR-NODE-330 AC-3
    it(`${surface}: a retry of the same bare event is a confirmed duplicate with the same journal_key`, async () => {
      const root = await workspace();
      await emit(root, "r-retry", bare());
      const retry = await emit(root, "r-retry", bare());
      expect(retry.ok).toBe(true);
      expect(await lines(root)).toHaveLength(1);
      const other = await workspace();
      await emit(other, "r-retry", bare());
      expect((await lines(other))[0]?.journal_key).toBe((await lines(root))[0]?.journal_key);
    });
  }
});

/** A line this tool wrote before 5.8.1: no ts, no schema_version, the 1.0.0 identity fields present. */
const LEGACY = JSON.stringify({ skill: "kiwi-srs", status: "TASK_DONE", summary: "old", next_hint: null, run_id: "old-run", workflow_run_id: "old-run", journal_key: "b".repeat(64), idempotency_key: "b".repeat(64), journal_state: "planned", owner: "kiwi-srs" });
/** A line naming a version this tool does not support. */
const FOREIGN = JSON.stringify({ ts: "2026-01-01T00:00:00.000Z", schema_version: "2.0.0", skill: "kiwi-srs", status: "TASK_DONE", run_id: "foreign", summary: "x", next_hint: null });

type Compact = { value?: { blocking?: boolean; outcomeCodes?: string[]; legacyLinesWithoutVersion?: number; latestEvent?: { event?: Record<string, unknown> } } };
const compact = async (root: string) => (await createMcpServer({ root }).callTool("workflow_pipeline_compact", {})) as Compact;

describe("FR-NODE-330 AC-4 — compact is not blocked by a legacy line that only lacks its version", () => {
  // @req FR-NODE-330 AC-4
  it("counts the legacy lines and does not block; the journal is left byte for byte", async () => {
    const root = await workspace(`${LEGACY}\n${LEGACY.replace("old-run\",\"workflow", "old-run-2\",\"workflow").replace(/"run_id":"old-run"/u, '"run_id":"old-run-2"')}\n`);
    const before = await readFile(path.join(root, JOURNAL), "utf8");
    // The reported lines lack ts as well as schema_version; the absent ts must not block either, and no
    // time is made up for it.
    for (const line of await lines(root)) {
      expect(line).not.toHaveProperty("ts");
      expect(line).not.toHaveProperty("schema_version");
    }
    const answer = (await compact(root)).value ?? {};
    expect(answer.blocking, JSON.stringify(answer)).toBe(false);
    expect(answer.outcomeCodes).toContain("legacy_schema_version_absent");
    expect(answer.outcomeCodes).not.toContain("unsupported_schema_version");
    expect(answer.legacyLinesWithoutVersion).toBe(2);
    expect(answer.latestEvent?.event, "no time is made up for a legacy line").not.toHaveProperty("ts");
    expect(await readFile(path.join(root, JOURNAL), "utf8")).toBe(before);
    const viaCli = ((await cli(root, ["workflow", "pipeline", "compact"])) as Compact).value ?? {};
    expect(viaCli.blocking).toBe(false);
    expect(viaCli.legacyLinesWithoutVersion).toBe(2);
  });

  // @req FR-NODE-330 AC-4
  it("still blocks on a line naming an unsupported version, and on a versionless line that lacks the 1.0.0 fields", async () => {
    const foreign = (await compact(await workspace(`${LEGACY}\n${FOREIGN}\n`))).value ?? {};
    expect(foreign.blocking).toBe(true);
    expect(foreign.outcomeCodes).toContain("unsupported_schema_version");
    const partial = JSON.stringify({ skill: "kiwi-srs", summary: "no status, no run" });
    const missing = (await compact(await workspace(`${partial}\n`))).value ?? {};
    expect(missing.blocking).toBe(true);
  });
});
