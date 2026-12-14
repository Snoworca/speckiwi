import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import { main } from "../../../src/cli/index.js";
import { getDiagnosticDefinition } from "../../../src/core/diagnostic-registry.js";
import { addTraceLink } from "../../../src/core/mutation/add-trace.js";
import { addVerificationEvidence } from "../../../src/core/mutation/add-evidence.js";
import { setAcceptanceCriteriaChecked } from "../../../src/core/mutation/check-ac.js";
import { computeSemanticSha } from "../../../src/core/mutation/records.js";
import { diagnoseReferences, repairReferences } from "../../../src/core/mutation/repair-references.js";
import { updateStatus } from "../../../src/core/mutation/update-status.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { checkLinks } from "../../../src/core/query/links.js";
import type { ProjectRoot, RequirementRecord } from "../../../src/core/types.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";
import { cleanupFixtures, commitAll, initRepo, rawGit } from "../orchestrator/support/git-fixture.js";

// FR-NODE-354 — a Trace Links path whose file git records as deleted is removed by a repair, for the
// paths the caller names, at any Status; any other named path refuses the whole run.

vi.setConfig({ testTimeout: 90_000 });

afterAll(async () => {
  await cleanupFixtures();
});

const ID = "FR-ARCH-001";
const SPEC = "docs/spec/10.product-architecture.srs.md";
const GONE = "src/gone/Feature.ts";
const KEPT = "src/kept.ts";

function body(name: string): string {
  return Array.from({ length: 20 }, (_, index) => `${name} line ${index}`).join("\n") + "\n";
}

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text, "utf8");
}

interface Seed {
  files: Record<string, string>;
  traces?: Array<{ reference: string; type?: string }>;
  evidence?: string[];
  verified?: boolean;
}

async function seeded(seed: Seed): Promise<{ root: string; project: ProjectRoot }> {
  const root = await initRepo("fr-node-354");
  await cp(path.resolve("test", "fixtures", "workspaces", "valid-basic"), root, { recursive: true });
  for (const [file, text] of Object.entries(seed.files)) await put(root, file, text);
  const project = await resolveProjectRoot(root, root);
  for (const { reference, type = "Code" } of seed.traces ?? []) expect((await addTraceLink(project, { id: ID, type, reference, relation: "implemented_by" })).ok).toBe(true);
  for (const reference of seed.evidence ?? []) expect((await addVerificationEvidence(project, { id: ID, type: "test", reference, covers: "all" })).ok).toBe(true);
  if (seed.verified) {
    expect((await setAcceptanceCriteriaChecked(project, { id: ID, acIds: ["all"], checked: true })).ok).toBe(true);
    const promoted = await updateStatus(project, { id: ID, status: "verified" });
    expect(promoted.ok, JSON.stringify(promoted.error)).toBe(true);
  }
  await commitAll(root, "seed");
  return { root, project };
}

async function deleteCommitted(root: string, file: string, message = "delete"): Promise<string> {
  await rawGit(root, "rm", "-q", file);
  return commitAll(root, message);
}

async function record(project: ProjectRoot): Promise<RequirementRecord> {
  return (await parseWorkspace(project)).records.find((entry) => entry.id === ID)!;
}

async function pathTraces(project: ProjectRoot): Promise<string[]> {
  return (await record(project)).traceLinks.filter((row) => row.type !== "Requirement").map((row) => `${row.type} ${row.reference}`);
}

async function w074(project: ProjectRoot): Promise<string[]> {
  return (await checkLinks(await parseWorkspace(project))).broken.filter((entry) => entry.code === "SRS-W074").map((entry) => entry.reason);
}

async function lineOf(root: string, text: string): Promise<number> {
  return (await readFile(path.join(root, SPEC), "utf8")).split(/\r?\n/).findIndex((line) => line.includes(text)) + 1;
}

