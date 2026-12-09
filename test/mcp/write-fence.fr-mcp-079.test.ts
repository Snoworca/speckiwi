import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMcpServer } from "../../src/mcp/server.js";
import { cleanupFixtures, gitWorkspaceRepo, linkedWorktree } from "./support/workspace-root-fixture.js";

// @req FR-MCP-079 — GitHub issue 49: a session working in another root switches to the CLI, and
// the server fences its own writes so a call that forgot the switch is refused instead of landing
// in the checkout the server was started in.

interface Answer {
  ok: boolean;
  value?: Record<string, unknown>;
  error?: { code: string; message: string };
  diagnostics?: Array<{ code: string }>;
  recovery?: { message: string };
  mcpWorkspace?: { workspaceRoot: string };
}

async function specDigest(root: string): Promise<string> {
  const hash = createHash("sha256");
  const dir = path.join(root, "docs", "spec");
  for (const name of (await readdir(dir)).sort()) hash.update(name).update(await readFile(path.join(dir, name)));
  return hash.digest("hex");
}

let host = "";
let worktree = "";

beforeAll(async () => {
  host = await gitWorkspaceRepo("fr-mcp-079-host-", "mutation-target");
  worktree = await linkedWorktree(host, "fr-mcp-079-wt-", "fr-mcp-079");
});

afterAll(async () => {
  await cleanupFixtures();
});

const call = async (server: ReturnType<typeof createMcpServer>, tool: string, input: Record<string, unknown>) =>
  (await server.callTool(tool, input)) as Answer;
const fresh = () => createMcpServer({ root: host, rootSource: "server-cwd-discovery" });
const DRY_STATUS = { id: "FR-ARCH-001", status: "in_progress", dryRun: true };

describe("FR-MCP-079 AC-1 — declaring the startup root changes nothing", () => {
  it("FR-MCP-079 AC-1: the startup root answers matched and unfenced, and a write still answers", async () => {
    const server = fresh();
    const declared = await call(server, "declare_working_root", { workingRoot: host });
    expect(declared.ok, JSON.stringify(declared)).toBe(true);
    expect(declared.value).toMatchObject({ matched: true, fenced: false });
    expect((await call(server, "update_status", DRY_STATUS)).ok).toBe(true);
  });

  it("FR-MCP-079 AC-1: a differently cased spelling of the startup root is the same root on a case-insensitive file system", async () => {
    if (process.platform !== "win32") return;
    const server = fresh();
    const declared = await call(server, "declare_working_root", { workingRoot: host.toUpperCase() });
    expect(declared.value).toMatchObject({ matched: true, fenced: false });
  });
});

describe("FR-MCP-079 AC-1 — a link to the startup root is the startup root", () => {
  it("FR-MCP-079 AC-1: a directory junction or symlink pointing at the startup root answers matched, by realpath", async () => {
    const { mkdtemp, symlink } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const link = path.join(await mkdtemp(path.join(tmpdir(), "fr-mcp-079-link-")), "host-link");
    await symlink(host, link, process.platform === "win32" ? "junction" : "dir");
    try {
      const declared = await call(fresh(), "declare_working_root", { workingRoot: link });
      expect(declared.value).toMatchObject({ matched: true, fenced: false });
    } finally {
      // The link only: rmdir removes a junction or symlink without following it into the checkout.
      const { rmdir, unlink } = await import("node:fs/promises");
      await (process.platform === "win32" ? rmdir(link) : unlink(link));
    }
  });
});

