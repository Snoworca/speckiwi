// @req FR-NODE-150 — `computeResumeState(view, card, gitFacts, driftInputs)`.
//
// A resumed session has no conversation, so the next action is derived from artifacts alone. Every
// impure fact arrives injected: git observations as `gitFacts`, and the operands of §4.7's drift
// digests 2, 3 and 4 as `driftInputs`, because those read values no journal view, card or git fact
// carries. The signature is structurally incapable of accepting conversation state, and the module
// shells out to nothing.
import {
  CARD_PRECONDITIONS_RETIRED_IN_4_0_0,
  LANE_DISPOSITION_KINDS_RETIRED_IN_4_0_0,
  VERBS_RETIRED_IN_4_0_0,
  recoveryClassOf,
  sameWave,
  writtenBefore400,
  type DriftOutcome,
  type LaneClassName,
  type ReconciliationOutcome,
  type RecoveryClass,
  type ResumeBlockingGate,
  type VerbName,
  type WavesEvent
} from "./journal-schema.js";
import { mergeWitnessOf, readLaneDisposition, type OrchTrailerCommit } from "./lane-state.js";
import type { WaveSdsDigest } from "./freeze.js";
import { computeInvariantDigest, type ResumeCard } from "./resume-card.js";
// @req FR-NODE-113 — 09 §9.5 step 3's drift check, and deliberately not the classifier: the rung is
// read on resume, never re-judged, and a module that cannot reach the classifier cannot re-judge it
// even by accident.
import { checkRouteDrift } from "./route-lock.js";
import type { WavesJournalView } from "./waves-journal.js";

export interface GitFacts {
  branches: Array<{ name: string; sha: string; ancestorOfIntegration: boolean }>;
  /**
   * `lockReason` is git's `locked <reason>` text, when git gives one. @req FR-NODE-299 AC-1
   * `clean` is whether the worktree's `git status --porcelain` is empty; absent when unknown, which no
   * rule reads as clean. `head` is the commit its HEAD is at; `primary` marks the repository's own
   * worktree, the first git lists. @req FR-NODE-323 AC-1 AC-2
   */
  worktrees: Array<{
    path: string;
    branch: string | null;
    locked: boolean;
    lockReason?: string;
    clean?: boolean;
    head?: string;
    primary?: boolean;
    /** The worktree's own git directory. @req FR-NODE-362 AC-2 */
    gitDir?: string;
    /** The lane pin `orchestrate lane pin` wrote into that git directory, when one is there. @req FR-NODE-362 AC-2 */
    pin?: LanePin;
  }>;
  /**
   * Phase 2's freshness conjunct (§P2 5.5.3). Phase 1 creates no worktree, so liveness here is decided
   * by the workspace lock and by the unattributed-workspace window alone — which is what keeps this
   * function free of a clock.
   */
  heartbeats: Array<{ lane: string; mtimeMs: number }>;
  integrationHead: string;
  /** No classification rule reads it; a `--facts` bundle written for 4.0.0 may still carry it. */
  hostStatusPaths?: string[];
  /**
   * @req FR-NODE-160 — the commits reachable from the integration branch, with their `Orch-*`
   * trailers. This is the merge witness a phase-1 run actually leaves: the unit commits onto the
   * integration branch and creates no lane branch, so a lane-branch ancestry proof is structurally
   * always false here and a landed unit read as never dispatched. The caller supplies these for the
   * same reason it supplies every other fact in this bundle — the tool never invents them.
   */
  integrationCommits?: readonly OrchTrailerCommit[];
  /**
   * The full commit each `isolation.base_sha` the journal records names, keyed as written: a journal may
   * hold a short sha and this module cannot ask git which commit it is. @req FR-NODE-323 AC-1
   */
  resolvedShas?: Readonly<Record<string, string>>;
  /** The repository's git common directory. @req FR-NODE-362 AC-2 */
  commonDir?: string;
  /**
   * By full dispatch base, then by lane: the commits after that base, on any ref, worktree HEAD or reflog, that
   * carry the run's `Orch-Run` and the lane's `Orch-Lane`. A base left out is unknown, which no rule
   * reads as none. @req FR-NODE-362 AC-3
   */
  laneWorkPastBase?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  /**
   * The facts git did not answer, so their lists above are unknown rather than empty or false: a lane
   * whose class would rest on one is not settled or dispatched from it. @req FR-NODE-363 AC-4 AC-5
   */
  unanswered?: readonly string[];
}

/** The facts a collector reports in {@link GitFacts.unanswered}. @req FR-NODE-363 AC-4 */
export const UNANSWERED_FACT = {
  laneBranches: "lane-branches",
  worktrees: "worktrees",
  integrationCommits: "integration-commits",
  dispatchBases: "dispatch-bases"
} as const;

