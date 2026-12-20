import { execFile, execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { initProject, loadBundledHookRunner, renderGitPreCommitHook } from "../../../src/core/bootstrap/init-project.js";
import { removeProject } from "../../../src/core/bootstrap/remove-project.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";

// FR-NODE-365 — the bundled pre-commit runner runs `speckiwi code-size check --staged` only while state.md
// sets `Size Gate: on`, blocks on a violation, lets the commit through with one line when it cannot run
// the check, and init, upgrade and remove treat the runners earlier releases installed as their own.
// A fake `speckiwi` on PATH records how it was started and answers what each case needs.

const RUNNER = fileURLToPath(new URL("../../../docs/.kiwi/hooks/pre-commit.mjs", import.meta.url));
const EARLIER = fileURLToPath(new URL("../../fixtures/legacy-pre-commit-runners/", import.meta.url));
const crlf = (text: string): string => text.split("\n").join("\r\n");

const VIOLATED = {
  verdict: "violated",
  limit: 800,
  base: "HEAD",
  target: "index",
  violations: [{ path: "src/huge.ts", rule: "over-limit-file-grew", baseCodeLines: 900, codeLines: 912 }],
  overLimit: [],
  unchecked: [],
  leftOut: 0
};
const PASSED = { ...VIOLATED, verdict: "passed", violations: [] };

interface Fake {
  readonly dir: string;
  readonly log: string;
}

/** A `speckiwi` command that logs its argv, cwd and GIT_INDEX_FILE, then prints FAKE_OUT and FAKE_ERR and exits FAKE_CODE. */
async function fakeSpeckiwi(): Promise<Fake> {
  const dir = await mkdtemp(path.join(tmpdir(), "speckiwi-fake-cli-"));
  const log = path.join(dir, "calls.jsonl");
  const script = path.join(dir, "fake.mjs");
  await writeFile(
    script,
    [
      'import { appendFileSync } from "node:fs";',
      `appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), index: process.env.GIT_INDEX_FILE ?? null }) + "\\n");`,
      'process.stdout.write(process.env.FAKE_OUT ?? "");',
      'process.stderr.write(process.env.FAKE_ERR_HEX ? Buffer.from(process.env.FAKE_ERR_HEX, "hex") : process.env.FAKE_ERR ?? "");',
      'process.exit(Number(process.env.FAKE_CODE ?? "0"));',
      ""
    ].join("\n"),
    "utf8"
  );
  await writeFile(path.join(dir, "speckiwi.cmd"), `@"${process.execPath}" "${script}" %*\r\n`, "utf8");
  await writeFile(path.join(dir, "speckiwi"), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { encoding: "utf8", mode: 0o755 });
  return { dir, log };
}

async function calls(fake: Fake): Promise<{ argv: string[]; cwd: string; index: string | null }[]> {
  const text = await readFile(fake.log, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
}

/** The environment with PATH replaced, whatever its case on this platform. */
function withPath(pathValue: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^path$/i.test(key) && !key.startsWith("GIT_") && key !== "CLAUDE_PROJECT_DIR" && key !== "CODEX_PROJECT_DIR") env[key] = value;
  return { ...env, PATH: pathValue, ...extra };
}

async function project(state: string[]): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-size-gate-"));
  await mkdir(path.join(root, "docs", "spec", "steps"), { recursive: true });
  await writeFile(path.join(root, "docs", "spec", "steps", "state.md"), ["# Step State", "", ...state, "", "| Step | Status |", "| --- | --- |", ""].join("\n"), "utf8");
  return root;
}

interface Run {
  readonly code: number;
  readonly stderr: string;
}

function runRunner(root: string, env: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((resolve) => {
    execFile(process.execPath, [RUNNER], { cwd: root, env, encoding: "utf8", windowsHide: true }, (error, _stdout, stderr) => {
      resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stderr });
    });
  });
}

const fakePath = (fake: Fake): string => `${fake.dir}${path.delimiter}${path.dirname(process.execPath)}`;

describe("FR-NODE-365 AC-1 — the check starts only while the gate is on", () => {
  it.each([
    ["no Size Gate line", ["Mode: sdd"]],
    ["Size Gate: off", ["Mode: sdd", "Size Gate: off"]],
    ["an unknown value", ["Mode: sdd", "Size Gate: yes"]]
  ])("FR-NODE-365 AC-1: with %s the fake is never started and the commit passes", async (_case, state) => {
    const root = await project(state);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: JSON.stringify(VIOLATED), FAKE_CODE: "1" }));
    expect(run.code).toBe(0);
    expect(await calls(fake)).toEqual([]);
  }, 60_000);

  it("FR-NODE-365 AC-1: with the gate off, the vibe gate alone decides and still blocks", async () => {
    const root = await project(["Mode: vibe", "Active Task: t-1"]);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index") }));
    expect(run.code).not.toBe(0);
    expect(await calls(fake)).toEqual([]);
  }, 60_000);
});

