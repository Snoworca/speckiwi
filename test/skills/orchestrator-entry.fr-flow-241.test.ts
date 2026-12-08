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
      /컴팩션 뒤에는 이 진입 문서만 다시 붙는다 — 재개한 세션은 행동하기 전에 4 단계가 지명한 `references\/verbs\.md` 의 절과, 이 문서의 가리킴 줄\(지도\) 가운데 지금 상황에 맞는 references 파일을 다시 읽는다/
    );
  });

  // Only the claude rendering of auto-option.md lists where critical_gates[] may be declared (§5.0.1);
  // the codex and etc renderings, and the mirror built from codex, require the declaration and name no place.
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