/** What `orchestrate lane pin` writes into a lane worktree's git directory. @req FR-NODE-362 AC-1 */
export interface LanePin {
  run_id: string;
  wave: number;
  stage: number;
  lane: string;
  token: string;
}

/** What a `dispatch-lane` result records as `isolation.lane_identity`. @req FR-NODE-362 AC-1 */
export interface LaneIdentity {
  worktree: string;
  git_dir: string;
  common_dir: string;
  token: string;
}

/** Why a lane branch at its dispatch base was not proved unstarted. @req FR-NODE-362 AC-3 */
export type AttributionFailure =
  | "identity-incomplete"
  | "other-repository"
  | "worktree-missing"
  | "worktree-recreated"
  | "worktree-moved"
  | "uncommitted-change"
  | "unattributed-worktree"
  | "lane-work-elsewhere";

/** What `orchestrate lane pin` writes into a lane worktree's git directory, by name. @req FR-NODE-362 AC-1 */
export const LANE_PIN_FILE = "speckiwi-lane-pin.json";

/**
 * Two spellings of one path: git lists `C:/w/x`, a caller may record `C:\w\x`, and Windows paths
 * compare without case. Pure string work, so the kernel still asks no filesystem.
 */
export function samePath(a: string, b: string): boolean {
  const norm = (value: string) => {
    const slashed = value.replace(/\\/g, "/").replace(/\/+$/, "");
    return /^[a-z]:\//i.test(slashed) ? slashed.toLowerCase() : slashed;
  };
  return norm(a) === norm(b);
}

/** The recorded identity when all four fields are non-empty strings, `"incomplete"` when any is not. */
export function readLaneIdentity(value: unknown): LaneIdentity | "incomplete" | null {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null) return "incomplete";
  const record = value as Record<string, unknown>;
  const fields = ["worktree", "git_dir", "common_dir", "token"] as const;
  if (fields.some((field) => typeof record[field] !== "string" || (record[field] as string).length === 0)) return "incomplete";
  return { worktree: record.worktree as string, git_dir: record.git_dir as string, common_dir: record.common_dir as string, token: record.token as string };
}

/** What `lanes.lock.json` records for `computeLanePlan`'s inputs (FR-NODE-138 AC-6). */
export interface RecordedLaneInputs {
  /** One SDS digest per wave, keyed by wave id — one per file for a wave made of several SDS files. */
  sdsDigests: Record<string, WaveSdsDigest>;
  /** One declaration-entry digest per wave planned from `--waves`, keyed by wave id. @req FR-NODE-216 AC-7 */
  declarationDigests?: Record<string, string>;
  depends: Record<string, string[]>;
  laneCap: number;
}

/**
 * The SDS digests re-read now. A wave whose close-out commit deleted its SDS (FR-FLOW-183 AC-3) is
 * named in `closedOutWaves` and is not recomputed; any other wave with no digest here has lost its SDS
 * under the run, which is drift rather than something to skip.
 */
export interface RecomputedLaneInputDigests {
  sdsDigests: Record<string, WaveSdsDigest>;
  closedOutWaves: string[];
  /**
   * The declaration entries re-digested now. A planned wave with no digest here lost its entry, which
   * is drift; the declaration file outlives the run, so no wave is skipped as closed out.
   */
  declarationDigests?: Record<string, string>;
  /** The planned waves' requirement IDs that name another requirement now, one phrase each with its way out. @req FR-NODE-366 AC-7 */
  repointedRequirements?: string[];
}

export interface LockDigests {
  design: string;
  waves: string;
  lanes: string;
  /**
   * Digest 4's recorded side. @req FR-NODE-150 AC-4, FR-NODE-213 AC-6 — optional since 4.0.0, which
   * freezes no handoff lock; a run that did freeze one is refused as a pre-4.0.0 run before this is read.
   */
  handoff?: Record<string, string>;
  issues: string;
  postmortem: string;
}

export interface DriftInputs {
  lockDigests: LockDigests;
  /** What `lanes.lock.json` records, for digest 3. */
  recordedLaneInputs: RecordedLaneInputs;
  /** The recorded SDS digests re-read and re-digested now. */
  recomputedLaneInputDigests: RecomputedLaneInputDigests;
  /** Digest 2's comparand, keyed by the intent line's `verb|wave|stage|lane`. */
  freshIntentDigests: Record<string, string>;
  /** Digest 4's comparand, keyed by lane. Optional for the reason {@link LockDigests.handoff} gives. */
  handoffProseDigests?: Record<string, string>;
  /**
   * @req FR-NODE-113 AC-6 — `routing/probe.json` and `routing/route.lock.json` as they digest on disk
   * NOW, which is 09 §9.5 step 3's comparand. It rides here rather than being derived because both
   * values are file reads, and this module performs none. Absent for a run whose route is not frozen
   * yet; a card carrying `frozen.route` and observations carrying nothing is not an assertion that the
   * route still matches, so digest 1 stays silent on the route in that case.
   */
  routeObserved?: { probeDigest: string; lockDigest: string };
}

