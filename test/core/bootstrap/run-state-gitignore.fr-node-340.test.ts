import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initProject } from "../../../src/core/bootstrap/init-project.js";
import { removeProject } from "../../../src/core/bootstrap/remove-project.js";
import { RUN_STATE_ENTRIES, RUN_STATE_MARKER, STATUS_CACHE_MARKER } from "../../../src/core/bootstrap/status-cache-gitignore.js";
import { upgradeProject } from "../../../src/core/bootstrap/upgrade-project.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";

// @req FR-NODE-340 — the orchestrator's run journal and run state are kept per checkout, and the shared
// contracts assume git ignores them (kiwi-pm's pathspec rule, run-ledger's CP-07), but init wrote only
// the status cache entry, so a consumer's repository tracked kiwi/waves.jsonl (GitHub issue 41).

// Several cases run init two or three times against a real repository; under load that passes 5 s.
vi.setConfig({ testTimeout: 60_000 });

const STATUS_BLOCK =`${STATUS_CACHE_MARKER}\nkiwi/.status.json\n`;
const RUN_BLOCK = `${RUN_STATE_MARKER}\n${RUN_STATE_ENTRIES.join("\n")}\n`;

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];
  return execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function repository(gitignore?: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-runstate-"));
  git(root, "init", "-q");
  if (gitignore !== undefined) await writeFile(path.join(root, ".gitignore"), gitignore, "utf8");
  return root;
}

async function init(root: string, dryRun = false) {
  const result = await initProject(await resolveProjectRoot(root, root), { installSkills: false, registerMcp: false, dryRun });
  expect(result.ok, JSON.stringify(result.error)).toBe(true);
  return result.value!;
}

const gitignoreOf = (root: string) => readFile(path.join(root, ".gitignore"), "utf8");

describe("FR-NODE-340 AC-1 — init and upgrade add the run-state block after the cache block", () => {
  it("FR-NODE-340 AC-1: git then leaves the journal and the run state out of git status", async () => {
    const root = await repository();
    await init(root);
    await mkdir(path.join(root, "kiwi", "orchestrator", "run-a"), { recursive: true });
    await writeFile(path.join(root, "kiwi", "waves.jsonl"), "{}\n", "utf8");
    await writeFile(path.join(root, "kiwi", "orchestrator", "run-a", "resume-card.json"), "{}", "utf8");

    const status = git(root, "status", "--porcelain", "--untracked-files=all");

    expect(await gitignoreOf(root)).toBe(`${STATUS_BLOCK}${RUN_BLOCK}`);
    expect(status).not.toContain("kiwi/waves.jsonl");
    expect(status).not.toContain("kiwi/orchestrator/");
  });

  it("FR-NODE-340 AC-1: upgrading a .gitignore a 5.11.0 init wrote keeps the cache block byte for byte and appends the new block", async () => {
    // The bytes 5.11.0 wrote, spelled out so a change to the marker constant cannot pass unnoticed.
    const before = "dist/\n# SpecKiwi: derived status cache, rewritten on every change; never commit it (speckiwi remove takes this entry back)\nkiwi/.status.json\n";
    const root = await repository(before);

    const result = await upgradeProject(await resolveProjectRoot(root, root), { apply: true, installSkills: false, registerMcp: false });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await gitignoreOf(root)).toBe(`${before}${RUN_BLOCK}`);
  });

  it("FR-NODE-340 AC-1: a second run leaves the file byte-identical, and a dry run writes nothing", async () => {
    const root = await repository("dist/\n");
    await init(root, true);
    expect(await gitignoreOf(root)).toBe("dist/\n");
    await init(root);
    const once = await gitignoreOf(root);

    await init(root);

    expect(await gitignoreOf(root)).toBe(once);
  });

  it("FR-NODE-340 AC-1: CRLF stays CRLF", async () => {
    const root = await repository("dist/\r\n");
    await init(root);
    expect(await gitignoreOf(root)).toBe(`dist/\n${STATUS_BLOCK}${RUN_BLOCK}`.replace(/\n/g, "\r\n"));
  });
});

