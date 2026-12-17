import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { checkRouteDrift } from "../../src/core/orchestrator/route-lock.js";
import { probeDocument } from "../support/route-probe-document.js";

// @req FR-NODE-359 — the freeze takes the probe digest from the probe bytes, not from the host's word.
//
// Reported 2026-12-17 (#83): a gate record carried the bare 64-character hex of probe.json, the freeze
// copied it into the lock and the card, and every resume then raised run-invariant-drift on bytes that
// had never changed, because resume spells the digest `sha256:<hex>`.

const LOCK = "routing/route.lock.json";
const PROBE = "routing/probe.json";

function probeText(): string {
  return `${JSON.stringify(probeDocument(), null, 2)}\n`;
}

function hexOf(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function gate(probePath: string, probeDigest: string): unknown {
  return {
    schema_version: "1.0.0",
    run_id: "run-a",
    probe_path: probePath,
    probe_digest: probeDigest,
    decided_at: "2026-12-17T09:00:00.000Z",
    gates: [{ gate_id: "route-proposal", severity: "business-decision", selected: "proposed", decided_by: null, resolution: { rule: "recommended-fastpath", committee_size: 0 } }]
  };
}

async function seed(gateRecord: unknown): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-route-probe-digest-"));
  await mkdir(path.join(root, "routing"), { recursive: true });
  await writeFile(path.join(root, PROBE), probeText(), "utf8");
  await writeFile(path.join(root, "routing", "route-gate.json"), `${JSON.stringify(gateRecord, null, 2)}\n`, "utf8");
  return root;
}

async function run(root: string, argv: string[]): Promise<{ exit: number; payload: Record<string, unknown> }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const exit = await main(["--root", root, "orchestrate", ...argv, "--json"], pipes);
  return { exit, payload: JSON.parse(pipes.stdout.read()?.toString() ?? "{}") as Record<string, unknown> };
}

describe("FR-NODE-359 AC-1 — a gate record whose probe digest is not the probe's is refused", () => {
  it.each([[[] as string[]], [["--dry-run"]]])("FR-NODE-359 AC-1: a bare hex digest of the same bytes is refused %j, names both spellings and writes no lock", async (extra) => {
    const hex = hexOf(probeText());
    const root = await seed(gate(PROBE, hex));

    const answer = await run(root, ["route", "freeze", ...extra]);

    expect(answer.exit).toBe(2);
    expect(answer.payload.gate).toBe("route-gate-probe-mismatch");
    const violations = answer.payload.violations as Array<Record<string, unknown>>;
    expect(violations).toEqual([expect.objectContaining({ field: "probe_digest", recorded: hex, expected: `sha256:${hex}` })]);
    expect(String(violations[0]?.remedy)).toContain(`sha256:${hex}`);
    expect(existsSync(path.join(root, LOCK))).toBe(false);
  });

  it("FR-NODE-359 AC-1: a digest of other bytes is refused", async () => {
    const root = await seed(gate(PROBE, `sha256:${hexOf("other bytes")}`));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit).toBe(2);
    expect(answer.payload.gate).toBe("route-gate-probe-mismatch");
    expect(existsSync(path.join(root, LOCK))).toBe(false);
  });
});

describe("FR-NODE-359 AC-2 — a gate record naming another probe file is refused", () => {
  it("FR-NODE-359 AC-2: probe_path that is not the --probe file is refused, so resume never hashes another file", async () => {
    const root = await seed(gate("routing/elsewhere.json", `sha256:${hexOf(probeText())}`));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit).toBe(2);
    expect(answer.payload.gate).toBe("route-gate-probe-mismatch");
    expect(answer.payload.violations).toEqual([expect.objectContaining({ field: "probe_path", recorded: "routing/elsewhere.json", expected: PROBE })]);
    expect(existsSync(path.join(root, LOCK))).toBe(false);
  });

  it("FR-NODE-359 AC-2: a probe_path spelled with ./ names the same file and freezes", async () => {
    const root = await seed(gate(`./${PROBE}`, `sha256:${hexOf(probeText())}`));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit).toBe(0);
  });

  it("FR-NODE-359 AC-2: an absolute probe_path under the run root names the same file and freezes", async () => {
    const root = await seed(gate(PROBE, `sha256:${hexOf(probeText())}`));
    await writeFile(path.join(root, "routing", "route-gate.json"), JSON.stringify(gate(path.join(root, PROBE), `sha256:${hexOf(probeText())}`)), "utf8");

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit, JSON.stringify(answer.payload)).toBe(0);
  });
});

