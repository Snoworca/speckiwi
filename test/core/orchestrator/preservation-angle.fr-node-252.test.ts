import { describe, expect, it } from "vitest";
import { exportSurface } from "../../../src/core/orchestrator/js-export-surface.js";
import { lexJsSource } from "../../../src/core/orchestrator/js-source-lexer.js";
import { preservationRowsFor } from "../../../src/core/orchestrator/preservation.js";

// A `<` in an initializer is a comparison or a shift unless a type-argument list closes it. Reading
// one as an opening bracket hid every later name of the list, so deleting that name passed (#93).

function surface(text: string, jsx = false): Record<string, string> | null {
  const source = lexJsSource(text, { jsx });
  if (source === null) throw new Error("does not lex");
  const read = exportSurface(source);
  return read === null ? null : Object.fromEntries(read);
}

const names = (text: string, jsx = false): string[] => Object.keys(surface(text, jsx) ?? {});

describe("FR-NODE-252 AC-3 a `<` operator in an initializer", () => {
  // @req FR-NODE-252 AC-3
  it.each(["ts", "tsx", "mts", "js", "jsx", "cjs"])("reports a name removed after a shift or comparison in a .%s file", (extension) => {
    for (const value of ["1 << 4", "1<<4", "x < n", "x<n", "x! < n"]) {
      const result = preservationRowsFor({
        status: "modified",
        path: `src/flags.${extension}`,
        base: { text: `export const MASK = ${value}, FLAG = 2;\n` },
        head: { text: `export const MASK = ${value};\n` }
      });
      expect(result, value).toEqual({
        rows: [{ kind: "existing-public-contract-change", path: `src/flags.${extension}`, symbol: "FLAG", change: "removed" }],
        unchecked: []
      });
    }
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["bit flags", "export const READ = 1 << 0, WRITE = 1 << 1, EXEC = 1 << 2;"],
    ["a later `>` in another declarator", "export const READ = a < b, WRITE = c > (d), EXEC = 1;"],
    ["a later `>>`", "export const READ = a << b, WRITE = c >> d, EXEC = 1;"],
    ["a later arrow function comparing", "export const READ = a < b, WRITE = (z) => z > 1, EXEC = 1;"],
    ["a later annotation with type arguments", "export let READ = a < b, WRITE: Map<string, number>, EXEC = 1;"],
    ["a `>` in the next statement", "export let READ = a < b, WRITE, EXEC;\nc > d;"],
    ["a later ternary whose condition compares with a group", "export const READ = a < b, WRITE = c > (d) ? 1 : 2, EXEC = 1;"],
    ["a later ternary branch comparing with a group", "export const READ = a < b, WRITE = q ? c > (d) : e, EXEC = 1;"],
    ["a comparison after an `as` type", "export const READ = a satisfies Array<Foo> < 1, WRITE = x > y, EXEC = 1;"],
    ["a comparison of a name that is also a keyword", "export const READ = of < 1, WRITE = x > y, EXEC = 1;"],
    ["a ternary around the comparison", "export const READ = a < b ? 1 : 2, WRITE = c > d ? 1 : 2, EXEC = 1;"]
  ])("reads every name of a list: %s", (_title, text) => {
    expect(names(text)).toEqual(["READ", "WRITE", "EXEC"]);
  });

  // @req FR-NODE-252 AC-3
  it("reads every key of a CommonJS object whose values compare", () => {
    expect(names("module.exports = { a: x < y, b: z > w, c: 1 << 2, d: q ? r < s : t, e: 1 > 0 };")).toEqual(["a", "b", "c", "d", "e"]);
    expect(names("module.exports = { a: x < y, b: q ? c > d : e, f: 1 };")).toEqual(["a", "b", "f"]);
  });

  // @req FR-NODE-252 AC-3
  it("reads the class member after an initializer that compares, with no semicolons", () => {
    const text = "export class Box {\n  small = size < 3\n  mask = 1 << 4\n  label: string\n  big = size > 3\n}\n";
    expect(surface(text)).toEqual({ Box: " { small ; mask ; label : string ; big }" });
  });
});

