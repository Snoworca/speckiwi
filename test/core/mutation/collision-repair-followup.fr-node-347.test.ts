import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyRequirementIdCollisionRepair, diagnoseRequirementIdCollisions } from "../../../src/core/mutation/repair-requirement-id.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// FR-NODE-347 — issue #58: after apply renamed one occurrence of a duplicate id, @req tags, test lines
// and Completed Work Log rows kept the old id, which still means the kept requirement, so the renamed
// requirement's code silently pointed at the other one, and nothing said so.

// Each case builds a git repository and runs the code search apply now does; under load that passes 5 s.
vi.setConfig({ testTimeout: 60_000 });

const DUP = "FR-ARCH-001";
const NEW = "FR-ARCH-020";
const SCOPE = "docs/spec/10.product-architecture.srs.md";
const LOG = "docs/spec/91.completed-work-log.md";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined } as NodeJS.ProcessEnv });
}

async function put(rootPath: string, relative: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(rootPath, relative)), { recursive: true });
  await writeFile(path.join(rootPath, relative), text, "utf8");
}

/** A third requirement whose criterion names the duplicate id, so the repair has a line to reword. */
const HOLDER = [
  "",
  "### FR-ARCH-005 — Holder",
  "",
  "| Field | Value |",
  "| --- | --- |",
  "| Type | functional |",
  "| Target | v1.0.0 |",
  "| Status | planned |",
  "",
  "#### Requirement",
  "Holder.",
  "#### Acceptance Criteria",
  `- [ ] AC-1: depends on ${DUP}`,
  "#### Verification Evidence",
  "| Evidence ID | Type | Reference | Covers | Notes |",
  "| --- | --- | --- | --- | --- |",
  "#### Trace Links",
  "| Type | Reference | Relation | Notes |",
  "| --- | --- | --- | --- |",
  "#### Change Notes",
  "| Date | Change | Reason |",
  "| --- | --- | --- |",
  "| 2026-01-01 | Created | fixture |",
  ""
].join("\n");

async function repository(options: { citations: boolean }): Promise<string> {
  const rootPath = await copyFixtureWorkspace("duplicate-id");
  if (options.citations) {
    await put(rootPath, "src/lane-b.ts", `export const b = 1;\n// @req ${DUP} AC-1 — lane B's own requirement\n`);
    await put(rootPath, "test/lane-b.test.ts", `import { it } from "vitest";\nit("${DUP} AC-1 lane B", () => {});\n`);
    await put(rootPath, LOG, ["# Completed Work Log", "", "| Date | Target | Scope | Requirement IDs | Summary | Reports |", "|---|---|---|---|---|---|", `| 2026-01-02 | v1.0.0 | ARCH | ${DUP} | lane B landed | |`, ""].join("\n"));
  }
  const scope = path.join(rootPath, SCOPE);
  await writeFile(scope, `${(await readFile(scope, "utf8")).trimEnd()}\n${HOLDER}`, "utf8");
  git(rootPath, "init", "-q");
  return rootPath;
}

async function repair(rootPath: string, dryRun = false) {
  const root = await resolveProjectRoot(rootPath);
  const group = (await diagnoseRequirementIdCollisions(root)).value.groups.find((item) => item.duplicateId === DUP)!;
  const [keep, rename] = group.occurrences as [(typeof group.occurrences)[number], (typeof group.occurrences)[number]];
  const lines = (await readFile(path.join(rootPath, SCOPE), "utf8")).split(/\r?\n/);
  const holderLine = lines.findIndex((line) => line === `- [ ] AC-1: depends on ${DUP}`) + 1;
  const answer = await applyRequirementIdCollisionRepair(root, {
    duplicateId: DUP,
    keep,
    rename,
    replacementId: NEW,
    referenceEdits: [{ filePath: SCOPE, line: holderLine, from: DUP, to: NEW }],
    ...(dryRun ? { dryRun: true } : {})
  });
  return { answer, keep, holderLine };
}

type FollowUp = {
  codeReferences: Array<{ filePath: string; line: number; excerpt: string }>;
  historyReferences: Array<{ filePath: string; line: number; excerpt: string }>;
  rewordedRequirements: Array<{ id: string; filePath: string; lines: number[] }>;
};

