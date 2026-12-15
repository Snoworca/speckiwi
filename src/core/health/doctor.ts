import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { ParsedWorkspace } from "../types.js";
import { splitDiagnostics } from "../diagnostic.js";
import { gitToplevelOf, realpathProbe } from "../root-facts.js";
import { normaliseRoot } from "../orchestrator/preflight.js";
import {
  AGENT_INSTRUCTION_VERSION,
  BUNDLED_RULES_VERSION,
  BUNDLED_SDS_RULES_FILENAME,
  BUNDLED_SRS_RULES_FILENAME
} from "../bootstrap/templates.js";
import { scanAgentFileRulesReferences, scanSpecRulesPointers, specDocumentRole } from "../bootstrap/rules-references.js";
import { agentInstructionBlockWrittenByNewer, findAgentInstructionBlock, isAgentInstructionBlockCurrent } from "../bootstrap/init-project.js";
import { claudeImportsAgents, miscasedAgentsImportLines } from "../bootstrap/claude-agents-import.js";
import { STATUS_CACHE_ENTRY, trackedStatusCacheWarning } from "../bootstrap/status-cache-gitignore.js";
import { NODE_FLOOR, PACKAGE_VERSION, engineFloorVersion, parseNodeFloor, type NodeFloor, type NodeVersionTuple } from "../package-version.js";
import { bundledSkillsBaseDir, deprecatedCodexCandidates, removeManagedKiwiSkills, resolveDeprecatedCodexSkillsRoot, resolveSkillDestinationRoot } from "../skills/install-skill.js";
import type { SkillInstallOptions } from "../skills/types.js";
import { nameOtherSrsRoots, otherSrsRootsOf, otherSrsRootsSentence } from "../other-srs-roots.js";

// @req IR-CLI-065
// IR-CLI-065 — `speckiwi doctor` consolidated environment health diagnosis.
//
// The doctor reports one diagnosis check per health topic the SRS enumerates: docs spec presence and
// parseability, agent workflow block version currency, bundled-versus-installed rules version drift,
// project root versus git top level (FR-NODE-179), Active Target set, scope and target consistency,
// and Node version. Every check carries a closed
// {ok, warn, fail} state plus a non-empty remediation hint (AC-1). The report is rendered as a plain
// data object so the CLI can serialize it for --json (AC-2). The diagnosis is pure read — it never
// writes a file (AC-3); the optional repair is the CLI's --fix path, which re-runs the idempotent init
// workflow-block upsert only (AC-4) and lives in the CLI layer, not here.

/** A single health-state verdict in the doctor's closed state set. */
export type HealthState = "ok" | "warn" | "fail";

/** One diagnosis check the doctor reports. */
export interface DoctorCheck {
  /** The SRS health topic this check covers. */
  topic: string;
  /** Short human label for the check. */
  label: string;
  /** The closed {ok, warn, fail} health verdict. */
  state: HealthState;
  /** Human-readable finding for this check. */
  message: string;
  /** Non-empty actionable remediation hint (always present, even when ok). */
  remediation: string;
}

/** The consolidated doctor diagnosis: the ordered set of per-topic checks. */
export interface DoctorReport {
  checks: DoctorCheck[];
}

// @req IR-CLI-065
// The agent files the workflow-block currency check inspects (the same pair init upserts).
const AGENT_FILES: readonly string[] = ["CLAUDE.md", "AGENTS.md"];

// @req IR-CLI-065
/** Extracts the leading semver (X.Y.Z or X.Y) token from a string, or undefined when absent. */
function extractVersion(text: string): string | undefined {
  return /\bv?(\d+(?:\.\d+){1,2})\b/.exec(text)?.[1];
}

// @req IR-CLI-065
/** Reads a file as UTF-8, returning undefined when it is absent or unreadable. */
async function readOrUndefined(target: string): Promise<string | undefined> {
  try {
    return await readFile(target, "utf8");
  } catch {
    return undefined;
  }
}

// @req IR-CLI-065
/**
 * Docs spec presence and parseability: the workspace must expose at least one parsed requirement
 * record and carry no structural parse-time errors. A parse error is a fail; an empty-but-clean
 * spec is a warn (nothing to diagnose yet); otherwise ok.
 */
function checkSpecPresence(workspace: ParsedWorkspace): DoctorCheck {
  const topic = "docs spec presence and parseability";
  const { errors } = splitDiagnostics(workspace.diagnostics);
  if (errors.length > 0) {
    return {
      topic,
      label: "Docs spec parseable",
      state: "fail",
      message: `docs/spec has ${errors.length} parse-time error(s)`,
      remediation: "Run `speckiwi validate` and fix the reported SRS parse errors so the spec parses cleanly."
    };
  }
  if (workspace.records.length === 0) {
    return {
      topic,
      label: "Docs spec present",
      state: "warn",
      message: "docs/spec parses but holds no requirement records",
      remediation: "Add at least one requirement with `speckiwi add-requirement`, or run `speckiwi init` to scaffold the spec."
    };
  }
  return {
    topic,
    label: "Docs spec present",
    state: "ok",
    message: `docs/spec parses with ${workspace.records.length} requirement record(s)`,
    remediation: "No action needed; docs/spec is present and parses cleanly."
  };
}

// @req IR-CLI-065
// @req FR-NODE-225 AC-7
/**
 * Agent workflow block version currency: AGENTS.md, and CLAUDE.md unless it imports AGENTS.md, should carry the
 * block exactly as this package renders it, the same test init uses to skip the file. A missing file
 * or a block that differs in any line warns (repairable with --fix); all present and current is ok.
 */
