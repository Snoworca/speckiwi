import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { addTraceLink } from "../../../src/core/mutation/add-trace.js";
import { diagnoseReferences, repairReferences } from "../../../src/core/mutation/repair-references.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import * as rootFacts from "../../../src/core/root-facts.js";
import type { ProjectRoot } from "../../../src/core/types.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";
import { cleanupFixtures, commitAll, initRepo, rawGit } from "../orchestrator/support/git-fixture.js";

// FR-NODE-358 — a git time-out while reading a path's history is marked, counted and reported apart
// from a history git cannot read, and the per-path walk gets the time of a whole-history read.

vi.setConfig({ testTimeout: 90_000 });

vi.mock("../../../src/core/root-facts.js", async (original) => ({ ...(await original<typeof rootFacts>()) }));
const realGit = (await vi.importActual<typeof rootFacts>("../../../src/core/root-facts.js")).git;

afterAll(async () => {
  await cleanupFixtures();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const ID = "FR-ARCH-001";
const SPEC = "docs/spec/10.product-architecture.srs.md";
const GONE = "src/gone/Feature.ts";
const ALSO_GONE = "src/gone/Other.ts";
const TIMEOUT = { code: null, stdout: "", stderr: "", failure: "timeout" } as const;

function body(name: string): string {
  return Array.from({ length: 20 }, (_, index) => `${name} line ${index}`).join("\n") + "\n";
}

/** A repository whose requirement traces two files that a later commit deletes. */
async function twoDeleted(): Promise<{ root: string; project: ProjectRoot }> {
  const root = await initRepo("fr-node-358");
  await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
  for (const file of [GONE, ALSO_GONE]) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), body(file), "utf8");
  }
  const project = await resolveProjectRoot(root, root);
  for (const reference of [GONE, ALSO_GONE]) expect((await addTraceLink(project, { id: ID, type: "Code", reference, relation: "implemented_by" })).ok).toBe(true);
  await commitAll(root, "seed");
  await rawGit(root, "rm", "-q", GONE, ALSO_GONE);
  await commitAll(root, "delete");
  return { root, project };
}

type GitArgs = Parameters<typeof rootFacts.git>;

/** A whole-history read: the HEAD tree, or the removal listing of every path. */
const isIndexRead = (args: readonly string[]): boolean => args.includes("ls-tree") || (args.includes("log") && args.includes("-z"));
/** A per-path history walk: `git log` of one path. */
const isPathWalk = (args: readonly string[]): boolean => args.includes("log") && !args.includes("-z") && args.some((argument) => argument.startsWith(":(top,literal)"));

/** Answers the reads `stub` picks with its answer and every other read with git; records each per-path walk. */
function stubGit(stub: (args: readonly string[]) => rootFacts.GitAnswer | undefined): GitArgs[] {
  const walks: GitArgs[] = [];
  vi.spyOn(rootFacts, "git").mockImplementation((...call) => {
    if (isPathWalk(call[1])) walks.push(call);
    const answer = stub(call[1]);
    return answer ? Promise.resolve(answer) : realGit(...call);
  });
  return walks;
}

async function diagnose(project: ProjectRoot) {
  const result = await diagnoseReferences(project);
  expect(result.ok, JSON.stringify(result.error)).toBe(true);
  return result.value!;
}

