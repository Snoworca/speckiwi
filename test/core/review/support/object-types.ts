import type { ObjectTypes } from "../../../../src/core/review/review-round.js";

/** A fake `objectTypes` that knows `trees` as trees and `commits` as commits, and everything else as missing. */
export function objectTypesFrom(trees: readonly string[], commits: readonly string[] = []): (shas: readonly string[]) => Promise<ObjectTypes> {
  return async (shas) => ({ answered: true, types: Object.fromEntries(shas.map((sha) => [sha, trees.includes(sha) ? "tree" : commits.includes(sha) ? "commit" : "missing"])) });
}