async function checkWorkflowCurrency(root: string): Promise<DoctorCheck> {
  const topic = "agent workflow block version currency";
  const stale: string[] = [];
  const newer: string[] = [];
  const claude = await readOrUndefined(path.join(root, "CLAUDE.md"));
  // @req FR-NODE-355 AC-5 — a CLAUDE.md that imports AGENTS.md is complete without the block; a copy left in it is the fault.
  const claudeImports = claude !== undefined && claudeImportsAgents(claude);
  const claudeBlock = claudeImports ? findAgentInstructionBlock(claude) : undefined;
  const duplicated = claudeBlock !== undefined;
  const miscased = claude === undefined ? [] : miscasedAgentsImportLines(claude);
  for (const agentFile of AGENT_FILES) {
    if (agentFile === "CLAUDE.md" && claudeImports) continue;
    const body = await readOrUndefined(path.join(root, agentFile));
    if (body !== undefined && isAgentInstructionBlockCurrent(body)) continue;
    const writer = body === undefined ? undefined : agentInstructionBlockWrittenByNewer(body);
    if (writer !== undefined) newer.push(`${agentFile} (speckiwi ${writer})`);
    else stale.push(agentFile);
  }
  const findings: string[] = [];
  const remedies: string[] = [];
  // @req FR-NODE-225 AC-10 — init and --fix keep a block a newer SpecKiwi wrote, so for that block they are not the remedy.
  const duplicateWriter = duplicated && claude !== undefined ? agentInstructionBlockWrittenByNewer(claude) : undefined;
  if (duplicateWriter !== undefined) {
    findings.push(`CLAUDE.md imports AGENTS.md and still holds a workflow block that speckiwi ${duplicateWriter} wrote, so Claude Code loads it twice`);
    remedies.push("Update the CLI with `npm install -g speckiwi@latest`, then run `speckiwi init` to remove the block from CLAUDE.md.");
  } else if (claudeBlock?.hasEndMarker === false) {
    // init and --fix never cut a heading whose end they cannot find, so they are not the remedy either.
    findings.push("CLAUDE.md imports AGENTS.md and still holds a workflow heading that has no end marker");
    remedies.push("Remove that heading and its section from CLAUDE.md by hand.");
  } else if (duplicated) {
    findings.push("CLAUDE.md imports AGENTS.md and still holds a workflow block, so Claude Code loads it twice");
    remedies.push("Run `speckiwi doctor --fix` (or `speckiwi init`) to remove the block from CLAUDE.md.");
  }
  if (miscased.length > 0) {
    findings.push(`CLAUDE.md line ${miscased.join(", ")} imports a lowercase agents.md, which a case-sensitive file system does not find`);
    remedies.push("Write the import line as `@AGENTS.md`.");
  }
  const withImportFindings = (check: DoctorCheck): DoctorCheck => {
    if (findings.length === 0) return check;
    const message = check.state === "ok" ? findings.join("; ") : [check.message, ...findings].join("; ");
    const remediation = check.state === "ok" ? remedies.join(" ") : [check.remediation, ...remedies].join(" ");
    return { ...check, state: "warn", message, remediation };
  };
  return withImportFindings(blockCurrency(topic, newer, stale, claudeImports));
}

function blockCurrency(topic: string, newer: readonly string[], stale: readonly string[], claudeImports: boolean): DoctorCheck {
  // @req FR-NODE-225 AC-10 — --fix would rewrite these with this older version, so it is not offered.
  if (newer.length > 0) {
    return {
      topic,
      label: "Agent workflow block current",
      state: "warn",
      message: `workflow block written by a newer SpecKiwi than this ${PACKAGE_VERSION} in: ${newer.join(", ")}`,
      remediation: "Update the CLI with `npm install -g speckiwi@latest`; the workflow block is left as the newer version wrote it."
    };
  }
  if (stale.length > 0) {
    return {
      topic,
      label: "Agent workflow block current",
      state: "warn",
      message: `workflow block missing or outdated in: ${stale.join(", ")} (current v${AGENT_INSTRUCTION_VERSION})`,
      remediation: "Run `speckiwi doctor --fix` (or `speckiwi init`) to re-upsert the current agent workflow block."
    };
  }
  return {
    topic,
    label: "Agent workflow block current",
    state: "ok",
    message: claudeImports
      ? `agent workflow block is current (v${AGENT_INSTRUCTION_VERSION}) in AGENTS.md, which CLAUDE.md imports`
      : `agent workflow block is current (v${AGENT_INSTRUCTION_VERSION}) in ${AGENT_FILES.join(", ")}`,
    remediation: "No action needed; the agent workflow block is current."
  };
}

// @req IR-CLI-065 @req FR-NODE-085
/**
 * Bundled-versus-installed rules version drift: compares this package's bundled SRS-MD rules version
 * against the version the workspace index's Rules link advertises, and confirms the bundled-version
 * rules document exists on disk (FR-NODE-085 AC-8) rather than trusting the index pointer alone.
 * A missing document, a mismatch, or an index that declares no rules version warns; otherwise ok.
 *
 * Every remediation names `speckiwi upgrade`, never the force flag (AC-7), which would overwrite the
 * requirements index and the scope SRS documents from templates. Not a plain init either: init may
 * change only the index's own Rules row (FR-NODE-085 AC-4/AC-5), so the scope documents' Rules rows
 * would stay on the old version (FR-PARSE-044 AC-6).
 */
