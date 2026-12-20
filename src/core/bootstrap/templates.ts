import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { REQUIRED_SDS_HEADINGS } from "../validator/validate-scoped.js";
import { todayStamp } from "../date-stamp.js";
import { PACKAGE_VERSION } from "../package-version.js";

export interface InitTemplateInput {
  product?: string;
  target?: string;
  scope?: string;
  /**
   * @req FR-NODE-088 AC-4 — the scope document the index rows name. The caller allocates it against
   * the documents already on disk; the template never invents a number of its own.
   */
  scopeDocument?: string;
  /**
   * The scopes the index registers, each under its own name and prefix. The caller supplies this for
   * a project that already holds scope documents, so the index describes the documents that are
   * actually there instead of binding one of them to the default scope identity.
   */
  scopes?: readonly ScopeTemplateInfo[];
}

export interface AgentInstructionOptions {
  version?: string;
}

// @req FR-NODE-075 @req FR-NODE-077 @req FR-NODE-086 — v1.5 added the tdd work-mode workflow section;
// v1.6 makes it MCP-first (get_work_mode/set_work_mode), documents mode switching,
// and cites the installed SDS rules path; v1.7 turns the heading and the end marker English so the
// whole injected block is one language, which is why the version must be readable as "not v1.6".
// @req FR-NODE-089 — v1.8 folds the Completed Work Log history-file sentence into the shipped block
// and moves the SDS rules citation onto the 2.5.0 document. From this version the skip condition is
// the block's content rather than its version, so drift inside a block no longer survives an init.
// @req FR-NODE-219 — v1.10 records the tdd acceptance lines in intent.md and makes the step SDS opt-in.
// @req FR-NODE-225 — v1.11 adds the tool check that installs and version-checks SpecKiwi, now that a
// project carries no MCP setting or skills of its own.
// @req FR-NODE-312 — v1.12 says the ID rule is about existing ids and lets parallel worktrees pass an
// agreed free number to add_requirement.
// @req FR-FLOW-234 — v1.13 says what codeComments off means and lists `speckiwi comments` as CLI-only.
// @req FR-NODE-327 — v1.14 says the MCP binding does not follow a session into a worktree and names the
// worktree CLI as the write path when no session can start there.
// @req FR-FLOW-234 — v1.15 names set_code_comments, so the code-comment setting is no longer CLI-only.
// @req IR-MCP-012 AC-2 — v1.16 lists `speckiwi repair references` among the CLI-only SRS mutations.
export const AGENT_INSTRUCTION_VERSION = "1.19";
/**
 * The one exception to "the CLI is for diagnostics only", as every skill sentence that states that rule
 * follows it. @req FR-NODE-327 AC-5
 */
export const WORKTREE_CLI_EXCEPTION = "except one worktree case outside orchestrator runs (root instructions, Per-call workspace root item 4)";
/** The same exception for the skills whose MCP rule is written in Korean. @req FR-NODE-327 AC-5 */
export const WORKTREE_CLI_EXCEPTION_KO = "오케스트레이터 run 밖의 워크트리 한 경우는 예외다(루트 지침 Per-call workspace root 4번 항목).";
// @req FR-FLOW-207 AC-1/AC-2/AC-3/AC-4 — the one wording of the bilingual search rule. The agent
// instruction block, the shipped skills, the MCP tool description and the CLI help all state it, so a
// search for a requirement written in the other language still finds it; one constant keeps them equal.
// The rule carries no Hangul because the block must stay English (FR-NODE-086 AC-3); the example that
// pairs the two languages is a separate constant for the surfaces a person reads.
export const BILINGUAL_SEARCH_RULE =
  "Search in both languages: put the words you would search for and their equivalents in the other language into the same query string (add English words to a Korean request; add Korean words to an English request or to a requirement you are writing in English).";
// @req FR-FLOW-207 AC-1/AC-3 — one query that carries Korean and English words together.
export const BILINGUAL_SEARCH_EXAMPLE = "리뷰 루프 옵션 거부 review loop option rejected";
// @req FR-NODE-087 — 2.5.0 is the first bundled version whose document covers every syntax the
// runtime writes: the `checked_compatible` relation and its Notes grammar (§23.5) and the
// [DISCARDED] / [DRAFT] heading markers (§30.1–§30.5).
// @req FR-PARSE-044 AC-6 — 2.6.0 adds the expired-criterion grammar. It is a new version rather than
// an edit of 2.5.0 because doctor compares versions, not content: only a raised version tells a
// project that installed 2.5.0 to upgrade and receive the grammar.
// @req FR-NODE-312 — 2.7.0 says that a new requirement may take an author-chosen unused number and that
// gaps between numbers are valid (§11.4 item 8), raised for the same reason: an edit in place would
// never reach a project that installed 2.6.0.
// @req FR-NODE-353 AC-7 — 2.8.0 says that a text mention inside another requirement block that the
// author confirms by position is not a use (§11.4 item 8), raised so a project on 2.7.0 receives it.
export const BUNDLED_RULES_VERSION = "2.8.0";

// @req FR-NODE-085 — the rules filename, the index rules pointer and the bundled version all derive
// from one constant per rules document, so raising a version cannot leave a filename or a pointer behind.
// @req FR-NODE-087 AC-7 — the SDS document moves to 2.6.0 alone, raised for the lite profile
// (FR-NODE-209 AC-5). The SRS document later reaches 2.6.0 on its own (FR-PARSE-044 AC-6); the two
// versions match by coincidence, not by contract.
export const BUNDLED_SDS_RULES_VERSION = "2.6.0";
export const BUNDLED_SRS_RULES_FILENAME = `SRS-MD-Rules-v${BUNDLED_RULES_VERSION}.md`;
export const BUNDLED_SDS_RULES_FILENAME = `SDS-MD-Rules-v${BUNDLED_SDS_RULES_VERSION}.md`;