describe("FR-NODE-365 AC-2 — a violation blocks the commit and says how to get past it", () => {
  it("FR-NODE-365 AC-2: a violated report blocks, naming the path, rule, code lines, limit and both ways past", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: JSON.stringify(VIOLATED), FAKE_CODE: "1" }));
    expect(run.code).not.toBe(0);
    for (const word of ["src/huge.ts", "over-limit-file-grew", "912", "800", "speckiwi code-size gate off", "--no-verify"]) expect(run.stderr).toContain(word);
  }, 60_000);

  it("FR-NODE-365 AC-2: a passed report lets the commit through", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: JSON.stringify(PASSED), FAKE_CODE: "0" }));
    expect(run.code).toBe(0);
    expect(await calls(fake)).toHaveLength(1);
  }, 60_000);

  it("FR-NODE-365 AC-2: a vibe block still blocks when the size check passes", async () => {
    const root = await project(["Mode: vibe", "Active Task: t-1", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: JSON.stringify(PASSED), FAKE_CODE: "0" }));
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("t-1");
  }, 60_000);
});

describe("FR-NODE-365 AC-3 — a check that cannot run warns and lets the commit through", () => {
  it("FR-NODE-365 AC-3: no speckiwi on PATH", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const empty = await mkdtemp(path.join(tmpdir(), "speckiwi-no-cli-"));
    const run = await runRunner(root, withPath(`${empty}${path.delimiter}${path.dirname(process.execPath)}`, { GIT_INDEX_FILE: path.join(root, "index") }));
    expect(run.code).toBe(0);
    expect(run.stderr.trim().split(/\r?\n/).filter((line) => /speckiwi/.test(line))).toHaveLength(1);
  }, 60_000);

  it("FR-NODE-365 AC-3: an error the command wrote in another code page is left out rather than garbled", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    // cp949 bytes of a Korean cmd message: not UTF-8.
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: "", FAKE_ERR_HEX: "27737065636b69776927c0ba28b4c229203d3d0d0a", FAKE_CODE: "1" }));
    expect(run.code).toBe(0);
    const lines = run.stderr.trim().split(/\r?\n/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("could not run");
    expect(lines[0]).not.toContain("\uFFFD");
  }, 60_000);

  it.each([
    ["an exit code other than 0 or 1", "{}", "2"],
    ["a speckiwi that does not know the command", "error: unknown command 'code-size'", "1"]
  ])("FR-NODE-365 AC-3: %s", async (_case, out, code) => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: out, FAKE_CODE: code }));
    expect(run.code).toBe(0);
    expect(run.stderr).toMatch(/size/i);
  }, 60_000);

  it("FR-NODE-365 AC-3: the line carries the command's own error, as cmd says a command it cannot find with exit 1", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const said = "'speckiwi' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n";
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: "", FAKE_ERR: said, FAKE_CODE: "1" }));
    expect(run.code).toBe(0);
    const lines = run.stderr.trim().split(/\r?\n/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("could not run");
    expect(lines[0]).toContain("'speckiwi' is not recognized as an internal or external command");
  }, 60_000);
});

describe("FR-NODE-365 AC-6 — an incomplete report lets the commit through and names the files it could not read", () => {
  it("FR-NODE-365 AC-6: one line names each unchecked file and its reason", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const incomplete = { ...PASSED, verdict: "incomplete", unchecked: [{ path: "src/blob.ts", reason: "holds a NUL byte" }, { path: "src/huge.ts", reason: "larger than 16777216 bytes" }] };
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: JSON.stringify(incomplete), FAKE_CODE: "0" }));
    expect(run.code).toBe(0);
    const lines = run.stderr.trim().split(/\r?\n/);
    expect(lines).toHaveLength(1);
    for (const word of ["src/blob.ts", "holds a NUL byte", "src/huge.ts", "larger than 16777216 bytes"]) expect(lines[0]).toContain(word);
  }, 60_000);

  it("FR-NODE-365 AC-6: a passed report writes nothing", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const run = await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: path.join(root, "index"), FAKE_OUT: JSON.stringify(PASSED), FAKE_CODE: "0" }));
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
  }, 60_000);
});

