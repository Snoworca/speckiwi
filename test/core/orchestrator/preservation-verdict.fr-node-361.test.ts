import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkPreservation, formatPreservationReport, type PreservationReport } from "../../../src/core/orchestrator/preservation.js";
import { readFileSync } from "node:fs";
import { cleanupFixtures, commitAll, initRepo } from "./support/git-fixture.js";

// @req FR-NODE-361 — the preservation report tells "a test was weakened" apart from "some files could
// not be analysed", and the verify loop says what to do with the second.
//
// Reported 2026-12-17 (#82): three JUnit files gained tests and lost nothing, and the check answered
// passed:false with three language-not-parsed rows and no further path, so a Java repository could not
// get past the preservation step however often it re-entered.

afterAll(cleanupFixtures);

async function write(root: string, relative: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), text, "utf8");
}

function value(result: Awaited<ReturnType<typeof checkPreservation>>): PreservationReport {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const JAVA_BASE = "class ExampleTest {\n  @Test void a() { assertEquals(1, 1); }\n}\n";
const JAVA_HEAD = "class ExampleTest {\n  @Test void a() { assertEquals(1, 1); }\n  @Test void b() { assertEquals(2, 2); }\n}\n";

async function repository(): Promise<{ root: string; base: string }> {
  const root = await initRepo("preservation-verdict");
  await write(root, "src/test/java/example/ExampleTest.java", JAVA_BASE);
  await write(root, "test/a.test.ts", 'it("a", () => { expect(1).toBe(1); });\n');
  return { root, base: await commitAll(root, "base") };
}

describe("FR-NODE-361 AC-1 — the report names its verdict", { timeout: 240_000 }, () => {
  it("FR-NODE-361 AC-1: a diff that leaves only files the check cannot parse is incomplete, and passed stays false", async () => {
    const { root, base } = await repository();
    await write(root, "src/test/java/example/ExampleTest.java", JAVA_HEAD);
    const head = await commitAll(root, "a junit test added");

    const report = value(await checkPreservation({ root, base, head }));

    expect(report).toMatchObject({ verdict: "incomplete", passed: false, rows: [] });
    expect(report.unchecked).toEqual([{ path: "src/test/java/example/ExampleTest.java", reason: "language-not-parsed" }]);
  });

  it("FR-NODE-361 AC-1: a reported row makes the report damaged even when unchecked files remain", async () => {
    const { root, base } = await repository();
    await write(root, "src/test/java/example/ExampleTest.java", JAVA_HEAD);
    await write(root, "test/a.test.ts", 'it.skip("a", () => { expect(1).toBe(1); });\n');
    const head = await commitAll(root, "a skip added");

    const report = value(await checkPreservation({ root, base, head }));

    expect(report).toMatchObject({ verdict: "damaged", passed: false });
    expect(report.rows.length).toBeGreaterThan(0);
    expect(report.unchecked.length).toBe(1);
  });

  it("FR-NODE-361 AC-1: nothing to report is passed", async () => {
    const { root, base } = await repository();
    await write(root, "notes.txt", "added\n");
    const head = await commitAll(root, "prose only");

    expect(value(await checkPreservation({ root, base, head }))).toMatchObject({ verdict: "passed", passed: true });
  });
});

describe("FR-NODE-361 AC-2 — the text form leads with the verdict and says where an incomplete check goes", { timeout: 240_000 }, () => {
  it("FR-NODE-361 AC-2: an incomplete report reads incomplete and hands the unchecked files to the verifier", async () => {
    const { root, base } = await repository();
    await write(root, "src/test/java/example/ExampleTest.java", JAVA_HEAD);
    const head = await commitAll(root, "a junit test added");

    const text = formatPreservationReport(value(await checkPreservation({ root, base, head })));
    const [first] = text.split("\n");

    expect(first).toContain(": incomplete (");
    expect(text).toContain("unchecked src/test/java/example/ExampleTest.java language-not-parsed");
    expect(text).toMatch(/not a weakening[^\n]*verifier/);
  });

  it("FR-NODE-361 AC-2: a damaged report reads damaged and carries no hand-off line", async () => {
    const { root, base } = await repository();
    await write(root, "test/a.test.ts", 'it.skip("a", () => { expect(1).toBe(1); });\n');
    const head = await commitAll(root, "a skip added");

    const text = formatPreservationReport(value(await checkPreservation({ root, base, head })));

    expect(text.split("\n")[0]).toContain(": damaged (");
    expect(text).not.toMatch(/not a weakening/);
  });
});

describe("FR-NODE-361 AC-3 — the verify loop routes an incomplete check to the verifier", () => {
  it.each(["claude", "codex", "etc"])("FR-NODE-361 AC-3: %s verify-loop sends unchecked files to the verifier instead of a re-entry", (variant) => {
    const text = readFileSync(path.join(process.cwd(), "skills", variant, "_shared", "kiwi", "verify-loop.md"), "utf8");
    const row = text.split("\n").find((line) => line.startsWith("| 보존 |")) ?? "";
    expect(row).toContain("`incomplete`");
    expect(row).toContain("`unchecked`");
    expect(row).toContain("§3");
    const remaining = text.split("\n").find((line) => line.startsWith("기계 검사가 판정한 것을 검증자에게 다시 묻지 않는다.")) ?? "";
    expect(remaining).toContain("`unchecked`");
  });
});
