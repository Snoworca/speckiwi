import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSkillText } from "../support/skill-references.js";

// @req FR-NODE-356 AC-4 — the skills write and read the `Removes` row of a contradiction resolution,
// and wave-decomposition §5 reports resolvedItems without stopping, in every shipped tree.

const ROOTS = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

async function read(relative: string): Promise<string> {
  return readSkillText(path.join(process.cwd(), relative)).replace(/\r\n/g, "\n");
}

describe("FR-NODE-356 AC-4 — the skills use the Removes row", () => {
  it.each(ROOTS)("%s/kiwi-prd writes the row on a resolution that removes an in-scope item", async (root) => {
    const text = await read(`${root}/kiwi-prd/SKILL.md`);
    expect(text).toContain("해소가 통째로 없앤 in-scope 항목은 그 proposal 의 `Removes` 행에 적는다.");
  });

  it.each(ROOTS)("%s/kiwi-srs reads a removed item from the Removes row", async (root) => {
    expect(await read(`${root}/kiwi-srs/SKILL.md`)).toContain("그 해소의 `Removes` 행에 적힌 in-scope 항목은 `prd_items[]` 에 그 proposal 을 가리켜 `resolved` 로 적고");
  });

  it.each(ROOTS)("%s/kiwi-tdd reads a removed item from the Removes row", async (root) => {
    expect(await read(`${root}/kiwi-tdd/SKILL.md`)).toContain("기록된 해소의 `Removes` 행에 적힌 in-scope 항목은 (a) 의 fail 로 세지 않고");
  });

  it.each(ROOTS)("%s/kiwi-orchestrator reads a removed item from the Removes row", async (root) => {
    expect(await read(`${root}/kiwi-orchestrator/SKILL.md`)).toContain("그 해소의 `Removes` 행에 적힌 in-scope 항목은 PRD 커버리지와 사후 검증에서 fail 로 세지 않고");
  });

  it.each(ROOTS)("%s wave-decomposition §5 reports resolvedItems without stopping", async (root) => {
    const text = await read(`${root}/_shared/kiwi/wave-decomposition.md`);
    const section = text.slice(text.indexOf("## 5."), text.indexOf("## 6."));
    expect(section).toContain("`resolvedItems` 의 항목은 기록된 해소의 `Removes` 행이 없앤 항목이므로 멈추지 않고, 그 해소 proposal(`resolvedBy`)과 함께 보고한다");
  });
});