describe("FR-NODE-354 AC-1 — diagnose lists the deleted Trace Links paths beside the unconfirmed ones", () => {
  it("names the row, the deleting commit and the files the same commit added, and writes nothing", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), [KEPT]: body("kept") }, traces: [{ reference: GONE }, { reference: KEPT, type: "Test" }] });
    await put(root, "src/shared/common.ts", body("Common"));
    const commit = await deleteCommitted(root, GONE);
    const line = await lineOf(root, `| Code | ${GONE} |`);
    const before = await readFile(path.join(root, SPEC));

    const result = await diagnoseReferences(project);

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value!.deletedTraces).toEqual([
      { requirementId: ID, status: "planned", filePath: SPEC, line, type: "Code", relation: "implemented_by", path: GONE, commit, moves: [], added: ["src/shared/common.ts"] }
    ]);
    expect(result.value!.unconfirmed.map((entry) => entry.path)).toEqual([GONE]);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("shows at most five of the files the deleting commit added", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    for (let index = 0; index < 7; index += 1) await put(root, `src/new/File${index}.ts`, body(`File${index}`));
    await deleteCommitted(root, GONE);
    expect((await diagnoseReferences(project)).value!.deletedTraces[0]!.added).toHaveLength(5);
  });

  it("follows a move and then the deletion of the moved file", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    await mkdir(path.join(root, "src/moved"), { recursive: true });
    await rawGit(root, "mv", GONE, "src/moved/Feature.ts");
    const moved = await commitAll(root, "move");
    const deleted = await deleteCommitted(root, "src/moved/Feature.ts");
    const [finding] = (await diagnoseReferences(project)).value!.deletedTraces;
    expect(finding).toMatchObject({ path: GONE, commit: deleted });
    expect(finding!.moves).toMatchObject([{ from: GONE, to: "src/moved/Feature.ts", commit: moved }]);
  });

  it("lists no deleted path for Verification Evidence", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, evidence: [GONE] });
    await deleteCommitted(root, GONE);
    const found = (await diagnoseReferences(project)).value!;
    expect(found.deletedTraces).toEqual([]);
    expect(found.unconfirmed.map((entry) => entry.table)).toEqual(["Verification Evidence"]);
  });
});

const NOT_DELETED: Array<{ name: string; reason: RegExp; remove: (root: string) => Promise<void> }> = [
  { name: "a removal only in the working tree", reason: /git add|staged/, remove: async (root) => rename(path.join(root, GONE), path.join(root, "outside.ts")) },
  { name: "a removal only staged", reason: /staged/, remove: async (root) => rawGit(root, "rm", "-q", GONE).then(() => undefined) },
  {
    name: "a removal by a merge commit",
    reason: /merge commit/,
    remove: async (root) => {
      await rawGit(root, "checkout", "-q", "-b", "side");
      await put(root, "side.txt", "side\n");
      await commitAll(root, "side");
      await rawGit(root, "checkout", "-q", "main");
      await put(root, "other.txt", "other\n");
      await commitAll(root, "main moves on");
      await rawGit(root, "merge", "-q", "--no-commit", "--no-ff", "side");
      await rawGit(root, "rm", "-q", GONE);
      await commitAll(root, "merge with a removal");
    }
  },
  {
    name: "a removal on two branches",
    reason: /more than one branch/,
    remove: async (root) => {
      await rawGit(root, "checkout", "-q", "-b", "side");
      await deleteCommitted(root, GONE, "delete on the branch");
      await rawGit(root, "checkout", "-q", "main");
      await deleteCommitted(root, GONE, "delete on main");
      await rawGit(root, "merge", "-q", "-s", "ours", "--no-edit", "side");
    }
  },
  {
    name: "a rename that changed both the name and the content",
    reason: /changed both the file name and the content/,
    remove: async (root) => {
      await rawGit(root, "rm", "-q", GONE);
      await put(root, "src/other/Renamed.ts", body("Feature").replace("line 0", "rewritten 0").replace("line 1", "rewritten 1"));
      await commitAll(root, "rename and rewrite");
    }
  }
];

