import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSkillText } from "../support/skill-references.js";

// @req FR-FLOW-238 — Claude Code replaces `$0`, `$1`, … and `$ARGUMENTS` in a skill's body with the
// invocation's arguments, so kiwi-review-fix-loop's awk `substr($0, 2)` reached the shell as
// `substr(--auto, 2)` and failed to parse (GitHub issue 48). No skill text may hold such a token.

const ROOTS = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];
const PLACEHOLDER = /\$(?:\d|ARGUMENTS\b)/g;

async function markdownFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) return markdownFiles(full);
      return Promise.resolve(entry.name.endsWith(".md") ? [full] : []);
    })
  );
  return nested.flat();
}

describe("FR-FLOW-238 AC-1 — no skill body or shared contract holds an argument placeholder", () => {
  it.each(ROOTS)("FR-FLOW-238 AC-1: %s holds no $<digit> or $ARGUMENTS", async (root) => {
    const files = await markdownFiles(path.join(process.cwd(), root));
    expect(files.length, root).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const lines = (readSkillText(file)).split(/\r?\n/);
      lines.forEach((line, index) => {
        for (const match of line.matchAll(PLACEHOLDER)) offenders.push(`${path.relative(process.cwd(), file)}:${index + 1} ${match[0]}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("FR-FLOW-238 AC-1: the check sees a placeholder where one is written", () => {
    expect("substr($0, 2)".match(PLACEHOLDER)).toEqual(["$0"]);
    expect("echo $ARGUMENTS".match(PLACEHOLDER)).toEqual(["$ARGUMENTS"]);
    expect("substr($(0), 2) costs $ and ${HOME}".match(PLACEHOLDER)).toBeNull();
  });
});
