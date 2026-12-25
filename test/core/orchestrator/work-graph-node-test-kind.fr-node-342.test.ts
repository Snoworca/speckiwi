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

// A guard over source another requirement adds has no red run, and one kind for the whole node either
// refused it or took red first from the behaviour requirement beside it (GitHub issue 95).
describe("FR-NODE-342 AC-4 — requirement_test_kinds sets the kind of single requirements", () => {
  const mixed = (extra: Record<string, unknown>) => graphOf([node(1, ["FR-ARCH-001 AC-1", "CON-ARCH-001 AC-1"], extra)]);

  it.each([
    [{ requirement_test_kinds: { "CON-ARCH-001": "characterization" } }, ["red-first", "characterization"]],
    [{ test_kind: "characterization", requirement_test_kinds: { "FR-ARCH-001": "red-first" } }, ["red-first", "characterization"]],
    [{ test_kind: "characterization", requirement_test_kinds: {} }, ["characterization", "characterization"]],
    [{}, ["red-first", "red-first"]]
  ])("FR-NODE-342 AC-4: %j reads the two requirements as %j", (extra, kinds) => {
    const parsed = parseWorkGraph(mixed(extra));
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) return;
    expect([...(parsed.graph.nodes[0]?.requirementTestKinds ?? [])]).toEqual([["FR-ARCH-001", kinds[0]], ["CON-ARCH-001", kinds[1]]]);
  });

  it.each([[null], [[]], ["characterization"], [1]])("FR-NODE-342 AC-4: refuses %j, which is not an object", (value) => {
    const parsed = parseWorkGraph(mixed({ requirement_test_kinds: value }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toContain("wave-1.requirement_test_kinds must be an object");
  });

  it.each([["FR-ARCH-002"], ["con-arch-001"], ["CON-ARCH-001 AC-1"], ["toString"]])("FR-NODE-342 AC-4: refuses the key %j, which the node does not hold", (key) => {
    const parsed = parseWorkGraph(mixed({ requirement_test_kinds: { [key]: "characterization" } }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toContain(`wave-1.requirement_test_kinds names ${key}`);
  });

  it.each([["Characterization"], ["mutation"], [""], [null], [["characterization"]]])("FR-NODE-342 AC-4: refuses the kind %j", (kind) => {
    const parsed = parseWorkGraph(mixed({ requirement_test_kinds: { "CON-ARCH-001": kind } }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toContain("wave-1.requirement_test_kinds.CON-ARCH-001 must be red-first or characterization");
  });
});

describe("FR-NODE-342 AC-5 — wave show reports the kind of every requirement", () => {
  const REQS: RequirementSpec[] = [{ id: "FR-ARCH-001", acs: [{ n: 1 }] }, { id: "FR-ARCH-002", acs: [{ n: 1 }] }];

  it.each([
    [{ requirement_test_kinds: { "FR-ARCH-002": "characterization" } }, "red-first", { "FR-ARCH-001": "red-first", "FR-ARCH-002": "characterization" }],
    [{ test_kind: "characterization" }, "characterization", { "FR-ARCH-001": "characterization", "FR-ARCH-002": "characterization" }]
  ])("FR-NODE-342 AC-5: a node declaring %j", async (extra, nodeKind, kinds) => {
    const { root } = await workGraphWorkspace({ requirements: REQS, graph: graphOf([node(1, ["FR-ARCH-001 AC-1", "FR-ARCH-002 AC-1"], extra)]) });
    const run = await orchestrate(root, ["wave", "show", "--wave", "wave-1"]);
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    const shown = (run.payload.nodes as Array<Record<string, unknown>>)[0];
    expect(shown).toHaveProperty("test_kind", nodeKind);
    expect(Object.entries(shown?.requirement_test_kinds ?? {})).toEqual(Object.entries(kinds));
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
