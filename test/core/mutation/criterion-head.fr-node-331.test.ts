import { readFile } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import { BUNDLED_SRS_RULES_FILENAME } from "../../../src/core/bootstrap/templates.js";
import { getDiagnosticDefinition } from "../../../src/core/diagnostic-registry.js";
import { addRequirement } from "../../../src/core/mutation/add-requirement.js";
import { appendAcceptanceCriterion, editAcceptanceCriteria } from "../../../src/core/mutation/check-ac.js";
import { replaceAcceptanceCriteria } from "../../../src/core/mutation/edit-requirement.js";
import { deriveCanonicalRequirementReadiness, parseRequirementSnapshot } from "../../../src/core/orchestrator/readiness.js";
import { parseWorkspace } from "../../../src/core/parser/workspace-parser.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { validateWorkspace } from "../../../src/core/validator/validate-workspace.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { renderToolDescriptions } from "../../../src/mcp/schemas.js";
import type { Diagnostic } from "../../../src/core/types.js";
import { acFixture, scopeText } from "../ac-expiry-fixture.js";
import { cliPayload, content, record, TARGET } from "../orchestrator/support/readiness-fixture.js";

// @req FR-NODE-331 — a caller that copies an `AC-<n>: WHEN …` line from intent.md into a criterion
// writer got `- [ ] AC-1: AC-1: WHEN …`, and `AC-5:` sent as the second replace item landed as
// `- [ ] AC-2: AC-5: …`, all with ok:true and no diagnostic.

const ID = "FR-ARCH-001";
const ADDED = { type: "functional", scope: "ARCH", target: "v1.0.0", title: "Head fixture", statement: "It has heads." } as const;

interface Answer {
  ok: boolean;
  error?: { code: string; message: string };
  diagnostics?: Diagnostic[];
  value?: { requirementId?: string };
}

function headRemoved(result: { diagnostics?: Diagnostic[] }): Array<{ requirementId?: string; message: string }> {
  return (result.diagnostics ?? []).filter((entry) => entry.code === "SRS-W085").map((entry) => ({ requirementId: entry.requirementId, message: entry.message }));
}

function io() {
  return { stdout: new PassThrough(), stderr: new PassThrough() };
}

async function fixture(acLines: readonly string[] = ["- [ ] AC-1: first", "- [x] AC-2: second"]) {
  const rootPath = await acFixture({ acLines });
  return { rootPath, root: await resolveProjectRoot(rootPath) };
}

