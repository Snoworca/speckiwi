import { describe, expect, it } from "vitest";
import { checkWorkGraph, type CheckRecord, type WaveCheckReport } from "../../../src/core/orchestrator/wave-check.js";
import { parseWorkGraph } from "../../../src/core/orchestrator/wave-declaration.js";
import { proposalRequirementsOf, proposeWaves, readExpectedFiles, type ProposalRecord } from "../../../src/core/orchestrator/wave-propose.js";

// FR-NODE-244 AC-9, FR-NODE-246 AC-4 AC-15, FR-NODE-247 AC-14 — a work graph whose scope is some ACs
// of its requirements: the parse, the partition check and the draft. A graph without scope.acs keeps
// what it had; the existing FR-NODE-244/246/247 suites pin that, and the last case here shows a scope
// listing every live AC checks exactly like the same scope without the list.

type Json = Record<string, unknown>;

function node(wave: string, acs: string[]): Json {
  return { wave, title: `node ${wave}`, purpose: "why", acs, done_when: [], files: [`src/${wave}.ts`] };
}

function graph(scope: Json, nodes: Json[] = [node("wave-1", ["FR-A-001 AC-1"])]): Json {
  return { schema_version: "2.0.0", run_id: "run-a", title: "g", scope, nodes, edges: [] };
}

function record(id: string, acIds: string[], extra: Partial<CheckRecord> = {}): CheckRecord {
  return {
    id,
    target: "5.3.0",
    status: "planned",
    stability: "evolving",
    acceptanceCriteria: acIds.map((acId, index) => ({ id: acId, text: "t", checked: false, line: index + 1 })),
    traceLinks: [],
    ...extra
  };
}

const RECORDS = [record("FR-A-001", ["AC-1", "AC-2"]), record("FR-A-002", ["AC-1"])];

function check(value: unknown, records: CheckRecord[] = RECORDS): WaveCheckReport {
  return checkWorkGraph({ graph: value, records, journal: null });
}

function codes(report: WaveCheckReport): string[] {
  return report.diagnostics.map((item) => item.code);
}

