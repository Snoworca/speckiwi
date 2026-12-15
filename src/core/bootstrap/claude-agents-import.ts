// @req FR-NODE-355 AC-1
/**
 * Whether a CLAUDE.md imports AGENTS.md. Only an unindented line holding nothing but the import counts,
 * and only while no earlier line holds a backtick, `~~~` or `<`: past one of those, code spans, fences,
 * HTML blocks and comments can hide the line from Claude Code, and telling them apart is Markdown
 * parsing this check refuses to guess at. A missed import at worst leaves the block in CLAUDE.md as
 * well; a wrongly counted one would drop it from CLAUDE.md while Claude Code never loads AGENTS.md.
 */

const IMPORT_TARGETS: readonly string[] = ["@AGENTS.md", "@./AGENTS.md"];
const AMBIGUOUS_MARKUP = /`|~~~|</;

interface ImportLine {
  /** One-based line number. */
  line: number;
  text: string;
}

/** The lines before the first line with markup that could hide them, trimmed at the end only, so an indented line never matches. */
function plainLeadingLines(content: string): ImportLine[] {
  const lines: ImportLine[] = [];
  const raws = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (const [index, raw] of raws.entries()) {
    if (AMBIGUOUS_MARKUP.test(raw)) break;
    lines.push({ line: index + 1, text: raw.trimEnd() });
  }
  return lines;
}

export function claudeImportsAgents(content: string): boolean {
  return plainLeadingLines(content).some(({ text }) => IMPORT_TARGETS.includes(text));
}

// @req FR-NODE-355 AC-5 — `@agents.md` resolves on a case-insensitive file system only, so it is pointed out rather than counted.
export function miscasedAgentsImportLines(content: string): number[] {
  return plainLeadingLines(content)
    .filter(({ text }) => !IMPORT_TARGETS.includes(text) && IMPORT_TARGETS.some((target) => target.toLowerCase() === text.toLowerCase()))
    .map(({ line }) => line);
}

// @req FR-NODE-355 AC-6
export function holdsOnlyAgentsImports(content: string): boolean {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim() !== "");
  return lines.length > 0 && lines.every((line) => IMPORT_TARGETS.includes(line.trimEnd()));
}

/** What init writes for a project that has no CLAUDE.md. @req FR-NODE-355 AC-4 */
export const CLAUDE_IMPORT_FILE_CONTENT = "@AGENTS.md\n";
