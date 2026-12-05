import { describe, expect, it } from "vitest";
import { parseWorkGraph } from "../../../src/core/orchestrator/wave-declaration.js";
import { graphOf, node, orchestrate, workGraphWorkspace, type RequirementSpec } from "../../cli/wave-graph-fixtures.js";

// @req FR-NODE-342 — a work-graph node may say its tests pin present behaviour (characterization)
// instead of failing first, and `wave show` reports which, so the dispatch card can carry it to
// kiwi-pm and kiwi-coder (GitHub issue 43). A node that says nothing keeps red first.

function graphWith(extra: Record<string, unknown>): Record<string, unknown> {
  return graphOf([node(1, ["FR-ARCH-001 AC-1"], extra)]);
}

describe("FR-NODE-342 AC-1 — a node's test_kind is parsed and kept, red-first when absent", () => {
  it.each([["red-first"], ["characterization"]])("FR-NODE-342 AC-1: keeps %j on the node", (kind) => {
    const parsed = parseWorkGraph(graphWith({ test_kind: kind }));
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.graph.nodes[0]?.testKind).toBe(kind);
  });

  it("FR-NODE-342 AC-1: a node without one reads as red-first", () => {
    const parsed = parseWorkGraph(graphWith({}));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.graph.nodes[0]?.testKind).toBe("red-first");
  });
});

describe("FR-NODE-342 AC-2 — any other test_kind value refuses the graph", () => {
  it.each([["Characterization"], ["mutation"], [""], [null], [1], [["characterization"]]])("FR-NODE-342 AC-2: refuses %j naming wave-1.test_kind", (kind) => {
    const parsed = parseWorkGraph(graphWith({ test_kind: kind }));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.message).toContain("wave-1.test_kind");
    expect(parsed.message).toContain("red-first");
    expect(parsed.message).toContain("characterization");
  });
});

describe("FR-NODE-342 AC-3 — wave show reports the node's test_kind", () => {
  const REQS: RequirementSpec[] = [{ id: "FR-ARCH-001", acs: [{ n: 1 }] }];

  it.each([
    [{ test_kind: "characterization" }, "characterization"],
    [{}, "red-first"]
  ])("FR-NODE-342 AC-3: a node declaring %j is reported as %s", async (extra, reported) => {
    const { root } = await workGraphWorkspace({ requirements: REQS, graph: graphWith(extra) });
    const run = await orchestrate(root, ["wave", "show", "--wave", "wave-1"]);
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    expect((run.payload.nodes as Array<Record<string, unknown>>)[0]).toHaveProperty("test_kind", reported);
  });
});
