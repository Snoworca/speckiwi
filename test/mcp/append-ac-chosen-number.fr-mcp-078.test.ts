import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { AC_ID_OPTION_NOTE } from "../../src/core/mutation/check-ac.js";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";
import { acFixture, scopeText } from "../core/ac-expiry-fixture.js";

// FR-MCP-078 — issue #55: parallel branches that split a requirement's AC numbers beforehand (AC-9 on
// one, AC-10 onward on another) could not append with the number they reserved, so append-ac gave the
// next one and the merge held two criteria with one number (SRS-E078).

const ID = "FR-ARCH-001";
const GAPPED = ["- [x] AC-1: first", "- [ ] AC-2: ~~second~~ [EXPIRED 2026-01-01]", "- [x] AC-5: fifth"];

type Answer = { ok: boolean; value?: { acId?: string; written?: boolean }; error?: { code: string; message: string }; patch?: unknown };

async function cli(root: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", root, ...args], streams);
  return { code, stdout: streams.stdout.read()?.toString() ?? "", stderr: streams.stderr.read()?.toString() ?? "" };
}

async function append(root: string, input: Record<string, unknown>): Promise<Answer> {
  return (await createMcpServer({ root }).callTool("append_acceptance_criterion", { id: ID, ...input })) as Answer;
}

describe("FR-MCP-078 AC-1 — a free number is written as given", () => {
  // @req FR-MCP-078 AC-1
  it("appends the reserved number above the highest one, unchecked, and returns it", async () => {
    const root = await acFixture({ acLines: GAPPED });
    const before = await scopeText(root);
    const answer = await append(root, { text: "ninth", acId: "AC-9" });
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect(answer.value?.acId).toBe("AC-9");
    const after = await scopeText(root);
    expect(after).toContain(`${GAPPED.join("\n")}\n- [ ] AC-9: ninth\n`);
    expect(after.replace("- [ ] AC-9: ninth\n", "")).toBe(before);
  });

  // @req FR-MCP-078 AC-1
  it("the CLI --ac-id does the same", async () => {
    const root = await acFixture({ acLines: GAPPED });
    const run = await cli(root, ["append-ac", ID, "--text", "tenth", "--ac-id", "AC-10", "--json"]);
    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ ok: true, value: { acId: "AC-10", written: true } });
    expect(await scopeText(root)).toContain("- [x] AC-5: fifth\n- [ ] AC-10: tenth\n");
  });

  // @req FR-MCP-078 AC-1
  it("without the argument the number is still one above the highest ever used", async () => {
    const root = await acFixture({ acLines: GAPPED });
    expect((await append(root, { text: "sixth" })).value?.acId).toBe("AC-6");
    expect((await cli(root, ["append-ac", ID, "--text", "seventh", "--json"])).code).toBe(0);
    expect(await scopeText(root)).toContain("- [x] AC-5: fifth\n- [ ] AC-6: sixth\n- [ ] AC-7: seventh\n");
  });
});

describe("FR-MCP-078 AC-2 — a held number is refused", () => {
  // @req FR-MCP-078 AC-2
  it("refuses a live and an expired number, naming the criterion and whether it is expired, and writes nothing", async () => {
    const root = await acFixture({ acLines: GAPPED });
    const before = await scopeText(root);
    const live = await append(root, { text: "again", acId: "AC-5" });
    expect(live.error?.code).toBe("MUTATION_DENIED");
    expect(live.error?.message).toContain("AC-5");
    expect(live.error?.message).not.toMatch(/expired/i);
    const expired = await append(root, { text: "again", acId: "AC-2" });
    expect(expired.error?.code).toBe("MUTATION_DENIED");
    expect(expired.error?.message).toContain("AC-2");
    expect(expired.error?.message).toMatch(/expired/i);
    const viaCli = await cli(root, ["append-ac", ID, "--text", "again", "--ac-id", "AC-1", "--json"]);
    expect(viaCli.code).toBe(5);
    expect(JSON.parse(viaCli.stdout).error.code).toBe("MUTATION_DENIED");
    expect(await scopeText(root)).toBe(before);
  });
});

