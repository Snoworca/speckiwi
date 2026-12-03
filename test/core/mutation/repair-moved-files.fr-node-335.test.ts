import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { main } from "../../../src/cli/index.js";
import { computeSemanticSha } from "../../../src/core/mutation/records.js";
import { getDiagnosticDefinition } from "../../../src/core/diagnostic-registry.js";
import { addVerificationEvidence } from "../../../src/core/mutation/add-evidence.js";
import { addTraceLink } from "../../../src/core/mutation/add-trace.js";
import { setAcceptanceCriteriaChecked } from "../../../src/core/mutation/check-ac.js";
import { diagnoseReferences, repairReferences } from "../../../src/core/mutation/repair-references.js";
import { updateStatus } from "../../../src/core/mutation/update-status.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { checkLinks } from "../../../src/core/query/links.js";
import * as rootFacts from "../../../src/core/root-facts.js";
import { collectMissingEvidenceReferences } from "../../../src/core/workflow/release-readiness.js";
import type { ProjectRoot, RequirementRecord } from "../../../src/core/types.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";
import { cleanupFixtures, commitAll, initRepo, rawGit, tempDir } from "../orchestrator/support/git-fixture.js";

// FR-NODE-335 — a path left stale by a file move is corrected when git confirms the move, at any
// Status, and reported with a reason when it does not.

// Every case seeds a real repository, which takes seconds on Windows.
vi.setConfig({ testTimeout: 90_000 });

vi.mock("../../../src/core/root-facts.js", async (original) => ({ ...(await original<typeof rootFacts>()) }));
const realGit = (await vi.importActual<typeof rootFacts>("../../../src/core/root-facts.js")).git;

afterAll(async () => {
  await cleanupFixtures();
});

const ID = "FR-ARCH-001";
const SPEC = "docs/spec/10.product-architecture.srs.md";

/** Content long enough for git to measure a similarity, and different for every name. */
function body(name: string, changed = 0): string {
  return Array.from({ length: 20 }, (_, index) => (index < changed ? `${name} rewritten line ${index}` : `${name} line ${index}`)).join("\n") + "\n";
}

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text, "utf8");
}

async function gitMove(root: string, from: string, to: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, to)), { recursive: true });
  await rawGit(root, "mv", from, to);
}

interface Seed {
  files: Record<string, string>;
  traces?: string[];
  evidence?: string[];
  verified?: boolean;
}

/** A committed repository whose requirement refers to files that exist; the case then moves them. */
async function seeded(seed: Seed, repository?: string): Promise<{ root: string; project: ProjectRoot }> {
  const root = repository ?? (await initRepo("fr-node-335"));
  await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
  for (const [file, text] of Object.entries(seed.files)) await put(root, file, text);
  const project = await resolveProjectRoot(root, root);
  for (const reference of seed.traces ?? []) expect((await addTraceLink(project, { id: ID, type: "Code", reference, relation: "implemented_by" })).ok).toBe(true);
  for (const reference of seed.evidence ?? []) expect((await addVerificationEvidence(project, { id: ID, type: "test", reference, covers: "all" })).ok).toBe(true);
  if (seed.verified) {
    expect((await setAcceptanceCriteriaChecked(project, { id: ID, acIds: ["all"], checked: true })).ok).toBe(true);
    const promoted = await updateStatus(project, { id: ID, status: "verified" });
    expect(promoted.ok, JSON.stringify(promoted.error)).toBe(true);
  }
  await commitAll(root, "seed");
  return { root, project };
}

async function record(project: ProjectRoot): Promise<RequirementRecord> {
  return (await parseWorkspace(project)).records.find((entry) => entry.id === ID)!;
}

async function codeReferences(project: ProjectRoot): Promise<string[]> {
  return (await record(project)).traceLinks.filter((row) => row.type === "Code").map((row) => row.reference);
}

async function diagnose(project: ProjectRoot) {
  const result = await diagnoseReferences(project);
  expect(result.ok, JSON.stringify(result.error)).toBe(true);
  return result.value!;
}

async function apply(project: ProjectRoot) {
  const result = await repairReferences(project, { movedFiles: true, date: "2026-12-04" });
  expect(result.ok, JSON.stringify(result.error)).toBe(true);
  return result.value!;
}

