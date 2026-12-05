import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// @req FR-FLOW-239 — a refactoring's tests pin present behaviour: they pass at the start commit and
// fail only under a recorded mutation. kiwi-coder demanded a failing run first, and neither the dispatch
// card nor kiwi-pm had a place to say otherwise, so a worker stalled at red or wrote a test wrong on
// purpose (GitHub issue 43). The default stays red first.

const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

function read(tree: string, file: string): string {
  return readFileSync(path.join(process.cwd(), tree, file), "utf8");
}

describe("FR-FLOW-239 AC-1 — kiwi-coder takes --test-kind characterization and judges it by two checks", () => {
  it.each(TREES)("FR-FLOW-239 AC-1: %s kiwi-coder names the argument with red-first as its default", (tree) => {
    const text = read(tree, "kiwi-coder/SKILL.md");
    expect(text).toMatch(/\| `--test-kind characterization` \(§4\.5\) \| `red-first`/);
    expect(text).toContain("### 4.5 characterization 시험 (`--test-kind characterization`)");
  });

  it.each(TREES)("FR-FLOW-239 AC-1: %s kiwi-coder states the two checks the script runs", (tree) => {
    const section = read(tree, "kiwi-coder/SKILL.md").split("### 4.5 characterization 시험")[1]?.split("\n## ")[0] ?? "";
    expect(section).toContain("**시작 커밋에서 통과**");
    expect(section).toContain("**기록한 뮤테이션으로 red**");
    expect(section).toContain("`red_evidence_meta.mutations`");
    // git diff compares with the index, so a file holding uncommitted work never reads as restored.
    expect(section).toContain("되돌린 파일의 바이트가 적용 전에 읽어 둔 바이트와 같은지 비교해 되돌림을 확인한다");
    expect(section).not.toContain("git diff --quiet");
    expect(section).toContain("`kind: \"mutation\"`");
    expect(section).toContain("`kind: \"failing-test\"`");
  });

  it.each(TREES)("FR-FLOW-239 AC-1: %s kiwi-coder's red-verification row points at the two checks", (tree) => {
    const row = read(tree, "kiwi-coder/SKILL.md").split("\n").find((line) => line.startsWith("| red-verification |")) ?? "";
    expect(row).toContain("`--test-kind characterization` 이면 §4.5 의 두 확인");
  });

  it.each(TREES)("FR-FLOW-239 AC-1: %s kiwi-coder's denominator, flow line and red evidence admit the characterization test", (tree) => {
    const text = read(tree, "kiwi-coder/SKILL.md");
    expect(text).toContain("AC 마다 그것을 인용하는 실패 테스트(§4.5 면 characterization 시험)가 하나 이상 있어야 한다");
    expect(text).toContain("1.4 : red 확인 (테스트 실행 → 의도된 fail, §4.5 면 기록한 뮤테이션의 fail)");
    expect(text).toContain("`kind` 는 기본 실행이면 `\"failing-test\"` 이고");
    expect(text).toContain("`timestamp` / `kind` 5필드");
    expect(text).toContain('  "timestamp": "2026-05-19T03:54:41Z",\n  "kind": "failing-test"\n}');
  });

  it.each(TREES)("FR-FLOW-239 AC-2: %s kiwi-coder's §0.G1 table says what a skipped mutation check triggers", (tree) => {
    const text = read(tree, "kiwi-coder/SKILL.md");
    expect(text).toContain("| characterization 실행(§4.5): 기록한 뮤테이션 확인 없이 Phase 2 로 가려 함 | 차단 + 뮤테이션 확인 재실행 (`tdd-bypass-attempt`) |");
  });

  it.each(["skills/claude/kiwi-coder/SKILL.md", "skills/codex/kiwi-coder/references/extended-workflow.md", "skills/etc/kiwi-coder/references/extended-workflow.md"])(
    "FR-FLOW-239 AC-1: %s state schema carries the red evidence kind",
    (file) => {
      expect(readFileSync(path.join(process.cwd(), file), "utf8")).toContain('"timestamp": "ISO-8601", "kind": "failing-test" }');
    }
  );
});