/**
 * @req FR-NODE-085 AC-2/AC-3 — the tool's own rules-file naming pattern, anchored to the whole file
 * name so a plain init prunes only the documents it owns and never a consumer's own document.
 */
export const RULES_DOCUMENT_FILENAME_PATTERN = /^(?:SRS|SDS)-MD-Rules-v\d+\.\d+\.\d+\.md$/;

/** The link from a document directly under `docs/spec` to the bundled SRS-MD rules document. */
export const SPEC_TO_SRS_RULES_LINK = `../rule/${BUNDLED_SRS_RULES_FILENAME}`;

/**
 * The metadata Rules row that points at the bundled SRS-MD rules document. The default link is right
 * for a document directly under `docs/spec`; a deeper document passes the link from its own directory.
 */
export function renderIndexRulesRow(rulesLink: string = SPEC_TO_SRS_RULES_LINK): string {
  return `| Rules | [SRS-MD Authoring Rules v${BUNDLED_RULES_VERSION}](${rulesLink}) |`;
}

/** The Reference Documents entry that points at the bundled SRS-MD rules document; the link as above. */
export function renderRulesReferenceEntry(rulesLink: string = SPEC_TO_SRS_RULES_LINK): string {
  return `- [SRS-MD Authoring Rules v${BUNDLED_RULES_VERSION}](${rulesLink})`;
}

/**
 * The Codex CLI version at (and above) which the `apply_patch` PostToolUse hook is supported.
 * A detected version below this floor cannot be trusted to honor the apply_patch hook, so the
 * installer warns instead of relying on it (FND-005 / FR-NODE-053 AC-3).
 */
export const CODEX_APPLY_PATCH_HOOK_FLOOR = "0.20.0";

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

/** Reads the leading (anchored) semver token from a possibly-noisy version line. */
function parseLeadingSemver(version: string): ParsedSemver | undefined {
  const match = /^\s*v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(version);
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : []
  };
}

/** Semver precedence comparison (returns -1, 0, or 1), honoring prerelease ordering. */
function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  // A version with a prerelease has lower precedence than the same core without one.
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const max = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < max; i += 1) {
    const ai = a.prerelease[i];
    const bi = b.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) < Number(bi) ? -1 : 1;
    if (aNum) return -1;
    if (bNum) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

/**
 * Decides whether a detected `codex --version` string is below the apply_patch hook floor.
 * The version is read from the leading semver token so a noisy line still compares its version.
 * A prerelease of the floor core (e.g. 0.20.0-rc.1) precedes the final release and is below-floor.
 * An unparseable version surfaces uncertainty as below-floor so the caller warns.
 */
export function isCodexVersionBelowApplyPatchFloor(version: string): boolean {
  const parsed = parseLeadingSemver(version);
  if (!parsed) return true;
  const floor = parseLeadingSemver(CODEX_APPLY_PATCH_HOOK_FLOOR);
  if (!floor) return true;
  return compareSemver(parsed, floor) < 0;
}
// @req FR-NODE-086 — the injected block is delimited in English. The heading always carries a version
// suffix, so it can never collide with the unversioned legacy heading `# SpecKiwi SRS workflow`.
export const AGENT_INSTRUCTION_HEADING_PREFIX = "# SpecKiwi SRS workflow v";
export const AGENT_INSTRUCTION_END_MARKER = "<!-- /SpecKiwi SRS workflow -->";

// @req FR-NODE-086 — the heading/marker pair init injected up to v1.6. Kept verbatim so init can find a
// block written by an earlier version and replace it in place instead of appending a second one.
export const LEGACY_KOREAN_AGENT_HEADING_PREFIX = "# SpecKiwi SRS 워크플로 v";
export const LEGACY_KOREAN_AGENT_END_MARKER = "<!-- /SpecKiwi SRS 워크플로 -->";

export function renderIndexTemplate(input: InitTemplateInput = {}): string {
  const product = input.product ?? "SpecKiwi Project";
  const target = input.target?.trim();
  const scope = parseScopeOption(input.scope);
  // FR-NODE-088 AC-4 — the caller supplies the document it allocated; a fresh index describes a
  // project whose first scope document is 01. When the caller instead supplies the scopes already on
  // disk, each is registered under its own name and prefix — binding one of them to the default
  // scope identity would file requirements for that prefix into the wrong document.
  // FR-NODE-097 — the fallback allocates against an empty set rather than naming a number. It reads
  // the same either way, but a literal here is how a call site stops going through the allocator, and
  // that is exactly the defect this requirement was written to remove from init.
  const registered: readonly ScopeTemplateInfo[] =
    input.scopes ?? [
      { ...scope, document: input.scopeDocument ?? scopeDocumentName(scope.slug, nextScopeDocumentNumber([])) }
    ];
  const scopeRows = registered.map(
    (entry) => `| ${entry.name} | [${entry.document}](./${entry.document}) | ${entry.prefix} | ${entry.name} |`
  );
  const targetRows = target ? [`| ${target} | release | planned | Initial target |`] : [];
  const lines = [
    `# ${product} SRS Index`,
    "",
    "| Field | Value |",
    "|---|---|",
    "| Document Type | srs_index |",
    `| Product | ${product} |`,
    "| Product Version | 1.0.0 |",
    "| Active Target |  |",
    "| Status | draft |",
    renderIndexRulesRow(),
    "",
    "## 1. Purpose",
    "",
    "Describe this product.",
    "",
    "## 2. SRS Documents",
    "",
    "| Scope | Document | Prefix | Description |",
    "|---|---|---|---|",
    ...scopeRows,
    "",
    "## 3. Target Map",
    "",
    "| Target | Type | Status | Description |",
    "|---|---|---|---|",
    ...targetRows,
    "",
    "## 4. Scope Map",
    "",
    "| Scope | Document | Prefix | Description |",
    "|---|---|---|---|",
    ...scopeRows,
    "",
    "## 5. Status Summary",
    "",
    "| Status | Count |",
    "|---|---:|",
    "| planned | 0 |",
    "| in_progress | 0 |",
    "| blocked | 0 |",
    "| implemented | 0 |",
    "| verified | 0 |",
    "| discarded | 0 |",
    "",
    "## 6. Requirement Type Summary",
    "",
    "| Type | Prefix | Count |",
    "|---|---|---:|",
    "",
    "## 7. Completed Work Log",
    "",
    "| Date | Target | Scope | Requirement IDs | Summary | Report Paths |",
    "|---|---|---|---|---|---|",
    "",
    "## 8. Cross-scope Dependencies",
    "",
    "| From | To | Relation | Notes |",
    "|---|---|---|---|",
    "",
    "## 9. Open Questions",
    "",
    "| ID | Question | Impact | Status |",
    "|---|---|---|---|",
    "",
    "## 10. Reference Documents",
    "",
    renderRulesReferenceEntry(),
    "",
    "## 11. Change Notes",
    "",
    "| Date | Change | Reason |",
    "|---|---|---|",
    "| 2026-05-10 | Initial SRS index created | SpecKiwi init |"
  ];
  return lines.join("\n");
}

