import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../../../src/cli/index.js";
import { createMcpServer } from "../../../src/mcp/server.js";
import { OUTSIDE_SRS_ROOT_GUIDANCE } from "../../../src/core/workflow/release-readiness.js";
import { SUB_DIRECTORY_SRS_SURFACES } from "../../../src/core/bootstrap/init-project.js";
import { acFixture } from "../ac-expiry-fixture.js";

// FR-NODE-346 — issue #56: an SRS under module-a/docs/spec could not cite a test under module-b of the
// same repository ([missing] for module-b/..., [outside-project-root] for ../module-b/...), and nothing
// said why or what works instead. The resolution rule stays; the messages and documents explain it.

const ID = "FR-ARCH-001";
const REPO = path.resolve(import.meta.dirname, "..", "..", "..");

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined } as NodeJS.ProcessEnv });
}

/** A git repository whose SRS sits in module-a, with a test file under module-b. */
async function moduleRepository(status = "planned"): Promise<{ top: string; module: string }> {
  const top = await realpath(await mkdtemp(path.join(tmpdir(), "fr-node-346-")));
  const module = path.join(top, "module-a");
  await cp(await acFixture({ acLines: ["- [x] AC-1: one"], status }), module, { recursive: true });
  await mkdir(path.join(top, "module-b", "src", "test"), { recursive: true });
  await writeFile(path.join(top, "module-b", "src", "test", "XTest.java"), "class XTest {}\n", "utf8");
  git(top, "init", "-q");
  return { top, module };
}

type Answer = { ok: boolean; error?: { code: string; message: string }; diagnostics?: Array<{ code: string; message: string }> };

async function addEvidence(root: string, input: Record<string, unknown>): Promise<Answer> {
  return (await createMcpServer({ root }).callTool("add_verification_evidence", { id: ID, covers: "AC-1", ...input })) as Answer;
}

/** Every text the answer shows: a refusal's message and every diagnostic's message. */
function said(answer: Answer): string {
  return [answer.error?.message ?? "", ...(answer.diagnostics ?? []).map((item) => item.message)].join("\n");
}

describe("FR-NODE-346 AC-1 — a reference outside the SRS root is explained", () => {
  // @req FR-NODE-346 AC-1
  it("the guidance names the cause, the git top level and the two ways that work, once", () => {
    expect(OUTSIDE_SRS_ROOT_GUIDANCE).toContain("directory that holds docs/spec");
    expect(OUTSIDE_SRS_ROOT_GUIDANCE).toContain("git top level");
    expect(OUTSIDE_SRS_ROOT_GUIDANCE).toMatch(/Manual row/u);
    expect(OUTSIDE_SRS_ROOT_GUIDANCE).toMatch(/Notes/u);
    expect(OUTSIDE_SRS_ROOT_GUIDANCE).toMatch(/URL in the remote repository/u);
  });

  // @req FR-NODE-346 AC-1
  it("follows an outside-project-root warning on a planned requirement and a refusal on a verified one", async () => {
    for (const status of ["planned", "verified"]) {
      const { module } = await moduleRepository(status);
      const answer = await addEvidence(module, { type: "test", reference: "../module-b/src/test/XTest.java" });
      const text = said(answer);
      expect(text, status).toContain("[outside-project-root]");
      expect(text.split(OUTSIDE_SRS_ROOT_GUIDANCE).length - 1, status).toBe(1);
    }
  });
});