describe("FR-NODE-354 AC-2, AC-4 — a path that is not a confirmed deletion refuses the whole run", () => {
  it.each(NOT_DELETED)("$name", async ({ reason, remove }) => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    await remove(root);
    expect((await diagnoseReferences(project)).value!.deletedTraces).toEqual([]);
    const before = await readFile(path.join(root, SPEC));

    const result = await repairReferences(project, { dropTracesToDeleted: [GONE] });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain(GONE);
    expect(result.error?.message).toMatch(reason);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it.each([
    ["alone", false],
    ["with --moved-files", true]
  ])("refuses a moved path and points to --moved-files, %s", async (_name, movedFiles) => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    await mkdir(path.join(root, "src/moved"), { recursive: true });
    await rawGit(root, "mv", GONE, "src/moved/Feature.ts");
    await commitAll(root, "move");
    const before = await readFile(path.join(root, SPEC));
    const result = await repairReferences(project, { movedFiles, dropTracesToDeleted: [GONE] });
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain(`${GONE}: the file moved to src/moved/Feature.ts`);
    expect(result.error?.message).toContain("--moved-files");
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("leaves a moved path out of the report when only deleted paths are removed", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), "src/old/Foo.ts": body("Foo") }, traces: [{ reference: GONE }, { reference: "src/old/Foo.ts" }] });
    await deleteCommitted(root, GONE);
    await mkdir(path.join(root, "src/new"), { recursive: true });
    await rawGit(root, "mv", "src/old/Foo.ts", "src/new/Foo.ts");
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE] })).value!.unconfirmed).toEqual([]);
  });

  it("refuses a path git has no record of, as a typing mistake would be", async () => {
    const { root, project } = await seeded({ files: {}, traces: [{ reference: GONE }] });
    const before = await readFile(path.join(root, SPEC));
    const result = await repairReferences(project, { dropTracesToDeleted: [GONE] });
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toMatch(/no record/);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("refuses a deleted directory named by a trace whose files moved elsewhere", async () => {
    // A directory name with a dot, so the trace check reads it as a path.
    const { root, project } = await seeded({ files: { "src/gone.pkg/a.ts": body("A"), "src/gone.pkg/b.ts": body("B") }, traces: [{ reference: "src/gone.pkg" }] });
    await mkdir(path.join(root, "lib"), { recursive: true });
    await rawGit(root, "mv", "src/gone.pkg/a.ts", "lib/a.ts");
    await rawGit(root, "mv", "src/gone.pkg/b.ts", "lib/b.ts");
    await commitAll(root, "move the files out");
    // git can leave the emptied directory behind.
    if (existsSync(path.join(root, "src/gone.pkg"))) await rmdir(path.join(root, "src/gone.pkg"));
    const found = (await diagnoseReferences(project)).value!;
    expect(found.unconfirmed.map((entry) => entry.path)).toEqual(["src/gone.pkg"]);
    expect(found.deletedTraces).toEqual([]);
    expect((await repairReferences(project, { dropTracesToDeleted: ["src/gone.pkg"] })).error?.code).toBe("USAGE");
  });

  it("refuses a deleted path no Trace Links row names, and writes nothing for the paths that are fine", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), "src/other.ts": body("Other") }, traces: [{ reference: GONE }], evidence: ["src/other.ts"] });
    await rawGit(root, "rm", "-q", "src/other.ts");
    await deleteCommitted(root, GONE);
    const before = await readFile(path.join(root, SPEC));
    const result = await repairReferences(project, { dropTracesToDeleted: [GONE, "src/other.ts"] });
    expect(result.error?.code).toBe("USAGE");
    expect(result.error?.message).toContain("src/other.ts: no Trace Links row names it");
    expect(result.error?.message).not.toContain(`${GONE}:`);
    expect((await readFile(path.join(root, SPEC))).equals(before)).toBe(true);
  });

  it("leaves deleted paths alone when only moved files are repaired", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    await deleteCommitted(root, GONE);
    const result = await repairReferences(project, { movedFiles: true });
    expect(result.value!.repaired).toEqual([]);
    expect(await pathTraces(project)).toEqual([`Code ${GONE}`]);
  });

  it("leaves moved paths alone when only deleted paths are removed", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), "src/old/Foo.ts": body("Foo") }, traces: [{ reference: GONE }, { reference: "src/old/Foo.ts" }] });
    await deleteCommitted(root, GONE);
    await mkdir(path.join(root, "src/new"), { recursive: true });
    await rawGit(root, "mv", "src/old/Foo.ts", "src/new/Foo.ts");
    const result = await repairReferences(project, { dropTracesToDeleted: [GONE] });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value!.moved).toEqual([]);
    expect(await pathTraces(project)).toEqual(["Code src/old/Foo.ts"]);
  });

  it("removes only the named deleted path when two were deleted", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), "src/also/Gone.ts": body("Also") }, traces: [{ reference: GONE }, { reference: "src/also/Gone.ts" }] });
    await rawGit(root, "rm", "-q", "src/also/Gone.ts");
    await deleteCommitted(root, GONE);
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE] })).ok).toBe(true);
    expect(await pathTraces(project)).toEqual(["Code src/also/Gone.ts"]);
  });
});

