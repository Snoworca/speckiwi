import { describe, expect, it } from "vitest";
import { readRepoFile } from "./kiwi-renderings.js";

// @req FR-NODE-366 AC-10 — the run contracts keep the draft's identity record and say how a run whose ID
// was repointed is relinked; a skill that dropped the record would leave the checks nothing to compare.

const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];
const lineOf = (file: string, holds: string): string => readRepoFile(file).split(/\r?\n/).find((line) => line.includes(holds)) ?? "";

describe("FR-NODE-366 AC-10 the run contracts carry the identity record", () => {
  it.each(TREES)("FR-NODE-366 AC-10: %s keeps the record at the commit step and names the repair", (tree) => {
    const step = lineOf(`${tree}/_shared/kiwi/wave-decomposition.md`, "8. **확정**");
    expect(step).toContain("`requirement_identities`(요구 ID 마다 제목과 요구 문장의 sha256)는 지우지 않고 그대로 싣는다");
    expect(step).toContain("`requirement-identity-changed` 가 나오면 진단이 알려 준 새 ID 로 `acs` · `scope` · `requirement_identities` 와 그 노드의 SDS 파일에 적힌 ID 를 함께 고치고, 그래프가 이미 저널 줄에 올랐으면 `redecompose` 줄을 덧붙인다(§6)");
  });

  it.each(TREES)("FR-NODE-366 AC-10: %s refuses the resume and orders the way back", (tree) => {
    const digest = lineOf(`${tree}/_shared/kiwi/run-ledger.md`, "4. 선언 항목과 (있으면) wave SDS 파일");
    expect(digest).toContain("다른 요구를 가리키거나 두 블록이 가진 ID 면 같은 게이트로 거절한다");
    expect(digest).toContain("두 블록이 가진 ID 면 먼저 `speckiwi repair requirement-id-collisions` 로 충돌을 고친다");
    expect(digest).toContain("그 노드의 SDS 파일에 적힌 ID 를 고치고, `redecompose` 저널 줄을 덧붙이고, `wave check` · `schedule waves` · `card write` 를 차례로 다시 돌린다");
  });

  it.each(TREES)("FR-NODE-366 AC-10: %s gate rows name both causes", (tree) => {
    const gates = `${tree}/kiwi-orchestrator/references/gates.md`;
    expect(lineOf(gates, "| `lane-plan-drift` |")).toContain("요구 ID 가 그래프가 기록한 요구를 더는 가리키지 않음");
    const ready = lineOf(gates, "| `requirement-not-ready` |");
    expect(ready).toContain("`duplicated`");
    expect(ready).toContain("`identity-changed`");
  });
});
