import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { REPO_ROOT, tableRows } from "./kiwi-orchestrator-variants.js";
import { RENDERINGS, flat, skillSection } from "./kiwi-renderings.js";

// @req FR-FLOW-241 — what the entry document of kiwi-orchestrator keeps, and how a resumed session
// finds what it left in references/.

describe("FR-FLOW-241 — a resumed session reads again what the entry document points to", () => {
  it.each(RENDERINGS)("FR-FLOW-241 AC-5 %s: the resume procedure says only the entry is attached again after a compaction", (rendering) => {
    const resume = flat(skillSection(rendering, "kiwi-orchestrator", /^##\s*1\. 재개 절차/));
    expect(resume, `${rendering}: §1 is missing`).not.toBe("");
    expect(resume, `${rendering}: §1 does not say what a resumed session reads again`).toMatch(
      /컴팩션 뒤에는 이 진입 문서만 다시 붙는다 — 4 단계가 읽기를 좁히는 것은 run 상태를 대화나 다른 절에서 복원하지 말라는 뜻이고, 이 문서의 가리킴 줄이 지명하는 references 파일은 그 제한에 들지 않는다\. 재개한 세션은 5 단계까지 마친 뒤 6 단계에서 행동하기 전에, 그 행동이 이 문서의 가리킴 줄\(지도\)이 적은 상황에 해당하면 그 references 파일을 다시 읽는다\. 4 단계가 blocking 이면 응답에 `next_action` 이 없으므로 카드의 동사를 수행하지 않는다 — 그 게이트 이름으로 gates\.md 와 지도가 지명한 절을 읽고, 그 절이 시키는 대로 멈추고 보고한다\./
    );
  });

  // Only the claude rendering of auto-option.md lists where critical_gates[] may be declared (§5.0.1);
  // the codex and etc renderings, and the mirror built from codex, require the declaration and name no place.
  it.each(RENDERINGS)("FR-FLOW-241 AC-3 %s: a moved convention names the skill, not the file it now lives in", (rendering) => {
    const common = flat(skillSection(rendering, "kiwi-orchestrator", /^##\s*0\. 공통 규약/));
    expect(common, `${rendering}: §0 is missing`).not.toBe("");
    expect(common, `${rendering}: §0.1 still says "본 문서" for the skill`).toMatch(/본 스킬은 오케스트레이션 로직만 담당한다/);
    expect(common, `${rendering}: a moved §0 sentence still says "본 문서"`).not.toMatch(/본 문서/);
  });
  it.each(RENDERINGS)("FR-FLOW-241 AC-1 %s: auto-option.md allows critical_gates[] in a references file the entry points to", (rendering) => {
    const text = readFileSync(path.join(REPO_ROOT, rendering, "_shared", "kiwi", "auto-option.md"), "utf8").replace(/\r\n/g, "\n");
    if (!text.includes("### 5.0.1")) {
      expect(text, `${rendering}: auto-option.md no longer requires critical_gates[]`).toMatch(/must declare\s+`critical_gates\[\]`/);
      return;
    }
    const start = text.indexOf("### 5.0.1");
    const end = text.indexOf("### 5.1", start);
    const rows = tableRows(text.slice(start, end));
    const row = rows.find((candidate) => /진입 문서가 가리키는 references 파일/.test(candidate.cells[0] ?? ""));
    expect(row, `${rendering}: §5.0.1 has no row for a references file`).toBeDefined();
    expect(row?.cells[1] ?? "", `${rendering}: the row does not name kiwi-orchestrator's gate file`).toMatch(
      /kiwi-orchestrator §0\.G · §0\.S \(`references\/gates\.md`\) — 진입 문서를 컴팩션 예산 안에 두려고 옮겼을 때만 쓴다/
    );
  });
});