describe("FR-NODE-331 AC-1 — a head that repeats the criterion's own id is removed once", () => {
  // @req FR-NODE-331 AC-1
  it("FR-NODE-331 AC-1: add_requirement writes each criterion without its own head and reports SRS-W085 per criterion", async () => {
    const { rootPath, root } = await fixture();
    const result = await addRequirement(root, { ...ADDED, acceptanceCriteria: ["AC-1: WHEN a THE SYSTEM SHALL b.", "  AC-2:   WHEN c THE SYSTEM SHALL d.", "WHEN e THE SYSTEM SHALL f."] });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const text = await scopeText(rootPath);
    expect(text).toContain("- [ ] AC-1: WHEN a THE SYSTEM SHALL b.\n");
    expect(text).toContain("- [ ] AC-2: WHEN c THE SYSTEM SHALL d.\n");
    expect(text).toContain("- [ ] AC-3: WHEN e THE SYSTEM SHALL f.\n");
    expect(text).not.toMatch(/AC-\d+: AC-\d+:/);
    const id = result.value?.requirementId;
    const removed = headRemoved(result);
    expect(removed).toHaveLength(2);
    expect(removed.every((entry) => entry.requirementId === id)).toBe(true);
    expect(removed[0]?.message).toContain("AC-1");
    expect(removed[1]?.message).toContain("AC-2");
    expect(getDiagnosticDefinition("SRS-W085")?.severity).toBe("info");
  });

  // @req FR-NODE-331 AC-1
  it("FR-NODE-331 AC-1: append, replace and edit write the text without the head of the id they give it", async () => {
    const { rootPath, root } = await fixture();
    const appended = await appendAcceptanceCriterion(root, { id: ID, text: "AC-3: third" });
    expect(appended.ok, JSON.stringify(appended.error)).toBe(true);
    expect(await scopeText(rootPath)).toContain("- [ ] AC-3: third\n");
    expect(headRemoved(appended)).toEqual([expect.objectContaining({ requirementId: ID, message: expect.stringContaining("AC-3") })]);

    const edited = await editAcceptanceCriteria(root, { id: ID, acId: "AC-2", text: "AC-2: second, reworded" });
    expect(edited.ok, JSON.stringify(edited.error)).toBe(true);
    expect(await scopeText(rootPath)).toContain("- [x] AC-2: second, reworded\n");
    expect(headRemoved(edited)).toEqual([expect.objectContaining({ requirementId: ID, message: expect.stringContaining("AC-2") })]);

    const replaced = await replaceAcceptanceCriteria(root, { id: ID, items: [{ text: "AC-1: one" }, { text: "AC-2: two", checked: true }, { text: "three" }] });
    expect(replaced.ok, JSON.stringify(replaced.error)).toBe(true);
    const text = await scopeText(rootPath);
    expect(text).toContain("- [ ] AC-1: one\n- [x] AC-2: two\n- [ ] AC-3: three\n");
    expect(headRemoved(replaced).map((entry) => entry.message.match(/AC-\d+/)?.[0])).toEqual(["AC-1", "AC-2"]);
  });

  // @req FR-NODE-331 AC-1
  it("FR-NODE-331 AC-1: text without a leading head, or naming an id later in the sentence, is written as sent with no SRS-W085", async () => {
    const { rootPath, root } = await fixture();
    const appended = await appendAcceptanceCriterion(root, { id: ID, text: "after AC-3: the rest" });
    expect(appended.ok, JSON.stringify(appended.error)).toBe(true);
    expect(await scopeText(rootPath)).toContain("- [ ] AC-3: after AC-3: the rest\n");
    expect(headRemoved(appended)).toEqual([]);
  });

  // @req FR-NODE-331 AC-1
  it("FR-NODE-331 AC-1: replace judges the head against the id it gives, skipping an expired number", async () => {
    const { rootPath, root } = await fixture(["- [ ] AC-1: ~~old~~ [EXPIRED 2026-11-01]", "- [ ] AC-2: second"]);
    const refused = await replaceAcceptanceCriteria(root, { id: ID, items: [{ text: "AC-1: new" }] });
    expect(refused.ok).toBe(false);
    const replaced = await replaceAcceptanceCriteria(root, { id: ID, items: [{ text: "AC-2: new" }] });
    expect(replaced.ok, JSON.stringify(replaced.error)).toBe(true);
    expect(await scopeText(rootPath)).toContain("- [ ] AC-1: ~~old~~ [EXPIRED 2026-11-01]\n- [ ] AC-2: new\n");
  });

  // @req FR-NODE-331 AC-1
  it("FR-NODE-331 AC-1: the four MCP tools remove the head the same way", async () => {
    const { rootPath } = await fixture();
    const server = createMcpServer({ root: rootPath });
    const added = (await server.callTool("add_requirement", { ...ADDED, requirement: ADDED.statement, acceptanceCriteria: ["AC-1: via mcp"] })) as Answer;
    expect(added.ok, JSON.stringify(added.error)).toBe(true);
    expect(headRemoved(added)).toHaveLength(1);
    const appended = (await server.callTool("append_acceptance_criterion", { id: ID, text: "AC-3: appended" })) as Answer;
    const edited = (await server.callTool("edit_acceptance_criterion", { id: ID, acId: "AC-1", text: "AC-1: edited" })) as Answer;
    for (const answer of [appended, edited]) {
      expect(answer.ok, JSON.stringify(answer.error)).toBe(true);
      expect(headRemoved(answer)).toHaveLength(1);
    }
    const text = await scopeText(rootPath);
    expect(text).toContain("- [ ] AC-1: via mcp\n");
    expect(text).toContain("- [ ] AC-3: appended\n");
    expect(text).toContain("- [ ] AC-1: edited\n");
    const replaced = (await server.callTool("replace_acceptance_criteria", { id: ID, items: [{ text: "AC-1: replaced" }] })) as Answer;
    expect(replaced.ok, JSON.stringify(replaced.error)).toBe(true);
    expect(headRemoved(replaced)).toHaveLength(1);
    expect(await scopeText(rootPath)).toContain("- [ ] AC-1: replaced\n");
  });

  // @req FR-NODE-331 AC-1
  it("FR-NODE-331 AC-1: the CLI add-requirement --ac and edit-ac remove the head", async () => {
    const { rootPath } = await fixture();
    const addRun = io();
    const added = await main(["--root", rootPath, "add-requirement", "--type", "functional", "--scope", "ARCH", "--target", "v1.0.0", "--title", "Head fixture", "--statement", "It has heads.", "--ac", "AC-1: via cli", "--json"], addRun);
    expect(added, addRun.stderr.read()?.toString()).toBe(0);
    const editRun = io();
    const edited = await main(["--root", rootPath, "edit-ac", ID, "AC-2", "--text", "AC-2: cli edit", "--json"], editRun);
    expect(edited, editRun.stderr.read()?.toString()).toBe(0);
    const text = await scopeText(rootPath);
    expect(text).toContain("- [ ] AC-1: via cli\n");
    expect(text).toContain("- [x] AC-2: cli edit\n");
  });
});