/**
 * What a blocking classification rests on. @req FR-NODE-299 — a refusal that named no lane left the
 * session unable to tell a running worker from an interrupted verb.
 */
export type LaneEvidence =
  | { reason: "locked-worktree"; worktree: string; lockReason?: string }
  | { reason: "unmatched-external-intent"; interruptedVerb: string; journalLine: number; detachedWorktrees: string[] }
  | { reason: "landed-without-integrate-result"; branch?: string; mergeWitness?: string }
  | { reason: "unreadable-disposition"; detail: string }
  | { reason: "lane-attribution-unconfirmed"; branch: string; detail: AttributionFailure }
  | { reason: "git-unanswered"; facts: string[] };

/** Where a lane that never started is dispatched again from. @req FR-NODE-323 AC-1 */
export interface Redispatch {
  base_sha: string;
  branch: string;
  /** A worktree already on the branch, which the new dispatch attaches to instead of adding one. */
  worktree?: string;
}

export interface LaneClass {
  lane: string;
  wave: number;
  stage: number;
  klass: LaneClassName;
  nextVerb: VerbName | null;
  /** Set only on the classes that block a resume. */
  evidence?: LaneEvidence;
  /** Set only on a lane whose branch is still at its dispatch base. */
  redispatch?: Redispatch;
}

export interface NextAction {
  verb: VerbName | null;
  args: { wave?: number; stage?: number; lane?: string } & Partial<Redispatch>;
  recoveryClass: RecoveryClass | null;
  interrupted: boolean;
  reconciliation: ReconciliationOutcome;
}

export interface DriftReport {
  digests: Array<{
    index: 1 | 2 | 3 | 4;
    outcome: DriftOutcome;
    gate: "run-invariant-drift" | "lane-plan-drift" | null;
    detail: string;
  }>;
}

/**
 * @req FR-NODE-150 AC-6 — a CLOSED four-field record. The executed rung is deliberately not a fifth:
 * `frozen.route.rung` is read straight off the card by whoever holds it (09 §9.5 step 2), and routing
 * it through a derivation here would make a read look like a computation.
 */
export interface ResumeState {
  classification: LaneClass[];
  nextAction: NextAction;
  drift: DriftReport;
  blocking: ResumeBlockingGate | null;
}

// ---------------------------------------------------------------------------------------------
// §4.3's invariant — the last line for each (verb, wave, lane) key must be a result
// ---------------------------------------------------------------------------------------------

interface InterruptedVerb {
  key: string;
  event: WavesEvent;
}

function firstInterruptedVerb(view: WavesJournalView): InterruptedVerb | null {
  let earliest: InterruptedVerb | null = null;
  for (const [key, events] of view.byVerb) {
    const last = events[events.length - 1];
    if (!last || last.event !== "intent") continue;
    if (!earliest || last.journalLine < earliest.event.journalLine) earliest = { key, event: last };
  }
  return earliest;
}

// ---------------------------------------------------------------------------------------------
// §4.6 — the per-lane classification, reduced over the current (wave, stage)
// ---------------------------------------------------------------------------------------------

function laneKeyParts(key: string): { wave: number; stage: number; lane: string } | null {
  const match = /^wave-(\d+)\/s(\d+)\/(lane-[^/]+)$/.exec(key);
  if (!match) return null;
  return { wave: Number.parseInt(match[1] as string, 10), stage: Number.parseInt(match[2] as string, 10), lane: match[3] as string };
}

/**
 * The refs a run's own branches live under: `kiwi/orch/<run_id>/`, with the run id as written and as the
 * unit id spells it (lower case, every character outside `[a-z0-9.-]` replaced by `-`).
 * @req FR-NODE-311 AC-5
 */
export function runRefPrefixes(runId: string): string[] {
  return [...new Set([runId, runId.toLowerCase().replace(/[^a-z0-9.-]/g, "-")])].map((id) => `kiwi/orch/${id}/`);
}

/**
 * A ref belongs to lane k of run R when it lives under R's refs and its last segment is the lane id.
 * Every run names its lanes `lane-wave-1`, `lane-wave-2` …, so the last segment alone attributed another
 * run's lane — once linked worktrees ran side by side, another run's locked lane refused this run's
 * resume. @req FR-NODE-311 AC-5
 */
export function isLaneRef(ref: string, lane: string, prefixes: readonly string[]): boolean {
  return ref.endsWith(`/${lane}`) && prefixes.some((prefix) => ref.startsWith(prefix));
}

/** A branch some lane works on, of this run or another: its last segment is a lane id. */
export const LANE_BRANCH = /(^|\/)lane-[^/]+$/;

function branchFor(gitFacts: GitFacts, lane: string, prefixes: readonly string[]) {
  return gitFacts.branches.find((branch) => isLaneRef(branch.name, lane, prefixes)) ?? null;
}

