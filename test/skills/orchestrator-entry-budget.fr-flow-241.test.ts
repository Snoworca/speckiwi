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
    // The bodies, not only the headings: a heading kept over a pointer line would pass a heading check
    // while the rule it heads is gone from what a compaction attaches.
    for (const body of [
      "intake 가 받은 요청에 PRD 경로가 없으면 조사보다 먼저 `kiwi-prd` 를 불러 승인된 PRD 를 만든다.",
      "§1 재개 절차의 3 단계가 재개할 run 이 없다고 답한 새 호출이면,",
      "바닥에 걸리면 넘기지 않는다: 저장소 밖에 쓰는 작업,",
      'Skill({ skill: "kiwi-pipeline", args: "docs/prd/{prd}.prd.md',
      "3. speckiwi orchestrate resume --json",
      "컴팩션 뒤에는 이 진입 문서만 다시 붙는다"
    ]) {
      expect(entry.includes(body), `${rendering}: the entry no longer carries ${JSON.stringify(body)}`).toBe(true);
    }
    const pointers = entry.split("\n").filter((line) => /^> 이 절은 \[references\//.test(line));
    expect(pointers.length, `${rendering}: the map is not the nine pointer lines`).toBe(9);
    const verbs = pointers.find((line) => line.includes("[references/verbs.md]")) ?? "";
    expect(verbs, `${rendering}: the verbs pointer does not send Phase 4 to §V.final-verify`).toMatch(
      /재개 때 `next_action\.verb` 의 절 하나만 읽고, Phase 4 에서 run 창 종료 리뷰를 돌리거나 run 종료 줄을 쓸 때는 §V\.final-verify 를 읽는다\.$/
    );
    const gates = entry.split("\n").find((line) => /^> 이 절은 \[references\/gates\.md\]/.test(line)) ?? "";
    expect(gates, `${rendering}: the map does not point to the gate tables or say when to read them`).toMatch(
      /「0\.G-0\.S」에 있다 — 게이트가 발동했을 때와 게이트 id · 심각도 · `--auto` 중단 여부를 찾을 때 읽는다\.$/
    );
  });
});
