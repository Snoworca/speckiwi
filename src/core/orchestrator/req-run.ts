// @req FR-NODE-352 AC-5 — a run judged `req` keeps the run lock and the journal and writes no resume
// card: kiwi-pm keeps its own resume state. So the journal alone has to say where such a run stands.

import type { WavesEvent } from "./journal-schema.js";
import type { WavesJournalView } from "./waves-journal.js";
import { isRunAborted } from "./waves-validate.js";

export interface ReqRunResume {
  tier: "req";
  complete: boolean;
  next_action:
    | { verb: "dispatch-route"; args: { req_ids?: unknown; pipeline_run_id?: unknown; resume: boolean } }
    | { verb: "escalate-route"; args: Record<string, never> }
    | null;
}

const isResult = (line: WavesEvent, verb: string): boolean => line.verb === verb && line.event === "result";

/**
 * Where a run judged `req` stands; null for any other run, which still needs its card.
 *
 * Only the lines after the latest `freeze-route` result count: a run that froze again, or escalated, is
 * read from where it was last judged, and a result from an earlier judgement never closes the current
 * one. The latest `dispatch-route` line decides — an open intent is continued, a result closes the run
 * only when it reports the delegation complete, and any other result is the escalation the req tier
 * owes a failed child.
 */
export function reqRunResume(view: WavesJournalView): ReqRunResume | null {
  // An aborted run is over: answering it with a next action would restart what the user stopped.
  if (isRunAborted(view)) return null;
  const frozenAt = view.lines.map((line) => isResult(line, "freeze-route")).lastIndexOf(true);
  if (frozenAt < 0 || view.lines[frozenAt]?.tier !== "req") return null;
  const since = view.lines.slice(frozenAt + 1);
  if (since.some((line) => line.verb === "escalate-route")) return null;
  const dispatch = [...since].reverse().find((line) => line.verb === "dispatch-route");
  if (dispatch === undefined) return { tier: "req", complete: false, next_action: { verb: "dispatch-route", args: { resume: false } } };
  if (dispatch.event !== "result") {
    return { tier: "req", complete: false, next_action: { verb: "dispatch-route", args: { req_ids: dispatch.req_ids, pipeline_run_id: dispatch.pipeline_run_id, resume: true } } };
  }
  if (dispatch.status === "complete" && dispatch.outcome === "delegated-complete") return { tier: "req", complete: true, next_action: null };
  return { tier: "req", complete: false, next_action: { verb: "escalate-route", args: {} } };
}