describe("FR-MCP-079 AC-2 — another root turns the fence on, the startup root lifts it", () => {
  it("FR-MCP-079 AC-2: another root answers unmatched and fenced with both roots and the CLI recovery, and declaring the startup root lifts it", async () => {
    const server = fresh();
    const declared = await call(server, "declare_working_root", { workingRoot: worktree });
    expect(declared.ok, JSON.stringify(declared)).toBe(true);
    expect(declared.value).toMatchObject({ matched: false, fenced: true });
    expect(path.resolve(String(declared.value?.startupRoot))).toBe(path.resolve(host));
    expect(path.resolve(String(declared.value?.workingRoot))).toBe(path.resolve(worktree));
    expect(String(declared.value?.recovery)).toMatch(/speckiwi` CLI run from .* as its working directory/);
    expect(String(declared.value?.recovery)).toContain(path.resolve(worktree));
    expect((await call(server, "update_status", DRY_STATUS)).error?.code).toBe("MCP_WRITE_FENCED");
    const lifted = await call(server, "declare_working_root", { workingRoot: host });
    expect(lifted.value).toMatchObject({ matched: true, fenced: false });
    expect((await call(server, "update_status", DRY_STATUS)).ok).toBe(true);
  });

  it("FR-MCP-079 AC-2: the fence lives in one server process and no other server sees it", async () => {
    const fenced = fresh();
    await call(fenced, "declare_working_root", { workingRoot: worktree });
    expect((await call(fresh(), "update_status", DRY_STATUS)).ok).toBe(true);
  });
});

describe("FR-MCP-079 AC-3 — while fenced, writers are refused and readers answer", () => {
  it.each([
    ["update_status", { id: "FR-ARCH-001", status: "in_progress" }],
    ["add_requirement", { scope: "ARCH", type: "functional", title: "t", statement: "s" }],
    ["append_section_note", { id: "FR-ARCH-001", section: "rationale", text: "note" }],
    ["sync_index", {}]
  ])("FR-MCP-079 AC-3: %s is refused with MCP_WRITE_FENCED and SRS-E080 and writes nothing", async (tool, input) => {
    const server = fresh();
    await call(server, "declare_working_root", { workingRoot: worktree });
    const before = [await specDigest(host), await specDigest(worktree)];
    const answer = await call(server, tool, input);
    expect(answer.ok).toBe(false);
    expect(answer.error?.code).toBe("MCP_WRITE_FENCED");
    expect(answer.diagnostics?.map((diagnostic) => diagnostic.code)).toEqual(["SRS-E080"]);
    expect(answer.recovery?.message).toMatch(/speckiwi` CLI run from .* as its working directory/);
    expect(answer.recovery?.message).toContain(path.resolve(worktree));
    expect([await specDigest(host), await specDigest(worktree)]).toEqual(before);
  });

  it.each([["get_requirement", { id: "FR-ARCH-001" }], ["validate_spec", {}], ["get_active_target", {}], ["mcp_workspace_info", {}]])(
    "FR-MCP-079 AC-3: the read-only %s still answers",
    async (tool, input) => {
      const server = fresh();
      await call(server, "declare_working_root", { workingRoot: worktree });
      const answer = await call(server, tool, input);
      expect(answer.error?.code).not.toBe("MCP_WRITE_FENCED");
      expect(answer.ok, JSON.stringify(answer).slice(0, 400)).toBe(true);
    }
  );
});

describe("FR-MCP-079 AC-4 — a run-record tool must name its root while fenced", () => {
  it.each([["workflow_workspace_info"], ["workflow_pipeline_status"]])(
    "FR-MCP-079 AC-4: %s is refused without workspaceRoot and answers with it",
    async (tool) => {
      const server = fresh();
      await call(server, "declare_working_root", { workingRoot: worktree });
      expect((await call(server, tool, {})).error?.code).toBe("MCP_WRITE_FENCED");
      const named = await call(server, tool, { workspaceRoot: worktree });
      expect(named.error?.code).not.toBe("MCP_WRITE_FENCED");
      expect(named.ok, JSON.stringify(named).slice(0, 400)).toBe(true);
    }
  );

  it("FR-MCP-079 AC-4: an orchestrate_* run-record tool is refused without workspaceRoot and passes the fence with it", async () => {
    const server = fresh();
    await call(server, "declare_working_root", { workingRoot: worktree });
    expect((await call(server, "orchestrate_wave_status", {})).error?.code).toBe("MCP_WRITE_FENCED");
    expect((await call(server, "orchestrate_wave_status", { workspaceRoot: worktree })).error?.code).not.toBe("MCP_WRITE_FENCED");
  });

  it("FR-MCP-079 AC-3: a read-only orchestrate tool that takes no workspaceRoot still answers while fenced", async () => {
    const server = fresh();
    await call(server, "declare_working_root", { workingRoot: worktree });
    expect((await call(server, "orchestrate_preflight", {})).error?.code).not.toBe("MCP_WRITE_FENCED");
  });

  it("FR-MCP-079 AC-3: a resource still answers while fenced", async () => {
    const server = fresh();
    await call(server, "declare_working_root", { workingRoot: worktree });
    const answer = await call(server, "resource:speckiwi://index", {});
    expect(answer.error?.code).not.toBe("MCP_WRITE_FENCED");
    expect(answer.ok, JSON.stringify(answer).slice(0, 300)).not.toBe(false);
  });

  it("FR-MCP-079 AC-4: without the fence the same call answers without workspaceRoot", async () => {
    expect((await call(fresh(), "workflow_workspace_info", {})).ok).toBe(true);
  });
});

describe("FR-MCP-079 AC-5 — a bad working root is a usage error, and no root moves", () => {
  it.each([["missing", {}], ["empty", { workingRoot: "" }], ["relative", { workingRoot: "some/dir" }]])(
    "FR-MCP-079 AC-5: a %s workingRoot is refused as USAGE and leaves the server unfenced",
    async (_name, input) => {
      const server = fresh();
      const answer = await call(server, "declare_working_root", input);
      expect(answer.ok).toBe(false);
      expect(answer.error?.code).toBe("USAGE");
      expect((await call(server, "update_status", DRY_STATUS)).ok).toBe(true);
    }
  );

  it("FR-MCP-079 AC-5: a fenced server still reads its startup root", async () => {
    const server = fresh();
    await call(server, "declare_working_root", { workingRoot: worktree });
    const answer = await call(server, "get_active_target", {});
    expect(path.resolve(String(answer.mcpWorkspace?.workspaceRoot))).toBe(path.resolve(host));
  });
});
