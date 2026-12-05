import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GIT_PRE_COMMIT_RUNNER, initProject, loadBundledHookRunner, renderGitPreCommitHook } from "../../../src/core/bootstrap/init-project.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";

// @req FR-NODE-055 @req IR-CLI-047 — the shared .git/hooks/pre-commit runs in every worktree, so it must
// not refuse a commit where the runner is absent (an ignored docs/.kiwi), and it must judge the
// worktree that commits rather than whichever checkout CLAUDE_PROJECT_DIR names.

// Each case runs several real git commands and a commit through the hook; under load that passes 5 s.
vi.setConfig({ testTimeout: 60_000 });

const STEPS_STATE =path.join("docs", "spec", "steps", "state.md");
const UNSYNTHESIZED_VIBE = "# Step State\n\nMode: vibe\nActive Task: demo\n\n| Step | Status |\n| --- | --- |\n";

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** The process environment without anything that points git or the runner at another checkout. */
function environment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR"]) {
    delete env[name];
  }
  return {
    ...env,
    GIT_AUTHOR_NAME: "speckiwi test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "speckiwi test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    ...extra
  };
}

function run(command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = environment()): Promise<Run> {
  return new Promise((resolve, reject) => {
    execFile(command, [...args], { cwd, env, encoding: "utf8", windowsHide: true, timeout: 30_000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
  });
}

async function mustGit(cwd: string, args: readonly string[]): Promise<void> {
  const answer = await run("git", args, cwd);
  if (answer.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${answer.stderr}`);
}

/** A repository with `gitignore` committed, initialised by speckiwi, and that initialisation committed. */
async function initialisedRepository(gitignore: string, configure: (root: string) => Promise<void> = async () => undefined): Promise<{ root: string; warnings: string[] }> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-wt-"));
  await mustGit(root, ["init", "-q"]);
  await mustGit(root, ["config", "core.autocrlf", "false"]);
  await configure(root);
  await writeFile(path.join(root, ".gitignore"), gitignore, "utf8");
  await mustGit(root, ["add", "-A"]);
  await mustGit(root, ["commit", "-q", "-m", "base"]);
  const result = await initProject(await resolveProjectRoot(root), { installSkills: false, registerMcp: false });
  if (!result.ok || result.value === undefined) throw new Error(result.error?.message ?? "init failed");
  await mustGit(root, ["add", "-A"]);
  await mustGit(root, ["commit", "-q", "-m", "speckiwi init"]);
  return { root, warnings: result.value.warnings ?? [] };
}

async function addWorktree(root: string): Promise<string> {
  const worktree = `${root}-wt`;
  await mustGit(root, ["worktree", "add", "-q", worktree, "-b", "feature"]);
  return worktree;
}

async function commitChange(checkout: string, env: NodeJS.ProcessEnv = environment()): Promise<Run> {
  await writeFile(path.join(checkout, "change.txt"), `${Date.now()}-${Math.random()}\n`, "utf8");
  const added = await run("git", ["add", "-A"], checkout, env);
  if (added.code !== 0) throw new Error(`git add failed: ${added.stderr}`);
  return run("git", ["commit", "-q", "-m", "change"], checkout, env);
}

/** A POSIX shell to run the hook with: on PATH, or the one Git for Windows ships beside git itself. */
async function findShell(): Promise<string> {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    for (const name of ["sh", "sh.exe"]) {
      if (dir !== "" && existsSync(path.join(dir, name))) return path.join(dir, name);
    }
  }
  const execPath = (await run("git", ["--exec-path"], process.cwd())).stdout.trim();
  for (const candidate of [path.resolve(execPath, "../../../bin/sh.exe"), path.resolve(execPath, "../../../usr/bin/sh.exe"), "/bin/sh"]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("no POSIX shell found to run the pre-commit hook");
}

describe("FR-NODE-055 AC-5 — the shared hook passes where it cannot run the gate", () => {
  it("FR-NODE-055 AC-5: a commit in a worktree whose docs/.kiwi runner is ignored, and so absent, succeeds", async () => {
    const { root } = await initialisedRepository(".kiwi/\n");
    const worktree = await addWorktree(root);
    expect(existsSync(path.join(worktree, GIT_PRE_COMMIT_RUNNER)), "the runner must be absent from the worktree").toBe(false);

    const commit = await commitChange(worktree);

    expect(commit.code, commit.stderr).toBe(0);
  });

  it("FR-NODE-055 AC-5: the hook passes when node is not on PATH, where it would otherwise block", async () => {
    const checkout = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-nonode-"));
    const runner = await loadBundledHookRunner("pre-commit.mjs");
    expect(runner, "the package must ship the pre-commit runner").toBeDefined();
    await mkdir(path.join(checkout, "docs", ".kiwi", "hooks"), { recursive: true });
    await writeFile(path.join(checkout, GIT_PRE_COMMIT_RUNNER), runner!, "utf8");
    await mkdir(path.dirname(path.join(checkout, STEPS_STATE)), { recursive: true });
    await writeFile(path.join(checkout, STEPS_STATE), UNSYNTHESIZED_VIBE, "utf8");
    const hook = path.join(checkout, "pre-commit-hook");
    await writeFile(hook, renderGitPreCommitHook(), "utf8");
    const shell = await findShell();
    const emptyBin = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-path-"));

    const withNode = await run(shell, [hook], checkout, environment({ PATH: path.dirname(process.execPath) }));
    const withoutNode = await run(shell, [hook], checkout, environment({ PATH: emptyBin }));

    expect(withNode.code, "with node on PATH the gate must block this unsynthesized vibe task").not.toBe(0);
    expect(withoutNode.code, withoutNode.stderr).toBe(0);
  });
});

describe("FR-NODE-055 AC-6 — the gate judges the worktree that commits", () => {
  it("FR-NODE-055 AC-6: an unsynthesized vibe task in the worktree blocks its commit even when CLAUDE_PROJECT_DIR names the main checkout", async () => {
    const { root } = await initialisedRepository("");
    const worktree = await addWorktree(root);
    expect(existsSync(path.join(worktree, GIT_PRE_COMMIT_RUNNER)), "the tracked runner must be in the worktree").toBe(true);
    await writeFile(path.join(worktree, STEPS_STATE), UNSYNTHESIZED_VIBE, "utf8");

    const plain = await commitChange(worktree);
    const pointedAtMain = await commitChange(worktree, environment({ CLAUDE_PROJECT_DIR: root, CODEX_PROJECT_DIR: root }));

    expect(plain.code, "the gate must block the worktree's unsynthesized task").not.toBe(0);
    expect(pointedAtMain.code, "CLAUDE_PROJECT_DIR made the gate judge the main checkout").not.toBe(0);
    expect(pointedAtMain.stderr).toMatch(/unsynthesized/);
  });

  it("FR-NODE-055 AC-6: the main checkout, in wait mode, still commits while the worktree is in vibe", async () => {
    const { root } = await initialisedRepository("");
    const worktree = await addWorktree(root);
    await writeFile(path.join(worktree, STEPS_STATE), UNSYNTHESIZED_VIBE, "utf8");

    const commit = await commitChange(root, environment({ CLAUDE_PROJECT_DIR: worktree }));

    expect(commit.code, commit.stderr).toBe(0);
  });
});

describe("IR-CLI-047 AC-4 — init warns when git ignores the runner", () => {
  it("IR-CLI-047 AC-4: an ignored runner is reported and .gitignore is not edited for it", async () => {
    const { root, warnings } = await initialisedRepository(".kiwi/\n");

    const warning = warnings.find((entry) => entry.includes(`git ignores ${GIT_PRE_COMMIT_RUNNER}`));
    expect(warning, JSON.stringify(warnings)).toBeDefined();
    expect(warning).toMatch(/worktree|clone/);
    expect(await readFile(path.join(root, ".gitignore"), "utf8")).not.toContain("docs/.kiwi");
  });

  // The warning names the rule git reports and the file that holds it, read back unquoted, and the
  // command that shows the rule again; it prescribes no lines, which depend on the project's rules.
  const placements: Array<[string, string, (root: string) => Promise<void>, string, (root: string) => string]> = [
    ["a root .gitignore rule on the directory", ".kiwi/\n", async () => undefined, ".kiwi/", (root) => path.join(root, ".gitignore")],
    ["a root .gitignore rule on the files", "*.mjs\n", async () => undefined, "*.mjs", (root) => path.join(root, ".gitignore")],
    ["a nested docs/.gitignore rule", "", async (root) => {
      await mkdir(path.join(root, "docs"), { recursive: true });
      await writeFile(path.join(root, "docs", ".gitignore"), ".kiwi/\n", "utf8");
    }, ".kiwi/", (root) => path.join(root, "docs", ".gitignore")],
    ["a .git/info/exclude rule", "", (root) => writeFile(path.join(root, ".git", "info", "exclude"), ".kiwi/\n", "utf8"), ".kiwi/", (root) => path.join(root, ".git", "info", "exclude")],
    ["an excludes file under a directory with Hangul and spaces in its name", "", async (root) => {
      const file = path.join(`${root}-excludes`, "홍 길동", "ignore");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, ".kiwi/\n", "utf8");
      await mustGit(root, ["config", "core.excludesFile", file]);
    }, ".kiwi/", (root) => path.join(`${root}-excludes`, "홍 길동", "ignore")]
  ];
  it.each(placements)("IR-CLI-047 AC-4: for %s, the warning names the rule, the file that holds it and the command that shows it", async (_name, gitignore, configure, pattern, holder) => {
    const { root, warnings } = await initialisedRepository(gitignore, configure);

    const warning = warnings.find((entry) => entry.includes(`git ignores ${GIT_PRE_COMMIT_RUNNER}`)) ?? "";
    const named = /by the rule (.+) at (.+):(\d+), so/.exec(warning);
    expect(named, JSON.stringify(warnings)).not.toBeNull();
    expect(named![1]).toBe(pattern);
    expect(path.resolve(root, named![2]!).toLowerCase()).toBe(path.resolve(holder(root)).toLowerCase());
    expect(warning).toContain(`git check-ignore -v ${GIT_PRE_COMMIT_RUNNER}`);
    expect(warning).not.toMatch(/[;.]`/);
    expect(warning).not.toMatch(/ then /);
  });

  it("IR-CLI-047 AC-4: a runner git does not ignore draws no such warning", async () => {
    const { warnings } = await initialisedRepository("");

    expect(warnings.filter((entry) => entry.includes("git ignores"))).toEqual([]);
  });

  it("IR-CLI-047 AC-4: a runner a negation re-includes draws no such warning", async () => {
    const { warnings } = await initialisedRepository("*.mjs\n!docs/.kiwi/hooks/*.mjs\n");

    expect(warnings.filter((entry) => entry.includes("git ignores"))).toEqual([]);
  });
});

