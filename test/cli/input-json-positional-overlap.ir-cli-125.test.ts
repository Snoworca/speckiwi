import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";
import { snapshotTree } from "../support/discarded-target-fixture.js";

// @req IR-CLI-125 — a positional given both on the command line and as its --input-json key reached
// commander twice, which refused it with "too many arguments" and named neither the cause nor the fix.

const ID = "FR-ARCH-001";
const SPEC_FILE = "docs/spec/10.product-architecture.srs.md";
const ITEMS = [{ text: "WHEN a THE SYSTEM SHALL b." }, { text: "WHEN c THE SYSTEM SHALL d." }];

interface Envelope {
  ok?: boolean;
  error?: { code: string; message: string };
  value?: Record<string, unknown>;
  mutation?: unknown;
}

const originalStdin = process.stdin;

afterEach(() => {
  Object.defineProperty(process, "stdin", { value: originalStdin, configurable: true });
});

/** Runs `speckiwi <args> --input-json - --json` with `payload` on stdin. */
async function run(args: readonly string[], payload: Record<string, unknown>): Promise<{ code: number; envelope: Envelope }> {
  const fake = Readable.from([JSON.stringify(payload)]) as unknown as NodeJS.ReadStream;
  (fake as unknown as { isTTY: boolean }).isTTY = false;
  Object.defineProperty(process, "stdin", { value: fake, configurable: true });
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await main([...args, "--input-json", "-", "--json"], streams);
  return { code, envelope: JSON.parse(streams.stdout.read()?.toString() ?? "{}") as Envelope };
}

/** The envelope with the fixture's own path taken out, so two fixtures compare equal. */
function portable(envelope: Envelope, rootPath: string): string {
  return JSON.stringify(envelope).split(JSON.stringify(rootPath).slice(1, -1)).join("<root>");
}

describe("IR-CLI-125 AC-1 — the same value in both places is taken once", () => {
  const cases: Array<[string, string[], Record<string, unknown>]> = [
    ["replace-acceptance-criteria", ["replace-acceptance-criteria", ID, "--dry-run"], { items: ITEMS }],
    ["edit-requirement", ["edit-requirement", ID, "--dry-run"], { title: "Retitled" }],
    ["check-ac with its variadic criteria", ["check-ac", ID, "AC-1", "AC-2", "--dry-run"], {}]
  ];
  it.each(cases)("IR-CLI-125 AC-1: %s answers as the positional form alone does", async (_name, args, payload) => {
    const alone = await copyFixtureWorkspace("mutation-target");
    const both = await copyFixtureWorkspace("mutation-target");
    const expected = await run(["--root", alone, ...args], payload);
    expect(expected.code, JSON.stringify(expected.envelope)).toBe(0);
    const positionals = args.slice(1).filter((token) => !token.startsWith("--"));
    const keyed = { ...payload, id: positionals[0], ...(positionals.length > 1 ? { acIds: positionals.slice(1) } : {}) };
    const actual = await run(["--root", both, ...args], keyed);
    expect(actual.code, JSON.stringify(actual.envelope)).toBe(0);
    expect(portable(actual.envelope, both)).toBe(portable(expected.envelope, alone));
  });

  it("IR-CLI-125 AC-1: a positional given only as a JSON key lands in its declared place after one given on the command line", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const { code, envelope } = await run(["--root", rootPath, "check-ac", ID], { acIds: ["AC-2"] });
    expect(code, JSON.stringify(envelope)).toBe(0);
    expect(envelope.value).toMatchObject({ id: ID, acIds: ["AC-2"], checked: true });
    expect(await readFile(path.join(rootPath, SPEC_FILE), "utf8")).toMatch(/- \[x] AC-2:/);
  });
});

describe("IR-CLI-125 AC-1 — a command line that gives only the positionals the JSON leaves out still fills them", () => {
  const cases: Array<[string, string[], Record<string, unknown>, Record<string, unknown>]> = [
    ["update-status with its status on the line", ["update-status", "implemented", "--reason", "r"], { id: ID }, { id: ID, status: "implemented" }],
    ["edit-ac with its criterion on the line", ["edit-ac", "AC-1"], { id: ID, text: "Reworded" }, { id: ID, acId: "AC-1" }],
    ["check-ac with its criteria on the line", ["check-ac", "AC-1", "AC-2"], { id: ID }, { id: ID, acIds: ["AC-1", "AC-2"] }],
    ["check-ac with the id on the line and no criteria in the JSON", ["check-ac", ID, "AC-1"], { acIds: [] }, { id: ID, acIds: ["AC-1"] }],
    ["check-ac with the same criterion on the line and in the JSON", ["check-ac", "AC-1"], { id: ID, acIds: ["AC-1"] }, { id: ID, acIds: ["AC-1"] }],
    ["edit-ac with the same criterion on the line and in the JSON", ["edit-ac", "AC-1"], { id: ID, acId: "AC-1", text: "Reworded" }, { id: ID, acId: "AC-1" }],
    ["update-status with the same status on the line and in the JSON", ["update-status", "implemented", "--reason", "r"], { id: ID, status: "implemented" }, { id: ID, status: "implemented" }]
  ];
  it.each(cases)("IR-CLI-125 AC-1: %s", async (_name, args, payload, expected) => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const { code, envelope } = await run(["--root", rootPath, ...args, "--dry-run"], payload);
    expect(code, JSON.stringify(envelope)).toBe(0);
    expect(envelope.value).toMatchObject(expected);
  });
});

