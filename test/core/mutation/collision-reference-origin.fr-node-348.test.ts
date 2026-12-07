import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  applyRequirementIdCollisionRepair,
  diagnoseRequirementIdCollisions,
  planRequirementIdCollisionRepair,
  readRequirementIdCollisionRepairPlan,
  writeRequirementIdCollisionRepairPlan,
  type RequirementOccurrenceIdentity
} from "../../../src/core/mutation/repair-requirement-id.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// FR-NODE-348 — issue #60: after two branches minted FR-ARCH-008, plan called every outside mention
// ambiguous and apply refused. The plan now says which side of history wrote each line, as a hint
// only; the refusal and the explicit mappings stay.

vi.setConfig({ testTimeout: 120_000 });

const DUP = "FR-ARCH-008";
const SCOPE = "docs/spec/10.product-architecture.srs.md";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined } as NodeJS.ProcessEnv
  }).trim();
}

function block(id: string, title: string, criteria: string[]): string[] {
  return [`### ${id} — ${title}`, "", "| Field | Value |", "| --- | --- |", "| Type | functional |", "| Target | v1.0.0 |", "| Status | planned |", "", "#### Requirement", `${title}.`, "#### Acceptance Criteria", ...criteria, ""];
}

interface Layout {
  holderA?: string[];
  alpha?: boolean;
  filler1?: string[];
  filler2?: string[];
  filler3?: string[];
  holderB?: string[];
  beta?: boolean;
}

/** Holder A and its Alpha block at the top, Holder B and its Beta block at the end, fillers between, so the two sides merge without a conflict. */
function scope(layout: Layout): string {
  return [
    "# Product Architecture",
    "",
    "## 4. Requirements",
    "",
    ...block("FR-ARCH-050", "Holder A", layout.holderA ?? ["- [ ] AC-1: holder a"]),
    ...(layout.alpha ? block(DUP, "Alpha", ["- [ ] AC-1: alpha"]) : []),
    ...block("FR-ARCH-051", "Filler one", layout.filler1 ?? ["- [ ] AC-1: filler one"]),
    ...block("FR-ARCH-052", "Filler two", layout.filler2 ?? ["- [ ] AC-1: filler two"]),
    ...block("FR-ARCH-053", "Filler three", layout.filler3 ?? ["- [ ] AC-1: filler three"]),
    ...block("FR-ARCH-060", "Holder B", layout.holderB ?? ["- [ ] AC-1: holder b"]),
    ...(layout.beta ? block(DUP, "Beta", ["- [ ] AC-1: beta"]) : [])
  ].join("\n");
}

const KEEP_SIDE = ["- [ ] AC-1: holder a", `- [ ] AC-2: KEEPSIDEREF uses ${DUP}`];
const RENAME_SIDE = ["- [ ] AC-1: holder b", `- [ ] AC-2: RENAMESIDEREF uses ${DUP}`];

async function commitScope(rootPath: string, layout: Layout, message: string): Promise<void> {
  await writeFile(path.join(rootPath, SCOPE), scope(layout), "utf8");
  git(rootPath, "add", "-A");
  git(rootPath, "commit", "-q", "-m", message);
}

async function base(): Promise<string> {
  const rootPath = await copyFixtureWorkspace("duplicate-id");
  await writeFile(path.join(rootPath, SCOPE), scope({}), "utf8");
  git(rootPath, "init", "-q", "-b", "main");
  git(rootPath, "add", "-A");
  git(rootPath, "commit", "-q", "-m", "base");
  return rootPath;
}

/** Branch a writes Alpha and a line meaning it; branch b writes Beta and a line meaning it; `extra` adds to each side. */
async function branches(rootPath: string, extraA: Layout = {}, extraB: Layout = {}): Promise<void> {
  git(rootPath, "checkout", "-q", "-b", "a");
  await commitScope(rootPath, { holderA: KEEP_SIDE, alpha: true, ...extraA }, "a: alpha");
  git(rootPath, "checkout", "-q", "main");
  git(rootPath, "checkout", "-q", "-b", "b");
  await commitScope(rootPath, { holderB: RENAME_SIDE, beta: true, ...extraB }, "b: beta");
  git(rootPath, "checkout", "-q", "main");
}

type Origin = { commit: string | null; side: "keep" | "rename" | "unknown"; reason: string };
type Ambiguous = { filePath: string; line: number; excerpt: string; origin?: Origin };

