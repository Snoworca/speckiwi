import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, type AddRequirementInput } from "../../../src/core/mutation/add-requirement.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import { copyFixtureWorkspace } from "../../fixtures/fixture-utils.js";

// @req FR-NODE-329 AC-4 — GitHub issue 70: the create-first hint named edit_requirement_fields, which has
// no Rationale field, and named nothing for Change Notes, so a caller whose mentions sat there edited the
// SRS by hand. The hint now names, for each section a text mention is in, a tool that edits that section.

const SPEC = path.join("docs", "spec", "10.product-architecture.srs.md");

const RATIONALE = "Rationale with append_section_note (section: rationale, mode: replace, confirmReplace: true)";
const CHANGE_NOTES = "Change Notes with edit_requirement_table_rows (section: change_notes)";
const CRITERIA = "Acceptance Criteria with edit_acceptance_criterion";
const STATEMENT = "Requirement with edit_requirement_fields (statement)";

function input(): AddRequirementInput {
  return {
    type: "functional",
    scope: "ARCH",
    target: "v1.0.0",
    title: "Chosen id",
    statement: "SpecKiwi SHALL keep the requirement.",
    acceptanceCriteria: ["The requirement can be listed."],
    stability: "evolving",
    requirementId: "FR-ARCH-090"
  } as AddRequirementInput;
}

/** FR-ARCH-001 of the fixture with FR-ARCH-090 written into the lines `edits` replace. */
async function refusal(edits: ReadonlyArray<readonly [string, string]>): Promise<string> {
  const rootPath = await copyFixtureWorkspace("mutation-target");
  const file = path.join(rootPath, SPEC);
  let text = await readFile(file, "utf8");
  for (const [from, to] of edits) {
    const next = text.replace(from, to);
    expect(next, `fixture line ${from}`).not.toBe(text);
    text = next;
  }
  await writeFile(file, text, "utf8");
  const result = await addRequirement(await resolveProjectRoot(rootPath), input());
  expect(result.ok).toBe(false);
  const message = result.error?.message ?? "";
  // @req FR-NODE-329 AC-5 — the head of the refusal stays.
  expect(message.startsWith("Requirement ID FR-ARCH-090 is not available (check: in-use)")).toBe(true);
  return message;
}

const IN_RATIONALE = ["Mutation tests need a stable target.", "Mutation tests need a stable target. The lead assigned FR-ARCH-090."] as const;
const IN_CHANGE_NOTES = ["| 2026-05-08 | Created | Fixture |", "| 2026-05-08 | Created | Fixture; FR-ARCH-090 follows |"] as const;
const IN_CRITERIA = ["- [ ] AC-2: Evidence can be added.", "- [ ] AC-2: Evidence can be added, as FR-ARCH-090 does."] as const;
const IN_STATEMENT = ["SpecKiwi must mutate this fixture requirement.", "SpecKiwi must mutate this fixture requirement before FR-ARCH-090."] as const;

