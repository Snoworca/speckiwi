import { describe, expect, it } from "vitest";

import { RENDERINGS, skillFiles, skillSection } from "./kiwi-renderings.js";

// @req FR-FLOW-246 — GitHub issue 66: a kiwi-pipeline cycle started from an approved PRD still asked
// the kiwi-pm T-final question, and its feasibility step evaluated the whole active target. The
// feasibility stable-promotion confirmation and the kiwi-coder cost notice stay.

const text = (rendering: string, skill: string) => skillFiles(rendering, skill).map((doc) => doc.text).join("\n");
const GATE = /(?:AskUserQuestion|Codex clarification gate|User clarification gate)/;

describe("FR-FLOW-246 AC-1 — kiwi-pm does not ask the T-final question under a parent-owned review hop", () => {
  it.each(RENDERINGS)("FR-FLOW-246 AC-1 %s: the §0.8 list and the T-final pseudocode skip the question only for --review-hop-owned-by-parent", (rendering) => {
    const pm = text(rendering, "kiwi-pm");
    const row = pm.split("\n").find((line) => line.startsWith("| §0.8 |")) ?? "";
    expect(row, `${rendering}: §0.8 still asks the T-final question in a parent-owned run`).toContain(
      "③ T-final mutation 제안 승인 (§6.2) — `--review-hop-owned-by-parent` 로 불린 실행은 묻지 않고 §6.2 의 승급 규칙(FR-FLOW-194 AC-7, `--sds` 면 AC-9)대로 승급한다 ④"
    );
    const lines = pm.split("\n");
    const at = lines.findIndex((line) => line.trim().startsWith("# 3. 사용자 승인 (--auto 면 자동, 단 backward transition 차단)"));
    expect(at, `${rendering}: kiwi-pm has no T-final approval step`).toBeGreaterThan(-1);
    const step = lines.slice(at, at + 6).join("\n");
    expect(step, `${rendering}: the T-final question is not skipped for a parent-owned run`).toMatch(/IF NOT args\.auto AND NOT args\.review_hop_owned_by_parent:/);
    expect(step, `${rendering}: the skip does not keep the guards`).toContain(
      "# --review-hop-owned-by-parent(kiwi-pipeline 사이클)면 묻지 않고 FR-FLOW-194 AC-7(`--sds` 면 AC-9)대로 승급한다 — 역방향 차단·dryRun·validate_spec 게이트는 그대로 둔다"
    );
    expect(step, `${rendering}: a directly invoked kiwi-pm no longer asks`).toMatch(new RegExp(`choice = ${GATE.source}\\(`));
    // A parent-owned run promotes: between the approval step and the mutation step the only early
    // return is the user's skip answer, which a parent-owned run never reaches.
    const apply = lines.findIndex((line, index) => index > at && line.trim().startsWith("# 4. 실제 mutation"));
    expect(apply, `${rendering}: the T-final mutation step does not follow the approval step`).toBeGreaterThan(at);
    const returns = lines.slice(at, apply).filter((line) => /\bRETURN\b/.test(line));
    expect(returns.length, `${rendering}: a parent-owned run can return before promoting`).toBe(1);
    const skip = lines.slice(at, apply).findIndex((line) => line.includes('IF choice == "B":'));
    expect(skip, `${rendering}: the one early return is not the user's skip answer`).toBeGreaterThan(-1);
  });
});

describe("FR-FLOW-246 AC-2 — the cycle runs feasibility on its own requirements", () => {
  it.each(RENDERINGS)("FR-FLOW-246 AC-2 %s: §2.5.1 calls kiwi-srs-feasibility with the cycle's --req-filter", (rendering) => {
    const step = skillSection(rendering, "kiwi-pipeline", /^###\s*2\.5\.1\b/);
    expect(step, `${rendering}: §2.5.1 does not scope feasibility to the cycle`).toContain(
      "부를 때는 `kiwi-srs-feasibility --req-filter <사이클 요구 ID>` 로 이 사이클의 요구만 평가한다"
    );
    expect(step, `${rendering}: §2.5.1 drops the stable-promotion question or adds an exception after it`).toMatch(
      / 부를 때는 `kiwi-srs-feasibility --req-filter <사이클 요구 ID>` 로 이 사이클의 요구만 평가한다 — 이 사이클과 무관한 요구의 stable·deprecated 제안이 질문에 오르지 않게 하기 위해서다\. 평가 결과의 stable 승급 질문은 그대로 남는다\.$/m
    );
    expect(text(rendering, "kiwi-srs-feasibility"), `${rendering}: kiwi-srs-feasibility does not take --req-filter`).toContain(
      '| "이 REQ 만 재평가", "REQ 지정 feasibility" | `--req-filter <REQ-ID[,…]>` (그 REQ 만 평가·`update_stability`; §3.3 필터) |'
    );
  });
});

describe("FR-FLOW-246 AC-3 — the stable confirmation and the cost notice stay", () => {
  it.each(RENDERINGS)("FR-FLOW-246 AC-3 %s: feasibility still confirms stable promotion and kiwi-coder still has its cost gate", (rendering) => {
    expect(text(rendering, "kiwi-srs-feasibility"), `${rendering}: feasibility no longer confirms stable promotion`).toContain("| §0.7 | **stable/frozen 승급은 항상 사용자 확인**. 정책 파일이 자동 허용으로 설정해도 본 §0.7 우선.");
    expect(text(rendering, "kiwi-coder"), `${rendering}: kiwi-coder lost its cost gate`).toContain("`cost-warning-large-task`");
  });
});