/**
 * §4.6's `L(k)`, reduced to what phase 1 can observe. `live` is a locked workspace on the lane's ref;
 * `unknown` is the pre-rename window — an unattributed workspace while some verb of the scope has an
 * unmatched externally-visible intent; everything else is `dead`. The function is TOTAL.
 */
function liveness(gitFacts: GitFacts, lane: string, prefixes: readonly string[], interrupted: InterruptedVerb | null): LaneEvidence | "dead" {
  const attributed = gitFacts.worktrees.find((tree) => tree.branch !== null && isLaneRef(tree.branch, lane, prefixes));
  if (attributed?.locked === true) {
    return { reason: "locked-worktree", worktree: attributed.path, ...(attributed.lockReason ? { lockReason: attributed.lockReason } : {}) };
  }
  const detached = gitFacts.worktrees.filter((tree) => tree.branch === null).map((tree) => tree.path);
  if (interrupted !== null && recoveryClassOf(interrupted.event.verb as string) === "externally-visible" && detached.length > 0) {
    return { reason: "unmatched-external-intent", interruptedVerb: interrupted.event.verb as string, journalLine: interrupted.event.journalLine, detachedWorktrees: detached };
  }
  return "dead";
}

/**
 * The lane never started: its branch is still at the base its last `dispatch-lane` line records, every
 * worktree on its ref is known to be clean, and every other worktree that is neither the repository's
 * own nor on some lane's branch is known to be clean at that base — a worker whose HEAD left its branch,
 * detached or onto a branch that is no lane's, keeps its work there while the branch stays put
 * (worktree-lane.md §2), and such a worktree names no lane, so any of them may be this lane's. A
 * base is always an ancestor of the integration branch, so ancestry alone read such a lane as landed.
 * The caller has already ruled out a merge witness — a worker that committed straight onto the
 * integration branch leaves its lane branch at the base too — an integrate-lane result and a
 * disposition, since merging a branch with no commit leaves no witness; a live lane is classified
 * before this is read. Commits after the base are not the test: a branch cut from elsewhere has them
 * with no work of its own, and an uncommitted change has none. @req FR-NODE-323 AC-1 AC-2
 */
function unstartedAtBase(
  events: readonly WavesEvent[],
  branch: GitFacts["branches"][number],
  gitFacts: GitFacts,
  key: { runId: string; lane: string },
  prefixes: readonly string[]
): AtBase | null {
  const last = lastDispatch(events);
  const recorded = last?.isolation?.base_sha;
  if (typeof recorded !== "string") return null;
  const base = gitFacts.resolvedShas?.[recorded];
  if (base === undefined || base !== branch.sha) return null;
  // @req FR-NODE-362 AC-2 AC-3 — from here the branch is at its base, so the lane is either proved
  // unstarted or stopped as unattributed: being at the base is no evidence of a landing. A commit of the
  // lane after the base anywhere is work a worktree check cannot see once the worker moved back.
  const work = gitFacts.laneWorkPastBase?.[base];
  if (work === undefined || (work[key.lane]?.length ?? 0) > 0) return { ok: false, detail: "lane-work-elsewhere" };
  const identity = readLaneIdentity(last?.isolation?.lane_identity);
  if (identity !== null) return pinnedAtBase(identity, branch, gitFacts, key, base);
  const trees = gitFacts.worktrees.filter((tree) => tree.branch !== null && isLaneRef(tree.branch, key.lane, prefixes));
  if (trees.some((tree) => tree.clean !== true)) return { ok: false, detail: "uncommitted-change" };
  const unattributed = gitFacts.worktrees.filter((tree) => tree.primary !== true && (tree.branch === null || !LANE_BRANCH.test(tree.branch)));
  if (unattributed.some((tree) => tree.clean !== true || tree.head !== base)) return { ok: false, detail: "unattributed-worktree" };
  return { ok: true, redispatch: { base_sha: base, branch: branch.name, ...(trees[0] ? { worktree: trees[0].path } : {}) } };
}

type AtBase = { ok: true; redispatch: Redispatch } | { ok: false; detail: AttributionFailure };

/**
 * The lane's dispatch pinned its worktree, so the worktree is identified rather than guessed: the one at
 * the pinned path, with the pinned git directory and token, in the pinned repository. Proved on its lane
 * branch at the base and clean, it is the only worktree the lane's work can be in — a worker that moved
 * its HEAD moved this worktree's — so worktrees that carry no pin of this lane are other work and are
 * not read. A worktree removed and added again at the path gets a fresh git directory without the pin.
 * @req FR-NODE-362 AC-2 AC-3
 */
