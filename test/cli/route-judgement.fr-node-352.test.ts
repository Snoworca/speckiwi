import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { GATE_IDS } from "../../src/core/orchestrator/auto-gate.js";
import { WAVES_EVENT_FIELDS } from "../../src/core/orchestrator/journal-schema.js";
import { parseWavesJournal } from "../../src/core/orchestrator/waves-journal.js";
import { validateWavesJournal } from "../../src/core/orchestrator/waves-validate.js";
import { computeRoute } from "../../src/core/orchestrator/route.js";
import { freezeRoute, serializeRouteLock, type RouteGateRecord } from "../../src/core/orchestrator/route-lock.js";
import { parseRouteProbe } from "../../src/core/orchestrator/route-probe.js";
import { probeDocument } from "../support/route-probe-document.js";
import { intent, journalRoot, result, type Json } from "../core/orchestrator/waves-fixtures.js";

// @req FR-NODE-352 — the model judges a run step, req or orch; route freeze records the judgement and
// refuses one the floor or the frozen rung forbids; a req run resumes from its journal alone.

const LOCK = "routing/route.lock.json";

/** No predicate fires: R-STEP, recommended. */
const stepProbe = (): unknown => probeDocument();
/** D1 alone fires: R-ORCH. */
const orchProbe = (): unknown => probeDocument({ S12: { declared_existing_req_edit: true } });

interface Judgement {
  tier?: unknown;
  reasons?: unknown;
  decided_by?: unknown;
  irreversible?: unknown;
}

function gate(judgement?: Judgement): unknown {
  return {
    schema_version: "1.0.0",
    run_id: "run-a",
    probe_path: "routing/probe.json",
    probe_digest: "sha256:0",
    decided_at: "2026-12-08T09:00:00.000Z",
    gates: [{ gate_id: "route-proposal", severity: "business-decision", selected: "proposed", decided_by: "committee", resolution: { rule: "majority", committee_size: 3 } }],
    ...(judgement === undefined ? {} : { judgement })
  };
}

async function seed(probe: unknown, gateRecord: unknown): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-route-judgement-"));
  await mkdir(path.join(root, "routing"), { recursive: true });
  await writeFile(path.join(root, "routing", "probe.json"), `${JSON.stringify(probe, null, 2)}\n`, "utf8");
  await writeFile(path.join(root, "routing", "route-gate.json"), `${JSON.stringify(gateRecord, null, 2)}\n`, "utf8");
  return root;
}

async function run(root: string, argv: string[]): Promise<{ exit: number; payload: Record<string, unknown> }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(["--root", root, "orchestrate", ...argv, "--json"], pipes);
  return { exit, payload: JSON.parse(pipes.stdout.read()?.toString() ?? "{}") as Record<string, unknown> };
}

async function frozenLock(root: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path.join(root, LOCK), "utf8")) as Record<string, unknown>;
}

describe("FR-NODE-352 AC-1 — the judgement is written into the lock", () => {
  it("FR-NODE-352 AC-1: a step judgement on R-STEP is recorded with its reasons, its decider and an empty floor", async () => {
    const root = await seed(stepProbe(), gate({ tier: "step", reasons: ["one new small feature"], decided_by: "model" }));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect((await frozenLock(root)).judgement).toEqual({ tier: "step", reasons: ["one new small feature"], decided_by: "model", floor_codes: [] });
  });

  it("FR-NODE-352 AC-1: a req judgement on R-ORCH chosen by the user is recorded", async () => {
    const root = await seed(orchProbe(), gate({ tier: "req", reasons: ["one AC added to one requirement"], decided_by: "user" }));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect((await frozenLock(root)).judgement).toEqual({ tier: "req", reasons: ["one AC added to one requirement"], decided_by: "user", floor_codes: [] });
  });

  it("FR-NODE-352 AC-1: a gate record without a judgement writes a lock with no judgement field", async () => {
    const root = await seed(orchProbe(), gate());

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(Object.keys(await frozenLock(root))).not.toContain("judgement");
    // Byte for byte the lock the freeze wrote before judgements existed: the same classifier and gate
    // record, frozen by the library with nothing added.
    const probe = parseRouteProbe(orchProbe());
    const expected = serializeRouteLock(freezeRoute(probe, computeRoute(probe, { auto: false }), gate() as RouteGateRecord));
    expect(await readFile(path.join(root, LOCK), "utf8")).toBe(expected);
  });
});

