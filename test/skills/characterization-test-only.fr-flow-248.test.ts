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
    const check = lineWith(block, "requirement_test_kinds");
    expect(check).toMatch(/^착지한 요구마다|^for each landed requirement/);
    expect(check).toContain("red_evidence[]");
    // Without this a guard's mutation entry made the list non-empty for a behaviour requirement that never went red.
    expect(check).toMatch(/항목이 하나 이상 있고|at least one red_evidence\[\] entry names it/);
    expect(check).toMatch(/intentionally_empty 면 면제|waived for intentionally_empty/);
    expect(check).toContain("mutation");
    expect(lineWith(block, "Commit-Kind")).toContain("Test-Only");
  });

  it.each(TREES)("FR-FLOW-248 AC-2: %s PW-8 names the three conditions of a Test-Only landing", (tree) => {
    const rule = lineWith(pw8(tree), "**`Test-Only`");
    expect(rule).toContain("`characterization`");
    expect(rule).toContain('`kind: "mutation"`');
    expect(rule).toMatch(/테스트 파일|test file/);
    // The requirement's own kind and evidence, not the node's: a mixed node always holds a failing-test entry.
    expect(rule).toMatch(/그 요구의 시험 종류가 `characterization` 이고|that requirement's kind is `characterization`/);
    expect(rule).toMatch(/그 요구를 적은 `red_evidence\[\]` 항목이 하나 이상 있고 모두|at least one `red_evidence\[\]` entry names that requirement and every such entry/);
  });

  it.each(TREES)("FR-FLOW-248 AC-2: %s PW-8 reads the kind from the graph and refuses unnamed evidence in a mixed node", (tree) => {
    const rule = lineWith(pw8(tree), tree === "skills/claude" ? "**요구별 대조.**" : "**Per-requirement comparison.**");
    expect(rule).toContain("`orchestrate wave show`");
    expect(rule).toMatch(/워커의 카드나 보고가 아니라|not from the worker's card or report/);
    expect(rule).toMatch(/노드의 모든 요구가 같은 시험 종류일 때만|only when every requirement of the node has the same kind/);
  });
});

describe("FR-FLOW-248 AC-5 — a requirement overridden to characterization in a red-first node lands by Test-Only only", () => {
  it.each(TREES)("FR-FLOW-248 AC-5: %s PW-8 fails such a requirement that has an implementation commit", (tree) => {
    const rule = lineWith(pw8(tree), tree === "skills/claude" ? "**요구별 대조.**" : "**Per-requirement comparison.**");
    expect(rule).toMatch(/`test_kind` 가 `red-first` 인 노드에서 시험 종류가 `characterization` 인 요구는 `Test-Only` 로만 착지한다|In a node whose `test_kind` is `red-first`, a requirement whose kind is `characterization` lands by `Test-Only` only/);
    expect(rule).toMatch(/그 요구에 구현 커밋이 있으면 판정 실패다|an implementation commit for it fails the verdict/);
    // One retry rule for every failed verdict: the gate definitions elsewhere know no exception.
    expect(pw8(tree)).not.toMatch(/재시도를 막은|bars the retry|without a retry/);
  });
});

describe("FR-FLOW-248 AC-6 — a resumed worker carries the evidence of the requirements it skips", () => {
  it.each(TREES)("FR-FLOW-248 AC-6: %s the resume rules say where that evidence comes from", (tree) => {
    const text = read(tree, "_shared/kiwi/parallel-waves.md");
    const rule = lineWith(text.slice(text.indexOf("\n## 6. ")), tree === "skills/claude" ? "**건너뛴 요구의 증거.**" : "**Evidence of a skipped requirement.**");
    expect(rule).toContain("`red_evidence[]`");
    expect(rule).toMatch(/앞 매니페스트의 항목을 옮긴다|carries over the entries of the earlier manifest/);
    expect(rule).toMatch(/그 요구의 테스트 커밋에서|at that requirement's test commit/);
    expect(rule).toMatch(/뮤테이션을 적용해|under the mutation/);
    // An entry that failed the comparison would fail it again if it were carried over.
    expect(rule).toMatch(/시험 종류와 맞지 않으면|does not match the requirement's kind/);
    expect(rule).toContain("`git worktree add --detach`");
    expect(text.slice(text.indexOf("\n## 6. "))).toMatch(/그 범위에 그 lane 의 `Test-Only` 테스트 커밋이 있는 요구도 같다|The same holds for a requirement whose `Test-Only` test commit of that lane lies in that range/);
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
    expect(rule).toMatch(/`red-first` 요구에는 이 형식이 없다|A `red-first` requirement has no such form/);
    expect(rule).toContain("`intentionally_empty`");
  });
});
