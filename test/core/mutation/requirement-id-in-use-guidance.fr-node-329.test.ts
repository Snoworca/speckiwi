import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import { addRequirement, type AddRequirementInput } from "../../../src/core/mutation/add-requirement.js";
import {
  REQUIREMENT_ID_FORWARD_REFERENCE_HINT,
  REQUIREMENT_ID_IN_USE_REASON,
  REQUIREMENT_ID_MENTION_KINDS,
  REQUIREMENT_ID_OPTION_NOTE
} from "../../../src/core/mutation/requirement-id-availability.js";
import { updateStatus } from "../../../src/core/mutation/update-status.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { createMcpServer, createSdkServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-329 — a caller-chosen id that another requirement's text already mentions stays refused
// (FR-NODE-312 AC-1, FR-NODE-316), and the refusal now says what kind of mention it found, lists every
// one, says why a mentioned number cannot be chosen, and gives the order that works. A node-log session
// (2026-11-29) wrote forward references first and met only "it already appears at <file>:<line>".

const SPEC = path.join("docs", "spec", "10.product-architecture.srs.md");

function input(extra: Partial<AddRequirementInput> & Record<string, unknown> = {}): AddRequirementInput {
  return {
    type: "functional",
    scope: "ARCH",
    target: "v1.0.0",
    title: "Chosen id",
    statement: "SpecKiwi SHALL keep the requirement.",
    acceptanceCriteria: ["The requirement can be listed."],
    stability: "evolving",
    ...extra
  } as AddRequirementInput;
}

/** The fixture with `mentions` lines of prose naming `id` in FR-ARCH-001's Rationale. */
async function mentioned(id: string, mentions: number): Promise<string> {
  const rootPath = await copyFixtureWorkspace("mutation-target");
  const file = path.join(rootPath, SPEC);
  const lines = Array.from({ length: mentions }, (_unused, index) => `Exposed later by ${id} (note ${index + 1}).`);
  const text = await readFile(file, "utf8");
  const next = text.replace("Mutation tests need a stable target.", ["Mutation tests need a stable target.", ...lines].join("\n\n"));
  expect(next).not.toBe(text);
  await writeFile(file, next, "utf8");
  return rootPath;
}

type Mention = { filePath: string; line: number; kind: string; excerpt: string };

/** The mentions the SRS-E002 diagnostic of a refusal carries in its details. */
function mentionsOf(result: { error?: unknown; diagnostics?: unknown }): Mention[] {
  type Entry = { code: string; details?: { mentions?: Mention[] } };
  // The core result carries the diagnostics on the error; the MCP and CLI envelopes carry them at top level.
  const error = result.error as { diagnostics?: Entry[] } | undefined;
  const all = [...(error?.diagnostics ?? []), ...((result.diagnostics as Entry[] | undefined) ?? [])];
  return all.find((item) => item.code === "SRS-E002")?.details?.mentions ?? [];
}

describe("FR-NODE-329 AC-1 — the refusal names the kind and the excerpt of the mention", () => {
  // @req FR-NODE-329 AC-1
  it("is a closed vocabulary of three kinds", () => {
    expect([...REQUIREMENT_ID_MENTION_KINDS]).toEqual(["heading", "discarded-heading", "text"]);
  });

  // @req FR-NODE-329 AC-1 AC-5
  it("a text-only mention is still refused in-use, and the message names it as text with its line", async () => {
    const rootPath = await mentioned("FR-ARCH-090", 1);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-090" }));
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message.startsWith("Requirement ID FR-ARCH-090 is not available (check: in-use)")).toBe(true);
    expect(result.error?.message).toContain("text mention");
    expect(result.error?.message).toContain("Exposed later by FR-ARCH-090 (note 1).");
    const [mention] = mentionsOf(result);
    expect(mention).toMatchObject({ filePath: SPEC.split(path.sep).join("/"), kind: "text", excerpt: "Exposed later by FR-ARCH-090 (note 1)." });
  });

  // @req FR-NODE-329 AC-1
  it("a live heading is named as a heading", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-001" }));
    expect(mentionsOf(result)[0]).toMatchObject({ kind: "heading", line: 29 });
    expect(result.error?.message).toContain("heading");
  });

  // @req FR-NODE-329 AC-1
  it("a discarded block's heading is named as a discarded heading", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const root = await resolveProjectRoot(rootPath);
    expect((await addRequirement(root, input({ requirementId: "FR-ARCH-091" }))).ok).toBe(true);
    const discarded = await updateStatus(root, { id: "FR-ARCH-091", status: "discarded", reason: "fixture" });
    expect(discarded.ok, JSON.stringify(discarded.error)).toBe(true);
    const result = await addRequirement(root, input({ requirementId: "FR-ARCH-091" }));
    expect(mentionsOf(result).map((item) => item.kind)).toContain("discarded-heading");
  });
});

describe("FR-NODE-329 AC-1 AC-4 — a heading that only names the number is a text mention", () => {
  // Verification round 1: another block's heading that names the future id was reported as a heading,
  // so the message read as if the number were declared and the create-first order was left out.
  // @req FR-NODE-329 AC-1 AC-4
  it("a heading line whose own id is another number names the id as text and gives the order", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const file = path.join(rootPath, SPEC);
    const text = await readFile(file, "utf8");
    const next = text.replace("### FR-ARCH-001 — Mutable requirement", "### FR-ARCH-001 — Mutable requirement, split into FR-ARCH-090 later");
    expect(next).not.toBe(text);
    await writeFile(file, next, "utf8");
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-090" }));
    expect(mentionsOf(result)).toEqual([expect.objectContaining({ kind: "text", line: 29 })]);
    expect(result.error?.message).toContain(REQUIREMENT_ID_FORWARD_REFERENCE_HINT);
  });
});

