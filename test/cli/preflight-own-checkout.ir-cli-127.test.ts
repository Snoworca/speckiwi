import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/index.js";
import { cleanupFixtures, gitWorkspaceRepo, linkedWorktree } from "../mcp/support/workspace-root-fixture.js";

// @req IR-CLI-127 — a session that cannot open a new one is told it may run from its own checkout,
// and on what two conditions: a clean tree, and accepting that the run leaves that checkout on its
// integration branch.

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let host = "";
let worktree = "";

beforeAll(async () => {
  host = await gitWorkspaceRepo("ir-cli-127-host-", "mutation-target");
  worktree = await linkedWorktree(host, "ir-cli-127-wt-", "ir-cli-127");
});

afterAll(async () => {
  await cleanupFixtures();
});

async function refusal(mcpRoot: string, gitRoot: string): Promise<{ code: number; gate?: string; reason?: string; recovery: string }> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["orchestrate", "preflight", "--mcp-root", mcpRoot, "--git-root", gitRoot, "--json"], pipes);
  const parsed = JSON.parse(pipes.stdout.read()?.toString() ?? "{}") as { gate?: string; violations?: Array<{ reason?: string; recovery?: string }> };
  return { code, gate: parsed.gate, reason: parsed.violations?.[0]?.reason, recovery: parsed.violations?.[0]?.recovery ?? "" };
}

describe("IR-CLI-127 AC-1 — the recovery offers this session's own checkout, with both conditions", () => {
  it.each([
    ["a main-tree session naming a worktree", () => [host, worktree] as const],
    ["a worktree session naming the main tree", () => [worktree, host] as const]
  ])("IR-CLI-127 AC-1: %s is told it may start the run from its own checkout", async (_name, roots) => {
    const [mcpRoot, gitRoot] = roots();

    const answer = await refusal(mcpRoot, gitRoot);

    expect(answer.code).toBe(2);
    expect(answer.gate).toBe("run-root-preflight-mismatch");
    expect(answer.reason).toBe("roots-differ");
    expect(answer.recovery).toMatch(/start a new agent session/i);
    expect(answer.recovery).toContain(`If you cannot start a new session, start the run from this session's own checkout, ${path.resolve(mcpRoot)}`);
    expect(answer.recovery).toMatch(/creates the lane worktrees itself/);
    expect(answer.recovery).toMatch(/only when `git status` there is empty/);
    expect(answer.recovery).toMatch(/moves that checkout onto its integration branch/);
    expect(answer.recovery).toMatch(/does not move it back when the run ends/);
  });

  it("IR-CLI-127 AC-1: the checkout it offers passes the same preflight", async () => {
    const answer = await refusal(host, host);

    expect(answer.code).toBe(0);
  });
});
