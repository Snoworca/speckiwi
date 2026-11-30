import { describe, expect, it } from "vitest";
import { DECLARED_NEW_EXISTS_HINT, GROUNDING_VERDICTS, groundFiles, groundingHint, isGroundingRefusal, NEW_FILE_HINT, readDeclaredFile } from "../../../src/core/orchestrator/grounding.js";
import { declarationEntryDigest, parseWorkGraph } from "../../../src/core/orchestrator/wave-declaration.js";

// IR-CLI-084 AC-7 — a path declared `{"path": ..., "new": true}` is a file the wave creates: it skips the
// near-miss check, and it is refused when it already exists, so the marker cannot cover a typo.

const existing = ["fixtures/catalog/106-en.json", "fixtures/catalog/106-ko.json"];

describe("IR-CLI-084 AC-7 the declared new-file marker", () => {
  it("IR-CLI-084 AC-7 a declared new path one edit from an existing path is accepted as new-file", () => {
    expect(groundFiles(["fixtures/catalog/108-en.json"], existing, false, ["fixtures/catalog/108-en.json"])).toEqual([
      { path: "fixtures/catalog/108-en.json", verdict: "new-file" }
    ]);
  });

  it("IR-CLI-084 AC-7 the same path without the marker is still a near miss", () => {
    expect(groundFiles(["fixtures/catalog/108-en.json"], existing, false, [])[0]).toMatchObject({ verdict: "near-miss", nearest: "fixtures/catalog/106-en.json" });
    expect(groundFiles(["fixtures/catalog/108-en.json"], existing, false)[0]).toMatchObject({ verdict: "near-miss" });
  });

  it("IR-CLI-084 AC-7 a declared new path that exists is refused as declared-new-exists", () => {
    const [result] = groundFiles(["fixtures/catalog/106-en.json"], existing, false, ["fixtures/catalog/106-en.json"]);
    expect(result).toEqual({ path: "fixtures/catalog/106-en.json", verdict: "declared-new-exists" });
    expect(isGroundingRefusal("declared-new-exists")).toBe(true);
    expect(GROUNDING_VERDICTS).toContain("declared-new-exists");
  });

  it("IR-CLI-084 AC-7 the marker is compared after POSIX normalisation on both sides", () => {
    expect(groundFiles(["./fixtures\\catalog\\106-en.json"], existing, false, ["fixtures/catalog/106-en.json/"])[0]).toMatchObject({ verdict: "declared-new-exists" });
  });

  it("IR-CLI-084 AC-7 under --strict-grounding a declared new path is accepted and an unmarked absent one is still refused", () => {
    expect(groundFiles(["src/brand-new.ts"], existing, true, ["src/brand-new.ts"])[0]).toEqual({ path: "src/brand-new.ts", verdict: "new-file" });
    expect(groundFiles(["src/brand-new.ts"], existing, true, [])[0]).toMatchObject({ verdict: "absent" });
  });

  it("IR-CLI-084 AC-7 a near-miss and an absent refusal name the marker, a declared-new-exists refusal says to drop it", () => {
    expect(groundingHint("near-miss")).toBe(NEW_FILE_HINT);
    expect(groundingHint("absent")).toBe(NEW_FILE_HINT);
    expect(NEW_FILE_HINT).toContain('{"path": "<path>", "new": true}');
    expect(groundingHint("declared-new-exists")).toBe(DECLARED_NEW_EXISTS_HINT);
    expect(groundingHint("grounded")).toBeUndefined();
    expect(groundingHint("new-file")).toBeUndefined();
  });

  it("IR-CLI-084 AC-7 a declared file item is a path string or exactly {path, new}", () => {
    expect(readDeclaredFile("src/a.ts")).toEqual({ ok: true, path: "src/a.ts", isNew: false });
    expect(readDeclaredFile({ path: "src\\a.ts", new: true })).toEqual({ ok: true, path: "src/a.ts", isNew: true });
    expect(readDeclaredFile({ path: "src/a.ts", new: false })).toEqual({ ok: true, path: "src/a.ts", isNew: false });
    for (const bad of [5, { path: "src/a.ts", new: "yes" }, { path: "src/a.ts", rename_from: "src/b.ts" }, { new: true }, { path: "/abs.ts", new: true }, ""]) {
      expect(readDeclaredFile(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

const node = (files: unknown[]) => ({
  schema_version: "2.0.0",
  run_id: "r1",
  title: "t",
  scope: { target: "v1" },
  nodes: [{ wave: "wave-1", title: "t", purpose: "p", acs: ["FR-ARCH-001 AC-1"], done_when: [], files }],
  edges: []
});

describe("FR-NODE-216 AC-12 a work-graph node carries the marker", () => {
  it("FR-NODE-216 AC-12 a node files item may be {path, new: true}, and the declaration keeps it as newFiles", () => {
    const parsed = parseWorkGraph(node(["src/b.ts", { path: "src/a.ts", new: true }]));
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (!parsed.ok) return;
    const [entry] = parsed.graph.declaration.waves;
    expect(entry?.files).toEqual(["src/a.ts", "src/b.ts"]);
    expect(entry?.newFiles).toEqual(["src/a.ts"]);
    expect(parsed.graph.nodes[0]?.newFiles).toEqual(["src/a.ts"]);
  });

  it("FR-NODE-216 AC-12 a malformed files item is refused", () => {
    expect(parseWorkGraph(node([{ path: "src/a.ts", rename_from: "src/b.ts" }])).ok).toBe(false);
    expect(parseWorkGraph(node([{ path: "src/a.ts", new: 1 }])).ok).toBe(false);
  });

  it("FR-NODE-216 AC-12 the declaration digest covers the marker, and a graph without one keeps its digest", () => {
    const digest = (files: unknown[]) => {
      const parsed = parseWorkGraph(node(files));
      if (!parsed.ok) throw new Error(parsed.message);
      return declarationEntryDigest(parsed.graph.declaration.waves[0]!);
    };
    expect(digest([{ path: "src/a.ts", new: true }])).not.toBe(digest(["src/a.ts"]));
    expect(digest([{ path: "src/a.ts", new: false }])).toBe(digest(["src/a.ts"]));
    const plain = parseWorkGraph(node(["src/a.ts"]));
    if (!plain.ok) throw new Error(plain.message);
    expect(plain.graph.declaration.waves[0]?.newFiles).toBeUndefined();
  });
});
