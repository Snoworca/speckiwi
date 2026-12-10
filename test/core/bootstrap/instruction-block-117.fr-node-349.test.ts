import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_INSTRUCTION_VERSION, renderAgentInstructionSnippet } from "../../../src/core/bootstrap/templates.js";

// FR-NODE-349 — the block sentences of issues #46, #55, #56, #58 and #60, moved together so the block
// version moves once.

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const block = (): string => renderAgentInstructionSnippet();
/** The lines of the block between a heading line and the next blank line. */
function section(heading: string): string[] {
  const lines = block().split("\n");
  const start = lines.indexOf(heading);
  expect(start, heading).toBeGreaterThan(-1);
  const end = lines.indexOf("", start);
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

describe("FR-NODE-349 AC-1 — the git top level premise", () => {
  // @req FR-NODE-349 AC-1
  // The block has moved on since 1.17 (FR-FLOW-247 raised it to 1.18); the premise stays in the current block.
  it("is block 1.17 or later and says what goes wrong below the git top level", () => {
    const [major, minor] = AGENT_INSTRUCTION_VERSION.split(".").map(Number) as [number, number];
    expect(major > 1 || (major === 1 && minor >= 17), AGENT_INSTRUCTION_VERSION).toBe(true);
    const item = section("Per-call workspace root:").find((line) => line.startsWith("7. ")) ?? "";
    expect(item).toContain("one SRS at the git top level is the supported layout");
    for (const part of ["evidence references cannot name files outside it", "code trace paths and `@req` checks see only it", "`speckiwi init` installs no pre-commit hook there", "the orchestrator preflight refuses it", "the `kiwi/` pipeline journal can split between it and the git top level"]) {
      expect(item, part).toContain(part);
    }
  });
});

describe("FR-NODE-349 AC-2 — a nested SRS root", () => {
  // @req FR-NODE-349 AC-2
  it("is handled from a session started in that directory, or the CLI run there, and the CLI exception list names it", () => {
    const item = section("Per-call workspace root:").find((line) => line.startsWith("7. ")) ?? "";
    for (const part of ["its own `docs/spec/00.index.md` is a separate SRS root", "`get_requirement` and CLI `show` answer NOT_FOUND and name the other SRS roots of the repository, the first five of them", "from an agent session started in that directory", "`kiwi-pm`", "the `speckiwi` CLI run from that directory"]) {
      expect(item, part).toContain(part);
    }
    const rule = block().split("\n").find((line) => line.includes("Normal target-scoped SRS mutations go through MCP only")) ?? "";
    expect(rule).toContain("a nested SRS root where no agent session can start is written with the CLI run from that directory (Per-call workspace root item 7)");
  });
});

describe("FR-NODE-349 AC-3 — an agreed AC number", () => {
  // @req FR-NODE-349 AC-3
  it("goes through acId, checked against this checkout only", () => {
    const line = block().split("\n").find((text) => text.startsWith("Branches that agreed acceptance criterion numbers")) ?? "";
    expect(line).toContain("pass an agreed criterion number to MCP `append_acceptance_criterion` as `acId` (CLI `append-ac --ac-id`)");
    expect(line).toContain("checks it against this checkout only");
  });
});

describe("FR-NODE-349 AC-4 — the collision repair workflow", () => {
  // @req FR-NODE-349 AC-4
  it("says origin is a hint, SRS-W088 warns, and apply's followUp is checked by hand, with the item numbers unchanged", () => {
    const items = section("Merge-time duplicate Requirement ID repair workflow:");
    expect(items.map((line) => line.split(".")[0])).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    const plan = items.find((line) => line.startsWith("4. ")) ?? "";
    expect(plan).toContain("`origin`");
    expect(plan).toContain("a hint that does not decide what a line means");
    expect(plan).toContain("SRS-W088");
    const apply = items.find((line) => line.startsWith("5. ")) ?? "";
    for (const part of ["`followUp.codeReferences`", "by hand (SRS-W087)", "`followUp.historyReferences`", "report those completed-work rows to the user", "`followUp.rewordedRequirements`"]) expect(apply, part).toContain(part);
    // Verification: the Completed Work Log is never edited by hand, so the block cannot send its rows there.
    expect(apply).not.toMatch(/change each[^;]*historyReferences/u);
    expect(apply).toContain("never edited by hand");
  });
});

describe("FR-NODE-349 AC-5 — the repository carries the block", () => {
  // @req FR-NODE-349 AC-5
  it("AGENTS.md, CLAUDE.md and agents.md hold the rendered block", async () => {
    const rendered = block().replace(/\r\n/g, "\n");
    for (const file of ["AGENTS.md", "CLAUDE.md", "agents.md"]) {
      expect((await readFile(path.join(REPO, file), "utf8")).replace(/\r\n/g, "\n"), file).toContain(rendered);
    }
  });
});
