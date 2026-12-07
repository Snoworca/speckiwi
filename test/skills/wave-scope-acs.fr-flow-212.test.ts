import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSkillText } from "../support/skill-references.js";

// FR-FLOW-212 AC-6 — a run that takes only some ACs of a requirement: the shared decomposition doc
// drafts it with --acs and records the ACs in the consent, loop F and the test-sufficiency check count
// only scope.acs, and promotion leaves the requirement's Status alone. Held word for word in every
// tree and in the mirror.

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (rel: string): string => readSkillText(path.join(REPO_ROOT, rel)).replace(/\r\n/g, "\n");
const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];

const DECOMPOSITION =
  'run 이 한 요구의 AC 일부만 맡으면 `--requirements` 대신 `--acs "<REQ-ID> AC-<n>,…"` 를 주어 그래프의 `scope.acs` 에 맡는 AC 를 적고, 같은 동의 기록에 그 AC 목록을 싣는다(`out-of-scope-user-consent`, `--auto` 도 멈춘다). `--acs` 는 `--requirements` 와 함께 쓸 수 없으므로, 함께 맡는 다른 요구도 그 AC 를 모두 `--acs` 에 적는다. 그 run 의 loop F 와 테스트 충분성 확인은 `scope.acs` 의 AC 만 세고, 그 밖 AC 의 공백은 이 run 의 `test-sufficiency-gap` 이 아니다. 승급은 그 요구의 Status 를 바꾸지 않는다(`parallel-waves.md` PW-16).';
const PW14 = {
  ko: "그래프에 `scope.acs` 가 있으면 `scope.acs` 밖 AC 의 공백은 세지 않는다(`wave-decomposition.md` §2 6단계).",
  en: "When the graph has `scope.acs`, a gap on an AC outside it is not counted (`wave-decomposition.md` §2 step 6)."
};
const PW16 = {
  ko: "그래프에 `scope.acs` 가 있는 run 은 요구의 Status 를 바꾸지 않고, 착지한 노드의 `acs` 가운데 `scope.acs` 의 AC 만 체크하고 그 AC 의 증거를 단다. 맡지 않은 AC 가 체크되지 않은 요구는 상태 변경 도구가 검증 완료로 올리지 않는다.",
  en: "A run whose graph has `scope.acs` leaves the requirement's Status unchanged and checks only the ACs of `scope.acs` among the landed nodes' `acs`, with their evidence. The status change refuses to mark a requirement verified while its other ACs are unchecked."
};
const ORCHESTRATOR = "그래프에 `scope.acs` 가 있는 run 은 이 전이를 하지 않는다 — 요구의 Status 는 그대로 두고 맡은 AC 만 체크한다(`parallel-waves.md` PW-16).";

const RUN_END = "공백이 남으면(그래프에 `scope.acs` 가 있으면 그 밖 AC 의 공백은 세지 않는다) `test-sufficiency-gap` 으로 멈추고";
const GATE = {
  "kiwi-orchestrator": "또는 그래프 `scope.requirements` 가 제품 target 의 요구 일부만 남김, 또는 그래프 `scope.acs` 가 요구의 AC 일부만 남김",
  "kiwi-wave-master": "run 이 제품 target 의 요구 일부만 그래프 `scope.requirements` 에 남기거나 그래프 `scope.acs` 가 요구의 AC 일부만 남김"
};
const FINAL_TIER = "그래프 `scope.requirements` 가 뺀 요구 **전량**과 `scope.acs` 가 뺀 AC 전량(§3 의 범위 좁힘)";

/** The paragraph that starts with `head`. */
function paragraph(text: string, head: string): string {
  const start = text.indexOf(head);
  if (start < 0) return "";
  const end = text.indexOf("\n\n", start);
  return text.slice(start, end < 0 ? undefined : end);
}

describe("FR-FLOW-212 AC-6 — the AC-scoped run", () => {
  // @req FR-FLOW-212 AC-6
  it.each(TREES)("%s wave-decomposition.md §2 step 6 drafts with --acs and records the ACs in the consent", (tree) => {
    expect(paragraph(read(`${tree}/_shared/kiwi/wave-decomposition.md`), "6. **초안**")).toContain(DECOMPOSITION);
  });

  // @req FR-FLOW-212 AC-6
  it.each(TREES)("%s parallel-waves.md PW-14 and PW-16 keep the run to scope.acs", (tree) => {
    const text = read(`${tree}/_shared/kiwi/parallel-waves.md`);
    const language = tree === "skills/claude" ? "ko" : "en";
    expect(paragraph(text, "**PW-14 ")).toContain(PW14[language]);
    expect(paragraph(text, "**PW-16 ")).toContain(PW16[language]);
  });

  // @req FR-FLOW-212 AC-6
  it.each(TREES)("%s kiwi-orchestrator §14 skips the two-step transition for an AC-scoped run", (tree) => {
    const text = read(`${tree}/kiwi-orchestrator/SKILL.md`);
    const table = text.indexOf("**두 단계 전이**:");
    expect(table).toBeGreaterThanOrEqual(0);
    const evidence = text.indexOf("**증거 두 행**:", table);
    expect(text.slice(table, evidence)).toContain(ORCHESTRATOR);
  });

  // @req FR-FLOW-212 AC-6
  it.each(TREES)("%s orchestrator and wave-master gate the AC narrowing and spare its gaps at the run end", (tree) => {
    // The mirror carries no kiwi-wave-master.
    const skills = tree === ".agents/skills" ? (["kiwi-orchestrator"] as const) : (["kiwi-orchestrator", "kiwi-wave-master"] as const);
    for (const skill of skills) {
      const lines = read(`${tree}/${skill}/SKILL.md`).split("\n");
      const runEnd = lines.filter((line) => line.includes("run 의 모든 노드 요구 집합을 범위로 테스트 충분성 확인"));
      expect(runEnd.length, `${tree} ${skill}`).toBe(1);
      expect(runEnd[0]).toContain(RUN_END);
      expect(lines.find((line) => line.startsWith("| `out-of-scope-user-consent` |") && line.includes("scope.requirements")), `${tree} ${skill}`).toContain(GATE[skill]);
    }
    if (skills.length === 2) expect(read(`${tree}/kiwi-wave-master/SKILL.md`)).toContain(FINAL_TIER);
  });
});