export function renderAppendixTemplate(): string {
  return [
    "# SRS Appendix",
    "",
    "## Command Reference",
    "",
    "Use `speckiwi validate`, `speckiwi list`, `speckiwi show`, and `speckiwi summary`.",
    "",
    "`speckiwi add-completed-work` accepts repeatable `--report <path>` options.",
    "",
    "## Completed Work Log",
    "",
    "| Date | Target | Scope | Requirement IDs | Summary | Report Paths |",
    "|---|---|---|---|---|---|",
    "",
    "The trailing `Report Paths` column is optional for legacy indexes. Parsed completed-work records expose `reportPaths` as a string array; blank or missing cells return `[]`.",
    "",
    "Report paths are repository-relative POSIX paths stored as comma-separated values. They cannot be blank, absolute, start with `./` or `../`, contain a `..` segment, URL scheme, backslash, pipe, comma, CR/LF, or `#`.",
    "",
    "Malformed report path tokens are reported as `SRS-W024` warnings. Report paths are Completed Work Log summary metadata, not Verification Evidence.",
    "",
    "## MCP",
    "",
    "`add_completed_work` accepts optional `reportPaths?: string[]` and `allowIncomplete?: boolean` fields."
  ].join("\n");
}

export interface ScopeTemplateInfo {
  name: string;
  prefix: string;
  document: string;
}

/**
 * A parsed `--scope` option. It carries no document number: the number belongs to the project's
 * document set, not to the scope's identity, so allocating it is the caller's job (FR-NODE-088 AC-4).
 */
export interface ScopeOption {
  name: string;
  prefix: string;
  slug: string;
}

export function parseScopeOption(value?: string): ScopeOption {
  if (!value) return { name: "Product Architecture", prefix: "ARCH", slug: "product-architecture" };
  const [namePart, prefixPart] = value.includes(":") ? value.split(":", 2) : [value, value];
  const name = (namePart ?? "Product Architecture").trim() || "Product Architecture";
  const prefix = (prefixPart ?? name)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "-");
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || prefix.toLowerCase();
  return { name, prefix, slug };
}

/**
 * @req FR-NODE-088 AC-1/AC-2/AC-6 — the ordering number for the next scope document: one above the
 * highest number already present, and 1 when the project holds no scope document. Taking the
 * highest rather than the lowest free number means a gap left by a removed document is never
 * refilled, so an ordering position a reader has already anchored on is never reused.
 */
/**
 * @req FR-NODE-088 AC-6 — a scope document sits directly in docs/spec. Anything under a further
 * directory — a step document in docs/spec/steps/, or a consumer's own grouping folder — holds no
 * position in the scope ordering, so it neither consumes a number nor collides for one.
 */
export function isScopeDocumentPath(relativePath: string): boolean {
  return /^docs\/spec\/[^/]+\.srs\.md$/.test(relativePath.replace(/\\/g, "/"));
}

/** Files directly in docs/spec that hold an ordering position without being scope documents. */
export const RESERVED_SPEC_SIDECARS: readonly string[] = ["90.appendix.md", "91.completed-work-log.md"];

function leadingNumbers(fileNames: readonly string[]): Set<number> {
  const numbers = new Set<number>();
  for (const fileName of fileNames) {
    const bare = fileName.slice(fileName.lastIndexOf("/") + 1);
    const match = /^(\d+)\./.exec(bare);
    if (!match) continue;
    const value = Number.parseInt(match[1] ?? "", 10);
    if (Number.isFinite(value)) numbers.add(value);
  }
  return numbers;
}

/**
 * @req FR-NODE-097 — one above the highest scope document, then advanced past any number another
 * document already holds.
 *
 * `occupiedFileNames` is every document in docs/spec, not only the scope documents, and it never
 * raises the starting candidate. That asymmetry is the point: treating `90.appendix.md` as the highest
 * number would push a project whose only scope document is `01` to `92`, which is what the numbering
 * decision exists to prevent, while landing on a number a sidecar holds produces a document the
 * validator immediately reports as `SRS-W072`.
 */
