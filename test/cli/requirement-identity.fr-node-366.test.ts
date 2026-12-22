import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rename, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyRequirementIdCollisionRepair, diagnoseRequirementIdCollisions } from "../../src/core/mutation/repair-requirement-id.js";
import { resumeCardPath, type ResumeCard } from "../../src/core/orchestrator/resume-card.js";
import { parseWorkGraph } from "../../src/core/orchestrator/wave-declaration.js";
import { resolveProjectRoot } from "../../src/core/project-root.js";
import * as jsonl from "../../src/core/workflow/jsonl.js";
import { frozenBlock, minimalCard } from "../core/orchestrator/resume-fixtures.js";
import { liteSdsText, sdsPath, writeUnder } from "../core/orchestrator/sds-fixtures.js";
import { pinResumeRunRoot } from "./support/resume-run-root.js";
import { GRAPH, JOURNAL, RUN, bytesOf, firstLineFor, graphOf, node, orchestrate, scopeDocument, waveLine, workGraphWorkspace, type Line, type RequirementSpec, type Run } from "./wave-graph-fixtures.js";

// FR-NODE-366 — issue #86: two branches each added FR-ARCH-001; the repair kept ALPHA and renamed BETA
// to FR-ARCH-002. A run frozen for BETA still said FR-ARCH-001, and every check accepted it.

// Spied on, not replaced: an ES module namespace takes no spy without it.
vi.mock("../../src/core/workflow/jsonl.js", { spy: true });
vi.setConfig({ testTimeout: 60_000 });

const SCOPE = "docs/spec/10.product-architecture.srs.md";
const LOCK = "waves/lanes.lock.json";
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const acs = [{ n: 1 }];
const ALPHA: RequirementSpec = { id: "FR-ARCH-001", title: "Alpha", statement: "THE system SHALL alpha.", acs };
const BETA: RequirementSpec = { id: "FR-ARCH-002", title: "Beta", statement: "THE system SHALL beta.", acs };
const GAMMA: RequirementSpec = { id: "FR-ARCH-003", title: "Gamma", statement: "THE system SHALL gamma.", acs };
const identityOf = (spec: RequirementSpec) => ({ title: spec.title as string, statement: sha(spec.statement as string) });

type Identities = Record<string, { title: string; statement: string }>;
type Diagnostic = { code: string; severity: string; message: string; requirementId?: string; details: Record<string, unknown> };

/** Two nodes: wave-1 names the requirement under test, wave-2 names GAMMA and waits for wave-1. */
function graph(first: string, identities?: Identities, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return graphOf([node(1, [`${first} AC-1`], extra), node(2, ["FR-ARCH-003 AC-1"])], [{ from: "wave-1", to: "wave-2" }], {
    scope: { requirements: [first, "FR-ARCH-003"] },
    ...(identities === undefined ? {} : { requirement_identities: identities })
  });
}

const STALE: Identities = { "FR-ARCH-001": identityOf(BETA), "FR-ARCH-003": identityOf(GAMMA) };
const LINKED: Identities = { "FR-ARCH-002": identityOf(BETA), "FR-ARCH-003": identityOf(GAMMA) };

const found = (run: Run): Diagnostic[] => run.payload.diagnostics as Diagnostic[];
const codes = (run: Run): string[] => found(run).map((entry) => entry.code);

async function check(requirements: readonly RequirementSpec[], document: Record<string, unknown>, lines: readonly Line[] = [], argv: readonly string[] = []): Promise<Run> {
  const { root } = await workGraphWorkspace({ requirements, graph: document, lines });
  return orchestrate(root, ["wave", "check", "--waves", GRAPH, ...argv]);
}

