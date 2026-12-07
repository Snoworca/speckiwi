import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { installSkill } from "../../src/core/skills/install-skill.js";
import { mirrorSkills } from "../../src/core/skills/mirror-skills.js";
import { REPO_ROOT } from "./kiwi-orchestrator-variants.js";
import { REFERENCE_POINTER, expandSkillReferences, readSkillEntry, referenceBlocks } from "../support/skill-references.js";

// @req FR-FLOW-241 AC-2 AC-3 AC-4 — kiwi-orchestrator keeps the sections a run reads only in one
// situation in references/ files, one pointer line per moved block, and every install path carries them.

const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"] as const;

const skillPath = (tree: string): string => path.join(REPO_ROOT, tree, "kiwi-orchestrator", "SKILL.md");
const referencesDir = (tree: string): string => path.join(REPO_ROOT, tree, "kiwi-orchestrator", "references");
const referenceFiles = (tree: string): string[] =>
  existsSync(referencesDir(tree)) ? readdirSync(referencesDir(tree)).filter((entry) => entry.endsWith(".md")).sort() : [];
const lf = (text: string): string => text.replace(/\r\n/g, "\n");
const pointers = (tree: string): Array<{ file: string; block: string }> =>
  lf(readSkillEntry(skillPath(tree)))
    .split("\n")
    .flatMap((line) => {
      const pointer = REFERENCE_POINTER.exec(line);
      return pointer ? [{ file: (pointer[1] as string).slice("references/".length), block: pointer[2] as string }] : [];
    });

describe("FR-FLOW-241 AC-2 — one pointer line per moved block, one level deep", () => {
  it.each(TREES)("FR-FLOW-241 AC-2: %s moves blocks into references/ files", (tree) => {
    expect(referenceFiles(tree).length, `${tree}: no references file`).toBeGreaterThan(0);
    expect(pointers(tree).length, `${tree}: no pointer line`).toBeGreaterThan(0);
  });

  it.each(TREES)("FR-FLOW-241 AC-2: %s names each block by exactly one pointer, and each pointer names a block that exists", (tree) => {
    const named = pointers(tree).map(({ file, block }) => `${file}#${block}`);
    const held = referenceFiles(tree).flatMap((file) =>
      [...referenceBlocks(readFileSync(path.join(referencesDir(tree), file), "utf8")).keys()].map((block) => `${file}#${block}`)
    );
    expect(named.filter((key, index) => named.indexOf(key) !== index), `${tree}: a block named twice`).toEqual([]);
    expect(named.filter((key) => !held.includes(key)), `${tree}: a pointer naming no block`).toEqual([]);
    expect(held.filter((key) => !named.includes(key)), `${tree}: a block no pointer names`).toEqual([]);
  });

  it.each(TREES)("FR-FLOW-241 AC-2: %s references files point to no other references file", (tree) => {
    const nested = referenceFiles(tree).flatMap((file) =>
      lf(readFileSync(path.join(referencesDir(tree), file), "utf8"))
        .split("\n")
        .filter((line) => REFERENCE_POINTER.test(line) || /\]\(references\//.test(line))
        .map((line) => `${file}: ${line.slice(0, 120)}`)
    );
    expect(nested).toEqual([]);
  });
});

describe("FR-FLOW-241 AC-3 — the expanded skill is the skill as it was", () => {
  it.each(TREES)("FR-FLOW-241 AC-3: %s expands with no pointer line left and each block once", (tree) => {
    const expanded = lf(expandSkillReferences(skillPath(tree), readSkillEntry(skillPath(tree))));
    expect(expanded.split("\n").filter((line) => REFERENCE_POINTER.test(line))).toEqual([]);
    for (const { file, block } of pointers(tree)) {
      const lines = referenceBlocks(readFileSync(path.join(referencesDir(tree), file), "utf8")).get(block) ?? [];
      const heading = lines.find((line) => /^#{2,3} /.test(line)) ?? "";
      expect(heading, `${tree} ${file}#${block}: the block has no heading`).not.toBe("");
      expect(expanded.split("\n").filter((line) => line === heading).length, `${tree} ${file}#${block}: ${heading}`).toBe(1);
    }
  });
});

describe("FR-FLOW-241 AC-4 — every install path carries the references files", () => {
  const scratch: string[] = [];
  afterAll(() => {
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["claude", "skills/claude"],
    ["codex", "skills/codex"],
    ["opencode", "skills/etc"]
  ] as const)("FR-FLOW-241 AC-4: installSkill for %s (the path init and upgrade take) copies each references file", async (agent, tree) => {
    const root = mkdtempSync(path.join(tmpdir(), "speckiwi-fr-flow-241-"));
    scratch.push(root);
    const dest = path.join(root, "installed");
    const placed = await installSkill({
      projectRoot: { root },
      sourceBaseDir: path.join(REPO_ROOT, "skills"),
      agent,
      selector: "kiwi-orchestrator",
      scope: "custom",
      dest
    });
    expect(placed.ok, placed.ok ? "" : placed.error.message).toBe(true);
    for (const file of referenceFiles(tree)) {
      const installed = path.join(dest, "kiwi-orchestrator", "references", file);
      expect(existsSync(installed), `${agent}: references/${file} not installed`).toBe(true);
      expect(readFileSync(installed, "utf8")).toBe(readFileSync(path.join(referencesDir(tree), file), "utf8"));
    }
  }, 120_000);

  it("FR-FLOW-241 AC-4: skills mirror keeps .agents/skills references equal to skills/codex", async () => {
    expect(referenceFiles(".agents/skills")).toEqual(referenceFiles("skills/codex"));
    const checked = await mirrorSkills({ projectRoot: REPO_ROOT, mode: "check" });
    expect(checked.divergences.filter((divergence) => JSON.stringify(divergence).includes("kiwi-orchestrator"))).toEqual([]);
  }, 120_000);
});
