import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { ORCHESTRATE_TOOL_BINDINGS } from "../../src/cli/commands/orchestrate.js";
import { rawGit } from "../core/orchestrator/support/git-fixture.js";
import { writeUnder } from "../core/orchestrator/sds-fixtures.js";
import { firstLineFor, GRAPH, JOURNAL, orchestrate, RUN, workGraphWorkspace, type RequirementSpec } from "./wave-graph-fixtures.js";

// IR-CLI-084 AC-7, FR-NODE-247 AC-13, FR-NODE-216 AC-12 — a file the wave creates is declared
// `{"path": ..., "new": true}`; wave propose and schedule waves judge it alike, and the path stays in the
// write set.

const FILES = "files.json";
const A: RequirementSpec = { id: "FR-ARCH-001", acs: [{ n: 1 }] };
const TRACKED = { "fixtures/catalog/106-en.json": "{}\n", "fixtures/catalog/106-ko.json": "{}\n" };

async function repository(files: Record<string, readonly unknown[]>): Promise<string> {
  const { root } = await workGraphWorkspace({ requirements: [A], noJournal: true, files: TRACKED });
  await rawGit(root, "init", "--initial-branch", "main");
  await rawGit(root, "config", "user.name", "Declared New Fixture");
  await rawGit(root, "config", "user.email", "declared-new@example.invalid");
  await rawGit(root, "config", "commit.gpgsign", "false");
  await rawGit(root, "add", "--", ".");
  await rawGit(root, "commit", "-m", "base");
  await writeUnder(root, FILES, JSON.stringify(files));
  return root;
}

const propose = (root: string) => orchestrate(root, ["wave", "propose", "--target", "v1.0.0", "--files", FILES, "--run-id", RUN]);

describe("FR-NODE-247 AC-13 wave propose takes the new-file marker", () => {
  it("FR-NODE-247 AC-13 a marked path one edit from a tracked path is accepted and the node carries the marker", async () => {
    const root = await repository({ "FR-ARCH-001": [{ path: "fixtures/catalog/108-en.json", new: true }, "fixtures/catalog/106-ko.json"] });
    const run = await propose(root);
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    const [node] = (run.payload.graph as { nodes: Array<{ files: unknown[] }> }).nodes;
    expect(node?.files).toEqual(["fixtures/catalog/106-ko.json", { path: "fixtures/catalog/108-en.json", new: true }]);
  });

  it("FR-NODE-247 AC-13 the unmarked path is refused with a hint naming the marker", async () => {
    const root = await repository({ "FR-ARCH-001": ["fixtures/catalog/108-en.json"] });
    const run = await propose(root);
    expect(run.exit).toBe(2);
    expect(run.payload.gate).toBe("files-not-grounded");
    expect(run.payload.violations).toEqual([
      expect.objectContaining({ path: "fixtures/catalog/108-en.json", verdict: "near-miss", nearest: "fixtures/catalog/106-en.json", hint: expect.stringContaining('"new": true') })
    ]);
  });

  it("FR-NODE-247 AC-13 a marked path that is tracked at HEAD is refused as declared-new-exists", async () => {
    const root = await repository({ "FR-ARCH-001": [{ path: "fixtures/catalog/106-en.json", new: true }] });
    const run = await propose(root);
    expect(run.exit).toBe(2);
    expect(run.payload.gate).toBe("files-not-grounded");
    expect(run.payload.violations).toEqual([expect.objectContaining({ path: "fixtures/catalog/106-en.json", verdict: "declared-new-exists", requirements: ["FR-ARCH-001"] })]);
  });

  // Verification round 1: one requirement marked the path new and a dependent one listed it plain; the
  // draft put the marker on both nodes, so the later stage refused the plain one as declared-new-exists.
  it("FR-NODE-247 AC-13 the marker stays with the requirement that declared it", async () => {
    const B: RequirementSpec = { id: "FR-ARCH-002", acs: [{ n: 1 }], dependsOn: ["FR-ARCH-001"] };
    const { root } = await workGraphWorkspace({ requirements: [A, B], noJournal: true, files: TRACKED });
    await rawGit(root, "init", "--initial-branch", "main");
    await rawGit(root, "config", "user.name", "Declared New Fixture");
    await rawGit(root, "config", "user.email", "declared-new@example.invalid");
    await rawGit(root, "config", "commit.gpgsign", "false");
    await rawGit(root, "add", "--", ".");
    await rawGit(root, "commit", "-m", "base");
    await writeUnder(root, FILES, JSON.stringify({ "FR-ARCH-001": [{ path: "fixtures/catalog/108-en.json", new: true }], "FR-ARCH-002": ["fixtures/catalog/108-en.json"] }));
    const run = await orchestrate(root, ["wave", "propose", "--target", "v1.0.0", "--files", FILES, "--run-id", RUN, "--max-requirements", "1"]);
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    const nodes = (run.payload.graph as { nodes: Array<{ acs: string[]; files: unknown[] }> }).nodes;
    const of = (id: string) => nodes.find((node) => node.acs.some((ac) => ac.startsWith(id)))?.files;
    expect(of("FR-ARCH-001")).toEqual([{ path: "fixtures/catalog/108-en.json", new: true }]);
    expect(of("FR-ARCH-002")).toEqual(["fixtures/catalog/108-en.json"]);
  });

  it("FR-NODE-247 AC-13 a files item that is neither a path nor {path, new} is a usage error", async () => {
    const root = await repository({ "FR-ARCH-001": [{ path: "fixtures/catalog/108-en.json", rename_from: "fixtures/catalog/107-en.json" }] });
    const run = await propose(root);
    expect(run.exit).toBe(1);
  });

  it("FR-NODE-247 AC-13 the help and the MCP description name the marker", async () => {
    const description = ORCHESTRATE_TOOL_BINDINGS.find((entry) => entry.tool === "orchestrate_wave_propose")?.description ?? "";
    expect(description).toContain('{"path": "<path>", "new": true}');
    const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
    await main(["orchestrate", "wave", "propose", "--help"], pipes);
    expect(pipes.stdout.read()?.toString() ?? "").toContain('"new": true');
  });
});

