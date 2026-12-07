import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { Command } from "commander";
import { describe, expect, it } from "vitest";
import { attachInheritedOptionsHelp, buildCommand } from "../../src/cli/command.js";
import { main } from "../../src/cli/index.js";
import { registerDoctorCommand } from "../../src/cli/commands/doctor.js";
import { registerMcpCommand } from "../../src/cli/commands/mcp.js";
import { registerMutationCommands } from "../../src/cli/commands/mutations.js";
import { registerReadCommands } from "../../src/cli/commands/read.js";
import { registerSkillCommands } from "../../src/cli/commands/skills.js";
import { registerRepairCommands } from "../../src/cli/commands/repair.js";
import { registerOrchestrateCommands } from "../../src/cli/commands/orchestrate.js";
import { toolSchemas } from "../../src/mcp/server.js";
import { GATE_IDS } from "../../src/core/orchestrator/auto-gate.js";
import { readSkillText } from "../support/skill-references.js";

const REPO_ROOT = path.join(process.cwd());

// README.md is here for the deprecated-signature blocklist below and nothing else: this root list
// drives token forbidding, not command resolution. README's command, anchor, tool-name and count
// claims are checked by test/release/doc-lint.rel-flow-003.test.ts (@req REL-FLOW-003).
const DOC_AND_SKILL_ROOTS = ["docs/spec/90.appendix.md", "AGENTS.md", "CLAUDE.md", "README.md", "skills/codex", "skills/claude", "skills/etc", ".agents/skills"];

function fakeIo() {
  const stream = { write: () => true } as unknown as NodeJS.WriteStream;
  return { stdout: stream, stderr: stream };
}

function buildProgram(): Command {
  const io = fakeIo();
  const program = buildCommand({ io });
  registerReadCommands(program, { io });
  registerMutationCommands(program, { io });
  registerMcpCommand(program, { io });
  registerSkillCommands(program, { io });
  registerDoctorCommand(program, { io });
  registerRepairCommands(program, { io });
  // @req FR-NODE-128 — the orchestrate namespace is part of the real tree a skill cites.
  registerOrchestrateCommands(program, { io });
  attachInheritedOptionsHelp(program);
  return program;
}

function findCommand(parent: Command, names: string[]): Command {
  let current = parent;
  for (const name of names) {
    const next = current.commands.find((command) => command.name() === name);
    if (!next) throw new Error(`command not found: ${names.join(" ")}`);
    current = next;
  }
  return current;
}

function helpFor(command: Command): string {
  let captured = "";
  command.configureOutput({
    writeOut: (text) => {
      captured += text;
      return true;
    },
    writeErr: (text) => {
      captured += text;
      return true;
    }
  });
  command.outputHelp();
  return captured;
}

async function collectTextFiles(entry: string): Promise<string[]> {
  const absolute = path.join(process.cwd(), entry);
  if (entry.endsWith(".md")) return [absolute];
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const itemPath = path.join(dir, item.name);
      if (item.isDirectory()) await walk(itemPath);
      else if (/\.(md|yaml|yml|json)$/i.test(item.name)) files.push(itemPath);
    }
  }
  await walk(absolute);
  return files;
}

