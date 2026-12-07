import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSkillText } from "../support/skill-references.js";

// @req FR-NODE-351 AC-6 — when the user takes an orchestrator run over, the skill has the lead record
// the takeover with the steps done and left, and the run report hands the work over.

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

async function section15(tree: string): Promise<string> {
  const text = (readSkillText(path.join(REPO_ROOT, tree, "kiwi-orchestrator/SKILL.md"))).replace(/\r\n/g, "\n");
  const start = text.indexOf("\n## 15. ");
  expect(start, tree).toBeGreaterThan(0);
  return text.slice(start, text.indexOf("\n## ", start + 1));
}

describe("FR-NODE-351 AC-6 — kiwi-orchestrator records a human takeover and hands the run over", () => {
  it.each(TREES)("FR-NODE-351 AC-6: %s §15 aborts with human-takeover and both step lists, never a borrowed gate", async (tree) => {
    const section = await section15(tree);
    const paragraph = section.slice(section.indexOf("**사람이 run 을 이어받을 때**"));
    expect(paragraph.startsWith("**사람이 run 을 이어받을 때**"), tree).toBe(true);
    const first = paragraph.slice(0, paragraph.indexOf("\n"));
    expect(first).toContain("`reason` 은 `human-takeover`");
    expect(first).toMatch(/`completed` 와 `remaining`\(CLI 는 `--completed` 와 `--remaining`\)에 이미 끝난 단계와 남은 단계의 journal verb/);
    expect(first).toContain("사유에 맞지 않는 다른 게이트를 빌려 적지 않는다");
  });

  it.each(TREES)("FR-NODE-351 AC-6: %s run report gets a handover section with the artifacts and the command that continues", async (tree) => {
    const section = await section15(tree);
    const first = section.slice(section.indexOf("**사람이 run 을 이어받을 때**")).split("\n")[0];
    expect(first).toContain("run 리포트에는 **인계** 절을 더해");
    expect(first).toMatch(/이미 만든 산출물의 경로\(PRD, 설계 lock `design\/00\.design\.lock\.json` 과 동결 설계, 개정한 요구의 ID\)/);
    expect(first).toContain("(`/kiwi-pm --req-filter <요구 ID,...>`)");
  });

  it.each(TREES)("FR-NODE-351 AC-4: %s names the refusal of a reason that is not a gate id", async (tree) => {
    const section = await section15(tree);
    expect(section).toContain("`reason` 이 게이트 id 가 아니면 `abort-reason-outside-vocabulary` 로 거절한다");
  });
});
