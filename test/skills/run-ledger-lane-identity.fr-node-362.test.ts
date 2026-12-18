import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// @req FR-NODE-362 AC-6 — the run-ledger predicates, the gate table and the dispatch verb state the pin
// at dispatch, the lane-attribution-unconfirmed stop and `orchestrate lane adopt`.

const RENDERINGS = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

function read(root: string, file: string): string {
  return readFileSync(path.join(process.cwd(), root, file), "utf8").replace(/\r\n/g, "\n");
}

function section(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  expect(start).toBeGreaterThanOrEqual(0);
  return text.slice(start, end < 0 ? text.length : end);
}

describe("FR-NODE-362 AC-6 — the skill text states the lane identity rules", () => {
  it.each(RENDERINGS)("%s run-ledger §5", (root) => {
    const predicates = section(read(root, "_shared/kiwi/run-ledger.md"), "\n## 5. ", "\n## 6. ");
    const lines = predicates.split("\n");
    const atBase = lines.find((line) => line.includes("마지막 `dispatch-lane` 줄의 `isolation.base_sha`")) ?? "";
    expect(atBase, root).toContain("끝이 base 와 같은데 다른 조건이 어긋나면 병합된 것으로 읽지 않고 `divergent`");
    expect(atBase, root).toContain("`lane-attribution-unconfirmed`");
    const pinned = lines.find((line) => line.includes("`isolation.lane_identity`")) ?? "";
    for (const phrase of [
      "기록된 경로의 워크트리가 기록된 git 디렉터리와 토큰",
      "저장소의 git common 디렉터리가 기록과 같으면",
      "이 lane 의 핀을 갖지 않은 나머지 워크트리",
      "`identity-incomplete`",
      "`other-repository`",
      "`worktree-missing`",
      "`worktree-recreated`",
      "`worktree-moved`",
      "`uncommitted-change`",
      "`lane-work-elsewhere`",
      "어느 ref 나 워크트리 HEAD 나 reflog 에 있거나 git 이 그 목록을 주지 못하면",
      "`lane-possibly-live`"
    ]) {
      expect(pinned, `${root}: ${phrase}`).toContain(phrase);
    }
    const adopt = lines.find((line) => line.includes("orchestrate lane adopt")) ?? "";
    for (const phrase of ["사용자가 그 워크트리가 그 lane 의 것임을 확인한 뒤", "--worktree <path> --json", "base 뒤의 어느 ref 나 워크트리 HEAD 나 reflog 에도 그 lane 의", "저널을 손으로 고치지 않는다"]) {
      expect(adopt, `${root}: ${phrase}`).toContain(phrase);
    }
  });

  it.each(RENDERINGS)("%s gate table", (root) => {
    const row = read(root, "kiwi-orchestrator/references/gates.md").split("\n").find((line) => line.startsWith("| `ledger-reconciliation-divergent` |")) ?? "";
    expect(row, root).toContain("`lane-attribution-unconfirmed`");
    expect(row, root).toContain("병합으로 읽지 않는다");
    expect(row, root).toContain("`orchestrate lane adopt`");
  });

  it.each(RENDERINGS)("%s dispatch-lane verb", (root) => {
    const verb = section(read(root, "kiwi-orchestrator/references/verbs.md"), "### §V.dispatch-lane", "\n### ");
    expect(verb, root).toContain("speckiwi orchestrate lane pin --run-id {run_id} --wave N --stage S --lane L --worktree <path> --json");
    expect(verb, root).toContain("`isolation.lane_identity` 에 그대로 싣는다");
  });
});