export function nextScopeDocumentNumber(
  existingFileNames: readonly string[],
  occupiedFileNames: readonly string[] = existingFileNames
): number {
  let highest = 0;
  for (const value of leadingNumbers(existingFileNames)) {
    if (value > highest) highest = value;
  }
  const occupied = leadingNumbers(occupiedFileNames);
  let candidate = highest + 1;
  while (occupied.has(candidate)) candidate += 1;
  return candidate;
}

/**
 * @req FR-NODE-088 AC-3 — the scope document file name for a slug and an ordering number. The
 * number is rendered as at least two digits, so `1` reads as `01` and sorts beside `02` rather
 * than after `10`.
 */
export function scopeDocumentName(slug: string, documentNumber: number): string {
  return `${String(documentNumber).padStart(2, "0")}.${slug}.srs.md`;
}

export function renderEmptyScopeTemplate(scope: Omit<ScopeTemplateInfo, "document"> = parseScopeOption()): string {
  return [
    `# ${scope.name}`,
    "",
    "| Field | Value |",
    "|---|---|",
    "| Document Type | scope_srs |",
    `| Scope | ${scope.prefix} |`,
    `| Scope Name | ${scope.name} |`,
    "",
    "## 1. Scope Overview",
    "",
    "Describe the scope.",
    "",
    "## 2. Scope Boundaries",
    "",
    "### In Scope",
    "",
    "- SRS requirements",
    "",
    "### Out of Scope",
    "",
    "- None",
    "",
    "## 3. Assumptions and Constraints",
    "",
    "- None",
    "",
    "## 4. Requirements",
    ""
  ].join("\n");
}