describe("FR-NODE-331 AC-2 — a criterion left empty by removing its head is refused", () => {
  // @req FR-NODE-331 AC-2
  it("FR-NODE-331 AC-2: each writer refuses a head with nothing after it and writes nothing", async () => {
    const { rootPath, root } = await fixture();
    const before = await scopeText(rootPath);
    const results = [
      await addRequirement(root, { ...ADDED, acceptanceCriteria: ["AC-1:   "] }),
      await appendAcceptanceCriterion(root, { id: ID, text: "AC-3:" }),
      await editAcceptanceCriteria(root, { id: ID, acId: "AC-1", text: " AC-1: " }),
      await replaceAcceptanceCriteria(root, { id: ID, items: [{ text: "AC-1:" }] })
    ];
    for (const result of results) expect(result.error?.code, JSON.stringify(result)).toBe("USAGE");
    expect(await scopeText(rootPath)).toBe(before);
  });
});

describe("FR-NODE-331 AC-3 — a head that names another id is refused", () => {
  // @req FR-NODE-331 AC-3
  it("FR-NODE-331 AC-3: each writer refuses a head with another number, names both ids and asks for the text without the head", async () => {
    const { rootPath, root } = await fixture();
    const before = await scopeText(rootPath);
    const cases: Array<[string, () => Promise<{ ok: boolean; error?: { code: string; message: string } }>, string, string]> = [
      ["add_requirement", () => addRequirement(root, { ...ADDED, acceptanceCriteria: ["first", "AC-5: second"] }), "AC-5", "AC-2"],
      ["append", () => appendAcceptanceCriterion(root, { id: ID, text: "AC-5: appended" }), "AC-5", "AC-3"],
      ["edit", () => editAcceptanceCriteria(root, { id: ID, acId: "AC-2", text: "AC-1: edited" }), "AC-1", "AC-2"],
      ["replace", () => replaceAcceptanceCriteria(root, { id: ID, items: [{ text: "AC-1: one" }, { text: "AC-5: two", checked: true }] }), "AC-5", "AC-2"]
    ];
    for (const [route, call, sent, given] of cases) {
      const result = await call();
      expect(result.error?.code, route).toBe("USAGE");
      expect(result.error?.message, route).toContain(sent);
      expect(result.error?.message, route).toContain(given);
      expect(result.error?.message, route).toMatch(/without the head/);
    }
    expect(await scopeText(rootPath)).toBe(before);
  });
});