describe("FR-NODE-365 AC-4 — the check runs in the committing worktree with the hook's environment", () => {
  it("FR-NODE-365 AC-4: argv, cwd and GIT_INDEX_FILE reach the command", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const index = path.join(root, ".git", "next-index-123.lock");
    await runRunner(root, withPath(fakePath(fake), { GIT_INDEX_FILE: index, FAKE_OUT: JSON.stringify(PASSED), FAKE_CODE: "0" }));
    const [call] = await calls(fake);
    expect(call?.argv).toEqual(["code-size", "check", "--staged", "--json"]);
    expect(path.resolve(call?.cwd ?? "").toLowerCase()).toBe(path.resolve(root).toLowerCase());
    expect(call?.index).toBe(index);
  }, 60_000);

  it("FR-NODE-365 AC-4: under a real `git commit -a`, the installed hook blocks and the check sees git's index", async () => {
    const root = await project(["Mode: sdd", "Size Gate: on"]);
    const fake = await fakeSpeckiwi();
    const env = withPath(`${fake.dir}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ""}`, { FAKE_OUT: JSON.stringify(VIOLATED), FAKE_CODE: "1" });
    const git = (args: string[]): string => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", env }).trim();
    git(["init", "-q"]);
    await mkdir(path.join(root, "docs", ".kiwi", "hooks"), { recursive: true });
    await copyFile(RUNNER, path.join(root, "docs", ".kiwi", "hooks", "pre-commit.mjs"));
    await writeFile(path.join(root, ".git", "hooks", "pre-commit"), renderGitPreCommitHook(), { encoding: "utf8", mode: 0o755 });
    await writeFile(path.join(root, "a.ts"), "const a = 1;\n", "utf8");
    git(["add", "-A"]);
    git(["commit", "-q", "--no-verify", "-m", "base"]);
    await writeFile(path.join(root, "a.ts"), "const a = 2;\n", "utf8");
    expect(() => git(["commit", "-q", "-a", "-m", "grow"])).toThrow();
    const [call] = await calls(fake);
    expect(call?.index ?? "").not.toBe("");
  }, 120_000);
});

describe("FR-NODE-365 AC-5 — init and remove treat the runners earlier releases installed as their own", () => {
  const runnerOf = (root: string): string => path.join(root, "docs", ".kiwi", "hooks", "pre-commit.mjs");
  async function bare(): Promise<string> {
    const root = await mkdtemp(path.join(tmpdir(), "speckiwi-runner-refresh-"));
    await mkdir(path.join(root, ".git", "hooks"), { recursive: true });
    await mkdir(path.dirname(runnerOf(root)), { recursive: true });
    return root;
  }
  async function init(root: string) {
    const result = await initProject(await resolveProjectRoot(root), { installSkills: false, registerMcp: false });
    if (!result.ok || result.value === undefined) throw new Error(result.error?.message ?? "init failed");
    return result.value;
  }

  it.each([
    ["2.7.2", "LF"],
    ["2.7.2", "CRLF"],
    ["5.12.0", "LF"],
    ["5.12.0", "CRLF"]
  ])("FR-NODE-365 AC-5: the %s runner (%s) becomes this release's runner and is reported updated", async (release, endings) => {
    const root = await bare();
    const earlier = await readFile(path.join(EARLIER, `${release}.mjs`), "utf8");
    await writeFile(runnerOf(root), endings === "CRLF" ? crlf(earlier) : earlier, "utf8");
    const output = await init(root);
    expect(await readFile(runnerOf(root), "utf8")).toBe(await loadBundledHookRunner("pre-commit.mjs"));
    expect(output.updated).toContain(runnerOf(root));
  });

  it("FR-NODE-365 AC-5: any other runner is kept with a warning that the size gate does not run through it", async () => {
    const root = await bare();
    const own = "#!/usr/bin/env node\n// our own gate\nprocess.exit(0);\n";
    await writeFile(runnerOf(root), own, "utf8");
    const output = await init(root);
    expect(await readFile(runnerOf(root), "utf8")).toBe(own);
    const warning = (output.warnings ?? []).find((entry) => entry.includes("pre-commit.mjs"));
    expect(warning, JSON.stringify(output.warnings)).toMatch(/size gate/i);
  });

  it("FR-NODE-365 AC-5: the current runner is skipped without a warning", async () => {
    const root = await bare();
    await writeFile(runnerOf(root), (await loadBundledHookRunner("pre-commit.mjs")) ?? "", "utf8");
    const output = await init(root);
    expect(output.skipped).toContain(runnerOf(root));
    expect((output.warnings ?? []).filter((entry) => entry.includes("pre-commit.mjs"))).toEqual([]);
  });

  it.each(["2.7.2", "5.12.0"])("FR-NODE-365 AC-5: remove takes back the %s runner", async (release) => {
    const root = await bare();
    const home = await mkdtemp(path.join(tmpdir(), "speckiwi-runner-refresh-home-"));
    await init(root);
    await writeFile(runnerOf(root), await readFile(path.join(EARLIER, `${release}.mjs`), "utf8"), "utf8");
    const result = await removeProject(await resolveProjectRoot(root), { apply: true, globalHomeDir: home, globalCodexHome: path.join(home, ".codex") });
    expect(result.ok, result.error?.message).toBe(true);
    expect(result.value!.removed).toContain(runnerOf(root));
    await expect(stat(runnerOf(root))).rejects.toThrow();
    await rm(home, { recursive: true, force: true });
  });
});