describe("FR-NODE-216 AC-12 schedule waves follows the marker of the graph wave propose wrote", () => {
  it("FR-NODE-216 AC-12 the proposed graph plans, and the marked path is in the lane write set", async () => {
    const root = await repository({ "FR-ARCH-001": [{ path: "fixtures/catalog/108-en.json", new: true }] });
    const proposed = await propose(root);
    expect(proposed.exit, JSON.stringify(proposed.payload)).toBe(0);
    const graphText = `${JSON.stringify(proposed.payload.graph, null, 2)}\n`;
    await writeUnder(root, GRAPH, graphText);
    await writeUnder(root, JOURNAL, `${JSON.stringify(firstLineFor(graphText))}\n`);
    const run = await orchestrate(root, ["schedule", "waves", "--waves", GRAPH, "--run-id", RUN, "--dry-run"]);
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    expect(JSON.stringify(run.payload)).toContain("fixtures/catalog/108-en.json");
  });

  it("FR-NODE-216 AC-12 the same graph without the marker is refused as before", async () => {
    const root = await repository({ "FR-ARCH-001": [{ path: "fixtures/catalog/108-en.json", new: true }] });
    const proposed = await propose(root);
    const graph = proposed.payload.graph as { nodes: Array<{ files: unknown[] }> };
    for (const node of graph.nodes) node.files = node.files.map((item) => (typeof item === "string" ? item : (item as { path: string }).path));
    const graphText = `${JSON.stringify(graph, null, 2)}\n`;
    await writeUnder(root, GRAPH, graphText);
    await writeUnder(root, JOURNAL, `${JSON.stringify(firstLineFor(graphText))}\n`);
    const run = await orchestrate(root, ["schedule", "waves", "--waves", GRAPH, "--run-id", RUN, "--dry-run"]);
    expect(run.exit).toBe(2);
    expect(run.payload.gate).toBe("files-not-grounded");
    expect(run.payload.violations).toEqual([expect.objectContaining({ path: "fixtures/catalog/108-en.json", hint: expect.stringContaining('"new": true') })]);
  });

  it("FR-NODE-216 AC-12 a marked path tracked at HEAD is refused by schedule waves too", async () => {
    const root = await repository({ "FR-ARCH-001": ["fixtures/catalog/106-en.json"] });
    const proposed = await propose(root);
    const graph = proposed.payload.graph as { nodes: Array<{ files: unknown[] }> };
    for (const node of graph.nodes) node.files = [{ path: "fixtures/catalog/106-en.json", new: true }];
    const graphText = `${JSON.stringify(graph, null, 2)}\n`;
    await writeUnder(root, GRAPH, graphText);
    await writeUnder(root, JOURNAL, `${JSON.stringify(firstLineFor(graphText))}\n`);
    const run = await orchestrate(root, ["schedule", "waves", "--waves", GRAPH, "--run-id", RUN, "--dry-run"]);
    expect(run.exit).toBe(2);
    expect(run.payload.violations).toEqual([expect.objectContaining({ path: "fixtures/catalog/106-en.json", verdict: "declared-new-exists" })]);
  });
});
