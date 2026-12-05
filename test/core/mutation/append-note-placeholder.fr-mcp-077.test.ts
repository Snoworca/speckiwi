import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendSectionNote } from "../../../src/core/mutation/append-section-note.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-MCP-077 — an append into a section that holds only the empty-section placeholder writes the
// note in the placeholder's place, so the section no longer reads "- -" above its first note.

const ARCH_FILE = path.join("docs", "spec", "10.product-architecture.srs.md");
const ID = "FR-ARCH-001";

async function workspace(): Promise<{ rootPath: string; file: string }> {
  const rootPath = await copyFixtureWorkspace("mutation-target");
  return { rootPath, file: path.join(rootPath, ARCH_FILE) };
}

/** The body lines of one section of FR-ARCH-001: from its heading to the next heading. */
function sectionBody(text: string, heading: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(`#### ${heading}`, lines.findIndex((line) => line.startsWith(`### ${ID} `)));
  const end = lines.findIndex((line, index) => index > start && /^#{2,4} /.test(line));
  return lines.slice(start + 1, end);
}

/** Replaces the body of one section of FR-ARCH-001 with `body`. */
async function setSection(file: string, heading: string, body: string[]): Promise<void> {
  const lines = (await readFile(file, "utf8")).split("\n");
  const start = lines.indexOf(`#### ${heading}`, lines.findIndex((line) => line.startsWith(`### ${ID} `)));
  const end = lines.findIndex((line, index) => index > start && /^#{2,4} /.test(line));
  lines.splice(start + 1, end - start - 1, ...body);
  await writeFile(file, lines.join("\n"), "utf8");
}

const notes = (body: string[]): string[] => body.filter((line) => line.trim() !== "");

describe("FR-MCP-077 AC-1 — the placeholder becomes the note", () => {
  it.each([
    ["research", "Research / Analysis", ["", "- -", ""]],
    ["rationale", "Rationale", ["", "-", ""]],
    ["implementation_notes", "Implementation Notes", ["", "- -", ""]]
  ])("FR-MCP-077 AC-1: appending to a %s section holding only its placeholder leaves the note alone in it", async (section, heading, body) => {
    const { rootPath, file } = await workspace();
    await setSection(file, heading, body);
    const before = await readFile(file, "utf8");

    const result = await appendSectionNote(await resolveProjectRoot(rootPath), { id: ID, section, text: "first note" });

    expect(result.ok, result.error?.message).toBe(true);
    const after = await readFile(file, "utf8");
    expect(notes(sectionBody(after, heading))).toEqual([expect.stringMatching(/^- \[\d{4}-\d{2}-\d{2}\] first note$/)]);
    // Only the placeholder line changed: the file has the same number of lines and every other line is the same.
    const beforeLines = before.split("\n");
    const afterLines = after.split("\n");
    expect(afterLines).toHaveLength(beforeLines.length);
    expect(afterLines.filter((line, index) => line !== beforeLines[index])).toHaveLength(1);
  });

  it("FR-MCP-077 AC-1: a second append adds its note after the first, with no placeholder anywhere", async () => {
    const { rootPath, file } = await workspace();
    const root = await resolveProjectRoot(rootPath);

    await appendSectionNote(root, { id: ID, section: "research", text: "one" });
    await appendSectionNote(root, { id: ID, section: "research", text: "two" });

    const body = notes(sectionBody(await readFile(file, "utf8"), "Research / Analysis"));
    expect(body).toEqual([expect.stringMatching(/\] one$/), expect.stringMatching(/\] two$/)]);
  });

  it("FR-MCP-077 AC-1: a dry run reports the change and writes nothing", async () => {
    const { rootPath, file } = await workspace();
    const before = await readFile(file, "utf8");

    const result = await appendSectionNote(await resolveProjectRoot(rootPath), { id: ID, section: "research", text: "planned", dryRun: true });

    expect(result.ok).toBe(true);
    // The plan replaces the placeholder's own line with the note rather than inserting below it.
    const placeholderLine = before.split(/\r?\n/).indexOf("- -", before.split(/\r?\n/).indexOf("#### Research / Analysis")) + 1;
    const operations = (result as { mutation?: { operations?: Array<{ type: string; startLine?: number; endLine?: number; lines?: string[] }> } }).mutation?.operations ?? [];
    expect(operations).toEqual([expect.objectContaining({ type: "replaceRange", startLine: placeholderLine, endLine: placeholderLine })]);
    expect(operations[0]?.lines).toEqual([expect.stringMatching(/\] planned$/)]);
    expect(await readFile(file, "utf8")).toBe(before);
  });
});

describe("FR-MCP-077 AC-2 — a section holding anything besides placeholders is appended to as before", () => {
  it.each([
    ["a placeholder above an earlier note", ["", "- -", "- [2026-01-01] earlier", ""]],
    ["prose", ["", "Mutation tests need a stable target.", ""]],
    ["a note", ["", "- [2026-01-01] earlier", ""]]
  ])("FR-MCP-077 AC-2: %s stays byte for byte and the note goes after it", async (_name, body) => {
    const { rootPath, file } = await workspace();
    await setSection(file, "Rationale", body);

    const result = await appendSectionNote(await resolveProjectRoot(rootPath), { id: ID, section: "rationale", text: "later" });

    expect(result.ok, result.error?.message).toBe(true);
    const kept = notes(body);
    const now = notes(sectionBody(await readFile(file, "utf8"), "Rationale"));
    expect(now.slice(0, kept.length)).toEqual(kept);
    expect(now).toHaveLength(kept.length + 1);
    expect(now[kept.length]).toMatch(/^- \[\d{4}-\d{2}-\d{2}\] later$/);
  });
});
