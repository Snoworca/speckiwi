import { describe, expect, it } from "vitest";

import { RENDERINGS, flat, sentenceWith, skillFiles, skillSection } from "./kiwi-renderings.js";

// @req FR-FLOW-243 — kiwi-pipeline takes an approved PRD path as a work input, hands it to the
// cycle's first kiwi-srs as PRD_PATH without calling kiwi-prd itself, and runs the chain without
// the between-stages question while the real gates still halt.

function part(rendering: string, heading: RegExp): string {
  return skillSection(rendering, "kiwi-pipeline", heading);
}

function prdSection(rendering: string): string {
  return part(rendering, /^###\s*7\.2\.1\b/);
}

describe("FR-FLOW-243 — a PRD path is a work input handed to kiwi-srs", () => {
  it.each(RENDERINGS)("FR-FLOW-243 AC-1 %s: the closed work-input list names a PRD path", (rendering) => {
    const list = sentenceWith(flat(part(rendering, /^###\s*1\.2\b/)), /작업 입력은 다음으로 닫힌다:/) ?? "";
    expect(list, `${rendering}: §1.2 has no closed work-input list`).not.toBe("");
    expect(list, `${rendering}: a PRD path is not a work input`).toMatch(/PRD 경로\(`docs\/prd\/\*\.prd\.md`/);
  });

  it.each(RENDERINGS)("FR-FLOW-243 AC-2 %s: the first kiwi-srs gets PRD_PATH and kiwi-pipeline never calls kiwi-prd", (rendering) => {
    const text = flat(prdSection(rendering));
    expect(text, `${rendering}: §7.2.1 is missing`).not.toBe("");
    const handoff = sentenceWith(text, /PRD_PATH=<그 경로>/) ?? "";
    // kiwi-srs §1.1 requires REQ_TEXT or REQ_PATH; a PRD under REQ_PATH is the PRD it judges, and
    // PRD_PATH alone would leave the required input empty.
    expect(handoff, `${rendering}: the PRD path is not passed as both REQ_PATH and PRD_PATH`).toMatch(
      /사이클의 첫 `\/kiwi-srs` 를 `REQ_PATH=<그 경로> PRD_PATH=<그 경로>` 로 부른다/
    );
    expect(text, `${rendering}: kiwi-pipeline is allowed to call kiwi-prd`).toMatch(/본 스킬은 `kiwi-prd` 를 부르지 않는다/);
    expect(text, `${rendering}: the once-only effect is not stated`).toMatch(/`kiwi-prd` 는 한 번만 돈다/);
  });

  // The issue hand-off (FR-FLOW-205) and every other entry pass no PRD_PATH; only the PRD work input does.
  it.each(RENDERINGS)("FR-FLOW-243 AC-2 %s: PRD_PATH appears nowhere in kiwi-pipeline outside §7.2.1", (rendering) => {
    const whole = skillFiles(rendering, "kiwi-pipeline").map((file) => file.text).join("\n");
    const own = prdSection(rendering);
    expect(own, `${rendering}: §7.2.1 is missing`).not.toBe("");
    const outside = whole.replace(own, "");
    expect(outside.includes("PRD_PATH"), `${rendering}: PRD_PATH is passed outside the PRD work input`).toBe(false);
  });

  it.each(RENDERINGS)("FR-FLOW-243 AC-3 %s: an approved PRD lifts the between-stages question and the real gates still halt", (rendering) => {
    const text = flat(prdSection(rendering));
    const lift = sentenceWith(text, /승인 값\(`kiwi-prd` 가 승인 때 쓰는 값\)이면/) ?? "";
    expect(lift, `${rendering}: an approved PRD does not lift the question`).toMatch(/`Status` 행이 승인 값\(`kiwi-prd` 가 승인 때 쓰는 값\)이면 §6\.1 의 단계 사이 2지선다를 묻지 않는다/);
    const halt = sentenceWith(text, /그대로 멈춘다/) ?? "";
    for (const gate of [/§0\.4 `NEEDS_USER` · `FAILED`/, /§0\.AG critical gate/, /`test-sufficiency-gap`/, /후보가 둘 이상/]) {
      expect(halt, `${rendering}: ${gate} no longer halts an approved-PRD cycle`).toMatch(gate);
    }
    const cycle = part(rendering, /^###\s*6\.1\b/).split("\n").find((line) => /^- 작업 입력을 실은 진입/.test(line)) ?? "";
    expect(cycle, `${rendering}: §6.1 does not name the approved-PRD exemption`).toMatch(
      /면제는 작업 입력이 승인된 PRD 일 때 하나뿐이다 \(§7\.2\.1\)/
    );
    // The §2.5 sentence on the gate after kiwi-sds would otherwise still ask under an approved PRD.
    const sdsGate = part(rendering, /^##\s*2\.5\b/).split("\n").find((line) => /`kiwi-sds` 뒤의 단계 사이 게이트/.test(line)) ?? "";
    expect(sdsGate, `${rendering}: the gate after kiwi-sds ignores the approved-PRD exemption`).toMatch(
      /승인된 PRD 로 들어와 단계 사이 질문이 없는 경우\(§7\.2\.1\)를 빼면/
    );
  });

  it.each(RENDERINGS)("FR-FLOW-243 AC-4 %s: an unapproved PRD keeps the question and the exemption adds no --auto", (rendering) => {
    const text = flat(prdSection(rendering));
    expect(text, `${rendering}: an unapproved PRD also skips the question`).toMatch(/`Status` 행이 승인 값이 아니면 이 면제는 없고 2지선다가 그대로 적용된다/);
    expect(text, `${rendering}: the exemption is allowed to pass --auto`).toMatch(/이 면제는 자식에 `--auto` 를 붙이지 않는다/);
  });
});