describe("FR-NODE-366 AC-1 the graph's requirement_identities", () => {
  it("FR-NODE-366 AC-1 parses the recorded identities, and a graph without them as before", () => {
    const parsed = parseWorkGraph(graph("FR-ARCH-001", STALE));
    expect(parsed.ok && parsed.graph.requirementIdentities).toEqual(STALE);
    const plain = parseWorkGraph(graph("FR-ARCH-001"));
    expect(plain.ok && "requirementIdentities" in plain.graph).toBe(false);
  });

  it.each([
    ["a list", []],
    ["a key that is no requirement ID", { alpha: identityOf(ALPHA) }],
    ["an entry without a statement", { "FR-ARCH-001": { title: "Alpha" } }],
    ["an empty title", { "FR-ARCH-001": { title: "", statement: sha("x") } }],
    ["a statement that is no sha256", { "FR-ARCH-001": { title: "Alpha", statement: "THE system SHALL alpha." } }],
    ["an unknown key", { "FR-ARCH-001": { ...identityOf(ALPHA), status: "planned" } }]
  ])("FR-NODE-366 AC-1 refuses %s", (_title, identities) => {
    const parsed = parseWorkGraph({ ...graph("FR-ARCH-001"), requirement_identities: identities });
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.message).toContain("requirement_identities");
  });
});

describe("FR-NODE-366 AC-2 wave propose records what each ID names", () => {
  it("FR-NODE-366 AC-2 writes one identity per requirement of the draft, white space collapsed, and the draft passes wave check", async () => {
    const { root } = await workGraphWorkspace({
      requirements: [ALPHA, { ...BETA, statement: "THE system\n  SHALL beta." }],
      noJournal: true,
      files: { "expected.json": JSON.stringify({ "FR-ARCH-001": ["src/a.ts"], "FR-ARCH-002": ["src/b.ts"] }), "src/a.ts": "a", "src/b.ts": "b" }
    });
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "seed");
    const run = await orchestrate(root, ["wave", "propose", "--target", "v1.0.0", "--files", "expected.json", "--run-id", RUN]);
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    const draft = run.payload.graph as Record<string, unknown>;
    expect(draft.requirement_identities).toEqual({ "FR-ARCH-001": identityOf(ALPHA), "FR-ARCH-002": identityOf(BETA) });
    await writeUnder(root, GRAPH, JSON.stringify(draft));
    const checked = await orchestrate(root, ["wave", "check", "--waves", GRAPH]);
    expect(checked.exit, JSON.stringify(checked.payload)).toBe(0);
    expect(codes(checked)).toEqual([]);
  });
});

describe("FR-NODE-366 AC-3 wave check on an ID that names another requirement", () => {
  it("FR-NODE-366 AC-3 refuses the stale ID and names the ID the recorded requirement has now", async () => {
    const run = await check([ALPHA, BETA, GAMMA], graph("FR-ARCH-001", STALE));
    expect(run.exit, JSON.stringify(run.payload)).toBe(1);
    expect(codes(run)).toEqual(["requirement-identity-changed"]);
    expect(JSON.stringify(run.payload)).toMatch(/SDS files.*redecompose.*schedule waves/);
    expect(found(run)[0]).toMatchObject({ severity: "error", requirementId: "FR-ARCH-001", details: { nodes: ["wave-1"], recordedTitle: "Beta", currentTitle: "Alpha", nowNamed: ["FR-ARCH-002"] } });
    expect(found(run)[0]?.message).toContain("FR-ARCH-002");
  });

  it("FR-NODE-366 AC-3 passes once the graph names the requirement by its new ID", async () => {
    const run = await check([ALPHA, BETA, GAMMA], graph("FR-ARCH-002", LINKED));
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    expect(codes(run)).toEqual([]);
  });

  it.each([
    ["the title alone", { ...BETA, id: "FR-ARCH-001", title: "Beta, renamed" }],
    ["the statement alone", { ...BETA, id: "FR-ARCH-001", statement: "THE system SHALL beta twice." }],
    ["a criterion and the Status", { ...BETA, id: "FR-ARCH-001", status: "in_progress", acs: [{ n: 1, checked: true }, { n: 2 }] }]
  ])("FR-NODE-366 AC-3 raises no identity diagnostic for an amendment of %s", async (_title, amended) => {
    expect(codes(await check([amended, GAMMA], graph("FR-ARCH-001", STALE)))).not.toContain("requirement-identity-changed");
  });

  it("FR-NODE-366 AC-3 leaves a wave the journal holds as complete alone, and judges it without a journal", async () => {
    const done = [waveLine(1, "complete")];
    expect(codes(await check([ALPHA, BETA, GAMMA], graph("FR-ARCH-001", STALE), done, ["--run-id", RUN]))).toEqual([]);
    expect(codes(await check([ALPHA, BETA, GAMMA], graph("FR-ARCH-001", STALE), done))).toEqual(["requirement-identity-changed"]);
  });

  it("FR-NODE-366 AC-3 judges a graph without identities as before", async () => {
    expect(codes(await check([ALPHA, BETA, GAMMA], graph("FR-ARCH-001")))).toEqual([]);
  });
});

