import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject, loadBundledHookRunner, renderGitPreCommitHook } from "../../../src/core/bootstrap/init-project.js";
import { removeProject } from "../../../src/core/bootstrap/remove-project.js";
import { upgradeProject } from "../../../src/core/bootstrap/upgrade-project.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";

// @req FR-NODE-338 — init and upgrade replace the pre-commit hook and the runner stub that older
// releases installed, but only when the file is byte-identical to what that release wrote.

/** The hook every release before 5.11.1 rendered (d165542), kept as the bytes on a consumer's disk. */
const LEGACY_HOOK = '#!/bin/sh\n# speckiwi managed pre-commit hook — delegates to the docs/.kiwi runner.\nnode "${CLAUDE_PROJECT_DIR:-.}/docs/.kiwi/hooks/pre-commit.mjs" "$@"\n';
/** The runner a package without its bundled runners wrote in their place (before 2.7.2, FR-NODE-183). */
const RUNNER_STUB = "#!/usr/bin/env node\nprocess.exit(0);\n";
const crlf = (text: string): string => text.split("\n").join("\r\n");

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-refresh-"));
  await mkdir(path.join(root, ".git", "hooks"), { recursive: true });
  return root;
}

async function init(root: string, dryRun = false) {
  const result = await initProject(await resolveProjectRoot(root), { installSkills: false, registerMcp: false, dryRun });
  if (!result.ok || result.value === undefined) throw new Error(result.error?.message ?? "init failed");
  return result.value;
}

async function upgrade(root: string, apply: boolean) {
  const result = await upgradeProject(await resolveProjectRoot(root), { apply, installSkills: false, registerMcp: false });
  if (!result.ok || result.value === undefined) throw new Error(result.error?.message ?? "upgrade failed");
  return result.value;
}

const hookOf = (root: string): string => path.join(root, ".git", "hooks", "pre-commit");
const runnerOf = (root: string, name: string): string => path.join(root, "docs", ".kiwi", "hooks", name);

describe("FR-NODE-338 AC-1 — the hook an older release rendered is replaced; any other is kept", () => {
  it.each([
    ["LF", LEGACY_HOOK],
    ["CRLF", crlf(LEGACY_HOOK)]
  ])("FR-NODE-338 AC-1: a byte-identical older hook (%s) becomes the current render and is reported updated", async (_endings, legacy) => {
    const root = await project();
    await writeFile(hookOf(root), legacy, "utf8");

    const output = await init(root);

    expect(await readFile(hookOf(root), "utf8")).toBe(renderGitPreCommitHook());
    expect(output.updated).toContain(hookOf(root));
    expect(output.skipped).not.toContain(hookOf(root));
  });

  it("FR-NODE-338 AC-1: an older hook with a line added is left byte-identical and a warning says why", async () => {
    const root = await project();
    const edited = `${LEGACY_HOOK}npm run lint\n`;
    await writeFile(hookOf(root), edited, "utf8");

    const output = await init(root);

    expect(await readFile(hookOf(root), "utf8")).toBe(edited);
    expect(output.updated).not.toContain(hookOf(root));
    const warning = (output.warnings ?? []).find((entry) => entry.includes("pre-commit") && /left unchanged/.test(entry));
    expect(warning, JSON.stringify(output.warnings)).toBeDefined();
    expect(warning).toMatch(/worktree/);
  });

  it("FR-NODE-338 AC-1: the current render is skipped without a warning", async () => {
    const root = await project();
    await writeFile(hookOf(root), renderGitPreCommitHook(), "utf8");

    const output = await init(root);

    expect(output.skipped).toContain(hookOf(root));
    expect((output.warnings ?? []).filter((entry) => entry.includes("pre-commit"))).toEqual([]);
  });

  it("FR-NODE-338 AC-1: a dry run reports the replacement and writes nothing", async () => {
    const root = await project();
    await writeFile(hookOf(root), LEGACY_HOOK, "utf8");

    const output = await init(root, true);

    expect(output.updated).toContain(hookOf(root));
    expect(await readFile(hookOf(root), "utf8")).toBe(LEGACY_HOOK);
  });

  it.skipIf(process.platform === "win32")("FR-NODE-338 AC-1: the created and the replaced hook are executable, so git runs them", async () => {
    const created = await project();
    await init(created);
    const replaced = await project();
    await writeFile(hookOf(replaced), LEGACY_HOOK, { encoding: "utf8", mode: 0o644 });
    await init(replaced);

    for (const root of [created, replaced]) expect((await stat(hookOf(root))).mode & 0o111, root).not.toBe(0);
  });
});

