import { describe, expect, it } from "vitest";
import { computeResumeState, type GitFacts } from "../../../src/core/orchestrator/resume.js";
import { parseWavesJournal } from "../../../src/core/orchestrator/waves-journal.js";
import { emptyDriftInputs, emptyGitFacts, minimalCard } from "./resume-fixtures.js";
import { intent, journalRoot, result, waveVerify, type Json } from "./waves-fixtures.js";

// @req FR-NODE-362 — a lane pinned at dispatch is told apart from unrelated worktrees on resume, and a
// lane at its base that nothing proves unstarted stops instead of being read as landed.
//
// OG (2026-12-18, #88): a shared repository held 38 worktrees of other work at other commits; a lane
// dispatched minutes earlier, its branch, worktree and integration branch all at the base, was refused
// with journal-behind-git / landed-without-integrate-result.

type Tree = GitFacts["worktrees"][number];

const V14 = { schema_version: "1.4.0", engine: "kiwi-orchestrator", writer: "speckiwi-orchestrate/2.4.1" } as const;
const BASE = "e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3";
const OTHER = "7bd41f0aa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
const BRANCH = "kiwi/orch/run-a/w1s1/lane-1";
const COMMON = "C:/repo/.git";
const GIT_DIR = "C:/repo/.git/worktrees/lane-1";
const TREE = "C:/w/lane-1";
const TOKEN = "3b1f0c3e-7d4a-4c8e-9f21-6a5d2b7e9c10";
const IDENTITY = { worktree: "C:\\w\\lane-1", git_dir: "C:\\repo\\.git\\worktrees\\lane-1", common_dir: "C:\\repo\\.git", token: TOKEN };
const PIN = { run_id: "run-a", wave: 1, stage: 1, lane: "lane-1", token: TOKEN };

const UNRELATED: Tree[] = [
  { path: "/repo", branch: "main", locked: false, primary: true, head: OTHER },
  { path: "C:/w/other-feature", branch: "feature/i18n", locked: false, clean: false, head: OTHER, gitDir: "C:/repo/.git/worktrees/other-feature" },
  { path: "C:/w/detached", branch: null, locked: false, clean: true, head: OTHER, gitDir: "C:/repo/.git/worktrees/detached" }
];

async function view(lines: Json[]) {
  return parseWavesJournal(await journalRoot(lines), { runId: "run-a", engine: "kiwi-orchestrator" });
}

function dispatched(identity: Record<string, unknown> | null): Json[] {
  return [
    waveVerify(V14),
    intent("dispatch-lane", { stage: 1, lane: "lane-1" }),
    result("dispatch-lane", { stage: 1, lane: "lane-1", isolation: { profile: "worktree-parallel", base_sha: BASE, ...(identity === null ? {} : { lane_identity: identity }) } })
  ];
}

/** Overrides where `undefined` means "leave the field out", as git facts leave out what they do not know. */
type Overrides<T> = { [K in keyof T]?: T[K] | undefined };

function defined<T extends object>(value: Overrides<T>): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

function laneTree(overrides: Overrides<Tree> = {}): Tree {
  return defined<Tree>({ path: TREE, branch: BRANCH, locked: false, clean: true, head: BASE, gitDir: GIT_DIR, pin: PIN, ...overrides });
}

function facts(trees: Tree[], overrides: Overrides<GitFacts> = {}): GitFacts {
  return emptyGitFacts(
    defined<Partial<GitFacts>>({
      branches: [{ name: BRANCH, sha: BASE, ancestorOfIntegration: true }],
      worktrees: trees,
      resolvedShas: { [BASE]: BASE },
      laneWorkPastBase: { [BASE]: {} },
      commonDir: COMMON,
      ...overrides
    })
  );
}

async function lane(lines: Json[], gitFacts: GitFacts) {
  const state = computeResumeState(await view(lines), minimalCard(), gitFacts, emptyDriftInputs());
  return { state, entry: state.classification.find((item) => item.lane === "lane-1") };
}

