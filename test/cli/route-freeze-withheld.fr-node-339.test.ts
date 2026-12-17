import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { probeDocument } from "../support/route-probe-document.js";
import { readSkillText } from "../support/skill-references.js";

// @req FR-NODE-339 — a route-proposal resolved by recommended-fastpath while the classifier withheld
// its recommendation is refused, and the probe answer says whether the recommendation stands.
//
// Measured 2026-12-05 (#39): with D1 alone firing, `route freeze` wrote recommended:false and
// resolution.rule recommended-fastpath into one lock and exited 0 — an undeliberated decision on
// record as though the classifier had recommended it.

const LOCK = "routing/route.lock.json";

/** D1 alone fires: R-ORCH, with the recommendation withheld by clause 2. */
const withheldProbe = (): unknown => probeDocument({ S12: { declared_existing_req_edit: true } });
/** The baseline document: R-STEP, recommended. */
const recommendedProbe = (): unknown => probeDocument();

function gate(selected: "proposed" | "alternative", rule: string, decidedBy: "user" | "committee" | null = null): unknown {
  return {
    schema_version: "1.0.0",
    run_id: "run-a",
    probe_path: "routing/probe.json",
    probe_digest: "sha256:0",
    decided_at: "2026-12-05T09:00:00.000Z",
    gates: [{ gate_id: "route-proposal", severity: "business-decision", selected, decided_by: decidedBy, resolution: { rule, committee_size: rule === "majority" ? 3 : 0 } }]
  };
}

async function seed(probe: unknown, gateRecord: unknown): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-route-withheld-"));
  await mkdir(path.join(root, "routing"), { recursive: true });
  const probeText = `${JSON.stringify(probe, null, 2)}\n`;
  await writeFile(path.join(root, "routing", "probe.json"), probeText, "utf8");
  // The freeze checks the gate record against the probe bytes (FR-NODE-359), so it carries their real digest.
  const probeDigest = `sha256:${createHash("sha256").update(probeText).digest("hex")}`;
  await writeFile(path.join(root, "routing", "route-gate.json"), `${JSON.stringify({ ...(gateRecord as object), probe_digest: probeDigest }, null, 2)}\n`, "utf8");
  return root;
}

async function run(root: string, argv: string[]): Promise<{ exit: number; payload: Record<string, unknown> }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(["--root", root, "orchestrate", ...argv, "--json"], pipes);
  return { exit, payload: JSON.parse(pipes.stdout.read()?.toString() ?? "{}") as Record<string, unknown> };
}

describe("FR-NODE-339 AC-1 — recommended-fastpath on a withheld recommendation is refused", () => {
  it.each([[[] as string[]], [["--dry-run"]]])("FR-NODE-339 AC-1: the freeze %j refuses, names the withheld clause and the ways to decide, and writes no lock", async (extra) => {
    const root = await seed(withheldProbe(), gate("proposed", "recommended-fastpath"));

    const answer = await run(root, ["route", "freeze", ...extra]);

    expect(answer.exit).not.toBe(0);
    expect(answer.payload.ok).toBe(false);
    const text = JSON.stringify(answer.payload);
    expect(text).toContain("route-gate-fastpath-withheld");
    expect(text).toContain("clause-2");
    expect(text).toMatch(/user/);
    expect(text).toContain("majority");
    expect(existsSync(path.join(root, LOCK))).toBe(false);
  });

  it("FR-NODE-339 AC-1: choosing the alternative by recommended-fastpath is refused too, even where the proposal is recommended", async () => {
    const root = await seed(recommendedProbe(), gate("alternative", "recommended-fastpath"));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit).not.toBe(0);
    expect(JSON.stringify(answer.payload)).toContain("route-gate-fastpath-withheld");
    expect(existsSync(path.join(root, LOCK))).toBe(false);
  });
});

describe("FR-NODE-339 AC-2 — a gate record that matches the recommendation freezes as before", () => {
  it("FR-NODE-339 AC-2: recommended-fastpath on a recommended proposal freezes", async () => {
    const root = await seed(recommendedProbe(), gate("proposed", "recommended-fastpath"));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(existsSync(path.join(root, LOCK))).toBe(true);
  });

  it("FR-NODE-339 AC-2: the user's answer on a withheld recommendation freezes, as the refusal's remedy says", async () => {
    const root = await seed(withheldProbe(), gate("proposed", "recommended-fastpath", "user"));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    expect(existsSync(path.join(root, LOCK))).toBe(true);
  });

  it("FR-NODE-339 AC-2: a committee majority on a withheld recommendation freezes, and the lock keeps it withheld", async () => {
    const root = await seed(withheldProbe(), gate("proposed", "majority", "committee"));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    const lock = JSON.parse(await readFile(path.join(root, LOCK), "utf8")) as { gates: Array<{ recommended: boolean; resolution: { rule: string } }> };
    expect(lock.gates[0]).toMatchObject({ recommended: false, resolution: { rule: "majority" } });
  });
});

describe("FR-NODE-339 AC-4 — the orchestrator's freeze step reads the recommendation and names the refusal", () => {
  it.each([
    "skills/claude/kiwi-orchestrator/SKILL.md",
    "skills/codex/kiwi-orchestrator/SKILL.md",
    "skills/etc/kiwi-orchestrator/SKILL.md",
    ".agents/skills/kiwi-orchestrator/SKILL.md"
  ])("FR-NODE-339 AC-4: %s §V.freeze-route reads proposal.recommended and lists route-gate-fastpath-withheld", async (relative) => {
    const text = readSkillText(path.join(process.cwd(), relative)).replace(/\r\n/g, "\n");
    const start = text.indexOf("### §V.freeze-route");
    const section = text.slice(start, text.indexOf("\n### ", start + 1));
    expect(start, relative).toBeGreaterThanOrEqual(0);
    expect(section).toContain("`proposal.recommended`");
    expect(section).toMatch(/게이트: [^\n]*`route-gate-fastpath-withheld`/);
  });
});

describe("FR-NODE-339 AC-3 — the probe answer says whether the recommendation stands", () => {
  it.each([
    ["withheld", withheldProbe, false, /clause-2/],
    ["recommended", recommendedProbe, true, null]
  ] as const)("FR-NODE-339 AC-3: a %s proposal is reported by route probe before any gate is written", async (_name, document, recommended, clause) => {
    const root = await mkdtemp(path.join(tmpdir(), "speckiwi-route-probe-"));

    const answer = await run(root, ["route", "probe", "--payload", JSON.stringify(document())]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
    const proposal = answer.payload.proposal as { rung: string; recommended: boolean; withheld_because: string[] } | undefined;
    expect(proposal, JSON.stringify(answer.payload)).toBeDefined();
    expect(proposal!.recommended).toBe(recommended);
    if (clause) expect(proposal!.withheld_because.join(" ")).toMatch(clause);
    else expect(proposal!.withheld_because).toEqual([]);
  });
});
