import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// IR-CLI-131 — the pre-commit size gate switch (off by default) and the code line limit (800 by
// default), kept in docs/spec/steps/state.md beside the work mode and the code-comment setting.

type Value = { sizeGate?: string; codeLineLimit?: number; mode?: string; codeComments?: string; written?: boolean };
type Answer = { ok: boolean; value?: Value; error?: { code: string; message: string } };

const STATE = path.join("docs", "spec", "steps", "state.md");
const TABLE = ["| Step | Status | DependsOn | TouchesScope | TouchesReq | Created | Updated |", "| --- | --- | --- | --- | --- | --- | --- |", "| step-a | active | - | ARCH | - | 2026-07-16 | 2026-07-16 |", ""];
const BASE = ["# Step State", "", "Mode: sdd", "", ...TABLE];

async function workspace(lines: string[] | null = BASE): Promise<string> {
  const root = await copyFixtureWorkspace("valid-basic");
  await rm(path.join(root, STATE), { force: true });
  if (lines !== null) {
    await mkdir(path.dirname(path.join(root, STATE)), { recursive: true });
    await writeFile(path.join(root, STATE), lines.join("\n"), "utf8");
  }
  return root;
}

async function cli(root: string, argv: string[], json = true): Promise<{ code: number; stdout: string; answer: Answer }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", root, ...argv, ...(json ? ["--json"] : [])], streams);
  const stdout = streams.stdout.read()?.toString() ?? "";
  return { code, stdout, answer: json ? (JSON.parse(stdout || "{}") as Answer) : { ok: code === 0 } };
}

const mcp = async (root: string, tool: string, args: Record<string, unknown> = {}): Promise<Answer> => (await createMcpServer({ root }).callTool(tool, args)) as Answer;
const state = (root: string): Promise<string> => readFile(path.join(root, STATE), "utf8");
const without = (text: string, prefix: string): string => text.split("\n").filter((line) => !line.startsWith(prefix)).join("\n");

describe("IR-CLI-131 AC-1 — reading the switch and the limit", () => {
  // @req IR-CLI-131 AC-1
  it("reads off and 800 without the lines, with invalid values and without state.md", async () => {
    const cases: (string[] | null)[] = [
      BASE,
      ["Mode: sdd", "Size Gate: On", "Code Line Limit: 0", "", ...TABLE],
      ["Mode: sdd", "Size Gate: yes", "Code Line Limit: -5", "", ...TABLE],
      ["Mode: sdd", "Size Gate:", "Code Line Limit: 1.5", "", ...TABLE],
      ["Mode: sdd", "Code Line Limit: 12abc", "", ...TABLE],
      null
    ];
    for (const lines of cases) {
      const root = await workspace(lines);
      for (const verb of ["gate", "limit"]) {
        const read = await cli(root, ["code-size", verb]);
        expect(read.code).toBe(0);
        expect(read.answer.value).toMatchObject({ sizeGate: "off", codeLineLimit: 800 });
      }
    }
  });

  // @req IR-CLI-131 AC-1
  it("reads on and the limit state.md holds, in human output too", async () => {
    const root = await workspace(["# Step State", "", "Mode: sdd", "Size Gate: on", "Code Line Limit: 500", "", ...TABLE]);
    expect((await cli(root, ["code-size", "gate"])).answer.value).toMatchObject({ sizeGate: "on", codeLineLimit: 500 });
    expect((await cli(root, ["code-size", "gate"], false)).stdout).toMatch(/\bon\b/);
    expect((await cli(root, ["code-size", "limit"], false)).stdout).toMatch(/\b500\b/);
  });
});

