import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { at } from "./at.js";

// @req FR-FLOW-241 AC-3 — kiwi-orchestrator keeps the sections a run reads only in one situation in
// files under `references/`, and leaves in SKILL.md one pointer line per moved block naming the file and
// the block. The contract tests read the skill with every moved block put back where its pointer
// stands, so a test sees the text it always saw, in the same order and at the same line numbers. Only
// the budget test of the entry document reads SKILL.md alone.

/** `> 이 절은 [references/x.md](references/x.md) 의 「id」에 있다 — when.` */
export const REFERENCE_POINTER = /^> 이 절은 \[(references\/[a-z0-9-]+\.md)\]\(references\/[a-z0-9-]+\.md\) 의 「([^」]+)」에 있다 — .+$/;

const BLOCK_MARKER = /^<!-- block: (.+) -->$/;

/** The blocks of one references file, by id: the lines after each marker up to the next marker or the end, less the one blank line that separates a block from the next. */
export function referenceBlocks(text: string): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const marker = BLOCK_MARKER.exec(line);
    if (marker) {
      current = [];
      blocks.set(at(marker, 1), current);
    } else if (current) {
      current.push(line);
    }
  }
  for (const lines of blocks.values()) if (lines.at(-1) === "") lines.pop();
  return blocks;
}

/**
 * The skill text with each pointer line replaced by the block it names.
 * `skillPath` is the SKILL.md path the text was read from; the references files are read beside it.
 * A pointer naming a file or a block that does not exist is left in place, so a test that looks for the
 * moved text fails on the missing text rather than here.
 */
export function expandSkillReferences(skillPath: string, text: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (!lines.some((line) => REFERENCE_POINTER.test(line))) return text;
  const files = new Map<string, Map<string, string[]>>();
  const out: string[] = [];
  for (const line of lines) {
    const pointer = REFERENCE_POINTER.exec(line);
    if (!pointer) {
      out.push(line);
      continue;
    }
    const file = at(pointer, 1);
    if (!files.has(file)) {
      const referencePath = path.join(path.dirname(skillPath), file);
      files.set(file, referenceBlocks(existsSync(referencePath) ? readFileSync(referencePath, "utf8") : ""));
    }
    const block = files.get(file)?.get(at(pointer, 2));
    out.push(...(block ?? [line]));
  }
  return out.join("\n").replace(/\n/g, eol);
}

/** True for a path that names a kiwi-orchestrator SKILL.md, in any tree or the mirror. */
export function isOrchestratorSkill(relOrAbsPath: string): boolean {
  return /(^|[\\/])kiwi-orchestrator[\\/]SKILL\.md$/.test(relOrAbsPath);
}

/** True for a references file of kiwi-orchestrator: its blocks are read through the expanded SKILL.md, not as a file of their own. */
export function isOrchestratorReference(relOrAbsPath: string): boolean {
  return /(^|[\\/])kiwi-orchestrator[\\/]references[\\/][^\\/]+\.md$/.test(relOrAbsPath);
}

/**
 * Reads a kiwi-orchestrator SKILL.md as it is on disk, pointer lines and all. Only for the checks that are
 * about the entry document itself: its pointer lines and its size. Every other test reads `readSkillText`.
 */
export function readSkillEntry(absPath: string): string {
  return readFileSync(absPath, "utf8");
}

/** Reads a skill file as the contract tests see it: a kiwi-orchestrator SKILL.md with its moved blocks put back. */
export function readSkillText(absPath: string): string {
  const text = readFileSync(absPath, "utf8");
  return isOrchestratorSkill(absPath) ? expandSkillReferences(absPath, text) : text;
}
