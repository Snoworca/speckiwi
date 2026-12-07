import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type * as RootFacts from "../../../src/core/root-facts.js";

/** Every git command run through the shared helper, counted. */
const calls = vi.hoisted(() => ({ count: 0 }));

vi.mock("../../../src/core/root-facts.js", async (importOriginal) => {
  const actual = await importOriginal<typeof RootFacts>();
  return {
    ...actual,
    git: (...args: Parameters<typeof actual.git>) => {
      calls.count += 1;
      return actual.git(...args);
    }
  };
});

import { referenceOrigins } from "../../../src/core/mutation/reference-origin.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// FR-NODE-348 AC-3 — verification round 1 measured three git processes per ambiguous line: 400 lines
// took six minutes. The sides are now listed once, so the count of git commands does not follow the
// count of lines.

vi.setConfig({ testTimeout: 120_000 });

const SCOPE = "docs/spec/10.product-architecture.srs.md";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, stdio: "ignore", env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined } as NodeJS.ProcessEnv });
}

describe("FR-NODE-348 AC-3 — the cost does not grow per line", () => {
  // @req FR-NODE-348 AC-3
  it("runs as many git commands for forty lines as for two", async () => {
    const rootPath = await copyFixtureWorkspace("duplicate-id");
    const file = path.join(rootPath, SCOPE);
    const original = await readFile(file, "utf8");
    await writeFile(file, `${original.trimEnd()}\n\nrefs: FR-ARCH-001 alpha side\n`, "utf8");
    git(rootPath, "init", "-q", "-b", "main");
    git(rootPath, "add", "-A");
    git(rootPath, "commit", "-q", "-m", "base");
    git(rootPath, "checkout", "-q", "-b", "a");
    await writeFile(file, `${(await readFile(file, "utf8")).trimEnd()}\nline a: FR-ARCH-001\n`, "utf8");
    git(rootPath, "commit", "-q", "-am", "a");
    git(rootPath, "checkout", "-q", "main");
    git(rootPath, "checkout", "-q", "-b", "b");
    await writeFile(file, `line b: FR-ARCH-001\n${await readFile(file, "utf8")}`, "utf8");
    git(rootPath, "commit", "-q", "-am", "b");
    git(rootPath, "checkout", "-q", "main");
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const lines = (await readFile(file, "utf8")).split(/\r?\n/);
    const at = (prefix: string) => ({ filePath: SCOPE, line: lines.findIndex((text) => text.startsWith(prefix)) + 1 });
    // The headings stand in for the two occurrences; the line written on each branch is what gets placed.
    const keep = at("line a:");
    const rename = at("line b:");
    const target = at("refs:");

    calls.count = 0;
    await referenceOrigins(rootPath, keep, rename, Array.from({ length: 2 }, () => target));
    const two = calls.count;
    calls.count = 0;
    await referenceOrigins(rootPath, keep, rename, Array.from({ length: 40 }, () => target));
    expect(calls.count).toBe(two);
    expect(two).toBeLessThan(20);
  });
});