async function checkRulesDrift(workspace: ParsedWorkspace): Promise<DoctorCheck> {
  const topic = "bundled versus installed rules version drift";
  const label = "Rules version drift";
  const relPath = `docs/rule/${BUNDLED_SRS_RULES_FILENAME}`;
  const remediation = `Run \`speckiwi upgrade\` to install the bundled rules document at ${relPath} and point the Rules row of every SRS document and the agent instruction block at it; it rewrites no requirement.`;
  const rulesMeta = workspace.index.metadata.Rules ?? workspace.index.metadata.rules;
  const pointers = scanSpecRulesPointers(workspace.files);
  // @req FR-PARSE-044 AC-6 — the index Rules row says which rules are installed only when it is the
  // pointer the tool writes. A row written as a reference-style link is author text: doctor does not
  // read a version from it or report it (validate's SRS-W073 tells the author to fix it by hand).
  const authorRow =
    typeof rulesMeta === "string" && !pointers.some((pointer) => specDocumentRole(pointer.filePath) === "index" && pointer.kind === "metadata-row");
  const installed = typeof rulesMeta === "string" && !authorRow ? extractVersion(rulesMeta) : undefined;
  // @req FR-PARSE-044 AC-6 — a declared older version is reported before the missing file. A project
  // on the previous release never holds the new file, so checking presence first would answer every
  // such project with "missing" and never name the version it is actually on.
  if (installed !== undefined && installed !== BUNDLED_RULES_VERSION) {
    return {
      topic,
      label,
      state: "warn",
      message: `installed rules v${installed} differs from bundled rules v${BUNDLED_RULES_VERSION}`,
      remediation
    };
  }
  const present = await stat(path.join(workspace.root.root, "docs", "rule", BUNDLED_SRS_RULES_FILENAME))
    .then((entry) => entry.isFile())
    .catch(() => false);
  if (!present) {
    return {
      topic,
      label,
      state: "warn",
      message: `${relPath} is missing (the bundled rules document is not installed)`,
      remediation
    };
  }
  if (installed === undefined && !authorRow) {
    return {
      topic,
      label,
      state: "warn",
      message: `cannot determine the installed rules version; bundled is v${BUNDLED_RULES_VERSION}`,
      // init refreshes a stale Rules row but never inserts a missing one into the author-owned index,
      // so this remediation asks for the row rather than promising a command that would not add it.
      remediation: `Add a Rules row to docs/spec/00.index.md pointing at ${relPath}.`
    };
  }
  // @req FR-PARSE-044 AC-6 — the index row is not the only pointer. A plain init raises that row alone
  // (FR-NODE-085 AC-5), so the scope documents' rows and the index reference entry can still name a
  // pruned version while the index reads current. These are tool-written pointers, not requirement
  // bodies, so this does not overlap the reference-presence check below (IR-CLI-077 AC-5).
  // The verdict is upgrade's own (pointerNeedsRefresh), so every pointer named here is one upgrade rewrites.
  const stale = pointers
    .filter((pointer) => pointer.needsRefresh)
    .map((pointer) => `${pointer.filePath}:${pointer.line} (${pointer.text.trim()})`);
  if (stale.length > 0) {
    return {
      topic,
      label,
      state: "warn",
      message: `${stale.length} SRS rules pointer(s) do not point at the bundled rules v${BUNDLED_RULES_VERSION}: ${stale.join(", ")}`,
      remediation
    };
  }
  return {
    topic,
    label,
    state: "ok",
    message: `installed rules ${installed === undefined ? "document" : `v${installed}`} matches bundled rules v${BUNDLED_RULES_VERSION} (${relPath})`,
    remediation: "No action needed; the installed rules document matches the bundled version."
  };
}

// @req IR-CLI-077
/**
 * A rules reference with nothing behind it: an agent instruction file citing a rules document that is
 * not installed under `docs/rule`. The drift check above cannot see this — it reads only the index
 * Rules row — and this is the defect this repository shipped and hand-fixed twice, in CLAUDE.md,
 * AGENTS.md and three skills left pointing at a document a release had pruned.
 *
 * The verdict is presence on disk, so this check reports the current state and nothing more. A citation
 * of a non-bundled document that is still installed does not warn here; the version mismatch is what
 * `checkRulesDrift` above reports. Note that the two states are not both stable: init prunes every
 * non-bundled rules document, and this check warns from that point on.
 *
 * Scope is the managed agent instruction files. Requirement bodies are out of scope for this check
 * because `speckiwi links check` already reports a broken reference in one, with a diagnosis suited to
 * governance content; reporting it here too would give one defect two verdicts.
 */
async function checkRulesReferencePresence(rootPath: string): Promise<DoctorCheck> {
  const topic = "rules document reference presence";
  const label = "Rules reference presence";
  const dangling: string[] = [];
  let bundledMissing = false;
  for (const match of await scanAgentFileRulesReferences(rootPath)) {
    const present = await stat(path.join(rootPath, "docs", "rule", match.document))
      .then((entry) => entry.isFile())
      .catch(() => false);
    if (present) continue;
    dangling.push(`${match.location} -> ${match.document}`);
    if (match.document === BUNDLED_SRS_RULES_FILENAME || match.document === BUNDLED_SDS_RULES_FILENAME) bundledMissing = true;
  }
  if (dangling.length === 0) {
    return {
      topic,
      label,
      state: "ok",
      message: "every rules document referenced by an agent instruction file is installed",
      remediation: "No action needed; every rules reference resolves to an installed document."
    };
  }
  return {
    topic,
    label,
    state: "warn",
    message: `agent instruction files reference rules documents that are not installed: ${dangling.join(", ")}`,
    // Which command clears this depends on which document is missing. When it is a bundled one the
    // reference is already correct and the document simply is not installed, so `upgrade` would rewrite
    // nothing — init is what fixes it. Naming `upgrade` there would describe an action the tool does
    // not take.
    remediation: bundledMissing
      ? `Run \`speckiwi init\` to install the bundled rules documents at docs/rule/${BUNDLED_SRS_RULES_FILENAME} and docs/rule/${BUNDLED_SDS_RULES_FILENAME}.`
      : // @req IR-CLI-088 AC-10 — this read `speckiwi upgrade` for the preview step. Since the
        // default flipped, that command performs the migration, so the remediation was telling the
        // operator to write while calling it a look.
        "Run `speckiwi upgrade --dry-run` to read the planned repairs, then `speckiwi upgrade` to rewrite each reference to the bundled rules document."
  };
}

