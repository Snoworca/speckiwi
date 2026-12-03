import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { addVerificationEvidence } from "../../../src/core/mutation/add-evidence.js";
import { setAcceptanceCriteriaChecked } from "../../../src/core/mutation/check-ac.js";
import { diagnoseReferences, repairReferences } from "../../../src/core/mutation/repair-references.js";
import { updateStatus } from "../../../src/core/mutation/update-status.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { checkLinks } from "../../../src/core/query/links.js";
import type { ProjectRoot, RequirementRecord } from "../../../src/core/types.js";
import { A, B, C, LIVE, S, SPEC_FILE, discardedTargetWorkspace, lineOf, snapshotTree } from "../../support/discarded-target-fixture.js";

// FR-NODE-334 — a Trace Link row left pointing at a discarded requirement (SRS-W081) is removed by a
// repair, at any Status, without the demote and re-promote round trip.

vi.setConfig({ testTimeout: 30_000 });

async function verify(root: ProjectRoot, id: string): Promise<void> {
  expect((await setAcceptanceCriteriaChecked(root, { id, acIds: ["all"], checked: true })).ok).toBe(true);
  expect((await addVerificationEvidence(root, { id, type: "file", reference: "docs/spec/00.index.md" })).ok).toBe(true);
  const promoted = await updateStatus(root, { id, status: "verified" });
  expect(promoted.ok, JSON.stringify(promoted.error)).toBe(true);
}

async function record(root: ProjectRoot, id: string): Promise<RequirementRecord> {
  const found = (await parseWorkspace(root)).records.find((entry) => entry.id === id);
  if (!found) throw new Error(`fixture changed: ${id} is missing`);
  return found;
}

/** Puts a Trace Links row first in the holder's table by hand, for the rows the writers refuse. */
async function prependTraceRow(rootPath: string, holder: string, row: string): Promise<void> {
  const file = path.join(rootPath, SPEC_FILE);
  const lines = (await readFile(file, "utf8")).split("\n");
  const heading = lines.findIndex((line) => line.startsWith("### ") && line.includes(`${holder} `));
  const header = lines.findIndex((line, index) => index > heading && line.startsWith("| Type | Reference | Relation | Notes |"));
  lines.splice(header + 2, 0, row);
  await writeFile(file, lines.join("\n"), "utf8");
}

async function reportedHolders(root: ProjectRoot): Promise<string[]> {
  return (await checkLinks(await parseWorkspace(root))).broken.filter((entry) => entry.code === "SRS-W081").map((entry) => entry.requirementId);
}

describe("FR-NODE-334 AC-1 — diagnose lists the rows SRS-W081 reports and writes nothing", () => {
  it("names the holder, its Status, the row, the discarded requirement and its successors", async () => {
    const { rootPath, root } = await discardedTargetWorkspace();
    await verify(root, B);
    const before = await snapshotTree(rootPath);

    const result = await diagnoseReferences(root);

    expect(result.ok).toBe(true);
    expect(result.value?.discardedTraces).toEqual([
      { requirementId: B, status: "verified", filePath: SPEC_FILE, line: await lineOf(rootPath, `| Requirement | ${A} | extends |`), relation: "extends", notes: "-", discardedId: A, successorIds: [S] },
      { requirementId: C, status: "planned", filePath: SPEC_FILE, line: await lineOf(rootPath, `| Requirement | ${A} | depends_on |`), relation: "depends_on", notes: "-", discardedId: A, successorIds: [S] }
    ]);
    expect(result.value?.repaired).toEqual([]);
    expect(await snapshotTree(rootPath)).toEqual(before);
  });
});

describe("FR-NODE-334 AC-2 — apply deletes exactly the reported rows of the named requirements", () => {
  it("removes the extends and depends_on rows, and keeps every row SRS-W081 does not report", async () => {
    const { rootPath, root } = await discardedTargetWorkspace();
    await prependTraceRow(rootPath, B, `| Requirement | ${A} | checked_compatible | kept |`);
    await prependTraceRow(rootPath, B, `| Requirement | ${LIVE} | extends | kept |`);
    await prependTraceRow(rootPath, A, `| Requirement | ${A} | related_to | kept |`);
    expect(await reportedHolders(root)).toEqual([B, C]);

    const result = await repairReferences(root, { dropTracesTo: [A] });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value?.discardedTraces.map((row) => row.requirementId)).toEqual([B, C]);
    expect(await reportedHolders(root)).toEqual([]);
    const relations = async (id: string) => (await record(root, id)).traceLinks.map((row) => `${row.relation} ${row.reference}`).sort();
    expect(await relations(B)).toEqual([`checked_compatible ${A}`, `extends ${LIVE}`]);
    expect(await relations(C)).toEqual([]);
    expect(await relations(S)).toContain(`supersedes ${A}`);
    expect(await relations(A)).toContain(`related_to ${A}`);
  });

  it("leaves the rows of a discarded requirement the caller did not name", async () => {
    const { root } = await discardedTargetWorkspace();
    expect((await updateStatus(root, { id: C, status: "discarded", reason: "fixture" })).ok).toBe(true);

    const result = await repairReferences(root, { dropTracesTo: [C] });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value?.repaired).toEqual([]);
    expect(await reportedHolders(root)).toEqual([B]);
  });
});

