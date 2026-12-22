// Which requirements a stage plan must refuse: the readiness `schedule waves` judges by ID. Pure.
import type { RequirementRecord } from "../types.js";
import { requirementNaming, type RequirementIdentities } from "./requirement-identity.js";
import type { WaveDeclarationEntry } from "./wave-declaration.js";

/**
 * The planned entries' requirements that are not ready: absent from the SRS, `draft` or `deprecated`,
 * or `discarded`, held by two blocks, or no longer what the graph recorded. @req FR-NODE-216 AC-10, FR-NODE-366 AC-6
 */
export function requirementsNotReady(records: readonly RequirementRecord[], entries: readonly WaveDeclarationEntry[], identities: RequirementIdentities | undefined): Array<Record<string, string>> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const notReady: Array<Record<string, string>> = [];
  for (const entry of entries) {
    for (const requirement of entry.requirements) {
      const record = byId.get(requirement);
      const naming = requirementNaming(requirement, identities, records).state;
      const reason =
        naming === "duplicated"
          ? "duplicated"
          : naming === "changed"
            ? "identity-changed"
            : record === undefined
              ? "missing"
              : record.status === "discarded"
                ? "status-discarded"
                : record.stability === "draft" || record.stability === "deprecated"
                  ? `stability-${record.stability}`
                  : null;
      if (reason !== null) notReady.push({ wave: entry.wave, requirement, reason });
    }
  }
  return notReady;
}
