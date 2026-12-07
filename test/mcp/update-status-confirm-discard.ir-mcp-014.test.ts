import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";
import { findSpecByCliName } from "../../src/mcp/schemas.js";
import { acFixture, scopeText } from "../core/ac-expiry-fixture.js";

// IR-MCP-014 — issue #61: the refusal to discard a verified requirement said "MCP
// confirmDiscardVerified=true", and MCP update_status refused that argument with USAGE.

const ID = "FR-ARCH-001";
type Answer = { ok: boolean; value?: { status?: string; written?: boolean }; error?: { code: string; message: string } };

async function discard(root: string, extra: Record<string, unknown> = {}): Promise<Answer> {
  return (await createMcpServer({ root }).callTool("update_status", { id: ID, status: "discarded", reason: "taken over by FR-ARCH-002", ...extra })) as Answer;
}

describe("IR-MCP-014 AC-1 — the MCP override", () => {
  // @req IR-MCP-014 AC-1
  it("discards a verified requirement with confirmDiscardVerified true, as the CLI flag does", async () => {
    const root = await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" });
    const answer = await discard(root, { confirmDiscardVerified: true });
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect(await scopeText(root)).toMatch(/\| Status \| discarded \|/u);

    const cli = await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" });
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    expect(await main(["--root", cli, "update-status", ID, "discarded", "--reason", "taken over", "--confirm-discard-verified", "--json"], streams)).toBe(0);
    expect(await scopeText(cli)).toMatch(/\| Status \| discarded \|/u);
  });

  // @req IR-MCP-014 AC-1
  it("still refuses without the argument or with false, and writes nothing", async () => {
    const root = await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" });
    const before = await scopeText(root);
    for (const extra of [{}, { confirmDiscardVerified: false }]) {
      const answer = await discard(root, extra);
      expect(answer.error?.code, JSON.stringify(extra)).toBe("MUTATION_DENIED");
    }
    expect(await scopeText(root)).toBe(before);
  });
});

describe("IR-MCP-014 AC-2 — the description and the specification", () => {
  // @req IR-MCP-014 AC-2
  it("says the argument overrides the guard and no longer claims there is no override; the spec maps the flag", async () => {
    const sdk = createSdkServer(createMcpServer({ root: process.cwd(), rootSource: "server-cwd-discovery" }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await sdk.connect(serverTransport);
    const client = new Client({ name: "ir-mcp-014", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    const tools = await client.listTools();
    await client.close();
    const tool = tools.tools.find((item) => item.name === "update_status");
    expect(tool?.description).not.toContain("refused here with no override");
    expect(tool?.description).toContain("unless `confirmDiscardVerified` is true");
    expect(tool?.description).toContain("`supersede_requirement`");
    expect((tool?.inputSchema as { properties?: Record<string, { type?: string }> }).properties?.confirmDiscardVerified?.type).toBe("boolean");
    const spec = findSpecByCliName("update-status");
    expect(spec?.options.find((option) => option.flag === "--confirm-discard-verified")?.dest).toBe("confirmDiscardVerified");
  });
});

describe("IR-MCP-014 AC-3 — the refusal", () => {
  // @req IR-MCP-014 AC-3
  it("names both overrides and the supersedes row a takeover needs first", async () => {
    const root = await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" });
    const message = (await discard(root)).error?.message ?? "";
    expect(message).toContain("CLI --confirm-discard-verified, MCP confirmDiscardVerified=true");
    expect(message).toContain("relation supersedes");
    expect(message).toContain("add_trace_link");
    expect(message).toContain("supersede_requirement");
    // Verification: the refusal reaches CLI users too, so it names the CLI commands beside the MCP tools.
    expect(message).toContain("CLI add-trace");
    expect(message).toContain("CLI supersede");
  });
});

describe("IR-MCP-014 AC-4 — the other guards still apply", () => {
  // @req IR-MCP-014 AC-4
  it("refuses to discard a requirement an expired criterion names as successor, even with the override", async () => {
    const root = await acFixture({ acLines: ["- [x] AC-1: one", "- [x] AC-2: ~~two~~ [EXPIRED 2026-01-01 → FR-ARCH-002]"], successorStatus: "verified" });
    const before = await scopeText(root);
    const answer = (await createMcpServer({ root }).callTool("update_status", { id: "FR-ARCH-002", status: "discarded", reason: "x", confirmDiscardVerified: true })) as Answer;
    expect(answer.ok).toBe(false);
    expect(answer.error?.code).toBe("MUTATION_DENIED");
    expect(await scopeText(root)).toBe(before);
  });
});