describe("FR-NODE-329 AC-1 — only a parsed block's own heading is a heading", () => {
  // Verification round 2: a title line that starts with the number but is no requirement block (a
  // sub-heading in a Rationale, a fenced example, a plain section title) was named a heading. The rule
  // that closes the family: the parser decides what a block heading is, not a pattern here.
  // @req FR-NODE-329 AC-1 AC-4
  it.each(["#### FR-ARCH-090 split plan", "## FR-ARCH-090 planning notes"])("%s is a text mention", async (title) => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const file = path.join(rootPath, SPEC);
    const text = await readFile(file, "utf8");
    const next = text.replace("Mutation tests need a stable target.", `Mutation tests need a stable target.\n\n${title}\n\nNotes.`);
    expect(next).not.toBe(text);
    await writeFile(file, next, "utf8");
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-090" }));
    expect(mentionsOf(result).map((item) => item.kind)).toEqual(["text"]);
    expect(result.error?.message).toContain(REQUIREMENT_ID_FORWARD_REFERENCE_HINT);
  });
});

describe("FR-NODE-329 AC-2 — every mention is listed, the message shows the first few", () => {
  // @req FR-NODE-329 AC-2
  it("lists all five mentions and the message says how many more there are", async () => {
    const rootPath = await mentioned("FR-ARCH-090", 5);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-090" }));
    expect(mentionsOf(result).map((item) => item.excerpt)).toEqual([1, 2, 3, 4, 5].map((n) => `Exposed later by FR-ARCH-090 (note ${n}).`));
    expect(result.error?.message).toContain("note 3");
    expect(result.error?.message).not.toContain("note 4");
    expect(result.error?.message).toContain("and 2 more");
  });
});

describe("FR-NODE-329 AC-3 AC-4 — why, and the order that works", () => {
  // @req FR-NODE-329 AC-3 AC-4
  it("a text-only refusal carries the reason and the create-first order", async () => {
    const rootPath = await mentioned("FR-ARCH-090", 1);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-090" }));
    expect(result.error?.message).toContain(REQUIREMENT_ID_IN_USE_REASON);
    expect(result.error?.message).toContain(REQUIREMENT_ID_FORWARD_REFERENCE_HINT);
    expect(REQUIREMENT_ID_FORWARD_REFERENCE_HINT).toMatch(/create .* first/u);
    expect(REQUIREMENT_ID_FORWARD_REFERENCE_HINT).toMatch(/A, then B .*A.*then add .*B.* to A/u);
  });

  // @req FR-NODE-329 AC-4
  it("a refusal that holds a heading carries the reason but not the forward-reference order", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-001" }));
    expect(result.error?.message).toContain(REQUIREMENT_ID_IN_USE_REASON);
    expect(result.error?.message).not.toContain(REQUIREMENT_ID_FORWARD_REFERENCE_HINT);
  });
});

describe("FR-NODE-329 AC-5 — the verdict and the allocator do not change", () => {
  // @req FR-NODE-329 AC-5
  it("allocation still skips a mentioned number", async () => {
    const rootPath = await mentioned("FR-ARCH-002", 1);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input());
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value?.requirementId).toBe("FR-ARCH-003");
  });
});

async function cli(rootPath: string, args: readonly string[]): Promise<{ out: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(["--root", rootPath, ...args], streams);
  return { out: streams.stdout.read()?.toString() ?? "" };
}

describe("FR-NODE-329 AC-6 — CLI and MCP say the same, and both option texts carry the note", () => {
  // @req FR-NODE-329 AC-6
  it("refuses with the same message and mentions through CLI and MCP", async () => {
    const rootPath = await mentioned("FR-ARCH-090", 2);
    const viaCli = JSON.parse(
      (await cli(rootPath, ["add-requirement", "--type", "functional", "--scope", "ARCH", "--target", "v1.0.0", "--title", "Via CLI", "--statement", "SpecKiwi SHALL keep it.", "--ac", "The requirement can be listed.", "--requirement-id", "FR-ARCH-090", "--json"])).out
    ) as { error?: { message: string }; diagnostics?: unknown };
    const viaMcp = (await createMcpServer({ root: rootPath }).callTool("add_requirement", {
      type: "functional",
      scope: "ARCH",
      target: "v1.0.0",
      title: "Via MCP",
      requirement: "SpecKiwi SHALL keep it.",
      acceptanceCriteria: ["The requirement can be listed."],
      requirementId: "FR-ARCH-090"
    })) as { error?: { message: string }; diagnostics?: unknown };
    expect(viaMcp.error?.message).toBe(viaCli.error?.message);
    expect(mentionsOf(viaMcp)).toEqual(mentionsOf(viaCli));
    expect(mentionsOf(viaCli)).toHaveLength(2);
  });

  // @req FR-NODE-329 AC-6
  it("the CLI help and the MCP requirementId description carry the same note", async () => {
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    await main(["add-requirement", "--help"], streams);
    expect((streams.stdout.read()?.toString() ?? "").replace(/\s+/g, " ")).toContain(REQUIREMENT_ID_OPTION_NOTE);
    const sdk = createSdkServer(createMcpServer({ root: process.cwd(), rootSource: "server-cwd-discovery" }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await sdk.connect(serverTransport);
    const client = new Client({ name: "fr-node-329", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    const tools = await client.listTools();
    await client.close();
    const schema = tools.tools.find((tool) => tool.name === "add_requirement")?.inputSchema as { properties?: Record<string, { description?: string }> };
    expect(schema.properties?.requirementId?.description).toContain(REQUIREMENT_ID_OPTION_NOTE);
    expect(REQUIREMENT_ID_OPTION_NOTE).toMatch(/already mentions/u);
  });
});
