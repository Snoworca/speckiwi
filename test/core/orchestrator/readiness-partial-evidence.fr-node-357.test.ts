import { describe, expect, it } from "vitest";
import {
  assertRequirementsReady,
  deriveCanonicalRequirementReadiness,
  parseRequirementSnapshot,
  RequirementNotReadyError,
  type NotReadyRequirement,
  type SpecRequirementRecord
} from "../../../src/core/orchestrator/readiness.js";
import { cliPayload, content, dependsOn, mcpPayload, record } from "./support/readiness-fixture.js";

// @req FR-NODE-357 — evidence recorded AC by AC on an unfinished requirement is the state an
// AC-scoped run leaves behind, not drift; the old `all` rule stopped --auto runs on it.

type Evidence = SpecRequirementRecord["verificationEvidence"];

const THREE_ACS = [
  { id: "AC-1", checked: true },
  { id: "AC-2", checked: false },
  { id: "AC-3", checked: false }
];
const row = (id: string, covers: string, reference = "test/example.test.ts"): Evidence[number] =>
  ({ id, type: "test", covers, reference });

function unfinished(status: "planned" | "in_progress", evidence: Evidence, id = "FR-A-002"): SpecRequirementRecord {
  return record({ id, status, acceptanceCriteria: THREE_ACS, verificationEvidence: evidence });
}

const dependent = () => record({ id: "FR-A-001", status: "planned", verificationEvidence: [], traceLinks: dependsOn("FR-A-002") });

function drift(records: readonly SpecRequirementRecord[], id: string, payload = mcpPayload): boolean | undefined {
  const snapshot = parseRequirementSnapshot(payload(content(records)));
  return deriveCanonicalRequirementReadiness(snapshot, snapshot.target, [id])[0]?.evidenceDrift;
}

function refusal(records: readonly SpecRequirementRecord[], ids: readonly string[]): NotReadyRequirement[] {
  const snapshot = parseRequirementSnapshot(mcpPayload(content(records)));
  try {
    assertRequirementsReady(snapshot, snapshot.target, ids);
  } catch (error) {
    if (error instanceof RequirementNotReadyError) return [...error.notReady];
    throw error;
  }
  return [];
}

describe("FR-NODE-357 AC-1 — partial per-AC evidence on an unfinished requirement is not drift", () => {
  for (const status of ["planned", "in_progress"] as const) {
    it(`a ${status} requirement whose rows cover some current ACs reports no drift`, () => {
      expect(drift([unfinished(status, [row("VE-1", "AC-1")])], "FR-A-002")).toBe(false);
      expect(drift([unfinished(status, [row("VE-1", "AC-1"), row("VE-2", "AC-2")])], "FR-A-002")).toBe(false);
      expect(drift([unfinished(status, [row("VE-1", "AC-1, AC-3")])], "FR-A-002", cliPayload)).toBe(false);
    });
  }

  it("a row without a reference, or naming an expired AC, is not drift either", () => {
    expect(drift([unfinished("in_progress", [row("VE-1", "AC-1", "")])], "FR-A-002")).toBe(false);
    // The snapshot carries expired criteria as `expiredAcceptanceCriteria`, as `speckiwi list --format=full` writes them.
    const expired = { ...unfinished("in_progress", [row("VE-1", "AC-4")]), expiredAcceptanceCriteria: [{ id: "AC-4" }] } as SpecRequirementRecord;
    expect(drift([expired], "FR-A-002")).toBe(false);
  });

  it("the dependent in the same set is not refused with evidence-drift", () => {
    const records = [dependent(), unfinished("in_progress", [row("VE-1", "AC-1")])];
    expect(refusal(records, ["FR-A-001", "FR-A-002"])).toEqual([]);
  });

  it("evidence covering all still reports no drift, as before", () => {
    expect(drift([unfinished("in_progress", [row("VE-1", "all")])], "FR-A-002")).toBe(false);
    expect(drift([unfinished("in_progress", [])], "FR-A-002")).toBe(false);
  });
});

describe("FR-NODE-357 AC-2 — every other drift condition stays", () => {
  it("a row naming an AC the requirement does not carry is drift", () => {
    expect(drift([unfinished("in_progress", [row("VE-1", "AC-1"), row("VE-2", "AC-9")])], "FR-A-002")).toBe(true);
  });

  it("a row carrying a legacy marker is drift", () => {
    expect(drift([unfinished("in_progress", [row("VE-1", "AC-1"), row("VE-2", "AC-2", "legacy")])], "FR-A-002")).toBe(true);
  });

  it("a row covering no acceptance criterion is drift", () => {
    expect(drift([unfinished("in_progress", [row("VE-1", "AC-1"), row("VE-2", "smoke")])], "FR-A-002")).toBe(true);
  });

  it("the dependent of a drifting requirement is still refused with evidence-drift", () => {
    const records = [dependent(), unfinished("in_progress", [row("VE-1", "AC-9")])];
    const refused = refusal(records, ["FR-A-001", "FR-A-002"]);
    const top = refused.find((entry) => entry.id === "FR-A-001");
    expect(top?.unsatisfiedDependencies?.map((entry) => entry.reason)).toEqual(["evidence-drift"]);
  });

  it("an implemented requirement without substantive evidence and a verified one with an uncovered AC are still drift", () => {
    expect(drift([record({ id: "FR-A-003", status: "implemented", verificationEvidence: [row("VE-1", "AC-1", "")] })], "FR-A-003")).toBe(true);
    const verified = record({
      id: "FR-A-004",
      status: "verified",
      acceptanceCriteria: [{ id: "AC-1", checked: true }, { id: "AC-2", checked: true }],
      verificationEvidence: [row("VE-1", "AC-1")]
    });
    expect(drift([verified], "FR-A-004")).toBe(true);
  });

  it("an unfinished dependency outside the set is still refused as outside-set-not-complete", () => {
    const records = [dependent(), unfinished("in_progress", [row("VE-1", "AC-1")])];
    const [top] = refusal(records, ["FR-A-001"]);
    expect(top?.unsatisfiedDependencies?.map((entry) => entry.reason)).toEqual(["outside-set-not-complete"]);
  });
});
