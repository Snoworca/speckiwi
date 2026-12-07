import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { main } from "../../../src/cli/index.js";
import { renderIndexTemplate } from "../../../src/core/bootstrap/templates.js";
import { syncIndexRollups } from "../../../src/core/mutation/sync-index.js";
import { updateStatus } from "../../../src/core/mutation/update-status.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { summarizeTarget } from "../../../src/core/query/summary.js";
import { validateWorkspace } from "../../../src/core/validator/validate-workspace.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-350 — parallel pull requests conflicted on the rollup count rows of 00.index.md
// (GitHub issue 51); the two rollup tables are optional, and the tools never add one back.

vi.setConfig({ testTimeout: 60_000 });

const INDEX = "docs/spec/00.index.md";
const STATUS = "## 5. Status Summary";
const TYPE = "## 6. Requirement Type Summary";
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The index text with the sections whose headings are given cut out, up to the next `## ` heading. */
function withoutSections(text: string, ...headings: string[]): string {
  let out = text;
  for (const heading of headings) {
    const start = out.indexOf(`\n${heading}\n`);
    expect(start, heading).toBeGreaterThanOrEqual(0);
    const end = out.indexOf("\n## ", start + 1);
    out = out.slice(0, start + 1) + out.slice(end + 1);
  }
  return out;
}

async function workspace(...cut: string[]): Promise<{ root: string; before: string }> {
  const root = await copyFixtureWorkspace("valid-basic");
  const full = path.join(root, INDEX);
  const before = withoutSections((await readFile(full, "utf8")).replace(/\r\n/g, "\n"), ...cut);
  await writeFile(full, before, "utf8");
  return { root, before };
}

const codes = async (root: string) => validateWorkspace(await parseWorkspace(await resolveProjectRoot(root))).diagnostics.map((item) => `${item.severity}:${item.code}`).sort();
const readIndex = (root: string) => readFile(path.join(root, INDEX), "utf8");
const CUTS: Array<[string, string[]]> = [
  ["neither table", [STATUS, TYPE]],
  ["no Status Summary", [STATUS]],
  ["no Requirement Type Summary", [TYPE]]
];

describe("FR-NODE-350 AC-1 — an index without a rollup table is valid and the counts still come from the blocks", () => {
  it.each(CUTS)("FR-NODE-350 AC-1: %s validates exactly like the index with both tables", async (_name, cut) => {
    const baseline = await codes((await workspace()).root);
    const { root } = await workspace(...cut);
    expect(await codes(root)).toEqual(baseline);
    const summary = summarizeTarget(await parseWorkspace(await resolveProjectRoot(root)), "v1.0.0");
    expect(summary.countsByStatus).toEqual({ planned: 1 });
    expect(summary.countsByType).toEqual({ functional: 1 });
  });

  it("FR-NODE-350 AC-1: the sync-index dry run reports the counts over the whole SRS, across targets, with neither table", async () => {
    const { root, before } = await workspace(STATUS, TYPE);
    const scope = path.join(root, "docs/spec/10.product-architecture.srs.md");
    const text = (await readFile(scope, "utf8")).replace(/\r\n/g, "\n");
    const start = text.indexOf("### FR-ARCH-001 — ");
    const end = text.indexOf("\n## ", start);
    const block = text.slice(start, end < 0 ? undefined : end + 1);
    const second = block.replace("### FR-ARCH-001 — ", "### FR-ARCH-002 — ").replace("| Target | v1.0.0 |", "| Target | v1.1.0 |").replace("| Type | functional |", "| Type | data |");
    expect(second).not.toBe(block);
    await writeFile(scope, text.slice(0, start) + block + second + text.slice(start + block.length), "utf8");
    const mcp = (await createMcpServer({ root }).callTool("sync_index", { dryRun: true })) as { ok: boolean; value: { statusCounts: Record<string, number>; typeCounts: Record<string, number> } };
    expect(mcp.ok).toBe(true);
    expect(mcp.value.statusCounts.planned).toBe(2);
    expect(mcp.value.typeCounts).toMatchObject({ functional: 1, data: 1 });
    expect(await readIndex(root)).toBe(before);
  });

  it("FR-NODE-350 AC-1: CLI validate --fail-on-warning and MCP validate_spec answer as with both tables", async () => {
    const baseRoot = (await workspace()).root;
    const { root } = await workspace(STATUS, TYPE);
    const cliAnswer = async (dir: string) => {
      const stdout = new PassThrough();
      let text = "";
      stdout.on("data", (chunk) => (text += String(chunk)));
      const exit = await main(["--root", dir, "validate", "--fail-on-warning", "--json"], { stdout, stderr: new PassThrough() });
      const parsed = JSON.parse(text.replace(/^\uFEFF/, "")) as { diagnostics: Array<{ code: string }> };
      return { exit, codes: parsed.diagnostics.map((item) => item.code).sort() };
    };
    expect(await cliAnswer(root)).toEqual(await cliAnswer(baseRoot));
    const mcpCodes = async (dir: string) => {
      const result = (await createMcpServer({ root: dir }).callTool("validate_spec", { failOnWarning: true })) as { value?: { diagnostics?: Array<{ code: string }> }; diagnostics?: Array<{ code: string }> };
      return (result.value?.diagnostics ?? result.diagnostics ?? []).map((item) => item.code).sort();
    };
    expect(await mcpCodes(root)).toEqual(await mcpCodes(baseRoot));
  });
});