async function occurrences(rootPath: string): Promise<{ keep: RequirementOccurrenceIdentity; rename: RequirementOccurrenceIdentity }> {
  const root = await resolveProjectRoot(rootPath);
  const group = (await diagnoseRequirementIdCollisions(root)).value.groups.find((item) => item.duplicateId === DUP)!;
  const lines = (await readFile(path.join(rootPath, SCOPE), "utf8")).split(/\r?\n/);
  const named = (title: string) => group.occurrences.find((occurrence) => (lines[occurrence.headingLine - 1] ?? "").startsWith(`### ${DUP} — ${title}`))!;
  return { keep: named("Alpha"), rename: named("Beta") };
}

async function plan(rootPath: string) {
  const { keep, rename } = await occurrences(rootPath);
  const answer = await planRequirementIdCollisionRepair(await resolveProjectRoot(rootPath), { duplicateId: DUP, keep, rename, replacementId: "FR-ARCH-009" });
  expect(answer.ok, JSON.stringify(answer)).toBe(true);
  const ambiguous = (answer.value?.ambiguousReferences ?? []) as Ambiguous[];
  const byMarker = (marker: string): Origin | undefined => ambiguous.find((entry) => entry.excerpt.includes(marker))?.origin;
  return { answer, ambiguous, byMarker, keep, rename };
}

describe("FR-NODE-348 AC-1 — the side of the joining merge", () => {
  // @req FR-NODE-348 AC-1
  it("names the side each line came from after two --no-ff merges, and apply still refuses", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { answer, byMarker, keep, rename } = await plan(rootPath);
    expect(byMarker("KEEPSIDEREF")).toMatchObject({ side: "keep", commit: git(rootPath, "rev-parse", "a") });
    expect(byMarker("RENAMESIDEREF")).toMatchObject({ side: "rename", commit: git(rootPath, "rev-parse", "b") });
    // Classification and the refusal stay whatever the side says.
    const applied = await applyRequirementIdCollisionRepair(await resolveProjectRoot(rootPath), { duplicateId: DUP, keep, rename, replacementId: "FR-ARCH-009" });
    expect(applied).toMatchObject({ ok: false, error: { code: "AMBIGUOUS_REFERENCE" } });
    expect(answer.value?.ambiguousReferences.length).toBe(2);
  });

  // @req FR-NODE-348 AC-1
  it("MCP plan carries the same origin", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { keep, rename } = await occurrences(rootPath);
    const answer = (await createMcpServer({ root: rootPath }).callTool("plan_requirement_id_collision_repair", { duplicateId: DUP, keep, rename, replacementId: "FR-ARCH-009" })) as {
      ok: boolean;
      value?: { ambiguousReferences: Ambiguous[] };
    };
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    expect(answer.value?.ambiguousReferences.find((entry) => entry.excerpt.includes("KEEPSIDEREF"))?.origin?.side).toBe("keep");
    expect(answer.value?.ambiguousReferences.find((entry) => entry.excerpt.includes("RENAMESIDEREF"))?.origin?.side).toBe("rename");
  });
});

