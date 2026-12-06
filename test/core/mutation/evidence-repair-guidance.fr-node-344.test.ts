import { readFileSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { addVerificationEvidence } from "../../../src/core/mutation/add-evidence.js";
import { addRequirement } from "../../../src/core/mutation/add-requirement.js";
import { setAcceptanceCriteriaChecked } from "../../../src/core/mutation/check-ac.js";
import { assertEditable } from "../../../src/core/mutation/edit-requirement.js";
import { updateStatus } from "../../../src/core/mutation/update-status.js";
import { resolveProjectRoot } from "../../../src/core/project-root.js";
import type { ProjectRoot, RequirementRecord } from "../../../src/core/types.js";
import { COMMAND_ROW_SENTENCE } from "../../../src/core/workflow/release-readiness.js";
import { cleanupFixtures, gitWorkspaceRepo } from "../../mcp/support/workspace-root-fixture.js";

// @req FR-NODE-344 — the evidence rule of FR-NODE-174 stays as it is; what changes is that a refusal,
// a warning and a demotion say how to repair a row it cannot resolve. Issue #54: a demoted requirement
// could not be promoted back because an old Test row held the command that ran the test, and the
// refusal named no repair, so the reporter reverted the SRS file with git.

vi.setConfig({ testTimeout: 60_000 });

afterAll(async () => {
  await cleanupFixtures();
});

const ID = "FR-ARCH-001";
const FOO = "src/main/java/com/x/Foo.java";
/** Shaped like a command on every platform, and refused as `missing` on every platform. */
const COMMAND = "./gradlew test";
const HINT = "reads as a command line";

async function workspace(): Promise<ProjectRoot> {
  const directory = await gitWorkspaceRepo("fr-node-344-");
  const root = await resolveProjectRoot(directory);
  await mkdir(path.join(directory, "src/main/java/com/x"), { recursive: true });
  await writeFile(path.join(directory, FOO), "class Foo {}\n");
  expect((await setAcceptanceCriteriaChecked(root, { id: ID, acIds: ["all"], checked: true })).ok).toBe(true);
  return root;
}

async function refusalWith(references: string[]): Promise<string> {
  const root = await workspace();
  for (const reference of references) expect((await addVerificationEvidence(root, { id: ID, type: "test", reference })).ok).toBe(true);
  const promoted = await updateStatus(root, { id: ID, status: "verified" });
  expect(promoted.ok).toBe(false);
  return promoted.ok ? "" : promoted.error.message;
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

describe("FR-NODE-344 AC-1 — a reference that reads as a command line gets the repair call", () => {
  /** The repair call the message gives, parsed: it must be the input edit_requirement_table_rows takes. */
  function repairCall(message: string): { id: string; section: string; operations: Array<{ kind: string; rowId: string; values: Record<string, string> }> } {
    const start = message.indexOf('{"id":');
    expect(start, "the message gives no repair call").toBeGreaterThanOrEqual(0);
    let depth = 0;
    for (let index = start; index < message.length; index += 1) {
      if (message[index] === "{") depth += 1;
      if (message[index] === "}") depth -= 1;
      if (depth === 0) return JSON.parse(message.slice(start, index + 1)) as ReturnType<typeof repairCall>;
    }
    throw new Error("the repair call never closes");
  }

  // @req FR-NODE-344 AC-1
  it("the verified refusal keeps the cause and names the row, the Notes rule and the repair call", async () => {
    const message = await refusalWith([FOO, COMMAND]);
    expect(message).toContain(`VE-2 ${COMMAND} [missing]`);
    expect(message).toContain(HINT);
    expect(message).toContain("a test row's Reference names the test file and the command that ran it goes in Notes");
    expect(message).toContain("edit_requirement_table_rows");
    expect(repairCall(message)).toEqual({
      id: ID,
      section: "verification_evidence",
      operations: [{ kind: "update", rowId: "VE-2", values: { reference: "<test file>", notes: "<command>" } }]
    });
    // The CLI takes the same object on stdin, which no shell's quoting changes (issue #54 was on Windows).
    expect(message).toContain("speckiwi edit-requirement-table-rows --input-json -");
    expect(message).not.toContain("--operations '");
  });

  // @req FR-NODE-344 AC-1
  it("names no row to repair when the refused row was never written", async () => {
    const root = await workspace();
    expect((await addVerificationEvidence(root, { id: ID, type: "test", reference: FOO })).ok).toBe(true);
    expect((await updateStatus(root, { id: ID, status: "verified" })).ok).toBe(true);
    const added = await addVerificationEvidence(root, { id: ID, type: "test", reference: COMMAND });
    expect(added.ok).toBe(false);
    const message = added.ok ? "" : added.error.message;
    expect(message).toContain(HINT);
    expect(message).toContain("Write the row that way instead");
    expect(message).not.toContain("edit_requirement_table_rows");
    expect(message).not.toContain('"rowId"');
  });

  // @req FR-NODE-344 AC-1
  it("names no requirement to repair when the requirement was never created", async () => {
    const root = await workspace();
    const created = await addRequirement(root, {
      type: "functional",
      scope: "ARCH",
      title: "Created verified",
      statement: "The system SHALL do it.",
      acceptanceCriteria: ["THE system SHALL do it."],
      checkedAcceptanceCriteria: ["AC-1"],
      status: "verified",
      evidence: [{ type: "test", reference: COMMAND }]
    });
    expect(created.ok).toBe(false);
    const message = created.ok ? "" : created.error.message;
    expect(message).toContain(HINT);
    expect(message).not.toContain("edit_requirement_table_rows");
    expect(message).not.toContain('"id":""');
  });

  // @req FR-NODE-344 AC-1
  it("says it once however many rows read as a command line", async () => {
    const message = await refusalWith([COMMAND, "./gradlew check", "../gradlew.bat :mod:test"]);
    expect(occurrences(message, HINT)).toBe(1);
  });

  // @req FR-NODE-344 AC-1
  it("reads the reference with its backticks off", async () => {
    expect(await refusalWith([`\`${COMMAND}\``])).toContain(HINT);
  });

  // @req FR-NODE-344 AC-1
  it("says nothing of the kind for a missing path, a space only in the anchor, or a space only in a link's label", async () => {
    const message = await refusalWith(["src/Missing.java", "src/Gone.java#the case with spaces", "[the gone test](src/GoneToo.java)"]);
    expect(message).toContain("[missing]");
    expect(message).not.toContain(HINT);
    expect(message).not.toContain("edit-requirement-table-rows");
  });

  // @req FR-NODE-344 AC-1
  it("the SRS-W082 warning of add_verification_evidence carries the same repair call", async () => {
    const root = await workspace();
    const answer = await addVerificationEvidence(root, { id: ID, type: "test", reference: COMMAND });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    const warning = answer.diagnostics.find((entry) => entry.code === "SRS-W082")?.message ?? "";
    expect(warning).toContain(`VE-1 ${COMMAND} [missing]`);
    expect(warning).toContain(HINT);
    expect(warning).toContain('"rowId":"VE-1"');
    expect(warning).toContain("edit_requirement_table_rows");
  });
});

describe("FR-NODE-344 AC-6 — the command-line sentence names the Command row", () => {
  // Issue #62: a reporter whose test file sat outside the SRS root could not follow "a test row's
  // Reference names the test file"; recording the command itself on a Command row was not mentioned.

  // @req FR-NODE-344 AC-6
  it("each message that carries the command-line sentence names the Command row once, and no other message does", async () => {
    expect(COMMAND_ROW_SENTENCE).toContain("Command row (--type command");
    expect(COMMAND_ROW_SENTENCE).toContain("command evidence policy");
    const refusal = await refusalWith([COMMAND, "./gradlew check"]);
    expect(occurrences(refusal, COMMAND_ROW_SENTENCE)).toBe(1);

    const root = await workspace();
    const warned = await addVerificationEvidence(root, { id: ID, type: "test", reference: COMMAND });
    expect(warned.ok && warned.diagnostics.find((entry) => entry.code === "SRS-W082")?.message).toContain(COMMAND_ROW_SENTENCE);

    expect(await refusalWith(["src/Missing.java"])).not.toContain(COMMAND_ROW_SENTENCE);
  });

  // @req FR-NODE-344 AC-6
  it("a Command row the sentence points to is written on a verified requirement, and a command: prefix stays plain text", async () => {
    const root = await workspace();
    expect((await addVerificationEvidence(root, { id: ID, type: "test", reference: FOO })).ok).toBe(true);
    expect((await updateStatus(root, { id: ID, status: "verified" })).ok).toBe(true);
    expect((await addVerificationEvidence(root, { id: ID, type: "command", reference: COMMAND })).ok).toBe(true);
    const prefixed = await addVerificationEvidence(root, { id: ID, type: "test", reference: `command: ${COMMAND}` });
    expect(prefixed.ok).toBe(false);
    expect(prefixed.ok ? "" : prefixed.error.message).toContain(COMMAND_ROW_SENTENCE);
  });
});

describe("FR-NODE-344 AC-2 — leaving verified warns about a row that would refuse the way back", () => {
  async function verifiedWith(reference: string): Promise<ProjectRoot> {
    const root = await workspace();
    expect((await addVerificationEvidence(root, { id: ID, type: "test", reference })).ok).toBe(true);
    expect((await updateStatus(root, { id: ID, status: "verified" })).ok).toBe(true);
    return root;
  }

  // @req FR-NODE-344 AC-2
  it("writes the demotion and returns SRS-W082 naming the row, its cause and the refused way back", async () => {
    const root = await verifiedWith(FOO);
    await unlink(path.join(root.root, FOO));
    const demoted = await updateStatus(root, { id: ID, status: "implemented", reason: "change one criterion" });
    expect(demoted.ok).toBe(true);
    if (!demoted.ok) return;
    expect(demoted.value).toMatchObject({ status: "implemented", written: true });
    const warning = demoted.diagnostics.find((entry) => entry.code === "SRS-W082");
    expect(warning?.severity).toBe("warning");
    expect(warning?.requirementId).toBe(ID);
    expect(warning?.message).toContain(`VE-1 ${FOO} [missing]`);
    expect(warning?.message).toContain("update_status back to verified is refused until");
    expect((await updateStatus(root, { id: ID, status: "verified" })).ok).toBe(false);
  });

  // @req FR-NODE-344 AC-2
  it("warns on any status it leaves verified for, and not when every reference resolves", async () => {
    const root = await verifiedWith(FOO);
    const clean = await updateStatus(root, { id: ID, status: "in_progress", reason: "rework" });
    expect(clean.ok && clean.diagnostics.some((entry) => entry.code === "SRS-W082")).toBe(false);
    expect((await updateStatus(root, { id: ID, status: "verified" })).ok).toBe(true);
    await unlink(path.join(root.root, FOO));
    const broken = await updateStatus(root, { id: ID, status: "in_progress", reason: "rework" });
    expect(broken.ok && broken.diagnostics.some((entry) => entry.code === "SRS-W082")).toBe(true);
  });

  // @req FR-NODE-344 AC-2
  it("does not warn when the requirement was not verified", async () => {
    const root = await workspace();
    expect((await addVerificationEvidence(root, { id: ID, type: "test", reference: "src/Missing.java" })).ok).toBe(true);
    const moved = await updateStatus(root, { id: ID, status: "implemented", reason: "done" });
    expect(moved.ok && moved.diagnostics.some((entry) => entry.code === "SRS-W082")).toBe(false);
  });
});

describe("FR-NODE-344 AC-3 — the granular-edit refusal names the repair step", () => {
  // @req FR-NODE-344 AC-3
  it("says step (3) refuses an unresolved evidence row and step (2) repairs it with edit_requirement_table_rows", () => {
    const refused = assertEditable({ id: ID, status: "verified" } as RequirementRecord);
    const message = refused && !refused.ok ? refused.error.message : "";
    expect(message).toContain("Step (3) also refuses an evidence row whose Reference does not resolve");
    expect(message).toContain("repair such a row in step (2) with edit_requirement_table_rows");
    expect(message).toContain("the test file in Reference and the command in Notes");
  });
});

describe("FR-NODE-344 AC-4 — the rules document says where a command goes", () => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const rules = readFileSync(path.join(repo, "docs/rule/SRS-MD-Rules-v2.7.0.md"), "utf8").replace(/\r\n/g, "\n");
  const between = (from: string, to: string) => rules.slice(rules.indexOf(from), rules.indexOf(to));

  // @req FR-NODE-344 AC-4
  it("§22.2 lists Command among the evidence types", () => {
    expect(between("### 22.2 Evidence Type", "### 22.3")).toContain("| `Command` | A command that ran the verification, recorded as the evidence itself |");
  });

  // @req FR-NODE-344 AC-4
  it("§22.4 puts a test row's command in Notes and a command recorded as evidence on a Command row", () => {
    const section = between("### 22.4 Evidence Reference Rules", "## 23. Trace Links Rules").replace(/\s+/g, " ");
    expect(section).toContain(
      "On a `Test` row, the Reference names the test file and the command that ran it goes in Notes: a command written in the Reference, such as `./gradlew test`, is read as a path and refused unless it starts with `$` or a command name the tool knows."
    );
    expect(section).toContain("A command recorded as the evidence itself goes on a `Command` row, and release readiness reports a command its command evidence policy does not accept.");
  });
});
