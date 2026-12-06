import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { diagnoseRequirementIdCollisions } from "../../src/core/mutation/repair-requirement-id.js";
import { resolveProjectRoot } from "../../src/core/project-root.js";
import { createMcpServer, createSdkServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// IR-CLI-128 — issue #57: repairing a three-way collision, `--rename` given twice planned only the
// last occurrence and said ok. A non-variadic commander option keeps its last value in silence.

const ARCH = "docs/spec/10.product-architecture.srs.md";
const DUP = "FR-ARCH-001";
const NEW = "FR-ARCH-020";

function block(title: string): string[] {
  return [
    `### ${DUP} — ${title}`,
    "",
    "| Field | Value |",
    "| --- | --- |",
    "| Type | functional |",
    "| Target | v1.0.0 |",
    "| Status | planned |",
    "",
    "#### Requirement",
    `${title}.`,
    "#### Acceptance Criteria",
    "- [ ] AC-1: one",
    ""
  ];
}

const ARCH_TEXT = ["# Product Architecture", "", "## 4. Requirements", "", ...block("First"), ...block("Second"), ...block("Third")].join("\n");

interface Occurrence {
  filePath: string;
  headingLine: number;
  blockHash: string;
}

async function threeWay(): Promise<{ rootPath: string; occurrences: Occurrence[] }> {
  const rootPath = await copyFixtureWorkspace("duplicate-id");
  await writeFile(path.join(rootPath, ARCH), ARCH_TEXT, "utf8");
  const group = (await diagnoseRequirementIdCollisions(await resolveProjectRoot(rootPath))).value.groups.find((item) => item.duplicateId === DUP);
  expect(group?.occurrences.length).toBe(3);
  return { rootPath, occurrences: group?.occurrences ?? [] };
}

const at = (o: Occurrence) => `${o.filePath}:${o.headingLine}:${o.blockHash}`;

type Envelope = { ok: boolean; value?: Record<string, unknown>; error?: { code: string; message: string } };

async function cli(rootPath: string, args: string[]): Promise<{ code: number; envelope: Envelope; text: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", rootPath, "repair", "requirement-id-collisions", "plan", ...args, "--json"], streams);
  const out = streams.stdout.read()?.toString() ?? "";
  const err = streams.stderr.read()?.toString() ?? "";
  return { code, envelope: (out ? JSON.parse(out) : {}) as Envelope, text: `${out}${err}` };
}

describe("IR-CLI-128 AC-1 — a second --rename is refused, not dropped", () => {
  // @req IR-CLI-128 AC-1
  it("exits with a usage error, writes no plan, and says how a three-way group is repaired", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, first, second] = occurrences as [Occurrence, Occurrence, Occurrence];
    const answer = await cli(rootPath, [
      "--duplicate-id", DUP, "--keep", at(keep), "--rename", at(first), "--rename", at(second),
      "--replacement-id", NEW, "--write-plan", "repair/plan.json"
    ]);
    expect(answer.code).toBe(2);
    expect(answer.text).toContain("--rename was given more than once");
    expect(answer.text).toContain("one plan renames one occurrence");
    expect(answer.text).toContain("plan and apply one rename at a time");
    expect(answer.text).toContain("pendingDuplicateGroups");
    expect(existsSync(path.join(rootPath, "repair", "plan.json"))).toBe(false);
  });
});