describe("FR-NODE-359 AC-3 — a gate record that matches the probe freezes as before", () => {
  it("FR-NODE-359 AC-3: the lock records sha256:<hex> of the probe bytes", async () => {
    const hex = hexOf(probeText());
    const root = await seed(gate(PROBE, `sha256:${hex}`));

    const answer = await run(root, ["route", "freeze"]);

    expect(answer.exit).toBe(0);
    const lock = JSON.parse(await readFile(path.join(root, LOCK), "utf8")) as Record<string, unknown>;
    expect(lock.probe_digest).toBe(`sha256:${hex}`);
  });
});

describe("FR-NODE-359 AC-4 — resume reads a bare hex recorded before this check as the same digest", () => {
  const hex = "ab".repeat(32);
  const frozen = (probeDigest: string) => ({ rung: "R-STEP" as const, lock: `${LOCK}@sha256:lock`, probe_digest: probeDigest });

  it("FR-NODE-359 AC-4: a bare hex equal to the observed digest is not drift", () => {
    expect(checkRouteDrift(frozen(hex), { probeDigest: `sha256:${hex}`, lockDigest: "sha256:lock" })).toBeNull();
  });

  it("FR-NODE-359 AC-4: a bare hex of other bytes is still drift", () => {
    expect(checkRouteDrift(frozen("cd".repeat(32)), { probeDigest: `sha256:${hex}`, lockDigest: "sha256:lock" })).toMatchObject({ code: "run-invariant-drift", field: "probe_digest" });
  });

  it("FR-NODE-359 AC-4: an uppercase hex, as PowerShell's Get-FileHash writes it, names the same digest", () => {
    expect(checkRouteDrift(frozen(hex.toUpperCase()), { probeDigest: `sha256:${hex}`, lockDigest: "sha256:lock" })).toBeNull();
    expect(checkRouteDrift(frozen(`sha256:${hex}`), { probeDigest: hex.toUpperCase(), lockDigest: "sha256:lock" })).toBeNull();
  });

  it("FR-NODE-359 AC-4: a sha256: prefixed uppercase hex names the same digest", () => {
    expect(checkRouteDrift(frozen(`sha256:${hex.toUpperCase()}`), { probeDigest: `sha256:${hex}`, lockDigest: "sha256:lock" })).toBeNull();
  });

  it("FR-NODE-359 AC-4: only a full 64-character hex is read that way", () => {
    expect(checkRouteDrift(frozen(hex.slice(0, 63)), { probeDigest: `sha256:${hex.slice(0, 63)}`, lockDigest: "sha256:lock" })).toMatchObject({ field: "probe_digest" });
    expect(checkRouteDrift(frozen(`sha256:${"cd".repeat(32).toUpperCase()}`), { probeDigest: `sha256:${hex}`, lockDigest: "sha256:lock" })).toMatchObject({ field: "probe_digest" });
  });
});

describe("FR-NODE-359 AC-5 — route probe answers the digest the gate record copies", () => {
  it.each([[[] as string[]], [["--dry-run"]]])("FR-NODE-359 AC-5: the probe answer %j carries sha256:<hex> of the file it writes, and a gate record copying it freezes", async (extra) => {
    const root = await mkdtemp(path.join(tmpdir(), "speckiwi-route-probe-answer-"));
    await mkdir(path.join(root, "routing"), { recursive: true });
    await writeFile(path.join(root, "input.json"), JSON.stringify(probeDocument()), "utf8");

    const probed = await run(root, ["route", "probe", "--probe", "input.json", ...extra]);

    expect(probed.exit, JSON.stringify(probed.payload)).toBe(0);
    expect(probed.payload.probe_digest).toBe(`sha256:${hexOf(probeText())}`);
    if (extra.length === 0) {
      expect(probed.payload.probe_digest).toBe(`sha256:${hexOf(await readFile(path.join(root, PROBE), "utf8"))}`);
      await writeFile(path.join(root, "routing", "route-gate.json"), JSON.stringify(gate(PROBE, probed.payload.probe_digest as string)), "utf8");
      expect((await run(root, ["route", "freeze"])).exit).toBe(0);
    }
  });
});