describe("FR-NODE-347 AC-1 AC-2 — lines still naming the old id are listed and warned about", () => {
  // @req FR-NODE-347 AC-1
  it("lists the code, test and completed-work lines that still name the duplicate id, and edits none", async () => {
    const rootPath = await repository({ citations: true });
    const { answer } = await repair(rootPath);
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    const followUp = (answer.value as unknown as { followUp: FollowUp }).followUp;
    expect(followUp.codeReferences).toEqual([
      { filePath: "src/lane-b.ts", line: 2, excerpt: `// @req ${DUP} AC-1 — lane B's own requirement` },
      { filePath: "test/lane-b.test.ts", line: 2, excerpt: `it("${DUP} AC-1 lane B", () => {});` }
    ]);
    expect(followUp.historyReferences).toEqual([{ filePath: LOG, line: 5, excerpt: `| 2026-01-02 | v1.0.0 | ARCH | ${DUP} | lane B landed | |` }]);
    expect(await readFile(path.join(rootPath, "src/lane-b.ts"), "utf8")).toContain(`@req ${DUP} AC-1`);
    expect(await readFile(path.join(rootPath, LOG), "utf8")).toContain(`| ${DUP} |`);
  });

  // @req FR-NODE-347 AC-2
  it("warns with SRS-W087 naming the ids, the kept occurrence and the count, and only when lines remain", async () => {
    const cited = await repair(await repository({ citations: true }));
    const warning = cited.answer.diagnostics.find((item) => item.code === "SRS-W087");
    expect(warning?.severity).toBe("warning");
    expect(warning?.message).toContain(DUP);
    expect(warning?.message).toContain(NEW);
    expect(warning?.message).toContain(`${cited.keep.filePath}:${cited.keep.headingLine}`);
    expect(warning?.message).toContain("3 lines still name");
    expect(warning?.message).toContain("by hand");
    expect(warning?.message).toContain("now means only the kept requirement");
    // Block 1.17 verification: the Completed Work Log is never edited by hand, so its rows go to the user.
    expect(warning?.message).toContain("change each code or test line that meant the renamed requirement");
    expect(warning?.message).toContain("report the completed-work rows to the user");

    const clean = await repair(await repository({ citations: false }));
    expect(clean.answer.ok).toBe(true);
    expect(clean.answer.diagnostics.some((item) => item.code === "SRS-W087")).toBe(false);
    const followUp = (clean.answer.value as unknown as { followUp: FollowUp }).followUp;
    expect(followUp.codeReferences).toEqual([]);
    expect(followUp.historyReferences).toEqual([]);
  });
});

describe("FR-NODE-347 AC-3 — requirements whose text the repair rewrote", () => {
  // @req FR-NODE-347 AC-3
  it("names the requirement whose line the reference edit rewrote, adds it no Change Note, and leaves out the bare rename", async () => {
    const rootPath = await repository({ citations: false });
    const before = await readFile(path.join(rootPath, SCOPE), "utf8");
    const { answer, holderLine } = await repair(rootPath);
    const followUp = (answer.value as unknown as { followUp: FollowUp }).followUp;
    expect(followUp.rewordedRequirements).toEqual([{ id: "FR-ARCH-005", filePath: SCOPE, lines: [holderLine] }]);
    const after = await readFile(path.join(rootPath, SCOPE), "utf8");
    expect(after.split("| 2026-01-01 | Created | fixture |").length).toBe(before.split("| 2026-01-01 | Created | fixture |").length);
    expect(after.match(/\| Change \| Reason \|/g)?.length).toBe(before.match(/\| Change \| Reason \|/g)?.length);
  });
});

describe("FR-NODE-347 AC-2 — diagnose says the same of completed-work rows", () => {
  // @req FR-NODE-347 AC-2
  // Block 1.17 verification round 2: diagnose's note still told a person to change historyReferences by hand.
  it("diagnose's codeSearch note sends completed-work rows to the user, not to a hand edit", async () => {
    const rootPath = await repository({ citations: true });
    const note = (await diagnoseRequirementIdCollisions(await resolveProjectRoot(rootPath))).value.codeSearch?.note ?? "";
    expect(note).toContain("codeReferences are reported only and never edited");
    expect(note).toContain("historyReferences are Completed Work Log rows, which are not edited by hand: report them to the user");
  });
});

describe("FR-NODE-347 AC-2 — a group of three or more", () => {
  // @req FR-NODE-347 AC-2
  // Found by the #58 verification: repairing one of three occurrences, the warning said the id now
  // meant only the kept requirement while another occurrence still held it.
  it("does not say the id now means only the kept requirement while another occurrence still holds it", async () => {
    const rootPath = await copyFixtureWorkspace("duplicate-id-three-occurrences");
    const root = await resolveProjectRoot(rootPath);
    const group = (await diagnoseRequirementIdCollisions(root)).value.groups[0]!;
    expect(group.occurrences.length).toBe(3);
    await put(rootPath, "src/t.ts", `// @req ${group.duplicateId} AC-1\n`);
    git(rootPath, "init", "-q");
    const answer = await applyRequirementIdCollisionRepair(root, { duplicateId: group.duplicateId, keep: group.occurrences[0]!, rename: group.occurrences[1]!, allocationStrategy: "next_available" });
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    const warning = answer.diagnostics.find((item) => item.code === "SRS-W087")?.message ?? "";
    expect(warning).toContain("1 lines still name");
    expect(warning).not.toContain("now means only");
    expect(warning).toContain("not repaired yet");
  });
});

