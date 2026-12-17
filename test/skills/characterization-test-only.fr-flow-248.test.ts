import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// @req FR-FLOW-248 — a characterization requirement whose behaviour already holds lands on its test
// commit alone. Landing, the test-first check and the resume cursor all asked for an implementation
// commit, intentionally_empty is closed once tests change, so such a node had no admissible way to land
// (GitHub issue 84). The trailer on the test commit is the one fact every reader checks.

const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

function read(tree: string, file: string): string {
  return readFileSync(path.join(process.cwd(), tree, file), "utf8");
}

function lineWith(text: string, marker: string): string {
  return text.split("\n").find((line) => line.includes(marker)) ?? "";
}

function pw8(tree: string): string {
  const text = read(tree, "_shared/kiwi/parallel-waves.md");
  return text.slice(text.indexOf("**PW-8 "), text.indexOf("**PW-9 "));
}

describe("FR-FLOW-248 AC-1 — kiwi-pm makes one Test-Only test commit for a characterization requirement with no product change", () => {
  it.each(TREES)("FR-FLOW-248 AC-1: %s kiwi-pm states the Test-Only commit beside the two-commit rule", (tree) => {
    const text = read(tree, "kiwi-pm/SKILL.md");
    const rule = lineWith(text, "`Test-Only: <");
    expect(rule).toContain("`Commit-Kind: test`");
    expect(rule).toContain("characterization");
    expect(rule).toContain("red-first");
    expect(text.indexOf("`Test-Only: <")).toBeGreaterThan(text.indexOf("#### `--commit-lane-work`"));
  });
});

describe("FR-FLOW-248 AC-2 — PW-8 admits a Test-Only landing only for a characterization node with mutation evidence and test-only paths", () => {
  it.each(TREES)("FR-FLOW-248 AC-2: %s PW-8 lists the test_kind and red_evidence match among its checks", (tree) => {
    const block = pw8(tree).split("```")[1] ?? "";
    const check = lineWith(block, "test_kind");
    expect(check).toContain("red_evidence[]");
    expect(check).toContain("mutation");
    expect(lineWith(block, "Commit-Kind")).toContain("Test-Only");
  });

  it.each(TREES)("FR-FLOW-248 AC-2: %s PW-8 names the three conditions of a Test-Only landing", (tree) => {
    const rule = lineWith(pw8(tree), "**`Test-Only`");
    expect(rule).toContain("`characterization`");
    expect(rule).toContain('`kind: "mutation"`');
    expect(rule).toMatch(/테스트 파일|test file/);
  });
});

describe("FR-FLOW-248 AC-3 — landing, the verify loop and the resume cursor read a Test-Only commit as landed", () => {
  it.each(TREES)("FR-FLOW-248 AC-3: %s PW-16 counts a Test-Only test commit as the requirement's landing", (tree) => {
    expect(lineWith(read(tree, "_shared/kiwi/parallel-waves.md"), "**PW-16 ")).toContain("`Test-Only`");
  });

  it.each(TREES)("FR-FLOW-248 AC-3: %s the resume cursor treats a Test-Only test commit as done", (tree) => {
    const cursor = read(tree, "_shared/kiwi/parallel-waves.md").split("\n").find((line) => /재개 커서는|resume cursor is/.test(line)) ?? "";
    expect(cursor).toContain("`Test-Only`");
    expect(lineWith(read(tree, "kiwi-orchestrator/references/waves.md"), "Orch-Lane` 과 요구 ID trailer") || lineWith(read(tree, "kiwi-orchestrator/references/waves.md"), "requirement-ID trailer")).toContain("`Test-Only`");
  });

  it.each(TREES)("FR-FLOW-248 AC-3: %s the verify loop's test-first row admits the Test-Only landing", (tree) => {
    const text = read(tree, "_shared/kiwi/verify-loop.md");
    const row = text.split("\n").find((line) => line.includes("`Commit-Kind: test`") && line.includes("PW-8")) ?? "";
    expect(row).toContain("`Test-Only`");
  });
});

describe("FR-FLOW-248 AC-4 — the red-first route and intentionally_empty stay as they were", () => {
  it.each(TREES)("FR-FLOW-248 AC-4: %s PW-8 closes the Test-Only landing to red-first nodes and keeps intentionally_empty", (tree) => {
    const rule = lineWith(pw8(tree), "**`Test-Only`");
    expect(rule).toContain("`red-first`");
    expect(rule).toContain("`intentionally_empty`");
  });
});
