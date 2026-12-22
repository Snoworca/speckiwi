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
    ["a later comparison with an object", "export const READ = a < b, WRITE = c > { x }, EXEC = 1;"],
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

describe("FR-NODE-252 AC-3 the keys of a CommonJS object with method modifiers", () => {
  // @req FR-NODE-252 AC-3
  it("reports a removed async method by its name", () => {
    const result = preservationRowsFor({
      status: "modified",
      path: "src/api.cjs",
      base: { text: "module.exports = { async load(id) {}, async save(id) {} };\n" },
      head: { text: "module.exports = { async load(id) {} };\n" }
    });
    expect(result).toEqual({ rows: [{ kind: "existing-public-contract-change", path: "src/api.cjs", symbol: "save", change: "removed" }], unchecked: [] });
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["an async method", "async n(a) {}", { n: "( a )" }],
    ["a generator method", "*n(a) {}", { n: "( a )" }],
    ["an async generator method", "async *n(a) {}", { n: "( a )" }],
    ["an async method with a quoted key", "async 'n'(a) {}", { n: "( a )" }],
    ["a getter", "get n() { return 1; }", { n: "get ( )" }],
    ["a getter and a setter", "get n() { return 1; }, set n(v) {}", { n: "get ( ) ; set ( v )" }],
    ["methods named like the modifiers", "async() {}, get(k) {}, set(k, v) {}", { async: "( )", get: "( k )", set: "( k , v )" }],
    ["values under keys named like the modifiers", "async: 1, get: (k) => k", { async: "", get: "( k )" }],
    ["shorthand keys named like the modifiers", "async, get, set", { async: "", get: "", set: "" }],
    ["a last shorthand key named like a modifier", "n, async", { n: "", async: "" }]
  ])("reads %s", (_title, entries, expected) => {
    expect(surface(`module.exports = { ${entries} };`)).toEqual(expected);
  });

  // @req FR-NODE-252 AC-3
  it("does not read an object with a computed or private-looking key after a modifier", () => {
    expect(surface("module.exports = { async [key]() {} };")).toBeNull();
    expect(surface("module.exports = { get [key]() { return 1; } };")).toBeNull();
  });
});

describe("FR-NODE-252 AC-3 a closing bracket written against the next token", () => {
  // @req FR-NODE-252 AC-3
  it.each([
    ["an annotation", "export let A: Map<string, number>= x, B = 1;", { A: ": Map < string , number >", B: "" }],
    ["a nested annotation", "export let A: Map<string, Set<number>>= x, B = 1;", { A: ": Map < string , Set < number > >", B: "" }],
    ["a class property", "export class K { p: Map<string, number>= x; q = 1 }", { K: " { p : Map < string , number > ; q }" }],
    ["an arrow function's return type", "export const A = (a: T): Map<string, number>=> a, B = 1;", { A: "= ( a : T ) : Map < string , number >", B: "" }]
  ])("reads %s", (_title, text, expected) => {
    expect(surface(text)).toEqual(expected);
  });

  // @req FR-NODE-252 AC-3
  it("still reads `>=` in a value as a comparison", () => {
    expect(names("export const A = a < b, B = c >= d, C = 1;")).toEqual(["A", "B", "C"]);
    expect(names("module.exports = { a: x < y, b: z >= w, c: 1 };")).toEqual(["a", "b", "c"]);
    expect(surface("export const f = (a = b >= c, d: T) => a, B = 1;")).toEqual({ f: "= ( a = b > = c , d : T )", B: "" });
  });
});