describe("FR-NODE-354 AC-3 — the named path leaves the Trace Links rows and nothing else changes", () => {
  it("removes a row of the path alone, keeps the other parts of a shared cell, and leaves evidence", async () => {
    const { root, project } = await seeded({
      files: { [GONE]: body("Feature"), [KEPT]: body("kept") },
      traces: [{ reference: GONE }, { reference: `${KEPT}:3; ${GONE}`, type: "Test" }, { reference: `${GONE}:12; \`${KEPT}\`` }],
      evidence: [GONE]
    });
    await deleteCommitted(root, GONE);
    const specPath = path.join(root, SPEC);
    const before = (await readFile(specPath, "utf8")).split("\n");

    const result = await repairReferences(project, { dropTracesToDeleted: [GONE], date: "2026-12-14" });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await pathTraces(project)).toEqual([`Test ${KEPT}:3`, `Code \`${KEPT}\``]);
    expect((await record(project)).verificationEvidence.map((row) => row.reference)).toEqual([GONE]);
    const after = (await readFile(specPath, "utf8")).split("\n");
    // One row removed, two rewritten, one Change Notes row added.
    expect(after.filter((line) => !before.includes(line))).toHaveLength(3);
    expect(after).toContain(`| Code | \`${KEPT}\` | implemented_by | - |`);
    expect(after).toContain(`| Test | ${KEPT}:3 | implemented_by | - |`);
    expect(after).toHaveLength(before.length);
    expect(await w074(project)).toEqual([]);
  });

  it.each([
    ["a link", `${GONE}; https://example.com/x`, "https://example.com/x"],
    ["text the path check does not read", `${GONE}; \`${KEPT}\`:4`, `\`${KEPT}\`:4`]
  ])("keeps %s left in the cell", async (_name, reference, left) => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), [KEPT]: body("kept") }, traces: [{ reference }] });
    await deleteCommitted(root, GONE);
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE] })).ok).toBe(true);
    expect(await pathTraces(project)).toEqual([`Code ${left}`]);
  });

  it("AC-7 — SRS-W074 names diagnose first, the deleted-file repair and the verified steps", () => {
    const remediation = getDiagnosticDefinition("SRS-W074")?.remediation ?? "";
    expect(remediation).toContain("`speckiwi repair references apply --drop-traces-to-deleted <path>`");
    expect(remediation).toContain("Run `speckiwi repair references diagnose` first");
    expect(remediation).toContain("without a recorded rename is listed as deleted too");
    expect(remediation).toContain("downgrade, edit and re-promotion");
    const at = (needle: string): number => remediation.indexOf(needle);
    expect(at("--moved-files")).toBeLessThan(at("--drop-traces-to-deleted"));
  });

  it("takes the option on the command line more than once and exits 0", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), "src/also/Gone.ts": body("Also") }, traces: [{ reference: GONE }, { reference: "src/also/Gone.ts" }] });
    await rawGit(root, "rm", "-q", "src/also/Gone.ts");
    await deleteCommitted(root, GONE);
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    const code = await main(["--root", root, "repair", "references", "apply", "--drop-traces-to-deleted", GONE, "--drop-traces-to-deleted", "src/also/Gone.ts", "--json"], streams);
    expect(code).toBe(0);
    expect(await pathTraces(project)).toEqual([]);
  });

  it("exits 5 on the command line for a path that is not a deletion", async () => {
    const { root } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    expect(await main(["--root", root, "repair", "references", "apply", "--drop-traces-to-deleted", GONE, "--json"], streams)).toBe(5);
  });
});