describe("FR-FLOW-239 AC-2 — the gate and the AC citations stay", () => {
  it.each(TREES)("FR-FLOW-239 AC-2: %s kiwi-coder keeps the citation rule and names skipping the mutation check as a bypass", (tree) => {
    const section = read(tree, "kiwi-coder/SKILL.md").split("### 4.5 characterization 시험")[1]?.split("\n## ")[0] ?? "";
    expect(section).toContain("테스트 줄의 `<REQ-ID> AC-<n>` 인용");
    // One handling per observation: a failing pin is a kept finding the loop fixes, a skipped mutation check is the gate.
    expect(section).toContain("뮤테이션 확인을 건너뛰는 것은 `tdd-bypass-attempt` 다");
    expect(section).toContain("시작 커밋에서 실패하는 시험은 위의 kept finding 으로 §4.3 개선 루프가 다룬다");
    expect(section).not.toContain("시작 커밋에서 실패하는 시험을 characterization 으로 적는 것은");
  });

  it.each(TREES)("FR-FLOW-239 AC-2: %s kiwi-coder's gate row names the skipped mutation check", (tree) => {
    const row = read(tree, "kiwi-coder/SKILL.md").split("\n").find((line) => line.startsWith("| `tdd-bypass-attempt` |")) ?? "";
    expect(row).toContain("characterization 시험의 뮤테이션 확인 생략(§4.5)");
  });
});

describe("FR-FLOW-239 AC-3 — kiwi-pm and the dispatch card carry the kind", () => {
  it.each(TREES)("FR-FLOW-239 AC-3: %s kiwi-pm passes --test-kind through to kiwi-coder", (tree) => {
    const text = read(tree, "kiwi-pm/SKILL.md");
    expect(text).toContain("[--test-kind characterization]   # kiwi-coder 로 pass-through");
    expect(text).toMatch(/\| `--test-kind characterization` \| off — 명시 입력만 kiwi-coder 로 pass-through/);
  });

  // The table and the argument summary said pass-through while the spawn template dropped it.
  it.each(TREES)("FR-FLOW-239 AC-3: %s kiwi-pm's kiwi-coder spawn template carries --test-kind", (tree) => {
    const text = read(tree, "kiwi-pm/SKILL.md");
    const template = text.split("\n").find((line) => line.startsWith("- PASS_THROUGH_FLAGS=")) ?? "";
    expect(template).toContain("/ --test-kind /");
    expect(text).toContain("`--test-kind characterization` 도 같은 방식으로 자식 args 에 그대로 전달한다");
  });

  // The codex and etc renderings of parallel-waves, and the .agents mirror of codex, are English;
  // kiwi-coder and kiwi-pm are Korean in every tree.
  const WAVES: Record<string, readonly string[]> = {
    ko: ["**노드의 `test_kind`**", "`verification_cmd` · 노드의 `test_kind`", "`--test-kind characterization` 은 카드의 `test_kind` 가 `characterization` 일 때만 싣는다"],
    en: ["**A node's `test_kind`**", "`verification_cmd` · the node's `test_kind`", "`--test-kind characterization` is carried only when the card's `test_kind` is `characterization`"]
  };

  it.each(TREES)("FR-FLOW-239 AC-3: %s parallel-waves puts test_kind on the card, the kiwi-pm call and the manifest", (tree) => {
    const text = read(tree, "_shared/kiwi/parallel-waves.md");
    for (const pinned of WAVES[tree === "skills/claude" ? "ko" : "en"] ?? []) expect(text).toContain(pinned);
    // Before the user pass-throughs, so "the last four" still names them.
    expect(text).toMatch(/\[--sds <[^>]+>\] \[--test-kind characterization\] \[--resume\]/);
    expect(text).not.toContain("[--drive] [--test-kind characterization]");
    expect(text).toContain("`{test_id, failure, kind: \"mutation\", mutation}`");
  });
});