describe("FR-NODE-352 AC-2 — the floor is computed by the tool", () => {
  it("FR-NODE-352 AC-2: an outside path, a blocked requirement and declared irreversible work give D2, S10 and irreversible in that order", async () => {
    const probe = probeDocument({
      S5: { files: 4, modules: 1, external_paths: ["../other-repo/file.ts"] },
      S10: { blocked_stability: ["FR-NODE-001"] }
    });
    const root = await seed(probe, gate({ tier: "orch", reasons: ["data migration"], decided_by: "model", irreversible: true }));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect((await frozenLock(root)).judgement).toMatchObject({ tier: "orch", floor_codes: ["D2", "S10", "irreversible"] });
  });

  it("FR-NODE-352 AC-2: each floor alone gives only its own code", async () => {
    const blocked = await seed(probeDocument({ S12: { declared_existing_req_edit: true }, S10: { blocked_stability: ["FR-NODE-001"] } }), gate({ tier: "orch", reasons: ["r"], decided_by: "model" }));
    expect((await run(blocked, ["route", "freeze"])).exit).toBe(0);
    expect((await frozenLock(blocked)).judgement).toMatchObject({ floor_codes: ["S10"] });

    const irreversible = await seed(orchProbe(), gate({ tier: "orch", reasons: ["r"], decided_by: "model", irreversible: true }));
    expect((await run(irreversible, ["route", "freeze"])).exit).toBe(0);
    expect((await frozenLock(irreversible)).judgement).toMatchObject({ floor_codes: ["irreversible"] });
  });
});

describe("FR-NODE-352 AC-3 — a judgement the floor or the rung forbids is refused", () => {
  it("FR-NODE-352 AC-3: the gate joins the closed vocabulary", () => {
    expect(GATE_IDS).toContain("route-judgement-refused");
  });

  it.each([
    ["an outside path", probeDocument({ S5: { files: 4, modules: 1, external_paths: ["../other-repo/file.ts"] } }), {}, "D2"],
    ["a blocked requirement", probeDocument({ S12: { declared_existing_req_edit: true }, S10: { blocked_stability: ["FR-NODE-001"] } }), {}, "S10"],
    ["declared irreversible work", orchProbe(), { irreversible: true }, "irreversible"]
  ] as const)("FR-NODE-352 AC-3: req on %s is refused, names the floor and the orch remedy, and writes no lock", async (_name, probe, extra, code) => {
    for (const flags of [[], ["--dry-run"]]) {
      const root = await seed(probe, gate({ tier: "req", reasons: ["looks small"], decided_by: "model", ...extra }));

      const answer = await run(root, ["route", "freeze", ...flags]);

      expect(answer.exit).not.toBe(0);
      const text = JSON.stringify(answer.payload);
      expect(text).toContain("route-judgement-refused");
      expect(text).toContain(code);
      expect(text).toMatch(/orch/);
      expect(existsSync(path.join(root, LOCK))).toBe(false);
    }
  });

  it.each([
    ["step on R-ORCH", orchProbe(), { tier: "step", reasons: ["r"], decided_by: "model" }, "judgement-rung-mismatch"],
    ["orch on R-STEP", stepProbe(), { tier: "orch", reasons: ["r"], decided_by: "model" }, "judgement-rung-mismatch"],
    ["req on R-STEP", stepProbe(), { tier: "req", reasons: ["r"], decided_by: "model" }, "judgement-rung-mismatch"],
    ["an unknown tier", orchProbe(), { tier: "fast", reasons: ["r"], decided_by: "model" }, "judgement-malformed"],
    ["no reasons", orchProbe(), { tier: "orch", reasons: [], decided_by: "model" }, "judgement-malformed"],
    ["a reason that is not a string", orchProbe(), { tier: "orch", reasons: [1], decided_by: "model" }, "judgement-malformed"],
    ["an unknown decider", orchProbe(), { tier: "orch", reasons: ["r"], decided_by: "committee" }, "judgement-malformed"],
    ["a non-boolean irreversible", orchProbe(), { tier: "orch", reasons: ["r"], decided_by: "model", irreversible: "yes" }, "judgement-malformed"]
  ] as const)("FR-NODE-352 AC-3: %s is refused as %s and writes no lock", async (_name, probe, judgement, code) => {
    const root = await seed(probe, gate(judgement));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit).not.toBe(0);
    const violations = (answer.payload.violations ?? []) as Array<{ code: string; remedy: string }>;
    expect(answer.payload.gate, JSON.stringify(answer.payload)).toBe("route-judgement-refused");
    expect(violations.map((entry) => entry.code)).toEqual([code]);
    expect(violations[0]?.remedy).toBeTruthy();
    expect(existsSync(path.join(root, LOCK))).toBe(false);
  });
});

