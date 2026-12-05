import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { MutationResult, ProjectRoot, TextFile } from "../types.js";
import { mutationFail, mutationOk } from "../mutation/guards.js";
import { withSrsMutationLock } from "../mutation/srs-lock.js";
import type { FileTransaction } from "../patch/file-transaction.js";
import { initProject, type InitOnboardingReport, type InitProjectOutput } from "./init-project.js";
import { unregisterSpeckiwiMcp, type AgentCliRunner } from "./mcp-registration.js";
import { findGlobalDestinationCollision, removeProjectSkillCopies } from "./remove-project.js";
import { gitTrackedPaths } from "../root-facts.js";
import { discoverSrsDocuments, discoverSrsFiles, srsDocumentFiles } from "../parser/discover.js";
import { findMetadataTableRange, isRulesMetadataRow } from "./index-metadata.js";
import { BUNDLED_SDS_RULES_FILENAME, BUNDLED_SRS_RULES_FILENAME, renderIndexRulesRow } from "./templates.js";
import { bundledVersionFor, refreshRulesPointers, rewriteRulesReferences, scanRulesReferences, scanSpecRulesPointers } from "./rules-references.js";
import { pathMissingFromMessage } from "../fs/error-path.js";

// @req FR-NODE-091
//
// `speckiwi init` refreshes tool-owned artifacts and leaves author-owned ones alone. That boundary is
// not an oversight — it is what closed the defect where `--force` silently deleted requirements — so
// the two repairs an old project still needs after init cannot live inside init:
//
//   1. A reference to a rules document this release prunes is left dangling. This repository's own
//      CLAUDE.md and AGENTS.md carried exactly that line, as did three shipped skills.
//   2. An index with no `| Rules |` row never gets one: the pointer refresh only ever *replaces* a row,
//      so `doctor` warns forever and its own remediation admits it.
//
// So this is an explicit migration that writes only when its caller asks. The default belongs to the
// caller, not here: since IR-CLI-088 the CLI asks for the performed run unless given `--dry-run`.

const INDEX_RELATIVE_PATH = "docs/spec/00.index.md";

/** The hook files init manages, reported as they stood before the refresh and as the run leaves them. */
const MANAGED_HOOKS: readonly string[] = [".git/hooks/pre-commit", ".claude/settings.json", ".codex/hooks.json"];

/** What this command will not do, stated so a reader never assumes more than it performs. */
const BOUNDARIES: readonly string[] = [
  "Scope SRS documents are never renumbered; an existing numbering scheme is left as it is.",
  "No requirement body is edited — changing one is a governance mutation, not a migration. Under docs/spec/ this writes only the rules pointers — the metadata Rules row of every SRS document at any depth (the index included) and the index's Reference Documents entry for the rules, each linked from that document's own directory — plus the tool-owned scaffolds the refresh creates when they are missing (90.appendix.md, steps/state.md).",
  "A hook that is missing is installed; .git/hooks lies outside the working tree and is shared by every worktree of the repository. A hook that already exists is never overwritten, except a pre-commit hook byte-identical to the one an older speckiwi release rendered, which is replaced with the current one; each hook is reported with its state before the run and after it."
];

export interface UpgradeProjectInput {
  /**
   * Perform the plan. Absent or false plans and writes nothing. This is the operation's own default,
   * not the CLI's: `speckiwi upgrade` passes true unless `--dry-run` is given (IR-CLI-088).
   */
  apply?: boolean;
  ignoreLock?: boolean;
  /** Delegated to init; both default on, matching a plain `speckiwi init`. */
  installSkills?: boolean;
  registerMcp?: boolean;
  /**
   * @req FR-NODE-189 — refresh the installed agents' global skills as well. Everything this implies
   * (the per-agent home-presence gate, the install/update/skip classification, and the absence of an
   * orphan prune at global scope) is FR-NODE-084's behaviour, reached by handing the flag to the init
   * this command already delegates to. Nothing below resolves a global destination itself: a second
   * resolution is how IR-CLI-086's three entry points came to disagree about where a global install
   * lands, and here the disagreement would be silent — a refresh of a directory nobody installs into,
   * reported as success.
   */
  installSkillsGlobal?: boolean;
  /** @req FR-NODE-224 AC-6 — handed to init: the 4.1.0 project-scope refresh, and no migration off it. */
  projectInstall?: boolean;
  /** Handed to init, the only way either command reaches an agent CLI (FR-NODE-223 AC-8). */
  agentCli?: AgentCliRunner;
  /** Test/DI seams, passed straight through to init so a global run can be made hermetic. */
  globalHomeDir?: string;
  globalCodexHome?: string;
  globalClaudeConfigDir?: string;
  skillSourceBaseDir?: string;
}

