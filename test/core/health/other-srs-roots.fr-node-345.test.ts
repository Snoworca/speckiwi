import { execFileSync } from "node:child_process";
import { cp, mkdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import { diagnoseHealth } from "../../../src/core/health/doctor.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// FR-NODE-345 — issue #46: a session started at the repository's top level got NOT_FOUND for a
// requirement in a module directory's own docs/spec, and nothing said that another SRS root existed.

const MODULE_ID = "FR-ARCH-001";
const MISSING = "FR-ONNX-001";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined } as NodeJS.ProcessEnv });
}

/** A git repository whose top level holds an SRS, with a module SRS, an untracked one and an ignored one below it. */
async function repository(): Promise<{ top: string; tracked: string; untracked: string; ignored: string }> {
  const top = await realpath(await copyFixtureWorkspace("valid-basic"));
  const source = await copyFixtureWorkspace("valid-basic");
  const tracked = path.join(top, "modules", "alpha");
  const untracked = path.join(top, "modules", "beta");
  const ignored = path.join(top, "build", "copy");
  for (const target of [tracked, untracked, ignored]) {
    await mkdir(target, { recursive: true });
    await cp(path.join(source, "docs"), path.join(target, "docs"), { recursive: true });
  }
  await writeFile(path.join(top, ".gitignore"), "build/\n", "utf8");
  // Not an SRS root: the directory is `mydocs`, which a `*docs/spec/00.index.md` pattern also matches.
  await mkdir(path.join(top, "modules", "gamma", "mydocs", "spec"), { recursive: true });
  await writeFile(path.join(top, "modules", "gamma", "mydocs", "spec", "00.index.md"), "# not an SRS root\n", "utf8");
  git(top, "init", "-q");
  git(top, "add", ".gitignore", "docs", "modules/alpha", "modules/gamma");
  return { top, tracked, untracked, ignored };
}

type Failure = { ok: boolean; error?: { code: string; message: string }; recovery?: { tool?: string; command?: string; message?: string; otherSrsRoots?: string[] } };

async function mcpGet(root: string, id: string): Promise<Failure> {
  return (await createMcpServer({ root }).callTool("get_requirement", { id })) as Failure;
}

async function cliShow(root: string, id: string): Promise<{ code: number; json: Failure; human: string }> {
  const json = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main(["--root", root, "show", id, "--json"], json);
  const human = { stdout: new PassThrough(), stderr: new PassThrough() };
  await main(["--root", root, "show", id], human);
  return { code, json: JSON.parse(json.stdout.read()?.toString() ?? "{}") as Failure, human: `${human.stdout.read()?.toString() ?? ""}${human.stderr.read()?.toString() ?? ""}` };
}

describe("FR-NODE-345 AC-1 AC-2 — a requirement not found names the other SRS roots without reading them", () => {
  // @req FR-NODE-345 AC-1
  it("MCP get_requirement lists the other roots, tracked and untracked, and says where to start a session", async () => {
    const { top, tracked, untracked, ignored } = await repository();
    const answer = await mcpGet(top, MISSING);
    expect(answer.error?.code).toBe("NOT_FOUND");
    expect(answer.recovery?.otherSrsRoots).toEqual([tracked, untracked]);
    expect(answer.recovery?.otherSrsRoots).not.toContain(ignored);
    expect(answer.recovery?.message).toContain(tracked);
    expect(answer.recovery?.message).toContain(untracked);
    expect(answer.recovery?.message).toMatch(/session started in that directory/u);
    expect(answer.recovery?.tool).toBe("search_requirements");
  });

  // @req FR-NODE-345 AC-1
  it("CLI show does the same in JSON and says it in its human error", async () => {
    const { top, tracked, untracked } = await repository();
    const answer = await cliShow(top, MISSING);
    expect(answer.code).not.toBe(0);
    expect(answer.json.error?.code).toBe("NOT_FOUND");
    expect(answer.json.recovery?.otherSrsRoots).toEqual([tracked, untracked]);
    expect(answer.json.recovery?.message).toMatch(/session started in that directory/u);
    expect(answer.human).toContain(tracked);
  });

  // @req FR-NODE-345 AC-1
  // Found by the #46 verification: the git index still lists a module deleted or moved on disk without
  // git rm or git mv, and naming it sent the caller to a directory that holds no SRS.
  it("names only roots whose index is on disk, not ones git still tracks after they were deleted or moved", async () => {
    const { top, tracked, untracked } = await repository();
    const moved = path.join(top, "modules", "alpha2");
    const { rename } = await import("node:fs/promises");
    await rename(tracked, moved);
    const answer = await mcpGet(top, MISSING);
    expect(answer.recovery?.otherSrsRoots).toEqual([moved, untracked]);
  });

  // @req FR-NODE-345 AC-1
  it("from a module root, the top-level root is the other one", async () => {
    const { top, tracked, untracked } = await repository();
    const answer = await mcpGet(tracked, MISSING);
    expect(answer.recovery?.otherSrsRoots).toEqual([top, untracked]);
  });

  // @req FR-NODE-345 AC-2
  it("stays NOT_FOUND when only another root holds the id", async () => {
    const { top, tracked } = await repository();
    const { writeFile: write, readFile } = await import("node:fs/promises");
    const scope = path.join(tracked, "docs", "spec", "10.product-architecture.srs.md");
    await write(scope, (await readFile(scope, "utf8")).replaceAll(MODULE_ID, "FR-ARCH-090"), "utf8");
    const answer = await mcpGet(top, "FR-ARCH-090");
    expect(answer.error?.code).toBe("NOT_FOUND");
    expect(JSON.stringify(answer)).not.toContain("\"title\"");
  });
});

