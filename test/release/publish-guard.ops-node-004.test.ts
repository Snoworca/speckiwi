import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const REPO = process.cwd();
const GUARD = path.join(REPO, "scripts", "publish-guard.mjs");
const CLEAN = path.join(REPO, "scripts", "clean-dist.mjs");
const VERSION = "1.2.3";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

/** Keeps git from finding a repository above the temporary directory. */
function isolatedEnv(root: string): NodeJS.ProcessEnv {
  return { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(root) };
}

function git(root: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.email=ops@example.invalid", "-c", "user.name=ops", ...args], {
    cwd: root,
    env: isolatedEnv(root),
    encoding: "utf8"
  });
}

async function packageRepo(): Promise<string> {
  const root = await tempRoot("speckiwi-publish-guard-");
  await writeFile(path.join(root, "package.json"), `${JSON.stringify({ name: "zz-ops-node-004-probe", version: VERSION }, null, 2)}\n`);
  await writeFile(path.join(root, "a.txt"), "a\n");
  git(root, ["init", "-q"]);
  git(root, ["config", "core.autocrlf", "false"]);
  git(root, ["add", "."]);
  git(root, ["commit", "-q", "-m", "first"]);
  return root;
}

async function runGuard(root: string): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [GUARD], { cwd: root, env: isolatedEnv(root) });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? -1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

function expectOneLineRefusal(result: { code: number; stderr: string }): string {
  expect(result.code, result.stderr).toBe(1);
  const lines = result.stderr.trim().split(/\r?\n/u);
  expect(lines, "the refusal is one line").toHaveLength(1);
  return lines[0] ?? "";
}

describe("OPS-NODE-004 AC-1 — packing empties dist before the build", () => {
  it("OPS-NODE-004 AC-1: the clean script removes dist and leaves the rest of the package alone", async () => {
    const root = await tempRoot("speckiwi-clean-dist-");
    await mkdir(path.join(root, "dist", "core", "orchestrator"), { recursive: true });
    await writeFile(path.join(root, "dist", "core", "orchestrator", "allocation.js"), "stale\n");
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src", "kept.ts"), "export {};\n");
    await execFileAsync(process.execPath, [CLEAN], { cwd: root });
    expect(existsSync(path.join(root, "dist"))).toBe(false);
    expect(await readFile(path.join(root, "src", "kept.ts"), "utf8")).toBe("export {};\n");
  });

  it("OPS-NODE-004 AC-1: the clean script succeeds when there is no dist", async () => {
    const root = await tempRoot("speckiwi-clean-dist-");
    await execFileAsync(process.execPath, [CLEAN], { cwd: root });
    expect(existsSync(path.join(root, "dist"))).toBe(false);
  });

  it("OPS-NODE-004 AC-1: prepack runs the clean script before the build", async () => {
    const pkg = JSON.parse(await readFile(path.join(REPO, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.prepack).toBe("node scripts/clean-dist.mjs && npm run build");
  });
});

describe("OPS-NODE-004 AC-2 — publish needs the version's tag at HEAD", () => {
  it("OPS-NODE-004 AC-2: an untagged HEAD is refused in one line naming the version and the step", async () => {
    const root = await packageRepo();
    const line = expectOneLineRefusal(await runGuard(root));
    expect(line).toContain(VERSION);
    expect(line).toMatch(/tag/u);
    expect(line).toMatch(/npm publish <tgz>/u);
  });

  it("OPS-NODE-004 AC-2: a version tag on an earlier commit does not count", async () => {
    const root = await packageRepo();
    git(root, ["tag", VERSION]);
    await writeFile(path.join(root, "a.txt"), "b\n");
    git(root, ["commit", "-q", "-am", "second"]);
    expectOneLineRefusal(await runGuard(root));
  });

  it("OPS-NODE-004 AC-2: only a tag named exactly the version counts", async () => {
    const root = await packageRepo();
    git(root, ["tag", `v${VERSION}`]);
    git(root, ["tag", `${VERSION}-rc`]);
    expectOneLineRefusal(await runGuard(root));
  });

  it("OPS-NODE-004 AC-2: a directory that is not a git checkout is refused", async () => {
    const root = await tempRoot("speckiwi-publish-guard-nogit-");
    await writeFile(path.join(root, "package.json"), `${JSON.stringify({ name: "zz-ops-node-004-probe", version: VERSION })}\n`);
    const line = expectOneLineRefusal(await runGuard(root));
    expect(line).toContain(VERSION);
    expect(line).toMatch(/git/u);
  });

  it("OPS-NODE-004 AC-2: the version's tag at a clean HEAD passes", async () => {
    const root = await packageRepo();
    git(root, ["tag", VERSION]);
    const result = await runGuard(root);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
  });
});

describe("OPS-NODE-004 AC-3 — publish needs no uncommitted change in tracked files", () => {
  it("OPS-NODE-004 AC-3: an unstaged change to a tracked file is refused in one line naming the file", async () => {
    const root = await packageRepo();
    git(root, ["tag", VERSION]);
    await writeFile(path.join(root, "a.txt"), "changed\n");
    const line = expectOneLineRefusal(await runGuard(root));
    expect(line).toContain("a.txt");
    expect(line).toMatch(/commit/u);
  });

  it("OPS-NODE-004 AC-3: a staged change is refused", async () => {
    const root = await packageRepo();
    git(root, ["tag", VERSION]);
    await writeFile(path.join(root, "b.txt"), "new\n");
    git(root, ["add", "b.txt"]);
    const line = expectOneLineRefusal(await runGuard(root));
    expect(line).toContain("b.txt");
  });

  it("OPS-NODE-004 AC-3: an untracked file does not block the publish", async () => {
    const root = await packageRepo();
    git(root, ["tag", VERSION]);
    await writeFile(path.join(root, "untracked.log"), "x\n");
    const result = await runGuard(root);
    expect(result.code, result.stderr).toBe(0);
  });
});

/** npm's own CLI script: npm_execpath under `npm test`, else the copy that ships next to node. */
function npmCli(): string {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")
  ];
  const found = candidates.find((candidate) => candidate !== undefined && candidate.endsWith(".js") && existsSync(candidate));
  if (found === undefined) throw new Error("npm-cli.js not found next to node");
  return found;
}

async function runNpm(root: string, args: string[]): Promise<{ code: number; output: string }> {
  // --offline and a dead registry keep every publish here local (without --offline npm retries the
  // registry for about 70 s); --dry-run keeps it from uploading anyway.
  const full = [npmCli(), ...args, "--offline", "--registry", "http://127.0.0.1:9/", "--no-audit", "--no-fund"];
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, full, { cwd: root, env: isolatedEnv(root) });
    return { code: 0, output: `${stdout}${stderr}` };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? -1, output: `${failed.stdout ?? ""}${failed.stderr ?? ""}` };
  }
}

