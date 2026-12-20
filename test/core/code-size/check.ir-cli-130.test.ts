import { describe, expect, it } from "vitest";
import { checkCodeSize, type CodeSizeChange, type CodeSizeSources, type FileText } from "../../../src/core/code-size/check.js";
import { fail, ok, type Result } from "../../../src/core/result.js";

// IR-CLI-130 AC-1 AC-3 AC-4 — the core check over injected reads: which changed files it judges, the
// three violation rules against the base side, and the report and verdict.

const lines = (count: number): string => Array.from({ length: count }, (_, index) => `const v${index} = ${index};`).join("\n");

interface Fake {
  changes: CodeSizeChange[] | "io";
  base?: Record<string, FileText>;
  target?: Record<string, FileText>;
  generated?: string[];
}

function sources(fake: Fake): CodeSizeSources & { reads: string[] } {
  const reads: string[] = [];
  const read = (side: Record<string, FileText> | undefined, path: string, label: string): Promise<Result<FileText>> => {
    reads.push(`${label}:${path}`);
    const value = side?.[path];
    return Promise.resolve(value === undefined ? fail("IO", `no ${label} ${path}`) : ok(value));
  };
  return {
    reads,
    changes: async () => (fake.changes === "io" ? fail("IO", "git timed out reading the changes") : ok(fake.changes)),
    generated: async (paths) => ok(new Set(paths.filter((path) => (fake.generated ?? []).includes(path)))),
    readBase: (path) => read(fake.base, path, "base"),
    readTarget: (path) => read(fake.target, path, "target")
  };
}

const OPTIONS = { limit: 10, base: "HEAD", target: "worktree" } as const;

