import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// IR-CLI-130 — `speckiwi code-size check` and MCP check_code_size over real repositories: the three
// targets, what is judged and left out, renames and copies, the exit codes, the index a pre-commit hook
// names, and that the check writes nothing.

const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false"];
const STATE = path.join("docs", "spec", "steps", "state.md");
const LIMIT = 10;

function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) delete env[name];
  return { ...env, ...extra };
}

function git(root: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync("git", ["-C", root, ...IDENTITY, ...args], { encoding: "utf8", env: cleanEnv(env) }).trim();
}

const code = (count: number, tag = "v"): string => `${Array.from({ length: count }, (_, index) => `const ${tag}${index} = ${index};`).join("\n")}\n`;

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text, "utf8");
}

/** A repository whose first commit holds `files`, with the code line limit set to LIMIT. */
async function repository(files: Record<string, string> = {}): Promise<string> {
  const root = await copyFixtureWorkspace("valid-basic");
  await put(root, STATE, ["# Step State", "", "Mode: sdd", `Code Line Limit: ${LIMIT}`, "", "| Step | Status | DependsOn | TouchesScope | TouchesReq | Created | Updated |", "| --- | --- | --- | --- | --- | --- | --- |", ""].join("\n"));
  for (const [file, text] of Object.entries(files)) await put(root, file, text);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  return root;
}

interface Report {
  verdict: string;
  limit: number;
  base: string;
  target: string;
  violations: { path: string; rule: string; baseCodeLines: number | null; codeLines: number }[];
  overLimit: { path: string; codeLines: number }[];
  unchecked: { path: string; reason: string }[];
  leftOut: number;
}

