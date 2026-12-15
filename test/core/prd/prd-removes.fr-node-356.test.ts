import { rm } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { checkPrd, parsePrd, PRD_DIAGNOSTIC_CODES, prdCoverage } from "../../../src/core/prd/index.js";
import type { RequirementRecord } from "../../../src/core/types.js";
import { cli, cliJson, mcp, PRD_PATH, prdWorkspace } from "../../cli/prd-surface-fixture.js";
import { buildPrd, DEFAULT_ITEMS, type FixtureItem } from "./prd-fixture.js";

// @req FR-NODE-356 — a `contradiction resolved:` proposal names the in-scope items it removes in a
// `Removes` row; prd check rejects a row that names no such item, and prd coverage moves the named
// items from missingItems to resolvedItems. Nothing is inferred from PRD-<n> mentions in prose.

const PATH = "docs/prd/2026-11-04.reset.prd.md";

// DEFAULT_ITEMS: PRD-1 intent, PRD-2 in-scope, PRD-3 exclusion, PRD-4 proposal (proposed, Effect in-scope).
function resolution(rows: Record<string, string> = {}, body = "PRD-2 는 이 해소로 빠진다."): FixtureItem {
  return {
    title: "Resolution",
    rows: { Kind: "proposal", State: "proposed", Reason: "contradiction resolved: the reading that serves PRD-1 replaces PRD-2", Effect: "exclusion", ...rows },
    body
  };
}

function prd(...extra: FixtureItem[]): string {
  return buildPrd({ items: [...DEFAULT_ITEMS, ...extra] });
}

function record(id: string, target: string, rationale: string): RequirementRecord {
  return {
    id, title: id, type: "functional", target, status: "planned", scope: "AUTH", filePath: "docs/spec/10.auth.srs.md", headingLine: 1, metadata: {},
    requirement: "statement", rationale, acceptanceCriteria: [{ id: "AC-1", text: "x", checked: false }],
    verificationEvidence: [], traceLinks: [], changeNotes: [], tags: []
  } as unknown as RequirementRecord;
}

interface Report {
  uncitedItems: Array<{ id: string }>;
  missingItems: Array<{ id: string }>;
  assignedToOtherTargets: Array<{ id: string }>;
  resolvedItems: Array<{ id: string; kind: string; title: string; resolvedBy: string[] }>;
}

const OWN = record("FR-AUTH-001", "run-target", "nothing cited");

function coverage(text: string, records: RequirementRecord[] = [OWN]): Report {
  return prdCoverage(parsePrd(text, PATH), records, { target: "run-target" }) as unknown as Report;
}

function e013(text: string): string[] {
  return checkPrd(parsePrd(text, PATH))
    .filter((diagnostic) => diagnostic.code === PRD_DIAGNOSTIC_CODES.removes)
    .map((diagnostic) => diagnostic.message);
}

describe("FR-NODE-356 AC-1 — the Removes row of a contradiction resolution", () => {
  it("passes prd check on a resolution that removes an in-scope item", () => {
    expect(checkPrd(parsePrd(prd(resolution({ Removes: "PRD-2" })), PATH))).toEqual([]);
  });

  it("accepts a confirmed proposal whose Effect is in-scope as a removed item", () => {
    const confirmed = DEFAULT_ITEMS.map((item, index) => (index === 3 ? { ...item, rows: { ...item.rows, State: "confirmed" } } : item));
    expect(e013(buildPrd({ items: [...confirmed, resolution({ Removes: "PRD-2, PRD-4" })] }))).toEqual([]);
  });

  it("leaves a PRD without the row as before: the removed item stays missing", () => {
    const report = coverage(prd(resolution()));
    expect(report.missingItems.map((item) => item.id)).toEqual(["PRD-1", "PRD-2"]);
    expect(report.resolvedItems).toEqual([]);
  });
});

describe("FR-NODE-356 AC-2 — prd check rejects a Removes row that names no removable item", () => {
  it("rejects the row on an item that is not a contradiction resolution", () => {
    const plain = { title: "Plain", rows: { Kind: "proposal", State: "proposed", Reason: "a default", Effect: "exclusion", Removes: "PRD-2" } };
    const messages = e013(prd(plain));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("PRD-5");
  });

  it.each([
    ["an ID that is no item", "PRD-9", "PRD-9"],
    ["its own item", "PRD-5", "PRD-5"],
    ["an intent item", "PRD-1", "PRD-1"],
    ["an exclusion item", "PRD-3", "PRD-3"],
    ["a proposal still proposed", "PRD-4", "PRD-4"],
    ["a range", "PRD-2 ~ PRD-3", "PRD-2 ~ PRD-3"]
  ])("rejects %s", (_label, removes, named) => {
    const messages = e013(prd(resolution({ Removes: removes })));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("PRD-5");
    expect(messages[0]).toContain(named);
  });

  it("names a rejected in-scope item as rejected", () => {
    const rejected = DEFAULT_ITEMS.map((item, index) => (index === 1 ? { ...item, rows: { ...item.rows, State: "rejected" } } : item));
    const messages = e013(buildPrd({ items: [...rejected, resolution({ Removes: "PRD-2" })] }));
    expect(messages).toEqual([expect.stringContaining("is rejected")]);
  });

  it("reports each bad entry and keeps the good one", () => {
    expect(e013(prd(resolution({ Removes: "PRD-2, PRD-1, PRD-9" })))).toHaveLength(2);
  });
});