describe("FR-NODE-362 AC-2 — a proved pin leaves unrelated worktrees out of the unstarted check", () => {
  // @req FR-NODE-362 AC-2
  it("dispatches the pinned lane again while other worktrees sit on other branches and detached at other commits", async () => {
    const { state, entry } = await lane(dispatched(IDENTITY), facts([laneTree(), ...UNRELATED]));
    expect(entry?.klass).toBe("not-dispatched");
    expect(state.blocking).toBeNull();
    expect(state.nextAction.verb).toBe("dispatch-lane");
    expect(state.nextAction.args).toEqual({ wave: 1, stage: 1, lane: "lane-1", base_sha: BASE, branch: BRANCH, worktree: TREE });
  });

  // @req FR-NODE-362 AC-2 — git lists `C:/w/x`; the record may spell the drive and folders in another case.
  it("matches the pinned paths whatever their case on a drive path", async () => {
    const { entry } = await lane(dispatched(IDENTITY), facts([laneTree({ path: "c:/W/Lane-1", gitDir: "c:/REPO/.git/worktrees/LANE-1" }), ...UNRELATED], { commonDir: "c:/Repo/.GIT" }));
    expect(entry?.klass).toBe("not-dispatched");
  });

  // @req FR-NODE-362 AC-2 — the same unrelated worktrees without a pin keep FR-NODE-323's reading.
  it("the same repository without a recorded identity stops as unattributed-worktree", async () => {
    const { state, entry } = await lane(dispatched(null), facts([laneTree({ pin: undefined }), ...UNRELATED]));
    expect(entry?.klass).toBe("divergent");
    expect(entry?.evidence).toEqual({ reason: "lane-attribution-unconfirmed", branch: BRANCH, detail: "unattributed-worktree" });
    expect(state.blocking).toBe("ledger-reconciliation-divergent");
  });

  // @req FR-NODE-362 AC-2 — a worktree carrying a pin of this lane is no unrelated worktree.
  it("a second worktree carrying this lane's pin is not left out", async () => {
    const copy: Tree = { path: "C:/w/copy", branch: null, locked: false, clean: true, head: OTHER, gitDir: "C:/repo/.git/worktrees/copy", pin: PIN };
    const { entry } = await lane(dispatched(IDENTITY), facts([laneTree(), copy]));
    expect(entry?.klass).toBe("divergent");
    expect(entry?.evidence).toMatchObject({ reason: "lane-attribution-unconfirmed", detail: "unattributed-worktree" });
  });
});