describe("FR-NODE-348 AC-2 — unknown, never a guess", () => {
  // @req FR-NODE-348 AC-2
  it("a line rewritten while resolving the merge is the merge commit's, so unknown", async () => {
    const rootPath = await base();
    await branches(rootPath, { filler1: [`- [ ] AC-1: filler one, side a, ${DUP}`] }, { filler1: [`- [ ] AC-1: filler one, side b, ${DUP}`] });
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    let conflicted = false;
    try {
      git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    } catch {
      conflicted = true;
    }
    expect(conflicted).toBe(true);
    await writeFile(path.join(rootPath, SCOPE), scope({ holderA: KEEP_SIDE, alpha: true, holderB: RENAME_SIDE, beta: true, filler1: [`- [ ] AC-1: RESOLVEDREF uses ${DUP}`] }), "utf8");
    git(rootPath, "add", "-A");
    git(rootPath, "commit", "-q", "--no-edit");
    const { byMarker } = await plan(rootPath);
    expect(byMarker("RESOLVEDREF")?.side).toBe("unknown");
    expect(byMarker("RESOLVEDREF")?.reason).toMatch(/the merge that joined the two headings wrote the line/u);
    expect(byMarker("KEEPSIDEREF")?.side).toBe("keep");
  });

  // @req FR-NODE-348 AC-2
  it("a line both sides wrote the same way is unknown, though blame names one of them", async () => {
    const rootPath = await base();
    const same = [`- [ ] AC-1: filler two`, `- [ ] AC-2: IDENTICALREF uses ${DUP}`];
    await branches(rootPath, { filler2: same }, { filler2: same });
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { byMarker } = await plan(rootPath);
    expect(byMarker("IDENTICALREF")?.side).toBe("unknown");
    expect(byMarker("IDENTICALREF")?.reason).toMatch(/both sides of the joining merge hold this same line/u);
  });

  // @req FR-NODE-348 AC-2
  it("a line written after a branch merged the base first is unknown, where the HEAD parents would say rename", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "checkout", "-q", "b");
    git(rootPath, "merge", "-q", "--no-ff", "main", "-m", "update b from main");
    const merged = (await readFile(path.join(rootPath, SCOPE), "utf8")).replace("- [ ] AC-1: filler three", `- [ ] AC-1: LATEREF on b meaning alpha, ${DUP}`);
    await writeFile(path.join(rootPath, SCOPE), merged, "utf8");
    git(rootPath, "commit", "-q", "-am", "b: later line");
    git(rootPath, "checkout", "-q", "main");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { byMarker } = await plan(rootPath);
    expect(byMarker("LATEREF")?.side).toBe("unknown");
    expect(byMarker("LATEREF")?.reason).toMatch(/not behind the merge that joined the two headings/u);
    expect(byMarker("KEEPSIDEREF")?.side).toBe("keep");
    expect(byMarker("RENAMESIDEREF")?.side).toBe("rename");
  });

  // @req FR-NODE-348 AC-2
  it("a line older than both branches is unknown, since both sides hold it", async () => {
    const rootPath = await copyFixtureWorkspace("duplicate-id");
    const older = { filler3: [`- [ ] AC-1: OLDERREF written before the branches, ${DUP}`] };
    await writeFile(path.join(rootPath, SCOPE), scope(older), "utf8");
    git(rootPath, "init", "-q", "-b", "main");
    git(rootPath, "add", "-A");
    git(rootPath, "commit", "-q", "-m", "base");
    await branches(rootPath, older, older);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { byMarker } = await plan(rootPath);
    expect(byMarker("OLDERREF")).toMatchObject({ side: "unknown", reason: expect.stringMatching(/reachable from both sides of the joining merge or from neither/u) });
    expect(byMarker("KEEPSIDEREF")?.side).toBe("keep");
  });

  // @req FR-NODE-348 AC-2
  it("a line not committed yet is unknown", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const file = path.join(rootPath, SCOPE);
    await writeFile(file, (await readFile(file, "utf8")).replace("- [ ] AC-1: filler two", `- [ ] AC-1: UNCOMMITTEDREF ${DUP}`), "utf8");
    const { byMarker } = await plan(rootPath);
    expect(byMarker("UNCOMMITTEDREF")?.side).toBe("unknown");
    expect(byMarker("UNCOMMITTEDREF")?.commit).toBeNull();
  });

  // @req FR-NODE-348 AC-2
  it("one commit holding both headings, and no git at all, give unknown and plan still succeeds", async () => {
    const single = await copyFixtureWorkspace("duplicate-id");
    await writeFile(path.join(single, SCOPE), scope({ holderA: KEEP_SIDE, alpha: true, holderB: RENAME_SIDE, beta: true }), "utf8");
    git(single, "init", "-q", "-b", "main");
    git(single, "add", "-A");
    git(single, "commit", "-q", "-m", "everything at once");
    const one = await plan(single);
    expect(one.ambiguous.length).toBe(2);
    for (const entry of one.ambiguous) expect(entry.origin).toMatchObject({ side: "unknown", reason: expect.stringMatching(/both headings come from one commit/u) });

    const none = await copyFixtureWorkspace("duplicate-id");
    await writeFile(path.join(none, SCOPE), scope({ holderA: KEEP_SIDE, alpha: true, holderB: RENAME_SIDE, beta: true }), "utf8");
    const nogit = await plan(none);
    expect(nogit.ambiguous.length).toBe(2);
    for (const entry of nogit.ambiguous) expect(entry.origin).toMatchObject({ side: "unknown", commit: null });
  });
});