describe("FR-NODE-352 AC-4 — the journal carries the judged tier", () => {
  async function validate(tier: unknown): Promise<Array<{ code: string; severity: string; message: string }>> {
    const root = await journalRoot([intent("freeze-route", { wave: "all", order: 0, target: "all" }), result("freeze-route", { wave: "all", order: 0, target: "all", tier })]);
    return validateWavesJournal(await parseWavesJournal(root, { runId: "run-a", engine: "kiwi-orchestrator" }));
  }

  it("FR-NODE-352 AC-4: tier is a declared optional field", () => {
    expect(WAVES_EVENT_FIELDS.optional).toContain("tier");
  });

  it.each(["step", "req", "orch"])("FR-NODE-352 AC-4: tier %s on a freeze-route result is accepted", async (tier) => {
    expect((await validate(tier)).filter((entry) => /tier/.test(entry.message))).toEqual([]);
  });

  it.each(["fast", 3, null])("FR-NODE-352 AC-4: tier %j is reported as an error", async (tier) => {
    const found = (await validate(tier)).filter((entry) => entry.code === "route-tier-invalid" && entry.severity === "error");
    expect(found.length, JSON.stringify(await validate(tier))).toBe(1);
  });

  it("FR-NODE-352 AC-4: a tier on a line other than a freeze-route result is reported", async () => {
    const root = await journalRoot([intent("dispatch-route", { wave: "all", order: 0, target: "all", tier: "req" })]);
    const found = validateWavesJournal(await parseWavesJournal(root, { runId: "run-a", engine: "kiwi-orchestrator" })).filter((entry) => entry.code === "route-tier-invalid");
    expect(found.map((entry) => entry.severity)).toEqual(["error"]);
  });

  it("FR-NODE-352 AC-4: a bad tier in history is a warning, so it never blocks the run", async () => {
    const scope = { wave: "all", order: 0, target: "all" };
    const root = await journalRoot([intent("freeze-route", scope), result("freeze-route", { ...scope, tier: "fast" }), intent("dispatch-route", scope)]);
    const found = validateWavesJournal(await parseWavesJournal(root, { runId: "run-a", engine: "kiwi-orchestrator" })).filter((entry) => entry.code === "route-tier-invalid");
    expect(found.map((entry) => entry.severity)).toEqual(["warning"]);
  });
});