const GONE = "FR-ARCH-002";

/** Adds a discarded requirement and, to the fixture requirement, a Trace Link row to it. */
async function addDiscardedRow(root: string): Promise<void> {
  const file = path.join(root, SPEC);
  const spec = await readFile(file, "utf8");
  const start = spec.indexOf(`### ${ID} `);
  const end = spec.indexOf("\n## ", start);
  const block = spec.slice(start, end);
  const gone = block.replaceAll(ID, GONE).replace("| Status | planned |", "| Status | discarded |");
  await writeFile(file, `${spec.slice(0, start)}${block.replace("| Code |", `| Requirement | ${GONE} | extends | - |\n| Code |`)}\n${gone}${spec.slice(end)}`, "utf8");
}

const OLD = "src/old/Foo.ts";
const NEW = "src/new/Foo.ts";

const CONFIRMED: Array<{ name: string; to: string; move: (root: string) => Promise<void>; steps: number; commit?: "staged" }> = [
  {
    name: "a committed move",
    to: NEW,
    steps: 1,
    move: async (root) => {
      await gitMove(root, OLD, NEW);
      await commitAll(root, "move");
    }
  },
  { name: "a staged move", to: NEW, steps: 1, commit: "staged", move: (root) => gitMove(root, OLD, NEW) },
  {
    name: "a move that also changed the content",
    to: NEW,
    steps: 1,
    move: async (root) => {
      await gitMove(root, OLD, NEW);
      await put(root, NEW, body("Foo", 4));
      await commitAll(root, "move and edit");
    }
  },
  {
    name: "a rename that left the content identical",
    to: "src/new/Bar.ts",
    steps: 1,
    move: async (root) => {
      await gitMove(root, OLD, "src/new/Bar.ts");
      await commitAll(root, "rename");
    }
  },
  {
    name: "a move followed by another, the second one staged",
    to: "src/third/Foo.ts",
    steps: 2,
    move: async (root) => {
      await gitMove(root, OLD, NEW);
      await commitAll(root, "first move");
      await gitMove(root, NEW, "src/third/Foo.ts");
    }
  },
  {
    name: "a move merged from a branch",
    to: NEW,
    steps: 1,
    move: async (root) => {
      await rawGit(root, "checkout", "-q", "-b", "side");
      await gitMove(root, OLD, NEW);
      await commitAll(root, "move on the branch");
      await rawGit(root, "checkout", "-q", "main");
      await put(root, "other.txt", "other\n");
      await commitAll(root, "main moves on");
      await rawGit(root, "merge", "-q", "--no-edit", "side");
    }
  }
];

/** Leaves the current branch for a new one, runs `work` there, and merges it back with a merge commit. */
async function onMergedBranch(root: string, work: () => Promise<void>): Promise<void> {
  await rawGit(root, "checkout", "-q", "-b", "feature");
  await work();
  await rawGit(root, "checkout", "-q", "main");
  await rawGit(root, "merge", "-q", "--no-ff", "--no-edit", "feature");
}

