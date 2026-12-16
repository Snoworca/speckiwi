import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { addVerificationEvidence } from "../../../src/core/mutation/add-evidence.js";
import { diagnoseReferences, repairReferences } from "../../../src/core/mutation/repair-references.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import * as rootFacts from "../../../src/core/root-facts.js";
import type { ProjectRoot } from "../../../src/core/types.js";
import { cleanupFixtures, commitAll, initRepo, rawGit, tempDir } from "../orchestrator/support/git-fixture.js";

// FR-NODE-336 — repair references reads the removals in the history once, so the git processes a
// diagnosis starts do not grow with the number of references git has no record of.

vi.setConfig({ testTimeout: 180_000 });

vi.mock("../../../src/core/root-facts.js", async (original) => ({ ...(await original<typeof rootFacts>()) }));
const realGit = (await vi.importActual<typeof rootFacts>("../../../src/core/root-facts.js")).git;

afterAll(async () => {
  await cleanupFixtures();
});

const ID = "FR-ARCH-001";

function body(name: string): string {
  return Array.from({ length: 20 }, (_, index) => `${name} line ${index}`).join("\n") + "\n";
}

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text, "utf8");
}

async function gitMove(root: string, from: string, to: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, to)), { recursive: true });
  await rawGit(root, "mv", from, to);
}

async function evidence(project: ProjectRoot, type: string, reference: string): Promise<void> {
  const added = await addVerificationEvidence(project, { id: ID, type, reference, covers: "all" });
  expect(added.ok, JSON.stringify(added.error)).toBe(true);
}

/**
 * A repository whose requirement cites files that moved — one with a space, one with Hangul, one by
 * `path:line` in a `;` list next to a removed file, one with a `#` anchor holding a `;` — and a
 * directory that was removed. The references git has no record of are added by each case.
 */
async function movedRepository(): Promise<{ root: string; project: ProjectRoot }> {
  const root = await initRepo("fr-node-336");
  await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
  const files = ["src/old/a1.ts", "src/old/a2.ts", "src/old/a3.test.ts", "docs/my notes.md", "docs/결정/결정.md", "src/gone.ts", "src/olddir/x.ts", "src/olddir/y.ts"];
  for (const file of files) await put(root, file, body(file));
  await commitAll(root, "seed");
  const project = await resolveProjectRoot(root, root);
  await evidence(project, "test", "src/old/a1.ts");
  await evidence(project, "test", "src/old/a3.test.ts#works fine; with semicolon");
  await evidence(project, "file", "docs/my notes.md");
  await evidence(project, "file", "docs/결정/결정.md");
  await evidence(project, "test", "src/old/a2.ts:10; src/gone.ts");
  await evidence(project, "file", "src/olddir");
  await commitAll(root, "evidence");
  await gitMove(root, "src/old/a1.ts", "src/new/a1.ts");
  await gitMove(root, "src/old/a2.ts", "src/new/a2.ts");
  await gitMove(root, "src/old/a3.test.ts", "src/new/a3.test.ts");
  await gitMove(root, "docs/my notes.md", "docs/archive/my notes.md");
  await gitMove(root, "docs/결정/결정.md", "docs/보관/결정.md");
  await rawGit(root, "rm", "-q", "-r", "src/gone.ts", "src/olddir");
  await commitAll(root, "move");
  return { root, project };
}

/** Adds references git never had: prose, a command with its result, and a file never committed. */
async function addUnrecorded(project: ProjectRoot, from: number, to: number): Promise<void> {
  for (let index = from; index < to; index += 1) {
    const kind = index % 3;
    if (kind === 0) await evidence(project, "inspection", `manual review ${index} of the dashboard, results attached`);
    else if (kind === 1) await evidence(project, "test", `\`gradlew test --tests Foo${index}\` 결과: 통과`);
    else await evidence(project, "file", `.codexus/session/s-${index}.json`);
  }
}

interface Trace {
  log: number;
  verify: number;
}

/** Counts the git processes `work` starts, from git's own trace2 event stream. */
async function traced(work: () => Promise<unknown>): Promise<Trace> {
  const file = path.join(await tempDir("fr-node-336-trace"), "events.jsonl");
  const previous = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = file;
  try {
    await work();
  } finally {
    if (previous === undefined) delete process.env.GIT_TRACE2_EVENT;
    else process.env.GIT_TRACE2_EVENT = previous;
  }
  const starts = (await readFile(file, "utf8").catch(() => ""))
    .split("\n")
    .filter((line) => line.includes('"event":"start"'))
    .map((line) => (JSON.parse(line) as { argv: string[] }).argv);
  await rm(file, { force: true });
  return {
    log: starts.filter((argv) => argv.includes("log")).length,
    verify: starts.filter((argv) => argv.includes("rev-parse") && argv.includes("--verify")).length
  };
}

