// @req FR-NODE-140 — the executable `kiwi/waves.jsonl` reader: run-scoped, engine-filtered, and
// spanning schema versions 1.0.0 through 1.4.0.
//
// Written fresh against the shipped mainline contract `skills/claude/_shared/kiwi/waves-event.md`
// v1.3.0 plus 05 §4.2's v1.4.0 additions, carrying only the transition table from the deferred
// multiroot branch (06 audit ruling A2). Line parsing comes from the existing workflow JSONL reader
// rather than a second implementation.
import { parseWorkflowJsonl, type WorkflowJsonlParseResult } from "../workflow/jsonl.js";
import type { Diagnostic, ProjectRoot } from "../types.js";
import {
  DEFAULT_ENGINE,
  EVENT_STATUSES,
  NODE_COMPLETE_ACTION_VERB,
  REDECOMPOSE_PHASE,
  WAVES_SCHEMA_VERSIONS,
  graphReferenceOf,
  waveNumber,
  type Engine,
  type GraphReference,
  type WavesEvent
} from "./journal-schema.js";

/** The journal's repo-relative path (waves-event.md §1's run-root pin resolves the root, not this). */
export const WAVES_JOURNAL_PATH = "kiwi/waves.jsonl";

export interface ParseWavesJournalOptions {
  runId: string;
  engine: Engine;
  /** Overridable so a caller can read a journal that is not at the canonical path. */
  relativePath?: string;
}

export interface WavesJournalView {
  runId: string;
  engine: Engine;
  lines: WavesEvent[];
  /** Keyed `verb|wave|stage|lane`, so two lines differing only in lane or stage never collide. */
  byVerb: Map<string, WavesEvent[]>;
  /** `wave-{n}` only: `wave="all"` run-scope events are excluded (waves-event.md §3, §4). */
  latestPerWave: Map<number, WavesEvent>;
  schemaVersions: string[];
  diagnostics: Diagnostic[];
}

/** The engine a line was produced by. An absent field means `kiwi-wave-master` (05 §4.2). */
export function engineOf(event: WavesEvent): Engine {
  return event.engine === "kiwi-orchestrator" ? "kiwi-orchestrator" : DEFAULT_ENGINE;
}

/**
 * A verification-round record: a line reporting where a verify loop has got to, not what the run is.
 *
 * The discriminator is `round` and not `status`, because a round record cannot be written
 * status-free — `status` is the one required field the validator enforces, so a line carrying a
 * `verification` object is refused without it. Nor can it be shape: the contract's own §5 emit
 * example writes the per-round wave-verify line with `status: "in_progress"`, a full `verification`
 * object and `phase: "wave-verify"`, which is field-for-field a loop-P round record. The line has to
 * say what it is. @req FR-NODE-168
 */
export function isRoundRecord(event: WavesEvent): boolean {
  return typeof event.round === "number";
}

/**
 * A line that records a work-graph event rather than a wave's state: a redecomposition or a node's
 * completion action. Neither may become a wave's latest status, whatever `status` it carries.
 * @req FR-NODE-250 AC-2, AC-4
 */
function recordsGraphEvent(event: WavesEvent): boolean {
  return event.phase === REDECOMPOSE_PHASE || event.verb === NODE_COMPLETE_ACTION_VERB;
}

/**
 * A line that asserts its wave's state: it carries a status of the closed set and is neither a round
 * record nor a work-graph event. The one predicate `latestPerWave` and the work-graph state read.
 * @req FR-NODE-159, FR-NODE-168, FR-NODE-249 AC-2
 */
export function isWaveStateLine(event: WavesEvent): boolean {
  const assertsStatus = typeof event.status === "string" && (EVENT_STATUSES as readonly string[]).includes(event.status);
  return assertsStatus && !isRoundRecord(event) && !recordsGraphEvent(event);
}

/**
 * The index of the run's first graph line: its first non-`redecompose` line that carries a `graph`, or -1.
 * It is the run's first line unless the host journaled lines (kiwi-orchestrator's intake decisions) before
 * the graph existed. @req FR-NODE-250 AC-1
 */