describe("FR-NODE-335 AC-1, AC-2 — a move git confirms is reported and repaired", () => {
  it.each(CONFIRMED)("$name", async ({ to, move, steps, commit }) => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await move(root);
    const before = await readFile(path.join(root, SPEC));

    const found = await diagnose(project);

    expect(found.unconfirmed).toEqual([]);
    expect(found.moved).toHaveLength(1);
    const line = (await readFile(path.join(root, SPEC), "utf8")).split(/\r?\n/).findIndex((text) => text.includes(OLD)) + 1;
    expect(found.moved[0]).toMatchObject({ requirementId: ID, status: "planned", filePath: SPEC, line, table: "Trace Links", from: OLD, to });
    expect(found.moved[0]!.moves).toHaveLength(steps);
    const last = found.moved[0]!.moves.at(-1)!;
    expect(last.to).toBe(to);
    if (commit) expect(last.commit).toBe(commit);
    else if (steps === 1) expect(last.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(last.similarity).toBeGreaterThanOrEqual(50);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);

    expect((await apply(project)).repaired).toEqual([ID]);
    expect(await codeReferences(project)).toEqual([to]);
    expect((await diagnose(project)).moved).toEqual([]);
  });

  it("finds the move of a file that only a merged branch ever had", async () => {
    const { root, project } = await seeded({ files: {}, traces: [OLD] });
    await onMergedBranch(root, async () => {
      await put(root, OLD, body("Foo"));
      await commitAll(root, "add on the branch");
      await gitMove(root, OLD, NEW);
      await commitAll(root, "move on the branch");
    });
    await apply(project);
    expect(await codeReferences(project)).toEqual([NEW]);
  });

  it("follows the last file that had the path, not an earlier one that moved elsewhere", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Earlier") }, traces: [OLD] });
    await gitMove(root, OLD, "lib/Foo.ts");
    await commitAll(root, "the earlier file moves");
    await onMergedBranch(root, async () => {
      await put(root, OLD, body("Foo"));
      await commitAll(root, "another file takes the path");
      await gitMove(root, OLD, NEW);
      await commitAll(root, "and moves");
    });
    await apply(project);
    expect(await codeReferences(project)).toEqual([NEW]);
  });

  it("works when the project is a directory inside its repository", async () => {
    const repository = await initRepo("fr-node-335-sub");
    const inner = path.join(repository, "하위 폴더", "app");
    await mkdir(inner, { recursive: true });
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] }, inner);
    await gitMove(root, OLD, NEW);
    await commitAll(root, "move");
    await apply(project);
    expect(await codeReferences(project)).toEqual([NEW]);
  });
});

const UNCONFIRMED: Array<{ name: string; reason: RegExp; move: (root: string) => Promise<void> }> = [
  {
    name: "a deleted file",
    reason: /removed the file and git records no rename/,
    move: async (root) => {
      await rawGit(root, "rm", "-q", OLD);
      await commitAll(root, "delete");
    }
  },
  {
    name: "a move that was not staged",
    reason: /git add/,
    move: async (root) => {
      await mkdir(path.join(root, "src/new"), { recursive: true });
      await rename(path.join(root, OLD), path.join(root, NEW));
    }
  },
  {
    name: "a file git paired with another one, its name and content both changed",
    reason: /changed both the file name and the content/,
    move: async (root) => {
      await rawGit(root, "rm", "-q", OLD);
      await put(root, "src/new/Other.ts", body("Foo", 5));
      await commitAll(root, "delete one test and write another");
    }
  },
  {
    name: "a move made in the merge commit itself",
    reason: /merge commit/,
    move: async (root) => {
      await rawGit(root, "checkout", "-q", "-b", "side");
      await put(root, "side.txt", "side\n");
      await commitAll(root, "side");
      await rawGit(root, "checkout", "-q", "main");
      await put(root, "other.txt", "other\n");
      await commitAll(root, "main moves on");
      await rawGit(root, "merge", "-q", "--no-commit", "--no-ff", "side");
      await gitMove(root, OLD, NEW);
      await commitAll(root, "merge with a move");
    }
  },
  {
    name: "one of two identical files of the same name moved together",
    reason: /several files with the same content/,
    move: async (root) => {
      await gitMove(root, "src/twin/Foo.ts", "src/b/Foo.ts");
      await gitMove(root, OLD, "src/c/Foo.ts");
      await commitAll(root, "move both");
    }
  },
  {
    name: "one of two copies moved together and edited alike",
    reason: /several files with the same content/,
    move: async (root) => {
      await gitMove(root, "src/twin/Foo.ts", "src/b/Foo.ts");
      await gitMove(root, OLD, "src/c/Foo.ts");
      await put(root, "src/b/Foo.ts", body("Foo", 2));
      await put(root, "src/c/Foo.ts", body("Foo", 2));
      await commitAll(root, "move and edit both");
    }
  },
  {
    name: "one of two copies, the other of which was deleted",
    reason: /several files with the same content/,
    move: async (root) => {
      await rawGit(root, "rm", "-q", "src/twin/Foo.ts");
      await gitMove(root, OLD, NEW);
      await commitAll(root, "delete one and move the other");
    }
  },
  {
    name: "a move committed with a new copy of the same file",
    reason: /several files with the same content/,
    move: async (root) => {
      await gitMove(root, OLD, NEW);
      await put(root, "src/extra/Foo.ts", body("Foo"));
      await commitAll(root, "move and copy");
    }
  },
  {
    name: "a path removed on two branches",
    reason: /more than one branch/,
    move: async (root) => {
      await rawGit(root, "checkout", "-q", "-b", "side");
      await gitMove(root, OLD, "src/side/Foo.ts");
      await commitAll(root, "move on the branch");
      await rawGit(root, "checkout", "-q", "main");
      await gitMove(root, OLD, NEW);
      await commitAll(root, "move on main");
      await rawGit(root, "merge", "-q", "-s", "ours", "--no-edit", "side");
    }
  },
  {
    name: "a file that was deleted after the move, with another one in its place",
    reason: /may be another file/,
    move: async (root) => {
      await gitMove(root, OLD, NEW);
      await commitAll(root, "move");
      await rawGit(root, "rm", "-q", NEW);
      await commitAll(root, "delete");
      await put(root, NEW, body("Unrelated"));
      await commitAll(root, "write another file there");
    }
  },
  {
    name: "a move whose new file was then deleted",
    reason: /^the file moved to src\/new\/Foo\.ts, and then .*no rename/,
    move: async (root) => {
      await gitMove(root, OLD, NEW);
      await commitAll(root, "move");
      await rawGit(root, "rm", "-q", NEW);
      await commitAll(root, "delete");
    }
  }
];

