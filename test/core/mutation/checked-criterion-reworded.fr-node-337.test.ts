import { readFile } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import { getDiagnosticDefinition } from "../../../src/core/diagnostic-registry.js";
import { editAcceptanceCriteria } from "../../../src/core/mutation/check-ac.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import type { Diagnostic } from "../../../src/core/types.js";
import { acFixture, scopeText } from "../ac-expiry-fixture.js";

// @req FR-NODE-337 — `edit-ac` rewrote the sentence of a checked criterion, kept its tick and said
// nothing, so a demote, edit and re-promote passed on evidence that never covered the new sentence.

const ID = "FR-ARCH-001";
const LINES = ["- [ ] AC-1: WHEN a THE SYSTEM SHALL b.", "- [x] AC-2: WHEN c THE SYSTEM SHALL d."] as const;
const REWORDED = "WHEN c THE SYSTEM SHALL d and log it.";

interface Answer {
  ok: boolean;
  error?: { code: string; message: string };
  diagnostics?: Diagnostic[];
  value?: { written?: boolean };
}

function reworded(result: { diagnostics?: Diagnostic[] }): Diagnostic[] {
  return (result.diagnostics ?? []).filter((entry) => entry.code === "SRS-W086");
}

async function fixture(acLines: readonly string[] = LINES, status?: string) {
  const rootPath = await acFixture({ acLines, ...(status ? { status } : {}) });
  return { rootPath, root: await resolveProjectRoot(rootPath) };
}

function expectWarning(result: { diagnostics?: Diagnostic[] }, acId: string): void {
  const found = reworded(result);
  expect(found, JSON.stringify(result.diagnostics)).toHaveLength(1);
  const [warning] = found;
  expect(warning?.severity).toBe("warning");
  expect(warning?.requirementId).toBe(ID);
  expect(warning?.message).toContain(acId);
  expect(warning?.message).toContain(`speckiwi uncheck-ac ${ID} ${acId}`);
  expect(warning?.message).toContain("check_acceptance_criteria");
  expect(warning?.message).toContain("Change Note");
}

describe("FR-NODE-337 AC-1 — a checked criterion whose sentence changes is written with a warning", () => {
  it("FR-NODE-337 AC-1: the core edit keeps the tick, writes the line and reports one SRS-W086 warning", async () => {
    const { rootPath, root } = await fixture();
    const result = await editAcceptanceCriteria(root, { id: ID, acId: "AC-2", text: REWORDED });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect((result.value as { written?: boolean }).written).toBe(true);
    expect(await scopeText(rootPath)).toContain(`- [x] AC-2: ${REWORDED}\n`);
    expectWarning(result, "AC-2");
    const definition = getDiagnosticDefinition("SRS-W086");
    expect(definition?.severity).toBe("warning");
    expect(definition?.sourceRule).toBe("FR-NODE-337");
  });

  it("FR-NODE-337 AC-1: a dry run reports the same warning and writes nothing", async () => {
    const { rootPath, root } = await fixture();
    const before = await scopeText(rootPath);
    const result = await editAcceptanceCriteria(root, { id: ID, acId: "AC-2", text: REWORDED, dryRun: true });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expectWarning(result, "AC-2");
    expect(await scopeText(rootPath)).toBe(before);
  });

  it("FR-NODE-337 AC-1: speckiwi edit-ac exits 0 and carries the warning", async () => {
    const { rootPath } = await fixture();
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    const code = await main(["--root", rootPath, "edit-ac", ID, "AC-2", "--text", REWORDED, "--json"], streams);
    const body = JSON.parse(streams.stdout.read()?.toString() ?? "{}") as Answer;
    expect(code, JSON.stringify(body)).toBe(0);
    expect(body.ok).toBe(true);
    expectWarning(body, "AC-2");
    expect(await scopeText(rootPath)).toContain(`- [x] AC-2: ${REWORDED}\n`);
  });

  it("FR-NODE-337 AC-1: MCP edit_acceptance_criterion carries the warning", async () => {
    const { rootPath } = await fixture();
    const answer = (await createMcpServer({ root: rootPath }).callTool("edit_acceptance_criterion", { id: ID, acId: "AC-2", text: REWORDED })) as Answer;
    expect(answer.ok, JSON.stringify(answer.error)).toBe(true);
    expectWarning(answer, "AC-2");
  });

  it("FR-NODE-337 AC-1: a checked non-test criterion whose sentence changes keeps its marker and warns", async () => {
    const { rootPath, root } = await fixture(["- [x] AC-1: WHEN a THE SYSTEM SHALL b. [NON-TEST]"]);
    const result = await editAcceptanceCriteria(root, { id: ID, acId: "AC-1", text: "WHEN a THE SYSTEM SHALL e." });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await scopeText(rootPath)).toContain("- [x] AC-1: WHEN a THE SYSTEM SHALL e. [NON-TEST]\n");
    expectWarning(result, "AC-1");
  });
});

describe("FR-NODE-337 AC-2 — no warning when the sentence is the same or the criterion is unchecked", () => {
  const cases: Array<[string, readonly string[], string, string]> = [
    ["the same sentence", LINES, "AC-2", "WHEN c THE SYSTEM SHALL d."],
    ["the sentence with only its spacing changed", LINES, "AC-2", "  WHEN c   THE SYSTEM  SHALL d. "],
    ["the sentence sent with its own head", LINES, "AC-2", "AC-2: WHEN c THE SYSTEM SHALL d."],
    ["an unchecked criterion reworded", LINES, "AC-1", "WHEN a THE SYSTEM SHALL z."],
    ["a checked line that repeats its own head, repaired", ["- [x] AC-2: AC-2: WHEN c THE SYSTEM SHALL d."], "AC-2", "WHEN c THE SYSTEM SHALL d."],
    ["a checked line that repeats its own head, sent as it stands", ["- [x] AC-2: AC-2: WHEN c THE SYSTEM SHALL d."], "AC-2", "AC-2: AC-2: WHEN c THE SYSTEM SHALL d."],
    ["a checked non-test criterion sent its same sentence", ["- [x] AC-1: WHEN a THE SYSTEM SHALL b. [NON-TEST]"], "AC-1", "WHEN a THE SYSTEM SHALL b."]
  ];
  it.each(cases)("FR-NODE-337 AC-2: %s", async (_name, acLines, acId, text) => {
    const { root } = await fixture(acLines);
    const result = await editAcceptanceCriteria(root, { id: ID, acId, text });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(reworded(result)).toEqual([]);
  });
});

describe("FR-NODE-337 AC-3 — the verified refusal says edit-ac keeps the tick", () => {
  it("FR-NODE-337 AC-3: step (2) of the refusal tells the caller to check that the evidence covers the new sentence", async () => {
    const { rootPath, root } = await fixture(LINES, "verified");
    const before = await readFile(`${rootPath}/docs/spec/10.product-architecture.srs.md`, "utf8");
    const result = await editAcceptanceCriteria(root, { id: ID, acId: "AC-2", text: REWORDED });
    expect(result.ok).toBe(false);
    const message = result.error?.message ?? "";
    const order = [`speckiwi check-ac ${ID}`, "edit_acceptance_criterion keeps", "new sentence", `speckiwi update-status ${ID} verified --reason`].map((needle) => message.indexOf(needle));
    expect(order.every((at) => at >= 0), message).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(await readFile(`${rootPath}/docs/spec/10.product-architecture.srs.md`, "utf8")).toBe(before);
  });
});