function pinnedAtBase(
  identity: LaneIdentity | "incomplete",
  branch: GitFacts["branches"][number],
  gitFacts: GitFacts,
  key: { runId: string; lane: string },
  base: string
): AtBase {
  if (identity === "incomplete") return { ok: false, detail: "identity-incomplete" };
  if (gitFacts.commonDir === undefined || !samePath(gitFacts.commonDir, identity.common_dir)) return { ok: false, detail: "other-repository" };
  const tree = gitFacts.worktrees.find((entry) => samePath(entry.path, identity.worktree));
  if (tree === undefined) return { ok: false, detail: "worktree-missing" };
  if (tree.gitDir === undefined || !samePath(tree.gitDir, identity.git_dir) || tree.pin?.token !== identity.token) return { ok: false, detail: "worktree-recreated" };
  if (tree.branch !== branch.name) return { ok: false, detail: "worktree-moved" };
  if (tree.clean !== true) return { ok: false, detail: "uncommitted-change" };
  const copies = gitFacts.worktrees.filter((entry) => entry !== tree && entry.pin?.run_id === key.runId && entry.pin.lane === key.lane);
  if (copies.length > 0) return { ok: false, detail: "unattributed-worktree" };
  return { ok: true, redispatch: { base_sha: base, branch: branch.name, worktree: tree.path } };
}

/**
 * A classified lane's lines: every line of the lane in the card's wave, whatever its stage. The
 * classification reads its last dispatch from these, so the fact collector resolves and scans the base
 * of the same dispatch. @req FR-NODE-363 AC-1
 */
export function laneWaveEvents(view: WavesJournalView, wave: number, lane: string): WavesEvent[] {
  return view.lines.filter((event) => event.lane === lane && sameWave(event.wave, `wave-${wave}`));
}

/** The last `dispatch-lane` line among `events`. */
export function lastDispatch(events: readonly WavesEvent[]): WavesEvent | undefined {
  return events.filter((event) => event.verb === "dispatch-lane").at(-1);
}

/** The wave and stage the card stands at. */
export function cardPosition(card: ResumeCard): { wave: number; stage: number } {
  return { wave: card.position?.wave ?? 0, stage: card.position?.stage ?? 0 };
}

/**
 * The lanes a resume classifies: those the journal names for `(wave, stage)`, sorted. The denominator is
 * the journal, never the card: the card is derived, so including it in its own denominator would make a
 * card naming a lane nothing else knows about self-consistent, and `card-stale` could not fire. Phase 1
 * creates no lane branch, so the journal is the only source that names a lane of `(wave, stage)`.
 * @req FR-NODE-160 — a line is a line of the card's wave by the one wave-name rule every journal reader
 * uses (`sameWave`): `wave-01` is wave 1, as `lane-state.ts` already reads it. @req FR-NODE-363 AC-1 —
 * the git facts are collected for these lanes alone.
 */
export function classifiedLanes(view: WavesJournalView, wave: number, stage: number): string[] {
  const lanes = new Set<string>();
  for (const event of view.lines) {
    if (typeof event.lane !== "string") continue;
    if (!sameWave(event.wave, `wave-${wave}`)) continue;
    if (typeof event.stage === "number" && event.stage !== stage) continue;
    lanes.add(event.lane);
  }
  return [...lanes].sort();
}