describe("FR-NODE-252 AC-3 a line break that ends a statement without a semicolon", () => {
  // @req FR-NODE-252 AC-3
  it.each([
    ["a name", "export let A = a < b, B\nc > d\n"],
    ["a string", "export let A = a < 'b', B\nc > d\n"],
    ["a prefix operator", "export let A = a < b, B\n!c > d\n"],
    ["an increment", "export let A = a < b, B\n++c > d\n"],
    ["a call", "export let A = 1, B = f()\ng(), hidden = 2\n"],
    ["a property named like an operator word", "export let A = 1, B = o.new\ng(), hidden = 2\n"],
    ["an object", "export let A = 1, B = { x }\ng = 1, hidden = 2\n"],
    ["a non-null assertion", "export let A = 1, B = x!\ng(), hidden = 2\n"],
    ["a postfix increment", "export let A = 1, B = x++\ng(), hidden = 2\n"],
    ["type arguments", "export let A = 1, B: Set<string>\ng(), hidden = 2\n"],
    ["type arguments spread over lines", "export let A = 1, B = x as Map<\n  string,\n  number\n>\n++g, hidden = 2\n"]
  ])("keeps the names before the next line that follows %s", (_title, text) => {
    expect(names(text)).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a type operator", "export let A: Map<\n  keyof\n  T,\n  readonly\n  string[]\n>, B = 1"],
    ["a heritage bound", "export const A = <\n  T\n  extends X,\n  U\n>(a: T) => a, B = 1"],
    ["an `as` on the next line", "export const A = x\n  as Map<string, number>, B = 1"],
    ["an `instanceof` on the next line", "export const A = x\n  instanceof Y, B = 1"],
    ["a type assertion", "export const A = <Set<string>>\n  x, B = 1"],
    ["a tagged template", "export const A = tag\n  `x`, B = 1"],
    ["a negated value on the next line", "export const A = !\n  x, B = 1"],
    ["a `new` before its class", "export const A = new\n  Map<string, number>(), B = 1"]
  ])("does not end a statement at %s", (_title, text) => {
    expect(names(text)).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it("reads each overload of a class method written without semicolons", () => {
    expect(surface("export class K {\n  m(a: string): void\n  m(a: number): void\n  m(a: any) {}\n}")).toEqual({
      K: " { m ( a : string ) : void ; m ( a : number ) : void ; m ( a : any ) }"
    });
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a type alias", "export type A = Set<string>"],
    ["a default export", "export default x as Set<string>"],
    ["an annotated variable", "export let A: Set<string>"]
  ])("leaves the next statement out of the signature of %s", (_title, text) => {
    expect(surface(`${text}\ng(1)\n`)).toEqual(surface(`${text}\nh(2)\n`));
    expect(surface(`${text}\ng(1)\n`)).not.toBeNull();
  });
});

describe("FR-NODE-252 AC-3 a line break is judged by whether a type or a value stands there", () => {
  // @req FR-NODE-252 AC-3
  it.each([
    ["two comparisons joined by &&", "export const A = i < n && total >\n  limit, B = 1;"],
    ["two comparisons joined by ||", "export const A = i < n || total >\n  limit, B = 1;"],
    ["a sum between two comparisons", "export const A = i < n + total >\n  limit, B = 1;"],
    ["an equality between two comparisons", "export const A = i < n === total >\n  limit, B = 1;"],
    ["a conditional value between two comparisons", "export const A = i < n ? a : total >\n  limit, B = 1;"],
    ["void before its value", "export const A = void\n  0, B = 1;"],
    ["two shifts", "export const A = v << BITS >>\n  BITS, B = 1;"],
    ["two shifts joined by |", "export const A = x << n | x >>\n  n2, B = 1;"]
  ])("keeps the names after %s over a line break", (_title, text) => {
    expect(names(text)).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it("keeps the CommonJS keys after two comparisons over a line break", () => {
    expect(names("module.exports = {\n  inRange: value < upper && value >\n    lower,\n  other(a) {},\n  third: void\n    0,\n  last: 1\n};")).toEqual(["inRange", "other", "third", "last"]);
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a type alias", "export type A = string"],
    ["an array type alias", "export type A = string[]"],
    ["a type alias with type arguments", "export type A = Set<string>"],
    ["a type query", "export type A = typeof x"],
    ["an annotated variable", "export let A: Foo"],
    ["an overload's return type", "export function A(a: string): void"]
  ])("leaves a next line that opens a bracket out of the signature of %s", (_title, text) => {
    for (const next of ["(window as any).foo = ", "[1, 2].x = "]) {
      expect(surface(`${text}\n${next}1\n`)).not.toBeNull();
      expect(surface(`${text}\n${next}1\n`)).toEqual(surface(`${text}\n${next}2\n`));
      expect(surface(`${text}\n${next}1\n`)).toEqual(surface(`${text};\n${next}1\n`));
    }
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a function type after its operator", "export type A =\n  (a: T) => void", { A: "= ( a : T ) => void" }],
    ["a generic function type", "export type A = <T>\n  (a: T) => void", { A: "= < T > ( a : T ) => void" }],
    ["a constructor type", "export type A = new\n  (a: T) => U", { A: "= new ( a : T ) => U" }],
    ["a union that opens a group", "export type A = B |\n  (C | D)", { A: "= B | ( C | D )" }],
    ["a generic function type as a type argument", "export let A: Set<<T>(a: T) => void>, B = 1", { A: ": Set < < T > ( a : T ) => void >", B: "" }],
    ["a tuple", "export type A = readonly\n  [B, C]", { A: "= readonly [ B , C ]" }],
    ["a conditional type in a list", "export let A: Set<T extends U ? V : W>, B = 1", { A: ": Set < T extends U ? V : W >", B: "" }]
  ])("reads the whole of %s", (_title, text, expected) => {
    expect(surface(text)).toEqual(expected);
  });

  // @req FR-NODE-252 AC-3
  it("continues a call and an index of a value on the next line", () => {
    expect(names("export const A = f\n  (1), B = g\n  [0], C = 1")).toEqual(["A", "B", "C"]);
  });

  // @req FR-NODE-252 AC-3
  it.each([
    ["a function type", "x as (a: T, b: U) => void"],
    ["a union", "x as T | void"],
    ["type arguments before it", "x as Map<K, V> | void"],
    ["`satisfies`", "x satisfies void"]
  ])("ends a statement after an asserted type that ends in void: %s", (_title, value) => {
    expect(names(`export let A = 1, B = ${value}\ng(), hidden = 2\n`)).toEqual(["A", "B"]);
  });

  // @req FR-NODE-252 AC-3
  it("continues a value after void although an earlier declarator asserts a type", () => {
    expect(names("export let A = x as T, B = () => void\n  g(), C = 1")).toEqual(["A", "B", "C"]);
    expect(names("export let A = f(x as T) || void\n  g(), C = 1")).toEqual(["A", "C"]);
  });

  // @req FR-NODE-252 AC-3
  it("does not take a brace of the next statement for an overload's body", () => {
    const overload = "export function A(a: string): void";
    expect(surface(`${overload}\n(window as any).f = function () { g(); }\n`)).toEqual(surface(`${overload};\n(window as any).f = function () { g(); }\n`));
  });

  // @req FR-NODE-252 AC-3
  it("ends a statement after `as const`", () => {
    expect(names("const a = [1] as const\nmodule.exports = { a, b: 1 }")).toEqual(["a", "b"]);
    expect(names("export let A = 1, B = [1] as const\ng(), hidden = 2\n")).toEqual(["A", "B"]);
  });
});