export interface RulesReferenceFinding {
  filePath: string;
  line: number;
  /** `filePath:line`, so both the JSON and the human report locate the change. */
  location: string;
  from: string;
  to: string;
  /** `repair` for a managed agent file; `report` for a mention this command refuses to rewrite. */
  action: "repair" | "report";
}

export interface UpgradeProjectOutput {
  /** False for a plan: every finding below describes an intention, not a completed change. */
  applied: boolean;
  /** The tool-owned refresh, exactly as init reports it — including init's own warnings. */
  init: InitProjectOutput;
  /** Present only when the index metadata table had no Rules row. */
  rulesRowInsertion?: { filePath: string; line: number; row: string };
  references: RulesReferenceFinding[];
  /**
   * Hook state before the refresh, and `after` it — under a plan, as the run would leave it. @req FR-NODE-338 AC-4
   */
  hooks: Array<{ filePath: string; state: "pre-existing" | "absent"; after: "created" | "updated" | "unchanged" | "absent" }>;
  boundaries: readonly string[];
  /**
   * What the migration off project copies removed (FR-NODE-224), or under a plan would remove. Init's
   * own orphan prune stays in `init.removed`.
   */
  removed: string[];
  /** This command's own warnings; init's are in `init.warnings`. */
  warnings: string[];
}

export async function upgradeProject(root: ProjectRoot, input: UpgradeProjectInput): Promise<MutationResult<UpgradeProjectOutput>> {
  const apply = input.apply === true;
  return withSrsMutationLock(
    root,
    { operation: "upgrade_project", ignoreLock: input.ignoreLock, dryRun: !apply },
    () => upgradeUnlocked(root, input, apply)
  );
}

async function upgradeUnlocked(root: ProjectRoot, input: UpgradeProjectInput, apply: boolean): Promise<MutationResult<UpgradeProjectOutput>> {
  const warnings: string[] = [];

  // Order matters, and it is the opposite of the obvious one. The author-owned repairs run BEFORE the
  // refresh so a plan and an apply report the same thing. Init replaces the managed agent block in
  // place, and that block cites the rules documents itself: with the refresh first, an apply would scan
  // an already-repaired file and report different lines — or none — where the plan reported two. Every
  // project an older speckiwi initialised carries such a block, so that is the normal case, not an edge.
  //
  // Every read that can fail comes before the first write: a document this command cannot read stops it
  // with nothing written (FR-NODE-091).
  const srs = await readSrsDocuments(root);
  if ("failure" in srs) return mutationFail("UPGRADE_READ_FAILED", srs.failure);
  const hooks = await reportHooks(root.root);
  // Every line number this command reports is the file as it stood before the run, in a plan and an
  // apply alike: the Rules row is planned against the original index and inserted after the repairs,
  // so the repairs never see the line the insertion would add.
  const indexPath = path.join(root.root, ...INDEX_RELATIVE_PATH.split("/"));
  const insertion = planRulesRowInsertion(await readFile(indexPath, "utf8").catch(() => undefined), warnings);
  const repairs = await planRulesReferenceRepairs(root.root, srs.files);
  // @req FR-NODE-263 — the repairs and the Rules row are written in the refresh's own file transaction,
  // ahead of it, so a refresh that fails puts them back with everything it wrote itself.
  const authorOwnedWrites = async (transaction: FileTransaction): Promise<void> => {
    for (const rewrite of repairs.rewrites) await transaction.write(rewrite.absolutePath, rewrite.next);
    if (insertion) await transaction.write(indexPath, withRulesRowInserted(await readFile(indexPath, "utf8")));
  };

  const initResult = await initProject(
    root,
    {
      dryRun: !apply,
      // This command already holds the lock; init must not try to take it again.
      skipLock: true,
      installSkills: input.installSkills !== false,
      registerMcp: input.registerMcp !== false,
      // Spread rather than passed as `false`, so a run without the flag hands init exactly the input it
      // received before this option existed.
      ...(input.installSkillsGlobal ? { installSkillsGlobal: true } : {}),
      ...(input.projectInstall ? { projectInstall: true } : {}),
      ...(input.agentCli ? { agentCli: input.agentCli } : {}),
      ...(input.globalHomeDir ? { globalHomeDir: input.globalHomeDir } : {}),
      ...(input.globalCodexHome ? { globalCodexHome: input.globalCodexHome } : {}),
      ...(input.globalClaudeConfigDir ? { globalClaudeConfigDir: input.globalClaudeConfigDir } : {}),
      ...(input.skillSourceBaseDir ? { skillSourceBaseDir: input.skillSourceBaseDir } : {})
    },
    apply ? authorOwnedWrites : undefined
  );
  if (!initResult.ok || !initResult.value) {
    // The refresh failure is the whole command's failure, reported verbatim rather than re-worded.
    // No input reaches this: initProject returns only a success result, and the lock it would otherwise
    // fail on is skipped above because this command already holds it. The check stays because
    // MutationResult is a union — it is a type obligation, not a live path, and adding a seam to drive
    // it would put test-only indirection in the command. A genuine filesystem failure escapes as a
    // rejection and is reported at the CLI boundary instead; both facts are pinned by
    // test/core/bootstrap/upgrade-refresh-failure.fr-node-091.test.ts.
    return {
      ok: false,
      error: initResult.error ?? { code: "UPGRADE_REFRESH_FAILED", message: "the init refresh returned no result" },
      diagnostics: initResult.diagnostics,
      diagnosticsSummary: initResult.diagnosticsSummary
    };
  }

  const removed: string[] = [];
  const onboarding = initResult.value.onboarding;
  if (onboarding?.scope === "global") await migrateOffProjectCopies(root.root, input, onboarding, apply, removed, warnings);

  return mutationOk({
    applied: apply,
    init: initResult.value,
    ...(insertion ? { rulesRowInsertion: insertion } : {}),
    references: repairs.findings,
    hooks: hooksAfter(root.root, hooks, initResult.value),
    boundaries: BOUNDARIES,
    removed,
    warnings
  });
}