export function firstGraphLineIndex(view: WavesJournalView): number {
  return view.lines.findIndex((event) => event.graph !== undefined && event.phase !== REDECOMPOSE_PHASE);
}

/**
 * The run's current work-graph reference: the `graph` of its latest `redecompose` line, or of its first
 * graph line when it has none; `null` when that line carries no well-formed reference. @req FR-NODE-250 AC-2
 */
export function latestGraphReference(view: WavesJournalView): GraphReference | null {
  const redecomposed = view.lines.filter((event) => event.phase === REDECOMPOSE_PHASE);
  const source = redecomposed[redecomposed.length - 1] ?? view.lines[firstGraphLineIndex(view)];
  return source === undefined ? null : graphReferenceOf(source.graph);
}

/**
 * The `byVerb` index key. Absent components collapse to an empty segment rather than being dropped.
 * The wave segment is the wave as `waveNumber` reads it (`wave-01` keys as `wave-1`, the one rule every
 * journal reader follows), so an intent and its result pair up however each spells the wave; a name
 * `waveNumber` does not read (`all`) is kept as written. @req FR-NODE-150 AC-2
 */
export function verbKey(event: WavesEvent): string {
  const stage = typeof event.stage === "number" ? String(event.stage) : "";
  const number = waveNumber(event.wave);
  const wave = number === null ? (event.wave ?? "") : `wave-${number}`;
  return [event.verb ?? "", wave, stage, event.lane ?? ""].join("|");
}

/**
 * The run ids the journal holds under `engine`, the run with the most recently written line first.
 * What `resume` and `wave status` choose from when no `--run-id` is given. @req FR-NODE-217 AC-1
 */
export async function listJournalRunIds(root: ProjectRoot, options: Omit<ParseWavesJournalOptions, "runId">): Promise<string[]> {
  const parsed = await parseWorkflowJsonl(root, options.relativePath ?? WAVES_JOURNAL_PATH, {
    eventKeying: "none",
    supportedSchemaVersions: [...WAVES_SCHEMA_VERSIONS]
  });
  const lastLine = new Map<string, number>();
  for (const entry of parsed.entries) {
    const event = entry.event as WavesEvent;
    if (typeof event.run_id !== "string" || engineOf(event) !== options.engine) continue;
    lastLine.set(event.run_id, entry.line);
  }
  return [...lastLine.entries()].sort((left, right) => right[1] - left[1]).map(([runId]) => runId);
}

/** The journal's lines, before they are told apart by run and engine. */
function readJournalLines(root: ProjectRoot, relativePath: string): Promise<WorkflowJsonlParseResult> {
  return parseWorkflowJsonl(root, relativePath, {
    // @req FR-NODE-125 — append-only keying: many lines per run is the contract here, so a duplicate
    // `${skill}|${run_id}` key is not a defect and a CORRECTION chain is not resolved.
    eventKeying: "none",
    supportedSchemaVersions: [...WAVES_SCHEMA_VERSIONS]
  });
}

export async function parseWavesJournal(root: ProjectRoot, options: ParseWavesJournalOptions): Promise<WavesJournalView> {
  return runView(await readJournalLines(root, options.relativePath ?? WAVES_JOURNAL_PATH), options);
}

/** Every run of the journal under either engine, from one read of the file. @req FR-NODE-366 AC-8 */
export async function parseAllWavesJournalRuns(root: ProjectRoot): Promise<WavesJournalView[]> {
  const parsed = await readJournalLines(root, WAVES_JOURNAL_PATH);
  const runs = new Map<string, Pick<ParseWavesJournalOptions, "runId" | "engine"> & { entries: WorkflowJsonlParseResult["entries"] }>();
  for (const entry of parsed.entries) {
    const event = entry.event as WavesEvent | null;
    if (typeof event?.run_id !== "string") continue;
    const engine = engineOf(event);
    const key = `${engine} ${event.run_id}`;
    const run = runs.get(key) ?? { runId: event.run_id, engine, entries: [] };
    run.entries.push(entry);
    runs.set(key, run);
  }
  return [...runs.values()].map((run) => runView({ ...parsed, entries: run.entries }, run));
}