describe("FR-NODE-358 AC-1 — a timed-out history walk is marked and counted", () => {
  it("keeps the path unconfirmed with timedOut and a reason that asks for a rerun", async () => {
    const { project } = await twoDeleted();
    stubGit((args) => (isIndexRead(args) || isPathWalk(args) ? TIMEOUT : undefined));

    const found = await diagnose(project);

    expect(found.deletedTraces).toEqual([]);
    expect(found.unconfirmed.map((entry) => entry.path).sort()).toEqual([ALSO_GONE, GONE].sort());
    for (const entry of found.unconfirmed) {
      expect(entry.timedOut).toBe(true);
      expect(entry.reason).toMatch(/^git could not read the history of the path/);
      expect(entry.reason).toMatch(/ran out of time/);
      expect(entry.reason).toMatch(/again/);
    }
    expect(found.historyTimedOut).toBe(2);
  });

  it("does not mark a history git refused to read, and counts 0", async () => {
    const { project } = await twoDeleted();
    stubGit((args) => (isIndexRead(args) || isPathWalk(args) ? { code: 128, stdout: "", stderr: "fatal: bad object" } : undefined));

    const found = await diagnose(project);

    expect(found.unconfirmed.map((entry) => entry.reason)).toEqual(["git could not read the history of the path", "git could not read the history of the path"]);
    expect(found.unconfirmed.every((entry) => !("timedOut" in entry))).toBe(true);
    expect(found.historyTimedOut).toBe(0);
  });

  it("counts 0 and lists the deletions when git answers in time", async () => {
    const { project } = await twoDeleted();
    const found = await diagnose(project);
    expect(found.deletedTraces.map((entry) => entry.path).sort()).toEqual([ALSO_GONE, GONE].sort());
    expect(found.historyTimedOut).toBe(0);
  });

  it("gives the count from apply --moved-files too", async () => {
    const { project } = await twoDeleted();
    stubGit((args) => (isIndexRead(args) || isPathWalk(args) ? TIMEOUT : undefined));
    const result = await repairReferences(project, { movedFiles: true, date: "2026-12-16" });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value!.historyTimedOut).toBe(2);
    expect(result.value!.unconfirmed.every((entry) => entry.timedOut === true)).toBe(true);
  });
});

