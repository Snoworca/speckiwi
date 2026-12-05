import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { main } from "../../../src/cli/index.js";
import { syncIndexRollups } from "../../../src/core/mutation/sync-index.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { validateWorkspace } from "../../../src/core/validator/validate-workspace.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-343 — after a merge left conflict markers in 00.index.md, sync-index answered ok:true,
// kept the markers and wrote rows over them, and validate then reported nothing (GitHub issue 50).

vi.setConfig({ testTimeout: 60_000 });

const INDEX = "docs/spec/00.index.md";
const SCOPE = "docs/spec/10.product-architecture.srs.md";
const CONFLICT = "<<<<<<< HEAD\n| planned | 1 |\n=======\n| planned | 0 |\n>>>>>>> topic\n";

async function workspaceWithConflict(file: string, from: string, to: string): Promise<{ root: string; before: string }> {
  const root = await copyFixtureWorkspace("valid-basic");
  const full = path.join(root, file);
  const text = (await readFile(full, "utf8")).replace(/\r\n/g, "\n");
  expect(text.split(from).length, `${file} holds ${JSON.stringify(from)} once`).toBe(2);
  const before = text.replace(from, to);
  await writeFile(full, before, "utf8");
  return { root, before };
}

const indexConflict = () => workspaceWithConflict(INDEX, "| planned | 1 |\n", CONFLICT);
const scopeConflict = () => workspaceWithConflict(SCOPE, "#### Requirement\n", "<<<<<<< HEAD\n#### Requirement\n=======\n#### Requirement \n>>>>>>> topic\n");

describe("FR-NODE-343 AC-1 — sync-index refuses an SRS document holding conflict markers and writes nothing", () => {
  it("FR-NODE-343 AC-1: the core refuses, naming the file and line, and leaves the index byte-identical", async () => {
    const { root, before } = await indexConflict();
    for (const dryRun of [false, true]) {
      const result = await syncIndexRollups(await resolveProjectRoot(root), { dryRun });
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("MUTATION_DENIED");
      expect(result.error?.message).toContain(`${INDEX}:47`);
      expect(result.error?.message).toContain("Resolve the Git conflict");
    }
    expect(await readFile(path.join(root, INDEX), "utf8")).toBe(before);
  });

  it("FR-NODE-343 AC-1: the MCP tool answers ok:false and leaves the index alone", async () => {
    const { root, before } = await indexConflict();
    const mcp = (await createMcpServer({ root }).callTool("sync_index", {})) as { ok: boolean; error?: { message: string } };
    expect(mcp.ok).toBe(false);
    expect(mcp.error?.message).toContain("Resolve the Git conflict");
    expect(await readFile(path.join(root, INDEX), "utf8")).toBe(before);
  });

  it("FR-NODE-343 AC-1: the CLI exits non-zero and leaves the index alone", async () => {
    const { root, before } = await indexConflict();
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    expect(await main(["--root", root, "sync-index", "--json"], streams)).not.toBe(0);
    expect(await readFile(path.join(root, INDEX), "utf8")).toBe(before);
  });

  it("FR-NODE-343 AC-1: markers in a scope document refuse the sync too, since its records feed the counts", async () => {
    const { root } = await scopeConflict();
    const result = await syncIndexRollups(await resolveProjectRoot(root));
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain(SCOPE);
  });
});

describe("FR-NODE-343 AC-2 — validate reports every conflict marker line in an SRS document", () => {
  it("FR-NODE-343 AC-2: an error per marker line, with its file and line", async () => {
    const { root } = await indexConflict();
    const diagnostics = validateWorkspace(await parseWorkspace(await resolveProjectRoot(root))).diagnostics.filter((item) => item.code === "SRS-E079");
    expect(diagnostics.map((item) => [item.severity, item.filePath, item.line])).toEqual([
      ["error", INDEX, 47],
      ["error", INDEX, 49],
      ["error", INDEX, 51]
    ]);
  });

  // Both branches append to the completed-work history, so that file conflicts on every such merge.
  it("FR-NODE-343 AC-2: the completed-work history, the step state and a step SRS are read too", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    const log = "docs/spec/91.completed-work-log.md";
    const state = "docs/spec/steps/state.md";
    const step = "docs/spec/steps/demo/demo.srs.md";
    const conflict = "<<<<<<< HEAD\n| 2026-12-06 | - | - | - | main row | - |\n=======\n| 2026-12-06 | - | - | - | topic row | - |\n>>>>>>> topic\n";
    await mkdir(path.join(root, "docs/spec/steps/demo"), { recursive: true });
    await writeFile(path.join(root, log), `# Completed Work Log\n\n| Date | Target | Scope | Requirements | Summary | Reports |\n|---|---|---|---|---|---|\n${conflict}`, "utf8");
    await writeFile(path.join(root, state), `# Step State\n\n${conflict}`, "utf8");
    await writeFile(path.join(root, step), `# Step demo\n\n${conflict}`, "utf8");
    const projectRoot = await resolveProjectRoot(root);
    const files = validateWorkspace(await parseWorkspace(projectRoot)).diagnostics.filter((item) => item.code === "SRS-E079").map((item) => item.filePath);
    for (const file of [log, state, step]) expect(files, file).toContain(file);
    const synced = await syncIndexRollups(projectRoot);
    expect(synced.ok).toBe(false);
    expect(synced.error?.message).toContain(log);
    // Keeping one side of a history conflict drops the other branch's row.
    expect(synced.error?.message).toContain("in the completed-work history keep the rows of both sides");
  });

  // git writes markers of the length conflict-marker-size sets, seven by default.
  it("FR-NODE-343 AC-1: markers longer than seven characters, as conflict-marker-size writes them, refuse the sync too", async () => {
    const { root, before } = await workspaceWithConflict(INDEX, "| planned | 1 |\n", "<<<<<<<<<< HEAD\n| planned | 1 |\n==========\n| planned | 0 |\n>>>>>>>>>> topic\n");
    const result = await syncIndexRollups(await resolveProjectRoot(root));
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain(`${INDEX}:47`);
    expect(await readFile(path.join(root, INDEX), "utf8")).toBe(before);
  });

  it("FR-NODE-343 AC-2: a clean workspace and a lone ======= line outside a conflict draw none", async () => {
    const clean = await copyFixtureWorkspace("valid-basic");
    const setext = await workspaceWithConflict(SCOPE, "#### Requirement\n", "#### Requirement\n\nTitle\n=======\n\n");
    for (const root of [clean, setext.root]) {
      const codes = validateWorkspace(await parseWorkspace(await resolveProjectRoot(root))).diagnostics.map((item) => item.code);
      expect(codes).not.toContain("SRS-E079");
    }
  });
});
