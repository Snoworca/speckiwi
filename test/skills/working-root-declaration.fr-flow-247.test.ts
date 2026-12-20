import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { RENDERINGS } from "./kiwi-renderings.js";
import { readSkillText } from "../support/skill-references.js";
import {
  AGENT_INSTRUCTION_VERSION,
  renderAgentInstructionSnippet,
  WORKTREE_CLI_EXCEPTION
} from "../../src/core/bootstrap/templates.js";

// @req FR-FLOW-247 — GitHub issue 49, skill side: a skill running in a root other than the MCP
// server's wrote the server's checkout through MCP unnoticed. kiwi-pm, kiwi-coder and
// kiwi-review-fix-loop now declare their working root and, when the server answers that the roots
// differ, do that run's SRS reads and writes and run-record calls with the CLI run from their own
// checkout. The root instruction block allows exactly that path, in item 4 and in the MCP-only
// paragraph, and item 7 sends a nested root's session to item 4.
//
// Every rule is held as its whole sentence, so a sentence appended to it (an exception, a negation)
// or a narrower wording (writes only) turns the case red instead of passing beside the rule.

const repo = (file: string) => path.resolve(import.meta.dirname, "../..", file);
const SKILLS = ["kiwi-pm", "kiwi-coder", "kiwi-review-fix-loop"];

const RULE =
  "> Working root (root instructions, Per-call workspace root item 4): at start run `git branch --show-current` in the working directory, and do not declare when it prints a branch under `kiwi/orch/` (an orchestrator run's lane branch `kiwi/orch/{run_id}/{laneId}` or integration branch `kiwi/orch/{run_id}/integration`, which keeps its own rule), prints nothing (detached HEAD) or fails. Otherwise pass `workspace.root` of `speckiwi doctor --json` run there to MCP `declare_working_root`. A server answering without that tool predates 5.12.2: stop, tell the user, and ask them to restart the session or reconnect MCP when `mcpWorkspace.packageVersion` differs from `speckiwi --version` (root instructions, tool check item 4); never use read tools' `workspaceRoot` instead. When it answers `matched: false`, do every SRS read and write and every run-record call of this run with the `speckiwi` CLI run with that checkout as its working directory, never pointed at it with `--root`: read each `--json` answer both at its top level and inside `value`, because the shape differs by command, use `check-ac` or `uncheck-ac` for `check_acceptance_criteria` and `--format` for the `projection` of `list_requirements`, and skip the `--sds` close-out (`kiwi-sds --close`) and report it skipped. Declare again before calling a sub-skill and right before the final SRS writes (the kiwi-pm T-final writes, the kiwi-coder SRS mutations, the `--close-reqs` promotion), and report that the fence stays on until the session ends. Take other worktrees one run at a time, each with that worktree as working directory so the steps above apply, as a session holds one declaration.";

// GitHub issue 74: the stop sentence names its cause and the user's action, and the existing CLI
// path is named as the way one session takes several worktrees in turn.
const NO_TOOL_CAUSE = "A server answering without that tool predates 5.12.2: stop, tell the user,";
const NO_TOOL_ACTION =
  "and ask them to restart the session or reconnect MCP when `mcpWorkspace.packageVersion` differs from `speckiwi --version` (root instructions, tool check item 4);";
const NO_TOOL_NO_SUBSTITUTE = "never use read tools' `workspaceRoot` instead.";
const OTHER_WORKTREES = "Take other worktrees one run at a time, each with that worktree as working directory so the steps above apply, as a session holds one declaration.";

const ITEM4_TAIL =
  " A session working in a root other than the server's (a worktree, or an SRS root below the git top level) first passes `workspace.root` of `speckiwi doctor --json` run there to MCP `declare_working_root`; when the roots differ, the server refuses its own writes and every `workflow_*` or `orchestrate_*` call that takes `workspaceRoot` and omits it, until the startup root is declared again or the session restarts. A session answered `matched: false` does the SRS reads and writes and the run-record calls of that run with the `speckiwi` CLI run with that checkout as its working directory, not pointed at it with `--root`, confirming the checkout from `workspace.root` of `speckiwi doctor --json` run there; for that session this replaces the rule that agents use MCP for requirement lookup and SRS updates when it is available.";