describe("FR-NODE-366 AC-4 wave check on an ID two blocks hold", () => {
  it("FR-NODE-366 AC-4 refuses it with or without identities, naming both places", async () => {
    const twice = [ALPHA, { ...BETA, id: "FR-ARCH-001" }, GAMMA];
    for (const document of [graph("FR-ARCH-001"), graph("FR-ARCH-001", STALE)]) {
      const run = await check(twice, document);
      expect(run.exit, JSON.stringify(run.payload)).toBe(1);
      expect(codes(run)).toEqual(["requirement-duplicated"]);
      expect(JSON.stringify(run.payload)).toMatch(/repair requirement-id-collisions.*SDS files.*redecompose/);
      const places = found(run)[0]?.details.places as string[];
      expect(places).toHaveLength(2);
      expect(places.every((place) => place.startsWith(`${SCOPE}:`))).toBe(true);
    }
    expect(codes(await check(twice, graph("FR-ARCH-001"), [waveLine(1, "complete")], ["--run-id", RUN]))).toEqual([]);
  });
});

describe("FR-NODE-366 AC-5 a requirement the record leaves out", () => {
  it("FR-NODE-366 AC-5 warns with the entry to add", async () => {
    const run = await check([ALPHA, GAMMA], graph("FR-ARCH-001", { "FR-ARCH-003": identityOf(GAMMA) }));
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    expect(found(run)).toMatchObject([{ code: "requirement-identity-missing", severity: "warning", requirementId: "FR-ARCH-001", details: { entry: identityOf(ALPHA) } }]);
  });
});

async function schedule(requirements: readonly RequirementSpec[], document: Record<string, unknown>, lines: readonly Line[] = []): Promise<{ root: string; run: Run }> {
  const firstLine = stamped(firstLineFor(`${JSON.stringify(document, null, 2)}\n`));
  const { root } = await workGraphWorkspace({ requirements, graph: document, firstLine, lines, files: { "existing.json": "[]" } });
  return { root, run: await scheduleIn(root) };
}

const scheduleIn = (root: string): Promise<Run> => orchestrate(root, ["schedule", "waves", "--waves", GRAPH, "--run-id", RUN, "--existing-paths", "existing.json"]);

describe("FR-NODE-366 AC-6 schedule waves", () => {
  it("FR-NODE-366 AC-6 refuses to plan a repointed or duplicated ID and writes no lock", async () => {
    const cases = [
      { requirements: [ALPHA, BETA, GAMMA], reason: "identity-changed" },
      { requirements: [ALPHA, { ...BETA, id: "FR-ARCH-001" }, GAMMA], reason: "duplicated" }
    ];
    for (const { requirements, reason } of cases) {
      const { root, run } = await schedule(requirements, graph("FR-ARCH-001", STALE));
      expect(run.exit, JSON.stringify(run.payload)).toBe(2);
      expect(run.payload.gate).toBe("requirement-not-ready");
      expect(run.payload.violations).toEqual([{ wave: "wave-1", requirement: "FR-ARCH-001", reason }]);
      expect(existsSync(path.join(root, LOCK))).toBe(false);
    }
  });

  it("FR-NODE-366 AC-6 plans the wave once the graph names the new ID", async () => {
    const { run } = await schedule([ALPHA, BETA, GAMMA], graph("FR-ARCH-002", LINKED));
    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
  });
});

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { stdio: "pipe" }).toString().trim();
}