describe("FR-NODE-346 AC-2 — a missing reference is explained only when the file is above the root", () => {
  // @req FR-NODE-346 AC-2
  it("adds the guidance when the path exists from the git top level", async () => {
    const { module } = await moduleRepository("verified");
    const answer = await addEvidence(module, { type: "test", reference: "module-b/src/test/XTest.java" });
    expect(answer.error?.code).toBe("MUTATION_DENIED");
    expect(said(answer)).toContain("[missing]");
    expect(said(answer)).toContain(OUTSIDE_SRS_ROOT_GUIDANCE);
  });

  // @req FR-NODE-346 AC-2
  it("leaves it out for a path that exists nowhere above, at the git top level, and outside git", async () => {
    const { module } = await moduleRepository("verified");
    const typo = await addEvidence(module, { type: "test", reference: "module-b/src/test/Nope.java" });
    expect(said(typo)).toContain("[missing]");
    expect(said(typo)).not.toContain(OUTSIDE_SRS_ROOT_GUIDANCE);

    const atTop = await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" });
    git(atTop, "init", "-q");
    const top = await addEvidence(atTop, { type: "test", reference: "src/never/There.java" });
    expect(said(top)).toContain("[missing]");
    expect(said(top)).not.toContain(OUTSIDE_SRS_ROOT_GUIDANCE);

    const outside = await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" });
    const none = await addEvidence(outside, { type: "test", reference: "src/never/There.java" });
    expect(said(none)).not.toContain(OUTSIDE_SRS_ROOT_GUIDANCE);
  });

  // @req FR-NODE-346 AC-2
  // Found by the #56 verification: a file inside the root written from the git top level got the
  // way-around advice, though writing it from the root is all it needs.
  it("leaves it out for a file inside the root written as a path from the git top level", async () => {
    const { module } = await moduleRepository("verified");
    await mkdir(path.join(module, "src", "test"), { recursive: true });
    await writeFile(path.join(module, "src", "test", "InTest.java"), "class InTest {}\n", "utf8");
    const answer = await addEvidence(module, { type: "test", reference: "module-a/src/test/InTest.java" });
    expect(said(answer)).toContain("[missing]");
    expect(said(answer)).not.toContain(OUTSIDE_SRS_ROOT_GUIDANCE);
  });

  // @req FR-NODE-346 AC-2
  it("leaves it out when the root is its own git top level inside another repository, though the file exists above", async () => {
    const { top, module } = await moduleRepository("verified");
    git(module, "init", "-q");
    const answer = await addEvidence(module, { type: "test", reference: "module-b/src/test/XTest.java" });
    expect(said(answer)).toContain("[missing]");
    expect(said(answer)).not.toContain(OUTSIDE_SRS_ROOT_GUIDANCE);
    expect(top).not.toBe(module);
  });

  // @req FR-NODE-346 AC-2
  it("leaves it out outside git, though the file exists in a directory above", async () => {
    const parent = await realpath(await mkdtemp(path.join(tmpdir(), "fr-node-346-nogit-")));
    const module = path.join(parent, "module-a");
    await cp(await acFixture({ acLines: ["- [x] AC-1: one"], status: "verified" }), module, { recursive: true });
    await mkdir(path.join(parent, "shared"), { recursive: true });
    await writeFile(path.join(parent, "shared", "YTest.java"), "class YTest {}\n", "utf8");
    const answer = await addEvidence(module, { type: "test", reference: "shared/YTest.java" });
    expect(said(answer)).toContain("[missing]");
    expect(said(answer)).not.toContain(OUTSIDE_SRS_ROOT_GUIDANCE);
  });
});

describe("FR-NODE-346 AC-3 — the two ways the guidance names work on a verified requirement", () => {
  // @req FR-NODE-346 AC-3
  it("a Manual row naming the test in words and a remote file URL are both written", async () => {
    const { module } = await moduleRepository("verified");
    const words = await addEvidence(module, { type: "Manual", reference: "x.XTest in the sibling module module-b", notes: "module-b/src/test/XTest.java from the git top level; ran ./gradlew :module-b:test" });
    expect(words.ok, JSON.stringify(words)).toBe(true);
    const url = await addEvidence(module, { type: "test", reference: "https://github.com/org/repo/blob/main/module-b/src/test/XTest.java" });
    expect(url.ok, JSON.stringify(url)).toBe(true);
    const text = await readFile(path.join(module, "docs", "spec", "10.product-architecture.srs.md"), "utf8");
    expect(text).toContain("x.XTest in the sibling module module-b");
    expect(text).toContain("https://github.com/org/repo/blob/main/module-b/src/test/XTest.java");
  });

  // @req FR-NODE-346 AC-3
  // Found by the #56 verification: "no file extension" let a reader write com.example.XTest, which ends
  // like an extension and is read as a path; the guidance now states the rule the classifier applies.
  it("a reference written the way the guidance says is accepted, and one it warns against is refused", async () => {
    // Verification round 2: XTest.java:12 met "no dot plus letters at the end" and was refused, because
    // the classifier drops a line designation first. The guidance names the line designation too.
    expect(OUTSIDE_SRS_ROOT_GUIDANCE).toContain("does not end like a file name, with or without a line number such as :12");
    const { module } = await moduleRepository("verified");
    expect((await addEvidence(module, { type: "Manual", reference: "XTest in module-b" })).ok).toBe(true);
    for (const reference of ["com.example.XTest", "XTest.java:12", "XTest.kt:3-9"]) {
      expect((await addEvidence(module, { type: "Manual", reference })).error?.code, reference).toBe("MUTATION_DENIED");
    }
  });
});