describe("FR-MCP-078 AC-3 — a value that is no criterion number is a usage error", () => {
  // @req FR-MCP-078 AC-3
  it("refuses malformed values with USAGE and writes nothing", async () => {
    const root = await acFixture({ acLines: GAPPED });
    const before = await scopeText(root);
    for (const acId of ["", "9", "AC-0", "AC-09", "ac-9", "AC-9 ", "AC-", "AC-x", "AC-1.5"]) {
      const answer = await append(root, { text: "bad", acId });
      expect(answer.error?.code, JSON.stringify(acId)).toBe("USAGE");
    }
    expect((await cli(root, ["append-ac", ID, "--text", "bad", "--ac-id", "AC-09", "--json"])).code).not.toBe(0);
    expect(await scopeText(root)).toBe(before);
  });
});

describe("FR-MCP-078 AC-4 — a number below the highest goes in number order", () => {
  // @req FR-MCP-078 AC-4
  it("inserts after the highest-numbered criterion below it, past its nested detail", async () => {
    const lines = ["- [x] AC-1: first", "  - detail of AC-1", "- [ ] AC-2: ~~second~~ [EXPIRED 2026-01-01]", "  - detail of AC-2", "", "  - more detail of AC-2", "- [x] AC-5: fifth"];
    const root = await acFixture({ acLines: lines });
    const before = await scopeText(root);
    const answer = await append(root, { text: "third", acId: "AC-3" });
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    const after = await scopeText(root);
    expect(after).toContain(`${lines.slice(0, 6).join("\n")}\n- [ ] AC-3: third\n- [x] AC-5: fifth\n`);
    expect(after.replace("- [ ] AC-3: third\n", "")).toBe(before);
  });

  // @req FR-MCP-078 AC-4
  it("follows the numbers, not the line order, when the list is out of order", async () => {
    const lines = ["- [ ] AC-3: third", "- [x] AC-1: first", "- [x] AC-6: sixth"];
    const root = await acFixture({ acLines: lines });
    expect((await append(root, { text: "fourth", acId: "AC-4" })).ok).toBe(true);
    expect(await scopeText(root)).toContain("- [ ] AC-3: third\n- [ ] AC-4: fourth\n- [x] AC-1: first\n- [x] AC-6: sixth\n");

    const lowest = await acFixture({ acLines: ["- [x] AC-5: fifth", "- [ ] AC-3: third"] });
    expect((await append(lowest, { text: "second", acId: "AC-2" })).ok).toBe(true);
    expect(await scopeText(lowest)).toContain("- [x] AC-5: fifth\n- [ ] AC-2: second\n- [ ] AC-3: third\n");
  });

  // @req FR-MCP-078 AC-4
  it("inserts before the lowest-numbered criterion when none is below", async () => {
    const lines = ["- [x] AC-3: third", "- [ ] AC-4: fourth"];
    const root = await acFixture({ acLines: lines });
    const before = await scopeText(root);
    expect((await append(root, { text: "first", acId: "AC-1" })).ok).toBe(true);
    const after = await scopeText(root);
    expect(after).toContain("- [ ] AC-1: first\n- [x] AC-3: third\n- [ ] AC-4: fourth\n");
    expect(after.replace("- [ ] AC-1: first\n", "")).toBe(before);
  });
});

describe("FR-MCP-078 AC-4 — an insertion never renumbers an unnumbered criterion", () => {
  // @req FR-MCP-078 AC-4
  // Found by the #55 verification: an unnumbered criterion is numbered by its position, so a line put
  // before it moved it from AC-3 to AC-4, and next to an AC-4 the write produced SRS-E078.
  it("refuses a place before an unnumbered criterion and writes nothing; appending at the end still works", async () => {
    const lines = ["- [ ] AC-1: a", "- [ ] AC-4: d", "- [ ] tail without number"];
    const root = await acFixture({ acLines: lines });
    const before = await scopeText(root);
    const answer = await append(root, { text: "second", acId: "AC-2" });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("MUTATION_DENIED");
    expect(answer.error?.message).toContain("unnumbered criterion");
    expect(answer.error?.message).toContain("replace_acceptance_criteria");
    expect(await scopeText(root)).toBe(before);
    expect((await append(root, { text: "ninth", acId: "AC-9" })).ok).toBe(true);
    expect(await scopeText(root)).toContain(`${lines.join("\n")}\n- [ ] AC-9: ninth\n`);
  });

  // @req FR-MCP-078 AC-4
  it("inserts when the unnumbered criteria all come before the place", async () => {
    const lines = ["- [ ] lead without number", "- [ ] AC-2: b", "- [ ] AC-5: e"];
    const root = await acFixture({ acLines: lines });
    expect((await append(root, { text: "third", acId: "AC-3" })).ok).toBe(true);
    expect(await scopeText(root)).toContain("- [ ] AC-2: b\n- [ ] AC-3: third\n- [ ] AC-5: e\n");
  });
});