describe("FR-NODE-331 AC-4 — checked criteria named by text compare without the criterion's own head", () => {
  const read = async (rootPath: string, id: string | undefined) => {
    const workspace = await parseWorkspace(await resolveProjectRoot(rootPath));
    return workspace.records.find((entry) => entry.id === id)?.acceptanceCriteria.map((entry) => [entry.id, entry.text, entry.checked]);
  };

  // @req FR-NODE-331 AC-4
  it("FR-NODE-331 AC-4: an entry with the head checks a criterion sent with or without it, and the returned record agrees", async () => {
    const { rootPath, root } = await fixture();
    const result = await addRequirement(root, {
      ...ADDED,
      acceptanceCriteria: ["AC-1: WHEN x THE SYSTEM SHALL y.", "WHEN p THE SYSTEM SHALL q.", "WHEN r THE SYSTEM SHALL s."],
      checkedAcceptanceCriteria: ["AC-1: WHEN x THE SYSTEM SHALL y.", "AC-2: WHEN p THE SYSTEM SHALL q.", "WHEN r THE SYSTEM SHALL s."]
    });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const expected = [
      ["AC-1", "WHEN x THE SYSTEM SHALL y.", true],
      ["AC-2", "WHEN p THE SYSTEM SHALL q.", true],
      ["AC-3", "WHEN r THE SYSTEM SHALL s.", true]
    ];
    expect(await read(rootPath, result.value?.requirementId)).toEqual(expected);
    expect(result.value?.record.acceptanceCriteria.map((entry) => [entry.id, entry.text, entry.checked])).toEqual(expected);
  });

  // @req FR-NODE-331 AC-4
  it("FR-NODE-331 AC-4: a text sent with its head twice stays checked by the same text, as before the change", async () => {
    const { rootPath, root } = await fixture();
    const result = await addRequirement(root, { ...ADDED, acceptanceCriteria: ["AC-1: AC-1: X", "Y"], checkedAcceptanceCriteria: ["AC-1: AC-1: X", "AC-1: Y"] });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await read(rootPath, result.value?.requirementId)).toEqual([
      ["AC-1", "AC-1: X", true],
      ["AC-2", "Y", false]
    ]);
  });

  // @req FR-NODE-331 AC-4
  it("FR-NODE-331 AC-4: an entry with another criterion's head does not check this one", async () => {
    const { rootPath, root } = await fixture();
    const result = await addRequirement(root, { ...ADDED, acceptanceCriteria: ["same text", "other"], checkedAcceptanceCriteria: ["AC-2: same text"] });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await read(rootPath, result.value?.requirementId)).toEqual([
      ["AC-1", "same text", false],
      ["AC-2", "other", false]
    ]);
  });

  // @req FR-NODE-331 AC-4
  it("FR-NODE-331 AC-4: the verified gate counts an entry named with the head as checked", async () => {
    const { rootPath, root } = await fixture();
    const result = await addRequirement(root, {
      ...ADDED,
      status: "verified",
      acceptanceCriteria: ["AC-1: WHEN v THE SYSTEM SHALL w."],
      checkedAcceptanceCriteria: ["AC-1: WHEN v THE SYSTEM SHALL w."],
      evidence: [{ id: "VE-1", type: "test", reference: "docs/spec/00.index.md", covers: "AC-1" }]
    });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    expect(await read(rootPath, result.value?.requirementId)).toEqual([["AC-1", "WHEN v THE SYSTEM SHALL w.", true]]);
  });
});

