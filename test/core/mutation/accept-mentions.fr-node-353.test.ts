import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import { addRequirement, type AddRequirementInput } from "../../../src/core/mutation/add-requirement.js";
import { checkRequirementIdAvailable } from "../../../src/core/mutation/requirement-id-availability.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-353 — GitHub issue 71: a caller who wrote a forward reference to the requirement it is
// about to create had to remove the mention, create the requirement and restore the mention. The caller
// now names each mention it has checked, by position, and add_requirement accepts exactly those: text
// lines inside another requirement block. Every other mention keeps refusing the number.

const SPEC = "docs/spec/10.product-architecture.srs.md";
const INDEX = "docs/spec/00.index.md";
const RATIONALE_LINE = 50;
const CRITERION_LINE = 55;
const OVERVIEW_LINE = 11;

function input(extra: Partial<AddRequirementInput> = {}): AddRequirementInput {
  return {
    type: "functional",
    scope: "ARCH",
    target: "v1.0.0",
    title: "Chosen id",
    statement: "SpecKiwi SHALL keep the requirement.",
    acceptanceCriteria: ["The requirement can be listed."],
    stability: "evolving",
    requirementId: "FR-ARCH-090",
    ...extra
  } as AddRequirementInput;
}

/** The fixture with FR-ARCH-090 written into the lines `edits` replace. */
async function workspace(edits: ReadonlyArray<readonly [string, string]>, file = SPEC): Promise<string> {
  const rootPath = await copyFixtureWorkspace("mutation-target");
  const full = path.join(rootPath, file);
  let text = await readFile(full, "utf8");
  for (const [from, to] of edits) {
    const next = text.replace(from, to);
    expect(next, `fixture line ${from}`).not.toBe(text);
    text = next;
  }
  await writeFile(full, text, "utf8");
  return rootPath;
}

const IN_RATIONALE = ["Mutation tests need a stable target.", "Mutation tests need a stable target. FR-ARCH-090 follows."] as const;
const IN_CRITERIA = ["- [ ] AC-2: Evidence can be added.", "- [ ] AC-2: Evidence can be added, as FR-ARCH-090 does."] as const;
const IN_OVERVIEW = ["Mutation architecture scope.", "Mutation architecture scope, see FR-ARCH-090."] as const;
const at = (line: number, file = SPEC) => `${file}:${line}`;

async function headings(rootPath: string): Promise<string[]> {
  return (await readFile(path.join(rootPath, SPEC), "utf8")).split(/\r?\n/).filter((line) => line.startsWith("### FR-ARCH-"));
}

async function cli(rootPath: string, args: string[]): Promise<{ ok: boolean; error?: { code: string; message: string }; value?: Record<string, unknown>; diagnostics?: unknown[] }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(["--root", rootPath, ...args, "--json"], streams);
  return JSON.parse(streams.stdout.read()?.toString() ?? "{}");
}

const CLI_BASE = ["add-requirement", "--type", "functional", "--scope", "ARCH", "--target", "v1.0.0", "--title", "Chosen id", "--statement", "SpecKiwi SHALL keep the requirement.", "--ac", "The requirement can be listed.", "--stability", "evolving", "--requirement-id", "FR-ARCH-090"];

async function mcp(rootPath: string, extra: Record<string, unknown>): Promise<{ ok: boolean; error?: { code: string; message: string }; value?: Record<string, unknown> }> {
  return (await createMcpServer({ root: rootPath }).callTool("add_requirement", {
    type: "functional",
    scope: "ARCH",
    target: "v1.0.0",
    title: "Chosen id",
    requirement: "SpecKiwi SHALL keep the requirement.",
    acceptanceCriteria: ["The requirement can be listed."],
    stability: "evolving",
    requirementId: "FR-ARCH-090",
    ...extra
  })) as { ok: boolean; error?: { code: string; message: string }; value?: Record<string, unknown> };
}

describe("FR-NODE-353 AC-1 — every mention a listed text line inside another block: the id is written", () => {
  it("FR-NODE-353 AC-1: a listed Rationale mention is accepted and reported", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE)] }));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value).toMatchObject({ requirementId: "FR-ARCH-090", written: true, idSource: "caller" });
    expect(result.value?.acceptedMentions).toEqual([{ filePath: SPEC, line: RATIONALE_LINE, kind: "text", excerpt: "Mutation tests need a stable target. FR-ARCH-090 follows." }]);
    expect(result.value?.idNotice).toContain(`The mentions at ${at(RATIONALE_LINE)} were accepted and now refer to FR-ARCH-090.`);
    expect(await headings(rootPath)).toContain("### FR-ARCH-090 — Chosen id");
  });

  it("FR-NODE-353 AC-1: two listed mentions in one block are both accepted, in line order", async () => {
    const rootPath = await workspace([IN_RATIONALE, IN_CRITERIA]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(CRITERION_LINE), at(RATIONALE_LINE)] }));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect((result.value?.acceptedMentions as Array<{ line: number }>).map((mention) => mention.line)).toEqual([RATIONALE_LINE, CRITERION_LINE]);
  });

  it("FR-NODE-353 AC-1: a position written with backslashes names the same line", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE).replace(/\//g, "\\")] }));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
  });
});