/**
 * Moves a project off the copies a global install replaces. @req FR-NODE-224
 *
 * Measured (research 40): a project `.mcp.json` key shadows a user-scope registration of the same name,
 * and Codex loads a project skill copy beside the global one rather than instead of it, so leaving the
 * copies keeps the old version in front. Each removal waits for confirmation that its replacement
 * exists, and deletes only what the `speckiwi remove` proofs show SpecKiwi wrote. Under a plan it lists
 * what the run would remove once the global install is confirmed.
 */
async function migrateOffProjectCopies(
  rootPath: string,
  input: UpgradeProjectInput,
  onboarding: InitOnboardingReport,
  apply: boolean,
  removed: string[],
  warnings: string[]
): Promise<void> {
  const removedPaths: string[] = [];
  // An empty list means the skill step did not run at all (`--no-skills`).
  if (onboarding.globalSkills.length > 0) {
    // FR-NODE-192 — where the project skill directory is the global one, its copies ARE the global install.
    const collision = await findGlobalDestinationCollision(rootPath, input);
    if (collision) {
      warnings.push(
        `project skills kept: this project's ${collision.agent} skill directory ${collision.destination} is also its global skill directory, so removing the project copies would remove the global install.`
      );
    } else {
      for (const outcome of onboarding.globalSkills) {
        if (!outcome.completed) {
          warnings.push(`skills(${outcome.agent}): project copies kept — the global skill pass did not complete (${outcome.reason ?? "no reason reported"}).`);
          continue;
        }
        // Only the skills the global pass placed: a project copy with no global counterpart is the agent's only copy.
        const result = await removeProjectSkillCopies(rootPath, outcome.agent, input, apply, outcome.names);
        removed.push(...result.removed);
        removedPaths.push(...result.removed);
        warnings.push(...result.warnings);
      }
    }
  }
  if (input.registerMcp !== false) {
    // A plan cannot run the agent CLI, so it lists the key a confirmed registration would remove.
    const confirmed = !apply || onboarding.mcpConfirmed.includes("claude");
    const mcpJson = path.join(rootPath, ".mcp.json");
    // A failed write (read-only, locked by an editor) must not discard the report of the copies already
    // removed above — the same hazard `remove` guards each of its steps against.
    const key = await unregisterSpeckiwiMcp(rootPath, { dryRun: !apply || !confirmed, ownedOnly: true }).catch((error: Error) => {
      warnings.push(`${mcpJson}: kept the speckiwi key — it could not be rewritten (${error.message}); remove the key by hand.`);
      return undefined;
    });
    if (key === undefined) {
      // reported above
    } else if (key.status === "unreadable") {
      warnings.push(`${key.filePath}: left untouched — it is not readable as a JSON object with an mcpServers map, so a speckiwi key in it may still shadow the user-scope registration.`);
    } else if (key.status === "removed" && confirmed) {
      removed.push(`${key.filePath}#mcpServers.speckiwi`);
      removedPaths.push(key.filePath);
    } else if (key.status === "removed") {
      warnings.push(`${key.filePath}: kept the speckiwi key — the Claude user-scope registration was not confirmed, so the project key is still the only one Claude has.`);
    } else if (key.status === "foreign") {
      warnings.push(`${key.filePath}: kept the speckiwi key — its value is not the launcher SpecKiwi writes for this project, so it was set by hand; remove it yourself once the user-scope registration serves you.`);
    }
  }
  const tracked = await gitTrackedPaths(rootPath, removedPaths);
  if (tracked.length > 0) {
    warnings.push(
      `${tracked.length} file(s) this run ${apply ? "removed or edited" : "would remove or edit"} are tracked by git (first: ${tracked[0]}): commit the change, and each collaborator then needs the global install — run \`speckiwi init\` on their machine.`
    );
  }
}