const stamped = (line: Line): Line => ({ ...line, writer: "speckiwi-orchestrate/test" });

/** A run frozen while FR-ARCH-001 still named BETA, with its stage lock written by the real command. */
async function frozenRun(document: Record<string, unknown>): Promise<string> {
  const { root, run } = await schedule([{ ...BETA, id: "FR-ARCH-001" }, GAMMA], document, [stamped(waveLine(1, "in_progress"))]);
  expect(run.exit, JSON.stringify(run.payload)).toBe(0);
  await writeCard(root, run.payload.pointer as string);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "seed");
  return root;
}

async function writeCard(root: string, lanePointer: string): Promise<void> {
  git(root, "init", "-q");
  await writeUnder(root, "design.json", "{}\n");
  const frozen = frozenBlock({ integration_branch: "main", design_lock: `design.json@sha256:${sha("{}\n")}`, lane_lock: { "wave-1": lanePointer } });
  delete (frozen as Record<string, unknown>).waves_lock;
  const card = await pinResumeRunRoot(minimalCard({ run_id: RUN, frozen } as Partial<ResumeCard>), root);
  await writeUnder(root, resumeCardPath(RUN), `${JSON.stringify(card, null, 2)}\n`);
}

const resume = (root: string): Promise<Run> => orchestrate(root, ["resume", "--run-id", RUN]);

describe("FR-NODE-366 AC-7 resume", () => {
  it("FR-NODE-366 AC-7 refuses a planned wave whose ID names another requirement, and passes after the graph, the lock and the card are redone", async () => {
    const root = await frozenRun(graph("FR-ARCH-001", STALE));
    const before = await resume(root);
    expect(before.exit, JSON.stringify(before.payload)).toBe(0);

    await writeUnder(root, SCOPE, scopeDocument([ALPHA, BETA, GAMMA]));
    const refused = await resume(root);
    expect(refused.exit, JSON.stringify(refused.payload)).toBe(2);
    expect(refused.payload.gate).toBe("lane-plan-drift");
    expect(JSON.stringify(refused.payload.violations)).toMatch(/r1-wave-1.*FR-ARCH-001/);

    expect(JSON.stringify(refused.payload.violations)).toMatch(/SDS files.*redecompose.*wave check.*schedule waves.*card write/);

    const relinked = JSON.stringify(graph("FR-ARCH-002", LINKED));
    await writeUnder(root, GRAPH, relinked);
    const line = { ...waveLine(1, "in_progress"), phase: "redecompose", graph: { path: GRAPH, digest: sha(relinked) } };
    const journaled = await orchestrate(root, ["journal", "append", "--run-id", RUN, "--payload", JSON.stringify(line)]);
    expect(journaled.exit, JSON.stringify(journaled.payload)).toBe(0);
    expect(codes(await orchestrate(root, ["wave", "check", "--waves", GRAPH, "--run-id", RUN]))).toEqual([]);
    const replanned = await scheduleIn(root);
    await writeCard(root, replanned.payload.pointer as string);
    const after = await resume(root);
    expect(after.exit, JSON.stringify(after.payload)).toBe(0);
    expect(JSON.stringify((await orchestrate(root, ["wave", "status", "--run-id", RUN])).payload)).not.toContain("graph-digest-mismatch");
  });

  it("FR-NODE-366 AC-7 refuses an ID two blocks hold", async () => {
    const root = await frozenRun(graph("FR-ARCH-001"));
    await writeUnder(root, SCOPE, scopeDocument([ALPHA, { ...BETA, id: "FR-ARCH-001" }, GAMMA]));
    const refused = await resume(root);
    expect(refused.payload.gate, JSON.stringify(refused.payload)).toBe("lane-plan-drift");
    // The ID to write into the graph exists only once the collision is repaired.
    expect(JSON.stringify(refused.payload.violations)).toMatch(/repair requirement-id-collisions.*redecompose/);
  });

  it("FR-NODE-366 AC-7 refuses a recorded ID no requirement holds any more", async () => {
    const root = await frozenRun(graph("FR-ARCH-001", STALE));
    await writeUnder(root, SCOPE, scopeDocument([BETA, GAMMA]));
    const refused = await resume(root);
    expect(refused.payload.gate, JSON.stringify(refused.payload)).toBe("lane-plan-drift");
    expect(JSON.stringify(refused.payload.violations)).toContain("FR-ARCH-001, which no requirement holds now");
  });

  it("FR-NODE-366 AC-7 resumes when the repointed ID belongs to a wave outside the lock or a complete one, or nothing was recorded", async () => {
    const outside = await frozenRun(graph("FR-ARCH-001", STALE));
    await writeUnder(outside, SCOPE, scopeDocument([{ ...BETA, id: "FR-ARCH-001" }, { ...ALPHA, id: "FR-ARCH-003" }]));
    expect((await resume(outside)).exit).toBe(0);

    const complete = await frozenRun(graph("FR-ARCH-001", STALE));
    await writeUnder(complete, SCOPE, scopeDocument([ALPHA, BETA, GAMMA]));
    const closing = [waveLine(1, "in_progress", { phase: "wave-verify", verification: { verdict: "pass" } }), waveLine(1, "complete")];
    await writeUnder(complete, JOURNAL, `${await bytesOf(complete, JOURNAL)}${closing.map((line) => `${JSON.stringify(stamped(line))}\n`).join("")}`);
    const done = await resume(complete);
    expect(done.exit, JSON.stringify(done.payload)).toBe(0);

    const unrecorded = await frozenRun(graph("FR-ARCH-001"));
    await writeUnder(unrecorded, SCOPE, scopeDocument([ALPHA, BETA, GAMMA]));
    expect((await resume(unrecorded)).exit).toBe(0);
  });
});

