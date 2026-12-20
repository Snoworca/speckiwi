#!/usr/bin/env node
// @req FR-NODE-040
//
// pre-commit.mjs — local best-effort gate for unsynthesized vibe trace.
//
// .git/hooks/pre-commit invokes this script as
//   node "docs/.kiwi/hooks/pre-commit.mjs"
// from the top of the worktree that commits. It reads the work mode from
// docs/spec/steps/state.md and blocks the commit (non-zero exit) only when Mode
// is vibe and an Active Task is set but the matching per-task step SRS directory
// docs/spec/steps/<ActiveTask>/ does not yet exist (unsynthesized). On a block it
// prints guidance to run the synthesis skill.
//
// @req FR-NODE-365 — while state.md sets `Size Gate: on`, it also runs
// `speckiwi code-size check --staged --json` in that worktree with the
// environment git gave the hook, and blocks the commit when that reports a
// violation. Every other situation exits zero.
//
// Best-effort contract: a missing or unparseable state.md, a non-vibe mode, no
// active task, or a synthesized active task is a safe pass that exits 0. A size
// check that cannot run writes one line and passes. Any unexpected read/parse
// failure fails open (exit 0) so the gate never blocks a commit for the wrong
// reason; it is documented as bypassable.

import { spawnSync } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Resolves the project root the hook runs against. @req FR-NODE-055 AC-6 — git runs a hook from the top
 * of the worktree that commits and exports GIT_INDEX_FILE to it, so under git that directory wins:
 * CLAUDE_PROJECT_DIR may name another checkout of the same repository.
 */
function resolveProjectRoot() {
  if (process.env.GIT_INDEX_FILE) {
    return process.cwd();
  }
  return (
    process.env.CLAUDE_PROJECT_DIR ||
    process.env.CODEX_PROJECT_DIR ||
    process.cwd()
  );
}

/**
 * Parses the Mode, the Active Task and the Size Gate from the state.md metadata
 * block (the lines above the step-state table). Mirrors the work-mode core: a
 * "Mode:" / "Active Task:" / "Size Gate:" line carries the value, and the size
 * gate is on only for exactly "on". Returns { mode: "wait" } when absent/invalid.
 */
function readWorkMode(root) {
  const stateMd = path.join(root, "docs", "spec", "steps", "state.md");
  let raw;
  try {
    raw = readFileSync(stateMd, "utf8");
  } catch {
    return { mode: "wait", sizeGateOn: false };
  }
  let mode;
  let activeTask;
  let sizeGate;
  for (const line of raw.split(/\r?\n/)) {
    // Stop scanning the metadata block once the step-state table begins.
    if (/^\s*\|/.test(line)) {
      break;
    }
    // FND-004: match the core parseStepStateMode contract — first Mode/Active
    // Task line wins, with a greedy trimmed capture (not last-wins / strict \S+).
    const modeMatch = /^\s*Mode:\s*(.*)$/.exec(line);
    if (modeMatch && mode === undefined) {
      mode = modeMatch[1].trim();
      continue;
    }
    const activeMatch = /^\s*Active Task:\s*(.*)$/.exec(line);
    if (activeMatch && activeTask === undefined) {
      activeTask = activeMatch[1].trim();
      continue;
    }
    const sizeGateMatch = /^\s*Size Gate:\s*(.*)$/.exec(line);
    if (sizeGateMatch && sizeGate === undefined) {
      sizeGate = sizeGateMatch[1].trim();
    }
  }
  const sizeGateOn = sizeGate === "on";
  if (mode !== "sdd" && mode !== "vibe" && mode !== "wait") {
    return { mode: "wait", sizeGateOn };
  }
  // The core exposes Active Task only for vibe and treats an empty value as absent.
  return mode === "vibe" && activeTask ? { mode, activeTask, sizeGateOn } : { mode, sizeGateOn };
}