function classifyLanes(
  view: WavesJournalView,
  card: ResumeCard,
  gitFacts: GitFacts,
  interrupted: InterruptedVerb | null
): LaneClass[] {
  const { wave, stage } = cardPosition(card);
  const prefixes = runRefPrefixes(view.runId);
  const unanswered = [...(gitFacts.unanswered ?? [])];

  return classifiedLanes(view, wave, stage).map((lane) => {
    const events = laneWaveEvents(view, wave, lane);
    // @req FR-NODE-107 — `D(k)` is a disposition whose `kind` is in the closed enum, not the mere
    // presence of a `lane_disposition` object. Classifying on presence let a mistyped kind read as
    // terminal, so a resumed session settled a lane on a value nothing recognised — and settling is
    // the direction that loses work. `readLaneDisposition` refuses an out-of-enum kind, and a refusal
    // is not a settlement. Nor is it a lane never dispatched: the journal says the lane left the run,
    // so dispatching it again repeats finished work. It classifies `divergent`, which halts the resume
    // on the disagreement (FR-NODE-213 AC-6).
    const read = readLaneDisposition(view.lines, { wave, stage, lane });
    const disposition = read.ok && read.disposition !== null;
    const branch = branchFor(gitFacts, lane, prefixes);
    // @req FR-NODE-160 — a landed worker may leave no lane branch, only a trailered commit on the
    // integration branch, so `ancestorOfIntegration` alone read a landed wave as never dispatched with
    // nothing blocking. Either witness is a landing.
    const witness = mergeWitnessOf(gitFacts.integrationCommits ?? [], view.runId, { wave, stage, lane });
    const integrated = events.some((event) => event.verb === "integrate-lane" && event.event === "result");
    const settled = witness !== undefined || integrated || !read.ok || disposition;
    const atBase = branch === null || settled ? null : unstartedAtBase(events, branch, gitFacts, { runId: view.runId, lane }, prefixes);
    const unstarted = atBase?.ok === true ? atBase.redispatch : null;
    const branchLanded = branch?.ancestorOfIntegration === true && atBase === null;
    const merged = branchLanded || witness !== undefined;
    const live = liveness(gitFacts, lane, prefixes, interrupted);

    // First match wins, in §4.6's order.
    if (live !== "dead") return { lane, wave, stage, klass: "lane-possibly-live" as LaneClassName, nextVerb: null, evidence: live };
    if (!read.ok) {
      return { lane, wave, stage, klass: "divergent" as LaneClassName, nextVerb: null, evidence: { reason: "unreadable-disposition", detail: read.detail } };
    }
    // @req FR-NODE-363 AC-4 — the two classes below rest on "not merged" or "not live", which an
    // unanswered git question cannot say.
    const unknown = unanswered.length > 0 ? { lane, wave, stage, klass: "divergent" as LaneClassName, nextVerb: null, evidence: { reason: "git-unanswered" as const, facts: unanswered } } : null;
    if (disposition && !merged) return unknown ?? { lane, wave, stage, klass: "lane-quarantined" as LaneClassName, nextVerb: null };
    if (merged && integrated) return { lane, wave, stage, klass: "lane-landed" as LaneClassName, nextVerb: null };
    if (merged && !integrated) {
      const landed: LaneEvidence = {
        reason: "landed-without-integrate-result",
        ...(branchLanded && branch ? { branch: branch.name } : {}),
        ...(witness ? { mergeWitness: witness.commit } : {})
      };
      return { lane, wave, stage, klass: "journal-behind-git" as LaneClassName, nextVerb: null, evidence: landed };
    }
    // @req FR-NODE-362 AC-3 — at its base and not proved unstarted: attribution unconfirmed, not landed.
    if (atBase !== null && !atBase.ok && branch !== null) {
      return { lane, wave, stage, klass: "divergent" as LaneClassName, nextVerb: null, evidence: { reason: "lane-attribution-unconfirmed", branch: branch.name, detail: atBase.detail } };
    }
    // @req FR-NODE-160 AC-4 — an un-landed wave's worker is dispatched again.
    if (unknown !== null) return unknown;
    return { lane, wave, stage, klass: "not-dispatched" as LaneClassName, nextVerb: "dispatch-lane" as VerbName, ...(unstarted ? { redispatch: unstarted } : {}) };
  });
}

/**
 * §4.6's card-disagreement predicate, projected into the card's own vocabulary: phase 1 projects
 * `open[].state` as the single value `executing`, so a lane the card holds open that the
 * classification does not name, or names as settled, is a disagreement.
 */
