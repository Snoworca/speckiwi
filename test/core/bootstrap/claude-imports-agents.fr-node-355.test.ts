import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import {
  claudeImportsAgents,
  holdsOnlyAgentsImports,
  miscasedAgentsImportLines
} from "../../../src/core/bootstrap/claude-agents-import.js";
import { initProject } from "../../../src/core/bootstrap/init-project.js";
import { removeProject } from "../../../src/core/bootstrap/remove-project.js";
import { upgradeProject } from "../../../src/core/bootstrap/upgrade-project.js";
import {
  AGENT_INSTRUCTION_END_MARKER,
  AGENT_INSTRUCTION_HEADING_PREFIX,
  renderAgentInstructionSnippet
} from "../../../src/core/bootstrap/templates.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";

// @req FR-NODE-355 — a CLAUDE.md that imports AGENTS.md takes the workflow block from AGENTS.md only.

async function emptyRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-claude-import-"));
  await mkdir(path.join(root, ".git"), { recursive: true });
  return root;
}

async function exists(target: string): Promise<boolean> {
  return access(target).then(() => true).catch(() => false);
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

async function init(root: string) {
  const result = await initProject(await resolveProjectRoot(root), {});
  if (!result.ok || !result.value) throw new Error(result.error?.message ?? "init failed");
  return result.value;
}

function newerSnippet(): string {
  return renderAgentInstructionSnippet().replace(/^Written by speckiwi \S+\.$/m, "Written by speckiwi 99.0.0.");
}

async function workflowCheck(root: string): Promise<{ state: string; message: string; remediation: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(["--root", root, "doctor", "--json"], streams);
  const parsed = JSON.parse(streams.stdout.read()?.toString() ?? "{}") as unknown;
  const found: Array<{ topic?: string; state: string; message: string; remediation: string }> = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      if (record.topic === "agent workflow block version currency") found.push(record as never);
      Object.values(record).forEach(walk);
    }
  };
  walk(parsed);
  if (found.length === 0) throw new Error("no workflow currency check in the doctor output");
  return found[0]!;
}

describe("FR-NODE-355 AC-1 — which CLAUDE.md lines import AGENTS.md", () => {
  it("FR-NODE-355 AC-1: an exact `@AGENTS.md` or `@./AGENTS.md` line on any line counts", () => {
    expect(claudeImportsAgents("@AGENTS.md\n")).toBe(true);
    expect(claudeImportsAgents("# Claude\n\nNotes.\n\n@./AGENTS.md  \n")).toBe(true);
    expect(claudeImportsAgents("intro\r\n@AGENTS.md\r\n")).toBe(true);
    expect(claudeImportsAgents("﻿@AGENTS.md\n")).toBe(true);
    expect(holdsOnlyAgentsImports("﻿@AGENTS.md\n")).toBe(true);
  });

  it("FR-NODE-355 AC-1: a fence, an HTML comment, inline code, surrounding text and `@agents.md` do not count", () => {
    expect(claudeImportsAgents("```\n@AGENTS.md\n```\n")).toBe(false);
    expect(claudeImportsAgents("~~~md\n@AGENTS.md\n~~~\n")).toBe(false);
    expect(claudeImportsAgents("<!-- @AGENTS.md -->\n")).toBe(false);
    expect(claudeImportsAgents("<!--\n@AGENTS.md\n-->\n")).toBe(false);
    expect(claudeImportsAgents("`@AGENTS.md`\n")).toBe(false);
    expect(claudeImportsAgents("Read @AGENTS.md first.\n")).toBe(false);
    expect(claudeImportsAgents("@agents.md\n")).toBe(false);
    expect(claudeImportsAgents("")).toBe(false);
  });

  it("FR-NODE-355 AC-1: a fence is closed only by a bare fence line, and indented code and a comment opened mid-line do not count", () => {
    expect(claudeImportsAgents("```\n```js\n@AGENTS.md\n```\n")).toBe(false);
    expect(claudeImportsAgents("````\n```\n@AGENTS.md\n````\n")).toBe(false);
    expect(claudeImportsAgents("    @AGENTS.md\n")).toBe(false);
    expect(claudeImportsAgents("\t@AGENTS.md\n")).toBe(false);
    expect(claudeImportsAgents("Note <!-- start\n@AGENTS.md\n-->\n")).toBe(false);
  });

  it("FR-NODE-355 AC-1: an indented line, or a line after any backtick, `~~~` or `<`, never counts", () => {
    expect(claudeImportsAgents("  @AGENTS.md\n")).toBe(false);
    expect(claudeImportsAgents(" \t@AGENTS.md\n")).toBe(false);
    expect(claudeImportsAgents("```\ncode\n```\n@AGENTS.md\n")).toBe(false);
    expect(claudeImportsAgents("<!-- note -->\n@AGENTS.md\n")).toBe(false);
    expect(claudeImportsAgents("```\n    ```\n@AGENTS.md\n```\n")).toBe(false);
    expect(claudeImportsAgents("```a```\n```\n@AGENTS.md\n```\n")).toBe(false);
    expect(claudeImportsAgents("    ```\n```\n@AGENTS.md\n```\n")).toBe(false);
    expect(claudeImportsAgents("<!-- a --> <!-- b\n@AGENTS.md\n-->\n")).toBe(false);
    expect(claudeImportsAgents("Use `x\n@AGENTS.md\n` here\n")).toBe(false);
    expect(claudeImportsAgents("@AGENTS.md\n\n```\ncode\n```\n")).toBe(true);
  });

  it("FR-NODE-355 AC-5: the wrong-case import lines are found by line number", () => {
    expect(miscasedAgentsImportLines("# C\n@agents.md\n@AGENTS.md\n@./Agents.md\n")).toEqual([2, 4]);
    expect(miscasedAgentsImportLines("```\n@agents.md\n```\n")).toEqual([]);
  });

  it("FR-NODE-355 AC-6: a file of import lines and blank lines only is recognised", () => {
    expect(holdsOnlyAgentsImports("@AGENTS.md\n")).toBe(true);
    expect(holdsOnlyAgentsImports("\n@AGENTS.md\n\n@./AGENTS.md\n")).toBe(true);
    expect(holdsOnlyAgentsImports("@AGENTS.md\n# Mine\n")).toBe(false);
    expect(holdsOnlyAgentsImports("")).toBe(false);
    expect(holdsOnlyAgentsImports("    @AGENTS.md\n")).toBe(false);
  });
});

