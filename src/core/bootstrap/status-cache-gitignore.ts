import { readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FileTransaction } from "../patch/file-transaction.js";
import { environmentWithoutRepositoryLocation, git, type GitAnswer } from "../root-facts.js";

/**
 * @req FR-NODE-314 — kiwi/.status.json is a derived cache every mutation rewrites (CON-ARCH-003 AC-2),
 * so init and upgrade keep it out of the project's commits with one marked .gitignore entry, and
 * remove-project takes back exactly that entry and nothing the project wrote itself.
 */
export const STATUS_CACHE_ENTRY = "kiwi/.status.json";

/** The line that marks the entry as SpecKiwi's; remove-project removes an entry only under it. */
export const STATUS_CACHE_MARKER = "# SpecKiwi: derived status cache, rewritten on every change; never commit it (speckiwi remove takes this entry back)";

/**
 * @req FR-NODE-340 — the orchestrator's run journal and run state, kept per checkout. The shared
 * contracts assume git ignores them (kiwi-pm's pathspec rule, run-ledger's CP-07); FR-NODE-181 left
 * writing them into a consumer's .gitignore for later, and this block is that entry.
 */
export const RUN_STATE_ENTRIES: readonly string[] = ["kiwi/waves.jsonl", "kiwi/orchestrator/"];

/** The line that marks the run-state entries as SpecKiwi's; remove-project removes entries only under it. */
export const RUN_STATE_MARKER = "# SpecKiwi: orchestrator run journal and run state, kept per checkout; never commit them (speckiwi remove takes these entries back)";

interface ManagedIgnoreBlock {
  readonly marker: string;
  readonly entries: readonly string[];
  /** The suffix remove-project reports for a file that keeps other lines. */
  readonly removedTag: string;
}

const MANAGED_BLOCKS: readonly ManagedIgnoreBlock[] = [
  { marker: STATUS_CACHE_MARKER, entries: [STATUS_CACHE_ENTRY], removedTag: "speckiwi-status-cache-entry" },
  { marker: RUN_STATE_MARKER, entries: RUN_STATE_ENTRIES, removedTag: "speckiwi-run-state-entries" }
];

/** The part of a git answer a warning can quote: the first line it wrote to standard error, or how it ended. */
function reasonOf(answer: GitAnswer): string {
  const line = answer.stderr.split(/\r?\n/).find((text) => text.trim() !== "")?.trim();
  if (line) return line;
  return answer.code === null ? `git ${answer.failure ?? "unavailable"}` : `git exited ${answer.code}`;
}

export interface GitIgnoreRule {
  /** The file that holds the rule, as git names it, unquoted. */
  readonly source: string;
  readonly line: string;
  /** Starts with `!` when the rule re-includes the path. */
  readonly pattern: string;
}

/**
 * @req FR-NODE-340 AC-2 @req IR-CLI-047 AC-4 — the one reading of git's ignore rules: the rule that
 * decides about `entry`, or `null` when none matches, with `answer` for a caller that must tell a
 * failure from "no rule". `-z --stdin` keeps a source path with spaces or non-ASCII unquoted, and
 * `--no-index` asks about the rules alone, so a tracked path is judged by them too.
 */
export async function gitIgnoreRule(root: string, entry: string, noIndex: boolean): Promise<{ answer: GitAnswer; rule: GitIgnoreRule | null }> {
  const args = ["check-ignore", "-v", "-n", "-z", "--stdin", ...(noIndex ? ["--no-index"] : [])];
  const answer = await git(root, args, environmentWithoutRepositoryLocation(), `${entry}\0`);
  const [source = "", line = "", pattern = ""] = answer.stdout.split("\0");
  return { answer, rule: answer.code === 0 && source !== "" ? { source, line, pattern } : null };
}

/**
 * @req FR-NODE-340 AC-2 — the rule that decides a managed entry. Asked with its trailing slash, git
 * misses a negation on the directory, and a bare `*` above it answers instead; asked by its bare name,
 * git judges an existing directory as it will at `git add`, but cannot see a directory-only rule before
 * the directory exists. So an existing directory is asked by its bare name, and an absent one with the
 * slash, then by its bare name when that found no rule.
 */
async function managedEntryRule(root: string, entry: string): Promise<{ answer: GitAnswer; rule: GitIgnoreRule | null }> {
  if (!entry.endsWith("/")) return gitIgnoreRule(root, entry, true);
  const bare = entry.slice(0, -1);
  const exists = await stat(path.join(root, bare)).then((found) => found.isDirectory(), () => false);
  if (exists) return gitIgnoreRule(root, bare, true);
  const asked = await gitIgnoreRule(root, entry, true);
  return asked.answer.code === 1 ? gitIgnoreRule(root, bare, true) : asked;
}

/**
 * Whether a rule reaches every clone: a .gitignore in the work tree does; .git/info/exclude and
 * core.excludesFile are one person's, so a cache ignored only there is still staged by a collaborator.
 */
function isSharedSource(source: string): boolean {
  return !path.isAbsolute(source) && path.basename(source) === ".gitignore";
}

/** The warning for a managed path git tracks, or `undefined`; it never touches the index. */
async function trackedWarning(root: string, entry: string, consequence: string): Promise<string | undefined> {
  const tracked = await git(root, ["ls-files", "--error-unmatch", "--", entry], environmentWithoutRepositoryLocation());
  if (tracked.code !== 0) return undefined;
  const command = entry.endsWith("/") ? `git rm --cached -r ${entry}` : `git rm --cached ${entry}`;
  return `${entry} is tracked by git, so ${consequence}; run \`${command}\` to stop tracking it (speckiwi does not change the index).`;
}