const ITEM7_TAIL = " A session bound elsewhere that `declare_working_root` answers `matched: false` follows item 4.";

const PARAGRAPH_CASE =
  "a nested SRS root where no agent session can start is written with the CLI run from that directory (Per-call workspace root item 7); a session that `declare_working_root` answered `matched: false` does the SRS reads and writes and the run-record calls of that run with the CLI run from its checkout (Per-call workspace root item 4); the CLI forms";

const PROFILE_LINE =
  "CLI diagnostics/remediation is diagnostic/remediation only and is not the normal mutation path for etc Kiwi skills, except one worktree case outside orchestrator runs (root instructions, Per-call workspace root item 4). A skill run that `declare_working_root` answered `matched: false` does its SRS reads and writes and run-record calls with the CLI run from that checkout, as that item says.";

const lines = () => renderAgentInstructionSnippet().split("\n");
const item = (head: string) => lines().find((line) => line.startsWith(head)) ?? "";
const ITEM4_HEAD = "4. Every other tool refuses `workspaceRoot`";
const ITEM7_HEAD = "7. Keep `docs/spec/` at the git top level";

describe("FR-FLOW-247 AC-1..AC-5 — the three skills carry the working-root rule under their title", () => {
  const cases = RENDERINGS.flatMap((rendering) => SKILLS.map((skill) => [rendering, skill] as const));
  it.each(cases)("FR-FLOW-247 AC-1 AC-2 AC-3 AC-4 AC-5 %s %s: the rule line follows the title heading", (rendering, skill) => {
    const text = readSkillText(repo(`${rendering}/${skill}/SKILL.md`)).split(/\r?\n/);
    const title = text.findIndex((line) => line.startsWith(`# ${skill}`));
    expect(title, `${rendering}/${skill}: no title heading`).toBeGreaterThan(0);
    expect(text[title + 1], `${rendering}/${skill}: no blank line after the title`).toBe("");
    expect(text[title + 2], `${rendering}/${skill}: the working-root rule is missing or reworded`).toBe(RULE);
    expect(text.filter((line) => line.includes("declare_working_root")), `${rendering}/${skill}: another line speaks about declaring`).toEqual([RULE]);
  });

  it("FR-FLOW-247 AC-1: the rule declares nothing on an orchestrator branch, a detached HEAD or a git failure", () => {
    expect(RULE).toContain("do not declare when it prints a branch under `kiwi/orch/`");
    expect(RULE).toContain("prints nothing (detached HEAD) or fails");
  });
});

