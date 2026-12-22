import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ORCHESTRATE_TOOL_BINDINGS } from "../../src/cli/commands/orchestrate.js";
import { main } from "../../src/cli/index.js";
import { EXTERNAL_PROOF_KINDS } from "../../src/core/orchestrator/journal-schema.js";

// @req FR-NODE-367 — `orchestrate round record` checks every payload field before it judges a round.

const REQUIRED = [
  "loop",
  "scope",
  "roundIndex",
  "mode",
  "cap",
  "streakBefore",
  "frozenDenominator",
  "verifiers",
  "rows",
  "fixAppliedThisRound",
  "residual"
] as const;

const DIGEST = { kind: "digest", ref: "sha256:0123456789abcdef" };
const ROW = { id: "D-001", verdict: "pass", kept: false, verifier: "verifier-1" };

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "speckiwi-round-payload-"));
  await mkdir(path.join(root, "kiwi"), { recursive: true });
  await writeFile(path.join(root, "kiwi/waves.jsonl"), "", "utf8");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A clean design round, which passes as it is. It carries no `regression`. */
function design(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    loop: "D",
    scope: "design",
    roundIndex: 1,
    mode: "normal",
    cap: 5,
    streakBefore: 0,
    frozenDenominator: 1,
    verifiers: ["verifier-1"],
    rows: [ROW],
    fixAppliedThisRound: false,
    residual: [],
    ...overrides
  };
}

function without(body: Record<string, unknown>, ...fields: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !fields.includes(key)));
}

interface Reply {
  exit: number;
  error: string;
  gate: string | undefined;
  verdict: string | undefined;
  violations: Array<{ code?: string; message?: string }>;
}

async function record(body: Record<string, unknown>, proof: Record<string, unknown> = DIGEST): Promise<Reply> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(
    ["--root", root, "orchestrate", "round", "record", "--run-id", "run-a", "--payload", JSON.stringify(body), "--proof", JSON.stringify(proof), "--json"],
    pipes
  );
  const out = JSON.parse(pipes.stdout.read()?.toString() ?? "{}") as {
    error?: string;
    gate?: string;
    outcome?: { verdict: string };
    violations?: Reply["violations"];
  };
  return { exit, error: out.error ?? "", gate: out.gate, verdict: out.outcome?.verdict, violations: out.violations ?? [] };
}

async function journal(): Promise<string> {
  return readFile(path.join(root, "kiwi/waves.jsonl"), "utf8");
}

describe("FR-NODE-367 AC-1 — a missing or malformed field refuses the round", () => {
  it.each(REQUIRED)("AC-1: refuses a payload without %s, by its name", async (field) => {
    const reply = await record(without(design(), field));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.${field} `);
    expect(await journal()).toBe("");
  });

  it("AC-1: names every missing field in one reply", async () => {
    const reply = await record({});
    for (const field of REQUIRED) expect(reply.error).toContain(`--payload.${field} `);
  });

  it("AC-1: names the fields a payload in the journal line's snake_case leaves out", async () => {
    const reply = await record({
      ...without(design(), "roundIndex", "fixAppliedThisRound", "frozenDenominator"),
      round: 1,
      fixes_applied: true,
      frozen_denominator: { round: 1, req_ac: 1 }
    });
    expect(reply.exit).toBe(1);
    for (const field of ["roundIndex", "fixAppliedThisRound", "frozenDenominator"]) expect(reply.error).toContain(`--payload.${field} `);
  });

  it.each([
    ["loop", 1],
    ["scope", 3],
    ["roundIndex", 0],
    ["roundIndex", "1"],
    ["mode", "maximum"],
    ["cap", 0],
    ["cap", 2.5],
    ["cap", "5"],
    ["streakBefore", "0"],
    ["streakBefore", -1],
    ["frozenDenominator", { round: 1, design_items: 1 }],
    ["verifiers", "verifier-1"],
    ["rows", {}],
    ["fixAppliedThisRound", "false"],
    ["residual", {}]
  ])("AC-1: refuses %s with the value %j", async (field, value) => {
    const reply = await record(design({ [field]: value }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.${field} `);
    expect(await journal()).toBe("");
  });

  it.each([
    ["scope", "designs"],
    ["scope", ""],
    ["loop", "X"],
    ["loop", "H"],
    ["loop", ""]
  ])("AC-1: leaves the %s %j to the gate of its vocabulary", async (field, value) => {
    const reply = await record(design({ [field]: value }));
    expect(reply.exit).toBe(2);
    expect(reply.gate).toBe("invalid-run-scope-option");
  });
});

