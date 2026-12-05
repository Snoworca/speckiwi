import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

// @req FR-FLOW-236 — worktree-lane.md §1 tells a session that cannot open a new one that it may use
// its own checkout as the run root, and states the two conditions before it does.

const read = async (relative: string): Promise<string> => (await readFile(path.join(process.cwd(), relative), "utf8")).replace(/\r\n/g, "\n");

function sectionOne(text: string): string {
  const start = text.search(/^## 1\. /m);
  expect(start, "worktree-lane.md has a §1").toBeGreaterThanOrEqual(0);
  const end = text.indexOf("\n---", start);
  return text.slice(start, end < 0 ? text.length : end);
}

const KO = [
  "**새 세션을 열 수 없으면 지금 세션의 체크아웃을 run root 로 쓴다.**",
  "(1) 그 체크아웃의 `git status` 가 비어 있다",
  "(2) `kiwi-orchestrator` run 이면 run 동안 그 체크아웃의 브랜치가 통합 브랜치 `kiwi/orch/{run_id}/integration` 으로 바뀌고 run 이 끝나도 원래 브랜치로 돌아가지 않는 것을 받아들일 수 있다",
  "레인 워크트리는 run 이 만든다",
  "둘 중 하나라도 맞지 않으면 새 세션을 연다"
];
const EN = [
  "**When no new session can be started, use this session's own checkout as the run root.**",
  "(1) `git status` in that checkout is empty",
  "(2) for a `kiwi-orchestrator` run, you accept that the run moves that checkout onto its integration branch `kiwi/orch/{run_id}/integration` and does not move it back when the run ends",
  "The run creates the lane worktrees itself",
  "If either condition does not hold, start a new session"
];

const CONTRACTS: Array<[string, string[]]> = [
  ["skills/claude/_shared/kiwi/worktree-lane.md", KO],
  ["skills/codex/_shared/kiwi/worktree-lane.md", EN],
  ["skills/etc/_shared/kiwi/worktree-lane.md", EN],
  [".agents/skills/_shared/kiwi/worktree-lane.md", EN]
];

describe("FR-FLOW-236 AC-1 — §1 offers the session's own checkout and its two conditions", () => {
  it.each(CONTRACTS)("FR-FLOW-236 AC-1: %s §1 states the fallback with both conditions", async (relative, sentences) => {
    const section = sectionOne(await read(relative));
    for (const sentence of sentences) expect(section, `${relative}: ${sentence}`).toContain(sentence);
  });

  it.each(CONTRACTS)("FR-FLOW-236 AC-1: %s §1 states the conditions after the new-session steps, as their fallback", async (relative, sentences) => {
    const section = sectionOne(await read(relative));
    const steps = section.search(/\(3\) [^\n]*run/);
    expect(steps, relative).toBeGreaterThanOrEqual(0);
    expect(section.indexOf(sentences[0]!), relative).toBeGreaterThan(steps);
  });
});
