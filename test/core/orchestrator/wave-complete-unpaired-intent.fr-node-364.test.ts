import { describe, expect, it } from "vitest";
import { computeResumeState } from "../../../src/core/orchestrator/resume.js";
import { parseWavesJournal } from "../../../src/core/orchestrator/waves-journal.js";
import { validateWavesJournal } from "../../../src/core/orchestrator/waves-validate.js";
import { emptyDriftInputs, emptyGitFacts, minimalCard } from "./resume-fixtures.js";
import { complete, intent, journalRoot, result, waveVerify, type Json } from "./waves-fixtures.js";

// FR-NODE-364 — a wave cannot complete over an unpaired intent of that wave (GitHub issue 90). A verb
// that records rounds wrote its intent and then only round records, which never close it, so resume
// redid a completed wave while validate saw nothing wrong.

const V14 = { schema_version: "1.4.0", engine: "kiwi-orchestrator", writer: "speckiwi-orchestrate/2.4.1" } as const;
const CODE = "wave-complete-with-open-intent";

async function view(lines: Json[]) {
  return parseWavesJournal(await journalRoot(lines), { runId: "run-a", engine: "kiwi-orchestrator" });
}

/** The journal as `orchestrate journal append` and `orchestrate validate` judge it: its newest line is the one being written. */
async function diagnostics(lines: Json[]) {
  return validateWavesJournal(await view(lines)).filter((item) => item.code === CODE);
}

/** The journal as `orchestrate resume` reads it: every line is already written. */
async function readDiagnostics(lines: Json[]) {
  return validateWavesJournal(await view(lines), { readOnly: true }).filter((item) => item.code === CODE);
}

const ROUND = { ...waveVerify(V14), verb: "post-merge-verify", event: "result", round: 1 };

describe("FR-NODE-364 AC-1 — a newest wave complete over an open intent of that wave is an error naming the key", () => {
  it("FR-NODE-364 AC-1: a post-merge-verify intent closed only by round records refuses the complete", async () => {
    const found = await diagnostics([intent("post-merge-verify", { stage: 2 }), ROUND, complete(V14)]);
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("error");
    expect(found[0]?.message).toContain("post-merge-verify|wave-1|2|");
  });

  it("FR-NODE-364 AC-1: every open key of the wave is named, lane verbs included", async () => {
    const found = await diagnostics([intent("post-merge-verify", { stage: 2 }), intent("dispatch-lane", { stage: 1, lane: "lane-1" }), complete(V14)]);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("post-merge-verify|wave-1|2|");
    expect(found[0]?.message).toContain("dispatch-lane|wave-1|1|lane-1");
  });
});

describe("FR-NODE-364 AC-2 — the same state in history is a warning", () => {
  it("FR-NODE-364 AC-2: a later line turns the diagnostic into a warning", async () => {
    const found = await diagnostics([intent("post-merge-verify", { stage: 2 }), complete(V14), waveVerify({ ...V14, wave: "wave-2", order: 2, target: "wave-2" })]);
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("warning");
  });

  it("FR-NODE-364 AC-3: read to resume, a journal ending in that complete is only warned about", async () => {
    const found = await readDiagnostics([intent("post-merge-verify", { stage: 2 }), ROUND, complete(V14)]);
    expect(found.map((item) => item.severity)).toEqual(["warning"]);
  });
});

describe("FR-NODE-364 AC-3 — what was accepted before is still accepted", () => {
  it("FR-NODE-364 AC-3: a closed verb lets the wave complete", async () => {
    expect(await diagnostics([intent("post-merge-verify", { stage: 2 }), ROUND, result("post-merge-verify", { stage: 2 }), complete(V14)])).toEqual([]);
  });

  it("FR-NODE-364 AC-3: a complete that is itself the verb's result closes that verb, as resume reads it", async () => {
    const lines = [intent("promote-requirements", { stage: 2 }), complete({ ...V14, verb: "promote-requirements", event: "result", stage: 2 })];
    expect(await diagnostics(lines)).toEqual([]);
    const state = computeResumeState(await view(lines), minimalCard(), emptyGitFacts(), emptyDriftInputs());
    expect(state.nextAction.interrupted).not.toBe(true);
  });

  it("FR-NODE-364 AC-3: an open intent of another wave does not stop this wave", async () => {
    expect(await diagnostics([intent("dispatch-lane", { wave: "wave-2", stage: 1, lane: "lane-1" }), complete(V14)])).toEqual([]);
  });

  it("FR-NODE-364 AC-3: an intent written after the complete is not this complete's business", async () => {
    expect(await diagnostics([complete(V14), intent("post-merge-verify", { stage: 2 })])).toEqual([]);
  });

  it("FR-NODE-364 AC-3: a round record still does not close the verb for resume (FR-NODE-168 AC-7)", async () => {
    const state = computeResumeState(await view([intent("post-merge-verify", { stage: 2 }), ROUND]), minimalCard(), emptyGitFacts(), emptyDriftInputs());
    expect(state.nextAction.interrupted).toBe(true);
    expect(state.nextAction.verb).toBe("post-merge-verify");
  });
});
