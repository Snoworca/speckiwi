import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";

// @req IR-CLI-126 — `edit-requirement --help` listed only scalar fields, so a session looking for a
// way to rewrite a Rationale on the command line found none, although append-note does it.

async function help(argv: string[]): Promise<string> {
  const pipes = { stdout: new PassThrough(), stderr: new PassThrough() };
  expect(await main(argv, pipes)).toBe(0);
  return pipes.stdout.read()?.toString() ?? "";
}

describe("IR-CLI-126 AC-1 — edit-requirement points prose sections at append-note --mode replace", () => {
  it("IR-CLI-126 AC-1: edit-requirement --help names append-note --section <section> --mode replace for the Rationale", async () => {
    const flat = (await help(["edit-requirement", "--help"])).replace(/\s+/g, " ");
    expect(flat).toMatch(/Rationale/);
    expect(flat).toContain("append-note --section <section> --mode replace");
  });

  it("IR-CLI-126 AC-1: the top-level help lists edit-requirement with that description", async () => {
    const line = (await help(["--help"])).split("\n").find((entry) => /^\s+edit-requirement\b/.test(entry)) ?? "";
    expect(line).toMatch(/append-note/);
  });
});
