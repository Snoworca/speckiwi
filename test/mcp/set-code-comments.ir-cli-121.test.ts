import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { CODE_COMMENT_MODES } from "../../src/core/types.js";
import { createMcpServer, createSdkServer, isReadOnlyTool } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// @req IR-CLI-121 AC-5 AC-6 — user decision 2026-12-01: "mcp 로 주석 모드를 끄고 켤 수 있도록 할 수
// 있을까요?". set_code_comments writes what `speckiwi comments` writes and refuses what it refuses.

type Answer = {
  ok: boolean;
  value?: { codeComments?: string; written?: boolean };
  error?: { code: string; message: string; reason?: string };
  undeclared?: string[];
};

const TOOL = "set_code_comments";
const STATE = path.join("docs", "spec", "steps", "state.md");
const LINES = ["# Step State", "", "Mode: tdd", "Active Task: t-1", "", "| Step | Status | DependsOn | TouchesScope | TouchesReq | Created | Updated |", "| --- | --- | --- | --- | --- | --- | --- |", "| step-a | active | - | ARCH | - | 2026-07-16 | 2026-07-16 |", ""];
const WITH_LINE = [...LINES.slice(0, 4), "Code Comments: on", ...LINES.slice(4)];
const SHAPES: Array<[string, string]> = [
  ["without the line", LINES.join("\n")],
  ["with the line", WITH_LINE.join("\n")],
  ["with CRLF line ends", WITH_LINE.join("\r\n")]
];

async function workspace(text: string | null): Promise<string> {
  const root = await copyFixtureWorkspace("valid-basic");
  await rm(path.join(root, STATE), { force: true });
  if (text !== null) {
    await mkdir(path.dirname(path.join(root, STATE)), { recursive: true });
    await writeFile(path.join(root, STATE), text, "utf8");
  }
  return root;
}

const state = (root: string) => readFile(path.join(root, STATE), "utf8");

async function cli(root: string, argv: string[]): Promise<Answer> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(["--root", root, "comments", ...argv, "--json"], streams);
  return JSON.parse(streams.stdout.read()?.toString() ?? "{}") as Answer;
}

const mcp = async (root: string, args: Record<string, unknown>) => (await createMcpServer({ root }).callTool(TOOL, args)) as Answer;