describe("FR-NODE-355 AC-2 / AC-3 — init writes the block to AGENTS.md only", () => {
  it("FR-NODE-355 AC-2: a CLAUDE.md that imports AGENTS.md stays byte-identical and is reported with the reason", async () => {
    const root = await emptyRepo();
    const claude = "@AGENTS.md\n\n# Claude notes\n\nKeep me.\n";
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");

    const output = await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe(claude);
    const agents = await readFile(path.join(root, "AGENTS.md"), "utf8");
    expect(count(agents, AGENT_INSTRUCTION_END_MARKER)).toBe(1);
    expect(output.skipped).toContain(path.join(root, "CLAUDE.md"));
    expect(output.notes?.join("\n")).toMatch(/CLAUDE\.md.*imports AGENTS\.md/);
  });

  it("FR-NODE-355 AC-2: upgrade applies the same rule", async () => {
    const root = await emptyRepo();
    await init(root);
    const claude = "@AGENTS.md\n\nMine.\n";
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");

    const result = await upgradeProject(await resolveProjectRoot(root), { apply: true, installSkills: false, registerMcp: false });

    expect(result.ok).toBe(true);
    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe(claude);
  });

  it("FR-NODE-355 AC-3: every end-marked block at or below the current version is removed and the rest kept", async () => {
    const root = await emptyRepo();
    const claude = [
      "@AGENTS.md",
      "",
      renderAgentInstructionSnippet({ version: "1.4" }),
      "",
      "# Mine",
      "",
      "Keep me.",
      "",
      renderAgentInstructionSnippet(),
      ""
    ].join("\n");
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");

    const output = await init(root);

    const after = await readFile(path.join(root, "CLAUDE.md"), "utf8");
    expect(after).not.toContain(AGENT_INSTRUCTION_HEADING_PREFIX);
    expect(after).not.toContain(AGENT_INSTRUCTION_END_MARKER);
    expect(after).toContain("@AGENTS.md");
    expect(after).toContain("# Mine\n\nKeep me.");
    expect(output.updated).toContain(path.join(root, "CLAUDE.md"));
    expect(output.notes?.join("\n")).toMatch(/CLAUDE\.md.*imports AGENTS\.md/);
  });

  it("FR-NODE-355 AC-2/AC-3: removing a block keeps the blank lines around it, byte for byte outside the block", async () => {
    const root = await emptyRepo();
    await writeFile(
      path.join(root, "CLAUDE.md"),
      `@AGENTS.md\n\nPara one.\n\n${renderAgentInstructionSnippet({ version: "1.4" })}\n\nPara two.\n`,
      "utf8"
    );

    await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n\nPara one.\n\nPara two.\n");
  });

  it("FR-NODE-355 AC-2: text touching the block keeps its bytes, trailing spaces and missing blank lines included", async () => {
    const root = await emptyRepo();
    const block = renderAgentInstructionSnippet({ version: "1.4" });
    await writeFile(path.join(root, "CLAUDE.md"), `@AGENTS.md\n\nPara one.  \n${block}\nPara two.\n`, "utf8");

    await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n\nPara one.  \nPara two.\n");
  });

  it("FR-NODE-355 AC-3: a block that ends the file leaves the text before it ending in one newline", async () => {
    const root = await emptyRepo();
    await writeFile(path.join(root, "CLAUDE.md"), `@AGENTS.md\n\n${renderAgentInstructionSnippet()}\n`, "utf8");

    await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  });

  it("FR-NODE-355 AC-3: a block written by a newer version is kept and reported", async () => {
    const root = await emptyRepo();
    const claude = `@AGENTS.md\n\n${newerSnippet()}\n`;
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");

    const output = await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe(claude);
    expect(output.warnings?.join("\n")).toMatch(/CLAUDE\.md.*99\.0\.0/);
  });

  it("FR-NODE-355 AC-3: a heading without its end marker is kept and reported", async () => {
    const root = await emptyRepo();
    const claude = `@AGENTS.md\n\n${AGENT_INSTRUCTION_HEADING_PREFIX}1.4\nold text\n`;
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");

    const output = await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe(claude);
    expect(output.warnings?.join("\n")).toMatch(/CLAUDE\.md.*end marker/);
  });
});