describe("FR-NODE-367 AC-2 — regression belongs to the loops that run one", () => {
  const REGRESSION = { failingTests: [], baselineFailingTests: [], exitCode: 0 };

  it("AC-2: records a design round without regression", async () => {
    const reply = await record(design());
    expect(reply).toMatchObject({ exit: 0, verdict: "pass" });
    expect(await journal()).toContain('"verify-design"');
  });

  it("AC-2: judges a wave-design round without regression", async () => {
    expect(await record(design({ loop: "W", scope: "wave-1" }))).toMatchObject({ exit: 0, verdict: "pass" });
  });

  it("AC-2: still holds a design round without regression to its other conditions", async () => {
    expect(await record(design({ fixAppliedThisRound: true }))).toMatchObject({ exit: 0, verdict: "fail-residual" });
  });

  it.each([
    ["L", "wave-1-lane-1"],
    ["P", "wave-1-post"],
    ["F", "run"]
  ])("AC-2: refuses a round of loop %s without regression", async (loop, scope) => {
    const refused = await record(design({ loop, scope }));
    expect(refused.exit).toBe(1);
    expect(refused.error).toContain("--payload.regression ");
    expect((await record(design({ loop, scope, regression: REGRESSION }))).verdict).toBe("pass");
  });

  it.each([
    ["failingTests", undefined],
    ["failingTests", [1]],
    ["baselineFailingTests", undefined],
    ["baselineFailingTests", [1]],
    ["exitCode", undefined],
    ["exitCode", "0"]
  ])("AC-2: refuses a regression whose %s is %j, in a design round too", async (field, value) => {
    const reply = await record(design({ regression: { ...REGRESSION, [field]: value } }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.regression.${field} `);
  });

  it.each([null, []])("AC-2: refuses a design round whose regression is %j", async (regression) => {
    const reply = await record(design({ regression }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain("--payload.regression ");
  });

  it("AC-2: judges the regression a design round carries", async () => {
    const regressed = await record(design({ regression: { ...REGRESSION, failingTests: ["t/new"] } }));
    expect(regressed.verdict).toBe("fail-residual");
    const noBaseline = await record(design({ regression: { ...REGRESSION, baselineFailingTests: null } }));
    expect(noBaseline.verdict).toBe("pass");
  });
});

describe("FR-NODE-367 AC-3 — rows and residual items name what they are", () => {
  it.each(["id", "verdict"])("AC-3: refuses a row without %s", async (field) => {
    const reply = await record(design({ rows: [without(ROW, field)] }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.rows[0].${field} `);
  });

  it.each(["id", "reasonClass"])("AC-3: refuses a residual item without %s", async (field) => {
    const item = { id: "D-002", reasonClass: "scope-boundary-deferred" };
    const reply = await record(design({ residual: [item, without(item, field)] }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.residual[1].${field} `);
  });
});

describe("FR-NODE-367 AC-3 — a value of another type names nothing", () => {
  it.each(["id", "verdict"])("AC-3: refuses a row whose %s is not a string", async (field) => {
    const reply = await record(design({ rows: [{ ...ROW, [field]: 1 }] }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.rows[0].${field} `);
  });

  it.each(["id", "reasonClass"])("AC-3: refuses a residual item whose %s is not a string", async (field) => {
    const reply = await record(design({ residual: [{ id: "D-002", reasonClass: "design-gap", [field]: 1 }] }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain(`--payload.residual[0].${field} `);
  });

  it("AC-3: refuses a residual item that is not an object", async () => {
    const reply = await record(design({ residual: [null] }));
    expect(reply.exit).toBe(1);
    expect(reply.error).toContain("--payload.residual[0] ");
  });
});

describe("FR-NODE-367 AC-4 — the fields and the proof kinds are written down", () => {
  const FIELDS = [...REQUIRED, "regression", "profile"];

  it("AC-4: the MCP tool description names every payload field", () => {
    const tool = ORCHESTRATE_TOOL_BINDINGS.find((entry) => entry.tool === "orchestrate_round_record");
    // Only the sentence that lists them: other sentences use words such as "loop" and "scope" too.
    const sentence = /The payload carries [^;]*;/.exec(tool?.description ?? "")?.[0] ?? "";
    const named = sentence.replace(/only loops D and W/, "").split(/[^A-Za-z]+/);
    for (const field of FIELDS) expect(named).toContain(field);
  });

  it.each(["claude", "codex", "etc"])("AC-4: the %s verify-loop contract names every payload field on its payload line", async (agent) => {
    const contract = await readFile(new URL(`../../skills/${agent}/_shared/kiwi/verify-loop.md`, import.meta.url), "utf8");
    const line = contract.split(/\r?\n/).find((entry) => entry.includes("`--payload` 의 필드는"));
    for (const field of FIELDS) expect(line).toContain(`\`${field}\``);
  });

  it("AC-4: a proof that witnesses no verdict is refused with the accepted kinds", async () => {
    const reply = await record(design(), { kind: "fs-exists", ref: "docs/round-1.json" });
    expect(reply.exit).toBe(2);
    const message = reply.violations.find((entry) => entry.code === "journal-only-verdict")?.message;
    for (const kind of EXTERNAL_PROOF_KINDS) expect(message).toContain(kind);
  });
});
