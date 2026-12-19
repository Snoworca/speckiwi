import { describe, expect, it } from "vitest";
import { computeResumeState, type GitFacts } from "../../../src/core/orchestrator/resume.js";
import { parseWavesJournal } from "../../../src/core/orchestrator/waves-journal.js";
import { emptyDriftInputs, emptyGitFacts, minimalCard } from "./resume-fixtures.js";
import { journalRoot, result, waveVerify, type Json } from "./waves-fixtures.js";

// @req FR-NODE-363 AC-4 AC-5 — the kernel reads the facts a bundle names as unanswered as unknown: a lane
// whose class would rest on "not merged" stops as divergent instead of being dispatched or settled.

const V20 = { schema_version: "2.0.0", engine: "kiwi-orchestrator", writer: "speckiwi-orchestrate/test" } as const;

async function stateOf(lines: Json[], facts: Partial<GitFacts>) {
  const view = await parseWavesJournal(await journalRoot(lines), { runId: "run-a", engine: "kiwi-orchestrator" });
  return computeResumeState(view, minimalCard(), emptyGitFacts(facts), emptyDriftInputs());
}

const DISPATCHED: Json[] = [waveVerify(), result("dispatch-lane", { ...V20, stage: 1, lane: "lane-1" })];
const QUARANTINED: Json[] = [...DISPATCHED, result("collect-lane", { ...V20, stage: 1, lane: "lane-1", lane_disposition: { kind: "quarantined", reason: "left the run" } })];

describe("FR-NODE-363 AC-4 AC-5 — unanswered facts in the bundle", () => {
  it("dispatches an un-landed lane again when every fact was answered, and stops it when one was not", async () => {
    const answered = await stateOf(DISPATCHED, {});
    expect(answered.classification[0]?.klass).toBe("not-dispatched");
    expect(answered.nextAction?.verb).toBe("dispatch-lane");

    const unknown = await stateOf(DISPATCHED, { unanswered: ["integration-commits"] });
    expect(unknown.classification[0]).toMatchObject({ klass: "divergent", nextVerb: null, evidence: { reason: "git-unanswered", facts: ["integration-commits"] } });
    expect(unknown.nextAction?.verb).not.toBe("dispatch-lane");
    expect(unknown.blocking).toBe("ledger-reconciliation-divergent");
  });

  it("settles a quarantined lane when every fact was answered, and stops it when one was not", async () => {
    expect((await stateOf(QUARANTINED, {})).classification[0]?.klass).toBe("lane-quarantined");
    const unknown = await stateOf(QUARANTINED, { unanswered: ["lane-branches", "worktrees"] });
    expect(unknown.classification[0]).toMatchObject({ klass: "divergent", evidence: { reason: "git-unanswered", facts: ["lane-branches", "worktrees"] } });
  });

  it("still reads a landing that an answered fact proves", async () => {
    const landed = await stateOf([...DISPATCHED, result("integrate-lane", { ...V20, stage: 1, lane: "lane-1" })], {
      integrationCommits: [{ commit: "aaaa111", trailers: { "Orch-Run": "run-a", "Orch-Wave": "1", "Orch-Stage": "1", "Orch-Lane": "lane-1" } }],
      unanswered: ["worktrees"]
    });
    expect(landed.classification[0]?.klass).toBe("lane-landed");
  });
});
