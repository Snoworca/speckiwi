import path from "node:path";

import { describe, expect, it } from "vitest";

import { readSkillEntry } from "../support/skill-references.js";
import { REPO_ROOT } from "./kiwi-orchestrator-variants.js";
import { RENDERINGS } from "./kiwi-renderings.js";
import { COMPACTION_TOKEN_BUDGET, estimateTokens } from "./skill-token-estimate.js";

// @req FR-FLOW-241 AC-1 — the one test that reads the orchestrator entry document alone: its size.
describe("FR-FLOW-241 AC-1 — the entry document fits the compaction budget and holds what every run needs", () => {
  it.each(RENDERINGS)("FR-FLOW-241 AC-1 %s: SKILL.md alone estimates at no more than the compaction budget", (rendering) => {
    const entry = readSkillEntry(path.join(REPO_ROOT, rendering, "kiwi-orchestrator", "SKILL.md")).replace(/\r\n/g, "\n");
    expect(estimateTokens(entry), `${rendering}: the entry document is over ${COMPACTION_TOKEN_BUDGET} estimated tokens`).toBeLessThanOrEqual(COMPACTION_TOKEN_BUDGET);
    const headings = entry.split("\n").filter((line) => /^## /.test(line));
    for (const kept of [/^## 핵심 규칙/, /^## 판정 — run 을 만들기 전에/, /^## 1\. 재개 절차/]) {
      expect(headings.some((heading) => kept.test(heading)), `${rendering}: the entry lost ${kept}`).toBe(true);
    }
    expect(entry, `${rendering}: the entry has no frontmatter`).toMatch(/^---\nname: kiwi-orchestrator\ndescription: /);
    const gates = entry.split("\n").find((line) => /^> 이 절은 \[references\/gates\.md\]/.test(line)) ?? "";
    expect(gates, `${rendering}: the map does not point to the gate tables or say when to read them`).toMatch(
      /「0\.G-0\.S」에 있다 — 게이트가 발동했을 때와 게이트 id · 심각도 · `--auto` 중단 여부를 찾을 때 읽는다\.$/
    );
  });
});