describe("FR-NODE-335 AC-3 — a move git does not confirm is left as it is and explained", () => {
  it.each(UNCONFIRMED)("$name", async ({ reason, move }) => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo"), "src/twin/Foo.ts": body("Foo") }, traces: [OLD] });
    await move(root);
    const before = await readFile(path.join(root, SPEC));

    const found = await diagnose(project);
    expect(found.moved).toEqual([]);
    expect(found.unconfirmed).toHaveLength(1);
    expect(found.unconfirmed[0]).toMatchObject({ requirementId: ID, status: "planned", filePath: SPEC, table: "Trace Links", path: OLD });
    expect(found.unconfirmed[0]!.reason).toMatch(reason);

    const applied = await apply(project);
    expect(applied.repaired).toEqual([]);
    expect(applied.unconfirmed).toEqual(found.unconfirmed);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("leaves a reference alone while its old path still names a file", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD], evidence: [OLD] });
    await gitMove(root, OLD, NEW);
    await commitAll(root, "move");
    // Another file now sits at the old path, untracked.
    await put(root, OLD, body("Unrelated"));
    const found = await diagnose(project);
    expect(found.moved).toEqual([]);
    expect(found.unconfirmed).toEqual([]);
  });

  it("leaves the evidence of a discarded requirement, which no check reports", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, evidence: [OLD] });
    const file = path.join(root, SPEC);
    await writeFile(file, (await readFile(file, "utf8")).replace("| Status | planned |", "| Status | discarded |"), "utf8");
    await gitMove(root, OLD, NEW);
    const found = await diagnose(project);
    expect(found.moved).toEqual([]);
    expect(found.unconfirmed).toEqual([]);
  });

  it("says so when the project is not in a git repository", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    const project = await resolveProjectRoot(root, root);
    expect((await addTraceLink(project, { id: ID, type: "Code", reference: OLD, relation: "implemented_by" })).ok).toBe(true);
    expect((await diagnose(project)).unconfirmed[0]?.reason).toMatch(/not in a git repository/);
  });

  it.each([
    ["of the missing path", "HEAD"],
    ["after the move", "..HEAD"]
  ])("confirms nothing when git cannot read the history %s", async (_name, range) => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await gitMove(root, OLD, NEW);
    await commitAll(root, "move");
    const spy = vi.spyOn(rootFacts, "git").mockImplementation((...args) =>
      args[1].includes("log") && args[1].some((argument) => (range === "HEAD" ? argument === range : argument.endsWith(range)))
        ? Promise.resolve({ code: null, stdout: "", stderr: "", failure: "timeout" })
        : realGit(...args)
    );
    try {
      const found = await diagnose(project);
      expect(found.moved).toEqual([]);
      expect(found.unconfirmed[0]?.reason).toMatch(/could not read the history/);
    } finally {
      spy.mockRestore();
    }
  });

  it("says so when the move is older than a shallow clone", async () => {
    const { root } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await gitMove(root, OLD, NEW);
    await commitAll(root, "move");
    await put(root, "later.txt", "later\n");
    await commitAll(root, "later");
    const clone = path.join(await tempDir("fr-node-335-shallow"), "clone");
    await rawGit(root, "clone", "-q", "--depth", "1", pathToFileURL(root).href, clone);
    const found = await diagnose(await resolveProjectRoot(clone, clone));
    expect(found.moved).toEqual([]);
    expect(found.unconfirmed[0]?.reason).toMatch(/shallow/);
  });
});