describe("FR-NODE-355 AC-4 — a missing CLAUDE.md is created as the import line", () => {
  it("FR-NODE-355 AC-4: init on an empty repository writes `@AGENTS.md` to CLAUDE.md and the block to AGENTS.md", async () => {
    const root = await emptyRepo();

    const output = await init(root);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    expect(count(await readFile(path.join(root, "AGENTS.md"), "utf8"), AGENT_INSTRUCTION_END_MARKER)).toBe(1);
    expect(output.created).toContain(path.join(root, "CLAUDE.md"));
    const again = await init(root);
    expect(again.skipped).toContain(path.join(root, "CLAUDE.md"));
    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  });

  it("FR-NODE-355 AC-4: a CLAUDE.md without the import line keeps the block as before", async () => {
    const root = await emptyRepo();
    await writeFile(path.join(root, "CLAUDE.md"), "# Mine\n", "utf8");

    await init(root);

    const claude = await readFile(path.join(root, "CLAUDE.md"), "utf8");
    expect(claude.startsWith("# Mine\n")).toBe(true);
    expect(count(claude, AGENT_INSTRUCTION_END_MARKER)).toBe(1);
  });
});

describe("FR-NODE-355 AC-5 — doctor and doctor --fix", () => {
  it("FR-NODE-355 AC-5: a CLAUDE.md that imports AGENTS.md without the block is ok", async () => {
    const root = await emptyRepo();
    await init(root);
    await writeFile(path.join(root, "CLAUDE.md"), "@AGENTS.md\n", "utf8");

    const check = await workflowCheck(root);

    expect(check.state).toBe("ok");
  });

  it("FR-NODE-355 AC-5: a CLAUDE.md that imports AGENTS.md and still holds a block warns, and --fix removes the block", async () => {
    const root = await emptyRepo();
    await init(root);
    await writeFile(path.join(root, "CLAUDE.md"), `@AGENTS.md\n\n${renderAgentInstructionSnippet()}\n`, "utf8");

    const check = await workflowCheck(root);
    expect(check.state).toBe("warn");
    expect(check.message).toMatch(/CLAUDE\.md imports AGENTS\.md/);

    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    await main(["--root", root, "doctor", "--fix", "--json"], streams);

    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    expect((await workflowCheck(root)).state).toBe("ok");
  });

  it("FR-NODE-355 AC-5: a block a newer version left in an importing CLAUDE.md is answered with the CLI update, not --fix", async () => {
    const root = await emptyRepo();
    await init(root);
    await writeFile(path.join(root, "CLAUDE.md"), `@AGENTS.md\n\n${newerSnippet()}\n`, "utf8");

    const check = await workflowCheck(root);

    expect(check.state).toBe("warn");
    expect(check.message).toContain("99.0.0");
    expect(check.remediation).toContain("npm install -g speckiwi@latest");
    expect(check.remediation).not.toContain("doctor --fix");
  });

  it("FR-NODE-355 AC-5: a workflow heading without an end marker in an importing CLAUDE.md is answered with a hand edit, as init says", async () => {
    const root = await emptyRepo();
    await init(root);
    await writeFile(path.join(root, "CLAUDE.md"), "@AGENTS.md\n\n# SpecKiwi SRS workflow\nold text\n", "utf8");

    const check = await workflowCheck(root);

    expect(check.state).toBe("warn");
    expect(check.remediation).toContain("by hand");
    expect(check.remediation).not.toContain("doctor --fix");
  });

  it("FR-NODE-355 AC-5: a `@agents.md` line draws a warning naming the line and the right spelling", async () => {
    const root = await emptyRepo();
    await init(root);
    await writeFile(path.join(root, "CLAUDE.md"), `# Claude\n@agents.md\n\n${renderAgentInstructionSnippet()}\n`, "utf8");

    const check = await workflowCheck(root);

    expect(check.state).toBe("warn");
    expect(`${check.message} ${check.remediation}`).toMatch(/line 2/);
    expect(`${check.message} ${check.remediation}`).toContain("@AGENTS.md");
  });
});