async function report(fake: Fake, limit = 10) {
  const result = await checkCodeSize({ ...OPTIONS, limit }, sources(fake));
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe("IR-CLI-130 AC-3 — the three violation rules against the base side", () => {
  // @req IR-CLI-130 AC-3
  it("reports a new file over the limit, and passes one at the limit", async () => {
    const over = await report({ changes: [{ status: "A", path: "src/big.ts", basePath: null }], target: { "src/big.ts": { text: lines(11) } } });
    expect(over.violations).toEqual([{ path: "src/big.ts", rule: "new-file-over-limit", baseCodeLines: null, codeLines: 11 }]);
    const at = await report({ changes: [{ status: "A", path: "src/ok.ts", basePath: null }], target: { "src/ok.ts": { text: lines(10) } } });
    expect(at.violations).toEqual([]);
    expect(at.verdict).toBe("passed");
  });

  // @req IR-CLI-130 AC-3
  it("reports a file that crosses the limit, and passes one that stays at it", async () => {
    const crossed = await report({ changes: [{ status: "M", path: "src/a.ts", basePath: "src/a.ts" }], base: { "src/a.ts": { text: lines(10) } }, target: { "src/a.ts": { text: lines(11) } } });
    expect(crossed.violations).toEqual([{ path: "src/a.ts", rule: "crossed-limit", baseCodeLines: 10, codeLines: 11 }]);
    const stays = await report({ changes: [{ status: "M", path: "src/a.ts", basePath: "src/a.ts" }], base: { "src/a.ts": { text: lines(3) } }, target: { "src/a.ts": { text: lines(10) } } });
    expect(stays.violations).toEqual([]);
  });

  // @req IR-CLI-130 AC-3
  it("reports an over-limit file that grew, and lists one that did not grow without failing", async () => {
    const grew = await report({ changes: [{ status: "M", path: "src/huge.ts", basePath: "src/huge.ts" }], base: { "src/huge.ts": { text: lines(20) } }, target: { "src/huge.ts": { text: lines(21) } } });
    expect(grew.violations).toEqual([{ path: "src/huge.ts", rule: "over-limit-file-grew", baseCodeLines: 20, codeLines: 21 }]);
    expect(grew.verdict).toBe("violated");
    for (const after of [20, 15]) {
      const held = await report({ changes: [{ status: "M", path: "src/huge.ts", basePath: "src/huge.ts" }], base: { "src/huge.ts": { text: lines(20) } }, target: { "src/huge.ts": { text: lines(after) } } });
      expect(held.violations).toEqual([]);
      expect(held.overLimit).toEqual([{ path: "src/huge.ts", codeLines: after }]);
      expect(held.verdict).toBe("passed");
    }
  });

  // @req IR-CLI-130 AC-3
  it("counts code lines, not physical lines: comments and blank lines added to a big file are not growth", async () => {
    const base = lines(20);
    const target = `${base}\n\n// a note\n/* and\n a block */\n`;
    const held = await report({ changes: [{ status: "M", path: "src/huge.ts", basePath: "src/huge.ts" }], base: { "src/huge.ts": { text: base } }, target: { "src/huge.ts": { text: target } } });
    expect(held.violations).toEqual([]);
  });

  // @req IR-CLI-130 AC-3
  it("compares a renamed file with the source path git names", async () => {
    const moved = await report({ changes: [{ status: "R", path: "src/new/huge.ts", basePath: "src/old/huge.ts" }], base: { "src/old/huge.ts": { text: lines(20) } }, target: { "src/new/huge.ts": { text: lines(20) } } });
    expect(moved.violations).toEqual([]);
    expect(moved.overLimit).toEqual([{ path: "src/new/huge.ts", codeLines: 20 }]);
  });

  // @req IR-CLI-130 AC-3
  it("uses the limit it is given", async () => {
    const strict = await report({ changes: [{ status: "A", path: "src/a.ts", basePath: null }], target: { "src/a.ts": { text: lines(6) } } }, 5);
    expect(strict.limit).toBe(5);
    expect(strict.violations.map((violation) => violation.rule)).toEqual(["new-file-over-limit"]);
  });
});

describe("IR-CLI-130 AC-1 — only changed production source files are judged", () => {
  // @req IR-CLI-130 AC-1
  it("leaves out deleted files, non-source extensions, test files and generated files, and counts them", async () => {
    const big = { text: lines(50) };
    const result = await report({
      changes: [
        { status: "D", path: "src/gone.ts", basePath: "src/gone.ts" },
        { status: "A", path: "docs/notes.md", basePath: null },
        { status: "A", path: "src/a.test.ts", basePath: null },
        { status: "A", path: "test/Thing.spec.js", basePath: null },
        { status: "A", path: "src/FooTest.java", basePath: null },
        { status: "A", path: "src/gen/api.ts", basePath: null },
        { status: "A", path: "src/real.ts", basePath: null }
      ],
      target: { "src/real.ts": { text: lines(2) }, "docs/notes.md": big, "src/a.test.ts": big, "test/Thing.spec.js": big, "src/FooTest.java": big, "src/gen/api.ts": big },
      generated: ["src/gen/api.ts"]
    });
    expect(result.violations).toEqual([]);
    expect(result.leftOut).toBe(6);
    expect(result.verdict).toBe("passed");
  });

  // @req IR-CLI-130 AC-1
  it("reads the extension without regard to case", async () => {
    const result = await report({ changes: [{ status: "A", path: "src/Big.TS", basePath: null }], target: { "src/Big.TS": { text: lines(11) } } });
    expect(result.violations.map((violation) => violation.path)).toEqual(["src/Big.TS"]);
  });

  // @req IR-CLI-130 AC-1
  it("asks for no content of a file it leaves out", async () => {
    const fake = sources({ changes: [{ status: "A", path: "README.md", basePath: null }, { status: "A", path: "src/x.test.ts", basePath: null }], target: {} });
    const result = await checkCodeSize(OPTIONS, fake);
    expect(result.ok).toBe(true);
    expect(fake.reads).toEqual([]);
  });
});

describe("IR-CLI-130 AC-4 — the report and its verdict", () => {
  // @req IR-CLI-130 AC-4
  it("holds every field and orders the lists by path", async () => {
    const result = await report({
      changes: [
        { status: "A", path: "src/z.ts", basePath: null },
        { status: "A", path: "src/a.ts", basePath: null },
        { status: "M", path: "src/m.ts", basePath: "src/m.ts" }
      ],
      base: { "src/m.ts": { text: lines(30) } },
      target: { "src/z.ts": { text: lines(11) }, "src/a.ts": { text: lines(12) }, "src/m.ts": { text: lines(30) } }
    });
    expect(result).toEqual({
      verdict: "violated",
      limit: 10,
      base: "HEAD",
      target: "worktree",
      violations: [
        { path: "src/a.ts", rule: "new-file-over-limit", baseCodeLines: null, codeLines: 12 },
        { path: "src/z.ts", rule: "new-file-over-limit", baseCodeLines: null, codeLines: 11 }
      ],
      overLimit: [{ path: "src/m.ts", codeLines: 30 }],
      unchecked: [],
      leftOut: 0
    });
  });

  // @req IR-CLI-130 AC-4
  it("marks a file holding a NUL byte or past the read cap unchecked, and reads incomplete only without a violation", async () => {
    const incomplete = await report({
      changes: [{ status: "A", path: "src/blob.ts", basePath: null }, { status: "A", path: "src/huge.ts", basePath: null }],
      target: { "src/blob.ts": { text: "a\0b" }, "src/huge.ts": { unchecked: "larger than the read cap" } }
    });
    expect(incomplete.unchecked).toEqual([
      { path: "src/blob.ts", reason: "holds a NUL byte" },
      { path: "src/huge.ts", reason: "larger than the read cap" }
    ]);
    expect(incomplete.verdict).toBe("incomplete");
    const violated = await report({
      changes: [{ status: "A", path: "src/blob.ts", basePath: null }, { status: "A", path: "src/big.ts", basePath: null }],
      target: { "src/blob.ts": { text: "a\0b" }, "src/big.ts": { text: lines(11) } }
    });
    expect(violated.verdict).toBe("violated");
  });

  // @req IR-CLI-130 AC-4
  it("marks a file unchecked when its base side cannot be counted", async () => {
    const result = await report({ changes: [{ status: "M", path: "src/a.ts", basePath: "src/a.ts" }], base: { "src/a.ts": { text: "\0" } }, target: { "src/a.ts": { text: lines(30) } } });
    expect(result.unchecked).toEqual([{ path: "src/a.ts", reason: "holds a NUL byte" }]);
    expect(result.violations).toEqual([]);
  });

  // @req IR-CLI-130 AC-4
  it("fails with the IO error when git does not answer, never with a verdict", async () => {
    const noChanges = await checkCodeSize(OPTIONS, sources({ changes: "io" }));
    expect(noChanges.ok === false && noChanges.error).toMatchObject({ code: "IO", message: expect.stringContaining("git timed out") });
    const noRead = await checkCodeSize(OPTIONS, sources({ changes: [{ status: "A", path: "src/a.ts", basePath: null }], target: {} }));
    expect(noRead.ok === false && noRead.error.code).toBe("IO");
  });
});

describe("IR-CLI-130 AC-2 AC-4 — a JavaScript or TypeScript file the lexer cannot read is unchecked, not guessed", () => {
  it("IR-CLI-130 AC-4: a target side the lexer refuses is listed with its reason, on either side", async () => {
    const refused = { text: "const a = \"never closed;\nconst b = 1;\n" };
    const added = await report({ changes: [{ status: "A", path: "src/broken.ts", basePath: null }], target: { "src/broken.ts": refused } });
    expect(added.verdict).toBe("incomplete");
    expect(added.unchecked).toEqual([{ path: "src/broken.ts", reason: "could not be read as JavaScript or TypeScript" }]);
    const changed = await report({ changes: [{ status: "M", path: "src/a.ts", basePath: "src/a.ts" }], base: { "src/a.ts": refused }, target: { "src/a.ts": { text: lines(3) } } });
    expect(changed.unchecked).toEqual([{ path: "src/a.ts", reason: "could not be read as JavaScript or TypeScript" }]);
  });
});