function runView(parsed: WorkflowJsonlParseResult, options: Pick<ParseWavesJournalOptions, "runId" | "engine">): WavesJournalView {

  const lines: WavesEvent[] = [];
  const includedLineNumbers = new Set<number>();
  for (const entry of parsed.entries) {
    const event: WavesEvent = { ...(entry.event as Record<string, unknown>), journalLine: entry.line };
    if (event.run_id !== options.runId) continue;
    if (engineOf(event) !== options.engine) continue;
    lines.push(event);
    includedLineNumbers.add(entry.line);
  }

  const byVerb = new Map<string, WavesEvent[]>();
  const latestPerWave = new Map<number, WavesEvent>();
  const schemaVersions: string[] = [];
  for (const event of lines) {
    // @req FR-NODE-168 AC-7 — the program-counter index takes program-counter events only. A round
    // record names a real verb (`final-verify`, `post-merge-verify`, …) and carries no `stage` and
    // no `lane`, so `verbKey` puts it in that verb's own bucket; written as a `result`, it then
    // became the bucket's last line and `firstInterruptedVerb` read an unmatched `intent` as
    // finished. A resumed run would have skipped the verb it was interrupted in the middle of.
    if (typeof event.verb === "string" && event.verb.length > 0 && !isRoundRecord(event)) {
      const key = verbKey(event);
      const bucket = byVerb.get(key);
      if (bucket) bucket.push(event);
      else byVerb.set(key, [event]);
    }

    // @req FR-NODE-159 — a program-counter line records that a verb ran; it asserts nothing about the
    // wave's state, so it must not become the wave's latest status. Letting it corrupts the run in
    // both directions, measured: a statusless verb line removed its wave from the map entirely, so a
    // resumed run skipped an unfinished wave and went to final verification; stamping the line
    // `in_progress` instead reopened a wave that had completed. The discriminator is `event`, which
    // only v1.4.0 program-counter lines carry — `kiwi-wave-master` writes none, so every line either
    // engine has already recorded reads exactly as it did before.
    const wave = waveNumber(event.wave);
    // @req FR-NODE-159 - a line becomes the wave's latest status only if it ASSERTS one. The first
    // repair keyed on `event` and was wrong: a compliant wave completion may itself be a verb result
    // line - FR-NODE-152 requires a verdict-bearing line to carry an external proof, and the write
    // discipline writes a result line per verb - so excluding `event` skipped the completion itself
    // and the wave fell back to its previous status. Measured. `status` is the property that matters
    // and the one waves-event.md 2.3 names as the only positive completion signal.
    // @req FR-NODE-168 — and a round record is excluded even when it does assert one. That footing
    // used to be free: a round record asserted no status, so `assertsStatus` covered it. It cannot
    // be written status-free any more, so the exclusion is now explicit.
    if (wave !== null && isWaveStateLine(event)) latestPerWave.set(wave, event);

    const version = typeof event.schema_version === "string" ? event.schema_version : "";
    if (version.length > 0 && !schemaVersions.includes(version)) schemaVersions.push(version);
  }

  // A line-scoped diagnostic belongs to the run whose line raised it. A line that did not parse
  // carries no `run_id` to attribute it by, and a file-scoped diagnostic (a missing trailing LF) has
  // no line at all; both are reported to every reader rather than being silently dropped.
  const unattributable = new Set(parsed.invalidLines.map((invalid) => invalid.line));
  const diagnostics = parsed.diagnostics.filter(
    (item) => typeof item.line !== "number" || includedLineNumbers.has(item.line) || unattributable.has(item.line)
  );

  return {
    runId: options.runId,
    engine: options.engine,
    lines,
    byVerb,
    latestPerWave,
    schemaVersions: schemaVersions.sort(),
    diagnostics
  };
}