describe("FR-NODE-346 AC-4 — init below the git top level warns", () => {
  async function init(root: string): Promise<{ code: number; warnings: string[] }> {
    const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
    const code = await main(["--root", root, "init", "--no-skills", "--no-mcp", "--json"], streams);
    const answer = JSON.parse(streams.stdout.read()?.toString() ?? "{}") as { value?: { warnings?: string[] } };
    return { code, warnings: answer.value?.warnings ?? [] };
  }

  // @req FR-NODE-346 AC-4
  it("names the top level and what follows it, and still initializes", async () => {
    const top = await realpath(await mkdtemp(path.join(tmpdir(), "fr-node-346-init-")));
    git(top, "init", "-q");
    const module = path.join(top, "module-a");
    await mkdir(module, { recursive: true });
    const result = await init(module);
    expect(result.code).toBe(0);
    const warning = result.warnings.find((item) => item.includes(SUB_DIRECTORY_SRS_SURFACES));
    expect(warning, JSON.stringify(result.warnings)).toBeDefined();
    expect(warning).toContain(top);
    for (const surface of ["evidence references", "@req", "pre-commit hook", "pipeline journal", "orchestrator preflight"]) expect(SUB_DIRECTORY_SRS_SURFACES).toContain(surface);
    // Found by the #56 verification: init below the top level installs no hook at all.
    expect(SUB_DIRECTORY_SRS_SURFACES).toContain("installs no pre-commit hook");
    // Block 1.17 verification: the pipeline emit writes kiwi/ under the SRS root, so the journal does not follow the top level.
    expect(SUB_DIRECTORY_SRS_SURFACES).toContain("the orchestrator preflight refuses this root");
    expect(SUB_DIRECTORY_SRS_SURFACES).toContain("the kiwi/ pipeline journal can split between this root and the git top level");
    expect(result.warnings).toContain("No .git directory found; skipped installing the pre-commit hook.");
    expect(await readFile(path.join(module, "docs", "spec", "00.index.md"), "utf8")).toContain("# ");
  });

  // @req FR-NODE-346 AC-4
  it("adds no such warning at the top level or outside git", async () => {
    const top = await realpath(await mkdtemp(path.join(tmpdir(), "fr-node-346-init-")));
    git(top, "init", "-q");
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), "fr-node-346-init-")));
    for (const root of [top, outside]) {
      const result = await init(root);
      expect(result.code).toBe(0);
      expect(result.warnings.some((item) => item.includes(SUB_DIRECTORY_SRS_SURFACES)), root).toBe(false);
    }
  });
});

describe("FR-NODE-346 AC-5 — the documents state the premise", () => {
  // @req FR-NODE-346 AC-5
  it("README in both languages and the rules document say where the SRS root goes and what a sub-directory SRS gets wrong", async () => {
    const readme = await readFile(path.join(REPO, "README.md"), "utf8");
    const rules = await readFile(path.join(REPO, "docs", "rule", "SRS-MD-Rules-v2.7.0.md"), "utf8");
    for (const [name, text, phrase] of [
      ["README (English)", readme, "A `docs/spec/` below the git top level"],
      ["README (Korean)", readme, "git 최상위 아래의 `docs/spec/`"],
      ["rules", rules, "below the git top level"]
    ] as const) {
      const at = text.indexOf(phrase);
      expect(at, name).toBeGreaterThan(-1);
      const passage = text.slice(at, at + 1500);
      for (const surface of name === "README (Korean)" ? ["증거 참조", "@req", "pre-commit", "kiwi/", "preflight"] : ["evidence reference", "@req", "pre-commit", "kiwi/", "preflight"]) {
        expect(passage, `${name}: ${surface}`).toContain(surface);
      }
      // Found by the #56 verification: init below the top level installs the hook nowhere.
      expect(passage, name).toContain(name === "README (Korean)" ? "pre-commit 훅을 설치하지 않" : "installs no pre-commit hook");
    }
  });
});
