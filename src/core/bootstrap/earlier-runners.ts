import { createHash } from "node:crypto";

/**
 * @req FR-NODE-365 AC-5 — the pre-commit runners earlier releases installed (2.7.2 and 5.12.0), as the
 * sha256 of their LF text. A runner is written only when missing, so without this an initialized project
 * would keep a runner that never runs the size gate.
 */
const EARLIER_PRE_COMMIT_RUNNER_SHA256: ReadonlySet<string> = new Set([
  "92bd233136a2896534bcf7e04cb3ed73d30ecb050777f3d7ad935c9d3860869f",
  "e500159328ebcaab7760f32ad6b56eaaf2a6b05e4cc77689062e16b77b5d884e"
]);

const lf = (text: string): string => text.split("\r\n").join("\n");

export function isEarlierPreCommitRunner(text: string): boolean {
  return EARLIER_PRE_COMMIT_RUNNER_SHA256.has(createHash("sha256").update(lf(text)).digest("hex"));
}

/**
 * What init does with a runner already on disk: `earlier` is replaced, `foreign` is kept with a warning
 * that the size gate does not run through it, and undefined leaves the existing handling alone.
 */
export function existingRunnerFate(
  runner: string,
  existing: string | undefined,
  bundled: string,
  force: boolean
): "earlier" | "foreign" | undefined {
  if (runner !== "pre-commit.mjs" || existing === undefined) return undefined;
  if (isEarlierPreCommitRunner(existing)) return "earlier";
  return !force && lf(existing) !== lf(bundled) ? "foreign" : undefined;
}

export const FOREIGN_PRE_COMMIT_RUNNER_WARNING =
  "docs/.kiwi/hooks/pre-commit.mjs is not a runner speckiwi installed, so it was kept and the size gate does not run through it; delete it and run speckiwi init to get this release's runner.";