describe("IR-CLI-047 AC-5 — init warns when git runs hooks from elsewhere", () => {
  it("IR-CLI-047 AC-5: with core.hooksPath set, init says git will not run .git/hooks/pre-commit", async () => {
    const { warnings } = await initialisedRepository("", (root) => mustGit(root, ["config", "core.hooksPath", ".husky"]));

    const warning = warnings.find((entry) => entry.includes("core.hooksPath"));
    expect(warning, JSON.stringify(warnings)).toBeDefined();
    expect(warning).toContain(".husky");
  });

  it("IR-CLI-047 AC-5: core.hooksPath naming .git/hooks itself draws no such warning", async () => {
    const { warnings } = await initialisedRepository("", (root) => mustGit(root, ["config", "core.hooksPath", ".git/hooks"]));

    expect(warnings.filter((entry) => entry.includes("core.hooksPath"))).toEqual([]);
  });

  it("IR-CLI-047 AC-5: in a linked worktree, core.hooksPath naming the main checkout's hooks by absolute path draws no warning", async () => {
    const { root } = await initialisedRepository("");
    const worktree = await addWorktree(root);
    await mustGit(root, ["config", "core.hooksPath", path.join(root, ".git", "hooks")]);

    const result = await initProject(await resolveProjectRoot(worktree), { installSkills: false, registerMcp: false });

    expect((result.value?.warnings ?? []).filter((entry) => entry.includes("core.hooksPath"))).toEqual([]);
  });

  it("IR-CLI-047 AC-5: in a linked worktree, a relative core.hooksPath of .git/hooks, which git reads there as another place, is warned about", async () => {
    const { root } = await initialisedRepository("");
    const worktree = await addWorktree(root);
    await mustGit(root, ["config", "core.hooksPath", ".git/hooks"]);

    const result = await initProject(await resolveProjectRoot(worktree), { installSkills: false, registerMcp: false });

    expect((result.value?.warnings ?? []).filter((entry) => entry.includes("core.hooksPath"))).toHaveLength(1);
  });

  it("IR-CLI-047 AC-5: outside a git repository a global core.hooksPath and a global ignore of the runner draw neither warning", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-outside-"));
    expect((await run("git", ["rev-parse", "--git-dir"], outside)).code, "the directory must be in no repository").not.toBe(0);
    const globalConfig = path.join(await mkdtemp(path.join(tmpdir(), "speckiwi-hook-global-")), "gitconfig");
    const globalIgnore = path.join(path.dirname(globalConfig), "ignore");
    await writeFile(globalIgnore, ".kiwi/\n", "utf8");
    await writeFile(globalConfig, `[core]\n\thooksPath = .husky\n\texcludesFile = ${globalIgnore.split(path.sep).join("/")}\n`, "utf8");
    const saved = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    let warnings: string[];
    try {
      expect((await run("git", ["config", "--get", "core.hooksPath"], outside, { ...environment(), GIT_CONFIG_GLOBAL: globalConfig })).stdout.trim()).toBe(".husky");
      const result = await initProject(await resolveProjectRoot(outside, outside), { installSkills: false, registerMcp: false });
      warnings = result.value?.warnings ?? [];
    } finally {
      if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = saved;
    }

    expect(warnings.filter((entry) => entry.includes("core.hooksPath") || entry.includes("git ignores"))).toEqual([]);
  });

  it("IR-CLI-047 AC-5: without core.hooksPath there is no such warning", async () => {
    const { warnings } = await initialisedRepository("");

    expect(warnings.filter((entry) => entry.includes("core.hooksPath"))).toEqual([]);
  });
});