const SDS = sdsPath("r1-wave-1");

async function collided(lines: readonly Line[] = []): Promise<string> {
  const { root } = await workGraphWorkspace({
    requirements: [ALPHA, { ...BETA, id: "FR-ARCH-001" }, GAMMA],
    graph: graph("FR-ARCH-001", STALE, { sds: [SDS] }),
    lines,
    files: { [SDS]: liteSdsText({ id: "r1-wave-1", files: ["src/w1.ts"] }), [resumeCardPath(RUN)]: '{\n  "next": "FR-ARCH-001"\n}\n' }
  });
  git(root, "init", "-q");
  return root;
}

type RunReference = { runId: string; kind: string; filePath: string; line: number; excerpt: string; open: boolean };

async function repair(rootPath: string) {
  const root = await resolveProjectRoot(rootPath);
  const group = (await diagnoseRequirementIdCollisions(root)).value.groups[0]!;
  // The fixture's completed-work row meant the kept requirement.
  const index = "docs/spec/00.index.md";
  const keepReferences = (await bytesOf(rootPath, index)).split(/\r?\n/).flatMap((text, at) => (text.includes("FR-ARCH-001") ? [{ filePath: index, line: at + 1 }] : []));
  const [keep, rename] = group.occurrences as [(typeof group.occurrences)[number], (typeof group.occurrences)[number]];
  return { group, apply: () => applyRequirementIdCollisionRepair(root, { duplicateId: "FR-ARCH-001", keep, rename, replacementId: "FR-ARCH-002", keepReferences }) };
}