describe("FR-NODE-348 AC-3 — no merge joins the headings", () => {
  // @req FR-NODE-348 AC-3
  // Verification round 1: a squash commit wrote a same line both branches had written, and a branch that
  // merged the base before its squash wrote a line meaning the other side; a heading's commit tells neither.
  it("after squash merges every line is unknown, including one written with a heading", async () => {
    const rootPath = await base();
    const same = [`- [ ] AC-1: filler two`, `- [ ] AC-2: IDENTICALREF uses ${DUP}`];
    await branches(rootPath, { filler2: same }, { filler2: same });
    git(rootPath, "merge", "-q", "--squash", "a");
    git(rootPath, "commit", "-q", "-m", "squash a");
    git(rootPath, "merge", "-q", "--squash", "b");
    git(rootPath, "commit", "-q", "-m", "squash b");
    const { ambiguous } = await plan(rootPath);
    expect(ambiguous.length).toBe(3);
    for (const entry of ambiguous) expect(entry.origin, entry.excerpt).toMatchObject({ side: "unknown", reason: expect.stringMatching(/no merge joins the two headings/u) });
  });

  // @req FR-NODE-348 AC-3
  it("a heading rewritten after the joining merge leaves no merge joining the two headings, so every line is unknown", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const file = path.join(rootPath, SCOPE);
    await writeFile(file, (await readFile(file, "utf8")).replace(`### ${DUP} — Beta`, `### ${DUP} — Beta (touched)`).replace("KEEPSIDEREF uses", "KEEPSIDEREF now uses"), "utf8");
    git(rootPath, "commit", "-q", "-am", "touch beta and a keep line after the merge");
    const { ambiguous } = await plan(rootPath);
    for (const entry of ambiguous) expect(entry.origin?.side, entry.excerpt).toBe("unknown");
  });
});

describe("FR-NODE-348 AC-2 — a side that already holds the other heading", () => {
  // @req FR-NODE-348 AC-2
  // Verification round 2: b cherry-picked the commit that wrote Alpha, then wrote a line meaning Alpha;
  // reachability called that line rename, though b's side already held both requirements.
  it("gives unknown for every line when one side holds the other side's heading, as after a cherry-pick", async () => {
    const rootPath = await base();
    await branches(rootPath);
    const alpha = git(rootPath, "rev-parse", "a");
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    const main = path.join(rootPath, SCOPE);
    await writeFile(main, (await readFile(main, "utf8")).replace("- [ ] AC-1: filler one", "- [ ] AC-1: filler one, edited on main"), "utf8");
    git(rootPath, "commit", "-q", "-am", "main: an unrelated edit");
    git(rootPath, "checkout", "-q", "b");
    try {
      git(rootPath, "cherry-pick", alpha);
    } catch {
      // The two sides changed neighbouring lines; keep both, as a person resolving it would.
      await writeFile(path.join(rootPath, SCOPE), scope({ holderA: KEEP_SIDE, alpha: true, holderB: RENAME_SIDE, beta: true }), "utf8");
      git(rootPath, "add", "-A");
      git(rootPath, "-c", "core.editor=true", "cherry-pick", "--continue");
    }
    const file = path.join(rootPath, SCOPE);
    await writeFile(file, (await readFile(file, "utf8")).replace("- [ ] AC-1: filler three", `- [ ] AC-1: PICKEDREF on b meaning alpha, ${DUP}`), "utf8");
    git(rootPath, "commit", "-q", "-am", "b: a line meaning alpha");
    git(rootPath, "checkout", "-q", "main");
    try {
      git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    } catch {
      await writeFile(file, scope({ holderA: KEEP_SIDE, alpha: true, holderB: RENAME_SIDE, beta: true, filler3: [`- [ ] AC-1: PICKEDREF on b meaning alpha, ${DUP}`] }), "utf8");
      git(rootPath, "add", "-A");
      git(rootPath, "commit", "-q", "--no-edit");
    }
    const { ambiguous, byMarker } = await plan(rootPath);
    expect(byMarker("PICKEDREF"), JSON.stringify(byMarker("PICKEDREF"))).toMatchObject({ side: "unknown", reason: expect.stringMatching(/already holds the other heading/u) });
    for (const entry of ambiguous) expect(entry.origin?.side, entry.excerpt).toBe("unknown");
  });
});

