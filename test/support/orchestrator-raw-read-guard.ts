import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach } from "vitest";

// @req FR-FLOW-241 AC-3 — kiwi-orchestrator keeps blocks in references/ files and leaves one pointer
// line per block in SKILL.md. A test that reads that SKILL.md as text straight from disk sees the pointer
// and not the block, so a sentence it pins quietly leaves its reach: a "must not contain" assertion keeps
// passing while the forbidden words sit in a references file. Contract tests read the expanded text
// through `readSkillText` (test/support/skill-references.ts). This setup file makes the other way fail
// at the read, naming the test, so the class closes here instead of one reader at a time.
//
// Only text reads (an encoding given) of the orchestrator SKILL.md in this repository's skill trees are
// checked, and only when the nearest repository frame on the stack is a file under test/. A read from
// src/ is the product reading its own files and is left alone, and the expander itself is allowed.

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GUARDED = /^(?:skills[\\/](?:claude|codex|etc)|\.agents[\\/]skills)[\\/]kiwi-orchestrator[\\/]SKILL\.md$/;
const EXPANDER = path.join(REPO_ROOT, "test", "support", "skill-references.ts");
const INSTALLED = Symbol.for("speckiwi.test.orchestratorRawReadGuard");
const VIOLATIONS = Symbol.for("speckiwi.test.orchestratorRawReadViolations");

function pathOf(target: unknown): string | null {
  if (typeof target === "string") return target;
  if (target instanceof URL) return fileURLToPath(target);
  return null;
}

function isTextRead(options: unknown): boolean {
  return typeof options === "string" || (typeof options === "object" && options !== null && typeof (options as { encoding?: unknown }).encoding === "string");
}

/** The nearest stack frame that names a file of this repository, other than this guard: its path and line. */
function nearestRepoFrame(): { file: string; line: string } | null {
  for (const frame of (new Error().stack ?? "").split("\n").slice(1)) {
    const match = /(?:\(|at )(?:file:\/\/\/)?([A-Za-z]:[\\/][^:()]+|\/[^:()]+):(\d+):\d+\)?\s*$/.exec(frame);
    if (!match) continue;
    const file = path.resolve(match[1] as string);
    if (file === fileURLToPath(import.meta.url)) continue;
    if (file.startsWith(REPO_ROOT + path.sep) && !file.includes(`${path.sep}node_modules${path.sep}`)) return { file, line: match[2] as string };
  }
  return null;
}

function check(target: unknown, options: unknown): void {
  const file = pathOf(target);
  if (file === null || !isTextRead(options)) return;
  const relative = path.relative(REPO_ROOT, path.resolve(file));
  if (!GUARDED.test(relative)) return;
  const caller = nearestRepoFrame();
  if (caller === null || caller.file === EXPANDER) return;
  if (!caller.file.startsWith(path.join(REPO_ROOT, "test") + path.sep)) return;
  const message =
    `${path.relative(REPO_ROOT, caller.file).split(path.sep).join("/")}:${caller.line} reads ${relative.split(path.sep).join("/")} as raw text. ` +
    "Read it through readSkillText (test/support/skill-references.ts) so the blocks moved into references/ are read where their pointer stands (FR-FLOW-241 AC-3).";
  registry[VIOLATIONS].push(message);
  throw new Error(message);
}

// A reader that turns a failed read into "" would swallow the throw above and hand the test an empty
// text, so the violation is recorded as well and the test fails after it runs; afterAll catches a read
// made while the file's tests were being collected. The record lives on globalThis because the fs
// wrapper is installed once per process and outlives this module when a later test file loads it again.
const registry = globalThis as typeof globalThis & { [INSTALLED]?: true; [VIOLATIONS]: string[] };
registry[VIOLATIONS] ??= [];

/** Takes the recorded violations, leaving none. Only the guard's own test calls it, after provoking them. */
export function drainRawReadViolations(): string[] {
  return registry[VIOLATIONS].splice(0);
}

function failOnViolations(): void {
  const found = drainRawReadViolations();
  if (found.length > 0) throw new Error([...new Set(found)].join("\n"));
}
afterEach(failOnViolations);
afterAll(failOnViolations);

if (registry[INSTALLED] !== true) {
  registry[INSTALLED] = true;
  const readFileSync = fs.readFileSync;
  const readFile = fs.promises.readFile;
  fs.readFileSync = function guardedReadFileSync(target: unknown, options?: unknown) {
    check(target, options);
    return Reflect.apply(readFileSync, fs, [target, options]);
  } as typeof fs.readFileSync;
  fs.promises.readFile = async function guardedReadFile(target: unknown, options?: unknown) {
    check(target, options);
    return Reflect.apply(readFile, fs.promises, [target, options]);
  } as typeof fs.promises.readFile;
  syncBuiltinESMExports();
}
