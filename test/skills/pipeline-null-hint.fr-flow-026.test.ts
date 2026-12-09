import { describe, expect, it } from "vitest";

import { RENDERINGS, skillFiles, skillSection } from "./kiwi-renderings.js";

// @req FR-FLOW-026 AC-6 — GitHub issue 67: §0.7 asked the user on every `next_hint: null`, while §5.3,
// §10 and the shared event contract read a bare null as the end of the pipeline. Only a null whose
// `notes` record why the next step is ambiguous asks; any other null is reported as the end.

function gateRow(rendering: string): string {
  const text = skillFiles(rendering, "kiwi-pipeline")[0]?.text ?? "";
  return text.split("\n").find((line) => line.startsWith("| §0.7 |")) ?? "";
}

describe("FR-FLOW-026 AC-6 — a null next_hint asks only when its notes give an ambiguity", () => {
  it.each(RENDERINGS)("FR-FLOW-026 AC-6 %s: §0.7 asks on a null next_hint only when notes record the ambiguity", (rendering) => {
    const row = gateRow(rendering);
    expect(row, `${rendering}: kiwi-pipeline has no §0.7 row`).not.toBe("");
    expect(row.split("next_hint = null").length - 1, `${rendering}: §0.7 names a null next_hint somewhere other than its condition and its end rule`).toBe(2);
    expect(row, `${rendering}: §0.7 does not list the ambiguous null as one of its question triggers`).toContain(
      "추천 후보 ≥2 개 / `next_hint = null` 이고 `notes` 가 모호 사유를 적은 경우 / 자기 호출 충돌 / schema major mismatch — 모두 "
    );
  });

  it.each(RENDERINGS)("FR-FLOW-026 AC-6 %s: the chain hand-off exemption between the triggers and the end rule still covers only the two-candidate trigger", (rendering) => {
    expect(gateRow(rendering), `${rendering}: §0.7 widened the chain hand-off exemption past the two-candidate trigger`).toMatch(
      /— 모두 `(?:AskUserQuestion|Codex clarification gate|User clarification gate)` 단일 호출 분해\. §2\.5 체인 핸드오프로 다음 단계가 고정된 경우에 한해 "추천 후보 ≥2 개" 항목에서 제외한다 \(§6\.2\)\. `status` 가 /
    );
  });

  it.each(RENDERINGS)("FR-FLOW-026 AC-6 %s: §0.7 ends with sending any other TASK_DONE null to the §5.3 end report, and NEEDS_USER and FAILED to §0.4", (rendering) => {
    const row = gateRow(rendering);
    expect(row, `${rendering}: §0.7 does not end on what a null without an ambiguity does`).toMatch(
      /\(§6\.2\)\. `status` 가 `TASK_DONE` 인 이벤트의 그 밖의 `next_hint = null` 은 §5\.3 대로 묻지 않고 종료를 보고하고, `status` 가 `NEEDS_USER`·`FAILED` 인 이벤트는 §0\.4 대로 사용자 결정을 받는다\. \|$/
    );
  });

  it.each(RENDERINGS)("FR-FLOW-026 AC-6 %s: §5.3 still reports a null next_hint as the end", (rendering) => {
    const end = skillSection(rendering, "kiwi-pipeline", /^###\s*5\.3\b/);
    expect(end, `${rendering}: §5.3 no longer ends the pipeline on a null next_hint`).toMatch(/`next_hint == null` → "파이프라인 종료\. 다음 작업 대기\."/);
  });
});
