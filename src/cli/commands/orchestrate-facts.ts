import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WaveSdsDigest } from "../../core/orchestrator/freeze.js";
import type { OrchTrailerCommit } from "../../core/orchestrator/lane-state.js";
import { laneDispatches } from "../../core/orchestrator/lane-adoption.js";
import type { ResumeCard } from "../../core/orchestrator/resume-card.js";
import {
  cardPosition,
  classifiedLanes,
  isLaneRef,
  LANE_BRANCH,
  laneWaveEvents,
  lastDispatch,
  LANE_PIN_FILE,
  readLaneIdentity,
  runRefPrefixes,
  samePath,
  UNANSWERED_FACT,
  type DriftInputs,
  type GitFacts,
  type LanePin
} from "../../core/orchestrator/resume.js";
import { routeLockDigest, routeProbeDigest, type RouteLock } from "../../core/orchestrator/route-lock.js";
import { RELINK_STEPS, requirementNaming } from "../../core/orchestrator/requirement-identity.js";
import { declarationEntryDigest, parseWaveDeclaration, type WaveDeclaration } from "../../core/orchestrator/wave-declaration.js";
import type { WavesJournalView } from "../../core/orchestrator/waves-journal.js";
import { sameWave, waveNumber, type WavesEvent } from "../../core/orchestrator/journal-schema.js";
import { computeRunProgress } from "../../core/orchestrator/waves-validate.js";
import { parseWorkspace } from "../../core/parser/workspace-parser.js";
import { git } from "../../core/root-facts.js";

// @req FR-NODE-216 AC-6, FR-NODE-217 AC-2 — the git facts the orchestrate verbs collect themselves.
//
// Collection lives here, in the CLI layer; the kernels under `src/core/orchestrator/` take what this
// reads as values and stay pure (FR-NODE-150).

/**
 * The paths tracked at HEAD, which is the dispatch base at scheduling time. `null` when git cannot
 * answer (no repository, no commit), so the caller can say what to pass instead. @req FR-NODE-216 AC-6
 */
export async function trackedPathsAtHead(root: string): Promise<string[] | null> {
  // `--full-tree`: repository-relative names however deep `root` sits, as declared paths are written.
  const answer = await git(root, ["ls-tree", "-r", "--full-tree", "--name-only", "-z", "HEAD"]);
  if (answer.code !== 0) return null;
  return answer.stdout.split("\0").filter((entry) => entry.length > 0);
}

// --- resume facts -------------------------------------------------------------------------------

/**
 * The pointer a card records for a file the tools wrote: `<path>@sha256:<hex>`, the sha256 of the
 * file's bytes. One definition for the verbs that report it (`freeze`, `schedule waves`) and for the
 * resume that recomputes it, as the route lock pointer already is (`frozenRouteEntry`). A freeze lock's
 * own `sha256` field is its seal, not this. @req FR-NODE-217 AC-2
 */