describe("FR-NODE-366 AC-8 AC-9 the collision repair names the run artifacts", () => {
  it("FR-NODE-366 AC-8 lists the graph, SDS and card lines naming the ID, each exactly where it is", async () => {
    const root = await collided();
    const { group, apply } = await repair(root);
    const listed = (group as unknown as { runReferences: RunReference[] }).runReferences;
    expect(new Set(listed.map((entry) => `${entry.kind} ${entry.filePath}`))).toEqual(new Set([`graph ${GRAPH}`, `sds ${SDS}`, `resume-card ${resumeCardPath(RUN)}`]));
    for (const entry of listed) {
      expect(entry).toMatchObject({ runId: RUN, open: true });
      expect((await readFile(path.join(root, entry.filePath), "utf8")).split(/\r?\n/)[entry.line - 1]).toContain("FR-ARCH-001");
      expect(entry.excerpt).toContain("FR-ARCH-001");
    }
    const answer = await apply();
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect((answer.value?.followUp as unknown as { runReferences: RunReference[] }).runReferences).toEqual(listed);
  });

  it("FR-NODE-366 AC-9 warns on an open run with the way out and edits no artifact", async () => {
    const root = await collided();
    const artifacts = [GRAPH, SDS, resumeCardPath(RUN), JOURNAL];
    const before = await Promise.all(artifacts.map((file) => bytesOf(root, file)));
    const answer = await (await repair(root)).apply();
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    const warning = answer.diagnostics.find((entry) => entry.code === "SRS-W087");
    expect(warning?.message).toContain("runReferences");
    expect(warning?.message).toContain("SDS files");
    expect(warning?.message).toContain("redecompose");
    expect(warning?.message).toContain("orchestrate wave check");
    expect(warning?.message).toContain("schedule waves and card write");
    expect(await Promise.all(artifacts.map((file) => bytesOf(root, file)))).toEqual(before);
  });

  const ABORTED: Line[] = [{ schema_version: "2.0.0", run_id: RUN, engine: "kiwi-orchestrator", verb: "abort-run", event: "result", wave: "all", abort_gate: "run-invariant-drift" }];
  const COMPLETE: Line[] = [waveLine(1, "complete"), waveLine(2, "complete"), { ...waveLine(0, "complete"), wave: "all", phase: "final-verify", verification: { verdict: "pass" } }];
  it.each([["aborted", ABORTED], ["complete", COMPLETE]])("FR-NODE-366 AC-8 AC-9 marks an %s run closed and warns of nothing for it", async (_state, lines) => {
    const { group, apply } = await repair(await collided(lines));
    const listed = (group as unknown as { runReferences: RunReference[] }).runReferences;
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.every((entry) => entry.open === false)).toBe(true);
    const answer = await apply();
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect(answer.diagnostics.map((entry) => entry.code)).not.toContain("SRS-W087");
  });

  it("FR-NODE-366 AC-8 repairs and says so when the run journal cannot be read", async () => {
    const root = await collided();
    const outside = await mkdtemp(path.join(tmpdir(), "speckiwi-journal-outside-"));
    await rename(path.join(root, "kiwi"), path.join(outside, "kiwi"));
    await symlink(path.join(outside, "kiwi"), path.join(root, "kiwi"), "junction");
    const project = await resolveProjectRoot(root);
    const diagnosed = await diagnoseRequirementIdCollisions(project);
    expect(diagnosed.diagnostics.map((entry) => entry.message).join()).toContain("run journal");
    const answer = await (await repair(root)).apply();
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect(answer.diagnostics.find((entry) => entry.message.includes("run journal"))?.code).toBe("SRS-W087");
  });

  it("FR-NODE-366 AC-8 reads the journal once however many runs it holds", async () => {
    const others = Array.from({ length: 40 }, (_unused, index): Line => ({ ...waveLine(1, "in_progress"), run_id: `other-${index}` }));
    const project = await resolveProjectRoot(await collided(others));
    const parse = vi.mocked(jsonl.parseWorkflowJsonl);
    parse.mockClear();
    const answer = await diagnoseRequirementIdCollisions(project);
    expect(answer.value.groups[0]?.runReferences.length).toBeGreaterThan(0);
    expect(parse.mock.calls.length).toBe(1);
  });

  it("FR-NODE-366 AC-8 answers with an empty list when no run is journaled", async () => {
    const { root } = await workGraphWorkspace({ requirements: [ALPHA, { ...BETA, id: "FR-ARCH-001" }], noJournal: true });
    git(root, "init", "-q");
    expect(((await repair(root)).group as unknown as { runReferences: RunReference[] }).runReferences).toEqual([]);
  });
});