describe("REL-FLOW-002 tool signature parity", () => {
  it("keeps target lifecycle CLI docs aligned with runtime help", async () => {
    const appendix = await readFile("docs/spec/90.appendix.md", "utf8");
    const agents = await readFile("AGENTS.md", "utf8");
    const claude = await readFile("CLAUDE.md", "utf8");
    const program = buildProgram();
    const setActiveTargetHelp = helpFor(findCommand(program, ["set-active-target"]));
    const addRequirementHelp = helpFor(findCommand(program, ["add-requirement"]));

    for (const flag of ["--create", "--type <type>", "--description <text>", "--dry-run", "--json"]) {
      expect(setActiveTargetHelp).toContain(flag);
    }
    expect(appendix).toContain("speckiwi set-active-target <Target> [--create] [--type <version|release|milestone|phase|objective|experiment>] [--description <text>] [--dry-run] [--json]");
    expect(agents).toContain("speckiwi set-active-target <target> --create");
    expect(claude).toContain("speckiwi set-active-target <target> --create");

    expect(addRequirementHelp).toContain("--target <target>");
    expect(appendix).toContain("speckiwi add-requirement --type <Type> --scope <Scope> [--target <Target>]");
  });

  it("keeps MCP schemas aligned with documented target creation and compact projection names", () => {
    expect(toolSchemas.set_active_target?.create?.safeParse(true).success).toBe(true);
    expect(toolSchemas.set_active_target?.type?.safeParse("version").success).toBe(true);
    expect(toolSchemas.set_active_target?.description?.safeParse("Tool improvement").success).toBe(true);
    expect(toolSchemas.add_requirement?.target?.safeParse(undefined).success).toBe(true);
    expect(toolSchemas.list_requirements?.projection?.safeParse("compact").success).toBe(true);
    expect(toolSchemas.list_requirements).not.toHaveProperty("includeContent");
    expect(toolSchemas.list_requirements).not.toHaveProperty("include-content");
  });

  // @req FR-NODE-253 AC-3 — the appendix Tool Summary is generated, so the check is the generator's
  // own check mode: a new MCP tool without a regenerated table turns this red, and
  // `speckiwi sync-appendix --write` turns it green.
  it("keeps the appendix Tool Summary table equal to the rows sync-appendix generates", async () => {
    const stdout = new PassThrough();
    const code = await main(["--root", REPO_ROOT, "sync-appendix", "--json"], { stdout, stderr: new PassThrough() });
    expect(code, stdout.read()?.toString() ?? "").toBe(0);
  });

  it("keeps workflow, repair, skills, and doctor CLI docs aligned with runtime commands", async () => {
    const appendix = await readFile("docs/spec/90.appendix.md", "utf8");
    const program = buildProgram();

    const workflowHelp = helpFor(findCommand(program, ["workflow"]));
    for (const commandName of [
      "workspace",
      "artifacts",
      // plan-status, task-check, task-uncheck and migrate-preview left with the plan tools in 4.0.0
      // (FR-NODE-211 AC-1); workflow-plan-tools-removed.fr-node-211 asserts their absence.
      "session-status",
      "pipeline-emit",
      "worklog-emit",
      "logical-delete",
      "work-order"
    ]) {
      expect(workflowHelp).toContain(commandName);
    }

    const repairHelp = helpFor(findCommand(program, ["repair", "requirement-id-collisions"]));
    for (const commandName of ["diagnose", "plan", "apply"]) {
      expect(repairHelp).toContain(commandName);
    }

    const skillsHelp = helpFor(findCommand(program, ["skills"]));
    expect(skillsHelp).toContain("install");
    expect(skillsHelp).toContain("add");

    const doctorHelp = helpFor(findCommand(program, ["doctor"]));
    expect(doctorHelp).toContain("--json");

    for (const snippet of [
      "speckiwi workflow pipeline-emit --event <json> --run-id <runId>",
      "speckiwi workflow work-order next [shared read options]",
      "speckiwi repair requirement-id-collisions plan --duplicate-id <id>",
      "speckiwi repair requirement-id-collisions apply --plan <path> [--dry-run] [--ignore-lock] [--json]",
      "speckiwi skills install <codex|claude|etc|hermes> <skill|all>",
      "speckiwi doctor [--json]"
    ]) {
      expect(appendix).toContain(snippet);
    }
  });

  it("fails when docs or skill snippets mention unsupported signatures", async () => {
    const files = (await Promise.all(DOC_AND_SKILL_ROOTS.map((entry) => collectTextFiles(entry)))).flat();
    const offenders: Array<{ file: string; token: string }> = [];
    const unsupportedTokens = ["includeContent", "include-content", "include_content", "speckiwi workflow next-work-order"];
    for (const file of files) {
      const text = readSkillText(file);
      for (const token of unsupportedTokens) {
        if (text.includes(token)) offenders.push({ file: path.relative(process.cwd(), file), token });
      }
    }

    expect(offenders).toEqual([]);
  });
});

// FR-NODE-122 — gate-id parity between the bundled kiwi-orchestrator SKILL.md variants and the
// exported `GateId` union (05 §10.4's third parity class, §13).
//
// This extends the harness above rather than adding a second one: FR-FLOW-061 already asserts the
// ids agree across the three variants, and nothing bound them to the id a kernel module emits at
// exit 2. A divergence is silent — a gate absent from `critical_gates[]` defaults to
// `business-decision`, which a committee auto-approves at confidence at or above 0.7, so a mistyped
// critical gate becomes committee-approvable while all three variants stay green.

const ORCHESTRATOR_SKILL_ROOTS = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

