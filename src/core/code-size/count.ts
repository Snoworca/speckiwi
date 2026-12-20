// @req IR-CLI-130 AC-2 — a code line holds a character other than white space once its comments are
// removed. Comments are read by the extension's family; a quoted string is code, so a comment marker
// inside one (`"**/*.test.*"`) never opens a comment that would hide the lines after it. JavaScript and
// TypeScript are read by the lexer `orchestrate preservation check` uses, which tells a regular
// expression (`/\/*$/`) from a division; a file it cannot read is not counted, rather than guessed at.

import { lexJsSource } from "../orchestrator/js-source-lexer.js";

interface Quote {
  readonly open: string;
  readonly close: string;
  /** Whether the string may run past the end of its line (template literals, text blocks, docstrings). */
  readonly multiline: boolean;
}

interface CommentSyntax {
  readonly line: readonly string[];
  readonly block?: readonly [string, string];
  /** Longest opener first, so `"""` is not read as `"` twice. */
  readonly quotes: readonly Quote[];
  /** Read by the JavaScript lexer; `jsx` when the file may hold JSX elements. */
  readonly lexer?: { readonly jsx: boolean };
}

const C_FAMILY: CommentSyntax = {
  line: ["//"],
  block: ["/*", "*/"],
  quotes: [
    { open: '"""', close: '"""', multiline: true },
    { open: "`", close: "`", multiline: true },
    { open: '"', close: '"', multiline: false },
    { open: "'", close: "'", multiline: false }
  ]
};

/** TypeScript reads `<` as a type assertion in ts, mts and cts, and every JavaScript file with JSX. */
const TS_FAMILY: CommentSyntax = { ...C_FAMILY, lexer: { jsx: false } };
const JSX_FAMILY: CommentSyntax = { ...C_FAMILY, lexer: { jsx: true } };

const HASH_FAMILY: CommentSyntax = {
  line: ["#"],
  quotes: [
    { open: '"""', close: '"""', multiline: true },
    { open: "'''", close: "'''", multiline: true },
    { open: '"', close: '"', multiline: false },
    { open: "'", close: "'", multiline: false }
  ]
};

const SQL: CommentSyntax = {
  line: ["--"],
  block: ["/*", "*/"],
  quotes: [
    { open: "'", close: "'", multiline: false },
    { open: '"', close: '"', multiline: false }
  ]
};

/** Markup with embedded languages: only blank lines are left out. */
const NO_COMMENTS: CommentSyntax = { line: [], quotes: [] };

const SYNTAX_BY_EXTENSION: ReadonlyMap<string, CommentSyntax> = new Map([
  ...[".ts", ".mts", ".cts"].map((extension) => [extension, TS_FAMILY] as const),
  ...[".tsx", ".jsx", ".js", ".mjs", ".cjs"].map((extension) => [extension, JSX_FAMILY] as const),
  ...[".java", ".kt", ".kts", ".go", ".rs", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".swift", ".scala", ".php"].map((extension) => [extension, C_FAMILY] as const),
  ...[".py", ".rb", ".sh", ".bash", ".ps1"].map((extension) => [extension, HASH_FAMILY] as const),
  [".sql", SQL] as const,
  [".vue", NO_COMMENTS] as const,
  [".svelte", NO_COMMENTS] as const
]);

/** The comment syntax of an extension (with its dot, lower case), or undefined for one the check does not count. */
export function codeLineCounterFor(extension: string): CommentSyntax | undefined {
  return SYNTAX_BY_EXTENSION.get(extension);
}

/**
 * The code lines of a file's text, or undefined for a JavaScript or TypeScript file the lexer cannot read;
 * a file whose extension has no syntax counts its non-blank lines.
 */
export function countCodeLines(text: string, extension: string): number | undefined {
  const syntax = codeLineCounterFor(extension) ?? NO_COMMENTS;
  if (syntax.lexer !== undefined) {
    const source = lexJsSource(text, { jsx: syntax.lexer.jsx });
    return source === null ? undefined : countOutside(text, source.commentRanges);
  }
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  const state: ScanState = { inBlock: false, quote: undefined };
  let count = 0;
  for (const line of lines) {
    if (scanLine(line, syntax, state)) count += 1;
  }
  return count;
}

/** The lines holding a character other than white space outside the given comment ranges. */
function countOutside(text: string, comments: readonly (readonly [number, number])[]): number {
  let count = 0;
  let code = false;
  let next = 0;
  let index = 0;
  while (index < text.length) {
    const comment = comments[next];
    const inComment = comment !== undefined && index >= comment[0];
    const character = text.charAt(index);
    if (character === "\n") {
      if (code) count += 1;
      code = false;
    } else if (!inComment && !/\s/.test(character)) code = true;
    index += 1;
    if (comment !== undefined && index >= comment[1]) next += 1;
  }
  return code ? count + 1 : count;
}

interface ScanState {
  inBlock: boolean;
  quote: Quote | undefined;
}

/** Whether the line holds code; carries an open block comment or multi-line string to the next line. */
function scanLine(line: string, syntax: CommentSyntax, state: ScanState): boolean {
  let code = false;
  let index = 0;
  while (index < line.length) {
    if (state.inBlock) {
      const close = (syntax.block as readonly [string, string])[1];
      const end = line.indexOf(close, index);
      if (end < 0) break;
      state.inBlock = false;
      index = end + close.length;
      continue;
    }
    const character = line.charAt(index);
    if (state.quote !== undefined) {
      if (!/\s/.test(character)) code = true;
      if (character === "\\") {
        index += 2;
        continue;
      }
      if (line.startsWith(state.quote.close, index)) {
        index += state.quote.close.length;
        state.quote = undefined;
        continue;
      }
      index += 1;
      continue;
    }
    if (syntax.line.some((marker) => line.startsWith(marker, index))) break;
    if (syntax.block !== undefined && line.startsWith(syntax.block[0], index)) {
      state.inBlock = true;
      index += syntax.block[0].length;
      continue;
    }
    const quote = syntax.quotes.find((candidate) => line.startsWith(candidate.open, index));
    if (quote !== undefined) {
      code = true;
      state.quote = quote;
      index += quote.open.length;
      continue;
    }
    if (!/\s/.test(character)) code = true;
    index += 1;
  }
  if (state.quote !== undefined && !state.quote.multiline) state.quote = undefined;
  return code;
}