describe("FR-NODE-362 AC-3 — a lane at its base that is not proved unstarted stops, never reads as landed", () => {
  const refused: Array<[string, Json[], GitFacts, string]> = [
    ["the identity lacks its token", dispatched({ ...IDENTITY, token: undefined }), facts([laneTree()]), "identity-incomplete"],
    ["the identity's git directory is not a string", dispatched({ ...IDENTITY, git_dir: 7 }), facts([laneTree()]), "identity-incomplete"],
    ["the repository is another one", dispatched(IDENTITY), facts([laneTree()], { commonDir: "D:/elsewhere/.git" }), "other-repository"],
    ["the repository's common directory is unknown", dispatched(IDENTITY), facts([laneTree()], { commonDir: undefined }), "other-repository"],
    ["no worktree is at the pinned path", dispatched(IDENTITY), facts([...UNRELATED]), "worktree-missing"],
    ["the worktree at the path has another git directory", dispatched(IDENTITY), facts([laneTree({ gitDir: "C:/repo/.git/worktrees/lane-12" })]), "worktree-recreated"],
    ["the worktree at the path carries no pin", dispatched(IDENTITY), facts([laneTree({ pin: undefined })]), "worktree-recreated"],
    ["the worktree at the path carries another token", dispatched(IDENTITY), facts([laneTree({ pin: { ...PIN, token: "other" } })]), "worktree-recreated"],
    ["the worktree is detached at the base", dispatched(IDENTITY), facts([laneTree({ branch: null })]), "worktree-moved"],
    ["the worktree is detached with a new commit", dispatched(IDENTITY), facts([laneTree({ branch: null, head: OTHER })]), "worktree-moved"],
    ["the worktree moved to another branch", dispatched(IDENTITY), facts([laneTree({ branch: "wip" })]), "worktree-moved"],
    ["the worktree holds an uncommitted change", dispatched(IDENTITY), facts([laneTree({ clean: false })]), "uncommitted-change"],
    ["the worktree has no known status", dispatched(IDENTITY), facts([laneTree({ clean: undefined })]), "uncommitted-change"],
    ["an unpinned lane worktree holds an uncommitted change", dispatched(null), facts([laneTree({ pin: undefined, clean: false })]), "uncommitted-change"],
    ["a commit of the lane after the base is on another ref or worktree HEAD", dispatched(IDENTITY), facts([laneTree()], { laneWorkPastBase: { [BASE]: { "lane-1": [OTHER] } } }), "lane-work-elsewhere"],
    ["the lane's commits after the base could not be listed", dispatched(IDENTITY), facts([laneTree()], { laneWorkPastBase: undefined }), "lane-work-elsewhere"],
    ["an unpinned lane has a commit after the base elsewhere", dispatched(null), facts([laneTree({ pin: undefined })], { laneWorkPastBase: { [BASE]: { "lane-1": [OTHER] } } }), "lane-work-elsewhere"]
  ];

  // @req FR-NODE-362 AC-3
  it.each(refused)("%s: divergent lane-attribution-unconfirmed", async (_name, lines, gitFacts, detail) => {
    const { state, entry } = await lane(lines, gitFacts);
    expect(entry?.klass).toBe("divergent");
    expect(entry?.nextVerb).toBeNull();
    expect(entry?.evidence).toEqual({ reason: "lane-attribution-unconfirmed", branch: BRANCH, detail });
    expect(state.blocking).toBe("ledger-reconciliation-divergent");
  });

  // @req FR-NODE-362 AC-3 — another lane's commits are that lane's evidence, not this one's.
  it("a commit of another lane after the base leaves the pinned lane unstarted", async () => {
    const { entry } = await lane(dispatched(IDENTITY), facts([laneTree()], { laneWorkPastBase: { [BASE]: { "lane-2": [OTHER] } } }));
    expect(entry?.klass).toBe("not-dispatched");
  });

  // @req FR-NODE-362 AC-3
  it("a locked pinned worktree stays lane-possibly-live", async () => {
    const { state, entry } = await lane(dispatched(IDENTITY), facts([laneTree({ locked: true })]));
    expect(entry?.klass).toBe("lane-possibly-live");
    expect(state.blocking).toBe("interrupted-external-action");
  });

  // @req FR-NODE-362 AC-3
  it("a merge witness keeps a pinned lane at its base journal-behind-git", async () => {
    const gitFacts = facts([laneTree()], {
      integrationCommits: [{ commit: OTHER, trailers: { "Orch-Run": "run-a", "Orch-Wave": "1", "Orch-Stage": "1", "Orch-Lane": "lane-1" } }]
    });
    expect((await lane(dispatched(IDENTITY), gitFacts)).entry?.klass).toBe("journal-behind-git");
  });

  // @req FR-NODE-362 AC-3
  it("an integrated pinned lane at its base stays lane-landed", async () => {
    const lines = [...dispatched(IDENTITY), intent("integrate-lane", { stage: 1, lane: "lane-1" }), result("integrate-lane", { stage: 1, lane: "lane-1" })];
    expect((await lane(lines, facts([laneTree()]))).entry?.klass).toBe("lane-landed");
  });

  // @req FR-NODE-362 AC-3 — a tip past the base is not this rule's case.
  it("a pinned lane whose tip moved past the base is classified as before", async () => {
    const gitFacts = facts([laneTree({ head: OTHER })], { branches: [{ name: BRANCH, sha: OTHER, ancestorOfIntegration: true }], resolvedShas: { [BASE]: BASE } });
    expect((await lane(dispatched(IDENTITY), gitFacts)).entry?.klass).toBe("journal-behind-git");
  });
});