describe("FR-NODE-356 AC-3 — prd coverage reports removed items in resolvedItems", () => {
  it("moves the removed item from missingItems to resolvedItems and keeps uncitedItems", () => {
    const report = coverage(prd(resolution({ Removes: "PRD-2" })));
    expect(report.uncitedItems.map((item) => item.id)).toEqual(["PRD-1", "PRD-2"]);
    expect(report.missingItems.map((item) => item.id)).toEqual(["PRD-1"]);
    expect(report.resolvedItems).toEqual([{ id: "PRD-2", kind: "in-scope", title: "Reset link", resolvedBy: ["PRD-5"], bareCitations: [] }]);
    expect((report as unknown as { notJudged: string }).notJudged).toMatch(/Removes/);
  });

  it("names every resolution that removes the item", () => {
    const report = coverage(prd(resolution({ Removes: "PRD-2" }), resolution({ Removes: "PRD-2" })));
    expect(report.resolvedItems.map((item) => item.resolvedBy)).toEqual([["PRD-5", "PRD-6"]]);
  });

  it("does not infer a removed item from PRD-<n> mentions in a Reason or body", () => {
    const report = coverage(prd(resolution({ Removes: "PRD-2" })));
    expect(report.missingItems.map((item) => item.id)).toContain("PRD-1");
    expect(coverage(prd(resolution())).resolvedItems).toEqual([]);
  });

  it("ignores the row of a rejected resolution and of an item that is not a resolution", () => {
    expect(coverage(prd(resolution({ Removes: "PRD-2", State: "rejected" }))).missingItems.map((item) => item.id)).toEqual(["PRD-1", "PRD-2"]);
    const plain = { title: "Plain", rows: { Kind: "proposal", State: "proposed", Reason: "a default", Effect: "exclusion", Removes: "PRD-2" } };
    expect(coverage(prd(plain)).resolvedItems).toEqual([]);
  });

  it("keeps an item another target cites with this PRD's path in assignedToOtherTargets", () => {
    const report = coverage(prd(resolution({ Removes: "PRD-2" })), [OWN, record("FR-AUTH-002", "t-c", `AC-1 ← ${PATH}#PRD-2`)]);
    expect(report.assignedToOtherTargets.map((item) => item.id)).toEqual(["PRD-2"]);
    expect(report.resolvedItems).toEqual([]);
    expect(report.missingItems.map((item) => item.id)).toEqual(["PRD-1"]);
  });

  it("keeps a bare citation from another target named on the resolved item", () => {
    const report = coverage(prd(resolution({ Removes: "PRD-2" })), [OWN, record("FR-AUTH-003", "t-b", "AC-1 ← PRD-2")]) as unknown as {
      resolvedItems: Array<{ id: string; bareCitations: Array<{ requirementId: string; target: string }> }>;
    };
    expect(report.resolvedItems).toEqual([expect.objectContaining({ id: "PRD-2", bareCitations: [{ requirementId: "FR-AUTH-003", target: "t-b" }] })]);
  });

  describe("through the CLI and MCP", () => {
    const created: string[] = [];
    afterAll(async () => {
      for (const directory of created) await rm(directory, { recursive: true, force: true });
    });

    it("answers the same and prints resolvedItems for people", async () => {
      const root = await prdWorkspace({ items: [...DEFAULT_ITEMS, resolution({ Removes: "PRD-2" })] });
      created.push(root);
      const { code, json } = await cliJson<Report>(root, "coverage", PRD_PATH, "--target", "v1.0.0");
      expect(code).toBe(0);
      expect(json.resolvedItems.map((item) => item.id)).toEqual(["PRD-2"]);
      expect(json.missingItems.map((item) => item.id)).not.toContain("PRD-2");
      expect((await mcp<Report>(root, "check_prd_coverage", { path: PRD_PATH, target: "v1.0.0" })).value).toEqual(json);
      const human = await cli(root, "coverage", PRD_PATH, "--target", "v1.0.0");
      expect(human.stdout).toContain("Items a contradiction resolution removes:");
      expect(human.stdout).toContain("PRD-2 (in-scope) Reset link, removed by PRD-5");
    });
  });
});
