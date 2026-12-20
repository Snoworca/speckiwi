import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_INSTRUCTION_HEADING_PREFIX, AGENT_INSTRUCTION_VERSION, renderAgentInstructionSnippet } from "../../src/core/bootstrap/templates.js";
import { readSkillText } from "../support/skill-references.js";

// @req FR-FLOW-249 — user request 2026-12-20: decide where each new responsibility is implemented before
// writing code, after a file of a project using these skills grew to 27,639 lines. One shared contract
// states the rule; every code-writing skill cites it; the root block carries it for work without a skill.

const repo = (file: string) => path.resolve(import.meta.dirname, "../..", file);
const read = async (file: string) => readSkillText(repo(file)).replace(/\r\n/g, "\n");
const TREES = ["claude", "codex", "etc"] as const;
const CONTRACT = "_shared/kiwi/code-placement.md";

/** The body under the heading whose text carries `(marker)`, up to the next heading of the same level. */
function section(text: string, marker: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^#{2,3}\s/.test(line) && line.includes(`(${marker})`));
  expect(start, `heading with (${marker})`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) => index > start && /^#{1,2}\s/.test(line));
  return lines.slice(start + 1, end < 0 ? lines.length : end).join("\n");
}

describe("FR-FLOW-249 AC-1 AC-2 — the shared contract in each tree", () => {
  for (const tree of TREES) {
    const korean = tree === "claude";

    // @req FR-FLOW-249 AC-1
    it(`${tree}: before writing, a placement per responsibility, no growth of a file over the limit, no split`, async () => {
      const text = await read(`skills/${tree}/${CONTRACT}`);
      expect(text).toContain("codeLineLimit");
      expect(text).toContain("get_work_mode");
      const before = section(text, "before");
      const phrases = korean
        ? ["작업 보고", "확장할 기존 파일", "새 파일", "이유", "재사용하려고 살펴본 기존 모듈과 그 줄 수", "확장하지 않는다", "옮기지 않는다", "쪼개지 않는다"]
        : ["work report", "the existing file it extends", "new file", "reason", "existing modules looked at for reuse with their line counts", "is not extended", "stay where they are", "not split"];
      for (const phrase of phrases) expect(before, phrase).toContain(phrase);
    });

    // @req FR-FLOW-249 AC-2
    it(`${tree}: after the change, the check against the run's base blocks on violated, and the switch is the hook's only`, async () => {
      const after = section(await read(`skills/${tree}/${CONTRACT}`), "after");
      for (const word of ["speckiwi code-size check", "check_code_size", "--base", "`violated`", "finding", "`incomplete`", "Size Gate", "IR-CLI-131"]) expect(after, word).toContain(word);
      expect(after).toContain(korean ? "`violated` 는 통과를 막는 finding" : "`violated` is a blocking finding");
      expect(after).toContain(korean ? "그 명령 출력이 증거" : "that command's output is its evidence");
      expect(after).toContain(korean ? "스위치와 관계없이" : "whatever the switch");
      expect(after).toContain(korean ? "pre-commit 훅만" : "only the pre-commit hook");
    });
  }
});

describe("FR-FLOW-249 AC-3 — every code-writing skill cites the contract and restates none of it", () => {
  const SKILLS = ["kiwi-coder", "kiwi-tdd", "kiwi-hot-fix", "kiwi-bug-repro", "kiwi-step", "kiwi-review-fix-loop", "kiwi-orchestrator", "kiwi-wave-master"];
  for (const tree of TREES) {
    const restated = tree === "claude" ? "재사용하려고 살펴본" : "looked at for reuse";

    // @req FR-FLOW-249 AC-3
    it(`${tree}: the skills and the parallel-waves worker instruction cite it`, async () => {
      for (const skill of SKILLS) {
        const text = await read(`skills/${tree}/${skill}/SKILL.md`);
        expect(text, skill).toContain(CONTRACT);
        expect(text, skill).not.toContain(restated);
      }
      const waves = await read(`skills/${tree}/_shared/kiwi/parallel-waves.md`);
      expect(waves).toContain(CONTRACT);
      expect(waves).not.toContain(restated);
    });

    // @req FR-FLOW-249 AC-3
    it(`${tree}: the review loop names its fixer`, async () => {
      const text = await read(`skills/${tree}/kiwi-review-fix-loop/SKILL.md`);
      const line = text.split("\n").find((candidate) => candidate.includes(CONTRACT)) ?? "";
      expect(line).toMatch(/fixer/);
    });
  }
});

describe("FR-FLOW-249 AC-4 — the root instruction block", () => {
  const LINE =
    "When you write code without a kiwi skill, decide before writing the file each new responsibility goes into, never extend a file whose line count is already over the code line limit (`codeLineLimit` in `get_work_mode`, 800 when unset), and run `speckiwi code-size check` before committing.";

  // @req FR-FLOW-249 AC-4
  it("is block 1.19 or later and carries the placement sentence", () => {
    const [major, minor] = AGENT_INSTRUCTION_VERSION.split(".").map(Number) as [number, number];
    expect(major > 1 || (major === 1 && minor >= 19), AGENT_INSTRUCTION_VERSION).toBe(true);
    expect(renderAgentInstructionSnippet().split("\n")).toContain(LINE);
  });

  // @req FR-FLOW-249 AC-4
  it.each(["CLAUDE.md", "AGENTS.md"])("the repository's own %s carries the current block with the sentence", async (file) => {
    const text = await read(file);
    expect(text).toContain(`${AGENT_INSTRUCTION_HEADING_PREFIX}${AGENT_INSTRUCTION_VERSION}`);
    expect(text).toContain(LINE);
  });
});
