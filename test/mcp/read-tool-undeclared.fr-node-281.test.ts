import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// @req FR-NODE-281 AC-8 — a read-only tool still ignores an argument it does not declare (AC-7), and now
// names it in `undeclared` on the answer: an OG front call sent `ids` to list_requirements, which has no
// such argument, and got the whole list of 2,242 requirements with no sign the filter was dropped.

type Answer = Record<string, unknown> & { ok?: boolean; undeclared?: string[]; error?: { code: string; metadata?: { undeclared?: string[] } } };

let call: (name: string, args?: Record<string, unknown>) => Promise<Answer>;
let fixtureRoot: string;

beforeAll(async () => {
  const root = await copyFixtureWorkspace("valid-basic");
  fixtureRoot = root;
  const sdk = createSdkServer(createMcpServer({ root, rootSource: "server-cwd-discovery" }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await sdk.connect(serverTransport);
  const client = new Client({ name: "fr-node-281-ac8", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  call = async (name, args = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text: string }> };
    return JSON.parse(result.content.find((item) => item.type === "text")?.text ?? "{}") as Answer;
  };
});

describe("FR-NODE-281 AC-8 — a read tool names the arguments it ignored", () => {
  // @req FR-NODE-281 AC-8
  it("list_requirements answers as before and names ids", async () => {
    const plain = await call("list_requirements", { fields: ["id"] });
    const extra = await call("list_requirements", { ids: ["FR-ARCH-001"], fields: ["id"] });
    expect(extra.ok).toBe(true);
    expect(extra.undeclared).toEqual(["ids"]);
    const { undeclared: _dropped, ...rest } = extra;
    expect(rest).toEqual(plain);
    expect(plain).not.toHaveProperty("undeclared");
  });

  // @req FR-NODE-281 AC-8
  it("names every ignored argument, in the order sent, and never the gate keys", async () => {
    const answer = await call("get_requirement", { id: "FR-ARCH-001", includeMarkdwn: true, severity: "error" });
    expect(answer.undeclared).toEqual(["includeMarkdwn", "severity"]);
    expect(answer).not.toHaveProperty("markdown");
    // The gate's keys reach the gate, which judges them; they are never listed as ignored.
    const gated = await call("validate_spec", { workspaceRoot: fixtureRoot, root: fixtureRoot, severity: "error" });
    expect(gated.undeclared).toEqual(["severity"]);
  });

  // @req FR-NODE-281 AC-7 AC-8
  it("a mutation tool still refuses, naming the same arguments the read side would", async () => {
    const answer = await call("add_change_note", { id: "FR-ARCH-001", change: "c", reason: "r", dryRun: true, ids: ["x"] });
    expect(answer.ok).toBe(false);
    expect(answer.error?.code).toBe("USAGE");
    // The refusal carries the list in the same top-level field the read side uses.
    expect(answer.undeclared).toEqual(["ids"]);
  });
});