/** A package that carries the repository's prepublishOnly script and guard, without the build. */
async function guardedPackage(): Promise<string> {
  const root = await packageRepo();
  const repoPkg = JSON.parse(await readFile(path.join(REPO, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const prepublishOnly = repoPkg.scripts?.prepublishOnly;
  expect(prepublishOnly).toBe("node scripts/publish-guard.mjs");
  await mkdir(path.join(root, "scripts"), { recursive: true });
  await copyFile(GUARD, path.join(root, "scripts", "publish-guard.mjs"));
  await writeFile(
    path.join(root, "package.json"),
    `${JSON.stringify({ name: "zz-ops-node-004-probe", version: VERSION, scripts: { prepublishOnly } }, null, 2)}\n`
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-q", "-m", "guarded"]);
  return root;
}

describe("OPS-NODE-004 AC-2 and AC-4 — npm runs the guard on publish only", () => {
  it("OPS-NODE-004 AC-2: npm publish from an untagged checkout stops at prepublishOnly", async () => {
    const root = await guardedPackage();
    const result = await runNpm(root, ["publish", "--dry-run"]);
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain(`tag ${VERSION}`);
  }, 120_000);

  it("OPS-NODE-004 AC-4: npm pack and npm publish <tgz> from an untagged, changed checkout are not refused", async () => {
    const root = await guardedPackage();
    await writeFile(path.join(root, "a.txt"), "changed\n");
    const out = path.join(root, "out");
    await mkdir(out);
    const packed = await runNpm(root, ["pack", "--pack-destination", out]);
    expect(packed.code, packed.output).toBe(0);
    const [tarball] = await readdir(out);
    expect(tarball).toBeDefined();
    const published = await runNpm(root, ["publish", path.join(out, tarball ?? ""), "--dry-run"]);
    expect(published.code, published.output).toBe(0);
    expect(published.output).not.toContain("publish refused");
  }, 120_000);
});
