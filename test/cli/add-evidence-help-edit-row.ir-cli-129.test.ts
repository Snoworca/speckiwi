import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { EVIDENCE_ROW_EDIT_NOTE } from "../../src/core/mutation/add-evidence.js";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";

// IR-CLI-129 — issue #59: a user found no way to correct an evidence row and added a new row instead;
// edit-requirement-table-rows already does it, but nothing on the add-evidence side pointed to it.

async function run(args: string[]): Promise<string> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(args, streams);
  return `${streams.stdout.read()?.toString() ?? ""}${streams.stderr.read()?.toString() ?? ""}`;
}

describe("IR-CLI-129 — the add-evidence side names the row edit tool", () => {
  // @req IR-CLI-129 AC-1
  it("add-evidence --help says an existing row is corrected or removed with edit-requirement-table-rows", async () => {
    expect(EVIDENCE_ROW_EDIT_NOTE).toContain("edit-requirement-table-rows --section verification_evidence");
    expect(EVIDENCE_ROW_EDIT_NOTE).toContain("edit_requirement_table_rows");
    expect(EVIDENCE_ROW_EDIT_NOTE).toMatch(/correct.*remove|remove.*correct/u);
    expect((await run(["add-evidence", "--help"])).replace(/\s+/g, " ")).toContain(EVIDENCE_ROW_EDIT_NOTE);
  });

  // @req IR-CLI-129 AC-2
  it("the MCP add_verification_evidence description carries the same sentence", async () => {
    const sdk = createSdkServer(createMcpServer({ root: process.cwd(), rootSource: "server-cwd-discovery" }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await sdk.connect(serverTransport);
    const client = new Client({ name: "ir-cli-129", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    const tools = await client.listTools();
    await client.close();
    expect(tools.tools.find((tool) => tool.name === "add_verification_evidence")?.description).toContain(EVIDENCE_ROW_EDIT_NOTE);
    // AC-3: no second entry point for the same job.
    expect(tools.tools.map((tool) => tool.name).filter((name) => /evidence/u.test(name))).toEqual(["add_verification_evidence"]);
  });

  // @req IR-CLI-129 AC-3
  it("adds no evidence-editing command", async () => {
    const listing = JSON.parse(await run(["commands", "--json"])) as { commands: Array<{ name: string }> };
    expect(listing.commands.map((command) => command.name).filter((name) => /evidence/u.test(name))).toEqual(["add-evidence"]);
  });
});