describe("FR-NODE-347 AC-2 — the rules document lists the code", () => {
  // @req FR-NODE-347 AC-2
  // Found by the #58 verification: the table's footer said it lists only codes validate-spec emits.
  it("lists SRS-W087 and says it comes from the repair, not from validate-spec", async () => {
    const rules = await readFile(path.resolve(import.meta.dirname, "..", "..", "..", "docs", "rule", "SRS-MD-Rules-v2.7.0.md"), "utf8");
    expect(rules).toContain("| `SRS-W087` | warning |");
    expect(rules).toContain("`SRS-W087` when a Requirement ID collision repair leaves code, test or completed-work lines naming the old id");
    expect(rules).toContain("a writing tool reports with its own result and `validate-spec` never emits");
  });
});

describe("FR-NODE-347 AC-3 — the renamed requirement goes by its new id", () => {
  // @req FR-NODE-347 AC-3
  it("lists a line rewritten inside the renamed block under the replacement id", async () => {
    const rootPath = await repository({ citations: false });
    const scope = path.join(rootPath, SCOPE);
    const text = await readFile(scope, "utf8");
    const duplicateAt = text.indexOf(`### ${DUP} — Duplicate`);
    const traceHeader = "| Type | Reference | Relation | Notes |\n| --- | --- | --- | --- |";
    const traceAt = text.indexOf(traceHeader, duplicateAt);
    expect(traceAt).toBeGreaterThan(duplicateAt);
    await writeFile(scope, `${text.slice(0, traceAt)}${traceHeader}\n| Requirement | ${DUP} | related_to | self |${text.slice(traceAt + traceHeader.length)}`, "utf8");
    const selfLine = (await readFile(scope, "utf8")).split(/\r?\n/).findIndex((line) => line === `| Requirement | ${DUP} | related_to | self |`) + 1;
    const { answer, holderLine } = await repair(rootPath);
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    const followUp = (answer.value as unknown as { followUp: FollowUp }).followUp;
    expect(followUp.rewordedRequirements).toEqual([
      { id: NEW, filePath: SCOPE, lines: [selfLine] },
      { id: "FR-ARCH-005", filePath: SCOPE, lines: [holderLine] }
    ]);
  });
});

describe("FR-NODE-347 AC-4 — a dry run reports the same, and the rest of the answer stays", () => {
  // @req FR-NODE-347 AC-4
  it("dryRun returns the same followUp and warning, writes nothing, and keeps the existing fields", async () => {
    const rootPath = await repository({ citations: true });
    const before = await readFile(path.join(rootPath, SCOPE), "utf8");
    const dry = await repair(rootPath, true);
    expect(await readFile(path.join(rootPath, SCOPE), "utf8")).toBe(before);
    const written = await repair(await repository({ citations: true }));
    const dryValue = dry.answer.value as unknown as Record<string, unknown>;
    expect(dryValue.followUp).toEqual((written.answer.value as unknown as Record<string, unknown>).followUp);
    const warningOf = (diagnostics: Array<{ code: string; message: string }>) => diagnostics.find((item) => item.code === "SRS-W087")?.message;
    expect(warningOf(dry.answer.diagnostics)).toBeDefined();
    expect(warningOf(dry.answer.diagnostics)).toBe(warningOf(written.answer.diagnostics));
    for (const field of ["duplicateId", "replacementId", "touchedFiles", "written", "completedOperations", "pendingOperations", "pendingDuplicateGroups", "remainingReferences"]) {
      expect(dryValue, field).toHaveProperty(field);
    }
  });

  // @req FR-NODE-347 AC-4
  it("the MCP apply tool answers ok with the followUp and the warning", async () => {
    const rootPath = await repository({ citations: true });
    const root = await resolveProjectRoot(rootPath);
    const group = (await diagnoseRequirementIdCollisions(root)).value.groups.find((item) => item.duplicateId === DUP)!;
    const lines = (await readFile(path.join(rootPath, SCOPE), "utf8")).split(/\r?\n/);
    const holderLine = lines.findIndex((line) => line === `- [ ] AC-1: depends on ${DUP}`) + 1;
    const answer = (await createMcpServer({ root: rootPath }).callTool("apply_requirement_id_collision_repair", {
      duplicateId: DUP,
      keep: group.occurrences[0],
      rename: group.occurrences[1],
      replacementId: NEW,
      referenceEdits: [{ filePath: SCOPE, line: holderLine, from: DUP, to: NEW }]
    })) as { ok: boolean; value?: { followUp?: FollowUp }; diagnostics?: Array<{ code: string }> };
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect(answer.value?.followUp?.codeReferences.length).toBe(2);
    expect(answer.diagnostics?.some((item) => item.code === "SRS-W087")).toBe(true);
  });
});