describe("IR-CLI-131 AC-2 — writing the switch and the limit", () => {
  // @req IR-CLI-131 AC-2
  it("adds one line each and leaves every other line byte-identical; a second write replaces it", async () => {
    const root = await workspace();
    const before = await state(root);
    const on = await cli(root, ["code-size", "gate", "on"]);
    expect(on.code, on.stdout).toBe(0);
    expect(on.answer.value).toMatchObject({ sizeGate: "on", written: true });
    const limit = await cli(root, ["code-size", "limit", "600"]);
    expect(limit.answer.value).toMatchObject({ codeLineLimit: 600, written: true });
    const after = await state(root);
    expect(after.split("\n").filter((line) => /^(Size Gate|Code Line Limit):/.test(line))).toEqual(["Size Gate: on", "Code Line Limit: 600"]);
    expect(without(without(after, "Size Gate:"), "Code Line Limit:")).toBe(before);
    const tableAt = after.split("\n").findIndex((line) => line.startsWith("| Step |"));
    expect(after.split("\n").findIndex((line) => line.startsWith("Size Gate:"))).toBeLessThan(tableAt);
    await cli(root, ["code-size", "gate", "off"]);
    await cli(root, ["code-size", "limit", "900"]);
    const again = await state(root);
    expect(again.split("\n").filter((line) => /^(Size Gate|Code Line Limit):/.test(line))).toEqual(["Size Gate: off", "Code Line Limit: 900"]);
    expect(without(without(again, "Size Gate:"), "Code Line Limit:")).toBe(before);
  });

  // @req IR-CLI-131 AC-2
  it("a dry run reports the value and writes nothing", async () => {
    const root = await workspace();
    const before = await state(root);
    const dry = await cli(root, ["code-size", "gate", "on", "--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.answer.value).toMatchObject({ sizeGate: "on", written: false });
    expect((await cli(root, ["code-size", "limit", "300", "--dry-run"])).answer.value).toMatchObject({ codeLineLimit: 300, written: false });
    expect(await state(root)).toBe(before);
  });
});

describe("IR-CLI-131 AC-3 — values outside the set, and no state.md", () => {
  // @req IR-CLI-131 AC-3
  it("refuses another gate value or a limit that is not a positive integer with USAGE naming it, and writes nothing", async () => {
    const root = await workspace();
    const before = await state(root);
    for (const argv of [["gate", "On"], ["gate", "yes"], ["limit", "0"], ["limit", "-3"], ["limit", "1.5"], ["limit", "12abc"], ["limit", "99999999999999999999"]]) {
      const refused = await cli(root, ["code-size", ...argv]);
      expect(refused.code, argv.join(" ")).toBe(2);
      expect(refused.answer.error?.code).toBe("USAGE");
      expect(refused.answer.error?.message).toContain(argv[1] as string);
    }
    expect(await state(root)).toBe(before);
  });

  // @req IR-CLI-131 AC-3
  it("refuses a write with NOT_FOUND when state.md does not exist, as speckiwi mode does", async () => {
    const root = await workspace(null);
    const gate = await cli(root, ["code-size", "gate", "on"]);
    const mode = await cli(root, ["mode", "tdd"]);
    expect(gate.answer.error?.code).toBe("NOT_FOUND");
    expect(gate.code).toBe(mode.code);
    expect((await cli(root, ["code-size", "limit", "500"])).answer.error?.code).toBe("NOT_FOUND");
  });
});

describe("IR-CLI-131 AC-4 — get_work_mode and speckiwi mode report them, and the other writers keep them", () => {
  // @req IR-CLI-131 AC-4
  it("returns sizeGate and codeLineLimit beside mode and codeComments, and set_work_mode and comments keep the lines", async () => {
    const root = await workspace();
    expect((await mcp(root, "get_work_mode")).value).toEqual({ mode: "sdd", codeComments: "on", sizeGate: "off", codeLineLimit: 800 });
    await cli(root, ["code-size", "gate", "on"]);
    await cli(root, ["code-size", "limit", "650"]);
    expect((await mcp(root, "get_work_mode")).value).toEqual({ mode: "sdd", codeComments: "on", sizeGate: "on", codeLineLimit: 650 });
    expect((await cli(root, ["mode"])).answer.value).toEqual({ mode: "sdd", codeComments: "on", sizeGate: "on", codeLineLimit: 650 });
    expect((await mcp(root, "set_work_mode", { mode: "tdd", activeTask: "t-1" })).ok).toBe(true);
    expect((await cli(root, ["comments", "off"])).code).toBe(0);
    expect((await cli(root, ["mode", "wait"])).code).toBe(0);
    const lines = (await state(root)).split("\n");
    expect(lines).toContain("Size Gate: on");
    expect(lines).toContain("Code Line Limit: 650");
    expect((await mcp(root, "get_work_mode")).value).toEqual({ mode: "wait", codeComments: "off", sizeGate: "on", codeLineLimit: 650 });
  });

  // @req IR-CLI-131 AC-4
  it("reads off and 800 from get_work_mode without state.md", async () => {
    const root = await workspace(null);
    expect((await mcp(root, "get_work_mode")).value).toEqual({ mode: "wait", codeComments: "on", sizeGate: "off", codeLineLimit: 800 });
  });
});

describe("IR-CLI-131 AC-5 — the MCP write tool", () => {
  // @req IR-CLI-131 AC-5
  it("writes, previews and refuses through the same core as the CLI", async () => {
    const root = await workspace();
    const before = await state(root);
    expect((await mcp(root, "set_code_size", { gate: "on", limit: 700, dryRun: true })).value).toMatchObject({ sizeGate: "on", codeLineLimit: 700, written: false });
    expect(await state(root)).toBe(before);
    const both = await mcp(root, "set_code_size", { gate: "on", limit: 700 });
    expect(both.value).toMatchObject({ sizeGate: "on", codeLineLimit: 700, written: true });
    expect((await cli(root, ["code-size", "gate"])).answer.value).toMatchObject({ sizeGate: "on", codeLineLimit: 700 });
    expect((await mcp(root, "set_code_size", { limit: 750 })).value).toMatchObject({ sizeGate: "on", codeLineLimit: 750 });
    for (const args of [{}, { gate: "maybe" }, { limit: 0 }, { limit: 2.5 }, { gate: "on", extra: 1 }, { gate: "on", workspaceRoot: root }]) {
      const refused = await mcp(root, "set_code_size", args);
      expect(refused.ok, JSON.stringify(args)).toBe(false);
    }
    expect((await mcp(root, "set_code_size", {})).error?.code).toBe("USAGE");
  });

  // @req IR-CLI-131 AC-5
  it("lists set_code_size as a write tool whose description says the agent calls it only when the user asks", async () => {
    const sdk = createSdkServer(createMcpServer({ root: process.cwd(), rootSource: "server-cwd-discovery" }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await sdk.connect(serverTransport);
    const client = new Client({ name: "ir-cli-131", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    const tools = await client.listTools();
    await client.close();
    const tool = tools.tools.find((candidate) => candidate.name === "set_code_size");
    expect(tool?.annotations?.readOnlyHint).toBe(false);
    expect(tool?.description).toMatch(/only when the user asks/);
  });
});
