import { describe, expect, it } from "vitest";
import { readRepoFile } from "./kiwi-renderings.js";

// @req MIG-FLOW-003 AC-2 — the shared pipeline-event.md shows the MCP call the skills name as their
// normal path. OG front (2026-11-30): agents passed the flat §2 fields as top-level arguments and got
// `-32602 … expected string at runId, expected record at event`, because no document showed the shape.

const COPIES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"].map((tree) => `${tree}/_shared/kiwi/pipeline-event.md`);
const HEADING = "### 5.0 MCP 호출 (정상 경로)";
const SCHEMA_FIRST = "도구 스키마를 먼저 불러온 뒤 부른다 — 스키마 없이 인자를 짐작하면 인자 검증에서 실패한다.";
const SHAPE_RULE = "인자는 `runId` 와 `event` 둘이다. §2 의 필드는 `event` 객체 안에 넣고, 최상위 인자로 넘기지 않는다.";
const CALL = 'workflow_pipeline_emit { "runId": "<rid>", "event": { "skill": "kiwi-<name>", "run_id": "<rid>", "target": "<t>", "status": "TASK_DONE", "summary": "<one-liner>", "next_hint": "kiwi-<next>", "artifacts": {"spec_files":[],"sds_files":[],"analysis_dir":null}, "dry_run": false } }';
// FR-NODE-330 AC-2: the tool fills what is missing, keeps a supplied ts and 1.0.0, and refuses any other
// schema_version before writing, so the agent is told to leave the field out when unsure.
const FILL_RULE =
  "`ts` · `schema_version` 이 없으면 도구가 자기 시각과 `1.0.0` 으로 채우고, 준 `ts` 와 `1.0.0` 은 그대로 둔다. `schema_version` 은 `1.0.0` 만 받는다. `1.0` 같은 축약을 포함해 다른 값을 주면 아무것도 쓰지 않고 거부하므로, 확신이 없으면 이 필드를 빼고 보낸다.";
const CLI_FORM = "CLI 는 `speckiwi workflow pipeline-emit --run-id <rid> --event '<event JSON>'` 이다.";

/** One `###` subsection of the document: from its heading to the next heading of level 2 or 3. */
function subsection(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  if (start < 0) return "";
  const rest = text.slice(start + 1);
  const end = rest.slice(heading.length).search(/\n#{2,3} /u);
  return end < 0 ? rest : rest.slice(0, heading.length + end);
}

describe("MIG-FLOW-003 AC-2 — pipeline-event.md shows the MCP call before the shell append", () => {
  it.each(COPIES)("MIG-FLOW-003 AC-2: %s carries §5.0 with the call shape, the schema-first rule and the fill rule", (copy) => {
    const text = readRepoFile(copy).replace(/\r\n/g, "\n");
    const own = subsection(text, HEADING);
    expect(own, `${copy} has no §5.0`).not.toBe("");
    for (const sentence of [SCHEMA_FIRST, SHAPE_RULE, CALL, FILL_RULE, CLI_FORM]) expect(own).toContain(sentence);
    expect(text.indexOf(HEADING), "§5.0 comes before §5.1").toBeLessThan(text.indexOf("\n### 5.1 "));
  });

  // Verification round 1: §5.6 still sent an absent MCP server straight to §5.1, skipping the CLI, and the
  // orchestrator skill still said §5.1 is what the other skills are told to use.
  it.each(COPIES)("MIG-FLOW-003 AC-2: %s §5.6 falls back to §5.1 only when neither MCP nor the CLI is available", (copy) => {
    const text = readRepoFile(copy).replace(/\r\n/g, "\n");
    expect(text).not.toContain("MCP 서버가 부재하면 §5.1");
    expect(text).toContain("MCP 와 CLI 를 모두 쓸 수 없으면 §5.1 의 shell **fallback** 을 그대로 쓴다.");
  });

  it.each(["skills/claude", "skills/codex", "skills/etc", ".agents/skills"])("MIG-FLOW-003 AC-2: %s kiwi-orchestrator no longer says §5.1 is what other skills use", (tree) => {
    expect(readRepoFile(`${tree}/kiwi-orchestrator/SKILL.md`)).not.toContain("§5.1 이 다른 스킬에 지시하는");
  });

  it.each(COPIES)("MIG-FLOW-003 AC-2: %s names §5.1 the fallback, not the recommended path", (copy) => {
    const text = readRepoFile(copy).replace(/\r\n/g, "\n");
    const heading = text.split("\n").find((line) => line.startsWith("### 5.1 ")) ?? "";
    expect(heading).toContain("폴백");
    expect(heading).not.toContain("권장");
  });
});