describe("FR-NODE-354 AC-5, AC-6 — a verified requirement keeps its meaning, and the report says what is left", () => {
  it("removes the row of a verified requirement with one Change Notes row and leaves it verified", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), [KEPT]: body("kept") }, traces: [{ reference: GONE }], evidence: [KEPT], verified: true });
    const commit = await deleteCommitted(root, GONE);
    const before = await record(project);

    const result = await repairReferences(project, { dropTracesToDeleted: [GONE], date: "2026-12-14" });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(result.value!.repaired).toEqual([ID]);
    expect(result.value!.verifiedRepaired).toEqual([ID]);
    expect(result.value!.deletedTraces.map((entry) => entry.path)).toEqual([GONE]);
    expect(result.value!.unconfirmed).toEqual([]);
    expect(result.value!.leftWithoutPathTrace).toEqual([ID]);
    const after = await record(project);
    expect(after.status).toBe("verified");
    expect(after.metadata).toEqual(before.metadata);
    expect(after.acceptanceCriteria).toEqual(before.acceptanceCriteria);
    expect(computeSemanticSha(after)).toBe(computeSemanticSha(before));
    expect(after.changeNotes.slice(before.changeNotes.length)).toMatchObject([
      { date: "2026-12-14", change: `Trace Link removed: Code ${GONE} (file deleted in ${commit.slice(0, 10)})`, reason: "references repaired; not re-verified" }
    ]);
    expect(await w074(project)).toEqual([]);
  });

  it.each([
    ["a row of a link", [{ reference: GONE }, { reference: "https://example.com/doc", type: "Doc" }]],
    ["a rewritten row that keeps only a link", [{ reference: `${GONE}; https://example.com/x` }]],
    ["a rewritten row that keeps only text", [{ reference: `${GONE}#sym; text here` }]]
  ])("lists a requirement left with %s", async (_name, traces) => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces });
    await deleteCommitted(root, GONE);
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE] })).value!.leftWithoutPathTrace).toEqual([ID]);
  });

  it("does not list a requirement that keeps a file path trace", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), [KEPT]: body("kept") }, traces: [{ reference: GONE }, { reference: KEPT }] });
    await deleteCommitted(root, GONE);
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE] })).value!.leftWithoutPathTrace).toEqual([]);
  });

  it("names the moves before the deletion in the Change Notes row", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature") }, traces: [{ reference: GONE }] });
    await mkdir(path.join(root, "src/moved"), { recursive: true });
    await rawGit(root, "mv", GONE, "src/moved/Feature.ts");
    const moved = await commitAll(root, "move");
    const deleted = await deleteCommitted(root, "src/moved/Feature.ts");
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE], date: "2026-12-14" })).ok).toBe(true);
    expect((await record(project)).changeNotes.at(-1)?.change).toBe(
      `Trace Link removed: Code ${GONE} (file moved to src/moved/Feature.ts in ${moved.slice(0, 10)}, deleted in ${deleted.slice(0, 10)})`
    );
  });

  it("writes one Change Notes row when the same run corrects a moved path", async () => {
    const { root, project } = await seeded({ files: { [GONE]: body("Feature"), "src/old/Foo.ts": body("Foo") }, traces: [{ reference: GONE }, { reference: "src/old/Foo.ts" }] });
    await deleteCommitted(root, GONE);
    await mkdir(path.join(root, "src/new"), { recursive: true });
    await rawGit(root, "mv", "src/old/Foo.ts", "src/new/Foo.ts");
    const result = await repairReferences(project, { movedFiles: true, dropTracesToDeleted: [GONE] });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const notes = (await record(project)).changeNotes.filter((note) => note.reason.includes("not re-verified"));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.change).toContain(`Trace Link removed: Code ${GONE}`);
    expect(notes[0]!.change).toContain("File moved: src/old/Foo.ts -> src/new/Foo.ts");
    expect(await pathTraces(project)).toEqual(["Code src/new/Foo.ts"]);
  });
});

describe("FR-NODE-354 AC-2 — outside a git repository nothing is a deletion", () => {
  it("refuses the path", async () => {
    const root = await copyFixtureWorkspace("valid-basic");
    const project = await resolveProjectRoot(root, root);
    expect((await addTraceLink(project, { id: ID, type: "Code", reference: GONE, relation: "implemented_by" })).ok).toBe(true);
    expect((await diagnoseReferences(project)).value!.deletedTraces).toEqual([]);
    expect((await repairReferences(project, { dropTracesToDeleted: [GONE] })).error?.code).toBe("USAGE");
  });
});