describe("FR-NODE-338 AC-2 — the runner stub is replaced by the bundled runner; any other runner is kept", () => {
  it.each([
    ["pre-commit.mjs", "LF", RUNNER_STUB],
    ["trace.mjs", "LF", RUNNER_STUB],
    ["pre-commit.mjs", "CRLF", crlf(RUNNER_STUB)]
  ])("FR-NODE-338 AC-2: a %s stub (%s) becomes the bundled runner and is reported updated", async (name, _endings, stub) => {
    const root = await project();
    await mkdir(path.dirname(runnerOf(root, name)), { recursive: true });
    await writeFile(runnerOf(root, name), stub, "utf8");

    const output = await init(root);

    expect(await readFile(runnerOf(root, name), "utf8")).toBe(await loadBundledHookRunner(name));
    expect(output.updated).toContain(runnerOf(root, name));
  });

  it("FR-NODE-338 AC-2: a runner that is not the stub is left byte-identical", async () => {
    const root = await project();
    const own = "#!/usr/bin/env node\n// our own gate\nprocess.exit(0);\n";
    await mkdir(path.dirname(runnerOf(root, "pre-commit.mjs")), { recursive: true });
    await writeFile(runnerOf(root, "pre-commit.mjs"), own, "utf8");

    const output = await init(root);

    expect(await readFile(runnerOf(root, "pre-commit.mjs"), "utf8")).toBe(own);
    expect(output.skipped).toContain(runnerOf(root, "pre-commit.mjs"));
  });
});

describe("FR-NODE-338 AC-4 — upgrade reports each hook as it stands after the run", () => {
  it("FR-NODE-338 AC-4: created, updated and unchanged hooks are told apart, in a plan and an apply alike", async () => {
    for (const apply of [false, true]) {
      const root = await project();
      await init(root);
      await rm(path.join(root, ".claude", "settings.json"));
      await writeFile(hookOf(root), LEGACY_HOOK, "utf8");

      const output = await upgrade(root, apply);

      const after = Object.fromEntries(output.hooks.map((entry) => [entry.filePath, entry.after]));
      expect(after, `apply=${apply}`).toEqual({ ".git/hooks/pre-commit": "updated", ".claude/settings.json": "created", ".codex/hooks.json": "unchanged" });
      expect(output.hooks.find((entry) => entry.filePath === ".claude/settings.json")!.state).toBe("absent");
      expect(await readFile(hookOf(root), "utf8")).toBe(apply ? renderGitPreCommitHook() : LEGACY_HOOK);
    }
  });

  it("FR-NODE-338 AC-4: the boundaries say a missing hook is installed and that .git/hooks is shared by every worktree", async () => {
    const root = await project();
    await init(root);

    const output = await upgrade(root, false);

    const line = output.boundaries.find((entry) => /hook/i.test(entry));
    expect(line).toMatch(/missing|does not exist|absent/i);
    expect(line).toMatch(/every worktree/i);
  });
});

describe("FR-NODE-338 AC-5 — remove takes back the hook an older release rendered", () => {
  it("FR-NODE-338 AC-5: a byte-identical older hook is removed", async () => {
    const root = await project();
    const home = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-refresh-home-"));
    await init(root);
    await writeFile(hookOf(root), LEGACY_HOOK, "utf8");

    const result = await removeProject(await resolveProjectRoot(root), { apply: true, globalHomeDir: home, globalCodexHome: path.join(home, ".codex") });

    expect(result.ok, result.error?.message).toBe(true);
    expect(result.value!.removed).toContain(hookOf(root));
    await expect(stat(hookOf(root))).rejects.toThrow();
  });
});
