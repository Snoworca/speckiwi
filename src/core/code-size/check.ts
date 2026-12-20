import path from "node:path";
import { ok, type Result } from "../result.js";
import { SOURCE_EXTENSIONS } from "../review/code-file-class.js";
import { testFileMatcher } from "../testing/test-citations.js";
import { countCodeLines } from "./count.js";

// @req IR-CLI-130 AC-1 AC-3 AC-4 — the code-size check over reads it is given: it judges the changed
// production source files against their base side and never reads git, the file system or the clock
// itself, so the CLI, MCP and the pre-commit runner share one judgment.

/** One changed file. `basePath` is null for an added file (a copy included) and the source path for a rename. */
export interface CodeSizeChange {
  /** git's status letter: A, M, T, R or D; other letters are left out. */
  readonly status: string;
  readonly path: string;
  readonly basePath: string | null;
}

/** A file's text, or why it was not counted. */
export type FileText = { readonly text: string } | { readonly unchecked: string };

export interface CodeSizeSources {
  /** The files that differ between the base and the target. */
  changes(): Promise<Result<CodeSizeChange[]>>;
  /** The paths among `paths` that git attributes mark `linguist-generated`. */
  generated(paths: readonly string[]): Promise<Result<ReadonlySet<string>>>;
  readBase(path: string): Promise<Result<FileText>>;
  readTarget(path: string): Promise<Result<FileText>>;
}

export interface CodeSizeOptions {
  readonly limit: number;
  readonly base: string;
  /** `worktree`, `index`, or the commit the target names. */
  readonly target: string;
}

export type CodeSizeRule = "new-file-over-limit" | "crossed-limit" | "over-limit-file-grew";

export interface CodeSizeReport {
  readonly verdict: "passed" | "violated" | "incomplete";
  readonly limit: number;
  readonly base: string;
  readonly target: string;
  readonly violations: { path: string; rule: CodeSizeRule; baseCodeLines: number | null; codeLines: number }[];
  readonly overLimit: { path: string; codeLines: number }[];
  readonly unchecked: { path: string; reason: string }[];
  /** Changed files the check did not judge: deleted, not source, a test file, generated, not a regular file. */
  readonly leftOut: number;
}

const JUDGED_STATUSES: ReadonlySet<string> = new Set(["A", "M", "T", "R"]);
const isTestFile = testFileMatcher();

function isSourceFile(file: string): boolean {
  return SOURCE_EXTENSIONS.has(path.posix.extname(file).toLowerCase());
}

/** The code lines of a side, or why it has none to count. */
function codeLinesOf(side: FileText, file: string): number | { unchecked: string } {
  if ("unchecked" in side) return { unchecked: side.unchecked };
  if (side.text.includes("\0")) return { unchecked: "holds a NUL byte" };
  return countCodeLines(side.text, path.posix.extname(file).toLowerCase()) ?? { unchecked: "could not be read as JavaScript or TypeScript" };
}

function ruleFor(baseLines: number | null, codeLines: number, limit: number): CodeSizeRule | "over-limit" | undefined {
  if (baseLines === null) return codeLines > limit ? "new-file-over-limit" : undefined;
  if (baseLines <= limit) return codeLines > limit ? "crossed-limit" : undefined;
  return codeLines > baseLines ? "over-limit-file-grew" : "over-limit";
}

const byPath = (left: { path: string }, right: { path: string }): number => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0);

export async function checkCodeSize(options: CodeSizeOptions, sources: CodeSizeSources): Promise<Result<CodeSizeReport>> {
  const changes = await sources.changes();
  if (!changes.ok) return changes;
  const candidates = changes.value.filter((change) => JUDGED_STATUSES.has(change.status) && isSourceFile(change.path) && !isTestFile(change.path));
  const generated = await sources.generated(candidates.map((change) => change.path));
  if (!generated.ok) return generated;
  const judged = candidates.filter((change) => !generated.value.has(change.path));

  const violations: CodeSizeReport["violations"] = [];
  const overLimit: CodeSizeReport["overLimit"] = [];
  const unchecked: CodeSizeReport["unchecked"] = [];
  for (const change of judged) {
    const target = await sources.readTarget(change.path);
    if (!target.ok) return target;
    const codeLines = codeLinesOf(target.value, change.path);
    if (typeof codeLines !== "number") {
      unchecked.push({ path: change.path, reason: codeLines.unchecked });
      continue;
    }
    let baseLines: number | null = null;
    if (change.status !== "A" && change.basePath !== null) {
      const base = await sources.readBase(change.basePath);
      if (!base.ok) return base;
      const counted = codeLinesOf(base.value, change.basePath);
      if (typeof counted !== "number") {
        unchecked.push({ path: change.path, reason: counted.unchecked });
        continue;
      }
      baseLines = counted;
    }
    const rule = ruleFor(baseLines, codeLines, options.limit);
    if (rule === "over-limit") overLimit.push({ path: change.path, codeLines });
    else if (rule !== undefined) violations.push({ path: change.path, rule, baseCodeLines: baseLines, codeLines });
  }
  violations.sort(byPath);
  overLimit.sort(byPath);
  unchecked.sort(byPath);
  const verdict = violations.length > 0 ? "violated" : unchecked.length > 0 ? "incomplete" : "passed";
  return ok({ verdict, limit: options.limit, base: options.base, target: options.target, violations, overLimit, unchecked, leftOut: changes.value.length - judged.length });
}