async function diagnose(project: ProjectRoot) {
  const result = await diagnoseReferences(project);
  expect(result.ok, JSON.stringify(result.error)).toBe(true);
  return result.value!;
}

/** The result without `historyIndex`, which says how the history was read rather than what it holds. */
function findings(result: Awaited<ReturnType<typeof diagnose>>): Omit<typeof result, "historyIndex"> {
  const rest: Partial<typeof result> = { ...result };
  delete rest.historyIndex;
  return rest as Omit<typeof result, "historyIndex">;
}

/** True for the calls that read the whole history or the whole HEAD tree at once. */
function readsEverything(args: readonly string[]): boolean {
  return args.includes("ls-tree") || (args.includes("log") && !args.includes("--"));
}

/** Runs `work` while every whole-history read fails the way `failure` says. */
async function withoutIndex<T>(answer: rootFacts.GitAnswer, work: () => Promise<T>): Promise<T> {
  const spy = vi.spyOn(rootFacts, "git").mockImplementation((...args) => (readsEverything(args[1]) ? Promise.resolve(answer) : realGit(...args)));
  try {
    return await work();
  } finally {
    spy.mockRestore();
  }
}

describe("FR-NODE-336 AC-1 — the git processes do not grow with the references git has no record of", () => {
  it("starts as many log and rev-parse --verify processes for 40 such references as for 10", async () => {
    const { project } = await movedRepository();
    await addUnrecorded(project, 0, 10);
    const ten = await traced(() => diagnose(project));
    await addUnrecorded(project, 10, 40);
    const forty = await traced(() => diagnose(project));

    expect(ten.log).toBeGreaterThan(0);
    expect(forty).toEqual(ten);
  });

  it("does the same for apply --moved-files", async () => {
    const { project } = await movedRepository();
    await addUnrecorded(project, 0, 10);
    const run = () => repairReferences(project, { movedFiles: true, date: "2026-12-05" });
    // Apply rewrites the moved paths, so the second count is taken on a fresh copy of the same state.
    const ten = await traced(run);
    const other = await movedRepository();
    await addUnrecorded(other.project, 0, 40);
    const forty = await traced(() => repairReferences(other.project, { movedFiles: true, date: "2026-12-05" }));

    expect(forty).toEqual(ten);
  });

  it("reads the whole history with a longer time limit than one git call gets", async () => {
    const { project } = await movedRepository();
    const limits: Array<number | undefined> = [];
    const spy = vi.spyOn(rootFacts, "git").mockImplementation((...args) => {
      if (readsEverything(args[1])) limits.push(args[4]);
      return realGit(...args);
    });
    try {
      await diagnose(project);
    } finally {
      spy.mockRestore();
    }
    expect(limits).toHaveLength(2);
    for (const limit of limits) expect(limit).toBeGreaterThan(10_000);
  });
});