async function check(root: string, argv: string[] = [], env: Record<string, string> = {}): Promise<{ code: number; report: Report; stdout: string; stderr: string }> {
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    const exit = await main(["--root", root, "code-size", "check", ...argv, "--json"], streams);
    const stdout = streams.stdout.read()?.toString() ?? "";
    return { code: exit, report: JSON.parse(stdout || "{}") as Report, stdout, stderr: streams.stderr.read()?.toString() ?? "" };
  } finally {
    for (const name of Object.keys(env)) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

const rules = (report: Report): string[] => report.violations.map((violation) => `${violation.rule} ${violation.path}`).sort();

describe("IR-CLI-130 AC-1 AC-3 — the working tree against HEAD by default", () => {
  // @req IR-CLI-130 AC-1 AC-3
  it("judges tracked edits and untracked files, and passes files under the limit", async () => {
    const root = await repository({ "src/small.ts": code(3), "src/edge.ts": code(LIMIT), "src/huge.ts": code(20) });
    await put(root, "src/small.ts", code(5));
    await put(root, "src/edge.ts", code(LIMIT + 1));
    await put(root, "src/huge.ts", code(21));
    await put(root, "src/fresh.ts", code(LIMIT + 2));
    const result = await check(root);
    expect(result.report.verdict).toBe("violated");
    expect(result.report.limit).toBe(LIMIT);
    expect(rules(result.report)).toEqual(["crossed-limit src/edge.ts", "new-file-over-limit src/fresh.ts", "over-limit-file-grew src/huge.ts"]);
    expect(result.report.violations.find((violation) => violation.path === "src/huge.ts")).toMatchObject({ baseCodeLines: 20, codeLines: 21 });
    expect(result.code).toBe(1);
  }, 120_000);

  // @req IR-CLI-130 AC-3
  it("lists an over-limit file that did not grow, and passes", async () => {
    const root = await repository({ "src/huge.ts": code(20) });
    await put(root, "src/huge.ts", code(18));
    const result = await check(root);
    expect(result.report.verdict).toBe("passed");
    expect(result.report.overLimit).toEqual([{ path: "src/huge.ts", codeLines: 18 }]);
    expect(result.code).toBe(0);
  }, 120_000);

  // @req IR-CLI-130 AC-1
  it("leaves out tests, non-source files, generated files, ignored files and deletions, and counts the changed ones", async () => {
    const root = await repository({ "src/gone.ts": code(3), ".gitignore": "build/\n", ".gitattributes": "src/gen/** linguist-generated\n" });
    await rm(path.join(root, "src/gone.ts"));
    await put(root, "src/thing.test.ts", code(50));
    await put(root, "src/ThingTest.java", code(50));
    await put(root, "docs/big.md", code(50));
    await put(root, "src/gen/api.ts", code(50));
    await put(root, "build/out.js", code(50));
    const result = await check(root);
    expect(result.report.violations).toEqual([]);
    expect(result.report.verdict).toBe("passed");
    expect(result.report.leftOut).toBe(5);
  }, 120_000);

  // @req IR-CLI-130 AC-3
  it("compares a staged rename with its source, and an unstaged move of identical content too", async () => {
    const root = await repository({ "src/old/huge.ts": code(20), "src/old/other.ts": code(20, "w") });
    // The check asks git for renames itself, so a repository that turned rename detection off still gets them.
    git(root, ["config", "diff.renames", "false"]);
    git(root, ["mv", "src/old/huge.ts", "src/huge.ts"]);
    await mkdir(path.join(root, "src", "moved"), { recursive: true });
    await writeFile(path.join(root, "src/moved/other.ts"), await readFile(path.join(root, "src/old/other.ts")));
    await rm(path.join(root, "src/old/other.ts"));
    const result = await check(root);
    expect(result.report.violations).toEqual([]);
    expect(result.report.overLimit.map((file) => file.path).sort()).toEqual(["src/huge.ts", "src/moved/other.ts"]);
  }, 120_000);

  // @req IR-CLI-130 AC-3
  it("judges a copy of an over-limit file as a new file", async () => {
    const root = await repository({ "src/huge.ts": code(20) });
    await put(root, "src/copy.ts", code(20));
    git(root, ["add", "src/copy.ts"]);
    const result = await check(root, ["--staged"]);
    expect(rules(result.report)).toEqual(["new-file-over-limit src/copy.ts"]);
  }, 120_000);

  // @req IR-CLI-130 AC-4
  it("marks a source file holding a NUL byte unchecked and reads incomplete, exiting 0", async () => {
    const root = await repository();
    await put(root, "src/blob.ts", `const a = 1;\0\n${code(30)}`);
    const result = await check(root);
    expect(result.report.unchecked).toEqual([{ path: "src/blob.ts", reason: expect.stringContaining("NUL") }]);
    expect(result.report.verdict).toBe("incomplete");
    expect(result.code).toBe(0);
  }, 120_000);

  // @req IR-CLI-130 AC-4
  it("counts a long source file of a few megabytes, as a 30,000-line file is", async () => {
    const root = await repository();
    await put(root, "src/long.ts", `${Array.from({ length: 40_000 }, (_, index) => `const value${index} = "${"y".repeat(60)}";`).join("\n")}\n`);
    git(root, ["add", "src/long.ts"]);
    const staged = await check(root, ["--staged"]);
    expect(staged.report.unchecked).toEqual([]);
    expect(rules(staged.report)).toEqual(["new-file-over-limit src/long.ts"]);
    expect(staged.report.violations[0]?.codeLines).toBe(40_000);
  }, 120_000);

  // @req IR-CLI-130 AC-4
  it("marks a source file over the 16 MiB read cap unchecked, in the working tree and in the index", async () => {
    const root = await repository();
    await put(root, "src/big.ts", `const big = "${"x".repeat(16 * 1024 * 1024)}";\n`);
    const worktree = await check(root);
    expect(worktree.report.unchecked).toEqual([{ path: "src/big.ts", reason: expect.stringContaining("larger than") }]);
    git(root, ["add", "src/big.ts"]);
    const staged = await check(root, ["--staged"]);
    expect(staged.report.unchecked).toEqual([{ path: "src/big.ts", reason: expect.stringContaining("larger than") }]);
    expect(staged.report.verdict).toBe("incomplete");
  }, 120_000);

  // @req IR-CLI-130 AC-1
  it("leaves out a symbolic link, which is not a regular file", async () => {
    const root = await repository();
    const oid = execFileSync("git", ["-C", root, "hash-object", "-w", "--stdin"], { input: code(LIMIT + 5), encoding: "utf8", env: cleanEnv() }).trim();
    git(root, ["update-index", "--add", "--cacheinfo", `120000,${oid},src/link.ts`]);
    const result = await check(root, ["--staged"]);
    expect(result.report).toMatchObject({ verdict: "passed", violations: [], unchecked: [], leftOut: 1 });
  }, 120_000);
});
describe("IR-CLI-130 AC-1 AC-5 — the index and a commit as targets", () => {
  // @req IR-CLI-130 AC-1
  it("--staged judges the index, not the working tree", async () => {
    const root = await repository({ "src/a.ts": code(3) });
    await put(root, "src/a.ts", code(LIMIT + 5));
    git(root, ["add", "src/a.ts"]);
    await put(root, "src/a.ts", code(3));
    const staged = await check(root, ["--staged"]);
    expect(rules(staged.report)).toEqual(["crossed-limit src/a.ts"]);
    expect(staged.report.target).toBe("index");
    const worktree = await check(root);
    expect(worktree.report.verdict).toBe("passed");
  }, 120_000);

  // @req IR-CLI-130 AC-5
  it("--staged reads the index GIT_INDEX_FILE names, as a pre-commit hook of `git commit -a` sets it", async () => {
    const root = await repository({ "src/a.ts": code(3) });
    await put(root, "src/a.ts", code(LIMIT + 5));
    const hookIndex = path.join(root, ".git", "hook-index");
    git(root, ["read-tree", "HEAD"], { GIT_INDEX_FILE: hookIndex });
    git(root, ["add", "src/a.ts"], { GIT_INDEX_FILE: hookIndex });
    await put(root, "src/a.ts", code(3));
    const named = await check(root, ["--staged"], { GIT_INDEX_FILE: hookIndex });
    expect(rules(named.report)).toEqual(["crossed-limit src/a.ts"]);
    const plain = await check(root, ["--staged"]);
    expect(plain.report.verdict).toBe("passed");
  }, 120_000);

  // @req IR-CLI-130 AC-1
  it("--head judges a commit against --base, and refuses --staged with --head", async () => {
    const root = await repository({ "src/a.ts": code(3) });
    const base = git(root, ["rev-parse", "HEAD"]);
    await put(root, "src/a.ts", code(LIMIT + 1));
    git(root, ["commit", "-q", "-am", "grow"]);
    const head = git(root, ["rev-parse", "HEAD"]);
    git(root, ["reset", "-q", "--hard", base]);
    const result = await check(root, ["--base", base, "--head", head]);
    expect(rules(result.report)).toEqual(["crossed-limit src/a.ts"]);
    expect(result.report.target).toBe(head);
    const both = await check(root, ["--staged", "--head", head]);
    expect(both.code).toBe(2);
  }, 120_000);

  // @req IR-CLI-130 AC-1
  it("judges the first commit of a repository against nothing", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    await put(root, STATE, ["# Step State", "", "Mode: sdd", `Code Line Limit: ${LIMIT}`, ""].join("\n"));
    git(root, ["init", "-q", "-b", "main"]);
    await put(root, "src/a.ts", code(LIMIT + 1));
    git(root, ["add", "src/a.ts"]);
    const result = await check(root, ["--staged"]);
    expect(rules(result.report)).toEqual(["new-file-over-limit src/a.ts"]);
  }, 120_000);

  // @req IR-CLI-130 AC-4
  it("leaves the index file byte for byte and its time when the working tree differs from it, and lists no untouched file", async () => {
    const root = await repository({ "src/a.ts": code(3), "src/huge.ts": code(20) });
    await put(root, "src/a.ts", code(5));
    // Same content, new time: git sees a stat change and a refreshing diff would rewrite the index.
    await put(root, "src/huge.ts", code(20));
    const later = new Date(Date.now() + 120_000);
    await utimes(path.join(root, "src/huge.ts"), later, later);
    await utimes(path.join(root, "src/a.ts"), later, later);
    const indexFile = path.join(root, ".git", "index");
    const before = { bytes: await readFile(indexFile), time: (await stat(indexFile)).mtimeMs };
    const result = await check(root);
    expect({ bytes: await readFile(indexFile), time: (await stat(indexFile)).mtimeMs }).toEqual(before);
    expect(result.report.overLimit).toEqual([]);
    expect(result.report.verdict).toBe("passed");
  }, 120_000);

  // @req IR-CLI-130 AC-6
  it("check_code_size judges a checkout of the same repository that holds no SRS against the default limit", async () => {
    const root = await repository({ "src/a.ts": code(3) });
    const worktree = path.join(path.dirname(root), `${path.basename(root)}-nospec`);
    git(root, ["worktree", "add", "-q", "-b", "nospec", worktree]);
    git(worktree, ["rm", "-q", "-r", "docs"]);
    git(worktree, ["commit", "-q", "-m", "no srs"]);
    await put(worktree, "src/a.ts", code(801));
    const answer = (await createMcpServer({ root }).callTool("check_code_size", { workspaceRoot: git(worktree, ["rev-parse", "--show-toplevel"]) })) as { ok: boolean; value?: Report; error?: unknown };
    expect(answer.ok, JSON.stringify(answer.error)).toBe(true);
    expect(answer.value?.limit).toBe(800);
    expect(answer.value && rules(answer.value)).toEqual(["crossed-limit src/a.ts"]);
  }, 120_000);
});
describe("IR-CLI-130 AC-7 — an SRS root below the git top level", () => {
  /** A repository whose SRS root is `mod`, beside a directory no SRS covers; returns both roots. */
  async function nested(files: Record<string, string>): Promise<{ top: string; mod: string }> {
    const top = await repository(files);
    const mod = path.join(top, "mod");
    await cp(path.join(top, "docs"), path.join(mod, "docs"), { recursive: true });
    git(top, ["add", "-A"]);
    git(top, ["commit", "-q", "-m", "module"]);
    return { top, mod };
  }

  // @req IR-CLI-130 AC-7
  it("names tracked and untracked files from the git top level, inside and outside the SRS root", async () => {
    const { top, mod } = await nested({ "mod/src/huge.ts": code(20), "other/huge.ts": code(20) });
    await put(top, "mod/src/huge.ts", code(21));
    await put(top, "mod/src/fresh.ts", code(LIMIT + 2));
    await put(top, "other/huge.ts", code(21));
    await put(top, "other/fresh.ts", code(LIMIT + 2));
    const result = await check(mod);
    expect(result.stderr).toBe("");
    expect(rules(result.report)).toEqual([
      "new-file-over-limit mod/src/fresh.ts",
      "new-file-over-limit other/fresh.ts",
      "over-limit-file-grew mod/src/huge.ts",
      "over-limit-file-grew other/huge.ts"
    ]);
    expect(result.code).toBe(1);
    expect(result.report).toEqual((await check(top)).report);
  }, 120_000);

  // @req IR-CLI-130 AC-7
  it("compares an unstaged move with its source, and lists no file whose time alone changed", async () => {
    const { top, mod } = await nested({ "mod/src/old.ts": code(20), "mod/src/same.ts": code(20, "w") });
    await put(top, "mod/src/new.ts", code(20));
    await rm(path.join(top, "mod/src/old.ts"));
    const later = new Date(Date.now() + 120_000);
    await utimes(path.join(top, "mod/src/same.ts"), later, later);
    const result = await check(mod);
    expect(result.report.violations).toEqual([]);
    expect(result.report.overLimit).toEqual([{ path: "mod/src/new.ts", codeLines: 20 }]);
  }, 120_000);

  // @req IR-CLI-130 AC-7
  it("leaves out a generated file for the working tree, the index and a commit", async () => {
    const { top, mod } = await nested({ ".gitattributes": "mod/src/gen/** linguist-generated\n", "mod/src/gen/api.ts": code(3) });
    const base = git(top, ["rev-parse", "HEAD"]);
    await put(top, "mod/src/gen/api.ts", code(50));
    const passed = { verdict: "passed", violations: [], leftOut: 1 };
    expect((await check(mod)).report).toMatchObject(passed);
    git(top, ["add", "-A"]);
    expect((await check(mod, ["--staged"])).report).toMatchObject(passed);
    git(top, ["commit", "-q", "-m", "generated"]);
    expect((await check(mod, ["--base", base, "--head", "HEAD"])).report).toMatchObject(passed);
  }, 120_000);

  // @req IR-CLI-130 AC-7
  it("judges against the limit of the SRS root it runs in", async () => {
    const { top, mod } = await nested({ "mod/src/a.ts": code(3) });
    const state = await readFile(path.join(mod, STATE), "utf8");
    await put(mod, STATE, state.replace(`Code Line Limit: ${LIMIT}`, "Code Line Limit: 30"));
    await put(top, "mod/src/a.ts", code(20));
    expect((await check(mod)).report).toMatchObject({ limit: 30, verdict: "passed" });
    expect((await check(top)).report).toMatchObject({ limit: LIMIT, verdict: "violated" });
  }, 120_000);

  // @req IR-CLI-130 AC-7
  it("finds the top level from the root alone when a hook exports GIT_DIR", async () => {
    const { top, mod } = await nested({ "mod/src/huge.ts": code(20) });
    await put(top, "mod/src/huge.ts", code(21));
    const result = await check(mod, [], { GIT_DIR: path.join(top, ".git") });
    expect(rules(result.report)).toEqual(["over-limit-file-grew mod/src/huge.ts"]);
  }, 120_000);

  // @req IR-CLI-130 AC-4 AC-7
  it("exits 3 naming the read when the root is in no repository", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    const result = await check(root);
    expect(result.code).toBe(3);
    expect(result.stdout + result.stderr).toContain("not a git repository");
  }, 120_000);

  // @req IR-CLI-130 AC-5 AC-7
  it("reads a relative GIT_INDEX_FILE from the git top level, as git gives it to a hook that then enters the module", async () => {
    const { top, mod } = await nested({ "mod/src/huge.ts": code(20) });
    await put(top, "mod/src/huge.ts", code(21));
    git(top, ["add", "-A"]);
    const result = await check(mod, ["--staged"], { GIT_INDEX_FILE: ".git/index" });
    expect(rules(result.report)).toEqual(["over-limit-file-grew mod/src/huge.ts"]);
    expect(result.code).toBe(1);
  }, 120_000);

  // @req IR-CLI-130 AC-7
  it("reports a violation in the index and in a commit as a run at the top level does, through MCP too", async () => {
    const { top, mod } = await nested({ "mod/src/huge.ts": code(20), "mod/.gitattributes": "src/gen/** linguist-generated\n" });
    const base = git(top, ["rev-parse", "HEAD"]);
    await put(top, "mod/src/huge.ts", code(21));
    await put(top, "mod/src/gen/api.ts", code(50));
    git(top, ["add", "-A"]);
    const staged = await check(mod, ["--staged"]);
    expect(rules(staged.report)).toEqual(["over-limit-file-grew mod/src/huge.ts"]);
    expect(staged.report).toEqual((await check(top, ["--staged"])).report);
    const answer = (await createMcpServer({ root: mod }).callTool("check_code_size", { staged: true })) as { ok: boolean; value?: Report; error?: unknown };
    expect(answer.value, JSON.stringify(answer.error)).toEqual(staged.report);
    git(top, ["commit", "-q", "-m", "grow"]);
    const range = ["--base", base, "--head", "HEAD"];
    const committed = await check(mod, range);
    expect(rules(committed.report)).toEqual(["over-limit-file-grew mod/src/huge.ts"]);
    expect(committed.report).toEqual((await check(top, range)).report);
  }, 120_000);

  // @req IR-CLI-130 AC-1
  it("compares two commits of a bare repository, which has no top level", async () => {
    const top = await repository({ "src/a.ts": code(3) });
    await put(top, "src/a.ts", code(801));
    git(top, ["commit", "-q", "-am", "grow"]);
    const bare = path.join(path.dirname(top), `${path.basename(top)}-bare.git`);
    git(top, ["clone", "-q", "--bare", top, bare]);
    const result = await check(bare, ["--base", "HEAD~1", "--head", "HEAD"]);
    expect(rules(result.report)).toEqual(["crossed-limit src/a.ts"]);
    expect(result.code).toBe(1);
  }, 120_000);

  // @req IR-CLI-130 AC-4 AC-7
  it("exits 3 for the index and the working tree where git has no work tree, and never reads an absent index as passed", async () => {
    const top = await repository({ "src/a.ts": code(20) });
    await put(top, "src/a.ts", code(21));
    git(top, ["add", "-A"]);
    const bare = path.join(path.dirname(top), `${path.basename(top)}-bare.git`);
    git(top, ["clone", "-q", "--bare", top, bare]);
    const answers = [await check(bare, ["--staged"]), await check(bare), await check(path.join(top, ".git"), ["--staged"], { GIT_INDEX_FILE: ".git/index" })];
    expect(answers.map((answer) => answer.code)).toEqual([3, 3, 3]);
    for (const answer of answers) expect(answer.stdout + answer.stderr).toContain("find the top level of the repository");
  }, 120_000);
});
describe("IR-CLI-130 AC-4 AC-6 — exit codes, no writes, and the MCP tool", () => {
  // @req IR-CLI-130 AC-4
  it("exits non-zero naming a base that is no commit, and changes no file, index entry, object or ref", async () => {
    const root = await repository({ "src/a.ts": code(3) });
    await put(root, "src/fresh.ts", code(LIMIT + 2));
    await put(root, "src/a.ts", code(LIMIT + 2));
    const objects = async (): Promise<string[]> => (await readdir(path.join(root, ".git", "objects"), { recursive: true })).sort();
    const before = { status: git(root, ["status", "--porcelain=v1", "--untracked-files=all"]), index: await readFile(path.join(root, ".git", "index")), objects: await objects(), refs: git(root, ["for-each-ref"]) };
    const result = await check(root);
    expect(result.code).toBe(1);
    expect({ status: git(root, ["status", "--porcelain=v1", "--untracked-files=all"]), index: await readFile(path.join(root, ".git", "index")), objects: await objects(), refs: git(root, ["for-each-ref"]) }).toEqual(before);
    const missing = await check(root, ["--base", "no-such-branch"]);
    expect(missing.code).not.toBe(0);
    expect(missing.code).not.toBe(1);
    // A revision that reads as an option is refused before git sees it.
    const option = await check(root, ["--base=-x"]);
    expect(option.code).toBe(2);
    expect(option.stdout + option.stderr).toContain("is not a revision");
  }, 120_000);

  // @req IR-CLI-130 AC-6
  it("check_code_size returns the report the CLI prints, and takes a per-call workspaceRoot", async () => {
    const root = await repository({ "src/huge.ts": code(20) });
    await put(root, "src/huge.ts", code(22));
    const printed = (await check(root)).report;
    const answer = (await createMcpServer({ root }).callTool("check_code_size", {})) as { ok: boolean; value?: Report };
    expect(answer.ok).toBe(true);
    expect(answer.value).toEqual(printed);
    // The per-call root names a worktree of the same repository; there the file grew, here it did not.
    git(root, ["checkout", "-q", "--", "src/huge.ts"]);
    const worktree = path.join(path.dirname(root), `${path.basename(root)}-wt`);
    git(root, ["worktree", "add", "-q", "-b", "wt", worktree]);
    await put(worktree, "src/huge.ts", code(22));
    const server = createMcpServer({ root });
    const elsewhere = (await server.callTool("check_code_size", { workspaceRoot: git(worktree, ["rev-parse", "--show-toplevel"]) })) as { ok: boolean; value?: Report; error?: unknown };
    expect(elsewhere.value?.violations.map((violation) => violation.path), JSON.stringify(elsewhere.error)).toEqual(["src/huge.ts"]);
    const here = (await server.callTool("check_code_size", {})) as { ok: boolean; value?: Report };
    expect(here.value?.verdict).toBe("passed");
  }, 120_000);
});