describe("FR-NODE-350 AC-2 — the rollup sync updates only a table that exists", () => {
  it("FR-NODE-350 AC-2: sync-index leaves an index with neither table byte-identical, in the core, the MCP tool and the CLI", async () => {
    const { root, before } = await workspace(STATUS, TYPE);
    const synced = await syncIndexRollups(await resolveProjectRoot(root));
    expect(synced.ok).toBe(true);
    expect(await readIndex(root)).toBe(before);
    const mcp = (await createMcpServer({ root }).callTool("sync_index", {})) as { ok: boolean };
    expect(mcp.ok).toBe(true);
    expect(await main(["--root", root, "sync-index", "--json"], { stdout: new PassThrough(), stderr: new PassThrough() })).toBe(0);
    expect(await readIndex(root)).toBe(before);
  });

  it("FR-NODE-350 AC-2: with only one table, the sync after a mutation updates its counts and never adds the other", async () => {
    for (const [kept, cut] of [[STATUS, TYPE], [TYPE, STATUS]]) {
      const { root } = await workspace(cut);
      const written = await updateStatus(await resolveProjectRoot(root), { id: "FR-ARCH-001", status: "in_progress" });
      expect(written.ok, kept).toBe(true);
      const after = await readIndex(root);
      expect(after, kept).toContain(kept);
      expect(after, kept).not.toContain(cut);
      if (kept === STATUS) {
        expect(after).toContain("| in_progress | 1 |");
        expect(after).toMatch(/\| planned \| 0 \|/);
      }
    }
  });

  it.each([
    ["only the Status Summary", TYPE, "| planned | 1 |", "| planned | 7 |"],
    ["only the Requirement Type Summary", STATUS, "| functional | FR | 1 |", "| functional | FR | 7 |"]
  ])("FR-NODE-350 AC-2: with %s, sync-index corrects its stale count and adds no other table", async (_name, cut, from, to) => {
    const { root, before } = await workspace(cut);
    const stale = before.replace(from, to);
    expect(stale).not.toBe(before);
    await writeFile(path.join(root, INDEX), stale, "utf8");
    const synced = await syncIndexRollups(await resolveProjectRoot(root));
    expect(synced.ok).toBe(true);
    expect(await readIndex(root)).toBe(before);
  });
});

describe("FR-NODE-350 AC-3 — a table that exists is still checked for drift", () => {
  it("FR-NODE-350 AC-3: a stale count reports SRS-W019 or SRS-W020 when the other table is gone", async () => {
    for (const [cut, from, to, code] of [
      [TYPE, "| planned | 1 |", "| planned | 7 |", "SRS-W019"],
      [STATUS, "| functional | FR | 1 |", "| functional | FR | 7 |", "SRS-W020"]
    ]) {
      const { root, before } = await workspace(cut);
      await writeFile(path.join(root, INDEX), before.replace(from, to), "utf8");
      expect(await codes(root), code).toContain(`warning:${code}`);
    }
  });
});

describe("FR-NODE-350 AC-4 — init keeps writing both tables", () => {
  it("FR-NODE-350 AC-4: the new index carries the Status Summary and the Requirement Type Summary", () => {
    const index = renderIndexTemplate();
    expect(index).toContain(STATUS);
    expect(index).toContain(TYPE);
  });
});

describe("FR-NODE-350 AC-5 — the rules document says the rollup tables are optional", () => {
  it("FR-NODE-350 AC-5: §7.1 states the optional tables, where the counts come from, the sync and the drift check", async () => {
    const rules = (await readFile(path.join(REPO_ROOT, "docs/rule/SRS-MD-Rules-v2.7.0.md"), "utf8")).replace(/\r\n/g, "\n");
    const start = rules.indexOf("### 7.1 Required Structure");
    const section = rules.slice(start, rules.indexOf("### 7.2 ", start));
    expect(section).toContain(
      "The §5 Status Summary and §6 Requirement Type Summary sections are optional: a project may remove either or both, for example when parallel pull requests keep conflicting on their count rows. Without them, `speckiwi sync-index --dry-run --json` (MCP `sync_index` with `dryRun`) reports the counts over the whole SRS as `statusCounts` and `typeCounts`, and `speckiwi summary` (MCP `summarize_target`) reports them per target; both compute them from the requirement blocks. `speckiwi sync-index` and the rollup sync after a mutation update only a table that exists and never add one, and a table that exists is checked for drift (`SRS-W019`, `SRS-W020`). `speckiwi init` writes both tables into a new index."
    );
  });
});
