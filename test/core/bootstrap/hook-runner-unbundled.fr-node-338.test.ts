import { existsSync } from "node:fs";
import type * as FsPromises from "node:fs/promises";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initProject } from "../../../src/core/bootstrap/init-project.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";

// @req FR-NODE-338 AC-3 — a package without its bundled runners once wrote an exit-0 stub in their
// place, which switched the gate off without a word (FR-NODE-183). The package's own runner files are
// made unreadable here, and only those: the project's files are read as usual.

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  const nodePath = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const bundledDir = nodePath.resolve(fileURLToPath(new URL("../../../docs/.kiwi/hooks/", import.meta.url)));
  const readFile = (async (file: Parameters<typeof actual.readFile>[0], ...rest: unknown[]) => {
    if (typeof file === "string" && nodePath.resolve(file).startsWith(bundledDir)) {
      throw Object.assign(new Error(`ENOENT: no such file or directory, open '${file}'`), { code: "ENOENT" });
    }
    return (actual.readFile as (...args: unknown[]) => unknown)(file, ...rest);
  }) as typeof actual.readFile;
  return { ...actual, readFile, default: { ...actual, readFile } };
});

describe("FR-NODE-338 AC-3 — without a bundled runner, init writes no stand-in", () => {
  it("FR-NODE-338 AC-3: neither runner is created and a warning names each one", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "speckiwi-hook-unbundled-"));
    await mkdir(path.join(root, ".git", "hooks"), { recursive: true });

    const result = await initProject(await resolveProjectRoot(root), { installSkills: false, registerMcp: false });

    expect(result.ok, result.error?.message).toBe(true);
    const warnings = result.value!.warnings ?? [];
    for (const name of ["pre-commit.mjs", "trace.mjs"]) {
      expect(existsSync(path.join(root, "docs", ".kiwi", "hooks", name)), name).toBe(false);
      expect(warnings.some((entry) => entry.includes(`docs/.kiwi/hooks/${name}`)), JSON.stringify(warnings)).toBe(true);
    }
  });
});