describe("IR-CLI-128 AC-2 — every single-value option is taken once", () => {
  // @req IR-CLI-128 AC-2
  it("refuses --duplicate-id, --keep and --replacement-id given twice, naming the option", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, rename, other] = occurrences as [Occurrence, Occurrence, Occurrence];
    const base = { "--duplicate-id": [DUP], "--keep": [at(keep)], "--rename": [at(rename)], "--replacement-id": [NEW] };
    for (const [option, second] of [["--duplicate-id", DUP], ["--keep", at(other)], ["--replacement-id", "FR-ARCH-021"]] as const) {
      const args = Object.entries({ ...base, [option]: [...base[option], second] }).flatMap(([flag, values]) => values.flatMap((value) => [flag, value]));
      const answer = await cli(rootPath, args);
      expect(answer.code, option).toBe(2);
      expect(answer.text, option).toContain(`${option} was given more than once`);
    }
  });

  // @req IR-CLI-128 AC-2
  it("refuses --write-plan given twice and writes neither file", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, rename] = occurrences as [Occurrence, Occurrence];
    const answer = await cli(rootPath, [
      "--duplicate-id", DUP, "--keep", at(keep), "--rename", at(rename), "--replacement-id", NEW,
      "--write-plan", "repair/a.json", "--write-plan", "repair/b.json"
    ]);
    expect(answer.code).toBe(2);
    expect(answer.text).toContain("--write-plan was given more than once");
    expect(existsSync(path.join(rootPath, "repair", "a.json"))).toBe(false);
    expect(existsSync(path.join(rootPath, "repair", "b.json"))).toBe(false);
  });

  // @req IR-CLI-128 AC-2
  it("refuses --replacement-id together with --allocate-next instead of ignoring one", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, rename] = occurrences as [Occurrence, Occurrence];
    const answer = await cli(rootPath, ["--duplicate-id", DUP, "--keep", at(keep), "--rename", at(rename), "--replacement-id", NEW, "--allocate-next"]);
    expect(answer.code).toBe(2);
    expect(answer.text).toContain("--replacement-id and --allocate-next");
  });

  // @req IR-CLI-128 AC-2
  it("apply refuses --plan given twice", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, rename] = occurrences as [Occurrence, Occurrence];
    expect((await cli(rootPath, ["--duplicate-id", DUP, "--keep", at(keep), "--rename", at(rename), "--replacement-id", NEW, "--write-plan", "repair/a.json"])).code).toBe(0);
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    const code = await main(["--root", rootPath, "repair", "requirement-id-collisions", "apply", "--plan", "repair/a.json", "--plan", "repair/a.json", "--dry-run", "--json"], streams);
    const text = `${streams.stdout.read()?.toString() ?? ""}${streams.stderr.read()?.toString() ?? ""}`;
    expect(code).toBe(2);
    expect(text).toContain("--plan was given more than once");
  });

  // @req IR-CLI-128 AC-2
  it("plans as before when each single-value option is given once", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, rename] = occurrences as [Occurrence, Occurrence];
    const answer = await cli(rootPath, ["--duplicate-id", DUP, "--keep", at(keep), "--rename", at(rename), "--replacement-id", NEW]);
    expect(answer.code).toBe(0);
    expect(answer.envelope.ok).toBe(true);
    expect(JSON.stringify(answer.envelope.value)).toContain(NEW);
  });
});

describe("IR-CLI-128 AC-4 — a plan path outside the workspace is refused with where to write it", () => {
  // @req IR-CLI-128 AC-4
  it("says to write the plan inside the workspace and delete it before committing", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, rename] = occurrences as [Occurrence, Occurrence];
    for (const target of [path.join(rootPath, "..", "plan.json"), "../plan.json"]) {
      const answer = await cli(rootPath, ["--duplicate-id", DUP, "--keep", at(keep), "--rename", at(rename), "--replacement-id", NEW, "--write-plan", target]);
      expect(answer.code, target).toBe(2);
      expect(answer.text, target).toContain("plan path must be a workspace-relative path without traversal");
      expect(answer.text, target).toContain("write it inside the workspace, such as repair/plan.json, and delete it before you commit");
    }
  });
});

describe("IR-CLI-128 AC-3 — MCP takes one occurrence, not a list", () => {
  async function plan(rootPath: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }> {
    const sdk = createSdkServer(createMcpServer({ root: rootPath, rootSource: "server-cwd-discovery" }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await sdk.connect(serverTransport);
    const client = new Client({ name: "ir-cli-128", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    try {
      const result = (await client.callTool({ name: "plan_requirement_id_collision_repair", arguments: args })) as { isError?: boolean; content: Array<{ type: string; text: string }> };
      return { isError: result.isError, text: result.content.map((item) => item.text).join("\n") };
    } catch (error) {
      return { isError: true, text: String(error) };
    } finally {
      await client.close();
    }
  }

  // @req IR-CLI-128 AC-3
  it("refuses a rename or a keep given as a list", async () => {
    const { rootPath, occurrences } = await threeWay();
    const [keep, first, second] = occurrences as [Occurrence, Occurrence, Occurrence];
    for (const args of [
      { duplicateId: DUP, keep, rename: [first, second], replacementId: NEW },
      { duplicateId: DUP, keep: [keep, second], rename: first, replacementId: NEW }
    ]) {
      const answer = await plan(rootPath, args);
      const refused = answer.isError === true || /"ok":\s*false/.test(answer.text);
      expect(refused, answer.text).toBe(true);
      expect(answer.text).not.toContain(NEW);
    }
  });
});