describe("FR-NODE-329 AC-4 — the hint names a tool that edits each section a text mention is in", () => {
  it("FR-NODE-329 AC-4: a Rationale mention names append_section_note replace and not edit_requirement_fields", async () => {
    const message = await refusal([IN_RATIONALE]);
    expect(message).toContain(RATIONALE);
    expect(message).not.toContain("edit_requirement_fields");
    expect(message).not.toContain("edit_acceptance_criterion");
  });

  it("FR-NODE-329 AC-4: a Change Notes mention names edit_requirement_table_rows change_notes", async () => {
    const message = await refusal([IN_CHANGE_NOTES]);
    expect(message).toContain(CHANGE_NOTES);
    expect(message).not.toContain("edit_requirement_fields");
  });

  it("FR-NODE-329 AC-4: an Acceptance Criteria mention names edit_acceptance_criterion", async () => {
    const message = await refusal([IN_CRITERIA]);
    expect(message).toContain(CRITERIA);
    expect(message).not.toContain("append_section_note");
  });

  it("FR-NODE-329 AC-4: a Requirement statement mention names edit_requirement_fields statement", async () => {
    const message = await refusal([IN_STATEMENT]);
    expect(message).toContain(STATEMENT);
    expect(message).not.toContain("append_section_note");
  });

  it("FR-NODE-329 AC-4: mentions in Rationale and Change Notes name both tools, each once, and no other", async () => {
    const message = await refusal([IN_RATIONALE, IN_CHANGE_NOTES]);
    expect(message.split(RATIONALE)).toHaveLength(2);
    expect(message.split(CHANGE_NOTES)).toHaveLength(2);
    expect(message).not.toContain("edit_requirement_fields");
    expect(message).not.toContain("edit_acceptance_criterion");
  });

  it("FR-NODE-329 AC-4: two mentions in one section name its tool once", async () => {
    const message = await refusal([["Mutation tests need a stable target.", "Mutation tests need a stable target. The lead assigned FR-ARCH-090.\n\nFR-ARCH-090 comes next."]]);
    expect(message.split(RATIONALE)).toHaveLength(2);
  });

  it("FR-NODE-329 AC-4: a mention in a section without a tool (Trace Links) names no tool", async () => {
    const message = await refusal([["| Type | Reference | Relation | Notes |\n| --- | --- | --- | --- |", "| Type | Reference | Relation | Notes |\n| --- | --- | --- | --- |\n| Requirement | FR-ARCH-090 | related_to | - |"]]);
    expect(message).not.toContain("Trace Links with");
    expect(message).not.toContain("To edit");
  });

  it("FR-NODE-329 AC-4: a mention in a step document's block names no tool, since the section tools edit body requirements only", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const spec = await readFile(path.join(rootPath, SPEC), "utf8");
    // The whole document copied, so the step mention sits on the very line the body Rationale holds:
    // only the file path tells the two blocks apart.
    const step = spec.replace("### FR-ARCH-001", "### FR-ARCH-050").replace(...IN_RATIONALE);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(rootPath, "docs", "spec", "steps", "t1"), { recursive: true });
    await writeFile(path.join(rootPath, "docs", "spec", "steps", "t1", "step.srs.md"), step, "utf8");
    const result = await addRequirement(await resolveProjectRoot(rootPath), input());
    const message = result.error?.message ?? "";
    expect(message, "the step mention is found").toContain("steps/t1/step.srs.md");
    expect(message).not.toContain("append_section_note");
    expect(message).not.toContain("To edit");
  });

  it("FR-NODE-329 AC-4: a refusal holding a heading and a Rationale text mention names no section tool", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const file = path.join(rootPath, SPEC);
    const text = await readFile(file, "utf8");
    const next = text.replace("Mutation tests need a stable target.", "Mutation tests need a stable target. FR-ARCH-001 is cited here too.");
    expect(next).not.toBe(text);
    await writeFile(file, next, "utf8");
    const result = await addRequirement(await resolveProjectRoot(rootPath), { ...input(), requirementId: "FR-ARCH-001" } as AddRequirementInput);
    const message = result.error?.message ?? "";
    expect(message, "the Rationale mention is listed").toContain("FR-ARCH-001 is cited here too.");
    expect(message).not.toContain("append_section_note");
  });

  it("FR-NODE-329 AC-4: a refusal that holds a heading names no section tool", async () => {
    const rootPath = await copyFixtureWorkspace("mutation-target");
    const result = await addRequirement(await resolveProjectRoot(rootPath), { ...input(), requirementId: "FR-ARCH-001" } as AddRequirementInput);
    const message = result.error?.message ?? "";
    for (const tool of ["append_section_note", "edit_requirement_table_rows", "edit_acceptance_criterion", "edit_requirement_fields"]) expect(message).not.toContain(tool);
  });
});
