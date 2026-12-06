import { Readable } from "node:stream";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { copyFixtureWorkspace } from "../fixtures/fixture-utils.js";

// FR-NODE-344 AC-5 — Windows PowerShell 5.1, with the console on code page 65001, writes a UTF-8 byte
// order mark before text it pipes to a program. The repair call FR-NODE-344 AC-1 gives goes in on
// stdin, so a mark read as the first character of the JSON made that call fail from that shell.

const TARGET_ID = "FR-ARCH-001";
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

async function withStdin<T>(bytes: Buffer, body: () => Promise<T>): Promise<T> {
  const original = process.stdin;
  const fake = Readable.from([bytes]) as unknown as NodeJS.ReadStream;
  (fake as unknown as { isTTY: boolean }).isTTY = false;
  Object.defineProperty(process, "stdin", { value: fake, configurable: true });
  try {
    return await body();
  } finally {
    Object.defineProperty(process, "stdin", { value: original, configurable: true });
  }
}

async function updateStatusFromStdin(bytes: Buffer): Promise<{ code: number; stdout: string }> {
  const root = await copyFixtureWorkspace("mutation-target");
  const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
  const code = await withStdin(bytes, () => main(["--root", root, "update-status", "--input-json", "-", "--json"], streams));
  return { code, stdout: streams.stdout.read()?.toString() ?? "" };
}

const payload = JSON.stringify({ id: TARGET_ID, status: "implemented", dryRun: true });

describe("FR-NODE-344 AC-5 — stdin JSON piped from Windows PowerShell 5.1", () => {
  // @req FR-NODE-344 AC-5
  it("drops one byte order mark at the start of stdin and reads the object", async () => {
    const answer = await updateStatusFromStdin(Buffer.concat([BOM, Buffer.from(payload, "utf8")]));
    expect(answer.code, answer.stdout).toBe(0);
    expect(answer.stdout).toContain(`"id":"${TARGET_ID}"`);
  });

  // @req FR-NODE-344 AC-5
  it("keeps a mark that is not at the start: the text is then not JSON", async () => {
    const answer = await updateStatusFromStdin(Buffer.concat([Buffer.from(" ", "utf8"), BOM, Buffer.from(payload, "utf8")]));
    expect(answer.code).not.toBe(0);
  });
});