describe("FR-NODE-252 AC-3 a `<` that opens type arguments or type parameters", () => {
  // @req FR-NODE-252 AC-3
  it.each([
    ["a constructor call", "export const A = new Map<string, number>(), B = 1;"],
    ["nested type arguments", "export const A = new Map<string, Map<string, number>>(), B = 1;"],
    ["a function type argument", "export const A = make<(a: number, b?: string) => void, string>(), B = 1;"],
    ["a conditional type argument", "export const A = make<T extends string ? 1 : 2, string>(), B = 1;"],
    ["an `as` type", "export const A = value as Map<string, number>, B = 1;"],
    ["a type assertion", "export const A = <Map<string, number>>value, B = 1;"],
    ["a generic arrow function with defaults", "export const A = <T = string, U = number>(a: T, b: U) => a, B = 1;"]
  ])("keeps the comma inside: %s", (_title, text) => {
    expect(names(text)).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["an async arrow function", "export const f = async <T = unknown, U = string>(a: T): Promise<U> => g(a);", "= < T = unknown , U = string > ( a : T ) : Promise < U >"],
    ["an arrow function", "export const f = <T = unknown, U = string>(a: T) => g(a);", "= < T = unknown , U = string > ( a : T )"],
    ["a function expression", "export const f = function <T = A, U = B>(a: T): U { return g(a); };", "= < T = A , U = B > ( a : T ) : U"],
    ["a CommonJS method", "module.exports = { f<T = A, U = B>(a: T) { return a; } };", "< T = A , U = B > ( a : T )"],
    ["a CommonJS async arrow function", "module.exports = { f: async <T = A, U = B>(a: T) => a };", "< T = A , U = B > ( a : T )"],
    ["a function type inside type arguments", "export let f: Rec<<T = A, U = B>(a: T) => U, string> = x;", ": Rec < < T = A , U = B > ( a : T ) => U , string >"],
    ["a later function type argument", "export let f: Map<string, <T = A>(a: T) => T> = x;", ": Map < string , < T = A > ( a : T ) => T >"]
  ])("reads the whole signature of type parameters with defaults: %s", (_title, text, signature) => {
    const read = surface(text) ?? {};
    expect(Object.keys(read)).toEqual(["f"]);
    expect(read["f"]).toBe(signature);
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a class expression with a heritage bound", "export const A = () => class<T = X, U extends X = Y> {}, B = (q: number) => q;"],
    ["a class expression with a superclass", "export const A = (Base: Ctor) => class Box<T = X, U = Y> extends Base {}, B = 1;"],
    ["a class expression with an interface", "export const A = () => class Box<T = X, U = Y> implements I {}, B = 1;"],
    ["an import type on its own line", 'export const A: Map<\n  string,\n  import("./a").B\n> = new Map(), B = 1;'],
    ["an import type opening the list", 'export const A: Set<\n  import("./a").B\n> = new Set(), B = 1;'],
    ["a const type parameter on its own line", "export const A = <\n  T,\n  const U extends X\n>(a: T) => a, B = 1;"],
    ["an abstract constructor type on its own line", "export const A = mk<\n  X,\n  abstract new () => Y\n>(1), B = 1;"]
  ])("reads every name around %s", (_title, text) => {
    expect(names(text)).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a closing parenthesis", "export const A = f()\nconst hidden = 1, inner = 2\nexport const B = 1"],
    ["a property named like an operator word", "export const A = o.as\nconst hidden = 1, inner = 2\nexport const B = 1"]
  ])("ends a statement without a semicolon at the line break after %s", (_title, text) => {
    expect(names(text)).toEqual(["A", "B"]);
    expect(names(text.replace("const hidden", "import x, { y } from 'z'\nconst hidden"))).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it("reads the whole type of a member whose type parameter starts a line with const", () => {
    const read = surface("export class K {\n  p: <\n    T,\n    const U = A\n  >(a: T) => T = x;\n}") ?? {};
    expect(read["K"]).toContain("p : < T , const U = A > ( a : T ) => T");
  });

  // @req FR-NODE-252 AC-3
  it("reads a statement with thousands of comparisons in one pass", () => {
    const text = `export const A = ${"x<1||".repeat(20_000)}0, B = 1;`;
    const source = lexJsSource(text);
    const started = performance.now();
    expect([...(exportSurface(source as NonNullable<typeof source>) ?? new Map()).keys()]).toEqual(["A", "B"]);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  // @req FR-NODE-252 AC-3
  it("keeps an annotation and a member type with type arguments whole", () => {
    expect(surface("export const f: <T = string, U = number>(a: T) => Map<T, U> = g, B = 1;")).toEqual({
      f: ": < T = string , U = number > ( a : T ) => Map < T , U >",
      B: ""
    });
    expect(surface("export class Box {\n  table: Map<\n    string,\n    number\n  > = new Map<string, number>()\n  next = 1\n}\n")).toEqual({
      Box: " { table : Map < string , number > ; next }"
    });
  });
});