describe("FR-NODE-355 AC-6 — removal", () => {
  const home = (): Promise<string> => mkdtemp(path.join(tmpdir(), "speckiwi-claude-import-home-"));

  it("FR-NODE-355 AC-6: a CLAUDE.md of import lines only goes with the AGENTS.md removal removes", async () => {
    const root = await emptyRepo();
    await init(root);
    await writeFile(path.join(root, "CLAUDE.md"), "\n@AGENTS.md\n", "utf8");
    const h = await home();

    const result = await removeProject(await resolveProjectRoot(root), { apply: true, globalHomeDir: h, globalCodexHome: path.join(h, ".codex") });

    expect(result.ok).toBe(true);
    expect(await exists(path.join(root, "AGENTS.md"))).toBe(false);
    expect(await exists(path.join(root, "CLAUDE.md"))).toBe(false);
    expect(result.value?.removed).toContain(path.join(root, "CLAUDE.md"));
  });

  it("FR-NODE-355 AC-6: CLAUDE.md with other content, or beside an AGENTS.md that stays, is left byte-identical", async () => {
    const root = await emptyRepo();
    await init(root);
    const claude = "@AGENTS.md\n\n# Mine\n";
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");
    const h = await home();
    await removeProject(await resolveProjectRoot(root), { apply: true, globalHomeDir: h, globalCodexHome: path.join(h, ".codex") });
    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe(claude);

    const second = await emptyRepo();
    await init(second);
    const agents = await readFile(path.join(second, "AGENTS.md"), "utf8");
    await writeFile(path.join(second, "AGENTS.md"), `# Team notes\n\n${agents}`, "utf8");
    await removeProject(await resolveProjectRoot(second), { apply: true, globalHomeDir: h, globalCodexHome: path.join(h, ".codex") });
    expect(await exists(path.join(second, "AGENTS.md"))).toBe(true);
    expect(await readFile(path.join(second, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  });
});

describe("FR-NODE-355 AC-7 — upgrade --dry-run", () => {
  it("FR-NODE-355 AC-7: the plan names CLAUDE.md with the import as the reason and writes nothing", async () => {
    const root = await emptyRepo();
    await init(root);
    const claude = `@AGENTS.md\n\n${renderAgentInstructionSnippet({ version: "1.4" })}\n`;
    await writeFile(path.join(root, "CLAUDE.md"), claude, "utf8");

    const result = await upgradeProject(await resolveProjectRoot(root), { installSkills: false, registerMcp: false });

    expect(result.ok).toBe(true);
    expect(result.value?.init.updated).toContain(path.join(root, "CLAUDE.md"));
    expect(result.value?.init.notes?.join("\n")).toMatch(/CLAUDE\.md.*imports AGENTS\.md/);
    expect(await readFile(path.join(root, "CLAUDE.md"), "utf8")).toBe(claude);
  });
});
