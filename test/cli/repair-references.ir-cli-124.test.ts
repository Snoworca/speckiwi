import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/index.js";
import { getDiagnosticDefinition } from "../../src/core/diagnostic-registry.js";
import { toolSpecs } from "../../src/mcp/schemas.js";
import { createMcpServer, toolSchemas } from "../../src/mcp/server.js";
import { A, B, C, LIVE, SPEC_FILE, discardedTargetWorkspace, snapshotTree } from "../support/discarded-target-fixture.js";

// IR-CLI-124 — `speckiwi repair references diagnose|apply`.

vi.setConfig({ testTimeout: 30_000 });

interface Answer {
  ok: boolean;
  value?: { discardedTraces: Array<{ requirementId: string }>; repaired: string[] };
  error?: { code: string; message: string };
}

async function cli(rootPath: string, ...args: string[]): Promise<{ code: number; body: Answer }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", rootPath, "repair", "references", ...args, "--json"], streams);
  return { code, body: JSON.parse(streams.stdout.read()?.toString() ?? "{}") as Answer };
}

describe("IR-CLI-124 AC-1 — diagnose reports and writes nothing", () => {
  it("exits 0 with the findings and leaves the tree byte-identical", async () => {
    const { rootPath } = await discardedTargetWorkspace();
    const before = await snapshotTree(rootPath);
    const { code, body } = await cli(rootPath, "diagnose");
    expect(code).toBe(0);
    expect(body.ok).toBe(true);
    expect(body.value?.discardedTraces.map((row) => row.requirementId)).toEqual([B, C]);
    expect(await snapshotTree(rootPath)).toEqual(before);
  });
});

describe("IR-CLI-124 AC-2 — apply repairs, and a refusal exits 5", () => {
  it("takes --drop-traces-to more than once", async () => {
    const { rootPath } = await discardedTargetWorkspace();
    // Both ids reach the repair: the live one refuses it even though the other, given last, is discarded.
    const refused = await cli(rootPath, "apply", "--drop-traces-to", LIVE, "--drop-traces-to", A);
    expect(refused.code).toBe(5);
    expect(refused.body.error?.code).toBe("USAGE");
    expect(refused.body.error?.message).toContain(LIVE);

    const applied = await cli(rootPath, "apply", "--drop-traces-to", A);
    expect(applied.code).toBe(0);
    expect(applied.body.value?.repaired).toEqual([B, C]);
  });

  it("takes --drop-traces-to-deleted more than once", async () => {
    const { rootPath } = await discardedTargetWorkspace();
    // Each named path reaches the repair: neither is a deleted file of this tree, and both are named in the refusal.
    const refused = await cli(rootPath, "apply", "--drop-traces-to-deleted", "src/first.ts", "--drop-traces-to-deleted", "src/second.ts");
    expect(refused.code).toBe(5);
    expect(refused.body.error?.code).toBe("USAGE");
    expect(refused.body.error?.message).toContain("src/first.ts");
    expect(refused.body.error?.message).toContain("src/second.ts");
  });
});

describe("IR-CLI-124 AC-3 — apply has to be told what to repair", () => {
  it("refuses with USAGE, names the option, and writes nothing", async () => {
    const { rootPath } = await discardedTargetWorkspace();
    const before = await readFile(path.join(rootPath, SPEC_FILE));
    const { code, body } = await cli(rootPath, "apply");
    expect(code).toBe(5);
    expect(body.error?.code).toBe("USAGE");
    expect(body.error?.message).toContain("--drop-traces-to");
    expect(body.error?.message).toContain("--moved-files");
    expect(body.error?.message).toContain("--drop-traces-to-deleted <path>");
    expect((await readFile(path.join(rootPath, SPEC_FILE))).equals(before)).toBe(true);
  });
});

describe("IR-CLI-124 AC-4 — the repair has no catalog entry and no MCP tool", () => {
  it("exposes neither", async () => {
    const { rootPath } = await discardedTargetWorkspace();
    expect(toolSpecs.filter((spec) => /(repair|diagnose).?references/i.test(`${spec.cliName} ${spec.coreFn}`))).toEqual([]);
    const names = [...Object.keys(createMcpServer({ root: rootPath }).tools), ...Object.keys(toolSchemas)];
    expect(names.filter((name) => /(repair|diagnose).?references/i.test(name))).toEqual([]);
  });
});

describe("IR-CLI-124 AC-5 — SRS-W081 names the repair", () => {
  it("gives the command and says it works on a verified requirement", () => {
    const remediation = getDiagnosticDefinition("SRS-W081")?.remediation ?? "";
    expect(remediation).toContain("`speckiwi repair references apply --drop-traces-to <discarded id>`");
    expect(remediation).toContain("verified");
  });
});