/**
 * Plans adding the bundled Rules pointer to the index metadata table when it has none, against the index as it stood before the run.
 *
 * Anchored to the `| Field | Value |` table — not to "the first table in the file", and not to a
 * whole-file search for the row. An index that opens with a summary table would otherwise get the row
 * in that table while the real one still lacked it, and a `| Rules |`-prefixed row anywhere else (a
 * glossary entry, or a scope literally named `Rules`) would make this repair a silent no-op while
 * doctor kept warning forever.
 */
function planRulesRowInsertion(
  existing: string | undefined,
  warnings: string[]
): { filePath: string; line: number; row: string } | undefined {
  if (existing === undefined) return undefined; // No index; init scaffolds one with the row included.
  const lines = existing.split(/\r?\n/);
  const range = findMetadataTableRange(lines);
  if (range === undefined) {
    warnings.push(`${INDEX_RELATIVE_PATH}: no \`| Field | Value |\` metadata table found, so no Rules row was inserted.`);
    return undefined;
  }
  if (lines.slice(range.first, range.last + 1).some((line) => isRulesMetadataRow(line))) return undefined;
  return { filePath: INDEX_RELATIVE_PATH, line: range.last + 2, row: renderIndexRulesRow() };
}

/** The index with the bundled Rules row added at the end of its metadata table. */
function withRulesRowInserted(existing: string): string {
  // Alternating content/terminator parts, so an insertion leaves every other line ending byte-identical.
  const parts = existing.split(/(\r\n|\n)/);
  const lines = parts.filter((_, index) => index % 2 === 0);
  const range = findMetadataTableRange(lines);
  if (range === undefined || lines.slice(range.first, range.last + 1).some((line) => isRulesMetadataRow(line))) return existing;
  const row = renderIndexRulesRow();
  // The new row borrows the terminator of the row it follows, so a CRLF index stays CRLF and a file
  // with mixed endings is not renormalised.
  const terminatorSlot = range.last * 2 + 1;
  const terminator = parts[terminatorSlot];
  const next =
    terminator === undefined
      ? // The metadata table ends at EOF with no final terminator. The new row needs one BEFORE it,
        // not after: appending `row + eol` welded the row onto the end of the previous one, turning a
        // two-cell metadata row into a four-cell row and leaving no Rules row at all.
        [...parts, parts.find((_, index) => index % 2 === 1) ?? "\n", row]
      : [...parts.slice(0, terminatorSlot + 1), row, terminator, ...parts.slice(terminatorSlot + 1)];
  return next.join("");
}

/**
 * Plans the repair of dangling references in the managed agent files and the rules pointers the tool
 * wrote into the SRS documents, and reports — never rewrites — the ones found elsewhere under `docs/`. A note
 * recording which rules version a project used to follow is a record, not a defect, and rewriting it
 * would corrupt the history it exists to keep. A requirement that quotes an old rules file is left to
 * its author; validation already reports it.
 */
