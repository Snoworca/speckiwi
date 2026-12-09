import { describe, expect, it } from "vitest";

import { RENDERINGS, skillFiles, skillSection } from "./kiwi-renderings.js";

// @req FR-FLOW-244 — GitHub issue 68: the kiwi-srs update order replaced a changed requirement with a
// new ID and discarded the old one, against SRS-MD section 11.4-3 and the tool's lower-edit-re-promote
// path; the addition-site cap blocked a lowered requirement, and section 0.G2 asked on every requirement
// of a past target even when an approved PRD named it.

const update = (rendering: string) => skillSection(rendering, "kiwi-srs", /^####\s*update\s*$/);
const all = (rendering: string) => skillFiles(rendering, "kiwi-srs").map((doc) => doc.text).join("\n");
const rows = (text: string) => text.split("\n").filter((line) => line.startsWith("|"));

describe("FR-FLOW-244 AC-1 — an update edits the requirement in place by default", () => {
  it.each(RENDERINGS)("FR-FLOW-244 AC-1 %s: the default branch lowers, edits in place, records a Change Note and leaves the re-promotion to the review hop", (rendering) => {
    const text = update(rendering);
    expect(text, `${rendering}: kiwi-srs has no update procedure`).not.toBe("");
    expect(text, `${rendering}: the in-place branch is not the default`).toContain("**(1) 제자리 수정 (기본)**");
    expect(text, `${rendering}: the in-place branch does not cite SRS-MD 11.4-3`).toContain("SRS-MD §11.4-3");
    expect(text, `${rendering}: a verified requirement is not lowered first`).toContain('REQ-X 가 `verified` 면 먼저 `update_status { id: REQ-X, status: "implemented", reason: "{delta}" }` 로 내린다');
    expect(text, `${rendering}: a requirement below verified is moved too`).toContain("`implemented` 이하인 요구는 상태를 바꾸지 않는다");
    expect(text, `${rendering}: a ticked criterion edited in place keeps a tick its evidence may not cover`).toContain("기존 증거가 새 문장을 덮지 않으면 체크를 풀고 증거를 더한다");
    for (const tool of ["`edit_requirement_fields`", "`edit_acceptance_criterion`", "`append_acceptance_criterion`", "`add_change_note"]) {
      expect(text, `${rendering}: the in-place branch does not name ${tool}`).toContain(tool);
    }
    expect(text, `${rendering}: the in-place branch does not keep the ID`).toContain("ID 는 바꾸지 않는다");
    expect(text, `${rendering}: the re-promotion is not left to the review hop`).toContain("재승격은 리뷰 홉 `--close-reqs` 가 한다");
    expect(text, `${rendering}: the in-place branch does not say how its Code trace is added`).toContain(
      "6. 고칠 코드 지점의 Code trace 는 new-feature 와 같이 `add_trace_link` 의 `notes` 에 `trace_intent=<값>` 으로 단다 — 이 갈래는 §0.G3 의 상한 밖이다."
    );
  });
});

describe("FR-FLOW-244 AC-2 — a new ID only for a split or a replacement", () => {
  it.each(RENDERINGS)("FR-FLOW-244 AC-2 %s: the replacement branch comes second, cites 11.4-4 and names the discard confirmation", (rendering) => {
    const text = update(rendering);
    const inPlace = text.indexOf("**(1) 제자리 수정 (기본)**");
    const replace = text.indexOf("**(2) 대체 (쪼개기·다른 요구로 바꾸기)**");
    expect(replace, `${rendering}: the update procedure has no replacement branch`).toBeGreaterThan(-1);
    expect(replace, `${rendering}: the replacement branch is not after the in-place default`).toBeGreaterThan(inPlace);
    const branch = text.slice(replace);
    expect(branch, `${rendering}: the replacement branch does not cite SRS-MD 11.4-4`).toContain("SRS-MD §11.4-4");
    expect(branch, `${rendering}: the replacement branch does not name every protected status for the discard confirmation`).toContain(
      "REQ-X 가 verified·stable·frozen 이거나 증거가 있는 implemented 면 이 호출은 `confirmDiscardVerified: true` 없이 `MUTATION_DENIED` 로 거절된다"
    );
    expect(branch, `${rendering}: supersede_requirement is not offered in place of steps 2-4`).toContain(
      "2~4단계 대신 `supersede_requirement` 한 번으로 후속 요구를 만들고 기존 요구를 `discarded` 로 바꿀 수도 있다(그때는 2~4단계를 따로 부르지 않는다)"
    );
    const text2 = all(rendering);
    expect(text2, `${rendering}: the no-reuse rule is still the reason for a new ID`).not.toContain("§11.4 ID 재사용 금지");
    expect(text2, `${rendering}: the caveats still discard the old requirement on every update`).not.toContain("update 시 기존 REQ는 `discarded` (재사용 금지)");
    expect(text2, `${rendering}: the caveats do not keep the ID on an update`).toContain("update 는 기존 REQ 를 제자리에서 고치고 ID 를 유지한다(SRS-MD §11.4-3)");
    expect(text2, `${rendering}: the convergence check still asks every update for a discarded REQ`).toContain(
      "update 분류 중 대체(쪼개기·다른 요구로 바꾸기) 갈래는 discarded REQ에 NEW-ID 참조 명시, 제자리 수정 갈래는 Change Note 명시"
    );
  });
});

describe("FR-FLOW-244 AC-3 — the addition-site cap applies only to a requirement the run created", () => {
  it.each(RENDERINGS)("FR-FLOW-244 AC-3 %s: §0.G3 keys the cap on a new requirement and exempts an in-place update", (rendering) => {
    const table = rows(skillSection(rendering, "kiwi-srs", /^####\s*§0\.G3\b/));
    const cap = table.find((row) => row.includes("`trace_intent=addition_site` 잔존")) ?? "";
    expect(cap, `${rendering}: §0.G3 has no cap row`).not.toBe("");
    expect(cap, `${rendering}: the cap is not limited to a requirement the run created`).toContain("이번 실행이 새로 만든 REQ");
    const exempt = table.find((row) => row.includes("제자리 수정")) ?? "";
    expect(exempt, `${rendering}: §0.G3 does not exempt an in-place update`).toBe(
      "| 기존 요구를 고치는 update(§9.2 제자리 수정) | 상한 밖이다 — 고칠 지점에 `addition_site` Code trace 를 달아도 내린 `implemented` 상태를 그대로 둔다 |"
    );
    expect(table.at(-1), `${rendering}: the exemption sits between the cap and the row that refers back to it`).toBe(exempt);
    expect(table[table.indexOf(cap) + 1], `${rendering}: the refusal row does not follow the cap it refers to`).toMatch(/^\| 위 상한 행의 상태에서 /);
    const core = all(rendering).split("\n").find((line) => line.startsWith("| §0.14 |")) ?? "";
    expect(core, `${rendering}: §0.14 still caps every requirement`).toContain(
      "**Status cap**: 이번 실행이 새로 만든 REQ 의 어느 trace 라도 `trace_intent=addition_site` 잔존 시 그 REQ 의 status 는 `planned` 상한 — 기존 요구를 고치는 update(§9.2 제자리 수정)는 이 상한 밖이다(§0.G3)."
    );
    expect(all(rendering), `${rendering}: the next-step table still caps an affected requirement`).toContain("| C | 이번 실행이 만든 신규 REQ 중 `addition_site` trace 잔존 |");
  });
});

describe("FR-FLOW-244 AC-4 — an approved PRD's requirement in another target is fixed without asking", () => {
  it.each(RENDERINGS)("FR-FLOW-244 AC-4 %s: §0.G2 fixes it in place, keeps its target and reports it, and still asks without such a PRD", (rendering) => {
    const table = rows(skillSection(rendering, "kiwi-srs", /^####\s*§0\.G2\b/));
    const approved = table.find((row) => row.includes("묻지 않고 그 자리에서 고친다")) ?? "";
    expect(approved, `${rendering}: §0.G2 has no row for an approved PRD`).not.toBe("");
    expect(approved, `${rendering}: the approved-PRD row is not limited to the same scope, an approved PRD and its scope`).toMatch(
      /^\| update 대상 REQ 가 같은 scope 의, 다른 target 인 요구이고, 작업 입력이 승인된 PRD 이며 그 범위가 이 기존 요구의 수정을 담음 \| /
    );
    expect(approved, `${rendering}: the approved-PRD row still asks`).toContain("묻지 않고 그 자리에서 고친다");
    expect(approved, `${rendering}: the approved-PRD row moves the requirement`).toContain("(target 을 옮기는 도구를 부르지 않는다)");
    expect(approved, `${rendering}: the approved-PRD row does not report the original target`).toContain("원래 target 을 적는다");
    expect(approved, `${rendering}: the approved-PRD row adds a move`).not.toMatch(/retarget_requirements|옮긴다/);
    const ask = table.find((row) => row.startsWith("| conflict 대상 REQ 가 다른 scope/target 이거나")) ?? "";
    expect(ask, `${rendering}: §0.G2 does not ask for a conflict, another scope, or a target without an approved PRD`).toMatch(
      /^\| conflict 대상 REQ 가 다른 scope\/target 이거나, update 대상 REQ 가 다른 scope 이거나, update 대상 REQ 가 다른 target 인데 작업 입력이 승인된 PRD 가 아니거나 그 범위에 이 수정이 없음 \| 즉시 중단 \+ (?:AskUserQuestion|Codex clarification gate|User clarification gate) \|$/
    );
  });
});

describe("FR-FLOW-244 AC-5 — improvement and verification follow the two branches", () => {
  it.each(RENDERINGS)("FR-FLOW-244 AC-5 %s: the keep list and the improvement step split in-place from replacement", (rendering) => {
    const text = all(rendering);
    expect(text, `${rendering}: the keep list still asks every update for a supersede`).not.toContain("update 인데 supersede·Change Notes 없음");
    expect(text, `${rendering}: the keep list does not check an in-place update for its Change Note`).toContain("제자리 수정 update 인데 Change Note 없음");
    expect(text, `${rendering}: the keep list does not check a replacement for its supersedes link`).toContain("대체 update 인데 `supersedes` 없음");
    expect(text, `${rendering}: the improvement step still replaces a changed statement with a new ID`).toContain("statement 변경 필요 → §9.2 update 의 제자리 수정 갈래");
    expect(text, `${rendering}: a dropped in-place edit is not reverted without discarding the requirement`).toContain(
      "이번 실행이 바꾼 기존 AC 와 제자리 수정으로 바꾼 기존 요구의 필드는 바꾸기 전 문장으로 되돌린다 — 기존 요구는 폐기하지 않는다."
    );
  });
});
