import { describe, expect, it } from "vitest";
import { codeLineCounterFor, countCodeLines } from "../../../src/core/code-size/count.js";
import { SOURCE_EXTENSIONS } from "../../../src/core/review/code-file-class.js";

// IR-CLI-130 AC-2 — a code line holds a character other than white space once its comments are
// removed; a comment marker inside a quoted string is code.

function count(extension: string, lines: string[]): number {
  return countCodeLines(lines.join("\n"), extension);
}

describe("IR-CLI-130 AC-2 — counting code lines", () => {
  // @req IR-CLI-130 AC-2
  it("has a comment syntax for every source extension of the code-file class and none for others", () => {
    for (const extension of SOURCE_EXTENSIONS) expect(codeLineCounterFor(extension), extension).toBeDefined();
    expect(codeLineCounterFor(".md")).toBeUndefined();
  });

  // @req IR-CLI-130 AC-2
  it("leaves out blank lines, line comments and block comments in the C family", () => {
    expect(count(".ts", ["// head", "", "const a = 1; // tail", "/* one", " * two", " */", "  ", "const b = /* inline */ 2;", "/* x */ const c = 3;", "/* x */"])).toBe(3);
    for (const extension of [".java", ".kt", ".go", ".rs", ".c", ".cpp", ".cs", ".swift", ".scala", ".php", ".js", ".tsx"]) {
      expect(count(extension, ["// a", "x();", "/*", "y();", "*/"]), extension).toBe(1);
    }
  });

  // @req IR-CLI-130 AC-2
  it("treats a comment marker inside a quoted string as code, so the lines after it are still counted", () => {
    expect(count(".ts", ['const glob = "**/*.test.*";', "const a = 1;", "const b = 2;", 'const s = "*/";'])).toBe(4);
    expect(count(".ts", ["const u = 'http://x';", "const t = `a /* b`;", "next();"])).toBe(3);
    expect(count(".ts", ['const e = "a\\" // not a comment";', "next();"])).toBe(2);
    expect(count(".ts", ["const t = `", "// inside a template", "`;"])).toBe(3);
    expect(count(".java", ['String s = """', "  /* text block */", '""";', "int x = 1;"])).toBe(4);
  });

  // @req IR-CLI-130 AC-2
  it("reads # comments for the hash family and keeps a # inside a string", () => {
    for (const extension of [".py", ".rb", ".sh", ".bash", ".ps1"]) {
      expect(count(extension, ["# head", "x = 1  # tail", "", 'y = "#not"'])).toBe(2);
    }
    expect(count(".py", ['"""', "# inside a docstring", '"""', "z = 1"])).toBe(4);
  });

  // @req IR-CLI-130 AC-2
  it("reads -- and block comments for sql", () => {
    expect(count(".sql", ["-- head", "select 1; -- tail", "/* a", "b */", "select '--x';"])).toBe(2);
  });

  // @req IR-CLI-130 AC-2
  it("leaves out only blank lines for vue and svelte", () => {
    for (const extension of [".vue", ".svelte"]) expect(count(extension, ["<!-- c -->", "", "// x", "  ", "<div/>"])).toBe(3);
  });

  // @req IR-CLI-130 AC-2
  it("reads CRLF line ends and does not count a final empty line", () => {
    expect(countCodeLines("a();\r\n// c\r\nb();\r\n", ".ts")).toBe(2);
  });
  // @req IR-CLI-130 AC-2
  it("reads a regular expression literal of the JS family as code, so a comment marker or quote inside it opens nothing", () => {
    expect(count(".ts", ['s.replace(/\\/*$/, "");', "const a = 1;", "const b = 2;"])).toBe(3);
    expect(count(".js", ["const r = /[/*]/;", "next();"])).toBe(2);
    expect(count(".mjs", ["const r = /`/;", "// a comment", "next();"])).toBe(2);
    expect(count(".ts", ["if (/'/.test(s)) x();", "// a comment", "y();"])).toBe(2);
    expect(count(".ts", ["return /\\/\\*/.test(s);", "z();"])).toBe(2);
    // After a keyword a `/` opens a regex, so `\/*` inside it opens no comment.
    expect(count(".ts", ["return /x\\/*$/.test(s);", "z();"])).toBe(2);
    // A `/` inside a character class does not close the regex, so the backtick after it opens no template.
    expect(count(".ts", ["const r = /[/]*`/;", "// a comment", "next();"])).toBe(2);
  });

  // @req IR-CLI-130 AC-2
  it("still reads a division as a division and a comment after it as a comment", () => {
    expect(count(".ts", ["const x = a / b; /* one", "two */", "y();"])).toBe(2);
    expect(count(".ts", ["const x = (a) / 2 // half", "// only a comment", "y();"])).toBe(2);
    expect(count(".java", ["int a = b / c; /* one", "*/", "x();"])).toBe(2);
    // A postfix `!`, `++` or `--`, a closing bracket and a property named like a keyword end an operand.
    expect(count(".ts", ["const share = count! / total; const glob = \"src/**/*.ts\";", "a();", "b();", "c();"])).toBe(4);
    expect(count(".ts", ["const half = total! / 2 + \"a/b\" + \"/*\";", "a();"])).toBe(2);
    expect(count(".ts", ["const x = i++ / 2; /* one", "two */", "y();"])).toBe(2);
    expect(count(".ts", ["const x = i-- / 2; /* one", "two */", "y();"])).toBe(2);
    expect(count(".ts", ["const x = o.in / 2; /* one", "two */", "y();"])).toBe(2);
    expect(count(".ts", ["const x = list[0] / 2; /* one", "two */", "y();"])).toBe(2);
    // JSX closing tags and self-closing elements are not regular expressions.
    expect(count(".tsx", ["const e = <b>x</b>; /* one", "two */", "y();"])).toBe(2);
    expect(count(".tsx", ["const e = <A x={1} />; /* one", "two */", "y();"])).toBe(2);
    // An arrow body and a keyword before a prefix `!` start an expression, so these are regular expressions.
    expect(count(".ts", ["const isRooted = (s: string) => /^\\/*/.test(s);", "a();", "b();", "c();"])).toBe(4);
    expect(count(".ts", ["function f(s) {", "  return !/^\\/*/.test(s);", "}", "a();"])).toBe(4);
    expect(count(".ts", ["const f = (s: string) => /`/.test(s);", "// comment"])).toBe(1);
    // A React component in a .js file is read with JSX.
    expect(count(".js", ["const e = <div>a/b</div>; /* one", "two */", "y();"])).toBe(2);
    // Plain JavaScript is read with JSX, as TypeScript reads it, so a glob in JSX text opens no comment.
    expect(count(".js", ["export const Help = () => <p>Put sources in src/*.js</p>;", "a();", "/** end */", "b();"])).toBe(3);
    expect(count(".mjs", ["export const Help = () => <p>Put sources in src/*.js</p>;", "a();", "/** end */", "b();"])).toBe(3);
    // A left shift written without spaces is an operator, not the start of a JSX element.
    expect(count(".js", ["function rotl(x, n) {", "  return (x<<n) | (x>>>(32-n));", "}"])).toBe(3);
    expect(count(".cjs", ["const mask = 1<<bit;", "a();"])).toBe(2);
    expect(count(".tsx", ["let k = 1; k<<=bits;", "a();"])).toBe(2);
    // A regular expression inside JSX is read only when the file is read with JSX.
    expect(count(".js", ["const e = <div>{/\\/*/.test(s)}</div>;", "a();", "b();"])).toBe(3);
    expect(count(".tsx", ["const e = <div>{/\\/*/.test(s)}</div>;", "a();", "b();"])).toBe(3);
    expect(count(".jsx", ["const e = <div>{/\\/*/.test(s)}</div>;", "a();", "b();"])).toBe(3);
    // A comment between JSX attributes is read, so a regular expression elsewhere in the file still is.
    expect(count(".tsx", ["const t = (p: string) => p.replace(/\\/*$/, \"\");", "const b = (", "  <Foo", "    // read aloud", "    label=\"ok\"", "    /* or", "       this */", "    x={1}", "  />", ");", "a();"])).toBe(8);
    // Comments inside JSX braces and template substitutions are comments.
    expect(count(".tsx", ["export const A = () => (", "  <div>", "    {/*", "      long", "      note", "    */}", "  </div>", ");"])).toBe(6);
    expect(count(".ts", ["const s = `${", "  // note", "  x", "}`;"])).toBe(3);
    // A prefix `!` still starts an expression.
    expect(count(".ts", ["if (!/\\/*/.test(s)) x();", "y();"])).toBe(2);
  });
});