export async function loadBundledRulesDocument(): Promise<string> {
  const candidate = fileURLToPath(new URL(`../../../docs/rule/${BUNDLED_SRS_RULES_FILENAME}`, import.meta.url));
  try {
    return await readFile(candidate, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [
      `# SRS-MD Authoring Rules v${BUNDLED_RULES_VERSION}`,
      "",
      "## Agent Instruction Snippet",
      "",
      renderAgentInstructionSnippet()
    ].join("\n");
  }
}

// @req FR-NODE-076
/**
 * The bundled SDS-MD Authoring Rules the tdd work-mode snippet references. Loaded from the
 * packaged docs/rule copy with a minimal ENOENT fallback (parity with loadBundledRulesDocument).
 */
export async function loadBundledSdsRulesDocument(): Promise<string> {
  const candidate = fileURLToPath(new URL(`../../../docs/rule/${BUNDLED_SDS_RULES_FILENAME}`, import.meta.url));
  try {
    return await readFile(candidate, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [
      `# SDS-MD Authoring Rules v${BUNDLED_SDS_RULES_VERSION}`,
      "",
      "The tdd work-mode SDS lives at `docs/spec/steps/<task>/design.md` with the headings",
      "Context & Scope, Goals / Non-goals, Architecture Decisions, Interfaces,",
      "Acceptance Contracts (EARS `SDS-AC-n` statements), Test Plan, and Open Questions,",
      "capped at 200 lines. A body-scope lite SDS lives at `docs/sds/<sds-id>.sds.md` with `Profile = lite`,",
      "the sections Interfaces, Acceptance Contracts and Test Plan, and a 100-line cap; `speckiwi sds check`",
      "checks it. See the packaged SpecKiwi documentation for the full rules."
    ].join("\n");
  }
}

// @req FR-NODE-080
/**
 * The scaffolded step SDS stub (the bundled SDS-MD Authoring Rules §8 template): metadata table with
 * Status=draft plus the seven required headings, rendered from the validator's
 * REQUIRED_SDS_HEADINGS so the scaffold and the SDS-W051 advisory can never drift.
 * Content stays a skeleton — the SDS body is still directly authored.
 */
export function renderSdsDesignTemplate(options: { task: string; target?: string; date?: string }): string {
  const sections: Record<string, string[]> = {
    "Context & Scope": ["<background and boundary, five lines or fewer>"],
    "Goals / Non-goals": ["- Goal:", "- Non-goal:"],
    "Architecture Decisions": ["- **Decision**: <what> / basis: <why> / trade-off: <cost> / rejected: <alternative>"],
    "Interfaces": ["- `<signature>` — <contract, one line>"],
    "Acceptance Contracts": ["- SDS-AC-1: WHEN <condition> THE SYSTEM SHALL <observable behavior>."],
    "Test Plan": ["| SDS-AC | Test file (planned) | Case summary |", "|---|---|---|", "| SDS-AC-1 | test/... | ... |"],
    "Open Questions": ["- (none)"]
  };
  const lines = [
    `# SDS: ${options.task}`,
    "",
    "| Field | Value |",
    "|---|---|",
    "| Document Type | sds |",
    `| Task | ${options.task} |`,
    `| Target | ${options.target ?? "-"} |`,
    "| Status | draft |",
    `| Date | ${options.date ?? todayStamp()} |`,
    ""
  ];
  REQUIRED_SDS_HEADINGS.forEach((heading, index) => {
    lines.push(`## ${index + 1}. ${heading}`, "", ...(sections[heading] ?? ["- -"]), "");
  });
  return lines.join("\n");
}

// @req FR-NODE-080 @req FR-PARSE-042
/**
 * The scaffolded step intent stub: what/why, and the `## Acceptance` section whose placeholder line the
 * FR-PARSE-042 check rejects until the author replaces it with a real EARS line.
 */
export function renderStepIntentTemplate(task: string): string {
  return [
    `# Intent: ${task}`,
    "",
    "<what this step changes and why, a few lines>",
    "",
    "## Acceptance",
    "",
    "- AC-1: WHEN <condition> THE SYSTEM SHALL <behaviour>",
    ""
  ].join("\n");
}

/**
 * The `Written by` version of a rendered block when it is newer than this package, else undefined.
 * @req FR-NODE-225 AC-10 — an older CLI must not rewrite a block a newer one wrote.
 */
export function newerAgentInstructionWriter(block: string): string | undefined {
  const written = /^Written by speckiwi (\S+)\.\r?$/m.exec(block)?.[1];
  const parsed = written === undefined ? undefined : parseLeadingSemver(written);
  const running = parseLeadingSemver(PACKAGE_VERSION);
  if (parsed === undefined || running === undefined) return undefined;
  return compareSemver(parsed, running) > 0 ? written : undefined;
}

export function renderAgentInstructionSnippet(options: AgentInstructionOptions = {}): string {
  const version = options.version ?? AGENT_INSTRUCTION_VERSION;
  return [
    `${AGENT_INSTRUCTION_HEADING_PREFIX}${version}`,
    // @req FR-NODE-225 AC-1 — the rendering package, which the tool check below compares against.
    `Written by speckiwi ${PACKAGE_VERSION}.`,
    "",
    "This repository uses `docs/spec/` as the required source of truth for requirements.",
    "",
    // @req FR-NODE-225 AC-2/AC-3 — with global onboarding a project carries no MCP setting or skills
    // of its own, so an agent arriving here has to find and check the tool before anything else.
    "SpecKiwi tool check (once per session, before the first SpecKiwi call):",
    "1. Run `speckiwi --version`. If the command is not found, check `node --version`: SpecKiwi needs Node.js 22 or newer, so below 22 stop and report rather than changing the Node installation. Otherwise install the CLI with `npm install -g speckiwi@latest` and run `speckiwi --version` again; if the global install is refused, report it instead of retrying with elevated rights.",
    "2. Compare the installed version with the `Written by` version above.",
    "   - If the CLI is older, read `npm view speckiwi version` and run `npm install -g speckiwi@latest` only when that version is newer than the installed CLI; never install an older version over it. If npm has nothing newer, keep the installed CLI, report the difference, and run neither `speckiwi init` nor `speckiwi upgrade` with it: an older CLI rewrites this block, the rules documents and the agent setup back to its own version.",
    "   - If the CLI is newer, this block, the rules documents and the skills are out of date: tell the user and propose `speckiwi upgrade`, show `speckiwi upgrade --dry-run` first, and upgrade only when the user agrees. It never edits requirements, but it rewrites AGENTS.md, CLAUDE.md and other tool-owned files and may remove the project's own skill copies and its `.mcp.json` speckiwi key. Those removals are changes to commit, after which each collaborator needs `speckiwi init` on their machine; `speckiwi upgrade --project-install` keeps the project copies instead.",
    "3. If no directory from the working directory up to the git top level holds `docs/spec/00.index.md` and none exists elsewhere in the repository, the project has no SRS yet: propose `speckiwi init` at the git top level and run it only when the user agrees, showing `speckiwi init --dry-run` first, because init creates the SRS there, rewrites AGENTS.md and CLAUDE.md, writes git and agent hooks, installs the global skills and registers the MCP server at user scope. If no SpecKiwi MCP tools are listed in the session, propose the same `speckiwi init` — it registers the MCP server at user scope for Claude Code and Codex — run it only when the user agrees, then ask the user to restart the agent session; if init reports that registration as already present (`skipped`) while the SpecKiwi MCP tools are still missing, stop and report instead of running init again.",
    "4. Every SpecKiwi MCP reply carries `mcpWorkspace.packageVersion`. If it differs from `speckiwi --version`, ask the user to restart the session once; if they still differ, report both versions before relying on behavior this block describes.",
    "",
    "Before making any code, test, or documentation change, agents MUST:",
    "1. Read `docs/spec/00.index.md`.",
    // @req FR-FLOW-207 AC-2 — the lookup step sends the agent to search, so the rule sits on the same line.
    `2. Find the relevant Requirement ID in the scope SRS files (MCP \`search_requirements\`, CLI \`speckiwi search\`). ${BILINGUAL_SEARCH_RULE}`,
    "3. Mention the Requirement ID in the work summary.",
    "4. If no matching requirement exists, stop and ask whether to create/update an SRS requirement first.",
    "",
    "Requirement metadata has two separate lifecycle fields:",
    "- `Status` tracks implementation and verification progress.",
    "- `Stability` tracks requirement maturity and change-control maturity.",
    "",
    "Agents MUST stop before implementing a non-discarded requirement with `Stability=draft` or `Stability=deprecated` unless the user explicitly overrides that workflow.",
    "",
    "TDD principle:",
    "- Agents MUST follow TDD for behavior changes: write or update a failing automated test for the relevant Requirement ID before implementation, make the smallest change to pass, then refactor while keeping tests green.",
    "- If no meaningful automated test can be written, agents MUST stop before implementation and explain the exception and alternative verification evidence.",
    "",
    "Work-mode and the TDD First (tdd) workflow:",
    "1. Before starting work, read the persisted work-mode with the MCP `get_work_mode` tool, or CLI `speckiwi mode` when MCP is unavailable (stored in `docs/spec/steps/state.md`). When no mode is set the mode is wait and the sdd (SRS-first) rules in this document apply.",
    "2. Switch modes with the MCP `set_work_mode` tool (mode plus an optional activeTask for vibe/tdd) or CLI `speckiwi mode <value>`. Any mode may switch to any other of sdd, vibe, wait, and tdd; a switch drops the Active Task line unless it moves to vibe or tdd naming a task, and an out-of-enum value is rejected with INVALID_MODE.",
    `3. When the mode is \`tdd\`, step-scoped work follows the TDD First cycle: record EARS acceptance lines (\`AC-<n>: WHEN … THE SYSTEM SHALL …\`) in \`docs/spec/steps/<task>/intent.md\` under \`## Acceptance\` and check them with \`speckiwi step validate\`, translate them into failing tests and confirm they fail, implement the smallest change to green, run regression, then synthesize the step SRS and promote the step requirement with verification evidence. A step SDS (\`design.md\` per the installed SDS-MD Authoring Rules, \`docs/rule/${BUNDLED_SDS_RULES_FILENAME}\`) is written only when the user asks for one.`,
    "4. tdd gates (all mandatory): no test before the step's acceptance contract exists — `STEP_ACCEPTANCE_MISSING` refuses a step without it; commit tests first and never weaken a test to reach green; never promote a step requirement without verification evidence.",
    "5. In tdd mode the rule \"do not implement behavior not covered by an SRS requirement\" is satisfied for step-scoped work by the step's acceptance lines plus the mandatory post-hoc promotion, and in vibe mode by the step SRS synthesized before the commit (item 7); body-scope work keeps the sdd rules in this document.",
    "6. Edits to existing body requirements and large architecture changes stay in sdd mode — never route them through a tdd step.",
    // @req FR-NODE-225 AC-5 — vibe was listed as a mode but never defined, so an agent in it either
    // refused to work or broke the "not covered by an SRS requirement" rule below.
    "7. When the mode is `vibe`, code may come first for the Active Task, so the TDD principle and the stop-and-ask rule above do not hold that task back; the step SRS MUST still be synthesized (MCP `synthesize_step_srs`, or CLI `speckiwi step synthesize <task>` when MCP is unavailable) before the commit that lands the task, and before that synthesis, and before any earlier commit that carries the task's code, write the step's acceptance lines in its `intent.md` (one for any tagged code no line covers yet) and fill each `@step <task-name>:` tag with the AC numbers its code implements, because the synthesis copies the tags and never rewrites an existing step SRS; `check_vibe_gate` (CLI `speckiwi vibe-gate check`) only confirms that the Active Task's step directory exists, not that the synthesis ran. Switch to vibe only when the user asks for it.",
    // @req FR-FLOW-234 AC-4 — the user's code-comment setting, read with the mode (IR-CLI-121).
    "When `get_work_mode` reports `codeComments: off`, write no explanatory comment in code you write or change: keep the trace tags with the AC numbers the code implements (`@req <REQ-ID> AC-<n>`, or `@step <task-name>: AC-<n>` for step work; the tag alone on its line), the `<REQ-ID> AC-<n>` citations on test lines and the directive comments a language or tool needs, and leave existing comments in place. Trace tags carry those AC numbers whatever the setting. Change the setting only when the user asks, with MCP `set_code_comments` (CLI `speckiwi comments on|off` when MCP is unavailable).",
    // @req FR-FLOW-249 AC-4 — most commits that grew a 27,639-line file came from work without a kiwi skill.
    "When you write code without a kiwi skill, decide before writing the file each new responsibility goes into, never extend a file whose line count is already over the code line limit (`codeLineLimit` in `get_work_mode`, 800 when unset), and run `speckiwi code-size check` before committing.",
    "",
    // @req FR-NODE-088 — without this the block is the whole instruction set for an agent that runs no
    // kiwi-* skill, and it carried no allocation rule at all. An agent then picks a number by copying
    // whatever it saw, which is how a document set ends up with every file numbered 10.
    "Scope SRS document naming:",
    `1. A scope SRS document is named \`docs/spec/{NN}.{scope-slug}.srs.md\`, where \`{NN}\` is a two-digit ordering number. The full rules are in \`docs/rule/${BUNDLED_SRS_RULES_FILENAME}\` §5.2.`,
    "2. Allocate `{NN}` as one above the highest number already present among the project's scope documents. The first scope document of a project is `01`, the next `02`. Do not number by tens.",
    "3. Never reuse a number another scope document holds, and never renumber an existing document.",
    "4. Prefer `speckiwi scaffold-scope <Name>:<PREFIX> --apply`, which allocates the number and registers the document in both index sections in one operation, over writing the file and the index rows by hand.",
    "",
    "Agents MUST NOT:",
    "- Implement behavior that is not covered by an SRS requirement (the tdd and vibe items above say how step-scoped work is covered).",
    "- Create an alternate requirements source outside `docs/spec/`.",
    "- Change an existing requirement's ID by hand.",
    "- Mark requirements as verified without evidence.",
    "- Flip several requirements to `verified`, or empty the Active Target, in one operation without per-requirement evidence and stability gate checks.",
    "",
    "Parallel worktrees that agreed their Requirement ID numbers beforehand pass the agreed free number to MCP `add_requirement` as `requirementId` (CLI `add-requirement --requirement-id`); the tool checks it against this checkout only, so the agreement itself is what keeps worktrees apart.",
    // @req FR-NODE-349 AC-3 — the same agreement for acceptance criterion numbers (FR-MCP-078).
    "Branches that agreed acceptance criterion numbers the same way pass an agreed criterion number to MCP `append_acceptance_criterion` as `acId` (CLI `append-ac --ac-id`); the tool checks it against this checkout only.",
    "",
    // @req IR-MCP-012 AC-1 — every CLI-only target mutation is named here, not only registration.
    // @req FR-FLOW-247 AC-6 — and the session declare_working_root answered matched: false.
    // @req FR-FLOW-179 AC-6 — this block is installed into a consumer's own instructions, so a
    // blanket "if MCP is unavailable, use the CLI" shipped every consumer the opposite of what the
    // bundled skills say three lines into their own banner. Reads stay; mutations do not.
    "When SpecKiwi MCP tools are available, agents MUST use them for requirement lookup and safe SRS updates. Normal target-scoped SRS mutations go through MCP only: the `speckiwi` CLI diagnoses installation, version and configuration (see the tool check above) and is not a normal replacement for an MCP mutation. Four target-scoped SRS mutations may use the CLI: registering an unregistered target, which the target workflow below names, and renaming a target (`speckiwi rename-target`), setting a target's status (`speckiwi set-target-status`) or repairing references that a moved file or a discarded requirement left stale (`speckiwi repair references`), which have no MCP tool; a worktree where no agent session can start is written with the CLI run from that worktree (Per-call workspace root item 4), and a nested SRS root where no agent session can start is written with the CLI run from that directory (Per-call workspace root item 7); a session that `declare_working_root` answered `matched: false` does the SRS reads and writes and the run-record calls of that run with the CLI run from its checkout (Per-call workspace root item 4); the CLI forms this block gives for work-mode, code-comment, step and ID-collision repair commands are for when MCP is unavailable. CLI reads remain available for lookup while MCP is being repaired.",
    "",
    // @req REL-MCP-005 AC-8 — the argument is useless to an agent that is never told which families
    // take it, and dangerous to one that assumes the answer came from the root it meant.
    "Per-call workspace root:",
    // @req FR-NODE-225 AC-4 — one user-scope registration serves every project, so the walk-up is
    // the rule an agent needs: a subdirectory still binds, the home directory never does.
    "1. The MCP server binds once, at startup, to the nearest directory at or above its working directory that holds `docs/spec/00.index.md` — never the home directory — and writes SRS only there.",
    "2. The `workflow_*` family accepts an optional absolute `workspaceRoot` on every tool, and the `orchestrate_*` family on every tool except `orchestrate_replay_apply` and `orchestrate_preflight`.",
    "3. The SRS query tools also accept it: `list_requirements`, `search_requirements`, `get_requirement`, `validate_spec`, `summarize_target`, `get_active_target`, `list_targets`, `list_roadmap_items`, `get_roadmap_item`, `check_roadmap`, `list_completed_work`, `validate_step`, `get_work_mode`, `check_vibe_gate`, `list_dirty_edges`, `list_compat_edges`, `list_steps`, `check_sds`, `check_test_sufficiency`, `check_review_round` and `check_code_size` — each reading the named checkout and writing nothing.",
    // @req FR-MCP-074 AC-5 — the reason, so a refused agent does not take the CLI's unchecked --root.
    // @req FR-NODE-327 AC-2 AC-3 — a CLI run whose working directory is the worktree writes that checkout
    // and has no argument to omit, which is why it is allowed and `--root` from elsewhere is not.
    // @req FR-FLOW-247 AC-6 — reads go to the CLI too: the fence does not stop a read, and a read
    // without `workspaceRoot` answers for the startup root.
    "4. Every other tool refuses `workspaceRoot`, including every tool that writes under `docs/spec` or allocates a Requirement ID: writes stay in the checkout the MCP server was started in, because a write that omitted the argument would land in that checkout unnoticed and an orchestrator lane sharing the server could write its own worktree's SRS. Run those from a session started in that checkout; to write in a worktree, start an agent session in that worktree, and repair IDs that collide between branches at merge with the duplicate Requirement ID repair workflow below. The server binds once, when the session starts, so moving into a worktree during the session leaves it bound to the checkout it started in. When no agent session can be started in a worktree, as in an automated subagent flow, a `speckiwi` CLI mutation run with that worktree as its working directory, not pointed at it with `--root` from elsewhere, is the sanctioned way to write that worktree's SRS: confirm the checkout from `workspace.root` of `speckiwi doctor --json` run there instead of from `mcpWorkspace`. An orchestrator run keeps its own rule: a lane defers its SRS writes with `--defer-srs-mutation`, and a run rooted in a worktree is opened by a session started there. A session working in a root other than the server's (a worktree, or an SRS root below the git top level) first passes `workspace.root` of `speckiwi doctor --json` run there to MCP `declare_working_root`; when the roots differ, the server refuses its own writes and every `workflow_*` or `orchestrate_*` call that takes `workspaceRoot` and omits it, until the startup root is declared again or the session restarts. A session answered `matched: false` does the SRS reads and writes and the run-record calls of that run with the `speckiwi` CLI run with that checkout as its working directory, not pointed at it with `--root`, confirming the checkout from `workspace.root` of `speckiwi doctor --json` run there; for that session this replaces the rule that agents use MCP for requirement lookup and SRS updates when it is available.",
    "5. An accepted `workspaceRoot` MUST be the absolute git top level of a worktree of the same repository; a refused call names its reason.",
    "6. Agents MUST confirm workspace identity from the `mcpWorkspace` envelope — `workspaceRoot` plus `rootSource` — before any target-scoped read or mutation. `rootSource` reads `per-call-workspace-root` exactly when a supplied `workspaceRoot` passed every gate, `server-cwd-discovery` when the server found the SRS from its working directory, and `unbound` when it found none. An unbound server answers every call with `MCP_WORKSPACE_UNBOUND` and creates nothing: start the agent session (or set the MCP server's working directory) in the project directory, propose `speckiwi init` there first if the project has no SRS yet (tool check item 3), then restart the session. On the CLI path of item 4 the identity is `workspace.root` of `speckiwi doctor --json` instead.",
    // @req FR-FLOW-247 AC-6 — the last sentence links a nested root's session to item 4.
    // @req FR-NODE-349 AC-1 AC-2 — the premise the whole tool assumes (FR-NODE-346) and the one way a nested root is handled (FR-NODE-345).
    "7. Keep `docs/spec/` at the git top level: one SRS at the git top level is the supported layout. Below it, evidence references cannot name files outside it, code trace paths and `@req` checks see only it, `speckiwi init` installs no pre-commit hook there, the orchestrator preflight refuses it, and the `kiwi/` pipeline journal can split between it and the git top level; `speckiwi doctor` reports the layout. A sub-directory that holds its own `docs/spec/00.index.md` is a separate SRS root that a session bound elsewhere does not read: there MCP `get_requirement` and CLI `show` answer NOT_FOUND and name the other SRS roots of the repository, the first five of them. Read and write it, and run `kiwi-pm` on it, from an agent session started in that directory; where no agent session can start, the `speckiwi` CLI run from that directory, not pointed at it with `--root` from elsewhere, writes it, as for a worktree in item 4. A session bound elsewhere that `declare_working_root` answers `matched: false` follows item 4.",
    "",
    "Current work status workflow:",
    "1. Read the active target with MCP `get_active_target`, or CLI `speckiwi active-target --json` if MCP is unavailable.",
    "2. If `activeTarget` is empty, report that no active target is set and ask which target to use before making target-scoped changes.",
    "3. Read `summary.countsByStatus`, `summary.countsByStability`, `summary.stabilityBlockers`, `summary.stabilityWarnings`, and `summary.newWorkCandidates` before selecting work.",
    "4. Read open work with MCP `list_requirements` for `status=in_progress`, `status=blocked`, and `status=implemented`; CLI fallback is `speckiwi list --status <status> --json`.",
    "5. Check missing verification evidence through `summary` or MCP `summarize_target` before saying work is complete.",
    "6. Read recent completed work with MCP `list_completed_work`; CLI fallback is `speckiwi completed-work --json`.",
    "",
    "Next target authoring workflow:",
    "1. If the user asks to set the next target, first read the current Active Target and Target Map.",
    "2. If the target is not registered, register it with MCP `set_active_target` (`create: true`) or CLI `speckiwi set-active-target <target> --create`.",
    "3. If the configured MCP/CLI cannot register the target, stop before target-scoped SRS changes and report the tool gap, unless the user explicitly authorizes a minimal SRS-MD patch.",
    "4. After target assignment, confirm the resolved Active Target with MCP `get_active_target`, or CLI `speckiwi active-target --json` if MCP is unavailable.",
    "5. When the user provides a target goal, record it with MCP `set_target_goal`. Recording a goal is a mutation, so it waits for MCP rather than moving to the command line; if MCP cannot be repaired, report the gap instead.",
    "6. `add_requirement` files a new requirement under the Active Target when `target` is omitted; pass the target explicitly when in doubt.",
    "7. If the user provides an explicit different target for a requirement, the explicit target wins over Active Target.",
    "",
    "Merge-time duplicate Requirement ID repair workflow:",
    "1. Run `speckiwi validate --json` or MCP `validate_spec` first. Use repair only when `SRS-E002` duplicate Requirement ID diagnostics exist, or when a named duplicate ID is confirmed in parsed diagnostics.",
    "2. Resolve normal Git conflict markers before repair. Then run MCP `diagnose_requirement_id_collisions` or CLI `speckiwi repair requirement-id-collisions diagnose --json`.",
    "3. Select explicit keep and rename occurrences by `filePath`, `headingLine`, and `blockHash`. A duplicate ID alone is never enough to write.",
    "4. Create a dry-run plan with MCP `plan_requirement_id_collision_repair` or CLI `speckiwi repair requirement-id-collisions plan --duplicate-id <id> --keep <file:line:blockHash> --rename <file:line:blockHash> [--replacement-id <id>|--allocate-next] --write-plan <path> --json`. Each ambiguous reference of the plan carries an `origin` saying which side of git history wrote the line; it is a hint that does not decide what a line means, and while ambiguous references remain the plan warns with SRS-W088 that apply will refuse them until each is named with `--reference-edit` or `--keep-reference`.",
    "5. Apply only from the explicit plan or equivalent explicit mapping with MCP `apply_requirement_id_collision_repair` or CLI `speckiwi repair requirement-id-collisions apply --plan <path> --json`. `--ignore-lock` is allowed only on apply and bypasses only the SRS mutation lock. After apply, change each code or test line in `followUp.codeReferences` that meant the renamed requirement to its replacement id by hand (SRS-W087); the rows in `followUp.historyReferences` are in the Completed Work Log, which is never edited by hand, so report those completed-work rows to the user; and check the requirements in `followUp.rewordedRequirements` for a Change Note.",
    "6. Do not use collision repair for general renumbering, gap filling, ID beautification, bulk archive, bulk finalize, or Status/Stability changes. When two duplicate logical requirements should be merged or discarded, first repair IDs to uniqueness, then use separate guarded SRS mutations for discard, supersedes, Status, Stability, AC, or evidence changes.",
    "7. Do not hand-edit Requirement IDs. If the user explicitly authorizes a degraded SRS-MD patch, limit it to the selected occurrence and explicitly mapped references.",
    "8. Finish with `speckiwi validate --fail-on-warning --json`, `speckiwi summary --target <target> --json` (MCP `summarize_target`), and `speckiwi links check --json` (CLI only). Evidence must show duplicate IDs are zero and ambiguous references were reported or explicitly mapped.",
    "",
    "The Completed Work Log — inline in `docs/spec/00.index.md` §7 and its split history file `docs/spec/91.completed-work-log.md` — is a read-only summary for agents; add rows only with MCP `add_completed_work`, never by hand. Requirement Block status, Acceptance Criteria, Verification Evidence, and Change Notes remain the source of truth for completion.",
    "",
    AGENT_INSTRUCTION_END_MARKER
  ].join("\n");
}
