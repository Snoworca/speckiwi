import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// FR-NODE-274 AC-4 AC-8 (GitHub issue 72) — the CLI text, the CLI JSON and MCP `check_review_round`
// name the recorded coverage failure alike, and the exit code stays 0.

const RUN = "r1";
const STATE = `.kiwi/sessions/${RUN}/state.json`;

function git(root: string, args: string[], env: Record<string, string> = {}): string {
  const clean = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) delete clean[name];
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", env: { ...clean, ...env } }).trim();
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

async function cli(root: string, json: boolean): Promise<{ code: number; stdout: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", root, "review-round", "check", "--run-id", RUN, ...(json ? ["--json"] : [])], streams);
  return { code, stdout: streams.stdout.read()?.toString() ?? "" };
}

describe("FR-NODE-274 AC-4 — the coverage reason on both surfaces", () => {
  // @req FR-NODE-274 AC-4 AC-8
  it("prints coverage beside round-cap in the text and the JSON, as MCP does, and exits 0", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    git(root, ["init", "-q"]);
    git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"]);
    git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]);
    const tree = await snapshot(root);
    const round = { round: 1, tree_sha: tree, scope: "full", scope_widen_reason: null, files: [], tokens_used: 10, residual_count: 0, coverage_passed: false, findings: [] };
    await mkdir(path.join(root, ".kiwi", "sessions", RUN), { recursive: true });
    await writeFile(path.join(root, STATE), JSON.stringify({ limits: { round_cap: 1, token_budget: null }, rounds: [round] }), "utf8");

    const text = await cli(root, false);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(`Round 1 of ${STATE}: NEEDS_USER (coverage, round-cap)`);
    const json = await cli(root, true);
    expect(json.code).toBe(0);
    expect((JSON.parse(json.stdout) as { reasons: string[] }).reasons).toEqual(["coverage", "round-cap"]);
    const tool = (await createMcpServer({ root }).callTool("check_review_round", { runId: RUN })) as { value?: { verdict: string; reasons: string[] } };
    expect(tool.value).toMatchObject({ verdict: "NEEDS_USER", reasons: ["coverage", "round-cap"] });
  });
});