describe("FR-NODE-340 AC-2 — a path a .gitignore rule already decides gets no entry", () => {
  it.each([
    ["the journal named", "kiwi/waves.jsonl\n", ["kiwi/orchestrator/"]],
    ["the run state named", "kiwi/orchestrator/\n", ["kiwi/waves.jsonl"]],
    ["a pattern on the journal", "*.jsonl\n", ["kiwi/orchestrator/"]],
    ["the whole kiwi directory", "kiwi/\n", []]
  ])("FR-NODE-340 AC-2: with %s, only the undecided paths are added", async (_name, existing, added) => {
    const root = await repository(existing);

    await init(root);

    const text = await gitignoreOf(root);
    const cacheDecided = existing === "kiwi/\n";
    const expected = `${existing}${cacheDecided ? "" : STATUS_BLOCK}${added.length > 0 ? `${RUN_STATE_MARKER}\n${added.join("\n")}\n` : ""}`;
    expect(text).toBe(expected);
  });

  it("FR-NODE-340 AC-2: a negation that re-includes the journal is respected and named", async () => {
    const existing = "kiwi/*\n!kiwi/waves.jsonl\n";
    const root = await repository(existing);

    const output = await init(root);

    expect(await gitignoreOf(root)).toBe(existing);
    expect((output.warnings ?? []).join("\n")).toMatch(/!kiwi\/waves\.jsonl/);
  });

  // git answers "no rule" for a directory asked with its trailing slash when a negation decides it.
  it("FR-NODE-340 AC-2: a negation that re-includes the run-state directory is respected and named", async () => {
    const existing = "kiwi/*\n!kiwi/orchestrator/\n";
    const root = await repository(existing);
    await mkdir(path.join(root, "kiwi", "orchestrator", "run-a"), { recursive: true });
    await writeFile(path.join(root, "kiwi", "orchestrator", "run-a", "resume-card.json"), "{}", "utf8");

    const output = await init(root);

    expect(await gitignoreOf(root)).toBe(existing);
    expect((output.warnings ?? []).join("\n")).toMatch(/!kiwi\/orchestrator\/ in \.gitignore re-includes kiwi\/orchestrator\//);
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toContain("kiwi/orchestrator/run-a/resume-card.json");
  });

  it("FR-NODE-340 AC-2: a private negation of the run-state directory is named too, and only the journal is added", async () => {
    const root = await repository("dist/\n");
    await writeFile(path.join(root, ".git", "info", "exclude"), "!kiwi/orchestrator/\n", "utf8");
    await mkdir(path.join(root, "kiwi", "orchestrator"), { recursive: true });
    await writeFile(path.join(root, "kiwi", "orchestrator", "state.json"), "{}", "utf8");

    const output = await init(root);

    expect(await gitignoreOf(root)).toBe(`dist/\n${STATUS_BLOCK}${RUN_STATE_MARKER}\nkiwi/waves.jsonl\n`);
    expect((output.warnings ?? []).join("\n")).toMatch(/!kiwi\/orchestrator\/ in \.git[\\/]info[\\/]exclude re-includes kiwi\/orchestrator\//);
  });

  // A bare `*` meets the slash form too, so asking that form first hid the negation below it.
  it("FR-NODE-340 AC-2: a negation under a bare * in a nested .gitignore is named for the existing directory", async () => {
    const root = await repository("dist/\n");
    await mkdir(path.join(root, "kiwi", "orchestrator"), { recursive: true });
    await writeFile(path.join(root, "kiwi", ".gitignore"), "*\n!.gitignore\n!orchestrator/\n!*.json\n", "utf8");
    await writeFile(path.join(root, "kiwi", "orchestrator", "issues.json"), "{}", "utf8");

    const output = await init(root);

    expect((output.warnings ?? []).join("\n")).toMatch(/!orchestrator\/ in kiwi[\\/]\.gitignore re-includes kiwi\/orchestrator\//);
    expect(await gitignoreOf(root)).not.toContain("kiwi/orchestrator/");
  });

  it("FR-NODE-340 AC-2: before the directory exists, a rule the slash form misses is still read by the bare name", async () => {
    const existing = "kiwi/*\n!kiwi/orchestrator/\n";
    const root = await repository(existing);

    await init(root);

    expect(await gitignoreOf(root)).toBe(existing);
  });

  it("FR-NODE-340 AC-2: a directory-only rule decides the run state before the directory exists", async () => {
    const existing = "kiwi/orchestrator/\nkiwi/waves.jsonl\n";
    const root = await repository(existing);

    await init(root);

    expect(await gitignoreOf(root)).toBe(`${existing}${STATUS_BLOCK}`);
  });
});

describe("FR-NODE-340 AC-3 — tracked run state is warned about, never untracked", () => {
  it.each([
    ["kiwi/waves.jsonl", "git rm --cached kiwi/waves.jsonl"],
    ["kiwi/orchestrator/run-a/resume-card.json", "git rm --cached -r kiwi/orchestrator/"]
  ])("FR-NODE-340 AC-3: a tracked %s draws the git rm --cached hint and stays in the index", async (file, command) => {
    const root = await repository();
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), "{}\n", "utf8");
    git(root, "add", file);

    const output = await init(root);

    expect((output.warnings ?? []).join("\n")).toContain(command);
    expect(git(root, "ls-files", "--", file)).toBe(file);
  });
});

describe("FR-NODE-340 AC-4 — remove takes back the block and nothing else", () => {
  it("FR-NODE-340 AC-4: both blocks go, and a project's own entry stays", async () => {
    const before = "dist/\nkiwi/waves.jsonl\n";
    const root = await repository(before);
    await init(root);
    const home = await mkdtemp(path.join(tmpdir(), "speckiwi-runstate-home-"));

    const result = await removeProject(await resolveProjectRoot(root, root), { apply: true, globalHomeDir: home, globalCodexHome: path.join(home, ".codex") });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await gitignoreOf(root)).toBe(before);
  });

  it.each([
    ["the cache block", `dist/\n${STATUS_BLOCK}kiwi/.status.json\n`, "dist/\nkiwi/.status.json\n"],
    ["the run-state block", `dist/\n${RUN_BLOCK}kiwi/waves.jsonl\nkiwi/orchestrator/\n`, "dist/\nkiwi/waves.jsonl\nkiwi/orchestrator/\n"]
  ])("FR-NODE-340 AC-4: the project's own copy of an entry written right after %s stays", async (_name, before, after) => {
    const root = await repository(before);
    const home = await mkdtemp(path.join(tmpdir(), "speckiwi-runstate-home-"));

    const result = await removeProject(await resolveProjectRoot(root, root), { apply: true, globalHomeDir: home, globalCodexHome: path.join(home, ".codex") });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await gitignoreOf(root)).toBe(after);
  });

  it("FR-NODE-340 AC-4: a .gitignore that held only the two blocks is removed", async () => {
    const root = await repository();
    await init(root);
    const home = await mkdtemp(path.join(tmpdir(), "speckiwi-runstate-home-"));

    await removeProject(await resolveProjectRoot(root, root), { apply: true, globalHomeDir: home, globalCodexHome: path.join(home, ".codex") });

    expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
  });
});

describe("FR-NODE-340 AC-5 — run-ledger says init ignores the run state", () => {
  const trees = [
    "skills/claude/_shared/kiwi/run-ledger.md",
    "skills/codex/_shared/kiwi/run-ledger.md",
    "skills/etc/_shared/kiwi/run-ledger.md",
    ".agents/skills/_shared/kiwi/run-ledger.md"
  ];
  it.each(trees)("FR-NODE-340 AC-5: %s states where the ignore comes from and how a tracked journal is let go", async (relative) => {
    const text = (await readFile(path.join(process.cwd(), relative), "utf8")).replace(/\r\n/g, "\n");
    const line = text.split("\n").find((entry) => entry.includes("`CP-07`") && entry.includes("waves.jsonl")) ?? "";
    expect(line, relative).toMatch(/`speckiwi init`.*`\.gitignore`/);
    expect(line, relative).toContain("`git rm --cached kiwi/waves.jsonl`");
    expect(line, relative).not.toMatch(/정책상 추적되지 않으므로/);
  });
});