// @req FR-NODE-082
/**
 * SDS authoring rules installation: the tdd work-mode snippet cites
 * docs/rule/SDS-MD-Rules-v2.6.0.md, so its absence warns with the init remediation.
 * Existence-only by design — no index coupling and no version-drift tracking.
 */
async function checkSdsRulesPresence(rootPath: string): Promise<DoctorCheck> {
  const topic = "SDS authoring rules installation";
  const relPath = `docs/rule/${BUNDLED_SDS_RULES_FILENAME}`;
  const present = await stat(path.join(rootPath, "docs", "rule", BUNDLED_SDS_RULES_FILENAME))
    .then((entry) => entry.isFile())
    .catch(() => false);
  if (!present) {
    return {
      topic,
      label: "SDS rules installed",
      state: "warn",
      message: `${relPath} is missing (the tdd work-mode SDS rules are not installed)`,
      remediation: "Run `speckiwi init` to install the bundled SDS-MD Authoring Rules document."
    };
  }
  return {
    topic,
    label: "SDS rules installed",
    state: "ok",
    message: `${relPath} is installed`,
    remediation: "No action needed; the SDS authoring rules are installed."
  };
}

// @req FR-NODE-083
/** The bundled codex skills source tree shipped inside this package. */
function bundledCodexSkillsRoot(): string {
  return path.join(bundledSkillsBaseDir(), "codex");
}

// @req FR-NODE-229 — the installer's own answer, so the drift check and the install it recommends agree.
function bundledClaudeSkillsRoot(): string {
  return path.join(bundledSkillsBaseDir(), "claude");
}

// @req FR-NODE-083
/** Skill names in a source tree: every direct subdirectory carrying a SKILL.md. */
/**
 * Every file a bundled skill ships, relative to its own directory.
 *
 * @req FR-NODE-173 AC-6 — the drift check compares what a skill ships, not only its entrypoint, so a
 * stale non-entrypoint file is reported instead of passing as current.
 */
async function listSkillPackageFiles(skillDir: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
        continue;
      }
      // The install metadata describes the destination and has no source counterpart.
      if (entry.isFile() && entry.name !== ".speckiwi-skill-install.json") {
        files.push(path.relative(skillDir, absolute).split(path.sep).join("/"));
      }
    }
  }
  await walk(skillDir);
  return files;
}

async function listSkillNames(sourceRoot: string): Promise<string[]> {
  const entries = await readdir(sourceRoot, { withFileTypes: true }).catch(() => []);
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const hasSkill = await stat(path.join(sourceRoot, entry.name, "SKILL.md"))
      .then((skillEntry) => skillEntry.isFile())
      .catch(() => false);
    if (hasSkill) names.push(entry.name);
  }
  return names.sort();
}

// @req FR-NODE-083
/**
 * AC-5 — a workspace-committed exclusions manifest names skills that are intentionally not
 * mirrored (e.g. this repo reserves kiwi-step/kiwi-wave-master as hermeticity leak sentinels,
 * FR-FLOW-029 / committee 2026-07-17 Q7:B). Absent or unparseable manifests fall back to the
 * full source scan so end-user workspaces keep the complete expectation.
 */
async function readMirrorExclusions(mirrorRoot: string): Promise<Set<string>> {
  const raw = await readOrUndefined(path.join(mirrorRoot, ".speckiwi-mirror-exclusions.json"));
  if (raw === undefined) return new Set();
  try {
    const parsed = JSON.parse(raw) as { excluded?: unknown };
    if (!Array.isArray(parsed.excluded)) return new Set();
    return new Set(parsed.excluded.filter((name): name is string => typeof name === "string"));
  } catch {
    return new Set();
  }
}

// @req FR-NODE-083
/**
 * Codex skills mirror drift: compares the bundled skills/codex source tree against the workspace
 * .agents/skills install mirror. The expected set is derived by scanning the source tree (never a
 * hardcoded list) minus the workspace mirror-exclusions manifest (AC-5); a workspace without a
 * mirror is ok (not provisioned is not drift). A skill that is missing from the mirror or whose
 * SKILL.md content diverges from the source warns.
 */
async function checkCodexSkillsMirror(rootPath: string, sourceRoot?: string): Promise<DoctorCheck> {
  const topic = "codex skills mirror drift";
  const label = "Codex skills mirror";
  const mirrorRoot = path.join(rootPath, ".agents", "skills");
  const mirrorExists = await stat(mirrorRoot).then((entry) => entry.isDirectory()).catch(() => false);
  if (!mirrorExists) {
    return {
      topic,
      label,
      state: "ok",
      message: "no .agents/skills mirror is provisioned in this workspace",
      remediation: "No action needed; provision codex skills with `speckiwi init --install-skills` when wanted."
    };
  }
  const source = sourceRoot ?? bundledCodexSkillsRoot();
  const exclusions = await readMirrorExclusions(mirrorRoot);
  const expected = (await listSkillNames(source)).filter((name) => !exclusions.has(name));
  const missing: string[] = [];
  const diverged: string[] = [];
  // Line endings are transport noise, not drift — normalize before comparing.
  const normalizeEol = (text: string): string => text.replace(/\r\n/g, "\n");
  for (const name of expected) {
    const mirrorSkill = await readOrUndefined(path.join(mirrorRoot, name, "SKILL.md"));
    if (mirrorSkill === undefined) {
      missing.push(name);
      continue;
    }
    const sourceSkill = await readOrUndefined(path.join(source, name, "SKILL.md"));
    if (sourceSkill !== undefined && normalizeEol(sourceSkill) !== normalizeEol(mirrorSkill)) diverged.push(name);
  }
  if (missing.length > 0 || diverged.length > 0) {
    const parts = [
      ...(missing.length > 0 ? [`missing from the mirror: ${missing.join(", ")}`] : []),
      ...(diverged.length > 0 ? [`diverged from the source: ${diverged.join(", ")}`] : [])
    ];
    return {
      topic,
      label,
      state: "warn",
      message: `.agents/skills drifted from the bundled codex skills — ${parts.join("; ")}`,
      remediation: "Run `speckiwi skills install codex all` to regenerate the mirror, then review the diff."
    };
  }
  return {
    topic,
    label,
    state: "ok",
    message: `.agents/skills matches the bundled codex skills (${expected.length} skills${exclusions.size > 0 ? `; ${exclusions.size} excluded by manifest` : ""})`,
    remediation: "No action needed; the codex skills mirror is in sync."
  };
}

