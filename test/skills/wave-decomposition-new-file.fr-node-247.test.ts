import { describe, expect, it } from "vitest";
import { readRepoFile } from "./kiwi-renderings.js";

// @req FR-NODE-247 AC-13 — the impact-analysis step that writes expected-files.json tells the subagent
// how to declare a file the wave creates, so a renumbered or renamed new file is not refused as a typo
// and is not dropped from the write set instead.

const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];
const SENTENCE =
  'wave 가 새로 만드는 파일은 경로 문자열 대신 `{"path": "<경로>", "new": true}` 로 적는다 — 이 표식이 붙은 경로는 기존 파일의 오타 판정에서 빠지고, HEAD 에 이미 있으면 거절된다. 표식을 피하려고 경로를 목록에서 빼지 않는다: 빠진 경로는 쓰기 집합에서도 빠진다.';

// Verification round 1: the refusal tables still described files-not-grounded as a typo only, while a
// path declared new that already exists is refused with it too.
describe("IR-CLI-084 AC-7 — every files-not-grounded row names the existing declared-new path", () => {
  it.each(TREES)("IR-CLI-084 AC-7: %s parallel-waves and kiwi-orchestrator rows", (tree) => {
    const rows = [`${tree}/_shared/kiwi/parallel-waves.md`, `${tree}/kiwi-orchestrator/SKILL.md`].flatMap((file) =>
      readRepoFile(file).replace(/\r\n/g, "\n").split("\n").filter((line) => line.includes("`files-not-grounded`") && /오타|typo/u.test(line))
    );
    expect(rows.length, tree).toBeGreaterThanOrEqual(3);
    for (const row of rows) expect(row, row.slice(0, 120)).toContain("`new: true`");
  });
});

describe("FR-NODE-247 AC-13 — wave decomposition names the new-file marker", () => {
  it.each(TREES)("FR-NODE-247 AC-13: %s step 5 carries the marker sentence", (tree) => {
    const text = readRepoFile(`${tree}/_shared/kiwi/wave-decomposition.md`).replace(/\r\n/g, "\n");
    const step = text.split("\n").find((line) => line.startsWith("5. **영향 분석**")) ?? "";
    expect(step).toContain(SENTENCE);
  });
});