describe("FR-NODE-353 AC-2 — a mention that cannot be accepted keeps the refusal, with a reason for each", () => {
  it("FR-NODE-353 AC-2: an unlisted mention is refused in-use, MUTATION_DENIED, SRS-E002, and named", async () => {
    const rootPath = await workspace([IN_RATIONALE, IN_CRITERIA]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE)] }));
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("MUTATION_DENIED");
    const message = result.error?.message ?? "";
    expect(message.startsWith("Requirement ID FR-ARCH-090 is not available (check: in-use)")).toBe(true);
    expect(message).toContain(`Not accepted: ${at(CRITERION_LINE)} (not listed in acceptMentions).`);
    expect(message).not.toContain(`${at(RATIONALE_LINE)} (not listed`);
    expect(result.diagnostics?.map((entry) => entry.code)).toContain("SRS-E002");
    expect(await headings(rootPath)).toEqual(["### FR-ARCH-001 — Mutable requirement"]);
  });

  it("FR-NODE-353 AC-2: a listed heading is refused as a heading", async () => {
    const rootPath = await workspace([]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-001", acceptMentions: [at(29)] }));
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${at(29)} (a heading).`);
  });

  it("FR-NODE-353 AC-2: a listed discarded heading is refused as a discarded heading", async () => {
    const rootPath = await workspace([["| Status | planned |", "| Status | discarded |"]]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: "FR-ARCH-001", acceptMentions: [at(29)] }));
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${at(29)} (a discarded heading).`);
  });

  it("FR-NODE-353 AC-2: a listed mention on another block's heading line is refused as another requirement's heading", async () => {
    const rootPath = await workspace([["### FR-ARCH-001 — Mutable requirement", "### FR-ARCH-001 — Mutable requirement before FR-ARCH-090"]]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(29)] }));
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${at(29)} (another requirement's heading).`);
  });

  it("FR-NODE-353 AC-2: a listed mention outside every requirement block is refused", async () => {
    const rootPath = await workspace([IN_OVERVIEW]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(OVERVIEW_LINE)] }));
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${at(OVERVIEW_LINE)} (outside every requirement block).`);
  });

  it("FR-NODE-353 AC-2: a listed mention in the index is refused as outside every requirement block", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const index = path.join(rootPath, INDEX);
    const lines = (await readFile(index, "utf8")).split("\n");
    lines.push("", "FR-ARCH-090 is planned.", "");
    await writeFile(index, lines.join("\n"), "utf8");
    const line = lines.indexOf("FR-ARCH-090 is planned.") + 1;
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(line, INDEX)] }));
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${at(line, INDEX)} (outside every requirement block).`);
  });

  it("FR-NODE-353 AC-2: the SRS-E002 details give each mention its reason", async () => {
    const rootPath = await workspace([IN_RATIONALE, IN_OVERVIEW]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE)] }));
    const entry = result.diagnostics?.find((candidate) => candidate.code === "SRS-E002") as { details?: { mentions?: Array<{ line: number; notAccepted?: string }> } } | undefined;
    expect(entry?.details?.mentions?.map((mention) => [mention.line, mention.notAccepted])).toEqual([
      [OVERVIEW_LINE, "outside every requirement block"],
      [RATIONALE_LINE, undefined]
    ]);
  });
});

describe("FR-NODE-353 AC-3 — a list that names no mention, or comes without requirementId, is a usage error", () => {
  it("FR-NODE-353 AC-3: a listed position that does not mention the number is USAGE", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE), at(46)] }));
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain(`acceptMentions names ${at(46)}, which does not mention FR-ARCH-090`);
    expect(await headings(rootPath)).toEqual(["### FR-ARCH-001 — Mutable requirement"]);
  });

  it("FR-NODE-353 AC-3: a listed position when the number has no mention at all is USAGE", async () => {
    const rootPath = await workspace([]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE)] }));
    expect(result.error?.code).toBe("USAGE");
  });

  it("FR-NODE-353 AC-1: a position written with a leading ./ names the same line", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [`./${at(RATIONALE_LINE)}`] }));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
  });

  it("FR-NODE-353 AC-3: a position that is not relative to the project root is USAGE and says positions are", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const absolute = `${path.join(rootPath, SPEC).replace(/\\/g, "/")}:${RATIONALE_LINE}`;
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [absolute] }));
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain("relative to the project root");
  });

  it("FR-NODE-353 AC-5: an empty acceptMentions is the same as none, with or without requirementId", async () => {
    const withId = await workspace([IN_RATIONALE]);
    const plain = await addRequirement(await resolveProjectRoot(withId), input());
    const empty = await addRequirement(await resolveProjectRoot(await workspace([IN_RATIONALE])), input({ acceptMentions: [] }));
    expect(empty.error?.message).toBe(plain.error?.message);
    const allocated = await addRequirement(await resolveProjectRoot(await workspace([])), input({ requirementId: undefined, acceptMentions: [] }));
    expect(allocated.ok, JSON.stringify(allocated.error)).toBe(true);
  });

  it("FR-NODE-353 AC-3: an entry that is not <filePath>:<line> is USAGE", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [SPEC] }));
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain("acceptMentions entries are <filePath>:<line>");
  });

  it("FR-NODE-353 AC-3: acceptMentions without requirementId is USAGE and nothing is allocated", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: undefined, acceptMentions: [at(RATIONALE_LINE)] }));
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain("acceptMentions needs requirementId");
    expect(await headings(rootPath)).toEqual(["### FR-ARCH-001 — Mutable requirement"]);
  });
});

