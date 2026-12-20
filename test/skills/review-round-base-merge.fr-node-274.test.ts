import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// FR-NODE-274 AC-10 — kiwi-review-fix-loop records each round's head_sha beside its tree_sha, and §12
// tells the lead what to do when check_review_round reports a base merge between two rounds. The
// sentences are held word for word in every tree and in the mirror.

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(REPO_ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const CLAUDE = "skills/claude/kiwi-review-fix-loop/SKILL.md";
const COPIES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"].map((root) => `${root}/kiwi-review-fix-loop/SKILL.md`);
const REFERENCES = ["skills/codex", "skills/etc", ".agents/skills"].map((root) => `${root}/kiwi-review-fix-loop/references/extended-workflow.md`);

const SECTION_12 = "## 12. 리뷰 커버리지 분모";
const MERGED_ROUND =
  '**기준 브랜치를 병합한 뒤의 회차.** since-prev 회차의 `check_review_round` 판정이 `CONTINUE`(이유 `scope`)이거나 상한에 닿은 `NEEDS_USER`(이유 `scope` · `round-cap`)이고 결과에 `scope.mergeGuidance` 가 붙으면(직전 회차의 `head_sha` 에서 이어져 이번 회차의 `head_sha` 에 닿는 병합 커밋이 있으면. rebase 나 amend 로 직전 회차의 `head_sha` 가 이번 회차 `head_sha` 의 조상이 아니게 되었으면 그 사이의 병합 커밋을 모두 나열한다), 그 병합이 기준 브랜치를 들여온 것일 때 빠진 파일을 넣어 다시 리뷰하는 대신 그 회차를 전체 범위로 다시 리뷰하고 `scope: "full"` 과 `scope_widen_reason` 으로 기록한다 — 상한에 닿은 회차도 이렇게 다시 기록하면 통과할 수 있다. 병합으로 들어온 다른 사람의 파일은 1회차 분모 `self_scope.files[]` 에 없으므로 전체 범위 회차의 분모에도 들지 않는다. 1회차 뒤에 이 브랜치가 처음 손댄 파일도 같은 까닭으로 그 분모에 없으므로, 그런 파일이 있으면 그 회차의 `files[]` 와 분모에 더해 함께 리뷰한다. 검사는 빠진 파일 가운데 어느 것을 병합이 들여왔는지 가리지 못하므로, 직전 회차 뒤에 이 브랜치가 바꾼 파일은 커밋했든 안 했든 병합도 그 파일을 건드렸더라도 그 회차의 `files[]` 에 넣어 리뷰한다. 판정은 이 안내와 관계없이 그대로다.';
const ROUND_CHECK =
  '검사가 범위 실패를 보고하면 그 회차는 통과로 세지 않고, 빠진 파일을 넣어 그 회차 리뷰를 다시 한다. 기준 브랜치를 병합해 결과에 `scope.mergeGuidance` 가 붙은 회차는 §12 의 "기준 브랜치를 병합한 뒤의 회차" 를 따른다.';

const KO_SCHEMA = "`{ round, tree_sha, head_sha, scope:";
const KO_SCHEMA_GLOSS = "`head_sha` 는 그 회차 리뷰를 시작할 때 HEAD 가 가리킨 커밋(HEAD 가 커밋을 가리키지 않으면 null)";
const KO_RECORD =
  "같은 때 `git rev-parse HEAD` 가 가리키는 커밋을 그 회차의 `head_sha` 에 기록한다(HEAD 가 커밋을 가리키지 않으면 null) — 회차 사이에 기준 브랜치를 병합했는지 `check_review_round` 가 알아보는 데 쓴다.";
const EN_SCHEMA = "Each `rounds[]` entry holds `round`, `tree_sha`, `head_sha` (the commit HEAD named when that round's review started, or null when HEAD names no commit), `scope`";
const EN_RECORD =
  "At the same time record the commit `git rev-parse HEAD` names as that round's `head_sha` (null when HEAD names no commit); `check_review_round` uses it to notice a base-branch merge between rounds.";

describe("FR-NODE-274 AC-10 — the skill records head_sha and §12 names the full-scope step after a base merge", () => {
  // @req FR-NODE-274 AC-10
  it.each(COPIES)("%s carries the merged-round step inside §12", (file) => {
    const text = read(file);
    const start = text.indexOf(SECTION_12);
    expect(start).toBeGreaterThanOrEqual(0);
    const next = text.indexOf("\n## ", start + SECTION_12.length);
    expect(text.slice(start, next < 0 ? undefined : next)).toContain(MERGED_ROUND);
  });

  // @req FR-NODE-274 AC-10
  it("has the Claude skill record head_sha in the round entry and beside the tree_sha snapshot", () => {
    const text = read(CLAUDE);
    expect(text).toContain(ROUND_CHECK);
    expect(text).toContain(KO_SCHEMA);
    expect(text).toContain(KO_SCHEMA_GLOSS);
    const snapshot = text.indexOf("GIT_INDEX_FILE=<tmp> git write-tree");
    expect(snapshot).toBeGreaterThanOrEqual(0);
    const record = text.indexOf(KO_RECORD);
    expect(record).toBeGreaterThan(snapshot);
  });

  // @req FR-NODE-274 AC-10
  it.each(REFERENCES)("%s records head_sha in the round entry and beside the tree_sha snapshot", (file) => {
    const text = read(file);
    expect(text).toContain(EN_SCHEMA);
    const snapshot = text.indexOf("GIT_INDEX_FILE=<tmp> git write-tree");
    expect(snapshot).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(EN_RECORD)).toBeGreaterThan(snapshot);
  });
});