describe("FR-NODE-335 — git is read before the SRS mutation lock is taken", () => {
  it("leaves the lock free while the moves are looked up", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await gitMove(root, OLD, NEW);
    const held: boolean[] = [];
    const spy = vi.spyOn(rootFacts, "git").mockImplementation((...args) => {
      held.push(existsSync(path.join(root, "kiwi", ".srs.lock")));
      return realGit(...args);
    });
    try {
      expect((await apply(project)).repaired).toEqual([ID]);
    } finally {
      spy.mockRestore();
    }
    expect(held.length).toBeGreaterThan(0);
    expect(held).not.toContain(true);
  });
});

describe("FR-NODE-335 AC-4 — only the path text changes", () => {
  const KOREAN = "src/old/결정.test.ts";
  const KOREAN_NEW = "src/new/결정.test.ts";

  it("keeps line designations, anchors, backticks, the other references and the spacing of the row", async () => {
    const { root, project } = await seeded({
      files: { [OLD]: body("Foo"), [KOREAN]: body("결정"), "src/kept.ts": body("kept") },
      traces: [`${OLD}:12-14; src/kept.ts; \`${OLD}\``],
      evidence: [`${KOREAN}#first; ${OLD} title; \`${OLD}:3,5-7\``, `[${OLD}](${OLD})`, `\`${OLD}#one; two\``]
    });
    // A hand-written row: wider spacing, and the same path in Notes, which is not a reference.
    const specPath = path.join(root, SPEC);
    await writeFile(
      specPath,
      (await readFile(specPath, "utf8")).replace(/(\| Code \|) (src\/old.*?) \| implemented_by \| - \|/, (_row, type: string, reference: string) => `${type}   ${reference}  | implemented_by | see ${OLD} |`),
      "utf8"
    );
    await gitMove(root, OLD, NEW);
    await gitMove(root, KOREAN, KOREAN_NEW);
    await commitAll(root, "move");
    const before = (await readFile(specPath, "utf8")).split("\n");

    await apply(project);

    const after = (await readFile(specPath, "utf8")).split("\n");
    const changed = after.filter((line) => !before.includes(line));
    const evidence = after.filter((line) => line.startsWith("| VE-"));
    expect(changed).toContain(`| Code |   ${NEW}:12-14; src/kept.ts; \`${NEW}\`  | implemented_by | see ${OLD} |`);
    expect(evidence.some((line) => line.includes(`| ${KOREAN_NEW}#first; ${OLD} title; \`${NEW}:3,5-7\` |`)), evidence.join("\n")).toBe(true);
    expect(evidence.some((line) => line.includes(`| [${OLD}](${NEW}) |`)), evidence.join("\n")).toBe(true);
    expect(evidence.some((line) => line.includes(`| \`${NEW}#one; two\` |`)), evidence.join("\n")).toBe(true);
    // Four rewritten rows and one Change Notes row.
    expect(changed).toHaveLength(5);
    expect(after).toHaveLength(before.length + 1);
  });
});

