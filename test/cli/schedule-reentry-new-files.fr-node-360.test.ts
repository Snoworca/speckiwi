import { describe, expect, it } from "vitest";
import { rawGit } from "../core/orchestrator/support/git-fixture.js";
import { writeUnder } from "../core/orchestrator/sds-fixtures.js";
import { firstLineFor, GRAPH, JOURNAL, orchestrate, RUN, waveLine, workGraphWorkspace, type RequirementSpec } from "./wave-graph-fixtures.js";

// @req FR-NODE-360 — a file a wave declared new and then landed is not refused when that wave is
// planned again.
//
// Reported 2026-12-17 (#81): after a wave's worker created its two declared-new files and the host
// integrated them, an ac-change re-entry of the same wave was refused as declared-new-exists, and
// dropping the marker changed the declaration digest, so the re-entry had no admissible route.

const A: RequirementSpec = { id: "FR-ARCH-001", acs: [{ n: 1 }] };
const NEW_FILE = "fixtures/catalog/108-en.json";
const TRACKED = { "fixtures/catalog/106-en.json": "{}\n" };

interface Repo {
  root: string;
  base: string;
}

/** A repository at its first dispatch base, with a graph whose one node declares NEW_FILE new. */
async function repository(): Promise<Repo> {
  const { root } = await workGraphWorkspace({ requirements: [A], noJournal: true, files: TRACKED });
  await rawGit(root, "init", "--initial-branch", "main");
  await rawGit(root, "config", "user.name", "Reentry Fixture");
  await rawGit(root, "config", "user.email", "reentry@example.invalid");
  await rawGit(root, "config", "commit.gpgsign", "false");
  await rawGit(root, "config", "core.autocrlf", "false");
  await rawGit(root, "add", "--", ".");
  await rawGit(root, "commit", "-m", "base");
  await writeUnder(root, "files.json", JSON.stringify({ "FR-ARCH-001": [{ path: NEW_FILE, new: true }] }));
  const proposed = await orchestrate(root, ["wave", "propose", "--target", "v1.0.0", "--files", "files.json", "--run-id", RUN]);
  expect(proposed.exit, JSON.stringify(proposed.payload)).toBe(0);
  const graphText = `${JSON.stringify(proposed.payload.graph, null, 2)}\n`;
  await writeUnder(root, GRAPH, graphText);
  await writeUnder(root, JOURNAL, `${JSON.stringify(firstLineFor(graphText))}\n`);
  return { root, base: await rawGit(root, "rev-parse", "HEAD") };
}

async function journal(root: string, lines: readonly Record<string, unknown>[]): Promise<void> {
  const graphText = await import("node:fs/promises").then((fs) => fs.readFile(`${root}/${GRAPH}`, "utf8"));
  await writeUnder(root, JOURNAL, [firstLineFor(graphText), ...lines].map((line) => `${JSON.stringify(line)}\n`).join(""));
}

const dispatched = (base: string) => waveLine(1, "in_progress", { phase: "worker", isolation: { base_sha: base } });

function trailers(run: string, wave: string): string {
  return `Orch-Run: ${run}\nOrch-Wave: ${wave}\nOrch-Stage: 1\nOrch-Lane: ${run}-wave-1`;
}

async function land(root: string, message: readonly string[], text = "{\"landed\": true}\n"): Promise<string> {
  await writeUnder(root, NEW_FILE, text);
  await rawGit(root, "add", "--", NEW_FILE);
  await rawGit(root, "commit", "-m", "add the catalog file", ...message.flatMap((paragraph) => ["-m", paragraph]));
  return rawGit(root, "rev-parse", "HEAD");
}

const schedule = (root: string) => orchestrate(root, ["schedule", "waves", "--waves", GRAPH, "--run-id", RUN, "--dry-run"]);

function refusedAsExisting(run: { exit: number; payload: Record<string, unknown> }): void {
  expect(run.exit).toBe(2);
  expect(run.payload.gate).toBe("files-not-grounded");
  expect(run.payload.violations).toEqual([expect.objectContaining({ path: NEW_FILE, verdict: "declared-new-exists" })]);
}

