import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSkillText } from "../support/skill-references.js";

// FR-NODE-364 AC-4 — every shipped tree tells the agent to close a verb that records rounds with its
// own result, because a round record never closes it (GitHub issue 90).

const LOOP_RULE =
  "**라운드 기록은 verb 를 닫지 않는다.** `orchestrate round record` 가 쓰는 라운드 줄은 프로그램 카운터의 짝 맞추기에서 빠지므로(FR-NODE-168 AC-7), intent 를 쓰는 kiwi-orchestrator 는 루프가 끝나 다음 단계로 넘어가기 전에 그 루프의 verb — loop D `verify-design` · L `verify-lane` · P `post-merge-verify` · F `final-verify` — 의 `result` 를 MCP `orchestrate_journal_append`(CLI `speckiwi orchestrate journal append`)로 덧붙여 그 intent 를 닫는다.";
const VERB_RULE =
  "라운드를 기록하는 동사 — `verify-design` · `verify-lane` · `post-merge-verify` · `final-verify` — 는 루프가 끝나 다음 단계로 넘어가기 전에 자기 `result` 를 `orchestrate journal append` 로 덧붙인다. 라운드 기록은 동사를 닫지 않는다(`verify-loop.md §5`).";

const cases: Array<[string, string]> = [
  ...["claude", "codex", "etc"].flatMap((tree): Array<[string, string]> => [
    [`skills/${tree}/_shared/kiwi/verify-loop.md`, LOOP_RULE],
    [`skills/${tree}/kiwi-orchestrator/references/verbs.md`, VERB_RULE]
  ]),
  [".agents/skills/_shared/kiwi/verify-loop.md", LOOP_RULE],
  [".agents/skills/kiwi-orchestrator/references/verbs.md", VERB_RULE]
];

describe("FR-NODE-364 AC-4 — the skills say a verb that records rounds is closed with its result", () => {
  it.each(cases)("FR-NODE-364 AC-4: %s states the rule", (relative, rule) => {
    const text = readSkillText(path.join(process.cwd(), relative)).replace(/\r\n/g, "\n");
    expect(text, relative).toContain(rule);
  });

  it.each(cases.filter(([relative]) => relative.endsWith("verify-loop.md")))("FR-NODE-364 AC-4: %s names the refusal an open intent gets", (relative) => {
    const text = readSkillText(path.join(process.cwd(), relative)).replace(/\r\n/g, "\n");
    expect(text, relative).toContain("열린 intent 가 남은 wave 의 `complete` 는 `journal append` 가 `wave-complete-with-open-intent` 로 거절한다");
  });
});
