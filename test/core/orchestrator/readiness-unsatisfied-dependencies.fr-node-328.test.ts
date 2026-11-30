import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import { main } from "../../../src/cli/index.js";
import {
  assertRequirementsReady,
  OUTSIDE_SET_NOT_COMPLETE_HINT,
  parseRequirementSnapshot,
  RequirementNotReadyError,
  UNSATISFIED_DEPENDENCY_REASONS,
  type NotReadyRequirement
} from "../../../src/core/orchestrator/readiness.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { cleanupFixtures, gitWorkspaceRepo, rawGit } from "../../mcp/support/workspace-root-fixture.js";
import { content, dependsOn, mcpPayload, record } from "./support/readiness-fixture.js";

// @req FR-NODE-328 — a refused entry names each dependency that is present in the snapshot but not
// ready, with its status, stability and a closed reason; a host session (2026-11-29) saw only
// hardDependenciesSatisfied: false and had to read the built code to learn the rule.

vi.setConfig({ testTimeout: 120_000 });

afterAll(async () => {
  await cleanupFixtures();
});

function refusal(run: () => unknown): NotReadyRequirement[] {
  try {
    run();
  } catch (error) {
    if (error instanceof RequirementNotReadyError) return [...error.notReady];
    throw error;
  }
  throw new Error("readiness did not refuse");
}

function check(records: Parameters<typeof content>[0], ids: readonly string[]): NotReadyRequirement[] {
  const snapshot = parseRequirementSnapshot(mcpPayload(content(records)));
  return refusal(() => assertRequirementsReady(snapshot, snapshot.target, ids));
}

const top = (...deps: string[]) => record({ id: "FR-A-001", status: "planned", traceLinks: dependsOn(...deps) });

describe("FR-NODE-328 AC-1 AC-2 — the dependency outside the set that is not complete", () => {
  // @req FR-NODE-328 AC-1 AC-2
  it("names the dependency, its status and stability, the reason and the way out", () => {
    const [entry] = check([top("FR-A-002"), record({ id: "FR-A-002", status: "in_progress", verificationEvidence: [] })], ["FR-A-001"]);
    expect(entry).toMatchObject({ id: "FR-A-001", hardDependenciesSatisfied: false });
    expect(entry?.unsatisfiedDependencies).toEqual([
      { id: "FR-A-002", status: "in_progress", stability: "stable", reason: "outside-set-not-complete", hint: OUTSIDE_SET_NOT_COMPLETE_HINT }
    ]);
    expect(OUTSIDE_SET_NOT_COMPLETE_HINT).toMatch(/implemented or verified/u);
    expect(OUTSIDE_SET_NOT_COMPLETE_HINT).toContain("--req");
    // Verification round 1: a dependency in another target cannot be checked in the same set, because
    // every checked requirement must belong to the checked target; the hint says so.
    expect(OUTSIDE_SET_NOT_COMPLETE_HINT).toMatch(/checked target/u);
    expect(OUTSIDE_SET_NOT_COMPLETE_HINT).toMatch(/another target has to be finished first/u);
  });

  // @req FR-NODE-328 AC-2
  it("passes once the dependency is put into the same --req set, as the hint says", () => {
    const records = [top("FR-A-002"), record({ id: "FR-A-002", status: "in_progress", verificationEvidence: [] })];
    const snapshot = parseRequirementSnapshot(mcpPayload(content(records)));
    expect(() => assertRequirementsReady(snapshot, snapshot.target, ["FR-A-001", "FR-A-002"])).not.toThrow();
  });
});