describe("FR-NODE-335 AC-3, AC-6 — a new path the cell could not be read back with is left", () => {
  it.each([
    ["a link target with parentheses", (file: string) => `[page](${file})`, "src/(main)/Foo.ts"],
    ["a path with a space after an anchor", (file: string) => `src/kept.ts#case one; ${file}`, "src/new folder/Foo.ts"]
  ])("%s", async (_name, reference, to) => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo"), "src/kept.ts": body("kept") }, evidence: [reference(OLD)] });
    await gitMove(root, OLD, to);
    const before = await readFile(path.join(root, SPEC));
    const found = await apply(project);
    expect(found.repaired).toEqual([]);
    expect(found.moved).toEqual([]);
    expect(found.unconfirmed).toHaveLength(1);
    expect(found.unconfirmed[0]?.reason).toContain(`the file moved to ${to}`);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("takes the same path where the cell can be read back", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, evidence: [OLD] });
    await gitMove(root, OLD, "src/(main)/Foo.ts");
    await apply(project);
    expect((await record(project)).verificationEvidence.map((row) => row.reference)).toEqual(["src/(main)/Foo.ts"]);
    expect((await diagnose(project)).unconfirmed).toEqual([]);
  });
});

describe("FR-NODE-335 AC-5, AC-6 — a verified requirement keeps its meaning, and the reports end", () => {
  it("repairs both tables, records one Change Notes row, and passes the verified transition again", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD], evidence: [OLD], verified: true });
    await gitMove(root, OLD, NEW);
    const commit = await commitAll(root, "move");
    const before = await record(project);
    const workspace = async () => parseWorkspace(project);
    expect((await checkLinks(await workspace())).broken.filter((entry) => entry.code === "SRS-W074")).toHaveLength(1);
    expect(collectMissingEvidenceReferences(await workspace())).toHaveLength(1);

    const applied = await apply(project);

    expect(applied.repaired).toEqual([ID]);
    expect(applied.verifiedRepaired).toEqual([ID]);
    const after = await record(project);
    expect(after.status).toBe("verified");
    expect(after.metadata).toEqual(before.metadata);
    expect(after.acceptanceCriteria).toEqual(before.acceptanceCriteria);
    expect(computeSemanticSha(after)).toBe(computeSemanticSha(before));
    expect(after.changeNotes.slice(before.changeNotes.length)).toMatchObject([
      { date: "2026-12-04", change: `File moved: ${OLD} -> ${NEW} (${commit.slice(0, 10)})`, reason: "references repaired; not re-verified" }
    ]);
    expect((await checkLinks(await workspace())).broken.filter((entry) => entry.code === "SRS-W074")).toEqual([]);
    expect(collectMissingEvidenceReferences(await workspace())).toEqual([]);
    expect((await updateStatus(project, { id: ID, status: "implemented" })).ok).toBe(true);
    expect((await updateStatus(project, { id: ID, status: "verified", dryRun: true })).ok).toBe(true);
  });

  it("writes one Change Notes row when the same run removes a Trace Link row", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await addDiscardedRow(root);
    await gitMove(root, OLD, NEW);

    const result = await repairReferences(project, { movedFiles: true, dropTracesTo: [GONE] });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const notes = (await record(project)).changeNotes.filter((note) => note.reason.includes("not re-verified"));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.change).toContain(`Trace Link removed: extends ${GONE}`);
    expect(notes[0]!.change).toContain(`File moved: ${OLD} -> ${NEW} (staged)`);
  });

  it("leaves moved paths alone when only the removal of Trace Link rows was asked for", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await addDiscardedRow(root);
    await gitMove(root, OLD, NEW);
    const result = await repairReferences(project, { dropTracesTo: [GONE] });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await codeReferences(project)).toEqual([OLD]);
  });
});

describe("FR-NODE-335 AC-4 — the command line takes --moved-files", () => {
  it("repairs the moved path and exits 0", async () => {
    const { root, project } = await seeded({ files: { [OLD]: body("Foo") }, traces: [OLD] });
    await gitMove(root, OLD, NEW);
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    expect(await main(["--root", root, "repair", "references", "apply", "--moved-files", "--json"], streams)).toBe(0);
    expect(await codeReferences(project)).toEqual([NEW]);
  });
});

describe("FR-NODE-335 AC-7 — SRS-W074 names the repair", () => {
  it("gives the command", () => {
    expect(getDiagnosticDefinition("SRS-W074")?.remediation).toContain("`speckiwi repair references apply --moved-files`");
  });
});
