import { execFileSync } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../../src/core/bootstrap/init-project.js";
import { diagnoseHealth, type DoctorCheck } from "../../../src/core/health/doctor.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-332 — the tracked-cache warning (FR-NODE-314 AC-4) reached only init and upgrade, so a
// project that merged a tracked kiwi/.status.json and ran only mutations never saw it; doctor is where
// a project reads what is wrong with it.

const ENTRY = "kiwi/.status.json";

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A fixture workspace that is a git top level, with the cache file present and tracked when asked. */
async function workspace(options: { git: boolean; tracked: boolean }): Promise<string> {
  const root = await realpath(await copyFixtureWorkspace("valid-basic"));
  await mkdir(path.join(root, "kiwi"), { recursive: true });
  await writeFile(path.join(root, ENTRY), "{}\n", "utf8");
  if (options.git) git(root, "init", "-q");
  if (options.tracked) git(root, "add", "-f", ENTRY);
  return root;
}

async function cacheCheck(root: string): Promise<DoctorCheck | undefined> {
  const report = await diagnoseHealth(await parseWorkspace({ root }));
  return report.checks.find((entry) => /status cache/i.test(entry.topic));
}

describe("FR-NODE-332 AC-1 — doctor warns when git tracks the cache", () => {
  // @req FR-NODE-332 AC-1
  it("FR-NODE-332 AC-1: a tracked cache gives a warn check with the init warning and the git rm --cached remedy", async () => {
    const root = await workspace({ git: true, tracked: true });
    const check = await cacheCheck(root);
    expect(check, "diagnoseHealth must include a status-cache check").toBeDefined();
    expect(check?.state).toBe("warn");
    expect(check?.remediation).toContain(`git rm --cached ${ENTRY}`);
    expect(check?.remediation).toMatch(/\.gitignore/);

    const init = await initProject(await resolveProjectRoot(root, root), { installSkills: false, registerMcp: false, dryRun: true });
    expect(init.ok, JSON.stringify(init.error)).toBe(true);
    const initWarning = (init.value?.warnings ?? []).find((warning) => warning.includes("is tracked by git"));
    expect(initWarning).toBeDefined();
    expect(check?.message).toBe(initWarning);
  });
});

describe("FR-NODE-332 AC-2 — no warning when the cache is not tracked or git cannot answer", () => {
  // @req FR-NODE-332 AC-2
  it("FR-NODE-332 AC-2: an untracked cache, a directory outside git and a git that cannot run all give ok", async () => {
    const untracked = await cacheCheck(await workspace({ git: true, tracked: false }));
    const outside = await cacheCheck(await workspace({ git: false, tracked: false }));
    const noGitRoot = await workspace({ git: true, tracked: true });
    const saved = process.env.PATH;
    let noGit: DoctorCheck | undefined;
    process.env.PATH = "";
    try {
      noGit = await cacheCheck(noGitRoot);
    } finally {
      process.env.PATH = saved;
    }
    for (const [name, check] of [["untracked", untracked], ["outside", outside], ["no git", noGit]] as const) {
      expect(check, name).toBeDefined();
      expect(check?.state, name).toBe("ok");
      expect(check?.message, name).not.toContain("is tracked by git");
    }
  });
});

describe("FR-NODE-332 AC-3 — one shared check, and doctor writes nothing", () => {
  // @req FR-NODE-332 AC-3
  it("FR-NODE-332 AC-3: doctor leaves the index and .gitignore as they were", async () => {
    const root = await workspace({ git: true, tracked: true });
    await writeFile(path.join(root, ".gitignore"), "dist/\r\n", "utf8");
    await cacheCheck(root);
    expect(git(root, "ls-files", "--", ENTRY)).toBe(ENTRY);
    expect(await readFile(path.join(root, ".gitignore"), "utf8")).toBe("dist/\r\n");
  });

  // @req FR-NODE-332 AC-3
  it("FR-NODE-332 AC-3: doctor asks the shared function and runs no git ls-files of its own", async () => {
    const doctor = await readFile(path.join("src", "core", "health", "doctor.ts"), "utf8");
    const shared = await readFile(path.join("src", "core", "bootstrap", "status-cache-gitignore.ts"), "utf8");
    expect(doctor).toContain("trackedStatusCacheWarning");
    expect(doctor).not.toContain("ls-files");
    expect(shared).toMatch(/export async function trackedStatusCacheWarning/);
    expect(shared.match(/"ls-files"/g)).toHaveLength(1);
  });
});