describe("FR-NODE-328 AC-3 — every reason the judgement folds is named", () => {
  // @req FR-NODE-328 AC-3
  it("is a closed vocabulary", () => {
    expect([...UNSATISFIED_DEPENDENCY_REASONS]).toEqual(["cycle", "duplicate-record", "invalid-record", "lifecycle-not-ready", "outside-set-not-complete", "evidence-drift"]);
  });

  // @req FR-NODE-328 AC-3
  it("names a dependency whose stability is draft as lifecycle-not-ready", () => {
    const [entry] = check([top("FR-A-002"), record({ id: "FR-A-002", status: "verified", stability: "draft" })], ["FR-A-001"]);
    expect(entry?.unsatisfiedDependencies).toEqual([{ id: "FR-A-002", status: "verified", stability: "draft", reason: "lifecycle-not-ready" }]);
  });

  // @req FR-NODE-328 AC-3
  it("names an implemented dependency with no evidence as evidence-drift", () => {
    const [entry] = check([top("FR-A-002"), record({ id: "FR-A-002", status: "implemented", verificationEvidence: [] })], ["FR-A-001"]);
    expect(entry?.unsatisfiedDependencies).toEqual([{ id: "FR-A-002", status: "implemented", stability: "stable", reason: "evidence-drift" }]);
  });

  // @req FR-NODE-328 AC-3
  it("names a cycle at the requirement the walk returns to", () => {
    const [entry] = check([top("FR-A-002"), record({ id: "FR-A-002", status: "verified", traceLinks: dependsOn("FR-A-001") })], ["FR-A-001"]);
    expect(entry?.unsatisfiedDependencies).toEqual([{ id: "FR-A-001", status: "planned", stability: "stable", reason: "cycle", via: ["FR-A-002"] }]);
  });

  // @req FR-NODE-328 AC-3
  it("names a dependency that blocks behind a ready one, with the path it was reached by", () => {
    const [entry] = check(
      [top("FR-A-002"), record({ id: "FR-A-002", status: "verified", traceLinks: dependsOn("FR-A-003") }), record({ id: "FR-A-003", status: "planned", verificationEvidence: [] })],
      ["FR-A-001"]
    );
    expect(entry?.unsatisfiedDependencies).toEqual([
      { id: "FR-A-003", status: "planned", stability: "stable", reason: "outside-set-not-complete", via: ["FR-A-002"], hint: OUTSIDE_SET_NOT_COMPLETE_HINT }
    ]);
  });
});

describe("FR-NODE-328 AC-4 — the field adds a name, never a verdict", () => {
  // @req FR-NODE-328 AC-4
  it("leaves a missing dependency to missingDependencies, and is absent when only the requirement itself is not ready", () => {
    const [missing] = check([top("FR-Z-009")], ["FR-A-001"]);
    expect(missing).toMatchObject({ missingDependencies: ["FR-Z-009"] });
    expect(missing).not.toHaveProperty("unsatisfiedDependencies");

    const [own] = check([record({ id: "FR-A-001", status: "planned", stability: "draft" })], ["FR-A-001"]);
    expect(own).toMatchObject({ lifecycleReady: false });
    expect(own).not.toHaveProperty("unsatisfiedDependencies");
  });

  // @req FR-NODE-328 AC-4
  it("lists every blocking dependency, each once, in ID order", () => {
    const [entry] = check(
      [top("FR-A-003", "FR-A-002"), record({ id: "FR-A-002", status: "planned", verificationEvidence: [] }), record({ id: "FR-A-003", status: "verified", stability: "draft" })],
      ["FR-A-001"]
    );
    expect(entry?.unsatisfiedDependencies?.map((item) => [item.id, item.reason])).toEqual([
      ["FR-A-002", "outside-set-not-complete"],
      ["FR-A-003", "lifecycle-not-ready"]
    ]);
  });

  // @req FR-NODE-328 AC-4
  it("names a dependency reached by two paths once", () => {
    const [entry] = check(
      [
        top("FR-A-002", "FR-A-003"),
        record({ id: "FR-A-002", status: "verified", traceLinks: dependsOn("FR-A-004") }),
        record({ id: "FR-A-003", status: "verified", traceLinks: dependsOn("FR-A-004") }),
        record({ id: "FR-A-004", status: "planned", verificationEvidence: [] })
      ],
      ["FR-A-001"]
    );
    expect(entry?.unsatisfiedDependencies).toEqual([
      { id: "FR-A-004", status: "planned", stability: "stable", reason: "outside-set-not-complete", via: ["FR-A-002"], hint: OUTSIDE_SET_NOT_COMPLETE_HINT }
    ]);
  });
});

const SCOPE = "docs/spec/10.product-architecture.srs.md";