describe("FR-NODE-345 AC-3 — no other root, no change", () => {
  // @req FR-NODE-345 AC-3
  it("answers as before in a repository with one root and outside git", async () => {
    const outside = await copyFixtureWorkspace("valid-basic");
    const single = await copyFixtureWorkspace("valid-basic");
    git(single, "init", "-q");
    for (const root of [outside, single]) {
      const answer = await mcpGet(root, MISSING);
      expect(answer.error?.code).toBe("NOT_FOUND");
      expect(answer.recovery).toEqual({ tool: "search_requirements", message: "Search for the requirement ID or title, then retry get_requirement with the exact ID." });
      const shown = await cliShow(root, MISSING);
      expect(shown.json.recovery).toEqual({ command: "search", message: "Search for the requirement ID or title, then retry show with the exact ID." });
    }
  });
});

describe("FR-NODE-345 AC-5 — at most 5 roots are named, with the total beside them", () => {
  /** A repository whose top level holds an SRS, with `count` module SRS roots tracked below it. */
  async function manyRoots(count: number): Promise<{ top: string; modules: string[] }> {
    const top = await realpath(await copyFixtureWorkspace("valid-basic"));
    const source = await copyFixtureWorkspace("valid-basic");
    const modules: string[] = [];
    for (let index = 1; index <= count; index += 1) {
      const target = path.join(top, "modules", `m${index}`);
      await mkdir(target, { recursive: true });
      await cp(path.join(source, "docs"), path.join(target, "docs"), { recursive: true });
      modules.push(target);
    }
    git(top, "init", "-q");
    return { top, modules: modules.sort((left, right) => left.localeCompare(right)) };
  }

  // @req FR-NODE-345 AC-5
  // Decided by the coordinator after the #46 verification: this repository's 43 committed fixture roots
  // made a plain NOT_FOUND answer 8,347 characters long.
  it("names the first 5 in path order, gives the total, and says how many more in every message", async () => {
    const { top, modules } = await manyRoots(7);
    const first = modules.slice(0, 5);
    const answer = (await mcpGet(top, MISSING)) as Failure & { recovery?: { otherSrsRootsTruncation?: unknown } };
    expect(answer.recovery?.otherSrsRoots).toEqual(first);
    expect(answer.recovery?.otherSrsRootsTruncation).toEqual({ total: 7, returned: 5, limit: 5 });
    expect(answer.recovery?.message).toContain(`${first.join(", ")} and 2 more`);
    for (const left of modules.slice(5)) expect(answer.recovery?.message).not.toContain(left);

    const shown = await cliShow(top, MISSING);
    expect(shown.json.recovery?.otherSrsRoots).toEqual(first);
    expect(shown.human).toContain(`${first.join(", ")} and 2 more`);

    const report = await diagnoseHealth(await parseWorkspace(await resolveProjectRoot(top)));
    const found = report.checks.find((item) => item.label === "Other SRS roots");
    expect(found?.state).toBe("warn");
    expect(found?.message).toContain(`7 other directories hold their own SRS: ${first.join(", ")} and 2 more`);
    expect(found?.remediation).toContain(`${first.join(", ")} and 2 more`);
  });

  // @req FR-NODE-345 AC-5
  it("answers exactly 5 roots as before, with no truncation field", async () => {
    const { top, modules } = await manyRoots(5);
    const answer = (await mcpGet(top, MISSING)) as Failure & { recovery?: Record<string, unknown> };
    expect(answer.recovery?.otherSrsRoots).toEqual(modules);
    expect(answer.recovery).not.toHaveProperty("otherSrsRootsTruncation");
    expect(answer.recovery?.message).not.toContain("more");
  });
});

describe("FR-NODE-345 AC-4 — doctor reports the other SRS roots", () => {
  async function check(root: string) {
    const report = await diagnoseHealth(await parseWorkspace(await resolveProjectRoot(root)));
    return report.checks.find((item) => item.label === "Other SRS roots");
  }

  // @req FR-NODE-345 AC-4
  it("warns at the top level and lists each other root, never the bound one or an ignored one", async () => {
    const { top, tracked, untracked, ignored } = await repository();
    const found = await check(top);
    expect(found?.state).toBe("warn");
    expect(found?.message).toContain(tracked);
    expect(found?.message).toContain(untracked);
    expect(found?.message).not.toContain(ignored);
    expect(found?.remediation).toMatch(/session started in that directory/u);
  });

  // @req FR-NODE-345 AC-4
  it("is ok with one root and outside git", async () => {
    const outside = await copyFixtureWorkspace("valid-basic");
    const single = await copyFixtureWorkspace("valid-basic");
    git(single, "init", "-q");
    expect((await check(outside))?.state).toBe("ok");
    expect((await check(single))?.state).toBe("ok");
  });
});