async function listedTool(): Promise<{ description?: string; inputSchema: { properties?: Record<string, { type?: string; enum?: unknown; description?: string }>; required?: string[] } } | undefined> {
  const sdk = createSdkServer(createMcpServer({ root: process.cwd(), rootSource: "server-cwd-discovery" }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await sdk.connect(serverTransport);
  const client = new Client({ name: "ir-cli-121-mcp", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  const tools = await client.listTools();
  await client.close();
  return tools.tools.find((tool) => tool.name === TOOL) as Awaited<ReturnType<typeof listedTool>>;
}

describe("IR-CLI-121 AC-5 — set_code_comments and speckiwi comments write the same", () => {
  // @req IR-CLI-121 AC-5
  it.each(SHAPES)("writes the bytes the CLI writes, %s", async (_shape, text) => {
    for (const value of CODE_COMMENT_MODES) {
      const viaCli = await workspace(text);
      const viaMcp = await workspace(text);
      const cliAnswer = await cli(viaCli, [value]);
      const mcpAnswer = await mcp(viaMcp, { value });
      expect(mcpAnswer.ok, JSON.stringify(mcpAnswer)).toBe(true);
      expect(mcpAnswer.value).toEqual(cliAnswer.value);
      expect(mcpAnswer.value?.codeComments).toBe(value);
      const written = await state(viaMcp);
      expect(written).toBe(await state(viaCli));
      const kept = (body: string) => body.split("\n").filter((line) => !line.startsWith("Code Comments:")).join("\n");
      expect(kept(written)).toBe(kept(text));
      expect(written.split(/\r?\n/).filter((line) => line.startsWith("Code Comments:"))).toEqual([`Code Comments: ${value}`]);
    }
  });

  // @req IR-CLI-121 AC-5
  it.each(SHAPES)("a dry run answers as the CLI's and writes nothing, %s", async (_shape, text) => {
    const viaCli = await workspace(text);
    const viaMcp = await workspace(text);
    const cliAnswer = await cli(viaCli, ["off", "--dry-run"]);
    const mcpAnswer = await mcp(viaMcp, { value: "off", dryRun: true });
    expect(mcpAnswer.ok, JSON.stringify(mcpAnswer)).toBe(true);
    expect(mcpAnswer.value).toEqual(cliAnswer.value);
    expect(mcpAnswer.value?.written).toBe(false);
    expect(await state(viaMcp)).toBe(text);
  });

  // @req IR-CLI-121 AC-3 AC-5
  it("refuses a value outside CODE_COMMENT_MODES as the CLI does, writing nothing", async () => {
    const text = LINES.join("\n");
    const root = await workspace(text);
    for (const value of ["Off", "", "true"]) {
      const cliAnswer = await cli(root, [value]);
      const mcpAnswer = await mcp(root, { value });
      expect(mcpAnswer.ok).toBe(false);
      expect(mcpAnswer.error?.code).toBe("USAGE");
      expect(mcpAnswer.error).toEqual(expect.objectContaining({ code: cliAnswer.error?.code, message: cliAnswer.error?.message }));
      expect(await state(root)).toBe(text);
    }
  });

  // @req IR-CLI-121 AC-3 AC-5
  it("refuses with NOT_FOUND when state.md does not exist, as the CLI does, and creates nothing", async () => {
    const root = await workspace(null);
    const cliAnswer = await cli(root, ["off"]);
    const mcpAnswer = await mcp(root, { value: "off" });
    expect(mcpAnswer.error?.code).toBe("NOT_FOUND");
    expect(mcpAnswer.error).toEqual(expect.objectContaining({ code: cliAnswer.error?.code, message: cliAnswer.error?.message }));
    await expect(state(root)).rejects.toThrow();
  });

  // @req IR-CLI-121 AC-5
  it("is what get_work_mode then reports", async () => {
    const root = await workspace(LINES.join("\n"));
    await mcp(root, { value: "off" });
    const read = (await createMcpServer({ root }).callTool("get_work_mode", {})) as { value?: unknown };
    expect(read.value).toEqual({ mode: "tdd", activeTask: "t-1", codeComments: "off", sizeGate: "off", codeLineLimit: 800 });
  });
});

describe("IR-CLI-121 AC-6 — the tool is listed as a write tool that only the user's request calls", () => {
  // @req IR-CLI-121 AC-6
  it("takes a plain-string value described from CODE_COMMENT_MODES and an optional dryRun, and nothing else", async () => {
    const tool = await listedTool();
    expect(tool, "set_code_comments is listed").toBeDefined();
    const properties = tool?.inputSchema.properties ?? {};
    expect(Object.keys(properties).sort()).toEqual(["dryRun", "value"]);
    expect(tool?.inputSchema.required).toEqual(["value"]);
    expect(properties.value?.type).toBe("string");
    expect(properties.value?.enum).toBeUndefined();
    for (const value of CODE_COMMENT_MODES) expect((properties.value?.description ?? "").split(/[\s,;:()]+/)).toContain(value);
    expect(isReadOnlyTool(TOOL)).toBe(false);
  });

  // @req IR-CLI-121 AC-6
  it("says it is called only when the user asks and claims no saving", async () => {
    const description = (await listedTool())?.description ?? "";
    expect(description).toContain("only when the user asks");
    expect(description).toContain("docs/spec/steps/state.md");
    expect(description).not.toMatch(/token|faster|speed|saving|save/i);
  });

  // @req IR-CLI-121 AC-6
  it("refuses an undeclared argument and a workspaceRoot, writing nothing", async () => {
    const text = LINES.join("\n");
    const root = await workspace(text);
    const extra = await mcp(root, { value: "off", mode: "sdd" });
    expect(extra.ok).toBe(false);
    expect(extra.error?.code).toBe("USAGE");
    expect(extra.undeclared).toEqual(["mode"]);
    const elsewhere = await mcp(root, { value: "off", workspaceRoot: root });
    expect(elsewhere.error?.code).toBe("MCP_WORKSPACE_ROOT_UNSUPPORTED");
    expect(elsewhere.error?.reason).toBe("workspace-root-unsupported-for-tool");
    expect(await state(root)).toBe(text);
  });
});