describe("FR-MCP-078 AC-5 — the CLI help and the MCP description share one note", () => {
  // @req FR-MCP-078 AC-5
  it("both say only this checkout is checked and the agreement between branches is the user's", async () => {
    expect(AC_ID_OPTION_NOTE).toMatch(/this checkout only/u);
    expect(AC_ID_OPTION_NOTE).toMatch(/agreed between branches is the user's/u);
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    await main(["append-ac", "--help"], streams);
    expect((streams.stdout.read()?.toString() ?? "").replace(/\s+/g, " ")).toContain(AC_ID_OPTION_NOTE);
    const sdk = createSdkServer(createMcpServer({ root: process.cwd(), rootSource: "server-cwd-discovery" }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await sdk.connect(serverTransport);
    const client = new Client({ name: "fr-mcp-078", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    const tools = await client.listTools();
    await client.close();
    const schema = tools.tools.find((tool) => tool.name === "append_acceptance_criterion")?.inputSchema as { properties?: Record<string, { description?: string }> };
    expect(schema.properties?.acId?.description).toContain(AC_ID_OPTION_NOTE);
  });
});

describe("FR-MCP-078 AC-6 — dry run, the verified guard, the text rules and the lock stay", () => {
  // @req FR-MCP-078 AC-6
  it("dryRun with acId previews the chosen number and writes nothing", async () => {
    const root = await acFixture({ acLines: GAPPED });
    const before = await scopeText(root);
    const answer = await append(root, { text: "third", acId: "AC-3", dryRun: true });
    expect(answer).toMatchObject({ ok: true, value: { acId: "AC-3", written: false } });
    expect(JSON.stringify(answer)).toContain("- [ ] AC-3: third");
    const dry = await cli(root, ["append-ac", ID, "--text", "third", "--ac-id", "AC-3", "--dry-run", "--json"]);
    expect(JSON.parse(dry.stdout)).toMatchObject({ ok: true, value: { acId: "AC-3", written: false } });
    expect(await scopeText(root)).toBe(before);
  });

  // @req FR-MCP-078 AC-6
  it("refuses a verified block, unsafe text and a held lock with a chosen number as without one", async () => {
    const verified = await acFixture({ acLines: GAPPED, status: "verified" });
    const plain = await append(verified, { text: "x" });
    const chosen = await append(verified, { text: "x", acId: "AC-9" });
    expect(plain.ok).toBe(false);
    expect(chosen.error).toEqual(plain.error);

    const root = await acFixture({ acLines: GAPPED });
    const before = await scopeText(root);
    expect((await append(root, { text: "one\ntwo", acId: "AC-9" })).error?.code).toBe("USAGE");
    await mkdir(path.join(root, "kiwi"), { recursive: true });
    await writeFile(
      path.join(root, "kiwi", ".srs.lock"),
      `${JSON.stringify({ schemaVersion: "1.0.0", owner: "another-session", operation: "add_requirement", requestId: "held", acquiredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() })}\n`,
      "utf8"
    );
    expect((await append(root, { text: "ninth", acId: "AC-9" })).error?.code).toBe("SRS_LOCKED");
    expect(await scopeText(root)).toBe(before);
    expect((await append(root, { text: "ninth", acId: "AC-9", ignoreLock: true })).ok).toBe(true);
  });
});