describe("FR-NODE-352 AC-5 — a req run resumes from its journal without a card", () => {
  const scope = { wave: "all", order: 0, target: "all" };
  const frozen = (tier?: string): Json[] => [intent("freeze-route", scope), result("freeze-route", { ...scope, ...(tier === undefined ? {} : { tier }) })];
  const dispatched: Json = intent("dispatch-route", { ...scope, req_ids: ["FR-NODE-001", "FR-NODE-002"], pipeline_run_id: "prid-9" });
  const closed: Json = result("dispatch-route", {
    ...scope,
    status: "complete",
    outcome: "delegated-complete",
    req_ids: ["FR-NODE-001", "FR-NODE-002"],
    pipeline_run_id: "prid-9",
    terminal_review: { skill: "kiwi-review-fix-loop", base: "aaa", head: "bbb", verdict: "pass" }
  });

  async function resume(lines: Json[]): Promise<{ exit: number; payload: Record<string, unknown> }> {
    const { root } = await journalRoot(lines);
    return run(root, ["resume", "--run-id", "run-a"]);
  }

  it("FR-NODE-352 AC-5: a req run that has not dispatched answers dispatch-route with resume false", async () => {
    const answer = await resume(frozen("req"));

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(answer.payload).toMatchObject({ tier: "req", next_action: { verb: "dispatch-route", args: { resume: false } } });
  });

  it("FR-NODE-352 AC-5: a req run whose dispatch is open answers dispatch-route with its requirements, its pipeline run and resume true", async () => {
    const answer = await resume([...frozen("req"), dispatched]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(answer.payload).toMatchObject({
      tier: "req",
      next_action: { verb: "dispatch-route", args: { req_ids: ["FR-NODE-001", "FR-NODE-002"], pipeline_run_id: "prid-9", resume: true } }
    });
  });

  it("FR-NODE-352 AC-5: a req run whose dispatch has a result answers complete with no next action", async () => {
    const answer = await resume([...frozen("req"), dispatched, closed]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(answer.payload).toMatchObject({ tier: "req", complete: true, next_action: null });
  });

  const failed: Json = result("dispatch-route", { ...scope, status: "failed", outcome: "child-pipeline-needs-user-or-failed", req_ids: ["FR-NODE-001", "FR-NODE-002"], pipeline_run_id: "prid-9" });

  it("FR-NODE-352 AC-5: a req run whose dispatch failed is not complete and answers escalate-route", async () => {
    const answer = await resume([...frozen("req"), dispatched, failed]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(answer.payload).toMatchObject({ tier: "req", complete: false, next_action: { verb: "escalate-route" } });
  });

  it("FR-NODE-352 AC-5: a dispatch opened again after a failure is continued, not reported complete", async () => {
    const retried: Json = intent("dispatch-route", { ...scope, req_ids: ["FR-NODE-001"], pipeline_run_id: "prid-10" });

    const answer = await resume([...frozen("req"), dispatched, failed, retried]);

    expect(answer.payload).toMatchObject({ tier: "req", complete: false, next_action: { verb: "dispatch-route", args: { req_ids: ["FR-NODE-001"], pipeline_run_id: "prid-10", resume: true } } });
  });

  it("FR-NODE-352 AC-5: only the lines after the latest freeze-route result count", async () => {
    const answer = await resume([...frozen("orch"), dispatched, closed, ...frozen("req")]);

    expect(answer.payload).toMatchObject({ tier: "req", complete: false, next_action: { verb: "dispatch-route", args: { resume: false } } });
  });

  it("FR-NODE-352 AC-5: a req run that escalated is refused like an orch run until its card is written", async () => {
    const answer = await resume([...frozen("req"), dispatched, failed, intent("escalate-route", scope), result("escalate-route", scope)]);

    expect(answer.exit).not.toBe(0);
    expect(JSON.stringify(answer.payload)).toContain("resume-card-missing-or-invalid");
  });

  it.each([
    ["status complete with another outcome", { status: "complete", outcome: "something-else" }],
    ["delegated-complete with another status", { status: "failed", outcome: "delegated-complete" }]
  ] as const)("FR-NODE-352 AC-5: a dispatch result with %s is not complete", async (_name, fields) => {
    const answer = await resume([...frozen("req"), dispatched, result("dispatch-route", { ...scope, ...fields })]);

    expect(answer.payload).toMatchObject({ tier: "req", complete: false, next_action: { verb: "escalate-route" } });
  });

  it("FR-NODE-352 AC-5: an escalate-route intent alone already ends the req answer", async () => {
    const answer = await resume([...frozen("req"), dispatched, intent("escalate-route", scope)]);

    expect(answer.exit).not.toBe(0);
    expect(JSON.stringify(answer.payload)).toContain("resume-card-missing-or-invalid");
  });

  it("FR-NODE-352 AC-5: an aborted req run is refused, not sent back to dispatch", async () => {
    const aborted = [intent("abort-run", { ...scope, abort_gate: "human-takeover", takeover: { completed: ["freeze-route"], remaining: ["dispatch-route"] } }), result("abort-run", { ...scope, abort_gate: "human-takeover", takeover: { completed: ["freeze-route"], remaining: ["dispatch-route"] } })];

    const answer = await resume([...frozen("req"), dispatched, ...aborted]);

    expect(answer.exit, JSON.stringify(answer.payload)).not.toBe(0);
    expect(JSON.stringify(answer.payload)).toContain("resume-card-missing-or-invalid");
  });

  it.each([["orch", "orch"], ["absent", undefined]] as const)("FR-NODE-352 AC-5: a run without a card whose tier is %s is still refused", async (_name, tier) => {
    const answer = await resume(frozen(tier));

    expect(answer.exit).not.toBe(0);
    expect(JSON.stringify(answer.payload)).toContain("resume-card-missing-or-invalid");
  });
});