/**
 * @req FR-NODE-314 AC-4 @req FR-NODE-332 AC-1 AC-2 AC-3 — the one check init, upgrade and doctor use:
 * the warning when git tracks the cache, otherwise `undefined`. ls-files fails outside a working tree
 * and when git cannot start, so neither is reported as tracked. Reads only; the index is the user's.
 */
export async function trackedStatusCacheWarning(root: string): Promise<string | undefined> {
  return trackedWarning(root, STATUS_CACHE_ENTRY, "every change commits a rewritten cache");
}

/**
 * @req FR-NODE-314 AC-1 AC-2 AC-3 AC-4 AC-5 AC-7 @req FR-NODE-340 AC-1 AC-2 AC-3 — for each managed
 * block, appends to `<root>/.gitignore` the marker and the entries no rule git honors decides about yet,
 * leaves the file alone when every entry is decided (a negation is the project's own choice and only
 * warned about), warns about a path already tracked without touching the index, and outside a git
 * working tree touches nothing and says why. Each block is judged and written on its own, so a
 * .gitignore an earlier release wrote keeps its cache block byte for byte.
 */
export async function ensureStatusCacheIgnored(
  root: string,
  output: { created: string[]; updated: string[] },
  warnings: string[],
  transaction: FileTransaction,
  dryRun: boolean
): Promise<void> {
  const env = environmentWithoutRepositoryLocation();
  const inside = await git(root, ["rev-parse", "--is-inside-work-tree"], env);
  if (inside.code === null) {
    warnings.push(`.gitignore: git could not be run (${reasonOf(inside)}), so no entry for ${STATUS_CACHE_ENTRY} was added.`);
    return;
  }
  if (inside.code !== 0 || inside.stdout.trim() !== "true") {
    warnings.push(`.gitignore: ${root} is not a git working tree (${reasonOf(inside)}), so no entry for ${STATUS_CACHE_ENTRY} was added.`);
    return;
  }
  const tracked = await trackedStatusCacheWarning(root);
  if (tracked !== undefined) warnings.push(tracked);
  for (const entry of RUN_STATE_ENTRIES) {
    const runTracked = await trackedWarning(root, entry, "every orchestrator run commits its journal and run state, which belong to one checkout");
    if (runTracked !== undefined) warnings.push(runTracked);
  }
  for (const block of MANAGED_BLOCKS) {
    const missing: string[] = [];
    for (const entry of block.entries) {
      // --no-index: a tracked path is judged by the rules too, so its entry is still added.
      const { answer, rule } = await managedEntryRule(root, entry);
      // check-ignore exits 1 when the path is not ignored: an answer, not a failure.
      if (answer.code !== 0 && answer.code !== 1) {
        warnings.push(`.gitignore: git could not say whether ${entry} is ignored (${reasonOf(answer)}), so no entry was added.`);
        continue;
      }
      if (rule !== null && rule.pattern.startsWith("!")) {
        warnings.push(`.gitignore: the rule ${rule.pattern} in ${rule.source} re-includes ${entry}, so speckiwi added no entry; git add -A will stage it.`);
        continue;
      }
      if (rule !== null && isSharedSource(rule.source)) continue;
      missing.push(entry);
    }
    if (missing.length === 0) continue;
    const filePath = path.join(root, ".gitignore");
    // Read again for each block: the block before may have just written the file.
    const existing = await readFile(filePath, "utf8").catch(() => undefined);
    const eol = existing?.includes("\r\n") ? "\r\n" : "\n";
    const base = existing === undefined || existing === "" || existing.endsWith("\n") ? (existing ?? "") : `${existing}${eol}`;
    if (!dryRun) await transaction.write(filePath, `${base}${[block.marker, ...missing].join(eol)}${eol}`);
    const listed = [...output.created, ...output.updated].includes(filePath);
    if (!listed) (existing === undefined ? output.created : output.updated).push(filePath);
  }
}

/**
 * @req FR-NODE-314 AC-6 @req FR-NODE-340 AC-4 — removes each marker line and the entry lines of its
 * block under it, nothing else; a .gitignore left empty is removed, as an agent file that held only
 * the managed block is.
 */
export async function removeStatusCacheIgnore(root: string, apply: boolean, removed: string[]): Promise<void> {
  const filePath = path.join(root, ".gitignore");
  const existing = await readFile(filePath, "utf8").catch(() => undefined);
  if (existing === undefined) return;
  const lines = existing.split("\n");
  const bare = (index: number) => lines[index]?.replace(/\r$/, "");
  const drop = new Set<number>();
  const tags: string[] = [];
  for (const block of MANAGED_BLOCKS) {
    for (let index = 0; index < lines.length; index += 1) {
      if (bare(index) !== block.marker) continue;
      // Each entry is taken once: a project's own copy of it written right below the block stays.
      const pending = [...block.entries];
      let next = index + 1;
      while (next < lines.length && pending.includes(bare(next) ?? "")) {
        pending.splice(pending.indexOf(bare(next) ?? ""), 1);
        next += 1;
      }
      if (next === index + 1) continue;
      for (let taken = index; taken < next; taken += 1) drop.add(taken);
      if (!tags.includes(block.removedTag)) tags.push(block.removedTag);
    }
  }
  if (drop.size === 0) return;
  const next = lines.filter((_, index) => !drop.has(index)).join("\n");
  if (next.trim() === "") {
    if (apply) await rm(filePath, { force: true });
    removed.push(filePath);
    return;
  }
  if (apply) await writeFile(filePath, next, "utf8");
  for (const tag of tags) removed.push(`${filePath}#${tag}`);
}