// @req IR-CLI-080
/**
 * An installed skill destination: where a copy lives, which bundled tree it came from, and how a
 * reader refreshes it. The codex project mirror is deliberately absent — checkCodexSkillsMirror owns
 * that one, and reporting it twice would double-count one drift.
 */
interface InstalledSkillLocation {
  label: string;
  destinationRoot: string;
  sourceRoot: string;
  refresh: string;
}

// @req IR-CLI-080
/** Line endings are transport noise, not drift. */
function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

// @req IR-CLI-080
/** Every file under a skill source's `_shared/kiwi`, as names relative to that directory. */
async function listSharedContractNames(sourceRoot: string): Promise<string[]> {
  const sharedRoot = path.join(sourceRoot, "_shared", "kiwi");
  const entries = await readdir(sharedRoot, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
}

/** The installer options naming a Codex global install for this home; doctor asks the installer where that lands. */
function codexGlobalOptions(rootPath: string, homeDir: string, codexHome: string | undefined): SkillInstallOptions {
  return {
    projectRoot: { root: rootPath },
    agent: "codex",
    selector: "all",
    scope: "global",
    homeDir,
    ...(codexHome ? { env: { CODEX_HOME: codexHome } } : {})
  };
}

// @req IR-CLI-080 AC-10 @req FR-NODE-228
/**
 * The SpecKiwi-owned copies of bundled or retired Codex skills still in the deprecated `${CODEX_HOME:-~/.codex}/skills`,
 * as one finding, or undefined. Ownership is the removal verdict run as a dry-run, so a copy somebody
 * edited or wrote is not counted: that one is theirs, not a leftover the install would take away.
 */
async function deprecatedCodexLeftovers(rootPath: string, homeDir: string, codexHome: string | undefined, codexSource: string): Promise<string | undefined> {
  const root = await resolveDeprecatedCodexSkillsRoot(codexGlobalOptions(rootPath, homeDir, codexHome));
  if (root === undefined) return undefined;
  const bundled = await listSkillNames(codexSource);
  const probe = await removeManagedKiwiSkills({ destinationRoot: root, agent: "codex", keepNames: [], onlyNames: deprecatedCodexCandidates(bundled), dryRun: true });
  // @req FR-NODE-228 AC-10 — an unlistable root is this check's warning, not the whole report's failure.
  const unreadable = probe.kept.find((entry) => entry.path === root);
  if (unreadable !== undefined) return `deprecated codex root ${root} — ${unreadable.detail ?? "could not be read"}`;
  if (probe.removed.length === 0) return undefined;
  const names = probe.removed.map((entry) => path.basename(entry)).sort();
  return `deprecated codex root ${root} — SpecKiwi copies a Codex global install removes: ${names.join(", ")}`;
}

// @req IR-CLI-080
/**
 * IR-CLI-080 — drift between the bundled skills and the copies an agent actually loads.
 *
 * The motivating measurement: every other check reported ok while the globally installed
 * kiwi-wave-master was 404 lines behind the bundled one, missing the run-root preflight gate a
 * verified requirement had shipped. An agent reads the installed copy, so that is what has to be
 * compared.
 *
 * The home directory is injected rather than read from the environment. A project's doctor reporting
 * on the developer's own home would be both non-deterministic and none of its business; the caller
 * that wants the real home passes it.
 *
 * A destination that does not exist is not drift. Most projects install for one agent, or none.
 */
async function checkInstalledSkillDrift(
  rootPath: string,
  options: { homeDir?: string; codexHome?: string; claudeSourceRoot?: string; codexSourceRoot?: string }
): Promise<DoctorCheck> {
  const topic = "installed skill drift";
  const label = "Installed skill drift";
  const claudeSource = options.claudeSourceRoot ?? bundledClaudeSkillsRoot();
  const codexSource = options.codexSourceRoot ?? bundledCodexSkillsRoot();
  const homeDir = options.homeDir;

  const candidates: InstalledSkillLocation[] = [
    {
      label: "project .claude/skills",
      destinationRoot: path.join(rootPath, ".claude", "skills"),
      sourceRoot: claudeSource,
      // @req IR-CLI-080 AC-2 — since 4.1.1 a plain `speckiwi init` installs globally and leaves project
      // copies alone, and `--project-install` alone would re-add the `.mcp.json` key a global project dropped.
      refresh:
        "`speckiwi upgrade` (a globally onboarded project: moves it off these project copies and the `.mcp.json` key) or `speckiwi init --project-install` (a project that keeps project-scope onboarding: refreshes them)"
    },
    ...(homeDir
      ? [
          {
            label: "global .claude/skills",
            destinationRoot: path.join(homeDir, ".claude", "skills"),
            sourceRoot: claudeSource,
            refresh: "`speckiwi init --global`"
          },
          {
            label: "global codex skills",
            // @req IR-CLI-080 AC-9 — asked of the installer, so doctor compares the directory the install
            // writes to; a second resolution here once compared a directory nobody installed into.
            destinationRoot: await resolveSkillDestinationRoot(codexGlobalOptions(rootPath, homeDir, options.codexHome)),
            sourceRoot: codexSource,
            refresh: "`speckiwi init --global`"
          }
        ]
      : [])
  ];
  const leftovers = homeDir ? await deprecatedCodexLeftovers(rootPath, homeDir, options.codexHome, codexSource) : undefined;

  const present: InstalledSkillLocation[] = [];
  for (const candidate of candidates) {
    if (await stat(candidate.destinationRoot).then((entry) => entry.isDirectory()).catch(() => false)) {
      present.push(candidate);
    }
  }
  if (present.length === 0 && leftovers === undefined) {
    return {
      topic,
      label,
      state: "ok",
      message: "no installed skill location is provisioned for this project or agent home",
      remediation: "No action needed; install the bundled kiwi skills with `speckiwi init` when wanted."
    };
  }

  const findings: string[] = [];
  const refreshes = new Set<string>();
  for (const location of present) {
    const missing: string[] = [];
    const diverged: string[] = [];
    // Both the source and the installed entrypoint are SKILL.md. A lowercase fallback here would be
    // dead code: listSkillNames discovers a skill by stat-ing SKILL.md, so a directory holding only
    // skill.md is never listed in the first place.
    //
    // @req FR-NODE-173 AC-6 — the comparison used to stop at SKILL.md, so a stale script or a stale
    // `references/extended-workflow.md` reported `ok` while the installed skill ran old code. Bundled
    // skills ship non-entrypoint files too. A skill is drifted when any file it ships differs, and the
    // entrypoint is only the first of them.
    for (const name of await listSkillNames(location.sourceRoot)) {
      const installedEntry = await readOrUndefined(path.join(location.destinationRoot, name, "SKILL.md"));
      if (installedEntry === undefined) {
        missing.push(name);
        continue;
      }
      const sourceFiles = await listSkillPackageFiles(path.join(location.sourceRoot, name));
      let drifted = false;
      for (const relative of sourceFiles) {
        const source = await readOrUndefined(path.join(location.sourceRoot, name, relative));
        if (source === undefined) continue;
        const installed = await readOrUndefined(path.join(location.destinationRoot, name, relative));
        if (installed === undefined || normalizeEol(source) !== normalizeEol(installed)) {
          drifted = true;
          break;
        }
      }
      if (drifted) diverged.push(name);
    }
    // A stale shared contract changes every skill that cites it, without changing any skill body.
    for (const name of await listSharedContractNames(location.sourceRoot)) {
      const relative = `_shared/kiwi/${name}`;
      const installed = await readOrUndefined(path.join(location.destinationRoot, "_shared", "kiwi", name));
      if (installed === undefined) {
        missing.push(relative);
        continue;
      }
      const source = await readOrUndefined(path.join(location.sourceRoot, "_shared", "kiwi", name));
      if (source !== undefined && normalizeEol(source) !== normalizeEol(installed)) diverged.push(relative);
    }
    if (missing.length === 0 && diverged.length === 0) continue;
    const parts = [
      ...(missing.length > 0 ? [`missing: ${missing.join(", ")}`] : []),
      ...(diverged.length > 0 ? [`diverged: ${diverged.join(", ")}`] : [])
    ];
    findings.push(`${location.label} — ${parts.join("; ")}`);
    refreshes.add(location.refresh);
  }

  if (leftovers !== undefined) {
    findings.push(leftovers);
    refreshes.add("`speckiwi init --global`");
  }

  const scope = `${present.length} installed location${present.length === 1 ? "" : "s"}`;
  if (findings.length > 0) {
    return {
      topic,
      label,
      state: "warn",
      message: `installed skills drifted from the bundled source (${scope} compared) — ${findings.join(" | ")}`,
      remediation: `Run ${[...refreshes].join(" and ")} to reinstall the drifted skills${leftovers === undefined ? "" : " and take SpecKiwi's copies out of the deprecated Codex root"}, then review the diff.`
    };
  }
  return {
    topic,
    label,
    state: "ok",
    message: `every installed skill matches the bundled source (${scope} compared)`,
    remediation: "No action needed; the installed skills are in sync with the bundled source."
  };
}

/**
 * @req FR-NODE-332 AC-1 AC-2 — init and upgrade warn about a tracked cache, but a project that only runs
 * mutations after merging one never sees that warning; doctor reports it through the same check. An
 * untracked cache, no repository and a git that cannot start all read as "no tracked cache found".
 */
async function checkStatusCacheTracked(root: string): Promise<DoctorCheck> {
  const tracked = await trackedStatusCacheWarning(root);
  if (tracked === undefined) {
    return {
      topic: "status cache tracked by git",
      label: "Status cache",
      state: "ok",
      message: `No tracked ${STATUS_CACHE_ENTRY} found.`,
      remediation: `Keep ${STATUS_CACHE_ENTRY} out of commits: in a git working tree, speckiwi upgrade adds it to .gitignore when no rule ignores it.`
    };
  }
  return {
    topic: "status cache tracked by git",
    label: "Status cache",
    state: "warn",
    message: tracked,
    remediation: `Run \`git rm --cached ${STATUS_CACHE_ENTRY}\`, then confirm that .gitignore ignores ${STATUS_CACHE_ENTRY} (speckiwi upgrade adds the entry when no rule does) and commit both.`
  };
}

/**
 * Whether the project root is the top level of the repository containing it.
 *
 * @req FR-NODE-179 — `SRS root == git top level` is an invariant the whole tool assumes and nothing
 * states: README says the root is the Git repository, `upgrade` calls sub-directory scaffolding a
 * mistake, and the index puts multi-root hosting out of scope. The only enforcement anywhere is the
 * orchestrator preflight, which most projects never run, so a root one level down keeps looking
 * correct while the pre-commit hook, the pipeline journal the skills pin, and the skill destinations
 * follow a different directory.
 *
 * No repository is `ok`, not `warn`: a workspace under no version control is supported, and this
 * check has nothing to say about it. Reporting that as a finding would train readers to ignore it.
 * A host where git cannot be consulted at all is `ok` for the same reason, but carries git's own
 * message — "could not look" and "looked and found nothing" are different answers (AC-7).
 *
 * The resolver arrives from `diagnoseHealth`'s options for the reason the realpath probe is a
 * parameter: the answer needs a subprocess, and a fixture cannot otherwise reach the branch where
 * that subprocess fails. It is not exported — every other check in this module is reached through
 * `diagnoseHealth`, and this one keeps that shape.
 */
async function checkProjectRootIsGitToplevel(
  rootPath: string,
  resolve: (target: string) => Promise<string | undefined> = gitToplevelOf
): Promise<DoctorCheck> {
  const topic = "project root is the git top level";
  const label = "Root vs git top level";
  let toplevel: string | undefined;
  try {
    toplevel = await resolve(rootPath);
  } catch (error) {
    return {
      topic,
      label,
      state: "ok",
      message: `git could not be consulted for ${rootPath}, so this check makes no claim: ${(error as Error).message}`,
      remediation: "No action needed here; install or unblock git if you want this layout checked."
    };
  }

  if (toplevel === undefined) {
    return {
      topic,
      label,
      state: "ok",
      message: `no git repository contains ${rootPath}; this check makes no claim about the layout`,
      remediation: "No action needed; a workspace outside version control has no top level to differ from."
    };
  }

  // @req FR-NODE-179 AC-6 — the orchestrator's own four-rule comparison, realpath included. An
  // earlier version compared `path.resolve().toLowerCase()`, which resolves no symlink and so warned
  // that a junctioned or symlinked root was a different directory from the top level it actually is.
  if (!normaliseRoot(toplevel, rootPath, realpathProbe).match) {
    return {
      topic,
      label,
      state: "warn",
      message: `the project root ${path.resolve(rootPath)} is not the top level of its repository ${path.resolve(toplevel)}`,
      remediation:
        "Run speckiwi from the git top level, or move docs/spec there. Until then three things go wrong for this root: init installs no pre-commit hook here, since git runs hooks from the top level; the kiwi/ pipeline journal can split between this root and the top level, since the tools write it under this root and a skill's hand-written fallback under the top level; and the .claude/.codex skill install destinations follow the top level."
    };
  }

  return {
    topic,
    label,
    state: "ok",
    message: `the project root is the top level of its repository (${path.resolve(toplevel)})`,
    remediation: "No action needed; the project root and the git top level are the same directory."
  };
}

/**
 * @req FR-NODE-345 AC-4 — other directories of the repository with their own SRS. One session's MCP
 * server reads one root, so a requirement under another is NOT_FOUND here; the project learns of the
 * layout before an agent does. Run from a module root the check above warns as well.
 */
async function checkOtherSrsRoots(rootPath: string): Promise<DoctorCheck> {
  const topic = "other SRS roots in the repository";
  const label = "Other SRS roots";
  const roots = await otherSrsRootsOf(rootPath);
  if (roots.length === 0) {
    return { topic, label, state: "ok", message: "no other directory of the repository holds docs/spec/00.index.md", remediation: "No action needed; this is the repository's only SRS root." };
  }
  return {
    topic,
    label,
    state: "warn",
    message: `${roots.length} other ${roots.length === 1 ? "directory holds" : "directories hold"} their own SRS: ${nameOtherSrsRoots(roots)}`,
    remediation: `${otherSrsRootsSentence(roots)} The supported layout is one SRS at the git top level.`
  };
}

// @req IR-CLI-065
/** Active Target set: the index must declare a non-empty Active Target. */
function checkActiveTarget(workspace: ParsedWorkspace): DoctorCheck {
  const topic = "Active Target set";
  const activeTarget = workspace.index.activeTarget.trim();
  if (activeTarget === "") {
    return {
      topic,
      label: "Active Target set",
      state: "warn",
      message: "no Active Target is set in docs/spec/00.index.md",
      remediation: "Set the Active Target with `speckiwi set-active-target <target>` before doing target-scoped work."
    };
  }
  return {
    topic,
    label: "Active Target set",
    state: "ok",
    message: `Active Target is ${activeTarget}`,
    remediation: "No action needed; an Active Target is set."
  };
}

// @req IR-CLI-065
/**
 * Scope and target consistency: every requirement's scope must be a registered scope in the index
 * Scope Map, and its target must be a registered target in the Target Map. Any unregistered scope or
 * target referenced by a record is a fail (the index and the records have drifted apart); otherwise ok.
 */
function checkScopeTargetConsistency(workspace: ParsedWorkspace): DoctorCheck {
  const topic = "scope and target consistency";
  const knownScopes = new Set(workspace.index.scopes.map((scope) => scope.prefix));
  const knownTargets = new Set(workspace.index.targets.map((target) => target.target));
  const unknownScopes = new Set<string>();
  const unknownTargets = new Set<string>();
  // FND-004: an EMPTY index map (no registered scopes/targets) cannot confirm registration for any
  // record that references a scope/target. The drift gate below skips records when the map is empty,
  // so track whether records reference values an empty map could not vouch for, and surface that as a
  // warn (the index Scope Map / Target Map is missing or empty) instead of a false ok.
  const unconfirmedScope = knownScopes.size === 0 && workspace.records.some((record) => record.scope !== "");
  const unconfirmedTarget = knownTargets.size === 0 && workspace.records.some((record) => record.target !== "");
  for (const record of workspace.records) {
    if (knownScopes.size > 0 && record.scope !== "" && !knownScopes.has(record.scope)) unknownScopes.add(record.scope);
    if (knownTargets.size > 0 && record.target !== "" && !knownTargets.has(record.target)) unknownTargets.add(record.target);
  }
  if (unknownScopes.size > 0 || unknownTargets.size > 0) {
    const parts: string[] = [];
    if (unknownScopes.size > 0) parts.push(`unregistered scope(s): ${[...unknownScopes].join(", ")}`);
    if (unknownTargets.size > 0) parts.push(`unregistered target(s): ${[...unknownTargets].join(", ")}`);
    return {
      topic,
      label: "Scope and target consistency",
      state: "fail",
      message: parts.join("; "),
      remediation: "Register the missing scope(s)/target(s) in docs/spec/00.index.md, or retarget the affected requirements."
    };
  }
  if (unconfirmedScope || unconfirmedTarget) {
    const parts: string[] = [];
    if (unconfirmedScope) parts.push("the index Scope Map is empty");
    if (unconfirmedTarget) parts.push("the index Target Map is empty");
    return {
      topic,
      label: "Scope and target consistency",
      state: "warn",
      message: `${parts.join("; ")}, so requirement scope/target registration cannot be confirmed`,
      remediation: "Populate the Scope Map / Target Map in docs/spec/00.index.md so requirement scopes and targets can be verified."
    };
  }
  return {
    topic,
    label: "Scope and target consistency",
    state: "ok",
    message: "every requirement scope and target is registered in the index",
    remediation: "No action needed; requirement scopes and targets are consistent with the index."
  };
}

// @req IR-CLI-065
/**
 * Node version: the running Node version must meet the supported floor, which is the package's own
 * `engines.node` (IR-CLI-065 AC-5). Below the floor is a fail; an unparseable process.version warns; at
 * or above the floor is ok.
 */
function checkNodeVersion(nodeVersion: string, floor: NodeFloor): DoctorCheck {
  const topic = "Node version";
  const floorText = floorLabel(floor.version);
  const running = engineFloorVersion(/^v?(\d+(?:\.\d+){0,2})/.exec(nodeVersion)?.[1] ?? "");
  if (running === undefined) {
    return {
      topic,
      label: "Node version",
      state: "warn",
      message: `could not parse the running Node version (${nodeVersion})`,
      remediation: `Verify the Node runtime is version ${floorText} or newer.`
    };
  }
  if (compareVersions(running, floor.version) < 0) {
    return {
      topic,
      label: "Node version",
      state: "fail",
      message: `Node ${nodeVersion} is below the supported floor (>= ${floorText})`,
      remediation: `Upgrade Node to version ${floorText} or newer.`
    };
  }
  return {
    topic,
    label: "Node version",
    state: "ok",
    message: `Node ${nodeVersion} meets the supported floor (>= ${floorText})`,
    remediation: "No action needed; the Node runtime is supported."
  };
}

/** `22`, `22.12` or `20.5.1`: the floor as a range would spell it, without trailing zero parts. */
function floorLabel([major, minor, patch]: NodeVersionTuple): string {
  if (patch !== 0) return `${major}.${minor}.${patch}`;
  return minor !== 0 ? `${major}.${minor}` : `${major}`;
}

function compareVersions(left: NodeVersionTuple, right: NodeVersionTuple): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

// @req IR-CLI-065
/**
 * IR-CLI-065 — build the consolidated doctor diagnosis. Returns one check per SRS health topic, each
 * with a {ok, warn, fail} state and a non-empty remediation hint. Pure read: no file is written.
 */
export async function diagnoseHealth(
  workspace: ParsedWorkspace,
  options: {
    nodeVersion?: string;
    /** IR-CLI-065 AC-5 — an `engines.node` range standing in for the package's own; absent means the package's. */
    nodeEnginesRange?: string;
    codexSkillsSourceRoot?: string;
    claudeSkillsSourceRoot?: string;
    /** IR-CLI-080 — the home whose global skill installs are compared. Absent means global is skipped. */
    installedSkillsHomeDir?: string;
    /** IR-CLI-080 — CODEX_HOME, which moves the codex global destination away from `~/.codex`. */
    installedSkillsCodexHome?: string;
    /** FR-NODE-179 AC-7 — the git top-level resolver, so a fixture can drive the cannot-look branch. */
    gitToplevelResolver?: (target: string) => Promise<string | undefined>;
  } = {}
): Promise<DoctorReport> {
  const nodeVersion = options.nodeVersion ?? process.version;
  const checks: DoctorCheck[] = [
    checkSpecPresence(workspace),
    await checkWorkflowCurrency(workspace.root.root),
    await checkRulesDrift(workspace),
    // IR-CLI-077 — a reference the drift check cannot see, because it reads only the index pointer.
    await checkRulesReferencePresence(workspace.root.root),
    // FR-NODE-082 / FR-NODE-083 — SDS rules installation + codex skills mirror drift.
    await checkSdsRulesPresence(workspace.root.root),
    await checkCodexSkillsMirror(workspace.root.root, options.codexSkillsSourceRoot),
    // IR-CLI-080 — the mirror check above covers the project's codex mirror; this one covers the copies
    // an agent loads, which is where a shipped fix can be silently absent.
    await checkInstalledSkillDrift(workspace.root.root, {
      ...(options.installedSkillsHomeDir ? { homeDir: options.installedSkillsHomeDir } : {}),
      ...(options.installedSkillsCodexHome ? { codexHome: options.installedSkillsCodexHome } : {}),
      ...(options.claudeSkillsSourceRoot ? { claudeSourceRoot: options.claudeSkillsSourceRoot } : {}),
      ...(options.codexSkillsSourceRoot ? { codexSourceRoot: options.codexSkillsSourceRoot } : {})
    }),
    // FR-NODE-179 — the unwritten `SRS root == git top level` invariant, checked where a project
    // reads about what is wrong with it rather than only in the orchestrator gate.
    await checkProjectRootIsGitToplevel(workspace.root.root, options.gitToplevelResolver),
    await checkOtherSrsRoots(workspace.root.root),
    await checkStatusCacheTracked(workspace.root.root),
    checkActiveTarget(workspace),
    checkScopeTargetConsistency(workspace),
    checkNodeVersion(nodeVersion, options.nodeEnginesRange === undefined ? NODE_FLOOR : parseNodeFloor(options.nodeEnginesRange))
  ];
  return { checks };
}
