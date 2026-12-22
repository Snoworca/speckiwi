// @req FR-NODE-366 — which requirement an ID named when a work graph was written. An ID collision
// repair leaves the old ID valid but naming the other requirement, so the ID alone cannot say that a
// reference went stale. Pure: the graph's record and the SRS records arrive as values.
import { createHash } from "node:crypto";
import type { RequirementRecord } from "../types.js";

export interface RequirementIdentity {
  readonly title: string;
  /** sha256 of the requirement statement with its white space collapsed, lowercase hex. */
  readonly statement: string;
}

/** By requirement ID, as `requirement_identities` of a work graph holds them. */
export type RequirementIdentities = Readonly<Record<string, RequirementIdentity>>;

export type IdentityRecord = Pick<RequirementRecord, "id"> & Partial<Pick<RequirementRecord, "title" | "requirement" | "filePath" | "headingLine">>;

/** The way back for a run whose graph names a repointed ID, after the ID it should name exists. */
export const RELINK_STEPS =
  "name the meant requirement in the work graph (nodes, scope and requirement_identities) and in the SDS files of its nodes, append a redecompose journal line with the graph's new digest (orchestrate journal append), then run orchestrate wave check, schedule waves and card write";

/** What an ID names now, against what the graph recorded for it. */
export type RequirementNaming =
  | { readonly state: "same" | "missing" }
  | { readonly state: "duplicated"; readonly places: readonly string[] }
  | { readonly state: "unrecorded"; readonly entry: RequirementIdentity }
  /** `nowNamed`: the IDs whose requirement is the recorded one. */
  | { readonly state: "changed"; readonly recorded: RequirementIdentity; readonly current: RequirementIdentity; readonly nowNamed: readonly string[] };

function collapsed(text: string | undefined): string {
  return (text ?? "").replace(/\s+/gu, " ").trim();
}

/** @req FR-NODE-366 AC-2 */
export function requirementIdentityOf(record: IdentityRecord): RequirementIdentity {
  return { title: collapsed(record.title), statement: createHash("sha256").update(collapsed(record.requirement)).digest("hex") };
}

/**
 * Judges one ID. It counts as repointed only when the title and the statement both differ, so an
 * amendment of either during a run is no finding. Without `identities` only a duplicate is judged.
 * @req FR-NODE-366 AC-3 AC-4 AC-5
 */
export function requirementNaming(id: string, identities: RequirementIdentities | undefined, records: readonly IdentityRecord[]): RequirementNaming {
  const holders = records.filter((record) => record.id === id);
  const [holder] = holders;
  if (holder === undefined) return { state: "missing" };
  if (holders.length > 1) return { state: "duplicated", places: holders.map((record) => `${record.filePath}:${record.headingLine}`) };
  if (identities === undefined) return { state: "same" };
  const current = requirementIdentityOf(holder);
  const recorded = Object.hasOwn(identities, id) ? identities[id] : undefined;
  if (recorded === undefined) return { state: "unrecorded", entry: current };
  if (recorded.title === current.title || recorded.statement === current.statement) return { state: "same" };
  const nowNamed = records.filter((record) => {
    const identity = requirementIdentityOf(record);
    return identity.title === recorded.title && identity.statement === recorded.statement;
  });
  return { state: "changed", recorded, current, nowNamed: nowNamed.map((record) => record.id) };
}