describe("FR-NODE-244 AC-9 — scope.acs in the parse", () => {
  // @req FR-NODE-244 AC-9
  it("accepts acs beside requirements and keeps them in the parsed scope", () => {
    const parsed = parseWorkGraph(graph({ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1"] }));
    expect(parsed.ok && parsed.graph.scope).toEqual({ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1"] });
  });

  // @req FR-NODE-244 AC-9
  it("leaves a scope without acs as it was", () => {
    const parsed = parseWorkGraph(graph({ requirements: ["FR-A-001"] }));
    expect(parsed.ok && parsed.graph.scope).toEqual({ requirements: ["FR-A-001"] });
    expect(parsed.ok && "acs" in parsed.graph.scope).toBe(false);
    const target = parseWorkGraph(graph({ target: "5.3.0" }));
    expect(target.ok && target.graph.scope).toEqual({ target: "5.3.0" });
  });

  // @req FR-NODE-244 AC-9
  it("refuses acs beside target, a malformed, repeated or empty list, and a requirement set unlike scope.requirements", () => {
    const cases: [Json, RegExp][] = [
      [{ target: "5.3.0", acs: ["FR-A-001 AC-1"] }, /scope/],
      [{ requirements: ["FR-A-001"], acs: ["FR-A-001/AC-1"] }, /scope\.acs item "FR-A-001\/AC-1"/],
      [{ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1", "FR-A-001 AC-1"] }, /scope\.acs lists FR-A-001 AC-1 twice/],
      [{ requirements: ["FR-A-001"], acs: [] }, /scope\.acs must be a non-empty list/],
      [{ requirements: ["FR-A-001"], acs: "FR-A-001 AC-1" }, /scope\.acs must be a non-empty list/],
      [{ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1", "FR-A-002 AC-1"] }, /scope\.acs names FR-A-002, which scope\.requirements does not list/],
      [{ requirements: ["FR-A-001", "FR-A-002"], acs: ["FR-A-001 AC-1"] }, /scope\.requirements lists FR-A-002, which has no entry in scope\.acs/]
    ];
    for (const [scope, message] of cases) {
      const parsed = parseWorkGraph(graph(scope));
      expect({ scope, ok: parsed.ok }).toEqual({ scope, ok: false });
      if (!parsed.ok) expect(parsed.message).toMatch(message);
    }
  });
});

describe("FR-NODE-246 AC-4 AC-15 — the partition of an AC scope", () => {
  // @req FR-NODE-246 AC-4
  it("asks only the listed ACs to be placed, and flags a node AC the list leaves out", () => {
    const scope = { requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1"] };
    const clean = check(graph(scope));
    expect(clean.diagnostics).toEqual([]);
    expect(clean.ok).toBe(true);
    // Without the list, the same graph leaves FR-A-001 AC-2 unassigned.
    expect(codes(check(graph({ requirements: ["FR-A-001"] })))).toEqual(["ac-unassigned"]);
    const outside = check(graph(scope, [node("wave-1", ["FR-A-001 AC-1", "FR-A-001 AC-2"])]));
    expect(outside.diagnostics.map((item) => [item.code, item.message])).toEqual([["ac-out-of-scope", "wave-1 lists FR-A-001 AC-2, which is outside the graph's scope"]]);
    const unplaced = check(graph({ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1", "FR-A-001 AC-2"] }));
    expect(unplaced.diagnostics.map((item) => [item.code, item.message])).toEqual([["ac-unassigned", "FR-A-001 AC-2 is in the scope but in no node"]]);
  });

  // @req FR-NODE-246 AC-15
  it("reports a listed entry that names no live AC instead of dropping it from the partition", () => {
    const expired = record("FR-A-001", ["AC-1"], { expiredAcceptanceCriteria: [{ id: "AC-2", text: "t", checked: false, line: 2, expiredOn: "2026-12-01", successor: "FR-A-009" }] });
    const cases: [Json, CheckRecord[], string, string][] = [
      [{ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1", "FR-A-001 AC-9"] }, RECORDS, "ac-missing", "the graph's scope lists FR-A-001 AC-9, which FR-A-001 does not have"],
      [{ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1", "FR-A-001 AC-2"] }, [expired], "ac-expired", "the graph's scope lists FR-A-001 AC-2, which is expired; its successor is FR-A-009"],
      [{ requirements: ["FR-A-001", "FR-A-003"], acs: ["FR-A-001 AC-1", "FR-A-003 AC-1"] }, [...RECORDS, record("FR-A-003", ["AC-1"], { status: "discarded" })], "requirement-discarded", "the graph's scope lists FR-A-003 AC-1, but FR-A-003 is discarded"],
      [{ requirements: ["FR-A-001", "FR-A-008"], acs: ["FR-A-001 AC-1", "FR-A-008 AC-1"] }, RECORDS, "requirement-missing", "the graph's scope lists FR-A-008 AC-1, but FR-A-008 does not exist"]
    ];
    for (const [scope, records, code, message] of cases) {
      const report = check(graph(scope), records);
      expect(report.ok).toBe(false);
      expect(report.diagnostics.filter((item) => item.code === code).map((item) => item.message)).toContain(message);
    }
    // The entry is reported once, under its WG-02 code, not again as an unplaced AC.
    expect(codes(check(graph({ requirements: ["FR-A-001"], acs: ["FR-A-001 AC-1", "FR-A-001 AC-9"] })))).toEqual(["ac-missing"]);
  });

  // @req FR-NODE-246 AC-15
  it("checks a scope listing every live AC exactly like the same scope without the list", () => {
    const nodes = [node("wave-1", ["FR-A-001 AC-1", "FR-A-001 AC-2"]), node("wave-2", ["FR-A-002 AC-1", "FR-A-001 AC-2"])];
    const plain = check(graph({ requirements: ["FR-A-001", "FR-A-002"] }, nodes));
    const listed = check(graph({ requirements: ["FR-A-001", "FR-A-002"], acs: ["FR-A-001 AC-1", "FR-A-001 AC-2", "FR-A-002 AC-1"] }, nodes));
    expect(plain.diagnostics.length).toBeGreaterThan(0);
    expect({ ok: listed.ok, diagnostics: listed.diagnostics, stages: listed.stages }).toEqual({ ok: plain.ok, diagnostics: plain.diagnostics, stages: plain.stages });
  });
});

describe("FR-NODE-247 AC-14 — a draft from some ACs", () => {
  const records: ProposalRecord[] = [
    { id: "FR-X-1", title: "one", target: "5.3.0", status: "planned", acceptanceCriteria: ["AC-1", "AC-2", "AC-3"].map((id, line) => ({ id, text: id, checked: false, line })), traceLinks: [] },
    { id: "FR-X-2", title: "two", target: "5.3.0", status: "planned", acceptanceCriteria: [{ id: "AC-1", text: "a", checked: false, line: 1 }], traceLinks: [] },
    { id: "FR-X-4", title: "four", target: "5.3.0", status: "discarded", acceptanceCriteria: [{ id: "AC-1", text: "a", checked: false, line: 1 }], traceLinks: [] }
  ];

  // @req FR-NODE-247 AC-14
  it("restricts each named requirement to its listed ACs and carries requirements and acs in the draft scope", () => {
    const scope = { requirements: ["FR-X-2", "FR-X-1"], acs: ["FR-X-2 AC-1", "FR-X-1 AC-3", "FR-X-1 AC-1"] };
    const selection = proposalRequirementsOf(records, scope);
    expect(selection.ok && selection.requirements.map((entry) => [entry.id, entry.acs])).toEqual([["FR-X-1", ["AC-1", "AC-3"]], ["FR-X-2", ["AC-1"]]]);
    const files = readExpectedFiles({});
    if (!files.ok || !selection.ok) throw new Error("fixture");
    const proposal = proposeWaves({ runId: "r", scope, requirements: selection.requirements, expectedFiles: files.files, trackedPaths: [] });
    if (!proposal.ok) throw new Error(proposal.code);
    expect(proposal.graph.scope).toEqual({ requirements: ["FR-X-1", "FR-X-2"], acs: ["FR-X-1 AC-1", "FR-X-1 AC-3", "FR-X-2 AC-1"] });
    expect(proposal.graph.nodes.flatMap((entry) => entry.acs).sort()).toEqual(["FR-X-1 AC-1", "FR-X-1 AC-3", "FR-X-2 AC-1"]);
    expect(parseWorkGraph(proposal.graph).ok).toBe(true);
  });

  // @req FR-NODE-247 AC-14
  it("counts only the listed ACs against the caps", () => {
    const many: ProposalRecord[] = ["FR-Y-1", "FR-Y-2"].map((id) => ({
      id,
      title: id,
      target: "5.3.0",
      status: "planned",
      acceptanceCriteria: Array.from({ length: 20 }, (_unused, index) => ({ id: `AC-${index + 1}`, text: "t", checked: false, line: index + 1 })),
      traceLinks: id === "FR-Y-2" ? [{ type: "Requirement", reference: "FR-Y-1", relation: "depends_on", notes: "", line: 1 }] : []
    })) as ProposalRecord[];
    const files = readExpectedFiles({});
    if (!files.ok) throw new Error("fixture");
    const nodesOf = (scope: { requirements: string[]; acs?: string[] }): number => {
      const selection = proposalRequirementsOf(many, scope);
      if (!selection.ok) throw new Error("selection");
      const proposal = proposeWaves({ runId: "r", scope, requirements: selection.requirements, expectedFiles: files.files, trackedPaths: [], caps: { acs: 25 } });
      if (!proposal.ok) throw new Error(proposal.code);
      return proposal.graph.nodes.length;
    };
    expect(nodesOf({ requirements: ["FR-Y-1", "FR-Y-2"] })).toBe(2);
    expect(nodesOf({ requirements: ["FR-Y-1", "FR-Y-2"], acs: ["FR-Y-1 AC-1", "FR-Y-1 AC-2", "FR-Y-2 AC-1"] })).toBe(1);
  });

  // @req FR-NODE-247 AC-14
  it("refuses an entry naming no requirement, a discarded one, or an AC that is not live, naming each entry", () => {
    const refused = proposalRequirementsOf(records, {
      requirements: ["FR-X-1", "FR-X-4", "FR-NOPE-1"],
      acs: ["FR-X-1 AC-9", "FR-X-4 AC-1", "FR-NOPE-1 AC-2", "FR-NOPE-1 AC-1"]
    });
    expect(refused).toEqual({
      ok: false,
      code: "invalid-requirement-id",
      violations: [
        { id: "FR-NOPE-1 AC-1", reason: "not-a-requirement" },
        { id: "FR-NOPE-1 AC-2", reason: "not-a-requirement" },
        { id: "FR-X-4 AC-1", reason: "discarded" },
        { id: "FR-X-1 AC-9", reason: "not-a-live-ac" }
      ]
    });
  });
});