describe("FR-NODE-336 AC-2, AC-3 — without the index the answers are the same", () => {
  const failures: Array<[string, rootFacts.GitAnswer]> = [
    ["fails", { code: 128, stdout: "", stderr: "fatal" }],
    ["times out or overflows its buffer", { code: null, stdout: "", stderr: "", failure: "timeout" }]
  ];
  it.each(failures)("looks each path up when the whole-history read %s", async (_name, answer) => {
    const { project } = await movedRepository();
    await addUnrecorded(project, 0, 6);

    const indexed = await diagnose(project);
    const perPath = await withoutIndex(answer, () => diagnose(project));

    expect(findings(indexed)).toEqual(findings(perPath));
    // FR-NODE-358 AC-2: only the way the history was read differs.
    expect([indexed.historyIndex, perPath.historyIndex]).toEqual(["used", "fallback"]);
  });

  it("finds the move in a project inside its repository when git is set to print relative paths", async () => {
    const repository = await initRepo("fr-node-336-sub");
    const inner = path.join(repository, "proj");
    await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), inner, { recursive: true });
    await put(inner, "src/old/a1.ts", body("a1"));
    await put(inner, "src/dir/x.ts", body("x"));
    await commitAll(repository, "seed");
    const project = await resolveProjectRoot(inner, inner);
    await evidence(project, "test", "src/old/a1.ts");
    await evidence(project, "file", "src/dir");
    await commitAll(repository, "evidence");
    await gitMove(inner, "src/old/a1.ts", "src/new/a1.ts");
    await rawGit(inner, "rm", "-q", "-r", "src/dir");
    await commitAll(repository, "move");
    await rawGit(repository, "config", "diff.relative", "true");

    const found = await diagnose(project);

    expect(found.moved.map((entry) => [entry.from, entry.to])).toEqual([["src/old/a1.ts", "src/new/a1.ts"]]);
    expect(found.unconfirmed.map((entry) => [entry.path, entry.reason.replace(/^[0-9a-f]{40} /, "<commit> ")])).toEqual([
      ["src/dir", "<commit> removed the file and git records no rename of it"]
    ]);
  });

  it("keeps refusing a file removed on two branches when GIT_LITERAL_PATHSPECS is set", async () => {
    const root = await initRepo("fr-node-336-literal");
    await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
    await put(root, "f.txt", body("f"));
    await commitAll(root, "seed");
    const project = await resolveProjectRoot(root, root);
    await evidence(project, "file", "f.txt");
    await commitAll(root, "evidence");
    await rawGit(root, "checkout", "-q", "-b", "side");
    await gitMove(root, "f.txt", "s/f.txt");
    await commitAll(root, "move on the branch");
    await rawGit(root, "checkout", "-q", "main");
    await gitMove(root, "f.txt", "m/f.txt");
    await commitAll(root, "move on main");
    // The two renames conflict; the merge keeps both files.
    await rawGit(root, "merge", "-q", "--no-edit", "side").catch(() => undefined);
    await rawGit(root, "add", "-A");
    await rawGit(root, "commit", "-q", "--no-edit");
    expect((await rawGit(root, "ls-files")).split("\n")).toEqual(expect.arrayContaining(["m/f.txt", "s/f.txt"]));

    const previous = process.env.GIT_LITERAL_PATHSPECS;
    process.env.GIT_LITERAL_PATHSPECS = "1";
    try {
      const found = await diagnose(project);
      expect(found.moved).toEqual([]);
      expect(found.unconfirmed.map((entry) => entry.reason)).toEqual([expect.stringMatching(/removed on more than one branch/)]);
    } finally {
      if (previous === undefined) delete process.env.GIT_LITERAL_PATHSPECS;
      else process.env.GIT_LITERAL_PATHSPECS = previous;
    }
  });

  it("reads the files a merge commit removed, whatever their names", async () => {
    const root = await initRepo("fr-node-336-merge");
    await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
    const hexName = "0123456789abcdef0123456789abcdef01234567";
    await put(root, hexName, body("hex"));
    await put(root, "other.txt", body("other"));
    await commitAll(root, "seed");
    const project = await resolveProjectRoot(root, root);
    await evidence(project, "file", hexName);
    await evidence(project, "file", "other.txt");
    await commitAll(root, "evidence");
    await rawGit(root, "checkout", "-q", "-b", "side");
    await put(root, "side.txt", "side\n");
    await commitAll(root, "side");
    await rawGit(root, "checkout", "-q", "main");
    await rawGit(root, "merge", "-q", "--no-ff", "--no-commit", "side");
    await rawGit(root, "rm", "-q", hexName, "other.txt");
    await rawGit(root, "commit", "-q", "-m", "merge and remove");

    const found = await diagnose(project);
    const perPath = await withoutIndex({ code: 128, stdout: "", stderr: "fatal" }, () => diagnose(project));

    expect(findings(found)).toEqual(findings(perPath));
    expect(found.unconfirmed.map((entry) => entry.reason)).toEqual([
      expect.stringMatching(/^the merge commit [0-9a-f]{40} removed the file/),
      expect.stringMatching(/^the merge commit [0-9a-f]{40} removed the file/)
    ]);
  });

  it("keeps the moved and unconfirmed lists and their reasons", async () => {
    const { project } = await movedRepository();
    await addUnrecorded(project, 0, 3);

    const found = await diagnose(project);

    expect(found.moved.map((entry) => [entry.from, entry.to]).sort()).toEqual(
      [
        ["docs/my notes.md", "docs/archive/my notes.md"],
        ["docs/결정/결정.md", "docs/보관/결정.md"],
        ["src/old/a1.ts", "src/new/a1.ts"],
        ["src/old/a2.ts", "src/new/a2.ts"],
        ["src/old/a3.test.ts", "src/new/a3.test.ts"]
      ].sort()
    );
    const reasons = new Map(found.unconfirmed.map((entry) => [entry.path, entry.reason]));
    expect(reasons.get("src/gone.ts")).toMatch(/^[0-9a-f]{40} removed the file and git records no rename of it$/);
    expect(reasons.get("src/olddir")).toMatch(/^[0-9a-f]{40} removed the file and git records no rename of it$/);
    expect(reasons.get(".codexus/session/s-2.json")).toBe("git has no record of a file at this path");
  });
});