describe("FR-NODE-348 AC-2 — a side's file that cannot be read", () => {
  // @req FR-NODE-348 AC-2
  // Verification round 1: after the scope file was renamed, the parents' versions could not be read under
  // the current path, so the same-line check was skipped and a line both sides wrote was called keep.
  it("a scope file renamed after the merge gives unknown for a line both sides wrote", async () => {
    const rootPath = await base();
    const same = [`- [ ] AC-1: filler two`, `- [ ] AC-2: IDENTICALREF uses ${DUP}`];
    await branches(rootPath, { filler2: same }, { filler2: same });
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const renamed = "docs/spec/11.product-architecture.srs.md";
    git(rootPath, "mv", SCOPE, renamed);
    const index = path.join(rootPath, "docs", "spec", "00.index.md");
    await writeFile(index, (await readFile(index, "utf8")).replaceAll("10.product-architecture.srs.md", "11.product-architecture.srs.md"), "utf8");
    git(rootPath, "commit", "-q", "-am", "rename the scope document");
    const root = await resolveProjectRoot(rootPath);
    const group = (await diagnoseRequirementIdCollisions(root)).value.groups.find((item) => item.duplicateId === DUP)!;
    const lines = (await readFile(path.join(rootPath, renamed), "utf8")).split(/\r?\n/);
    const named = (title: string) => group.occurrences.find((occurrence) => lines[occurrence.headingLine - 1] === `### ${DUP} — ${title}`)!;
    const answer = await planRequirementIdCollisionRepair(root, { duplicateId: DUP, keep: named("Alpha"), rename: named("Beta"), replacementId: "FR-ARCH-009" });
    const identical = (answer.value?.ambiguousReferences as Ambiguous[]).find((entry) => entry.excerpt.includes("IDENTICALREF"));
    expect(identical?.origin?.side).toBe("unknown");
  });
});

describe("FR-NODE-348 AC-4 — plan warns that apply will refuse", () => {
  // @req FR-NODE-348 AC-4
  it("returns SRS-W088 naming the refusal, the two mappings and the hint, and still answers ok", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { answer } = await plan(rootPath);
    const warning = answer.diagnostics.find((item) => item.code === "SRS-W088");
    expect(warning?.severity).toBe("warning");
    for (const part of ["SRS-E076", "--reference-edit", "--keep-reference", "referenceEdits", "keepReferences", "origin", "hint"]) expect(warning?.message, part).toContain(part);
  });

  // @req FR-NODE-348 AC-4
  it("gives no SRS-W088 when nothing is ambiguous", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { ambiguous, keep, rename } = await plan(rootPath);
    const answer = await planRequirementIdCollisionRepair(await resolveProjectRoot(rootPath), {
      duplicateId: DUP,
      keep,
      rename,
      replacementId: "FR-ARCH-009",
      referenceEdits: ambiguous.filter((entry) => entry.excerpt.includes("RENAMESIDEREF")).map((entry) => ({ filePath: entry.filePath, line: entry.line, from: DUP, to: "FR-ARCH-009" })),
      keepReferences: ambiguous.filter((entry) => entry.excerpt.includes("KEEPSIDEREF")).map((entry) => ({ filePath: entry.filePath, line: entry.line }))
    });
    expect(answer.ok).toBe(true);
    expect(answer.value?.ambiguousReferences).toEqual([]);
    expect(answer.diagnostics.some((item) => item.code === "SRS-W088")).toBe(false);
  });
});

describe("FR-NODE-348 AC-5 — an old plan file", () => {
  // @req FR-NODE-348 AC-5
  it("a plan file without origin applies as before", async () => {
    const rootPath = await base();
    await branches(rootPath);
    git(rootPath, "merge", "-q", "--no-ff", "a", "-m", "merge a");
    git(rootPath, "merge", "-q", "--no-ff", "b", "-m", "merge b");
    const { ambiguous, keep, rename } = await plan(rootPath);
    const root = await resolveProjectRoot(rootPath);
    const mapped = await planRequirementIdCollisionRepair(root, {
      duplicateId: DUP,
      keep,
      rename,
      replacementId: "FR-ARCH-009",
      referenceEdits: ambiguous.filter((entry) => entry.excerpt.includes("RENAMESIDEREF")).map((entry) => ({ filePath: entry.filePath, line: entry.line, from: DUP, to: "FR-ARCH-009" })),
      keepReferences: ambiguous.filter((entry) => entry.excerpt.includes("KEEPSIDEREF")).map((entry) => ({ filePath: entry.filePath, line: entry.line }))
    });
    const planFile = path.join(rootPath, "plan.json");
    await writeRequirementIdCollisionRepairPlan(planFile, mapped.value!);
    // An old plan: written before origin existed, with an ambiguous list the tool must not trust.
    const old = JSON.parse(await readFile(planFile, "utf8")) as Record<string, unknown>;
    old.ambiguousReferences = [{ filePath: SCOPE, line: 1, excerpt: "stale" }];
    await writeFile(planFile, JSON.stringify(old), "utf8");
    const applied = await applyRequirementIdCollisionRepair(root, await readRequirementIdCollisionRepairPlan(planFile));
    expect(applied.ok, JSON.stringify(applied)).toBe(true);
    expect(applied.value?.written).toBe(true);
  });
});