function block(id: string, status: string, trace: readonly string[] = []): string {
  return [
    "",
    `### ${id} — Readiness fixture ${id}`,
    "",
    "| Field | Value |",
    "| --- | --- |",
    "| Type | functional |",
    "| Target | v1.0.0 |",
    `| Status | ${status} |`,
    "| Priority | medium |",
    "| Tags | fixture |",
    "| Risk | low |",
    "| Stability | evolving |",
    "| Verification Method | test |",
    "| GitHub Issue | - |",
    "| Related Docs | - |",
    "",
    "#### Requirement",
    "",
    `The system SHALL keep ${id} for the readiness fixture.`,
    "",
    "#### Rationale",
    "",
    "A readiness fixture block.",
    "",
    "#### Acceptance Criteria",
    "",
    "- [ ] AC-1: THE fixture SHALL hold.",
    "",
    "#### Verification Evidence",
    "",
    "| Evidence ID | Type | Reference | Covers | Notes |",
    "| --- | --- | --- | --- | --- |",
    "",
    "#### Trace Links",
    "",
    "| Type | Reference | Relation | Notes |",
    "| --- | --- | --- | --- |",
    ...trace,
    "",
    "#### Change Notes",
    "",
    "| Date | Change | Reason |",
    "| --- | --- | --- |",
    "| 2026-11-29 | Created | Fixture |",
    ""
  ].join("\n");
}

async function cli(root: string, args: readonly string[]): Promise<{ exit: number; out: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(["--root", root, ...args], streams);
  return { exit, out: streams.stdout.read()?.toString() ?? "" };
}

type Answer = { gate?: string; violations?: Array<Record<string, unknown>> };

describe("FR-NODE-328 AC-5 — CLI and MCP give the same answer", () => {
  // @req FR-NODE-328 AC-5
  it("refuses with unsatisfiedDependencies through both", async () => {
    const root = await gitWorkspaceRepo("fr-node-328-", "mutation-target");
    expect(path.resolve(await rawGit(root, "rev-parse", "--show-toplevel"))).toBe(path.resolve(root));
    const file = path.join(root, SCOPE);
    const blocks = [block("FR-ARCH-003", "in_progress"), block("FR-ARCH-004", "planned", ["| Requirement | FR-ARCH-003 | depends_on | - |"])];
    await writeFile(file, `${(await readFile(file, "utf8")).trimEnd()}\n${blocks.join("")}`, "utf8");

    const list = await cli(root, ["list", "--format", "full", "--json"]);
    const summary = await cli(root, ["summary", "--target", "v1.0.0", "--json"]);
    await writeFile(path.join(root, "snapshot.json"), JSON.stringify({ transport: "speckiwi-list-json", target: "v1.0.0", list: JSON.parse(list.out), summary: JSON.parse(summary.out) }), "utf8");
    const viaCli = JSON.parse((await cli(root, ["orchestrate", "readiness", "check", "--target", "v1.0.0", "--snapshot", "snapshot.json", "--req", "FR-ARCH-004", "--json"])).out) as Answer;
    expect(viaCli.gate, JSON.stringify(viaCli)).toBe("requirement-not-ready");
    const [entry] = viaCli.violations ?? [];
    expect(entry).toMatchObject({ id: "FR-ARCH-004", unsatisfiedDependencies: [{ id: "FR-ARCH-003", status: "in_progress", stability: "evolving", reason: "outside-set-not-complete" }] });

    const handle = createMcpServer({ root });
    const mcpList = (await handle.callTool("list_requirements", { projection: "full", includeAllDiagnostics: true })) as { value: Record<string, unknown> };
    const mcpSummary = (await handle.callTool("summarize_target", { target: "v1.0.0" })) as { value: unknown };
    const snapshot = { transport: "mcp-list-requirements", target: "v1.0.0", records: mcpList.value.records, diagnostics: mcpList.value.diagnostics, summary: mcpSummary.value };
    await writeFile(path.join(root, "mcp-snapshot.json"), JSON.stringify(snapshot), "utf8");
    const viaMcp = (await handle.callTool("orchestrate_readiness_check", { target: "v1.0.0", snapshot: "mcp-snapshot.json", req: ["FR-ARCH-004"] })) as Answer;
    expect(viaMcp.violations).toEqual(viaCli.violations);
  });

  // @req FR-NODE-328 AC-5
  it("the MCP description names the field", async () => {
    const { ORCHESTRATE_TOOL_BINDINGS } = await import("../../../src/cli/commands/orchestrate.js");
    const description = ORCHESTRATE_TOOL_BINDINGS.find((entry) => entry.tool === "orchestrate_readiness_check")?.description ?? "";
    expect(description).toContain("unsatisfiedDependencies");
  });
});