/** The severity vocabulary a gate-severity row is recognised by (`auto-option.md` §4). */
const GATE_SEVERITIES = ["critical", "business-decision", "clarification", "rollback-confirmation"];

function tableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  return trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function bareGateId(cell: string): string | null {
  const token = cell.replace(/`/g, "").trim();
  return /^[a-z][a-z0-9-]*$/.test(token) && token.includes("-") ? token : null;
}

/**
 * Every gate id a variant body declares: the first column of its three-column `critical_gates[]`
 * table, plus the first column of any row that also carries a severity from the closed vocabulary.
 */
function extractDeclaredGateIds(body: string): { criticalGates: string[]; severityRows: string[]; criticalTableWidths: number[] } {
  const lines = body.split(/\r?\n/);
  const criticalGates: string[] = [];
  const severityRows: string[] = [];
  const criticalTableWidths: number[] = [];

  let inCriticalTable = false;
  let sawCriticalMarker = false;
  for (const line of lines) {
    if (/critical_gates/.test(line)) {
      sawCriticalMarker = true;
      inCriticalTable = false;
    }
    const cells = tableCells(line);
    if (!cells) {
      if (line.trim() === "") continue;
      inCriticalTable = false;
      continue;
    }
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) {
      if (sawCriticalMarker) inCriticalTable = true;
      continue;
    }
    const id = bareGateId(cells[0] ?? "");
    if (!id) continue;
    if (inCriticalTable) {
      criticalGates.push(id);
      criticalTableWidths.push(cells.length);
      sawCriticalMarker = false;
    }
    if (cells.slice(1).some((cell) => GATE_SEVERITIES.includes(cell.replace(/`/g, "").trim()))) severityRows.push(id);
  }

  return { criticalGates, severityRows, criticalTableWidths };
}

const FIXTURE_VARIANT = [
  "# kiwi-orchestrator",
  "",
  "## critical_gates[]",
  "",
  "| gate_id | reason | location |",
  "| --- | --- | --- |",
  "| `run-root-preflight-mismatch` | MCP workspaceRoot is not the git toplevel | Preflight P.1 |",
  "| `worker-touched-srs` | a worker diff touches the SRS | PW-8 |",
  "| `cross-lane-duplication-unresolved` | a duplicate row carries no resolution | Phase 3.k |",
  "",
  "## Gate severities",
  "",
  "| gate_id | severity | note |",
  "| --- | --- | --- |",
  "| `route-proposal` | business-decision | fires on every run |",
  "| `route-step-requires-mode-switch` | business-decision | marks stay-and-orchestrate |",
  "| `tdd-route-unattended` | business-decision | marks orchestrate-instead |",
  "| `route-downgrade-available` | business-decision | marks continue-orchestrated |",
  ""
].join("\n");

async function orchestratorVariantBodies(): Promise<Array<{ file: string; body: string }>> {
  const bodies: Array<{ file: string; body: string }> = [];
  for (const root of ORCHESTRATOR_SKILL_ROOTS) {
    const candidate = path.join(process.cwd(), root, "kiwi-orchestrator", "SKILL.md");
    try {
      bodies.push({ file: path.relative(process.cwd(), candidate), body: readSkillText(candidate) });
    } catch {
      // The skill body is authored last (§10.5 step 8). The fixture cases below carry the class
      // until it exists, which is why they are not conditioned on this loop finding anything.
    }
  }
  return bodies;
}

// §13's three provenance groups. The union must contain them, or the harness fails on skill text
// that is correct — the wrong direction to fail, since `critical_gates[]` is what the skill declares.
const INHERITED_FROM_WAVE_MASTER = [
  "unsafe-option-refused",
  "wt-delegation-refused",
  "decomposition-input-missing",
  "wave-decomposition-coverage-gap",
  "out-of-scope-user-consent",
  "wave-append-cap-exhausted",
  "wave-verify-kept-finding",
  "wave-verify-fail-residual",
  "wave-verify-cross-wave-fix-required",
  "final-verify-kept-finding",
  "child-pipeline-needs-user-or-failed",
  "child-srs-needs-user-or-failed",
  "invalid-loop-option"
];

const NEVER_AUTO_GRANTED = ["integration-test-user-consent", "cost-warning-large-task"];

const ADOPTED_FROM_AUTO_OPTION = ["external-module-impact", "mcp-cli-both-unavailable", "self-recursive-spawn"];