describe("FR-NODE-360 AC-1 — a re-entered wave plans over the new file it landed", { timeout: 240_000 }, () => {
  it("FR-NODE-360 AC-1: the file this run's wave added after its first dispatch base plans, and the lock is the first dispatch's", async () => {
    const { root, base } = await repository();
    await journal(root, [dispatched(base)]);
    const first = await schedule(root);
    expect(first.exit, JSON.stringify(first.payload)).toBe(0);

    const commit = await land(root, [trailers(RUN, "1")]);
    await journal(root, [dispatched(base), waveLine(1, "in_progress", { phase: "worker", isolation: { base_sha: commit } })]);
    const again = await schedule(root);

    expect(again.exit, JSON.stringify(again.payload)).toBe(0);
    expect(again.payload.landedNewFiles).toEqual([{ wave: "wave-1", path: NEW_FILE, commit }]);
    // The declaration is untouched, so its digest — and the lock built over it — is the first dispatch's.
    expect(again.payload.lock).toEqual(first.payload.lock);
  });

  it("FR-NODE-360 AC-1: a trailer naming the wave as wave-1 counts as the same wave", async () => {
    const { root, base } = await repository();
    await land(root, [trailers(RUN, "wave-1")]);
    await journal(root, [dispatched(base)]);

    const again = await schedule(root);

    expect(again.exit, JSON.stringify(again.payload)).toBe(0);
  });

  it("FR-NODE-360 AC-1: a wave that has not landed the file reports no landed new file", async () => {
    const { root, base } = await repository();
    await journal(root, [dispatched(base)]);

    const run = await schedule(root);

    expect(run.exit, JSON.stringify(run.payload)).toBe(0);
    expect(run.payload.landedNewFiles).toEqual([]);
  });
});

describe("FR-NODE-360 AC-2 — every other existing new file is still refused", { timeout: 240_000 }, () => {
  it("FR-NODE-360 AC-2: a file another run added is refused", async () => {
    const { root, base } = await repository();
    await land(root, [trailers("r2", "1")]);
    await journal(root, [dispatched(base)]);
    refusedAsExisting(await schedule(root));
  });

  it("FR-NODE-360 AC-2: a file another wave of this run added is refused", async () => {
    const { root, base } = await repository();
    await land(root, [trailers(RUN, "2")]);
    await journal(root, [dispatched(base)]);
    refusedAsExisting(await schedule(root));
  });

  it("FR-NODE-360 AC-2: a file added by a commit with no Orch trailers is refused", async () => {
    const { root, base } = await repository();
    await land(root, []);
    await journal(root, [dispatched(base)]);
    refusedAsExisting(await schedule(root));
  });

  it("FR-NODE-360 AC-2: a wave with no recorded dispatch base is judged as a first dispatch", async () => {
    const { root } = await repository();
    await land(root, [trailers(RUN, "1")]);
    refusedAsExisting(await schedule(root));
  });

  it("FR-NODE-360 AC-2: a file present at the wave's first dispatch base is refused", async () => {
    const { root } = await repository();
    await land(root, [trailers(RUN, "1")]);
    const base = await rawGit(root, "rev-parse", "HEAD");
    await journal(root, [dispatched(base)]);
    refusedAsExisting(await schedule(root));
  });

  it("FR-NODE-360 AC-2: a file present at the base stays refused even when this wave removed and added it again", async () => {
    const { root } = await repository();
    await land(root, []);
    const base = await rawGit(root, "rev-parse", "HEAD");
    await rawGit(root, "rm", "-q", "--", NEW_FILE);
    await rawGit(root, "commit", "-m", "remove the catalog file", "-m", trailers(RUN, "1"));
    await land(root, [trailers(RUN, "1")], "{\"again\": true}\n");
    await journal(root, [dispatched(base)]);
    refusedAsExisting(await schedule(root));
  });

  it("FR-NODE-360 AC-2: a file the wave added, removed, and something else added again is refused", async () => {
    const { root, base } = await repository();
    await land(root, [trailers(RUN, "1")]);
    await rawGit(root, "rm", "-q", "--", NEW_FILE);
    await rawGit(root, "commit", "-m", "remove the catalog file", "-m", trailers(RUN, "1"));
    await land(root, [trailers("r2", "1")], "{\"other\": true}\n");
    await journal(root, [dispatched(base)]);
    refusedAsExisting(await schedule(root));
  });
});
