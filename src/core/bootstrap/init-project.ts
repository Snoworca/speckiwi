import type { Dirent } from "node:fs";
import { chmod, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { withFilePath } from "../fs/read-text.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { MutationResult, ProjectRoot } from "../types.js";
import { mutationOk } from "../mutation/guards.js";
import { withSrsMutationLock } from "../mutation/srs-lock.js";
import { runFileTransaction, type FileTransaction } from "../patch/file-transaction.js";
import { environmentWithoutRepositoryLocation, git, gitToplevelOf, realOrResolved } from "../root-facts.js";
import { ensureStatusCacheIgnored, gitIgnoreRule } from "./status-cache-gitignore.js";
import {
  AGENT_INSTRUCTION_END_MARKER,
  AGENT_INSTRUCTION_HEADING_PREFIX,
  BUNDLED_SDS_RULES_FILENAME,
  BUNDLED_SRS_RULES_FILENAME,
  LEGACY_KOREAN_AGENT_END_MARKER,
  LEGACY_KOREAN_AGENT_HEADING_PREFIX,
  RULES_DOCUMENT_FILENAME_PATTERN,
  loadBundledRulesDocument,
  loadBundledSdsRulesDocument,
  newerAgentInstructionWriter,
  parseScopeOption,
  nextScopeDocumentNumber,
  scopeDocumentName,
  type ScopeTemplateInfo,
  renderAgentInstructionSnippet,
  renderAppendixTemplate,
  renderEmptyScopeTemplate,
  renderIndexTemplate
} from "./templates.js";
import { refreshRulesMetadataRow } from "./rules-references.js";
import { CLAUDE_IMPORT_FILE_CONTENT, claudeImportsAgents } from "./claude-agents-import.js";
import { existingRunnerFate, FOREIGN_PRE_COMMIT_RUNNER_WARNING } from "./earlier-runners.js";
import { installSkill, removeManagedKiwiSkills } from "../skills/install-skill.js";
import type { SkillAgent, SkillInstallPlan } from "../skills/types.js";
import { isSelfHostingCheckout, registerSpeckiwiMcp, registerSpeckiwiMcpForUser, type AgentCli, type AgentCliRunner } from "./mcp-registration.js";
import { PACKAGE_VERSION } from "../package-version.js";

export type AgentFileMode = "AGENTS.md" | "CLAUDE.md";

// FR-NODE-068 — init provisions the bundled kiwi skills for the fixed Claude + Codex agent pair,
// matching init's existing dual AGENTS.md/CLAUDE.md + dual-hook policy.
// FR-NODE-223 — the same pair is onboarded at user scope through each agent's own CLI.
export const SKILL_PROVISION_AGENTS: readonly AgentCli[] = ["claude", "codex"];

export interface InitProjectInput {
  product?: string;
  target?: string;
  scope?: string;
  force?: boolean;
  ignoreLock?: boolean;
  skipLock?: boolean;
  // FR-NODE-067/068/070 — onboarding steps. These default OFF so the MCP `init_project` tool (which
  // never sets them) is unaffected; the CLI init path enables them (opt-out via --no-mcp/--no-skills).
  registerMcp?: boolean;
  installSkills?: boolean;
  // FR-NODE-084 — when set (CLI --global/-g) with projectInstall, init also provisions skills into each present agent's global skills dir.
  installSkillsGlobal?: boolean;
  // FR-NODE-223 / IR-CLI-106 — the 4.1.0 project-scope onboarding (project skills with the prune, .mcp.json,
  // no agent CLI). Without it the skills go only to the global destinations and the MCP server is
  // registered at user scope through the agents' own CLIs.
  projectInstall?: boolean;
  /** @req FR-NODE-223 AC-8 — the only way init reaches an agent CLI. Absent, registration degrades to a warning. */
  agentCli?: AgentCliRunner;
  dryRun?: boolean;
  /** Test/DI seam — overrides the bundled skills source root used by skill provisioning. */
  skillSourceBaseDir?: string;
  /** Test/DI seam — overrides the home dir used to resolve global skill destinations (default: process.env HOME/USERPROFILE). */
  globalHomeDir?: string;
  /** Test/DI seam — overrides CODEX_HOME for the codex global destination (default: process.env.CODEX_HOME). */
  globalCodexHome?: string;
  /** Test/DI seam — overrides CLAUDE_CONFIG_DIR (default: process.env.CLAUDE_CONFIG_DIR unless globalHomeDir is given). */
  globalClaudeConfigDir?: string;
}

export interface InitProjectOutput {
  created: string[];
  skipped: string[];
  updated: string[];
  removed: string[];
  /**
   * True when the run created, updated or removed something and was not a dry run. The SRS lock
   * refreshes the status cache after a call that reports a write. Set by `initProject`; doctor
   * reuses this shape for its own agent-file repair and leaves it out. @req FR-NODE-280 AC-1
   */
  written?: boolean;
  warnings?: string[];
  /** Why an agent file was skipped or cleaned when the reason is not a fault. @req FR-NODE-355 AC-2/AC-7 */
  notes?: string[];
  /** Present when skills or the MCP registration were requested. @req FR-NODE-223 */
  onboarding?: InitOnboardingReport;
}

/** Where the agent onboarding went, and what a caller acting on it (upgrade, FR-NODE-224) must know. */
export interface InitOnboardingReport {
  scope: "global" | "project";
  /** Why the scope is not what the options asked for: set for a SpecKiwi checkout (FR-NODE-223 AC-6). */
  note?: string;
  /** Agent CLI command lines in run order; under dry-run, the ones a real run would issue. */
  agentCommands: string[];
  /** One entry per agent the global skill pass considered; empty when no global pass ran. */
  globalSkills: GlobalSkillOutcome[];
  /** Agents whose user-scope registration a `get` or `add` exiting 0 confirmed. */
  mcpConfirmed: AgentCli[];
}

export interface GlobalSkillOutcome {
  agent: AgentCli;
  /** True only when the agent's home was present and every skill installed, updated or was skipped. */
  completed: boolean;
  reason?: string;
  /** The skills now present at the global destination (installed, updated or already current). */
  names: string[];
}

export interface AgentInstructionBlock {
  start: number;
  end: number;
  /** Only set for a block written in the current heading format; a legacy block never reports a version. */
  version?: string;
  hasEndMarker: boolean;
}

// @req FR-NODE-086 — the heading patterns are derived from the shipped heading constants, so the
// renderer and the finder can never disagree about what a managed heading looks like.
function buildVersionedHeadingPattern(headingPrefix: string): RegExp {
  const escaped = headingPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // `\r?` so a CRLF agent file — which this repository's own files are — is still recognised;
  // JS multiline `$` matches only before `\n`.
  // @req FR-NODE-226 — the lookbehind admits a byte order mark at the line start without making it part
  // of the match, so the block starts after the mark and a replacement can keep it.
  return new RegExp(`(?:^|(?<=^\\uFEFF))${escaped}(?<version>[0-9]+(?:\\.[0-9]+)*)\\r?$`, "gm");
}

const VERSIONED_AGENT_HEADING_PATTERN = buildVersionedHeadingPattern(AGENT_INSTRUCTION_HEADING_PREFIX);
// @req FR-NODE-086 — the Korean heading init injected up to v1.6, matched with the same marker-pair
// discipline as the current one so a migration can never swallow consumer prose.
const LEGACY_KOREAN_AGENT_HEADING_PATTERN = buildVersionedHeadingPattern(LEGACY_KOREAN_AGENT_HEADING_PREFIX);
// @req FR-NODE-226 AC-5 — the same byte-order-mark allowance as the versioned headings.
const LEGACY_AGENT_HEADING_PATTERN = /(?:^|(?<=^\uFEFF))# SpecKiwi SRS workflow$/m;

// FND-001 / FR-NODE-050 — scaffold docs/spec/steps/state.md at the reader SSOT
// path with a parseable `Mode: wait` metadata block above an empty FR-PARSE-026
// step-state table, so getWorkMode/setWorkMode operate on a fresh repo instead of
// failing-open to wait and erroring NOT_FOUND on the first setWorkMode.
function renderStepStateTemplate(): string {
  return [
    "# Step State",
    "",
    "Mode: wait",
    "",
    "| Step | Status | DependsOn | TouchesScope | TouchesReq | Created | Updated |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ""
  ].join("\n");
}

// FND-005 / FR-NODE-053 — the `speckiwi init` hook installer materialises the
// Claude PostToolUse trace hook, the Codex apply_patch hook, the git pre-commit
// gate that delegates to the docs/.kiwi runner, and the docs/.kiwi scaffold
// directories, while surfacing clobber and enterprise-policy suppression
// warnings instead of silently overwriting existing files.

// @req FR-NODE-191 — exported so removal tests the hook it installed against what this renders, rather
// than against a second copy of the same string. The renderers below are deterministic, which is what
// makes a byte comparison a usable ownership proof for files that carry no marker of their own.
export const GIT_PRE_COMMIT_RUNNER = "docs/.kiwi/hooks/pre-commit.mjs";

/** The trace runner the agent hook entries invoke; the token that identifies a speckiwi hook entry. */
export const TRACE_HOOK_RUNNER = "docs/.kiwi/hooks/trace.mjs";

/**
 * @req FR-NODE-055 AC-5 AC-6 — .git/hooks is shared by every worktree, and git runs the hook from the top
 * of the worktree that commits, so the relative runner path is that worktree's own. A worktree where the
 * runner is absent (an ignored docs/.kiwi) or a machine without node passes instead of refusing the commit.
 */
export function renderGitPreCommitHook(): string {
  return [
    "#!/bin/sh",
    "# speckiwi managed pre-commit hook — delegates to the docs/.kiwi runner.",
    `runner="${GIT_PRE_COMMIT_RUNNER}"`,
    '[ -f "$runner" ] || exit 0',
    "command -v node >/dev/null 2>&1 || exit 0",
    'exec node "$runner" "$@"',
    ""
  ].join("\n");
}

/** @req FR-NODE-338 AC-1 AC-5 — the hook every release before 5.11.1 rendered, byte for byte. */
export const LEGACY_GIT_PRE_COMMIT_HOOK = [
  "#!/bin/sh",
  "# speckiwi managed pre-commit hook — delegates to the docs/.kiwi runner.",
  `node "\${CLAUDE_PROJECT_DIR:-.}/${GIT_PRE_COMMIT_RUNNER}" "$@"`,
  ""
].join("\n");

/** @req FR-NODE-338 AC-2 — what a package without its bundled runners wrote in their place (FR-NODE-183). */
const LEGACY_RUNNER_STUB = "#!/usr/bin/env node\nprocess.exit(0);\n";

/** A CRLF checkout of a file speckiwi wrote differs from it in line endings only. */
export function sameExceptLineEndings(left: string, right: string): boolean {
  return left.split("\r\n").join("\n") === right.split("\r\n").join("\n");
}

export function renderClaudeSettings(): string {
  return `${JSON.stringify(
    {
      hooks: {
        PostToolUse: [
          {
            matcher: "Edit|Write|MultiEdit",
            hooks: [{ type: "command", command: `node ${TRACE_HOOK_RUNNER}` }]
          }
        ]
      }
    },
    null,
    2
  )}\n`;
}

export function renderCodexHooks(): string {
  return `${JSON.stringify(
    {
      hooks: {
        PostToolUse: [{ match: { tool: "apply_patch" }, command: ["node", TRACE_HOOK_RUNNER] }]
      }
    },
    null,
    2
  )}\n`;
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/** Reads a bundled docs/.kiwi runner shipped with the package, or undefined when absent. */
export async function loadBundledHookRunner(name: string): Promise<string | undefined> {
  const candidate = fileURLToPath(new URL(`../../../docs/.kiwi/hooks/${name}`, import.meta.url));
  try {
    return await readFile(candidate, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function installHooks(
  root: string,
  output: InitProjectOutput,
  warnings: string[],
  transaction: FileTransaction,
  force: boolean,
  dryRun = false
): Promise<void> {
  // docs/.kiwi scaffold: hook runner directory, trace output directory, and the
  // best-effort runner scripts the installed hooks delegate to.
  const kiwiHooksDir = path.join(root, "docs", ".kiwi", "hooks");
  if (!dryRun) {
    await mkdir(kiwiHooksDir, { recursive: true });
    await mkdir(path.join(root, "docs", ".kiwi", "trace"), { recursive: true });
  }
  for (const runner of ["pre-commit.mjs", "trace.mjs"] as const) {
    const bundled = await loadBundledHookRunner(runner);
    const runnerPath = path.join(kiwiHooksDir, runner);
    // @req FR-NODE-338 AC-3 — a stand-in would switch the gate off without a word, as the stub did.
    if (bundled === undefined) {
      warnings.push(`docs/.kiwi/hooks/${runner} is missing from this speckiwi package, so it was not installed; reinstall speckiwi to get it.`);
      continue;
    }
    // @req FR-NODE-338 AC-2 — the stub is replaced; any other runner is the project's and stays.
    // @req FR-NODE-365 AC-5 — so is the pre-commit runner an earlier release installed.
    const existing = await readFile(runnerPath, "utf8").catch(() => undefined);
    const fate = existingRunnerFate(runner, existing, bundled, force);
    if (existing !== undefined && (fate === "earlier" || sameExceptLineEndings(existing, LEGACY_RUNNER_STUB))) {
      if (!dryRun) await transaction.write(runnerPath, bundled);
      output.updated.push(runnerPath);
      continue;
    }
    if (fate === "foreign") warnings.push(FOREIGN_PRE_COMMIT_RUNNER_WARNING);
    await writeIfMissing(runnerPath, bundled, output, transaction, force, dryRun);
  }

  await installGitPreCommitHook(root, output, warnings, transaction, dryRun);
  await warnAboutHookReach(root, warnings);
  await installClaudeSettings(root, output, warnings, transaction, force, dryRun);
  await installCodexHooks(root, output, warnings, transaction, force, dryRun);
}

async function installGitPreCommitHook(
  root: string,
  output: InitProjectOutput,
  warnings: string[],
  transaction: FileTransaction,
  dryRun = false
): Promise<void> {
  const gitDir = path.join(root, ".git");
  const gitDirStat = await stat(gitDir).catch(() => undefined);
  if (!gitDirStat) {
    warnings.push("No .git directory found; skipped installing the pre-commit hook.");
    return;
  }
  if (!gitDirStat.isDirectory()) {
    // In a linked git worktree or a submodule, .git is a `gitdir:` pointer file,
    // not a directory, so `.git/hooks` cannot be created here — mkdir would throw
    // ENOTDIR and abort the whole init. Git resolves hooks from the shared common
    // dir, so the pre-commit hook belongs in the main working tree; skip with a
    // warning instead of crashing.
    warnings.push(
      "Detected a git worktree or submodule (.git is a file, not a directory); skipped installing the pre-commit hook. " +
        "Run speckiwi init in the main working tree to install the shared pre-commit hook."
    );
    return;
  }
  const hookPath = path.join(gitDir, "hooks", "pre-commit");
  let existing: string | undefined;
  try {
    existing = await readFile(hookPath, "utf8");
  } catch {
    existing = undefined;
  }
  const rendered = renderGitPreCommitHook();
  // @req FR-NODE-338 AC-1 — git runs only an executable hook, and the atomic replace drops the mode.
  const writeHook = async (): Promise<void> => {
    if (dryRun) return;
    await mkdir(path.dirname(hookPath), { recursive: true });
    await transaction.write(hookPath, rendered);
    await chmod(hookPath, 0o755);
  };
  if (existing === undefined) {
    await writeHook();
    output.created.push(hookPath);
    return;
  }
  if (sameExceptLineEndings(existing, rendered)) {
    output.skipped.push(hookPath);
    return;
  }
  // @req FR-NODE-338 AC-1 — only a byte-identical older render is ours to replace; one with an edit is the operator's.
  if (sameExceptLineEndings(existing, LEGACY_GIT_PRE_COMMIT_HOOK)) {
    await writeHook();
    output.updated.push(hookPath);
    return;
  }
  if (existing.includes(GIT_PRE_COMMIT_RUNNER)) {
    output.skipped.push(hookPath);
    warnings.push(
      `${hookPath} runs ${GIT_PRE_COMMIT_RUNNER} but differs from the hook this release installs, so it was left unchanged. ` +
        `If it calls node "\${CLAUDE_PROJECT_DIR:-.}/${GIT_PRE_COMMIT_RUNNER}" as older releases did, a commit in a worktree without the runner fails; ` +
        "make it exit 0 when the runner or node is missing, as the hook speckiwi init writes to a new repository does."
    );
    return;
  }
  warnings.push(
    "Existing .git/hooks/pre-commit hook left unchanged; speckiwi did not overwrite it. " +
      `Delegate to node ${GIT_PRE_COMMIT_RUNNER} manually to enable the pre-commit gate.`
  );
}

/**
 * @req IR-CLI-047 AC-4 AC-5 — two ways the installed gate never runs, told rather than repaired: the
 * project's ignore rules and its hooks location are its own. A runner git ignores is never committed,
 * so other worktrees and clones lack it. Outside a git working tree every check answers nothing.
 */
async function warnAboutHookReach(root: string, warnings: string[]): Promise<void> {
  const env = environmentWithoutRepositoryLocation();
  // Asked with the index, so a tracked runner is not ignored; a negation that matches re-includes it.
  const { rule } = await gitIgnoreRule(root, GIT_PRE_COMMIT_RUNNER, false);
  if (rule !== null && !rule.pattern.startsWith("!")) warnings.push(ignoredRunnerWarning(rule.source, rule.line, rule.pattern));
  // The installer writes into the hooks directory of the common git directory, so the gate runs exactly
  // when git's own answer for this checkout names that directory, however core.hooksPath spells it.
  const hooksPath = await git(root, ["config", "--get", "core.hooksPath"], env);
  const location = hooksPath.code === 0 ? hooksPath.stdout.trim() : "";
  const runsFrom = await git(root, ["rev-parse", "--git-path", "hooks"], env);
  const commonDir = await git(root, ["rev-parse", "--git-common-dir"], env);
  // `config --get` reads the global setting outside any repository too, where there is no hooks
  // directory to compare and nothing speckiwi installed: either rev-parse failing means no repository.
  if (runsFrom.code !== 0 || commonDir.code !== 0) return;
  if (location !== "" && !samePath(path.resolve(root, runsFrom.stdout.trim()), path.resolve(root, commonDir.stdout.trim(), "hooks"))) {
    warnings.push(
      `git runs hooks from core.hooksPath (${location}), so it never runs the .git/hooks/pre-commit speckiwi installs; ` +
        `call node ${GIT_PRE_COMMIT_RUNNER} from the pre-commit hook there to keep the gate.`
    );
  }
}

/**
 * @req IR-CLI-047 AC-4 — the rule and the file git names, and no lines to add: which lines re-include
 * the runner depends on every rule above it, in that file and in the others, so the warning hands the
 * caller git's own check instead of a recipe that holds for some layouts only.
 */
function ignoredRunnerWarning(source: string, line: string, pattern: string): string {
  return (
    `git ignores ${GIT_PRE_COMMIT_RUNNER} by the rule ${pattern} at ${source}:${line}, so it is never committed and other worktrees and clones lack it; ` +
    "the pre-commit gate passes there without checking. Change the ignore rules so that git tracks docs/.kiwi/hooks and commit it; " +
    `\`git check-ignore -v ${GIT_PRE_COMMIT_RUNNER}\` prints the rule that still ignores it. Git cannot re-include a file inside an excluded directory, ` +
    "so a rule on a directory such as .kiwi/ needs that directory re-included first."
  );
}

/** Two paths name the same location; Windows compares them without regard to case. */
function samePath(left: string, right: string): boolean {
  const normalise = (value: string): string => (process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value));
  return normalise(left) === normalise(right);
}

async function installClaudeSettings(
  root: string,
  output: InitProjectOutput,
  warnings: string[],
  transaction: FileTransaction,
  force: boolean,
  dryRun = false
): Promise<void> {
  const claudeDir = path.join(root, ".claude");
  if (await pathExists(path.join(claudeDir, "managed-settings.json"))) {
    warnings.push(
      "Claude enterprise policy detected (.claude/managed-settings.json); skipped installing .claude/settings.json PostToolUse hook."
    );
    return;
  }
  await writeIfMissing(path.join(claudeDir, "settings.json"), renderClaudeSettings(), output, transaction, force, dryRun);
}

async function installCodexHooks(
  root: string,
  output: InitProjectOutput,
  warnings: string[],
  transaction: FileTransaction,
  force: boolean,
  dryRun = false
): Promise<void> {
  const codexDir = path.join(root, ".codex");
  let managedHooksOnly = false;
  try {
    const config = await readFile(path.join(codexDir, "config.toml"), "utf8");
    managedHooksOnly = /^\s*allow_managed_hooks_only\s*=\s*true/m.test(config);
  } catch {
    managedHooksOnly = false;
  }
  if (managedHooksOnly) {
    warnings.push(
      "Codex enterprise policy allow_managed_hooks_only = true detected in .codex/config.toml; skipped installing .codex/hooks.json."
    );
  } else {
    await writeIfMissing(path.join(codexDir, "hooks.json"), renderCodexHooks(), output, transaction, force, dryRun);
  }
  // Codex only runs project hooks after the repository is trusted, so this
  // advisory is always surfaced regardless of the managed-hooks policy.
  warnings.push("Codex runs project hooks only after you trust the repository (codex: trust the repo when prompted).");
}

async function writeIfMissing(
  filePath: string,
  content: string,
  output: InitProjectOutput,
  transaction: FileTransaction,
  force = false,
  dryRun = false
): Promise<void> {
  let existed = false;
  try {
    await readFile(filePath, "utf8");
    existed = true;
    if (!force) {
      output.skipped.push(filePath);
      return;
    }
  } catch {
    // create
  }
  if (!dryRun) {
    await mkdir(path.dirname(filePath), { recursive: true });
    await transaction.write(filePath, content.endsWith("\n") ? content : `${content}\n`);
  }
  // A forced rewrite of an existing file is an update, not a creation (FR-NODE-085 AC-1 reporting contract).
  (existed ? output.updated : output.created).push(filePath);
}

// @req FR-NODE-085
/**
 * The authoring rules documents are tool-owned, unlike the index and the scope SRS documents. A plain
 * init therefore replaces them with the bundled content whenever they differ (AC-1) and prunes the
 * stale versioned rules files they supersede (AC-2), without the destructive force flag.
 */
async function refreshRulesDocuments(root: string, output: InitProjectOutput, transaction: FileTransaction, dryRun: boolean): Promise<void> {
  const rulesDir = path.join(root, "docs", "rule");
  const bundled: ReadonlyArray<readonly [string, string]> = [
    [BUNDLED_SRS_RULES_FILENAME, await loadBundledRulesDocument()],
    // FR-NODE-076 — the tdd work-mode snippet references the SDS rules, so init ships them too.
    [BUNDLED_SDS_RULES_FILENAME, await loadBundledSdsRulesDocument()]
  ];
  for (const [name, content] of bundled) {
    await writeOwnedDocument(path.join(rulesDir, name), content, output, transaction, dryRun);
  }
  await pruneStaleRulesDocuments(rulesDir, new Set(bundled.map(([name]) => name)), output, transaction, dryRun);
}

// @req FR-NODE-085
/** Writes a tool-owned document, reporting it as created, updated, or skipped when already identical. */
async function writeOwnedDocument(filePath: string, content: string, output: InitProjectOutput, transaction: FileTransaction, dryRun: boolean): Promise<void> {
  const desired = content.endsWith("\n") ? content : `${content}\n`;
  let existing: string | undefined;
  try {
    existing = await readFile(filePath, "utf8");
  } catch {
    existing = undefined;
  }
  if (existing === desired) {
    output.skipped.push(filePath);
    return;
  }
  if (!dryRun) {
    await mkdir(path.dirname(filePath), { recursive: true });
    await transaction.write(filePath, desired);
  }
  (existing === undefined ? output.created : output.updated).push(filePath);
}

// @req FR-NODE-085
/**
 * Removes rules files carrying a version other than the bundled one (AC-2), so a consumer is never
 * left holding two rules documents that disagree. The match is an anchored exact filename, so a
 * consumer's own documents in docs/rule survive (AC-3).
 */
async function pruneStaleRulesDocuments(
  rulesDir: string,
  keep: ReadonlySet<string>,
  output: InitProjectOutput,
  transaction: FileTransaction,
  dryRun: boolean
): Promise<void> {
  const entries = await readdir(rulesDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || keep.has(entry.name) || !RULES_DOCUMENT_FILENAME_PATTERN.test(entry.name)) continue;
    const stalePath = path.join(rulesDir, entry.name);
    if (!dryRun) await transaction.remove(stalePath);
    output.removed.push(stalePath);
  }
}

// @req FR-NODE-085
/**
 * Raises the stale rules pointers in the index to the bundled version (AC-5). The edit is surgical —
 * only the tool-written pointers are replaced — so authored index content survives (AC-4).
 */
async function refreshIndexRulesPointer(indexPath: string, output: InitProjectOutput, transaction: FileTransaction, dryRun: boolean): Promise<void> {
  let existing: string | undefined;
  try {
    existing = await readFile(indexPath, "utf8");
  } catch {
    return; // No index to point anywhere; the scaffold step already reported that.
  }
  const refreshed = refreshRulesMetadataRow(existing);
  if (refreshed.changes.length === 0) return;
  if (!dryRun) await transaction.write(indexPath, refreshed.next);
  // The scaffold step above reported the existing index as skipped; the pointer refresh supersedes
  // that verdict, so the report never claims the same file was both skipped and updated.
  const skippedAt = output.skipped.indexOf(indexPath);
  if (skippedAt !== -1) output.skipped.splice(skippedAt, 1);
  output.updated.push(indexPath);
}

export async function upsertAgentInstruction(
  root: string,
  agentFile: AgentFileMode,
  output: InitProjectOutput,
  transaction: FileTransaction,
  dryRun = false
): Promise<void> {
  const filePath = path.join(root, agentFile);
  const snippet = renderAgentInstructionSnippet();
  let fileExists = true;
  let existing = "";
  try {
    // @req FR-NODE-290 AC-2 — Node names no file when an agent file (AGENTS.md, CLAUDE.md) is a directory; attach it (FR-NODE-091).
    existing = await readFile(filePath, "utf8").catch(withFilePath(filePath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    fileExists = false;
  }
  if (isAgentInstructionBlockCurrent(existing)) {
    output.skipped.push(filePath);
    return;
  }
  const newer = agentInstructionBlockWrittenByNewer(existing);
  if (newer !== undefined) {
    output.skipped.push(filePath);
    output.warnings?.push(`${filePath}: kept the workflow block — speckiwi ${newer} wrote it, newer than this ${PACKAGE_VERSION}; update with \`npm install -g speckiwi@latest\`.`);
    return;
  }
  const block = findAgentInstructionBlock(existing);
  const next = block ? replaceAgentInstructionBlock(existing, block, snippet) : appendAgentInstructionBlock(existing, snippet);
  if (!dryRun) await transaction.write(filePath, next);
  (fileExists ? output.updated : output.created).push(filePath);
}

// @req FR-NODE-355 AC-2/AC-3/AC-4
/**
 * Writes the workflow block to the agent files that should carry it. AGENTS.md always does. CLAUDE.md
 * does unless it imports AGENTS.md, because Claude Code then reads the block through the import and a
 * second copy is loaded twice. Init, upgrade, MCP init_project and doctor --fix all come through here,
 * so they cannot disagree about which files hold the block.
 */
export async function syncAgentInstructionFiles(
  root: string,
  output: InitProjectOutput,
  transaction: FileTransaction,
  dryRun = false
): Promise<void> {
  await upsertAgentInstruction(root, "AGENTS.md", output, transaction, dryRun);
  const filePath = path.join(root, "CLAUDE.md");
  let existing: string;
  try {
    existing = await readFile(filePath, "utf8").catch(withFilePath(filePath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (!dryRun) await transaction.write(filePath, CLAUDE_IMPORT_FILE_CONTENT);
    output.created.push(filePath);
    return;
  }
  if (!claudeImportsAgents(existing)) {
    await upsertAgentInstruction(root, "CLAUDE.md", output, transaction, dryRun);
    return;
  }
  const stripped = stripAgentInstructionBlocks(existing, { keepNewer: true, keepSurroundings: true });
  if (stripped.stop?.kind === "newer") {
    output.warnings?.push(`${filePath}: kept the workflow block — speckiwi ${stripped.stop.version} wrote it, newer than this ${PACKAGE_VERSION}; update with \`npm install -g speckiwi@latest\`.`);
  } else if (stripped.stop?.kind === "no-end-marker" || workflowHeadingRemains(stripped.next)) {
    output.warnings?.push(`${filePath}: kept a workflow heading that has no end marker; CLAUDE.md imports AGENTS.md, so remove it by hand.`);
  }
  if (stripped.removed === 0) {
    output.skipped.push(filePath);
    output.notes?.push(`${filePath}: no workflow block written — CLAUDE.md imports AGENTS.md, which carries it.`);
    return;
  }
  if (!dryRun) await transaction.write(filePath, stripped.next);
  output.updated.push(filePath);
  output.notes?.push(`${filePath}: workflow block removed — CLAUDE.md imports AGENTS.md, which carries it.`);
}

function workflowHeadingRemains(content: string): boolean {
  return new RegExp(VERSIONED_AGENT_HEADING_PATTERN.source, "m").test(content) || LEGACY_AGENT_HEADING_PATTERN.test(content);
}

export interface StrippedAgentInstruction {
  next: string;
  removed: number;
  /** Why stripping stopped before the last block: a block without its end marker, or one a newer version wrote. */
  stop?: { kind: "no-end-marker" } | { kind: "newer"; version: string };
}

// @req FR-NODE-191 AC-5/AC-6 @req FR-NODE-226 AC-4 @req FR-NODE-355 AC-3
/**
 * Removes every end-marked managed block, keeping the text around each. A block without its end marker
 * stops the loop: its extent is a guess, and removing it could take the author's prose to the end of
 * the file. `keepNewer` stops at a block a newer SpecKiwi wrote, which this version must not discard.
 */
export function stripAgentInstructionBlocks(
  content: string,
  options: { keepNewer?: boolean; keepSurroundings?: boolean } = {}
): StrippedAgentInstruction {
  let next = content;
  let removed = 0;
  for (;;) {
    const block = findAgentInstructionBlock(next);
    if (!block) return { next, removed };
    if (!block.hasEndMarker) return { next, removed, stop: { kind: "no-end-marker" } };
    const newer = options.keepNewer ? newerAgentInstructionWriter(next.slice(block.start, block.end)) : undefined;
    if (newer !== undefined) return { next, removed, stop: { kind: "newer", version: newer } };
    if (options.keepSurroundings) {
      next = withoutBlockLines(next, block);
      removed += 1;
      continue;
    }
    // `trimEnd` counts U+FEFF as whitespace, so the mark is set aside first, and a block with nothing
    // before it leaves no blank first line.
    const bom: string = next.startsWith("﻿") ? "﻿" : "";
    const before = next.slice(bom.length, block.start).trimEnd();
    const after = next.slice(block.end).trimStart();
    next = bom + (before ? `${before}\n${after}` : after);
    removed += 1;
  }
}

// @req FR-NODE-355 AC-2 — only the block's own lines go. The blank lines that met at its place shrink to
// the ones before it, or to none at either end of the file; every other byte stays.
function withoutBlockLines(content: string, block: AgentInstructionBlock): string {
  const blankLines = /^(?:[ \t]*\r?\n)+/;
  const head = content.slice(0, block.start);
  const tail = content.slice(block.end).replace(/^\r?\n/, "");
  const headBody = head.replace(/(?<=^|\n)(?:[ \t]*\r?\n)+$/, "");
  const tailBody = tail.replace(blankLines, "");
  if (tailBody.trim() === "") return headBody;
  if (headBody.replace(/^\uFEFF/, "") === "") return headBody + tailBody;
  return headBody === head ? head + tail : head + tailBody;
}

// @req FR-NODE-089 AC-1/AC-2 @req FR-NODE-225 AC-7 — current means the block content, not its version.
// A block whose body drifted keeps its heading and so its version, and a version-only comparison would
// leave that drift in place forever. Line endings are transport, not content: comparing them would
// rewrite every CRLF checkout on every init.
export function isAgentInstructionBlockCurrent(content: string): boolean {
  const block = findAgentInstructionBlock(content);
  if (block?.hasEndMarker !== true) return false;
  const normalizeEol = (text: string): string => text.split(String.fromCharCode(13) + String.fromCharCode(10)).join(String.fromCharCode(10));
  return normalizeEol(content.slice(block.start, block.end)) === normalizeEol(renderAgentInstructionSnippet().trimEnd());
}

/** The newer SpecKiwi version that wrote the file's block, or undefined. @req FR-NODE-225 AC-10 */
export function agentInstructionBlockWrittenByNewer(content: string): string | undefined {
  const block = findAgentInstructionBlock(content);
  return block?.hasEndMarker === true ? newerAgentInstructionWriter(content.slice(block.start, block.end)) : undefined;
}

export function findAgentInstructionBlock(content: string): AgentInstructionBlock | undefined {
  const current = findVersionedBlock(content, VERSIONED_AGENT_HEADING_PATTERN, AGENT_INSTRUCTION_END_MARKER);
  if (current) return current;

  // @req FR-NODE-086 — a repository initialised before v1.7 carries the Korean heading/marker pair.
  // The version is deliberately dropped: a legacy block is never "already current", so the caller
  // always replaces it rather than skipping the file.
  const korean = findVersionedBlock(content, LEGACY_KOREAN_AGENT_HEADING_PATTERN, LEGACY_KOREAN_AGENT_END_MARKER);
  if (korean) return { start: korean.start, end: korean.end, hasEndMarker: true };

  const legacy = LEGACY_AGENT_HEADING_PATTERN.exec(content);
  if (legacy?.index !== undefined) {
    return {
      start: legacy.index,
      end: findFallbackBlockEnd(content, legacy.index + legacy[0].length),
      hasEndMarker: false
    };
  }

  return undefined;
}

/**
 * A managed block delimited by a versioned heading and its matching end marker. An intervening
 * top-level heading disqualifies the pair, so a heading left without its marker is treated as
 * consumer content instead of being paired with some later block's marker.
 */
function findVersionedBlock(content: string, headingPattern: RegExp, endMarker: string): AgentInstructionBlock | undefined {
  for (const versioned of content.matchAll(headingPattern)) {
    if (versioned.index === undefined) continue;
    const start = versioned.index;
    const marker = findEndMarker(content, start + versioned[0].length, endMarker);
    if (!marker) continue;
    const nextHeading = findNextTopLevelHeadingStart(content, start + versioned[0].length);
    if (nextHeading !== undefined && nextHeading < marker.start) continue;
    const version = versioned.groups?.version;
    return {
      start,
      end: marker.end,
      ...(version ? { version } : {}),
      hasEndMarker: true
    };
  }
  return undefined;
}

function findEndMarker(content: string, start: number, endMarker: string): { start: number; end: number } | undefined {
  const markerStart = content.indexOf(endMarker, start);
  if (markerStart === -1) return undefined;
  return { start: markerStart, end: markerStart + endMarker.length };
}

function findNextTopLevelHeadingStart(content: string, searchStart: number): number | undefined {
  const nextHeadingOffset = content.slice(searchStart).search(/\n# /);
  return nextHeadingOffset === -1 ? undefined : searchStart + nextHeadingOffset;
}

function findFallbackBlockEnd(content: string, searchStart: number): number {
  return findNextTopLevelHeadingStart(content, searchStart) ?? content.length;
}

function appendAgentInstructionBlock(existing: string, snippet: string): string {
  return existing.trim() ? `${existing.trimEnd()}\n\n${snippet}\n` : `${snippet}\n`;
}

function replaceAgentInstructionBlock(existing: string, block: AgentInstructionBlock, snippet: string): string {
  // @req FR-NODE-226 — `trimEnd` counts U+FEFF as whitespace, so the mark is set aside before trimming.
  const bom = existing.startsWith("\uFEFF") ? "\uFEFF" : "";
  const before = existing.slice(bom.length, block.start).trimEnd();
  const after = existing.slice(block.end).trimStart();
  const joined = bom + [before, snippet, after].filter(Boolean).join("\n\n");
  // @req FR-NODE-089 AC-5 — content after the block keeps its own ending, so a rewrite adds no blank line.
  return joined.endsWith("\n") ? joined : `${joined}\n`;
}

/**
 * @req FR-NODE-088 AC-5 — the scope SRS documents that sit directly in docs/spec, ordered by their
 * leading number and carrying the scope identity each document declares for itself. Step documents
 * live under docs/spec/steps/<name>/ and are not scope documents, so reading only the directory
 * entries keeps them out. A missing docs/spec reads as an empty project.
 */
// @req FR-NODE-097
/**
 * Every Markdown document directly in docs/spec, as bare file names. Allocation needs the whole
 * directory, not only the scope documents: a consumer's own numbered document occupies an ordering
 * position just as a scope document does, and this runs before the index exists so the parsed
 * workspace is not available to read it from.
 */
async function listSpecDocuments(rootPath: string): Promise<string[]> {
  const entries = await readdir(path.join(rootPath, "docs", "spec"), { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();
}

async function listScopeDocuments(rootPath: string): Promise<ScopeTemplateInfo[]> {
  const specDir = path.join(rootPath, "docs", "spec");
  let entries: Dirent[];
  try {
    entries = await readdir(specDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".srs.md"))
    .map((entry) => entry.name)
    .sort((left, right) => {
      const leftNumber = Number.parseInt(/^(\d+)\./.exec(left)?.[1] ?? "", 10);
      const rightNumber = Number.parseInt(/^(\d+)\./.exec(right)?.[1] ?? "", 10);
      if (Number.isNaN(leftNumber) && Number.isNaN(rightNumber)) return left.localeCompare(right);
      if (Number.isNaN(leftNumber)) return 1;
      if (Number.isNaN(rightNumber)) return -1;
      if (leftNumber !== rightNumber) return leftNumber - rightNumber;
      return left.localeCompare(right);
    });

  const scopes: ScopeTemplateInfo[] = [];
  for (const name of names) {
    const body = await readFile(path.join(specDir, name), "utf8").catch(() => "");
    // Two-column metadata rows only. A permissive `(.+?)` would also match the four-column table
    // header `| Scope | Document | Prefix | Description |` and capture the rest of the header as the
    // prefix, which would then be written into the index as if it were the scope's identity.
    const prefix = /^\|\s*Scope\s*\|\s*([^|]+?)\s*\|\s*$/m.exec(body)?.[1] ?? "";
    const scopeName = /^\|\s*Scope Name\s*\|\s*([^|]+?)\s*\|\s*$/m.exec(body)?.[1] ?? "";
    // A document that does not declare its own identity is registered under its file name, which is
    // at least true, rather than under an identity borrowed from somewhere else.
    scopes.push({
      name: scopeName || prefix || name.replace(/\.srs\.md$/, ""),
      prefix: prefix || scopeName || name.replace(/\.srs\.md$/, ""),
      document: name
    });
  }
  return scopes;
}

/**
 * @param precedingWrites Writes a caller makes in the refresh's own file transaction, before the refresh:
 * upgrade's author-owned repairs. A refresh that then fails puts them back with its own writes (FR-NODE-263).
 */
export async function initProject(
  root: ProjectRoot,
  input: InitProjectInput,
  precedingWrites?: (transaction: FileTransaction) => Promise<void>
): Promise<MutationResult<InitProjectOutput>> {
  // `dryRun` reaches the lock too, as upgrade's does: a plan that takes a real lock writes its bookkeeping (FR-NODE-223 AC-7).
  return withSrsMutationLock(root, { operation: "init_project", ignoreLock: input.ignoreLock, skipLock: input.skipLock, dryRun: input.dryRun }, () =>
    initProjectUnlocked(root, input, precedingWrites)
  );
}

/** @req FR-NODE-346 AC-4 — what goes wrong for an SRS root below the git top level. */
export const SUB_DIRECTORY_SRS_SURFACES =
  "evidence references resolve from this root and cannot name files outside it, code trace paths and @req checks see only this root, init installs no pre-commit hook here (git runs hooks from the top level), the orchestrator preflight refuses this root, and the kiwi/ pipeline journal can split between this root and the git top level";

/**
 * @req FR-NODE-346 AC-4 — init itself works below the git top level, but the whole tool assumes the
 * SRS root is that top level (FR-NODE-179), so the person running it hears so before the layout sets.
 * A path in no repository, or a git that cannot answer, adds nothing.
 */
async function warnBelowGitTop(rootPath: string, warnings: string[]): Promise<void> {
  const top = await gitToplevelOf(rootPath).catch(() => undefined);
  if (top === undefined || path.relative(await realOrResolved(top), await realOrResolved(rootPath)) === "") return;
  warnings.push(
    `${path.resolve(rootPath)} is not the top level of its git repository ${path.resolve(top)}: SpecKiwi expects the SRS at the git top level, and below it ${SUB_DIRECTORY_SRS_SURFACES}. Run speckiwi init at the git top level unless this directory is meant to keep a separate SRS; speckiwi doctor reports it as Root vs git top level.`
  );
}

async function initProjectUnlocked(
  root: ProjectRoot,
  input: InitProjectInput,
  precedingWrites: ((transaction: FileTransaction) => Promise<void>) | undefined
): Promise<MutationResult<InitProjectOutput>> {
  const dryRun = Boolean(input.dryRun);
  const warnings: string[] = [];
  const output: InitProjectOutput = { created: [], skipped: [], updated: [], removed: [], warnings, notes: [] };
  await warnBelowGitTop(root.root, warnings);
  // @req FR-NODE-263 — every project file the refresh writes, creates or removes goes through one file
  // transaction, so a failure part-way puts all of them back; directories it created may stay, empty.
  // The agent onboarding stays outside: its failures are warnings, and skill copies and an MCP
  // registration are not project files this command restores.
  await runFileTransaction(async (transaction) => {
    await precedingWrites?.(transaction);
    await refreshProjectFiles(root, input, output, warnings, transaction, dryRun);
  });
  if (input.registerMcp || input.installSkills) output.onboarding = await onboardAgents(root.root, input, output, warnings, dryRun);
  output.written = !dryRun && output.created.length + output.updated.length + output.removed.length > 0;
  // A project without an importing CLAUDE.md answers in the shape it always had.
  if (output.notes?.length === 0) delete output.notes;
  return mutationOk(output);
}

/** The tool-owned project files: the SRS scaffolds, the rules documents and pointer, the agent files and the hooks. */
async function refreshProjectFiles(
  root: ProjectRoot,
  input: InitProjectInput,
  output: InitProjectOutput,
  warnings: string[],
  transaction: FileTransaction,
  dryRun: boolean
): Promise<void> {
  if (!dryRun) {
    await mkdir(path.join(root.root, "docs", "spec"), { recursive: true });
    await mkdir(path.join(root.root, "docs", "rule"), { recursive: true });
  }
  const scope = parseScopeOption(input.scope);
  // FR-NODE-088 AC-1/AC-5 — the default scope document is scaffolded only for a project that has no
  // scope document at all, and it is numbered by allocation rather than by a fixed name. The tool's
  // own sidecars (90.appendix.md, 91.completed-work-log.md) sit in a reserved high band and do not
  // drive allocation, so a project's first scope document is 01.
  // FR-NODE-097 — that number goes through the same allocator scaffold-scope uses, against every
  // document in docs/spec rather than the scope documents alone. Hardcoding 1 gave a project that
  // carries its own 01.glossary.md a colliding 01.<slug>.srs.md, which the validator then reported as
  // SRS-W072 — the tool's own scaffold producing what its own validation warns about. A project with
  // no numbered document of its own still receives 01, because a sidecar never raises the candidate.
  const existingScopeDocuments = await listScopeDocuments(root.root);
  const scopeDocument =
    existingScopeDocuments.length === 0
      ? scopeDocumentName(scope.slug, nextScopeDocumentNumber([], await listSpecDocuments(root.root)))
      : undefined;
  const indexPath = path.join(root.root, "docs", "spec", "00.index.md");
  // An index written for a project that already holds scope documents registers each of them under
  // its own name and prefix, read from the document itself. Pointing the default scope row at one of
  // them would bind that document to the default identity, and a requirement filed under the default
  // prefix would then be written into the wrong document with validation still clean.
  await writeIfMissing(
    indexPath,
    renderIndexTemplate(scopeDocument ? { ...input, scopeDocument } : { ...input, scopes: existingScopeDocuments }),
    output,
    transaction,
    input.force,
    dryRun
  );
  await writeIfMissing(path.join(root.root, "docs", "spec", "90.appendix.md"), renderAppendixTemplate(), output, transaction, input.force, dryRun);
  if (scopeDocument !== undefined) {
    await writeIfMissing(
      path.join(root.root, "docs", "spec", scopeDocument),
      renderEmptyScopeTemplate({ name: scope.name, prefix: scope.prefix }),
      output,
      transaction,
      input.force,
      dryRun
    );
  } else if (typeof input.scope === "string" && input.scope.trim() !== "") {
    // An explicit --scope on a project that already has scope documents used to be silently dropped:
    // no file, no row, no diagnostic, exit 0. Say so instead, and name the command that does the job.
    warnings.push(
      `scope "${scope.name}": the project already has scope documents, so init added none — use \`speckiwi scaffold-scope ${scope.name}:${scope.prefix} --apply\` to add and register one.`
    );
  }
  await writeIfMissing(path.join(root.root, "docs", "spec", "steps", "state.md"), renderStepStateTemplate(), output, transaction, input.force, dryRun);
  // FR-NODE-085 — the rules documents are tool-owned, so they are refreshed and pruned on every init,
  // while the author-owned index/scope/appendix/step-state files above stay untouched once they exist.
  await refreshRulesDocuments(root.root, output, transaction, dryRun);
  await refreshIndexRulesPointer(indexPath, output, transaction, dryRun);
  await syncAgentInstructionFiles(root.root, output, transaction, dryRun);
  await installHooks(root.root, output, warnings, transaction, Boolean(input.force), dryRun);
  await ensureStatusCacheIgnored(root.root, output, warnings, transaction, dryRun);
}

const SELF_HOSTING_NOTE =
  "SpecKiwi checkout: onboarded at project scope (project skills and .mcp.json) whatever the options say, and no agent CLI was run.";

// @req FR-NODE-223 — global by default; project scope when asked for, and always in a SpecKiwi checkout,
// whose launcher is a relative `node bin/speckiwi` that resolves only inside the checkout itself.
async function onboardAgents(root: string, input: InitProjectInput, output: InitProjectOutput, warnings: string[], dryRun: boolean): Promise<InitOnboardingReport> {
  const selfHosting = await isSelfHostingCheckout(root);
  const report: InitOnboardingReport = {
    scope: input.projectInstall || selfHosting ? "project" : "global",
    ...(selfHosting ? { note: SELF_HOSTING_NOTE } : {}),
    agentCommands: [],
    globalSkills: [],
    mcpConfirmed: []
  };
  if (report.scope === "project") {
    if (input.registerMcp) await registerMcpStep(root, output, warnings, dryRun);
    if (input.installSkills) {
      await provisionSkills(root, input, output, warnings, dryRun, "project");
      // FR-NODE-084 — --global adds a global-scope pass, gated per agent by agent-home presence.
      if (input.installSkillsGlobal) report.globalSkills = await provisionSkills(root, input, output, warnings, dryRun, "global");
    }
    return report;
  }
  if (input.registerMcp) {
    for (const agent of SKILL_PROVISION_AGENTS) {
      const registration = await registerSpeckiwiMcpForUser(agent, input.agentCli, { dryRun });
      report.agentCommands.push(...registration.commands);
      if (registration.status === "created") output.created.push(registration.label);
      if (registration.status === "skipped") output.skipped.push(registration.label);
      if (registration.status === "created" || registration.status === "skipped") report.mcpConfirmed.push(agent);
      if (registration.warning) warnings.push(registration.warning);
    }
  }
  if (input.installSkills) report.globalSkills = await provisionSkills(root, input, output, warnings, dryRun, "global");
  return report;
}

// FR-NODE-067 — register the SpecKiwi stdio MCP server into the project (.mcp.json), idempotent.
async function registerMcpStep(root: string, output: InitProjectOutput, warnings: string[], dryRun: boolean): Promise<void> {
  let result: Awaited<ReturnType<typeof registerSpeckiwiMcp>>;
  try {
    result = await registerSpeckiwiMcp(root, { dryRun });
  } catch (error) {
    warnings.push(`mcp registration: ${(error as Error).message}`);
    return; // MCP registration degrades to a warning; init proceeds.
  }
  warnings.push(...result.warnings);
  switch (result.status) {
    case "created":
      output.created.push(result.filePath);
      break;
    case "updated":
      output.updated.push(result.filePath);
      break;
    case "skipped":
      output.skipped.push(result.filePath);
      break;
    case "warning":
      break; // warnings already recorded; no file change
  }
}

type SkillProvisionScope = "project" | "global";

export interface GlobalSkillContext {
  homeDir: string;
  codexHome?: string;
  claudeConfigDir?: string;
}

// FR-NODE-084 — resolve the home dir + CODEX_HOME used to locate global skill destinations. Test/DI seams
// (globalHomeDir/globalCodexHome) override the process env so the global pass is deterministic under test.
export function resolveGlobalSkillContext(input: InitProjectInput): GlobalSkillContext {
  const homeDir = input.globalHomeDir ?? process.env.HOME ?? process.env.USERPROFILE ?? "";
  const codexHome = input.globalCodexHome ?? process.env.CODEX_HOME;
  // A caller that names the home is describing another home, which the ambient Claude config dir is not about.
  const claudeConfigDir = input.globalClaudeConfigDir ?? (input.globalHomeDir === undefined ? process.env.CLAUDE_CONFIG_DIR : undefined);
  return { homeDir, ...(codexHome ? { codexHome } : {}), ...(claudeConfigDir ? { claudeConfigDir } : {}) };
}

// @req FR-NODE-224 AC-8 — the global pass writes under `<home>/.claude`; a Claude pointed elsewhere by
// CLAUDE_CONFIG_DIR may not load what it placed, so the pass cannot count as replacing the project copies.
function claudeConfigElsewhere(ctx: GlobalSkillContext): string | undefined {
  if (ctx.claudeConfigDir === undefined) return undefined;
  const written = path.resolve(ctx.homeDir, ".claude");
  // Windows paths are case-insensitive, so a case-only difference names the same directory.
  const same = process.platform === "win32" ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b;
  if (same(path.resolve(ctx.claudeConfigDir), written)) return undefined;
  return `CLAUDE_CONFIG_DIR is ${ctx.claudeConfigDir}, but the global skills were written under ${written}, so Claude may not load them`;
}

async function directoryExists(dir: string): Promise<boolean> {
  const info = await stat(dir).catch(() => undefined);
  return Boolean(info?.isDirectory());
}

// FR-NODE-084 — an agent is provisioned globally only when its home directory is present: Claude uses
// `~/.claude`, Codex uses `${CODEX_HOME:-~/.codex}`. An absent home means the agent is not installed.
export async function isAgentHomePresent(agent: SkillAgent, ctx: GlobalSkillContext): Promise<boolean> {
  if (agent === "claude") return directoryExists(path.join(ctx.homeDir, ".claude"));
  if (agent === "codex") {
    const codexHome = ctx.codexHome ? path.resolve(ctx.codexHome) : path.join(ctx.homeDir, ".codex");
    return directoryExists(codexHome);
  }
  return false;
}

// FR-NODE-068/069/084 — provision the bundled kiwi skills for Claude + Codex at the given scope, then prune
// orphaned kiwi-* skill directories. The global scope is additionally gated per agent by agent-home presence.
// Skill degradation (missing source, conflicts, absent agent) warns without aborting. Returns one outcome per
// agent so a caller can act only on an agent whose pass completed (FR-NODE-224).
async function provisionSkills(root: string, input: InitProjectInput, output: InitProjectOutput, warnings: string[], dryRun: boolean, scope: SkillProvisionScope): Promise<GlobalSkillOutcome[]> {
  const label = scope === "global" ? " global" : "";
  const outcomes: GlobalSkillOutcome[] = [];
  let globalCtx: GlobalSkillContext | undefined;
  if (scope === "global") {
    globalCtx = resolveGlobalSkillContext(input);
    if (!globalCtx.homeDir) {
      warnings.push("skills global: home directory is unavailable — global skill provisioning skipped");
      return SKILL_PROVISION_AGENTS.map((agent) => ({ agent, completed: false, reason: "home directory is unavailable", names: [] }));
    }
  }
  for (const agent of SKILL_PROVISION_AGENTS) {
    if (scope === "global" && globalCtx && !(await isAgentHomePresent(agent, globalCtx))) {
      warnings.push(`skills(${agent}) global: ${agent} home directory not found — skipped`);
      outcomes.push({ agent, completed: false, reason: `${agent} home directory not found`, names: [] });
      continue;
    }
    try {
      const options = {
        projectRoot: { root },
        agent,
        selector: "all",
        scope,
        dryRun,
        ...(scope === "global" && globalCtx
          ? { homeDir: globalCtx.homeDir, ...(globalCtx.codexHome ? { env: { CODEX_HOME: globalCtx.codexHome } } : {}) }
          : {}),
        ...(input.skillSourceBaseDir ? { sourceBaseDir: input.skillSourceBaseDir } : {})
      };
      // @req FR-NODE-230 AC-2 — the dry-run passes the same conflict refusal as the real run, so it can
      // never plan as created a skill the real run will not write.
      const provisioned = await installSkill(options);
      if (!provisioned.ok) {
        warnings.push(`skills(${agent})${label}: ${provisioned.error.message}`);
        // @req FR-NODE-230 AC-1 — the per-skill reasons name the skill and its destination; the summary alone names neither.
        warnings.push(...provisioned.diagnostics.map((diagnostic) => `skills(${agent})${label}: ${diagnostic.message}`));
        outcomes.push({ agent, completed: false, reason: provisioned.error.message, names: [] });
        continue;
      }
      foldSkillResults(provisioned.value, output, warnings);
      // FR-NODE-084 — the orphan kiwi-* prune runs ONLY at project scope. The shared global home may host
      // skills provisioned by another project or a different speckiwi version; pruning by one project's
      // source set could delete them. The global pass installs/updates only, never prunes.
      if (scope === "project") {
        const prune = await removeManagedKiwiSkills({
          destinationRoot: provisioned.value.destinationRoot,
          agent,
          // The current source set: only what has left it is a candidate here. FR-NODE-190's removal
          // passes an empty set to the same verdict.
          keepNames: provisioned.value.results.map((result) => result.name),
          dryRun
        });
        output.removed.push(...prune.removed);
        warnings.push(...prune.warnings);
      }
      const names = provisioned.value.results.map((result) => result.name);
      const elsewhere = scope === "global" && agent === "claude" && globalCtx ? claudeConfigElsewhere(globalCtx) : undefined;
      if (elsewhere !== undefined) warnings.push(`skills(${agent})${label}: ${elsewhere}`);
      if (elsewhere !== undefined) outcomes.push({ agent, completed: false, reason: elsewhere, names });
      else outcomes.push({ agent, completed: true, names });
    } catch (error) {
      // The skills step degrades non-fatally: any per-agent failure (Result error or raw throw, e.g. an
      // fs error against a read-only home) is recorded as a warning and init proceeds.
      warnings.push(`skills(${agent})${label}: ${(error as Error).message}`);
      outcomes.push({ agent, completed: false, reason: (error as Error).message, names: [] });
    }
  }
  return outcomes;
}

function foldSkillResults(plan: SkillInstallPlan, output: InitProjectOutput, warnings: string[]): void {
  for (const result of plan.results) {
    switch (result.operation) {
      case "install":
        output.created.push(result.destination);
        break;
      case "update":
        output.updated.push(result.destination);
        break;
      case "skip":
        output.skipped.push(result.destination);
        break;
    }
  }
  // @req FR-NODE-228 — the old copies a Codex global install took out of the deprecated root.
  output.removed.push(...(plan.deprecatedRootCleanup?.removed ?? []));
  warnings.push(...(plan.deprecatedRootCleanup?.warnings ?? []).map((warning) => `skills(${plan.agent}) global: ${warning}`));
}