describe("IR-CLI-125 AC-1 — a variadic positional given in both places takes the values of both, as before", () => {
  const cases: Array<[string, string, string[], Record<string, unknown>]> = [
    ["check-ac AC-2 with acIds [AC-1]", "check-ac", ["AC-2"], { id: ID, acIds: ["AC-1"] }],
    ["check-ac AC-2 with acIds \"AC-1\"", "check-ac", ["AC-2"], { id: ID, acIds: "AC-1" }],
    ["check-ac AC-1 AC-2 with acIds [AC-1]", "check-ac", ["AC-1", "AC-2"], { id: ID, acIds: ["AC-1"] }],
    ["check-ac <id> AC-1 with acIds [AC-2]", "check-ac", [ID, "AC-1"], { id: ID, acIds: ["AC-2"] }],
    ["uncheck-ac AC-2 with acIds [AC-1]", "uncheck-ac", ["AC-2"], { id: ID, acIds: ["AC-1"] }]
  ];
  it.each(cases)("IR-CLI-125 AC-1: %s marks AC-1 and AC-2", async (_name, verb, line, payload) => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    if (verb === "uncheck-ac") expect((await run(["--root", rootPath, "check-ac", ID, "--all"], {})).code).toBe(0);
    const { code, envelope } = await run(["--root", rootPath, verb, ...line], payload);
    expect(code, JSON.stringify(envelope)).toBe(0);
    expect(envelope.value).toMatchObject({ id: ID, checked: verb === "check-ac" });
    expect([...((envelope.value?.acIds as string[]) ?? [])].sort()).toEqual(["AC-1", "AC-2"]);
    const box = verb === "check-ac" ? "x" : " ";
    const text = await readFile(path.join(rootPath, SPEC_FILE), "utf8");
    expect(text).toContain(`- [${box}] AC-1:`);
    expect(text).toContain(`- [${box}] AC-2:`);
  });
});

describe("IR-CLI-125 AC-2 — different values in the two places are refused and nothing is written", () => {
  const cases: Array<[string, string[], Record<string, unknown>, string, string, string]> = [
    ["replace-acceptance-criteria id", ["replace-acceptance-criteria", ID], { id: "FR-ARCH-002", items: ITEMS }, "id", ID, "FR-ARCH-002"],
    ["edit-requirement id", ["edit-requirement", ID], { id: "FR-ARCH-002", title: "Retitled" }, "id", ID, "FR-ARCH-002"],
    ["edit-ac criterion", ["edit-ac", ID, "AC-1"], { id: ID, acId: "AC-2", text: "Reworded" }, "acId", "AC-1", "AC-2"]
  ];
  it.each(cases)("IR-CLI-125 AC-2: %s", async (_name, args, payload, key, onLine, inJson) => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const before = await snapshotTree(rootPath);
    const { code, envelope } = await run(["--root", rootPath, ...args], payload);
    expect(code).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe("CLI_USAGE_ERROR");
    const message = envelope.error?.message ?? "";
    expect(message).toContain(`"${key}"`);
    expect(message).toContain(onLine);
    expect(message).toContain(inJson);
    expect(message).toMatch(/one place|only one/i);
    expect(await snapshotTree(rootPath)).toEqual(before);
  });
});

describe("IR-CLI-125 AC-3 — an option's value and the global --root value are not counted as positionals", () => {
  it("IR-CLI-125 AC-3: a --title value that looks like an id, and --root after the command, leave the JSON id the only positional", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const { code, envelope } = await run(["edit-requirement", "--title", "FR-ARCH-002", "--root", rootPath, "--dry-run"], { id: ID });
    expect(code, JSON.stringify(envelope)).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.value).toMatchObject({ id: ID });
    expect(JSON.stringify(envelope)).toContain("FR-ARCH-002");
  });
});

describe("IR-CLI-125 AC-4 — the help note says a positional goes in one place", () => {
  it("IR-CLI-125 AC-4: edit-requirement --help names the rule", async () => {
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    expect(await main(["edit-requirement", "--help"], streams)).toBe(0);
    const flat = (streams.stdout.read()?.toString() ?? "").replace(/\s+/g, " ");
    expect(flat).toMatch(/positional argument goes either on the command line or as its JSON key/);
  });
});