describe("FR-NODE-331 AC-5 AC-8 — validation warns about a repeated head the parser keeps", () => {
  const w084 = async (rootPath: string) =>
    validateWorkspace(await parseWorkspace(await resolveProjectRoot(rootPath))).diagnostics.filter((entry) => entry.code === "SRS-W084");

  // @req FR-NODE-331 AC-5
  it("FR-NODE-331 AC-5: one SRS-W084 per repeated head, saying same number or different number", async () => {
    const { rootPath } = await fixture([
      "- [ ] AC-1: AC-1: same number",
      "- [x] AC-2:  AC-5: different number",
      "- [ ] AC-3: mentions AC-1: later",
      "- [ ] AC-4: ~~AC-4: expired~~ [EXPIRED 2026-11-01]"
    ]);
    const found = await w084(rootPath);
    expect(found.map((entry) => [entry.requirementId, entry.severity, typeof entry.line])).toEqual([
      [ID, "warning", "number"],
      [ID, "warning", "number"]
    ]);
    expect(found[0]?.message).toContain(`${ID} AC-1`);
    expect(found[0]?.message).toMatch(/same number/);
    expect(found[1]?.message).toContain(`${ID} AC-2`);
    expect(found[1]?.message).toContain("AC-5");
    expect(found[1]?.message).toMatch(/different number/);
  });

  // @req FR-NODE-331 AC-8
  it("FR-NODE-331 AC-8: the parser keeps the repeated head in the criterion text", async () => {
    const { rootPath } = await fixture(["- [ ] AC-1: AC-1: same number"]);
    const workspace = await parseWorkspace(await resolveProjectRoot(rootPath));
    expect(workspace.records.find((entry) => entry.id === ID)?.acceptanceCriteria[0]?.text).toBe("AC-1: same number");
  });
});

describe("FR-NODE-331 AC-6 — SRS-W084 does not make a requirement not ready", () => {
  const evidence = [{ id: "EV-1", type: "test", covers: "all", reference: "test/example.test.ts" }];
  const readiness = (code: string) => {
    const records = [record({ id: "FR-A-001", verificationEvidence: evidence })];
    const diagnostics = [{ code, severity: "warning" as const, message: `FR-A-001 ${code}`, requirementId: "FR-A-001" }];
    return deriveCanonicalRequirementReadiness(parseRequirementSnapshot(cliPayload(content(records, diagnostics))), TARGET, ["FR-A-001"]);
  };

  // @req FR-NODE-331 AC-6
  it("FR-NODE-331 AC-6: a requirement whose only warning is SRS-W084 is ready, another warning still is not", () => {
    expect(readiness("SRS-W084")).toEqual([expect.objectContaining({ id: "FR-A-001", ownershipVerified: true })]);
    expect(readiness("SRS-W011")).toEqual([expect.objectContaining({ id: "FR-A-001", ownershipVerified: false })]);
  });
});

describe("FR-NODE-331 AC-7 — descriptions and the Rules document", () => {
  // @req FR-NODE-331 AC-7
  it("FR-NODE-331 AC-7: the four writer descriptions say the tool writes the head and the text does not carry it", () => {
    const descriptions = renderToolDescriptions();
    for (const tool of ["add_requirement", "replace_acceptance_criteria", "append_acceptance_criterion", "edit_acceptance_criterion"]) {
      expect(descriptions[tool] ?? "", tool).toContain("The tool writes the `AC-<n>:` head; do not put it in the text.");
    }
  });

  // @req FR-NODE-331 AC-7
  it("FR-NODE-331 AC-7: Rules §21.3 and the diagnostic code table name SRS-W084 and SRS-W085", async () => {
    const rules = await readFile(path.join("docs", "rule", BUNDLED_SRS_RULES_FILENAME), "utf8");
    const start = rules.indexOf("### 21.3 Authoring Rules");
    expect(start).toBeGreaterThan(-1);
    const section = rules.slice(start, rules.indexOf("\n### ", start + 1));
    expect(section).toContain("`SRS-W084`");
    expect(section).toContain("`SRS-W085`");
    const lines = rules.split(/\r?\n/);
    expect(lines.some((line) => line.startsWith("| `SRS-W084` | warning |"))).toBe(true);
    expect(lines.some((line) => line.startsWith("| `SRS-W085` | info |"))).toBe(true);
  });
});

describe("FR-NODE-331 AC-9 — this repository carries no repeated criterion head", () => {
  // @req FR-NODE-331 AC-9
  it("FR-NODE-331 AC-9: validating this repository's own specification reports no SRS-W084", async () => {
    const workspace = await parseWorkspace(await resolveProjectRoot(process.cwd()));
    const found = validateWorkspace(workspace).diagnostics.filter((entry) => entry.code === "SRS-W084");
    expect(found.map((entry) => `${entry.requirementId ?? ""} ${entry.message}`)).toEqual([]);
  });
});