/** Returns true when docs/spec/steps/<activeTask>/ exists as a directory. */
function stepDirExists(root, activeTask) {
  const taskDir = path.join(root, "docs", "spec", "steps", activeTask);
  try {
    return statSync(taskDir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The size gate. @req FR-NODE-365 AC-2 AC-3 AC-4 — the check runs in the
 * committing worktree with git's environment, so GIT_INDEX_FILE names the index
 * the commit records; on Windows the `speckiwi` command is a shim the shell
 * resolves. Only a report that reads `violated` blocks: any other answer means
 * the check could not run, which is said in one line and lets the commit through.
 */
function sizeGate(root) {
  const run = spawnSync("speckiwi", ["code-size", "check", "--staged", "--json"], {
    cwd: root,
    env: process.env,
    windowsHide: true,
    shell: process.platform === "win32"
  });
  const stdout = run.stdout ? run.stdout.toString("utf8") : "";
  // The Windows shell answers a missing command in the console's code page; an error that is not UTF-8 is
  // left out rather than shown garbled.
  const stderr = run.stderr && isUtf8(run.stderr) ? run.stderr.toString("utf8") : "";
  let report;
  try {
    report = run.status === 0 || run.status === 1 ? JSON.parse(stdout) : undefined;
  } catch {
    report = undefined;
  }
  if (run.status === 0) {
    // @req FR-NODE-365 AC-6 — a file the check could not read is named, and the commit goes through.
    if (report?.verdict === "incomplete" && Array.isArray(report.unchecked) && report.unchecked.length > 0) {
      const files = report.unchecked.map((file) => `${file.path} (${file.reason})`).join(", ");
      process.stderr.write(`speckiwi: the size gate could not read ${files}, so those files were not checked for size.\n`);
    }
    return 0;
  }
  if (report?.verdict !== "violated" || !Array.isArray(report.violations)) {
    const said = stderr.split(/\r?\n/).find((line) => line.trim() !== "")?.trim();
    const exited = `speckiwi code-size check exited ${run.status ?? run.signal}${said === undefined ? "" : `: ${said}`}`;
    const why = run.error ? run.error.message : exited;
    process.stderr.write(`speckiwi: the size gate could not run (${why}), so this commit was not checked for file size.\n`);
    return 0;
  }
  const lines = report.violations.map(
    (violation) =>
      `  ${violation.path}: ${violation.rule}, ${violation.baseCodeLines === null ? "" : `${violation.baseCodeLines} -> `}${violation.codeLines} code lines (limit ${report.limit})`
  );
  process.stderr.write(
    [
      `speckiwi: the size gate blocked this commit: ${lines.length} file(s) break the code line limit of ${report.limit}.`,
      ...lines,
      "Move the new code into a new file, turn the gate off with `speckiwi code-size gate off`, or skip it once with `git commit --no-verify`.",
      ""
    ].join("\n")
  );
  return 1;
}

/** The vibe gate: blocks only an active vibe task whose step directory does not exist yet. */
function vibeGate(root, mode, activeTask) {
  // The gate only engages for an active vibe task; every other mode passes.
  if (mode !== "vibe" || !activeTask) {
    return 0;
  }

  // A matching step directory marks the active vibe task as synthesized.
  if (stepDirExists(root, activeTask)) {
    return 0;
  }

  // Unsynthesized active vibe task — block with synthesis guidance.
  process.stderr.write(
    `speckiwi: active vibe task "${activeTask}" is unsynthesized — no ` +
      `docs/spec/steps/${activeTask}/ step directory exists. Run the synthesis ` +
      `skill to synthesize the vibe trace into step SRS before committing ` +
      `(best-effort gate; bypass with git commit --no-verify).\n`
  );
  return 1;
}

function main() {
  const root = resolveProjectRoot();
  const { mode, activeTask, sizeGateOn } = readWorkMode(root);
  const vibe = vibeGate(root, mode, activeTask);
  // @req FR-NODE-365 AC-1 — off unless state.md says on; a vibe block stands whatever the size check says.
  const size = sizeGateOn ? sizeGate(root) : 0;
  return vibe !== 0 ? vibe : size;
}

let exitCode;
try {
  exitCode = main();
} catch {
  // Fail open: never block a commit for an unexpected internal failure.
  exitCode = 0;
}
process.exit(exitCode);