async function planRulesReferenceRepairs(
  rootPath: string,
  srsFiles: ReadonlyArray<{ relativePath: string; lines: readonly string[] }>
): Promise<{ findings: RulesReferenceFinding[]; rewrites: Array<{ absolutePath: string; next: string }> }> {
  const scan = await scanRulesReferences(rootPath);
  const isBroken = (document: string): boolean => !survivesRefresh(document);
  const findings: RulesReferenceFinding[] = [];
  const rewrites: Array<{ absolutePath: string; next: string }> = [];

  const repairFiles = async (
    filePaths: readonly string[],
    rewrite: (text: string, filePath: string) => { next: string; changes: ReadonlyArray<{ line: number; from: string; to: string }> }
  ): Promise<void> => {
    for (const filePath of new Set(filePaths)) {
      const absolutePath = path.join(rootPath, filePath);
      const text = await readFile(absolutePath, "utf8").catch(() => undefined);
      if (text === undefined) continue;
      const rewritten = rewrite(text, filePath);
      if (rewritten.changes.length === 0) continue;
      rewrites.push({ absolutePath, next: rewritten.next });
      for (const change of rewritten.changes) {
        findings.push({ filePath, line: change.line, location: `${filePath}:${change.line}`, from: change.from, to: change.to, action: "repair" });
      }
    }
  };
  await repairFiles(scan.agentFiles.map((match) => match.filePath), (text) => rewriteRulesReferences(text, isBroken));
  // @req FR-PARSE-044 AC-6 — every tool-owned rules pointer under docs/spec, found by the same scan doctor
  // judges, so every pointer doctor warns about is rewritten here. The index is included: a plain init
  // may refresh only its metadata row (FR-NODE-085 AC-5), which leaves the reference entry to this migration.
  await repairFiles(
    scanSpecRulesPointers(srsFiles).filter((pointer) => pointer.needsRefresh).map((pointer) => pointer.filePath),
    (text, filePath) => refreshRulesPointers(text, filePath)
  );

  for (const match of scan.otherDocs) {
    if (!isBroken(match.document)) continue;
    findings.push({
      filePath: match.filePath,
      line: match.line,
      location: match.location,
      from: match.token,
      to: match.token.replace(match.version, () => bundledVersionFor(match.family)),
      action: "report"
    });
  }

  return { findings, rewrites };
}

/**
 * The SRS documents the parser reads, which is the set whose rules pointers this migration owns
 * (FR-PARSE-044 AC-6) and the set doctor judges. Read by the parser's own discovery, so it is the same
 * set; a project with no index yet still has its scope documents read, because init will create the
 * index already current and the scope documents' pointers are this command's to repair in the same
 * run. A read failure is this command's failure, reported with the file it could not read
 * (FR-NODE-091): Node's error for a directory names no file, and readUtf8File attaches it as `path`.
 */
async function readSrsDocuments(root: ProjectRoot): Promise<{ files: TextFile[] } | { failure: string }> {
  const indexExists = await stat(path.join(root.root, ...INDEX_RELATIVE_PATH.split("/"))).then(() => true, () => false);
  return (indexExists ? discoverSrsFiles(root) : discoverSrsDocuments(root)).then(
    (set) => ({ files: srsDocumentFiles(set) }),
    (error: NodeJS.ErrnoException) => {
      const missing = pathMissingFromMessage(error);
      return { failure: missing === undefined ? error.message : `${error.message} (${missing})` };
    }
  );
}

/**
 * Whether a rules document will still be installed once init has refreshed `docs/rule`.
 *
 * This is deliberately the *post*-refresh set rather than what is on disk now. Init prunes every rules
 * document whose name is not the bundled one, so judging by the current directory would make a plan
 * report nothing while the apply repaired two files — a plan that lies about the apply. The two bundled
 * names are the whole answer: a reference can only name a `<family>-MD-Rules-v<x.y.z>.md` document, and
 * init's prune pattern matches exactly that shape.
 */
function survivesRefresh(document: string): boolean {
  return document === BUNDLED_SRS_RULES_FILENAME || document === BUNDLED_SDS_RULES_FILENAME;
}

/**
 * Hook state as it stood before the refresh. Observed first on purpose: read afterwards, a hook init
 * had just created would be indistinguishable from a consumer hook the migration refused to touch, and
 * the report would carry no information at all.
 */
async function reportHooks(rootPath: string): Promise<Array<{ filePath: string; state: "pre-existing" | "absent" }>> {
  const reported: Array<{ filePath: string; state: "pre-existing" | "absent" }> = [];
  for (const relativePath of MANAGED_HOOKS) {
    const present = await stat(path.join(rootPath, ...relativePath.split("/")))
      .then((entry) => entry.isFile())
      .catch(() => false);
    reported.push({ filePath: relativePath, state: present ? "pre-existing" : "absent" });
  }
  return reported;
}

/**
 * @req FR-NODE-338 AC-4 — each hook as the run leaves it, read from what init reported writing rather
 * than from disk, so a plan answers the same as the apply it describes.
 */
function hooksAfter(
  rootPath: string,
  before: ReadonlyArray<{ filePath: string; state: "pre-existing" | "absent" }>,
  init: InitProjectOutput
): UpgradeProjectOutput["hooks"] {
  return before.map((entry) => {
    const absolute = path.join(rootPath, ...entry.filePath.split("/"));
    if (init.created.includes(absolute)) return { ...entry, after: "created" };
    if (init.updated.includes(absolute)) return { ...entry, after: "updated" };
    return { ...entry, after: entry.state === "pre-existing" ? "unchanged" : "absent" };
  });
}
