import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { REPO_ROOT } from "../skills/kiwi-orchestrator-variants.js";
import { drainRawReadViolations } from "./orchestrator-raw-read-guard.js";
import { readSkillText } from "./skill-references.js";

// @req FR-FLOW-241 AC-3 — the setup guard refuses a test's raw text read of the orchestrator SKILL.md.

const ORCHESTRATOR = path.join(REPO_ROOT, "skills", "claude", "kiwi-orchestrator", "SKILL.md");
const MIRROR = path.join(REPO_ROOT, ".agents", "skills", "kiwi-orchestrator", "SKILL.md");

describe("FR-FLOW-241 AC-3 — a test reads the orchestrator skill only expanded", () => {
  it("FR-FLOW-241 AC-3: a raw text read from a test fails at the read and names readSkillText", async () => {
    expect(() => readFileSync(ORCHESTRATOR, "utf8")).toThrow(/readSkillText/);
    expect(() => readFileSync(MIRROR, { encoding: "utf8" })).toThrow(/readSkillText/);
    await expect(readFile(ORCHESTRATOR, "utf8")).rejects.toThrow(/readSkillText/);
    expect(drainRawReadViolations()).toHaveLength(3);
  });

  it("FR-FLOW-241 AC-3: a raw read a reader swallows is still recorded against the test", () => {
    const swallowed = ((): string => {
      try {
        return readFileSync(ORCHESTRATOR, "utf8");
      } catch {
        return "";
      }
    })();
    expect(swallowed).toBe("");
    expect(drainRawReadViolations().join("\n")).toMatch(/orchestrator-raw-read-guard\.fr-flow-241\.test\.ts:\d+ reads skills\/claude\/kiwi-orchestrator\/SKILL\.md as raw text/);
  });

  it("FR-FLOW-241 AC-3: the expanded read, a byte read and another skill's read pass", () => {
    expect(readSkillText(ORCHESTRATOR)).toContain("kiwi-orchestrator");
    expect(readFileSync(ORCHESTRATOR).length).toBeGreaterThan(0);
    expect(readFileSync(path.join(REPO_ROOT, "skills", "claude", "kiwi-pm", "SKILL.md"), "utf8")).toContain("kiwi-pm");
  });
});