describe("FR-NODE-358 AC-1 — any git read of a path's history that runs out of time is a time-out, never an answer", () => {
  const OLD = "src/a/X.ts";
  const NEW = "src/b/X.ts";

  /** X moved away, another file was committed at its old path and then removed from the working tree only. */
  async function reusedPath(): Promise<{ root: string; project: ProjectRoot }> {
    const root = await initRepo("fr-node-358-reused");
    await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
    await mkdir(path.join(root, "src", "a"), { recursive: true });
    await writeFile(path.join(root, OLD), body("X"), "utf8");
    const project = await resolveProjectRoot(root, root);
    expect((await addTraceLink(project, { id: ID, type: "Code", reference: OLD, relation: "implemented_by" })).ok).toBe(true);
    await commitAll(root, "seed");
    await mkdir(path.join(root, "src", "b"), { recursive: true });
    await rawGit(root, "mv", OLD, NEW);
    await commitAll(root, "move");
    await writeFile(path.join(root, OLD), body("Another"), "utf8");
    await commitAll(root, "another file at the old path");
    await rm(path.join(root, OLD));
    return { root, project };
  }

  it("does not read a timed-out HEAD lookup as a file missing from HEAD, and writes nothing", async () => {
    const { root, project } = await reusedPath();
    const before = await readFile(path.join(root, SPEC));
    stubGit((args) => (isIndexRead(args) || args.includes("--verify") ? TIMEOUT : undefined));

    const found = await diagnose(project);
    expect(found.moved).toEqual([]);
    expect(found.unconfirmed).toEqual([expect.objectContaining({ path: OLD, timedOut: true })]);

    const applied = await repairReferences(project, { movedFiles: true, date: "2026-12-16" });
    expect(applied.ok, JSON.stringify(applied.error)).toBe(true);
    expect(applied.value!.repaired).toEqual([]);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("does not read a failed HEAD lookup as a file missing from HEAD either", async () => {
    const { root, project } = await reusedPath();
    const before = await readFile(path.join(root, SPEC));
    stubGit((args) => (isIndexRead(args) ? TIMEOUT : args.includes("--verify") ? { code: 128, stdout: "", stderr: "fatal" } : undefined));

    const applied = await repairReferences(project, { movedFiles: true, date: "2026-12-16" });
    expect(applied.ok, JSON.stringify(applied.error)).toBe(true);
    expect(applied.value!.moved).toEqual([]);
    expect(applied.value!.unconfirmed).toEqual([expect.objectContaining({ path: OLD, reason: "git could not read the history of the path" })]);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it.each([["diff-tree"], ["rev-list"]])("marks a timed-out %s of the removing commit", async (command) => {
    const { project } = await twoDeleted();
    stubGit((args) => (args.includes(command) ? TIMEOUT : undefined));
    const found = await diagnose(project);
    expect(found.deletedTraces).toEqual([]);
    expect(found.unconfirmed.every((entry) => entry.timedOut === true)).toBe(true);
    expect(found.historyTimedOut).toBe(2);
  });
});

describe("FR-NODE-358 AC-2 — the result says whether the whole-history index answered", () => {
  it("reports used when the index was read", async () => {
    const { project } = await twoDeleted();
    expect((await diagnose(project)).historyIndex).toBe("used");
  });

  it("reports fallback when a whole-history read failed", async () => {
    const { project } = await twoDeleted();
    stubGit((args) => (args.includes("ls-tree") ? TIMEOUT : undefined));
    const found = await diagnose(project);
    expect(found.historyIndex).toBe("fallback");
    expect(found.deletedTraces.map((entry) => entry.path).sort()).toEqual([ALSO_GONE, GONE].sort());
  });

  it("reports not-read when no path needed the history", async () => {
    const root = await initRepo("fr-node-358-clean");
    await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
    await commitAll(root, "seed");
    expect((await diagnose(await resolveProjectRoot(root, root))).historyIndex).toBe("not-read");
  });

  it("reports not-read when the project is not in a git repository", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    const project = await resolveProjectRoot(root, root);
    expect((await addTraceLink(project, { id: ID, type: "Code", reference: GONE, relation: "implemented_by" })).ok).toBe(true);
    const found = await diagnose(project);
    expect(found.unconfirmed.map((entry) => entry.path)).toEqual([GONE]);
    expect(found.historyIndex).toBe("not-read");
    expect(found.historyTimedOut).toBe(0);
  });
});

describe("FR-NODE-358 AC-3 — the per-path walk gets the whole-history time limit and stops after a time-out", () => {
  it("gives each walk the limit the whole-history reads get", async () => {
    const { project } = await twoDeleted();
    const indexLimits: number[] = [];
    const walkLimits: number[] = [];
    vi.spyOn(rootFacts, "git").mockImplementation((...call) => {
      if (isPathWalk(call[1])) walkLimits.push(call[4] ?? 0);
      if (!isIndexRead(call[1])) return realGit(...call);
      indexLimits.push(call[4] ?? 0);
      return Promise.resolve(TIMEOUT);
    });
    const found = await diagnose(project);
    expect(found.deletedTraces).toHaveLength(2);
    expect(walkLimits.length).toBeGreaterThan(0);
    expect(indexLimits[0]).toBeGreaterThan(10_000);
    for (const limit of walkLimits) expect(limit).toBe(indexLimits[0]);
  });

  it("starts no further walk once one timed out", async () => {
    const { project } = await twoDeleted();
    const walks = stubGit((args) => (isIndexRead(args) || isPathWalk(args) ? TIMEOUT : undefined));
    const found = await diagnose(project);
    expect(walks).toHaveLength(1);
    expect(found.historyTimedOut).toBe(2);
  });
});

describe("FR-NODE-358 AC-4 — a named deleted path whose walk timed out refuses with the rerun reason", () => {
  it("names the time-out in the refusal and writes nothing", async () => {
    const { root, project } = await twoDeleted();
    const before = await readFile(path.join(root, SPEC));
    stubGit((args) => (isIndexRead(args) || isPathWalk(args) ? TIMEOUT : undefined));

    const result = await repairReferences(project, { dropTracesToDeleted: [GONE], date: "2026-12-16" });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain(`${GONE}: git could not read the history of the path`);
    expect(result.error?.message).toMatch(/ran out of time/);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });
});