describe("FR-NODE-353 AC-5 — without the list nothing changes, and no other path takes it", () => {
  it("FR-NODE-353 AC-5: without acceptMentions a text mention is refused exactly as before", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input());
    const plain = checkRequirementIdAvailable(await parseWorkspace(await resolveProjectRoot(rootPath)), { id: "FR-ARCH-090", type: "functional", scope: "ARCH" });
    expect(plain.ok).toBe(false);
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toBe(plain.ok ? "" : plain.message);
    expect(result.error?.message).not.toContain("Not accepted");
  });

  it("FR-NODE-353 AC-5: allocation without a chosen id still skips a number a text line mentions", async () => {
    const rootPath = await workspace([["Mutation tests need a stable target.", "Mutation tests need a stable target. FR-ARCH-002 follows."]]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ requirementId: undefined }));
    expect(result.value?.requirementId).toBe("FR-ARCH-003");
  });
});

describe("FR-NODE-353 AC-6 — CLI and MCP give the same result, and a dry run checks without writing", () => {
  it("FR-NODE-353 AC-6: CLI --accept-mention (repeatable) and MCP acceptMentions accept the same mentions", async () => {
    const viaCli = await cli(await workspace([IN_RATIONALE, IN_CRITERIA]), [...CLI_BASE, "--accept-mention", at(RATIONALE_LINE), "--accept-mention", at(CRITERION_LINE)]);
    const viaMcp = await mcp(await workspace([IN_RATIONALE, IN_CRITERIA]), { acceptMentions: [at(RATIONALE_LINE), at(CRITERION_LINE)] });
    expect(viaCli.ok, JSON.stringify(viaCli.error)).toBe(true);
    expect(viaMcp.ok, JSON.stringify(viaMcp.error)).toBe(true);
    expect(viaCli.value?.acceptedMentions).toEqual(viaMcp.value?.acceptedMentions);
    expect((viaCli.value?.acceptedMentions as unknown[]).length).toBe(2);
    expect(viaCli.value?.idNotice).toBe(viaMcp.value?.idNotice);
  });

  it("FR-NODE-353 AC-6: CLI and MCP refuse an unlisted mention with the same message", async () => {
    const viaCli = await cli(await workspace([IN_RATIONALE, IN_CRITERIA]), [...CLI_BASE, "--accept-mention", at(RATIONALE_LINE)]);
    const viaMcp = await mcp(await workspace([IN_RATIONALE, IN_CRITERIA]), { acceptMentions: [at(RATIONALE_LINE)] });
    expect(viaCli.error?.code).toBe("MUTATION_DENIED");
    expect(viaCli.error?.message).toBe(viaMcp.error?.message);
  });

  it("FR-NODE-353 AC-6: CLI --accept-mention without --requirement-id is USAGE, as MCP is", async () => {
    const base = CLI_BASE.slice(0, CLI_BASE.indexOf("--requirement-id"));
    const viaCli = await cli(await workspace([IN_RATIONALE]), [...base, "--accept-mention", at(RATIONALE_LINE)]);
    const viaMcp = await mcp(await workspace([IN_RATIONALE]), { requirementId: undefined, acceptMentions: [at(RATIONALE_LINE)] });
    expect(viaCli.error?.code).toBe("USAGE");
    expect(viaMcp.error?.code).toBe("USAGE");
  });

  it("FR-NODE-353 AC-6: a dry run accepts the listed mentions and writes nothing", async () => {
    const rootPath = await workspace([IN_RATIONALE]);
    const before = await readFile(path.join(rootPath, SPEC), "utf8");
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE)], dryRun: true }));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value?.written).toBe(false);
    expect((result.value?.acceptedMentions as unknown[]).length).toBe(1);
    expect(await readFile(path.join(rootPath, SPEC), "utf8")).toBe(before);
  });

  it("FR-NODE-353 AC-6: a dry run refuses an unlisted mention as the write would", async () => {
    const rootPath = await workspace([IN_RATIONALE, IN_CRITERIA]);
    const result = await addRequirement(await resolveProjectRoot(rootPath), input({ acceptMentions: [at(RATIONALE_LINE)], dryRun: true }));
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${at(CRITERION_LINE)} (not listed in acceptMentions).`);
  });
});