describe("FR-NODE-122 gate-id parity", () => {
  it("AC-2 — the union covers every group §13 requires the skill to declare", () => {
    for (const gateId of [...INHERITED_FROM_WAVE_MASTER, ...NEVER_AUTO_GRANTED, ...ADOPTED_FROM_AUTO_OPTION]) {
      expect(GATE_IDS as readonly string[]).toContain(gateId);
    }
    // 39 orchestrator-owned phase-1 rows + 4 routing gates + 13 inherited + 2 never-auto-granted
    // + 3 adopted + 2 emitted by a phase-1 kernel but absent from §13's table (@req FR-NODE-166).
    // @req FR-NODE-188 / FR-FLOW-134 — 65 since the run-close refusal and wave-master's direct
    // review child joined. @req FR-NODE-195 — 67 since the two budget stops joined; each is
    // declared in §0.G and carried by an `abort_gate`, so both satisfy the rule this count
    // enforces. @req FR-NODE-197 — 68 since journal contention stopped being reported as invariant
    // drift. @req FR-FLOW-164 — 69 since the SRS validator's stop joined. Its FOOTING is the same as
    // the three above it — declared by skills rather than raised by this kernel, and a member
    // because the parity assertion below runs `declared ⊆ union` — but its PROVENANCE is not:
    // `auto-option.md` §5.1's catalogue lists those three and does not list this one, whose only
    // prior home is `kiwi-srs-sync`'s own table, carried there since `a6276c4` (2026-06-01). The
    // count moving with the vocabulary is the point: a gate id no refusal can carry is prose in a
    // machine costume.
    // @req FR-NODE-212 · FR-NODE-122 AC-2 · FR-NODE-213 AC-3 — 63 in 4.0.0: `plan-coverage-unclosed`
    // left with the plan rung, the parallel-waves run joined three (`worker-touched-srs`,
    // `test-sufficiency-gap`, `srs-mutation-replay-failed`), and the eight gates only the removed
    // handoff validator, coupling check and task-level conflict reasons raised left with them.
    // @req FR-NODE-221 AC-10 · FR-FLOW-198 AC-5 — 65 in 4.1.0: `run-lock-held-by-live-session` (a
    // foreign release refused while the holder's Windows fence is live) and `lane-worker-possibly-live`
    // (the critical stop before re-dispatching a lane whose worktree is locked) joined.
    // @req FR-FLOW-200 AC-4 — 67 in 4.2.0: `bug-not-reproduced` and `bug-not-a-bug`, the two stops of
    // a bug input that kiwi-bug-repro could not reproduce or found to be specified behaviour, joined;
    // 68 with `bug-input-dirty-tree`, the stop before a bug is reproduced in a run root holding
    // uncommitted changes; 70 with `bug-test-unskippable` and `bug-repro-test-unresolved`, the stops
    // that keep a wave-route reproduction test from being committed red or left skipped.
    // @req FR-NODE-247 AC-4, AC-12 — 72 in 5.3.0: `requirement-cycle-over-cap` and
    // `requirement-without-live-ac`, the two refusals `wave propose` computes, joined.
    // @req FR-NODE-339 AC-1 — 73 in 5.11.1: `route-gate-fastpath-withheld`, the refusal `route freeze`
    // gives a recommended-fastpath the classifier withheld, joined.
    // @req FR-NODE-351 AC-1, AC-4 — 75 in 5.11.1: `human-takeover`, the gate a run a person took over
    // ends under, and `abort-reason-outside-vocabulary`, the refusal of a `run abort` reason outside
    // this union, joined.
    // @req FR-NODE-352 AC-3 — 76 in 5.12.1: `route-judgement-refused`, the refusal `route freeze` gives a
    // work judgement that is malformed or that the floor or the frozen rung forbids, joined.
    expect(GATE_IDS).toHaveLength(76);
    expect(new Set(GATE_IDS).size).toBe(76);
  });

  it("AC-1 — extracts gate ids from the three-column critical_gates[] table and from the severity rows", () => {
    const extracted = extractDeclaredGateIds(FIXTURE_VARIANT);

    expect(extracted.criticalGates).toEqual(["run-root-preflight-mismatch", "worker-touched-srs", "cross-lane-duplication-unresolved"]);
    expect(extracted.criticalTableWidths.every((width) => width === 3)).toBe(true);
    expect(extracted.severityRows).toEqual(["route-proposal", "route-step-requires-mode-switch", "tdd-route-unattended", "route-downgrade-available"]);
  });

  it("AC-2 — asserts every extracted gate id is a member of the exported GateId union", async () => {
    const variants = [{ file: "fixture", body: FIXTURE_VARIANT }, ...(await orchestratorVariantBodies())];
    const offenders: Array<{ file: string; gateId: string }> = [];

    for (const variant of variants) {
      const extracted = extractDeclaredGateIds(variant.body);
      expect([...extracted.criticalGates, ...extracted.severityRows].length).toBeGreaterThan(0);
      for (const gateId of [...extracted.criticalGates, ...extracted.severityRows]) {
        if (!(GATE_IDS as readonly string[]).includes(gateId)) offenders.push({ file: variant.file, gateId });
      }
    }

    expect(offenders).toEqual([]);
  });

  it("AC-3 — the assertion is set inclusion, not set equality", async () => {
    const declared = new Set([...(await orchestratorVariantBodies()), { file: "fixture", body: FIXTURE_VARIANT }].flatMap((variant) => {
      const extracted = extractDeclaredGateIds(variant.body);
      return [...extracted.criticalGates, ...extracted.severityRows];
    }));

    const undeclared = GATE_IDS.filter((gateId) => !declared.has(gateId));
    expect(undeclared.length).toBeGreaterThan(0);
    expect([...declared].every((gateId) => (GATE_IDS as readonly string[]).includes(gateId))).toBe(true);
  });

  it("FR-NODE-197 AC-6 — every kiwi-orchestrator variant declares the journal contention gate in a gate table", async () => {
    const variants = await orchestratorVariantBodies();
    expect(variants.length, "no kiwi-orchestrator rendering was found, so this proves nothing").toBeGreaterThanOrEqual(3);
    const undeclared = variants
      .filter((variant) => !variant.body.split(/\r?\n/).some((line) => bareGateId(tableCells(line)?.[0] ?? "") === "journal-artifact-lock-held"))
      .map((variant) => variant.file);
    expect(undeclared, "a refusal an operator can see must be one the skill documents").toEqual([]);
  });

  it("AC-4 — a variant declaring an id absent from the union is red", () => {
    const mistyped = FIXTURE_VARIANT.replace("`worker-touched-srs`", "`worker-touched-sr`");
    expect(mistyped).not.toBe(FIXTURE_VARIANT);

    const extracted = extractDeclaredGateIds(mistyped);
    expect(extracted.criticalGates).toContain("worker-touched-sr");
    expect([...extracted.criticalGates, ...extracted.severityRows].every((gateId) => (GATE_IDS as readonly string[]).includes(gateId))).toBe(false);
  });

  it("AC-5 — the four business-decision routing gates are in the union on the same footing", () => {
    for (const gateId of ["route-proposal", "route-step-requires-mode-switch", "tdd-route-unattended", "route-downgrade-available"]) {
      expect(GATE_IDS as readonly string[]).toContain(gateId);
    }
    expect(extractDeclaredGateIds(FIXTURE_VARIANT).severityRows).toHaveLength(4);
  });
});