export function filePointer(relativePath: string, bytes: string | Buffer): string {
  return `${relativePath}@sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** A file's sha256, or `null` when it cannot be read. */
async function fileSha256(root: string, relativePath: string): Promise<string | null> {
  const bytes = await readFile(path.resolve(root, relativePath)).catch(() => null);
  return bytes === null ? null : createHash("sha256").update(bytes).digest("hex");
}

/** The path half of a `<path>@sha256:<hex>` pointer. */
function pointerPath(pointer: string): string {
  return pointer.slice(0, pointer.lastIndexOf("@"));
}

/**
 * A card pointer re-taken over the file as it is now, in the card's own `<path>@sha256:<hex>` form,
 * so digest 1 compares like with like. A value that is not a pointer names nothing to re-read and is
 * handed back unchanged — there is nothing to compare it against.
 */
async function pointerNow(root: string, recorded: unknown): Promise<string> {
  if (typeof recorded !== "string" || !recorded.includes("@sha256:")) return recorded as string;
  const file = pointerPath(recorded);
  const bytes = await readFile(path.resolve(root, file)).catch(() => null);
  return bytes === null ? `${file}@missing` : filePointer(file, bytes);
}

async function readJsonOrNull(root: string, relativePath: string): Promise<unknown> {
  const text = await readFile(path.resolve(root, relativePath), "utf8").catch(() => null);
  if (text === null) return null;
  try {
    // JSON.parse has no non-throwing form; an unparseable lock is read as absent, which digest 3 reports.
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The wave number a lock's wave id ends in (`…-wave-<n>`), or `null`. */
function trailingWaveNumber(waveId: string): number | null {
  const matches = [...waveId.matchAll(/wave-(\d+)/g)];
  const last = matches[matches.length - 1];
  return last === undefined ? null : Number.parseInt(last[1] as string, 10);
}

/**
 * The planned, not yet complete waves whose requirement ID is held by two blocks or no longer names what
 * the graph recorded, one phrase per ID. @req FR-NODE-366 AC-7
 */
async function repointedRequirements(root: string, runId: string, declaration: WaveDeclaration, planned: ReadonlySet<string>, completeWaves: ReadonlySet<number>): Promise<string[]> {
  const entries = declaration.waves.filter((entry) => planned.has(`${runId}-${entry.wave}`) && !completeWaves.has(entry.order));
  if (entries.length === 0) return [];
  const { records } = await parseWorkspace({ root });
  return entries.flatMap((entry) =>
    entry.requirements.flatMap((requirement) => {
      const naming = requirementNaming(requirement, declaration.requirementIdentities, records);
      const at = `${runId}-${entry.wave} `;
      if (naming.state === "duplicated") return [`${at}names ${requirement}, which ${naming.places.join(" and ")} both hold: repair the collision with speckiwi repair requirement-id-collisions; if the run meant the renamed requirement, ${RELINK_STEPS}`];
      if (naming.state === "missing" && declaration.requirementIdentities !== undefined) return [`${at}names ${requirement}, which no requirement holds now: ${RELINK_STEPS}`];
      if (naming.state !== "changed") return [];
      const now = naming.nowNamed.length === 0 ? "" : ` (now ${naming.nowNamed.join(", ")})`;
      return [`${at}names ${requirement}, planned as "${naming.recorded.title}"${now}, which is "${naming.current.title}" now: ${RELINK_STEPS}`];
    })
  );
}

/**
 * Digest 3's two sides, read from the stage lock the card names and from the files that lock was
 * computed from. @req FR-NODE-217 AC-2, FR-NODE-216 AC-7
 */
async function laneInputs(
  root: string,
  runId: string,
  lanePointer: unknown,
  completeWaves: ReadonlySet<number>
): Promise<Pick<DriftInputs, "recordedLaneInputs" | "recomputedLaneInputDigests">> {
  const lockFile = typeof lanePointer === "string" && lanePointer.includes("@") ? pointerPath(lanePointer) : null;
  const read = lockFile === null ? null : await readJsonOrNull(root, lockFile);
  // A freeze envelope carries the schedule's body under `body`; the schedule writes the body bare.
  const body = isRecord(read) ? (isRecord(read.body) ? read.body : read) : {};
  const sdsDigests = (isRecord(body.sds_digests) ? body.sds_digests : {}) as Record<string, WaveSdsDigest>;
  const recordedDeclaration = isRecord(body.declaration_digests) ? (body.declaration_digests as Record<string, string>) : undefined;

  const nowSds: Record<string, WaveSdsDigest> = {};
  const closedOutWaves: string[] = [];
  const lanes = Array.isArray(body.lanes) ? body.lanes.filter(isRecord) : [];
  for (const lane of lanes) {
    const waveId = typeof lane.wave === "string" ? lane.wave : null;
    if (waveId === null || !(waveId in sdsDigests)) continue;
    const files = typeof lane.sds === "string" ? [lane.sds] : Array.isArray(lane.sds) ? lane.sds.filter((item): item is string => typeof item === "string") : [];
    const digests = await Promise.all(files.map(async (file) => [file, await fileSha256(root, file)] as const));
    const present = digests.filter((entry): entry is readonly [string, string] => entry[1] !== null);
    // FR-FLOW-183 AC-3 — a completed wave whose close-out deleted its SDS is not recomputed.
    const n = trailingWaveNumber(waveId);
    if (present.length === 0 && n !== null && completeWaves.has(n)) closedOutWaves.push(waveId);
    else if (typeof sdsDigests[waveId] === "string") {
      if (present[0] !== undefined) nowSds[waveId] = present[0][1];
    } else nowSds[waveId] = Object.fromEntries(present);
  }

  let nowDeclaration: Record<string, string> | undefined;
  let repointed: string[] = [];
  if (recordedDeclaration !== undefined) {
    nowDeclaration = {};
    const parsed = typeof body.declaration === "string" ? parseWaveDeclaration(await readJsonOrNull(root, body.declaration)) : null;
    for (const entry of parsed?.ok === true ? parsed.declaration.waves : []) {
      nowDeclaration[`${runId}-${entry.wave}`] = declarationEntryDigest(entry);
    }
    if (parsed?.ok === true) repointed = await repointedRequirements(root, runId, parsed.declaration, new Set(Object.keys(recordedDeclaration)), completeWaves);
  }

  return {
    recordedLaneInputs: {
      sdsDigests,
      ...(recordedDeclaration === undefined ? {} : { declarationDigests: recordedDeclaration }),
      depends: (isRecord(body.depends) ? body.depends : {}) as Record<string, string[]>,
      laneCap: typeof body.lane_cap === "number" ? body.lane_cap : 0
    },
    recomputedLaneInputDigests: { sdsDigests: nowSds, closedOutWaves, repointedRequirements: repointed, ...(nowDeclaration === undefined ? {} : { declarationDigests: nowDeclaration }) }
  };
}

/** The route's probe and lock as they digest on disk now; `undefined` for a run with no frozen route. */
async function routeObserved(root: string, card: ResumeCard): Promise<DriftInputs["routeObserved"]> {
  const route = card.frozen?.route;
  if (route === undefined) return undefined;
  const lock = await readJsonOrNull(root, pointerPath(route.lock));
  if (!isRecord(lock)) return { probeDigest: "missing", lockDigest: "missing" };
  const probe = typeof lock.probe_path === "string" ? await readFile(path.resolve(root, lock.probe_path)).catch(() => null) : null;
  return { probeDigest: probe === null ? "missing" : routeProbeDigest(probe), lockDigest: routeLockDigest(lock as unknown as RouteLock) };
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.length > 0);
}

function lockReasonOf(block: readonly string[]): { lockReason?: string } {
  const reason = block.find((line) => line.startsWith("locked "))?.slice("locked ".length).trim();
  return reason ? { lockReason: reason } : {};
}

/** `git worktree list --porcelain`, one entry per block. */
export function parseWorktrees(text: string): GitFacts["worktrees"] {
  return text
    .split(/\r?\n\r?\n/)
    .map(lines)
    .filter((block) => block.some((line) => line.startsWith("worktree ")))
    .map((block, index) => {
      const branch = block.find((line) => line.startsWith("branch "))?.slice("branch ".length) ?? null;
      const head = block.find((line) => line.startsWith("HEAD "))?.slice("HEAD ".length).trim();
      return {
        path: (block.find((line) => line.startsWith("worktree ")) as string).slice("worktree ".length),
        branch: branch === null ? null : branch.replace(/^refs\/heads\//, ""),
        // @req FR-NODE-323 AC-2 — where each worktree's HEAD is; git lists the repository's own first.
        ...(head ? { head } : {}),
        ...(index === 0 ? { primary: true } : {}),
        locked: block.some((line) => line === "locked" || line.startsWith("locked ")),
        // @req FR-NODE-299 AC-1 — `locked <reason>`: the reason is the pid an isolated agent records.
        ...lockReasonOf(block)
      };
    });
}

const TRAILER_LOG_FORMAT = "--format=%H%x1f%(trailers:only,unfold)%x1e";

/**
 * Commits on the integration branch that name this run in an `Orch-Run` trailer, with their trailers;
 * `null` when git does not answer. @req FR-NODE-363 AC-4
 */
async function integrationCommits(root: string, branch: string, runId: string): Promise<OrchTrailerCommit[] | null> {
  const answer = await git(root, ["log", branch, "--fixed-strings", `--grep=Orch-Run: ${runId}`, TRAILER_LOG_FORMAT]);
  return answer.code === 0 ? trailerCommits(answer.stdout) : null;
}

/**
 * The declared-new paths of `wave` that this run's wave itself landed: absent at the wave's first
 * dispatch base, and every commit that added the path since then carries this run's `Orch-Run` and
 * this wave's `Orch-Wave`. Anything git cannot answer lands nothing. @req FR-NODE-360 AC-1, AC-2
 */
export async function newFilesLandedBy(root: string, runId: string, wave: string, firstBase: string, paths: readonly string[]): Promise<{ path: string; commit: string }[]> {
  if ((await git(root, ["rev-parse", "--verify", "--quiet", `${firstBase}^{commit}`])).code !== 0) return [];
  const landed: { path: string; commit: string }[] = [];
  for (const declared of paths) {
    if ((await git(root, ["cat-file", "-e", `${firstBase}:${declared}`])).code === 0) continue;
    const added = await git(root, ["log", "--diff-filter=A", TRAILER_LOG_FORMAT, `${firstBase}..HEAD`, "--", `:(top,literal)${declared}`]);
    if (added.code !== 0) continue;
    const commits = trailerCommits(added.stdout);
    const [latest] = commits;
    if (latest === undefined) continue;
    const ofThisWave = (commit: OrchTrailerCommit) => {
      const named = commit.trailers["Orch-Wave"];
      return commit.trailers["Orch-Run"] === runId && named !== undefined && (named === String(waveNumber(wave)) || sameWave(named, wave));
    };
    if (commits.every(ofThisWave)) landed.push({ path: declared, commit: latest.commit });
  }
  return landed;
}

/**
 * Commits reachable from any ref, any worktree's HEAD or any reflog entry and not from `base` that
 * carry this run's `Orch-Run` trailer, by their `Orch-Lane`: the lanes' work, wherever a worker left
 * it, a detached HEAD it switched away from or a branch it deleted included. `null` when git cannot
 * list them. @req FR-NODE-362 AC-3 AC-4
 */
async function runWorkPastBase(root: string, runId: string, base: string): Promise<Record<string, string[]> | null> {
  const answer = await git(root, ["log", "--all", "--reflog", "--not", base, "--fixed-strings", `--grep=Orch-Run: ${runId}`, TRAILER_LOG_FORMAT]);
  if (answer.code !== 0) return null;
  const byLane: Record<string, string[]> = {};
  for (const commit of trailerCommits(answer.stdout)) {
    const lane = commit.trailers["Orch-Lane"];
    if (commit.trailers["Orch-Run"] !== runId || lane === undefined) continue;
    (byLane[lane] ??= []).push(commit.commit);
  }
  return byLane;
}

/** Each base with the run's lane work past it; a base git cannot list is left out. @req FR-NODE-362 AC-3 */
async function laneWorkPastBases(root: string, runId: string, bases: ReadonlySet<string>): Promise<Record<string, Record<string, string[]>>> {
  const work: Record<string, Record<string, string[]>> = {};
  for (const base of bases) {
    const byLane = await runWorkPastBase(root, runId, base);
    if (byLane !== null) work[base] = byLane;
  }
  return work;
}

function trailerCommits(stdout: string): OrchTrailerCommit[] {
  return stdout
    .split("\x1e")
    .map((record) => record.trim())
    .filter((record) => record.length > 0)
    .map((record) => {
      const [commit, trailerText = ""] = record.split("\x1f");
      const trailers: Record<string, string> = {};
      for (const line of lines(trailerText)) {
        const colon = line.indexOf(":");
        if (colon > 0) trailers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
      }
      return { commit: (commit as string).trim(), trailers };
    });
}

/**
 * The full commit each dispatch base the classified lanes' journal lines record, keyed as written, so the
 * kernel can compare a short sha with a branch tip without calling git; `answered` is false when git did
 * not resolve one, since a base left out reads as "not at its base". @req FR-NODE-323 AC-3, FR-NODE-363 AC-4
 */
async function resolvedDispatchBases(root: string, dispatches: readonly WavesEvent[]): Promise<{ resolved: Record<string, string>; answered: boolean }> {
  const recorded = new Set<string>();
  for (const event of dispatches) {
    const base = event.isolation?.base_sha;
    if (typeof base === "string" && base.length > 0) recorded.add(base);
  }
  const resolved: Record<string, string> = {};
  let answered = true;
  for (const base of recorded) {
    const answer = await git(root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
    if (answer.code === 0) resolved[base] = answer.stdout.trim();
    else answered = false;
  }
  return { resolved, answered };
}

/** What a fact collection asks git about. @req FR-NODE-363 AC-1 AC-3 */
export interface FactScope {
  wave: number;
  stage: number;
  /** The lanes classified: every git question is about these. */
  lanes: readonly string[];
  /** The worktree `orchestrate lane adopt` names, absolute; its status is read and its lane's work scanned. */
  adoptWorktree?: string;
}

/** How many `git status` calls run at once, so a repository with 60 worktrees does not start 60. @req FR-NODE-363 AC-3 */
const STATUS_AT_ONCE = 8;

async function mapAtMost<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const runner = async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

/**
 * The classified lanes' branches, with whether each is an ancestor of the integration head from one
 * `for-each-ref --merged`; `answered` is false when git did not answer either question. @req FR-NODE-363 AC-2 AC-4
 */
async function laneBranches(root: string, runId: string, lanes: readonly string[], integrationHead: string): Promise<{ branches: GitFacts["branches"]; answered: boolean }> {
  const prefixes = runRefPrefixes(runId);
  const refs = await git(root, ["for-each-ref", "--format=%(refname:short)%09%(objectname)", "refs/heads"]);
  if (refs.code !== 0) return { branches: [], answered: false };
  const listed = lines(refs.stdout)
    .map((line) => line.split("\t"))
    .map(([name = "", sha = ""]) => ({ name, sha }))
    .filter(({ name }) => lanes.some((lane) => isLaneRef(name, lane, prefixes)));
  const unmerged = listed.map((entry) => ({ ...entry, ancestorOfIntegration: false }));
  if (listed.length === 0 || integrationHead === "") return { branches: unmerged, answered: true };
  const merged = await git(root, ["for-each-ref", `--merged=${integrationHead}`, "--format=%(refname:short)", ...listed.map(({ name }) => `refs/heads/${name}`)]);
  if (merged.code !== 0) return { branches: unmerged, answered: false };
  const ancestors = new Set(lines(merged.stdout));
  return { branches: listed.map((entry) => ({ ...entry, ancestorOfIntegration: ancestors.has(entry.name) })), answered: true };
}

/**
 * The worktrees a classification rule reads the cleanliness of: those on a classified lane's branch, those
 * pinned to one, the one at a lane's recorded identity path, the unattributed ones at the base of a lane
 * at its base without an identity, and the adopted one. @req FR-NODE-363 AC-3, FR-NODE-323 AC-2, FR-NODE-362 AC-2
 */
function worktreesToRead(trees: GitFacts["worktrees"], scope: FactScope, runId: string, lanes: readonly LaneFacts[]): Set<GitFacts["worktrees"][number]> {
  const prefixes = runRefPrefixes(runId);
  const read = new Set<GitFacts["worktrees"][number]>();
  for (const tree of trees) {
    if (tree.primary === true) continue;
    const onLane = tree.branch !== null && scope.lanes.some((lane) => isLaneRef(tree.branch as string, lane, prefixes));
    const pinned = tree.pin?.run_id === runId && scope.lanes.includes(tree.pin.lane);
    const adopted = scope.adoptWorktree !== undefined && samePath(tree.path, scope.adoptWorktree);
    const atPinnedPath = lanes.some((lane) => typeof lane.identity === "object" && lane.identity !== null && samePath(tree.path, lane.identity.worktree));
    const unattributed = tree.branch === null || !LANE_BRANCH.test(tree.branch);
    const atUnpinnedBase = unattributed && lanes.some((lane) => lane.identity === null && lane.atBase && tree.head === lane.base);
    if (onLane || pinned || adopted || atPinnedPath || atUnpinnedBase) read.add(tree);
  }
  return read;
}

/** What the collector works out about one classified lane before asking git about worktrees. */
interface LaneFacts {
  identity: ReturnType<typeof readLaneIdentity>;
  /** The full commit its last dispatch recorded as base, when git resolves it. */
  base?: string;
  /** Whether its branch is still at that base. */
  atBase: boolean;
}

/** A worktree with whether `git status --porcelain` is empty, asked with optional locks off; unknown keeps no `clean`. */
async function withCleanliness(tree: GitFacts["worktrees"][number]): Promise<GitFacts["worktrees"][number]> {
  const status = await git(tree.path, ["--no-optional-locks", "status", "--porcelain"]);
  return status.code === 0 ? { ...tree, clean: status.stdout.trim().length === 0 } : tree;
}

/**
 * A linked worktree's own git directory, read from the `gitdir:` line of its `.git` file, and the lane
 * pin in that directory when one is there. Files only, so 50 worktrees cost no extra git process.
 * @req FR-NODE-362 AC-2
 */
export async function worktreeIdentity(worktree: string): Promise<{ gitDir?: string; pin?: LanePin }> {
  const pointer = await readFile(path.join(worktree, ".git"), "utf8").catch(() => null);
  const line = pointer?.split(/\r?\n/).find((entry) => entry.startsWith("gitdir:"));
  if (line === undefined) return {};
  const gitDir = path.resolve(worktree, line.slice("gitdir:".length).trim());
  const pin = readLanePin(await readJsonOrNull(gitDir, LANE_PIN_FILE));
  return { gitDir, ...(pin === null ? {} : { pin }) };
}

/** A pin file's content when it has every field with the right type. @req FR-NODE-362 AC-1 */
export function readLanePin(value: unknown): LanePin | null {
  if (!isRecord(value)) return null;
  const { run_id, wave, stage, lane, token } = value;
  if (typeof run_id !== "string" || typeof lane !== "string" || typeof token !== "string") return null;
  if (typeof wave !== "number" || typeof stage !== "number") return null;
  return { run_id, wave, stage, lane, token };
}

/** The repository's git common directory, absolute; `undefined` when git cannot say. @req FR-NODE-362 AC-2 */
export async function gitCommonDir(root: string): Promise<string | undefined> {
  const answer = await git(root, ["rev-parse", "--git-common-dir"]);
  return answer.code === 0 ? path.resolve(root, answer.stdout.trim()) : undefined;
}

/**
 * The git half of a resume's facts, read from the repository at `root` for the lanes of `scope` alone.
 * A question git does not answer is named in `unanswered` instead of read as a no. @req FR-NODE-217 AC-2,
 * FR-NODE-363 AC-1 AC-2 AC-3 AC-4
 */
async function collectGitFacts(root: string, card: ResumeCard, runId: string, view: WavesJournalView, scope: FactScope): Promise<GitFacts> {
  // shortcut: no producer writes a lane heartbeat file yet and `computeResumeState` reads none; collect them when a contract names one.
  const none: GitFacts = { branches: [], worktrees: [], heartbeats: [], integrationHead: "", integrationCommits: [], resolvedShas: {}, laneWorkPastBase: {} };
  if (scope.lanes.length === 0) return none;
  const unanswered: string[] = [];
  const branch = typeof card.frozen?.integration_branch === "string" ? card.frozen.integration_branch : "";
  const head = branch === "" ? null : await git(root, ["rev-parse", "--verify", "--quiet", `${branch}^{commit}`]);
  const integrationHead = head?.code === 0 ? head.stdout.trim() : "";
  // `rev-parse` exits 1 alike for a missing branch, a broken ref and a ref whose commit is gone, so only
  // `show-ref` saying the branch does not exist is an answer; an unknown head leaves both the ancestry
  // question and the witness grep unasked. @req FR-NODE-363 AC-4
  const missing = head === null || head.code === 0 ? null : await git(root, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (missing !== null && missing.code !== 1) unanswered.push(UNANSWERED_FACT.laneBranches, UNANSWERED_FACT.integrationCommits);

  const prefixes = runRefPrefixes(runId);
  const { branches, answered } = await laneBranches(root, runId, scope.lanes, integrationHead);
  if (!answered) unanswered.push(UNANSWERED_FACT.laneBranches);
  // The dispatch each lane is read at: the classification's (any stage of the card's wave), or adopt's own.
  const lastDispatches = scope.lanes.map((lane) =>
    scope.adoptWorktree === undefined ? lastDispatch(laneWaveEvents(view, scope.wave, lane)) : laneDispatches(view, { runId, wave: scope.wave, stage: scope.stage, lane }).at(-1)
  );
  const bases = await resolvedDispatchBases(root, lastDispatches.flatMap((event) => (event === undefined ? [] : [event])));
  if (!bases.answered) unanswered.push(UNANSWERED_FACT.dispatchBases);
  const resolvedShas = bases.resolved;
  const lanes: LaneFacts[] = scope.lanes.map((lane, index) => {
    const last = lastDispatches[index];
    const recorded = last?.isolation?.base_sha;
    const base = typeof recorded === "string" ? resolvedShas[recorded] : undefined;
    const tip = branches.find((entry) => isLaneRef(entry.name, lane, prefixes));
    return { identity: readLaneIdentity(last?.isolation?.lane_identity), ...(base === undefined ? {} : { base }), atBase: base !== undefined && tip?.sha === base };
  });

  const listed = await git(root, ["worktree", "list", "--porcelain"]);
  if (listed.code !== 0) unanswered.push(UNANSWERED_FACT.worktrees);
  const trees = listed.code === 0 ? await Promise.all(parseWorktrees(listed.stdout).map(async (tree) => (tree.primary === true ? tree : { ...tree, ...(await worktreeIdentity(tree.path)) }))) : [];
  const read = worktreesToRead(trees, scope, runId, lanes);
  const worktrees = await mapAtMost(trees, STATUS_AT_ONCE, async (tree) => (read.has(tree) ? withCleanliness(tree) : tree));

  const witnesses = integrationHead === "" ? [] : await integrationCommits(root, branch, runId);
  if (witnesses === null) unanswered.push(UNANSWERED_FACT.integrationCommits);
  const distinct = [...new Set(unanswered)];
  const scanned = new Set(lanes.filter((lane) => lane.atBase || scope.adoptWorktree !== undefined).flatMap((lane) => (lane.base === undefined ? [] : [lane.base])));
  const commonDir = await gitCommonDir(root);
  return {
    ...none,
    branches,
    worktrees,
    integrationHead,
    integrationCommits: witnesses ?? [],
    resolvedShas,
    laneWorkPastBase: await laneWorkPastBases(root, runId, scanned),
    ...(commonDir === undefined ? {} : { commonDir }),
    ...(distinct.length > 0 ? { unanswered: distinct } : {})
  };
}

/**
 * Everything `computeResumeState` needs beyond the journal view and the card, read from the repository
 * at `root` rather than taken from the caller. Digest 2's comparand is deliberately left empty: there is
 * no per-verb list of declared inputs to re-digest, and the journal's own values compared against
 * themselves would always match — the caller reports that digest as unchecked. @req FR-NODE-217 AC-2, AC-3
 */
export async function collectResumeFacts(
  root: string,
  runId: string,
  card: ResumeCard,
  view: WavesJournalView,
  scope?: FactScope
): Promise<{ gitFacts: GitFacts; driftInputs: DriftInputs }> {
  const position = cardPosition(card);
  const asked = scope ?? { ...position, lanes: classifiedLanes(view, position.wave, position.stage) };
  const progress = computeRunProgress(view);
  const completeWaves = new Set([...progress.waveStatuses].filter(([, status]) => status === "complete").map(([n]) => n));
  const frozen = card.frozen ?? ({} as ResumeCard["frozen"]);
  const lanePointer = frozen.lane_lock?.[`wave-${card.position?.wave}`];
  const route = await routeObserved(root, card);
  return {
    gitFacts: await collectGitFacts(root, card, runId, view, asked),
    driftInputs: {
      lockDigests: {
        design: await pointerNow(root, frozen.design_lock),
        waves: await pointerNow(root, frozen.waves_lock),
        lanes: await pointerNow(root, lanePointer),
        issues: "",
        postmortem: ""
      },
      ...(await laneInputs(root, runId, lanePointer, completeWaves)),
      freshIntentDigests: {},
      ...(route === undefined ? {} : { routeObserved: route })
    }
  };
}
