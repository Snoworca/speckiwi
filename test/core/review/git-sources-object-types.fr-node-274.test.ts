import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type * as RootFacts from "../../../src/core/root-facts.js";

// FR-NODE-274 AC-11 — the workspace source checks the recorded objects with one `git cat-file
// --batch-check` and takes "missing" only from git's own answer; a time-out or a fatal exit is no answer.

const probe = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: null as null | { code: number | null; stdout: string; stderr: string; failure?: "timeout" | "unavailable" }
}));

vi.mock("../../../src/core/root-facts.js", async (importOriginal) => {
  const real = await importOriginal<typeof RootFacts>();
  return {
    ...real,
    git: async (root: string, args: readonly string[], ...rest: unknown[]) => {
      probe.calls.push([...args]);
      if (probe.answer !== null && args.includes("cat-file")) return probe.answer;
      return (real.git as (...all: unknown[]) => ReturnType<typeof real.git>)(root, args, ...rest);
    }
  };
});

import { workspaceReviewRoundSources } from "../../../src/core/review/git-sources.js";

vi.setConfig({ testTimeout: 60_000 });

const made: string[] = [];

afterEach(() => {
  probe.calls = [];
  probe.answer = null;
});

afterAll(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function repository(): Promise<{ root: string; tree: string; commit: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "sk-objtypes-"));
  made.push(root);
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  await writeFile(path.join(root, "a.ts"), "export const a = 1;\n");
  git(root, "add", "a.ts");
  git(root, "commit", "-q", "-m", "one");
  return { root, tree: git(root, "rev-parse", "HEAD^{tree}"), commit: git(root, "rev-parse", "HEAD") };
}

const MISSING = "0123456789abcdef0123456789abcdef01234567";

describe("FR-NODE-274 AC-11 — workspace object types", () => {
  it("FR-NODE-274 AC-11: names each object's type, and missing for an absent one, from one git call", async () => {
    const repo = await repository();
    const answer = await workspaceReviewRoundSources(repo.root).objectTypes([repo.tree, repo.commit, MISSING]);
    expect(answer).toEqual({ answered: true, types: { [repo.tree]: "tree", [repo.commit]: "commit", [MISSING]: "missing" } });
    expect(probe.calls.filter((args) => args.includes("cat-file"))).toHaveLength(1);
  });

  it("FR-NODE-274 AC-11: a timed-out read is no answer, named as a time-out", async () => {
    const repo = await repository();
    probe.answer = { code: null, stdout: "", stderr: "", failure: "timeout" };
    const answer = await workspaceReviewRoundSources(repo.root).objectTypes([repo.tree]);
    expect(answer.answered).toBe(false);
    if (!answer.answered) expect(answer.reason).toMatch(/timed out/);
  });

  it("FR-NODE-274 AC-11: a git that could not start is no answer, named as such", async () => {
    const repo = await repository();
    probe.answer = { code: null, stdout: "", stderr: "", failure: "unavailable" };
    const answer = await workspaceReviewRoundSources(repo.root).objectTypes([repo.tree]);
    expect(answer.answered).toBe(false);
    if (!answer.answered) {
      expect(answer.reason).toMatch(/could not be started/);
      expect(answer.reason).not.toMatch(/exited/);
    }
  });

  it("FR-NODE-274 AC-11: a fatal exit is no answer, naming the exit code and git's first stderr line", async () => {
    const repo = await repository();
    probe.answer = { code: 128, stdout: "", stderr: "fatal: packfile .git/objects/pack/p.pack cannot be accessed\nmore\n" };
    const answer = await workspaceReviewRoundSources(repo.root).objectTypes([repo.tree]);
    expect(answer.answered).toBe(false);
    if (!answer.answered) {
      expect(answer.reason).toContain("128");
      expect(answer.reason).toContain("packfile .git/objects/pack/p.pack cannot be accessed");
      expect(answer.reason).not.toContain("more");
    }
  });

  it("FR-NODE-274 AC-11: output that does not answer every object asked is no answer", async () => {
    const repo = await repository();
    probe.answer = { code: 0, stdout: `${repo.tree} tree 40\n`, stderr: "" };
    const answer = await workspaceReviewRoundSources(repo.root).objectTypes([repo.tree, repo.commit]);
    expect(answer.answered).toBe(false);
  });
});
