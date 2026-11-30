import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { MCP_READ_DIAGNOSTICS_LIMIT, MCP_READ_DIAGNOSTICS_SENTENCE } from "../../src/mcp/read-diagnostics.js";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// @req FR-MCP-070 AC-4 — the workflow_* readers and get_next_work_order follow the same bound as the
// SRS readers: OG front measured workflow_pipeline_next at 87 K characters, 84 K of them 398 diagnostics.
// The CLI keeps its full list (FR-MCP-023 AC-2 as revised).

const TOOLS = [
  "workflow_pipeline_status",
  "workflow_pipeline_next",
  "workflow_pipeline_tail",
  "workflow_pipeline_compact",
  "workflow_session_status",
  "workflow_worklog_tail",
  "workflow_artifacts_list",
  "workflow_latest_artifact",
  "workflow_resolve_artifact",
  "get_next_work_order"
] as const;

/** 31 lines with an unsupported version: 31 SRS-W055, more than the bound. */
const LINES = 31;

type Answer = Record<string, unknown> & { diagnostics?: unknown[]; diagnosticsTruncation?: { total: number; returned: number; limit: number }; diagnosticsSummary?: { warnings?: number } };

let root: string;
let call: (name: string, args?: Record<string, unknown>) => Promise<Answer>;
let descriptions: Map<string, string>;

beforeAll(async () => {
  root = await copyFixtureWorkspace("valid-basic");
  await mkdir(path.join(root, "kiwi"), { recursive: true });
  const journal = Array.from({ length: LINES }, (_unused, index) => JSON.stringify({ ts: "2026-01-01T00:00:00.000Z", schema_version: "0.1.0", skill: `kiwi-s${index}`, run_id: `r${index}`, status: "TASK_DONE", summary: "x", next_hint: null }));
  await writeFile(path.join(root, "kiwi", "pipeline.jsonl"), `${journal.join("\n")}\n`);
  const sdk = createSdkServer(createMcpServer({ root, rootSource: "server-cwd-discovery" }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await sdk.connect(serverTransport);
  const client = new Client({ name: "fr-mcp-070-ac5", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  call = async (name, args = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text: string }> };
    return JSON.parse(result.content.find((item) => item.type === "text")?.text ?? "{}") as Answer;
  };
  descriptions = new Map((await client.listTools()).tools.map((tool) => [tool.name, tool.description ?? ""]));
});

describe("FR-MCP-070 AC-4 — the workflow readers are bounded like the SRS readers", () => {
  // @req FR-MCP-070 AC-4
  it.each(["workflow_pipeline_status", "workflow_pipeline_next", "workflow_pipeline_tail", "workflow_pipeline_compact"])("%s returns 20 entries, the truncation and the whole count", async (tool) => {
    const answer = await call(tool);
    expect(answer.diagnostics, JSON.stringify(answer).slice(0, 400)).toHaveLength(MCP_READ_DIAGNOSTICS_LIMIT);
    expect(answer.diagnosticsTruncation).toEqual({ total: LINES, returned: MCP_READ_DIAGNOSTICS_LIMIT, limit: MCP_READ_DIAGNOSTICS_LIMIT });
    expect(answer.diagnosticsSummary?.warnings).toBe(LINES);
    const all = await call(tool, { includeAllDiagnostics: true });
    expect(all.diagnostics).toHaveLength(LINES);
    expect(all).not.toHaveProperty("diagnosticsTruncation");
  });

  // @req FR-MCP-070 AC-4
  it("get_next_work_order is bounded too", async () => {
    const answer = await call("get_next_work_order");
    expect((answer.diagnostics ?? []).length).toBeLessThanOrEqual(MCP_READ_DIAGNOSTICS_LIMIT);
    expect(answer.diagnosticsTruncation?.total).toBeGreaterThan(MCP_READ_DIAGNOSTICS_LIMIT);
    const all = await call("get_next_work_order", { includeAllDiagnostics: true });
    expect((all.diagnostics ?? []).length).toBe(answer.diagnosticsTruncation?.total);
  });

  // @req FR-MCP-070 AC-4
  it("compact's verdict and next's hint are judged before the bound", async () => {
    const value = (answer: Answer) => (answer.value ?? {}) as Record<string, unknown>;
    const compact = value(await call("workflow_pipeline_compact"));
    const full = value(await call("workflow_pipeline_compact", { includeAllDiagnostics: true }));
    // Every one of the 31 lines names an unsupported version, so the full judgement blocks.
    expect(full.blocking).toBe(true);
    expect(compact.blocking).toBe(full.blocking);
    expect(compact.outcomeCodes).toEqual(full.outcomeCodes);
    const next = value(await call("workflow_pipeline_next"));
    const nextAll = value(await call("workflow_pipeline_next", { includeAllDiagnostics: true }));
    expect(nextAll).toHaveProperty("nextHint");
    expect(next.nextHint).toEqual(nextAll.nextHint);
  });

  // @req FR-MCP-070 AC-4
  it.each([...TOOLS])("%s declares includeAllDiagnostics and says so in its description", (tool) => {
    expect(descriptions.get(tool)).toContain(MCP_READ_DIAGNOSTICS_SENTENCE);
  });
});

describe("FR-MCP-023 AC-2 — the CLI keeps every entry", () => {
  // @req FR-MCP-023 AC-2
  it("workflow pipeline-status --json lists all 31 with no truncation", async () => {
    const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
    await main(["--root", root, "workflow", "pipeline-status", "--json"], pipes);
    const answer = JSON.parse(pipes.stdout.read()?.toString() ?? "{}") as Answer;
    expect(answer.diagnostics).toHaveLength(LINES);
    expect(answer).not.toHaveProperty("diagnosticsTruncation");
  });
});