describe("FR-NODE-334 AC-3 — a requirement that is not discarded refuses the whole apply", () => {
  it.each([
    ["a live requirement", LIVE],
    ["an unknown requirement", "FR-ARCH-999"]
  ])("refuses %s named beside a discarded one", async (_label, id) => {
    const { rootPath, root } = await discardedTargetWorkspace();
    const before = await readFile(path.join(rootPath, SPEC_FILE));

    const result = await repairReferences(root, { dropTracesTo: [A, id] });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain(id);
    expect(result.error?.message).not.toContain(A);
    expect((await readFile(path.join(rootPath, SPEC_FILE))).equals(before)).toBe(true);
  });
});

describe("FR-NODE-334 AC-4, AC-5 — a verified holder keeps everything but the row, and records the repair once", () => {
  it("changes nothing but the removed rows and one added Change Notes row per requirement", async () => {
    const { rootPath, root } = await discardedTargetWorkspace();
    await prependTraceRow(rootPath, B, `| Requirement | ${A} | related_to | second row |`);
    await verify(root, B);
    const specPath = path.join(rootPath, SPEC_FILE);
    const before = (await readFile(specPath, "utf8")).split("\n");

    const result = await repairReferences(root, { dropTracesTo: [A], date: "2026-12-04" });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value?.repaired).toEqual([B, C]);
    expect(result.value?.verifiedRepaired).toEqual([B]);
    const after = (await readFile(specPath, "utf8")).split("\n");
    const added = after.filter((line) => !before.includes(line));
    expect(added).toEqual([
      `| 2026-12-04 | Trace Link removed: related_to ${A} (discarded); Trace Link removed: extends ${A} (discarded) | references repaired; not re-verified |`,
      `| 2026-12-04 | Trace Link removed: depends_on ${A} (discarded) | references repaired; not re-verified |`
    ]);
    const removed = before.filter((line) => !after.includes(line));
    expect(removed).toHaveLength(3);
    for (const line of removed) expect(line).toMatch(new RegExp(`^\\| Requirement \\| ${A} \\| (related_to|extends|depends_on) \\|`));
    // Every other line survives, in order.
    expect(after.filter((line) => !added.includes(line))).toEqual(before.filter((line) => !removed.includes(line)));
    expect((await record(root, B)).status).toBe("verified");
  });
});

describe("FR-NODE-334 AC-6 — every document or none, under the SRS mutation lock", () => {
  it("writes nothing when one changed requirement cannot take its Change Notes row", async () => {
    const { rootPath, root } = await discardedTargetWorkspace();
    const specPath = path.join(rootPath, SPEC_FILE);
    const text = await readFile(specPath, "utf8");
    // C's Change Notes begin with prose, so a row written there would never be read.
    const heading = "#### Change Notes\n";
    const at = text.indexOf(heading, text.indexOf(`### ${C} `)) + heading.length;
    const broken = `${text.slice(0, at)}\nprose first\n${text.slice(at)}`;
    await writeFile(specPath, broken, "utf8");

    const result = await repairReferences(root, { dropTracesTo: [A] });

    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain(C);
    expect(result.error?.message).toContain("nothing was written");
    expect(await readFile(specPath, "utf8")).toBe(broken);
  });

  it("refuses while another session holds the lock", async () => {
    const { rootPath, root } = await discardedTargetWorkspace();
    const before = await readFile(path.join(rootPath, SPEC_FILE));
    await mkdir(path.join(rootPath, "kiwi"), { recursive: true });
    await writeFile(
      path.join(rootPath, "kiwi", ".srs.lock"),
      `${JSON.stringify({ schemaVersion: "1.0.0", owner: "another-session", operation: "add_requirement", requestId: "held", acquiredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() })}\n`,
      "utf8"
    );

    const result = await repairReferences(root, { dropTracesTo: [A] });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("SRS_LOCKED");
    expect((await readFile(path.join(rootPath, SPEC_FILE))).equals(before)).toBe(true);
  });
});
