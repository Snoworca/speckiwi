import type * as WorkspaceParser from "../../../src/core/parser/workspace-parser.js";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-353 AC-4 — a mention the list does not name appears between the first check and the
// write: the call is refused and never moved to another number. The window is made deterministic as in
// the FR-NODE-312 AC-5 test: with skipLock, add_requirement parses three times, and the new mention lands
// right after the second parse returns, so only the re-read before the write can see it.

const SPEC = "docs/spec/10.product-architecture.srs.md";
const race = vi.hoisted(() => ({ calls: 0, inject: undefined as undefined | (() => Promise<void>) }));

vi.mock("../../../src/core/parser/workspace-parser.js", async (importOriginal) => {
  const original = await importOriginal<typeof WorkspaceParser>();
  return {
    ...original,
    parseWorkspace: async (...args: Parameters<typeof original.parseWorkspace>) => {
      const parsed = await original.parseWorkspace(...args);
      race.calls += 1;
      if (race.calls === 2 && race.inject) await race.inject();
      return parsed;
    }
  };
});

const { addRequirement } = await import("../../../src/core/mutation/add-requirement.js");
const { resolveProjectRoot } = await import("../../../src/core/project-root.js");

describe("FR-NODE-353 AC-4 — an unlisted mention that appears before the write", () => {
  it("FR-NODE-353 AC-4: is refused with in-use, names the new mention, and writes no block under any number", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const specPath = path.join(rootPath, SPEC);
    const original = await readFile(specPath, "utf8");
    await writeFile(specPath, original.replace("Mutation tests need a stable target.", "Mutation tests need a stable target. FR-ARCH-090 follows."), "utf8");
    race.calls = 0;
    race.inject = async () => {
      race.inject = undefined;
      const text = await readFile(specPath, "utf8");
      await writeFile(specPath, text.replace("- [ ] AC-2: Evidence can be added.", "- [ ] AC-2: Evidence can be added, as FR-ARCH-090 does."), "utf8");
    };
    const result = await addRequirement(await resolveProjectRoot(rootPath), {
      type: "functional",
      scope: "ARCH",
      target: "v1.0.0",
      title: "Chosen id",
      statement: "SpecKiwi SHALL keep the requirement.",
      acceptanceCriteria: ["The requirement can be listed."],
      stability: "evolving",
      requirementId: "FR-ARCH-090",
      acceptMentions: [`${SPEC}:50`],
      skipLock: true
    });
    expect(race.calls, "the re-read before the write ran").toBeGreaterThanOrEqual(3);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("MUTATION_DENIED");
    expect(result.error?.message).toContain(`Not accepted: ${SPEC}:55 (not listed in acceptMentions).`);
    const headings = (await readFile(specPath, "utf8")).split(/\r?\n/).filter((line) => line.startsWith("### FR-ARCH-"));
    expect(headings).toEqual(["### FR-ARCH-001 — Mutable requirement"]);
  });
});
