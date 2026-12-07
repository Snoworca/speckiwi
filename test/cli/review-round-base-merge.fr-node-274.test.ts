import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// FR-NODE-274 AC-9 — a round after merging the base branch, over a real repository: round 2 of a
// branch that merged main fails its since-prev scope on the file the merge brought in. With head_sha
// recorded, both surfaces add the merge and the guidance; without it, the report and the printed text
// are what they were. The verdict and the exit code are the same either way.

const RUN = "r1";
const STATE = `.kiwi/sessions/${RUN}/state.json`;
const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false"];

function git(root: string, args: string[], env: Record<string, string> = {}): string {
  const clean = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) delete clean[name];
  return execFileSync("git", ["-C", root, ...IDENTITY, ...args], { encoding: "utf8", env: { ...clean, ...env } }).trim();
}

async function snapshot(root: string): Promise<string> {
  const index = path.join(root, ".git", "snapshot-index");
  const env = { GIT_INDEX_FILE: index };
  git(root, ["read-tree", "HEAD"], env);
  git(root, ["add", "-A"], env);
  const tree = git(root, ["write-tree"], env);
  await rm(index, { force: true });
  return tree;
}

async function edit(root: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text, "utf8");
}

function round(n: number, tree: string, head: string | undefined): Record<string, unknown> {
  return {
    round: n,
    tree_sha: tree,
    ...(head === undefined ? {} : { head_sha: head }),
    scope: n === 1 ? "full" : "since-prev",
    scope_widen_reason: null,
    files: ["src/a.ts"],
    tokens_used: 10,
    residual_count: 0,
    coverage_passed: true,
    findings: n === 1 ? [{ id: "B-1", tier: "block", family: "f", introduced_by_round: null }] : []
  };
}

async function writeState(root: string, rounds: unknown[]): Promise<void> {
  await mkdir(path.join(root, ".kiwi", "sessions", RUN), { recursive: true });
  await writeFile(path.join(root, STATE), JSON.stringify({ limits: { round_cap: 5, token_budget: null }, rounds }), "utf8");
}

async function cli(root: string, json: boolean): Promise<{ code: number; stdout: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", root, "review-round", "check", "--run-id", RUN, ...(json ? ["--json"] : [])], streams);
  return { code, stdout: streams.stdout.read()?.toString() ?? "" };
}

interface Scope {
  missingFiles: string[];
  mergeGuidance?: { mergeCommits: string[]; text: string };
}

describe("FR-NODE-274 AC-9 — a round after merging the base branch, over a real repository", () => {
  // @req FR-NODE-274 AC-9
  it("adds the merge and the guidance when both rounds carry head_sha, and keeps the old report and text without it", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    git(root, ["init", "-q", "-b", "main"]);
    await edit(root, "src/a.ts", "export const a = 1;\n");
    await edit(root, "src/other.ts", "export const other = 1;\n");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-qm", "base"]);
    git(root, ["switch", "-qc", "feature"]);
    await edit(root, "src/a.ts", "export const a = 2;\n");
    git(root, ["commit", "-qam", "branch change"]);
    const tree1 = await snapshot(root);
    const head1 = git(root, ["rev-parse", "HEAD"]);
    git(root, ["switch", "-q", "main"]);
    await edit(root, "src/other.ts", "export const other = 2;\n");
    git(root, ["commit", "-qam", "someone else"]);
    git(root, ["switch", "-q", "feature"]);
    await edit(root, "src/a.ts", "export const a = 3;\n");
    git(root, ["commit", "-qam", "round-1 fix"]);
    git(root, ["merge", "-q", "--no-edit", "main"]);
    const merge = git(root, ["rev-parse", "HEAD"]);
    const tree2 = await snapshot(root);

    await writeState(root, [round(1, tree1, undefined), round(2, tree2, undefined)]);
    const oldJson = await cli(root, true);
    const oldText = await cli(root, false);
    const oldScope = (JSON.parse(oldJson.stdout) as { scope: Scope }).scope;
    expect(oldJson.code).toBe(0);
    expect(oldText.code).toBe(0);
    expect(oldScope.missingFiles).toEqual(["src/other.ts"]);
    expect("mergeGuidance" in oldScope).toBe(false);
    expect(oldText.stdout).toBe(
      [
        `Round 2 of ${STATE}: CONTINUE (scope)`,
        "Blocking 0 (introduced by an earlier round 0), record 0, residual 0",
        "Tokens 20 of no budget, round cap 5",
        "Missing from the round's files: src/other.ts",
        ""
      ].join("\n")
    );

    await writeState(root, [round(1, tree1, head1), round(2, tree2, merge)]);
    const json = await cli(root, true);
    const text = await cli(root, false);
    const printed = JSON.parse(json.stdout) as { verdict: string; reasons: string[]; counts: unknown; scope: Scope };
    expect(json.code).toBe(oldJson.code);
    expect(text.code).toBe(oldText.code);
    expect({ verdict: printed.verdict, reasons: printed.reasons }).toEqual({ verdict: "CONTINUE", reasons: ["scope"] });
    expect(printed.scope.mergeGuidance?.mergeCommits).toEqual([merge]);
    expect(text.stdout.startsWith(oldText.stdout)).toBe(true);
    expect(text.stdout).toContain(merge.slice(0, 12));
    expect(text.stdout).toContain('scope "full"');

    const tool = (await createMcpServer({ root }).callTool("check_review_round", { runId: RUN })) as { ok: boolean; value?: typeof printed };
    expect(tool.ok).toBe(true);
    expect({ verdict: tool.value?.verdict, reasons: tool.value?.reasons, counts: tool.value?.counts, scope: tool.value?.scope }).toEqual({
      verdict: printed.verdict,
      reasons: printed.reasons,
      counts: printed.counts,
      scope: printed.scope
    });

    // A head_sha naming a tree, not a commit, is refused like a bad tree_sha.
    await writeState(root, [round(1, tree1, head1), round(2, tree2, tree2)]);
    const refused = await cli(root, true);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain("rounds[1].head_sha");
  }, 60_000);
});
