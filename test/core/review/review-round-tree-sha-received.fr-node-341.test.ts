import { describe, expect, it } from "vitest";
import { checkReviewRound, type ReviewRoundSources } from "../../../src/core/review/review-round.js";
import { objectTypesFrom } from "./support/object-types.js";

// FR-NODE-341 — a refused tree_sha names the value it received (GitHub issue 47). A caller that captured
// `git write-tree` together with its CRLF warning line got only "must be a git tree object ID" and had
// to guess what it had written.

const RUN = "run-1";
const TREE = "1".repeat(40);
const WARNING = "warning: in the working copy of 'src/a.ts', LF will be replaced by CRLF the next time Git touches it";

function state(treeSha: unknown): string {
  const round = { round: 1, tree_sha: treeSha, scope: "full", scope_widen_reason: null, files: [], tokens_used: 1, residual_count: 0, coverage_passed: true, findings: [] };
  return JSON.stringify({ skill: "kiwi-review-fix-loop", phase: "review", limits: { round_cap: 5, token_budget: null }, rounds: [round] });
}

function sources(text: string): ReviewRoundSources {
  return { readState: async () => text, objectTypes: objectTypesFrom([TREE]), changedPaths: async () => [], firstLine: async () => undefined };
}

async function messageFor(treeSha: unknown): Promise<string> {
  const result = await checkReviewRound(RUN, sources(state(treeSha)));
  if (result.ok) throw new Error(`expected a refusal, got verdict ${result.value.verdict}`);
  expect(result.error.code).toBe("VALIDATION");
  return result.error.message;
}

describe("FR-NODE-341 AC-1 — the refusal shows the head of the value it received", () => {
  it("FR-NODE-341 AC-1: a single-line value that is not an object ID is quoted in the refusal", async () => {
    const message = await messageFor("HEAD");
    expect(message).toContain("rounds[0].tree_sha must be a git tree object ID");
    expect(message).toContain('received "HEAD"');
  });

  it("FR-NODE-341 AC-1: a long value is cut to its head and the cut is marked", async () => {
    const long = `${"a".repeat(70)}${"Z".repeat(400)}`;
    const message = await messageFor(long);
    expect(message).toContain(`received "${"a".repeat(70)}`);
    expect(message).toContain("…");
    expect(message).not.toContain("Z".repeat(100));
  });

  it("FR-NODE-341 AC-1: a value that is not a string is named by its JSON form", async () => {
    expect(await messageFor(42)).toContain("received 42");
  });

  it("FR-NODE-341 AC-1: a long value that is not a string is cut to its head too", async () => {
    const message = await messageFor({ s: "y".repeat(200_000) });
    expect(message).toContain('received {"s":"yyy');
    expect(message).toContain("…");
    expect(message.length).toBeLessThan(400);
  });

  it("FR-NODE-341 AC-1: the cut never splits a character outside the BMP", async () => {
    const message = await messageFor({ s: `${"x".repeat(73)}😀tail` });
    expect(message.isWellFormed()).toBe(true);
  });
});

describe("FR-NODE-341 AC-2 — a multi-line value is told to carry one line, and is not repaired", () => {
  it("FR-NODE-341 AC-2: the warning line git printed is shown, escaped, and the refusal asks for the one-line object ID", async () => {
    const message = await messageFor(`${WARNING}\n${TREE}`);
    expect(message).toContain('received "warning: in the working copy of');
    expect(message).toContain("(2 lines)");
    expect(message).toContain("record only the one-line object ID");
    expect(message).not.toMatch(/[\r\n]/);
  });

  // `$(git write-tree)` drops only the LF of a CRLF ending, leaving a lone CR behind the object ID.
  it("FR-NODE-341 AC-2: a lone CR is a line break too", async () => {
    const message = await messageFor(`${TREE}\r`);
    expect(message).toContain("record only the one-line object ID");
  });

  it("FR-NODE-341 AC-2: a single-line refusal carries no line-count advice", async () => {
    const message = await messageFor("HEAD");
    expect(message).not.toContain("lines)");
    expect(message).not.toContain("record only the one-line object ID");
  });

  it("FR-NODE-341 AC-2: a valid object ID on one of the lines does not make the value accepted", async () => {
    for (const value of [`${WARNING}\n${TREE}`, `${TREE}\n`, `${TREE}\r\n`, ` ${TREE}`]) {
      expect(await messageFor(value)).toContain("rounds[0].tree_sha must be a git tree object ID");
    }
  });
});