function cardDisagrees(card: ResumeCard, classification: LaneClass[]): boolean {
  const wave = card.position?.wave ?? 0;
  const stage = card.position?.stage ?? 0;
  const settled = new Set(classification.filter((entry) => entry.nextVerb === null).map((entry) => entry.lane));
  const known = new Set(classification.map((entry) => entry.lane));

  for (const entry of card.open ?? []) {
    const parts = laneKeyParts(entry.key);
    if (!parts || parts.wave !== wave || parts.stage !== stage) continue;
    if (!known.has(parts.lane) || settled.has(parts.lane)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// §4.7 — the four drift digests
// ---------------------------------------------------------------------------------------------

/**
 * The SDS of `wave` that no longer digests as recorded: the wave itself for a one-file wave, and each
 * file by path for a wave made of several, so a drift names the file that moved. @req FR-NODE-213 AC-2
 */
function driftedSdsFiles(wave: string, recorded: WaveSdsDigest, now: WaveSdsDigest | undefined): string[] {
  if (typeof recorded === "string") return now === recorded ? [] : [wave];
  const nowFiles: Readonly<Record<string, string>> = typeof now === "object" ? now : {};
  return Object.entries(recorded)
    .filter(([file, digest]) => nowFiles[file] !== digest)
    .map(([file]) => `${wave} (${file})`);
}

function computeDrift(view: WavesJournalView, card: ResumeCard, driftInputs: DriftInputs): DriftReport {
  const digests: DriftReport["digests"] = [];

  const recomputed = computeInvariantDigest(card.frozen);
  const lockMoved =
    driftInputs.lockDigests.design !== card.frozen?.design_lock || driftInputs.lockDigests.waves !== card.frozen?.waves_lock;
  const digestHolds = card.invariant_digest === recomputed && !lockMoved;
  // @req FR-NODE-113 AC-6 — 09 §9.5 step 3 joins digest 1 rather than adding a fifth: a route whose
  // probe or lock no longer digests as recorded is the same fact digest 1 already reports, namely that
  // the frozen block no longer describes this run, and it carries the same `run-invariant-drift` gate.
  // The digest over `frozen` cannot catch it on its own — `probe.json` and `route.lock.json` are files
  // OUTSIDE the card, and the card's own copy of their digests recomputes happily against itself.
  const route = card.frozen?.route;
  const routeDrift = route !== undefined && driftInputs.routeObserved !== undefined ? checkRouteDrift(route, driftInputs.routeObserved) : null;
  const invariantMatches = digestHolds && routeDrift === null;
  digests.push({
    index: 1,
    outcome: invariantMatches ? "match" : "drift",
    gate: invariantMatches ? null : "run-invariant-drift",
    detail: !digestHolds
      ? "invariant_digest disagrees with the lock the card names"
      : routeDrift !== null
        ? `frozen.route ${routeDrift.field} recorded ${routeDrift.recorded}, observed ${routeDrift.observed}`
        : "invariant_digest recomputes over the frozen block"
  });

  // Digest 2 compares each intent line's recorded `inputs_digest` against the inputs as they are now.
  // A difference re-runs the verb rather than gating the run: the result was derived from something
  // that no longer exists, which is a reason to redo, not a reason to halt.
  const movedIntents: string[] = [];
  for (const [key, events] of view.byVerb) {
    const fresh = driftInputs.freshIntentDigests[key];
    if (fresh === undefined) continue;
    const intent = events.find((event) => event.event === "intent");
    if (intent && typeof intent.inputs_digest === "string" && intent.inputs_digest !== fresh) movedIntents.push(key);
  }
  digests.push({
    index: 2,
    outcome: movedIntents.length > 0 ? "drift" : "match",
    gate: null,
    detail: movedIntents.length > 0 ? `inputs changed between intent and result: ${movedIntents.join(", ")}` : "every intent's inputs still digest the same"
  });

  // @req FR-NODE-150 AC-5, FR-NODE-213 AC-2 — digest 3 is the SDS of every wave not yet closed out.
  // `stale-not-wrong` keeps its declared slot with no 4.0.0 input producing it: the existing paths and
  // prior postmortems that used to produce it are no longer lane-plan inputs.
  const now = driftInputs.recomputedLaneInputDigests;
  const closedOut = new Set(now.closedOutWaves);
  const driftedWaves = Object.entries(driftInputs.recordedLaneInputs.sdsDigests)
    .filter(([wave]) => !closedOut.has(wave))
    .flatMap(([wave, recorded]) => driftedSdsFiles(wave, recorded, now.sdsDigests[wave]))
    // @req FR-NODE-150 AC-5, FR-NODE-216 AC-7 — and every planned wave's declaration entry.
    .concat(
      Object.entries(driftInputs.recordedLaneInputs.declarationDigests ?? {})
        .filter(([wave, recorded]) => now.declarationDigests?.[wave] !== recorded)
        .map(([wave]) => `${wave} (declaration entry)`)
    )
    .sort();
  // @req FR-NODE-366 AC-7
  const planProblems = [
    ...(driftedWaves.length > 0 ? [`the declared inputs of ${driftedWaves.join(", ")} no longer digest as the lanes lock recorded`] : []),
    ...(now.repointedRequirements ?? [])
  ];
  const planDrift = planProblems.length > 0;
  digests.push({
    index: 3,
    outcome: planDrift ? "drift" : "match",
    gate: planDrift ? "lane-plan-drift" : null,
    detail: planDrift
      ? planProblems.join("; ")
      : "every recorded SDS of a wave not yet closed out still digests the same"
  });

  // A lane is compared only when both sides name it, so an absent side — the 4.0.0 shape — compares
  // nothing and is a match rather than drift.
  const lockedHandoffs = driftInputs.lockDigests.handoff ?? {};
  const editedHandoffs = Object.entries(driftInputs.handoffProseDigests ?? {}).filter(
    ([lane, digest]) => lockedHandoffs[lane] !== undefined && lockedHandoffs[lane] !== digest
  );
  digests.push({
    index: 4,
    outcome: editedHandoffs.length > 0 ? "drift" : "match",
    gate: null,
    detail:
      editedHandoffs.length > 0
        ? `handoff prose edited after verification: ${editedHandoffs.map(([lane]) => lane).join(", ")}`
        : "every handoff still matches its lock"
  });

  return { digests };
}

// ---------------------------------------------------------------------------------------------
// FR-NODE-213 AC-6 — a run written in the R-PLAN and handoff era
// ---------------------------------------------------------------------------------------------

function includes(values: readonly string[], value: unknown): boolean {
  return typeof value === "string" && values.includes(value);
}

/**
 * What marks a run as written before 4.0.0 in a vocabulary 4.0.0 removed: a retired lane disposition
 * or verb on a line below 2.0.0, and a card whose next verb, precondition or frozen rung left with the
 * plan rung and the handoff documents. Empty for a run 4.0.0 can resume — including a 1.x run that
 * never used that vocabulary. The resume path refuses a run this names, and names the reasons.
 * @req FR-NODE-213 AC-6
 */
export function retiredRunMarkers(view: WavesJournalView, card: ResumeCard): string[] {
  const markers: string[] = [];
  for (const event of view.lines) {
    if (!writtenBefore400(event)) continue;
    const kind = (event.lane_disposition as { kind?: unknown } | undefined)?.kind;
    if (includes(LANE_DISPOSITION_KINDS_RETIRED_IN_4_0_0, kind)) markers.push(`journal line ${event.journalLine}: lane_disposition.kind ${String(kind)}`);
    if (includes(VERBS_RETIRED_IN_4_0_0, event.verb)) markers.push(`journal line ${event.journalLine}: verb ${String(event.verb)}`);
  }
  const verb: unknown = card.next_action?.verb;
  if (includes(VERBS_RETIRED_IN_4_0_0, verb)) markers.push(`card next_action.verb ${String(verb)}`);
  for (const precondition of card.next_action?.preconditions ?? []) {
    if (includes(CARD_PRECONDITIONS_RETIRED_IN_4_0_0, precondition)) markers.push(`card precondition ${precondition}`);
  }
  const rung: unknown = card.frozen?.route?.rung;
  if (rung === "R-PLAN") markers.push("card frozen.route.rung R-PLAN");
  return markers;
}

// ---------------------------------------------------------------------------------------------

/**
 * The lane classes behind each blocking reconciliation outcome. Deciding the outcome and naming the
 * lanes that caused it read this one table, so a refusal cannot list a lane its gate did not come
 * from. @req FR-NODE-299
 */
const RECONCILIATION_GATE_CLASSES: Readonly<Record<"interrupted-external-action" | "ledger-reconciliation-divergent", readonly LaneClassName[]>> = {
  "interrupted-external-action": ["lane-possibly-live"],
  "ledger-reconciliation-divergent": ["journal-behind-git", "divergent"]
};

/** The lanes whose class raises `gate`, in classification order. */
export function reconciliationLanes(
  gate: "interrupted-external-action" | "ledger-reconciliation-divergent",
  classification: readonly LaneClass[]
): LaneClass[] {
  return classification.filter((entry) => RECONCILIATION_GATE_CLASSES[gate].includes(entry.klass));
}

export function computeResumeState(
  view: WavesJournalView,
  card: ResumeCard,
  gitFacts: GitFacts,
  driftInputs: DriftInputs
): ResumeState {
  const interrupted = firstInterruptedVerb(view);
  const interruptedVerb = interrupted ? (interrupted.event.verb as string) : null;
  const classification = classifyLanes(view, card, gitFacts, interrupted);
  const drift = computeDrift(view, card, driftInputs);

  const possiblyLive = reconciliationLanes("interrupted-external-action", classification).length > 0;
  const divergent = reconciliationLanes("ledger-reconciliation-divergent", classification).length > 0;
  const reconciliation: ReconciliationOutcome = possiblyLive
    ? "interrupted-external-action"
    : divergent
      ? "ledger-reconciliation-divergent"
      : cardDisagrees(card, classification)
        ? "card-stale"
        : "consistent";

  // The lowest-ranked lane's own next verb, tie-broken by ascending lane id (`classification` is
  // already sorted). An interrupted verb wins over it: the run is mid-verb, not mid-selection.
  const nextLane = classification.find((entry) => entry.nextVerb !== null) ?? null;
  const verb: VerbName | null = interruptedVerb !== null ? (interruptedVerb as VerbName) : (nextLane?.nextVerb ?? null);
  const args: NextAction["args"] = interrupted
    ? {
        ...(typeof interrupted.event.wave === "string" ? { wave: Number.parseInt(interrupted.event.wave.replace("wave-", ""), 10) } : {}),
        ...(typeof interrupted.event.stage === "number" ? { stage: interrupted.event.stage } : {}),
        ...(typeof interrupted.event.lane === "string" ? { lane: interrupted.event.lane } : {})
      }
    : nextLane
      ? { wave: nextLane.wave, stage: nextLane.stage, lane: nextLane.lane, ...nextLane.redispatch }
      : {};

  const driftGate = drift.digests.find((entry) => entry.gate !== null)?.gate ?? null;
  const reconciliationGate: ResumeBlockingGate | null =
    reconciliation === "interrupted-external-action" || reconciliation === "ledger-reconciliation-divergent" ? reconciliation : null;

  return {
    classification,
    nextAction: {
      verb,
      args,
      recoveryClass: verb === null ? null : recoveryClassOf(verb),
      interrupted: interrupted !== null,
      reconciliation
    },
    // A drift gate outranks a reconciliation gate: a run whose frozen block no longer recomputes must
    // not proceed on a classification computed from it.
    drift,
    blocking: driftGate ?? reconciliationGate
  };
}