describe("FR-FLOW-247 AC-4 AC-7 — the missing tool names its cause and action, and other worktrees take the existing path", () => {
  const cases = RENDERINGS.flatMap((rendering) => SKILLS.map((skill) => [rendering, skill] as const));
  it.each(cases)("FR-FLOW-247 AC-4 AC-7 %s %s: the sentences sit once each in their order on the rule line", (rendering, skill) => {
    const line = readSkillText(repo(`${rendering}/${skill}/SKILL.md`)).split(/\r?\n/).find((text) => text.startsWith("> Working root")) ?? "";
    const order = [
      "to MCP `declare_working_root`. ",
      NO_TOOL_CAUSE,
      NO_TOOL_ACTION,
      NO_TOOL_NO_SUBSTITUTE,
      "When it answers `matched: false`,",
      "and report that the fence stays on until the session ends. ",
      OTHER_WORKTREES
    ];
    for (const sentence of order) expect(line.split(sentence), `${rendering}/${skill}: ${sentence}`).toHaveLength(2);
    const positions = order.map((sentence) => line.indexOf(sentence));
    expect(positions, `${rendering}/${skill}: the sentences are out of order`).toEqual([...positions].sort((a, b) => a - b));
    expect(line.endsWith(OTHER_WORKTREES), `${rendering}/${skill}: something follows the worktree sentence`).toBe(true);
    expect(line, `${rendering}/${skill}: a sentence sits between the declaration and the missing-tool sentences`).toContain(
      `to MCP \`declare_working_root\`. ${NO_TOOL_CAUSE} ${NO_TOOL_ACTION} ${NO_TOOL_NO_SUBSTITUTE} When it answers \`matched: false\`,`
    );
    expect(line, `${rendering}/${skill}: a sentence sits between the fence report and the worktree sentence`).toContain(`until the session ends. ${OTHER_WORKTREES}`);
    expect(line, `${rendering}/${skill}: the old bare stop sentence is back`).not.toContain("and stop and tell the user when the server answers but has no such tool");
  });

  it("FR-FLOW-247 AC-4: the root block's SpecKiwi tool check item 4 is the version comparison the rule points at", () => {
    const all = lines();
    const head = all.findIndex((line) => line.startsWith("SpecKiwi tool check"));
    expect(head).toBeGreaterThanOrEqual(0);
    const item4 = all.slice(head + 1).find((line) => line.startsWith("4. "));
    expect(item4).toMatch(/^4\. Every SpecKiwi MCP reply carries `mcpWorkspace\.packageVersion`\. If it differs from `speckiwi --version`, ask the user to restart the session/);
  });
});

describe("FR-FLOW-247 AC-2 — the etc local-LLM profile names that run in its CLI exception", () => {
  it("FR-FLOW-247 AC-2: the profile's CLI line allows the run's reads, writes and run-record calls", async () => {
    const text = readSkillText(repo("skills/etc/_shared/kiwi/local-llm-profile.md")).split(/\r?\n/);
    expect(text.filter((line) => line.startsWith("CLI diagnostics/remediation is diagnostic/remediation only"))).toEqual([PROFILE_LINE]);
  });
});

describe("FR-FLOW-247 AC-6 — the root instruction block 1.18 allows the CLI path", () => {
  // The block has moved on since 1.18 (FR-FLOW-249 raised it to 1.19); the sentences stay in the current block.
  it("FR-FLOW-247 AC-6: the block is 1.18 or later and the banner constant is unchanged", () => {
    const [major, minor] = AGENT_INSTRUCTION_VERSION.split(".").map(Number) as [number, number];
    expect(major > 1 || (major === 1 && minor >= 18), AGENT_INSTRUCTION_VERSION).toBe(true);
    expect(WORKTREE_CLI_EXCEPTION).toBe("except one worktree case outside orchestrator runs (root instructions, Per-call workspace root item 4)");
  });

  it("FR-FLOW-247 AC-6: item 4 ends with the declaration, the fence and the CLI reads, writes and run records", () => {
    expect(item(ITEM4_HEAD).endsWith(ITEM4_TAIL)).toBe(true);
  });

  it("FR-FLOW-247 AC-6: item 7 ends by sending a session answered matched: false to item 4", () => {
    expect(item(ITEM7_HEAD).endsWith(`as for a worktree in item 4.${ITEM7_TAIL}`)).toBe(true);
  });

  it("FR-FLOW-247 AC-6: the MCP-only paragraph lists the session answered matched: false among the CLI cases", () => {
    const paragraph = lines().filter((line) => line.includes("may use the CLI:"));
    expect(paragraph).toHaveLength(1);
    expect(paragraph[0]).toContain(PARAGRAPH_CASE);
  });

  it.each(["CLAUDE.md", "AGENTS.md", "agents.md"])("FR-FLOW-247 AC-6: the repository's own %s carries items 4 and 7 and the paragraph", async (file) => {
    const text = (await readFile(repo(file), "utf8")).split(/\r?\n/);
    expect(text).toContain(item(ITEM4_HEAD));
    expect(text).toContain(item(ITEM7_HEAD));
    expect(text).toContain(lines().find((line) => line.includes("may use the CLI:")));
  });
});