// @req FR-NODE-188 AC-6 — membership in the union is not declaration by the skills. The existing
// assertions run `declared ⊆ known` plus a length check on the union, and a skill that OMITTED its
// row passes both: the subset relation only tightens, and the union count does not move. So the two
// gate ids this work introduced are asserted per skill, against the skill that owns each.
describe("FR-NODE-188 — the terminal-review gate ids are declared, not merely known", () => {
  const OWNED: ReadonlyArray<{ readonly skill: string; readonly gateId: string }> = [
    { skill: "kiwi-orchestrator", gateId: "terminal-review-loop-missing" },
    { skill: "kiwi-wave-master", gateId: "terminal-review-loop-missing" },
    { skill: "kiwi-wave-master", gateId: "child-review-fix-loop-needs-user-or-failed" }
  ];

  it.each(OWNED)("$skill declares $gateId in every rendering it ships", ({ skill, gateId }) => {
    // kiwi-wave-master is excluded from the .agents mirror by design, so its census is three.
    const roots =
      skill === "kiwi-wave-master"
        ? ["skills/claude", "skills/codex", "skills/etc"]
        : ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];
    for (const root of roots) {
      const text = readSkillText(path.join(REPO_ROOT, root, skill, "SKILL.md"));
      expect(text.includes(gateId), `${root}/${skill}: ${gateId} must be declared, not only known`).toBe(true);
    }
    expect(GATE_IDS as readonly string[]).toContain(gateId);
  });
});
