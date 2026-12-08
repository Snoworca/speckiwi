import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { REPO_ROOT, section, tableRows } from "./kiwi-orchestrator-variants.js";
import { RENDERINGS, flat, sentenceWith, skillFiles } from "./kiwi-renderings.js";

// @req FR-FLOW-242 — a new kiwi-orchestrator call judges, before any run exists, whether to hand a
// change to existing requirements to kiwi-pipeline with the approved PRD, and owns nothing after.

const JUDGEMENT = /^##\s*판정 — run 을 만들기 전에/;

function entry(rendering: string): string {
  return skillFiles(rendering, "kiwi-orchestrator").find((file) => file.relPath.endsWith("/SKILL.md"))?.text ?? "";
}

function judgement(rendering: string): string {
  return flat(section(entry(rendering), JUDGEMENT));
}

describe("FR-FLOW-242 — the orchestrator hands simple work to kiwi-pipeline before any run exists", () => {
  it.each(RENDERINGS)("FR-FLOW-242 AC-1 %s: the judgement comes after the PRD and before anything the run creates", (rendering) => {
    const body = entry(rendering);
    const heading = body.split("\n").findIndex((line) => JUDGEMENT.test(line));
    const common = body.split("\n").findIndex((line) => /^##\s*0\. 공통 규약/.test(line));
    expect(heading, `${rendering}: the judgement section is missing`).toBeGreaterThan(-1);
    expect(heading, `${rendering}: the judgement section is not before section 0`).toBeLessThan(common);
    const text = judgement(rendering);
    expect(text, `${rendering}: the judgement is not timed before the run`).toMatch(
      /§1 재개 절차의 3 단계가 재개할 run 이 없다고 답한 새 호출이면, Preflight P\.1 · P\.2 를 거친 뒤 핵심 규칙대로 `kiwi-prd` 로 PRD 를 받고\(`--auto` 면 `kiwi-prd` 가 돌려준 직후\), run lock\(P\.5\) · 통합 브랜치\(0\.b\) · 재개 카드 · 저널보다 먼저, 값싼 조사\(요구 검색과 읽기, 관련 파일 검색, `get_work_mode`\)만으로/
    );
    for (const condition of [
      /기존 요구 몇 개를 고치는 일이고 scope 하나 안이다/,
      /정할 설계가 없다: 공개 인터페이스, 저장 형식, 모듈 경계를 바꾸지 않는다/,
      /나눠서 병렬로 돌릴 이유가 없다/,
      /요청에 모호한 곳이 남아 있지 않다/
    ]) {
      expect(text, `${rendering}: a handoff condition is missing: ${condition}`).toMatch(condition);
    }
    expect(text, `${rendering}: the four conditions are not all required`).toMatch(/아래가 모두 참이면 넘긴다/);
    expect(text, `${rendering}: a new feature is handed off`).toMatch(/새 기능은 작아도 넘기지 않고 §4 의 라우팅을 따른다/);
    expect(text, `${rendering}: doubt is allowed to hand off`).toMatch(/하나라도 확신이 없으면 넘기지 않는다/);
  });

  it.each(RENDERINGS)("FR-FLOW-242 AC-2 %s: one announced Skill call to kiwi-pipeline with the PRD, and nothing owned after it", (rendering) => {
    const text = judgement(rendering);
    expect(text, `${rendering}: the judgement asks instead of announcing`).toMatch(/판정과 이유를 한 줄로 알리고 묻지 않는다/);
    expect(text, `${rendering}: the announcement does not say how to reverse it`).toMatch(
      /알림 끝에 "단계별로 하려면 같은 PRD 로 `--full` 을 주어 다시 부르세요" 를 붙인다/
    );
    expect(text, `${rendering}: the handoff is not one Skill call to kiwi-pipeline with the PRD`).toMatch(
      /`Skill\(\{ skill: "kiwi-pipeline", args: "docs\/prd\/\{prd\}\.prd\.md \[--auto\] \[--max\] \[--mini \| --loops N\] \[--sds\] \[--model <name>\] \[--auto-integration\] \[--auto-cost-warning\] \[--force\] \[--regression-baseline <path>\]" \}\)` 한 번으로 넘기고 끝난다/
    );
    expect(text, `${rendering}: --auto is passed without the caller's --auto`).toMatch(/`--auto` 는 이 호출이 `--auto` 일 때만 붙이고, 나머지도 이 호출이 받은 것만 그대로 붙인다\(`--wt` 는 붙이지 않는다\)/);
    expect(text, `${rendering}: the orchestrator keeps something after the handoff`).toMatch(
      /넘긴 뒤에는 run lock\(P\.5\) · 통합 브랜치 · 재개 카드 · 저널을 만들지 않고 아무것도 소유하지 않는다/
    );
    expect(text, `${rendering}: a grown run has no way back`).toMatch(/일이 커지면 같은 PRD 로 `--full` 을 주어 다시 부른다/);
    expect(text, `${rendering}: the handoff still owes the section 17 emit`).toMatch(/넘긴 호출은 §17 의 종료 emit 을 하지 않는다 — 판정 줄이 그것을 대신한다/);
    const closing = flat(section(entry(rendering), /^##\s*17\. Pipeline emit/));
    expect(closing, `${rendering}: section 17 still obliges a handed-off call to emit`).toMatch(/맨 앞 「판정」 절에서 넘긴 호출은 판정 줄이 이 이벤트를 대신하고 더 쓰지 않는다/);
  });

  it.each(RENDERINGS)("FR-FLOW-242 AC-3 %s: the floor is never handed off, and irreversible work goes to --full on doubt", (rendering) => {
    const text = judgement(rendering);
    expect(text, `${rendering}: the floor is not stated`).toMatch(
      /바닥에 걸리면 넘기지 않는다: 저장소 밖에 쓰는 작업, Stability 가 `deprecated` 나 `frozen` 인 요구를 고치는 작업, 되돌릴 수 없는 작업이다/
    );
    const irreversible = sentenceWith(text, /되돌릴 수 없는 작업\(/) ?? "";
    expect(irreversible, `${rendering}: writing outside the repository is not sent to --full on doubt`).toMatch(/^저장소 밖에 쓰는 작업과 되돌릴 수 없는 작업\(/);
    expect(irreversible, `${rendering}: an example of irreversible work is missing`).toMatch(/되돌릴 수 없는 작업\(데이터 이전, 저장된 데이터의 형식 변경, 삭제\)/);
    expect(irreversible, `${rendering}: irreversible work is not sent to --full on doubt`).toMatch(
      /넘겨받는 쪽에 전용 게이트가 없으므로, 그런 작업인지 확신이 없으면 `--full` 쪽으로 판정한다/
    );
    expect(text, `${rendering}: --fast or --full is not stated`).toMatch(
      /사용자가 `--fast` 를 주면 바닥에 걸리지 않는 한 넘기고, `--full` 을 주면 넘기지 않는다/
    );
  });

  it.each(RENDERINGS)("FR-FLOW-242 AC-4 %s: the judgement line is written first and reads as a finished run", (rendering) => {
    const text = judgement(rendering);
    const line = sentenceWith(text, /workflow_pipeline_emit/) ?? "";
    expect(line, `${rendering}: the judgement line is not written before the handoff`).toMatch(/넘기기 전에 MCP `workflow_pipeline_emit` 으로 판정 줄 하나를 남긴다/);
    for (const field of [
      /`skill` 은 `kiwi-orchestrator`/,
      /`status` 는 `TASK_DONE`/,
      /`next_hint` 는 `null`/,
      /`notes` 는 `judgement=handoff; reason=<이유>; handed_to=kiwi-pipeline`/,
      /`summary` 는 판정 한 줄/,
      /`artifacts` 는 `\{"spec_files":\[\],"sds_files":\[\],"analysis_dir":null\}`/,
      /`dry_run` 은 `false`/,
      /`run_id` 는 호출마다 새로 `handoff-\{prd\}\.\{UTC 시각 YYYYMMDDTHHMMSSZ\}` 로 만든다 — 같은 `run_id` 의 줄은 중복으로 보고 쓰지 않기 때문이다/
    ]) {
      expect(line, `${rendering}: the judgement line lacks ${field}`).toMatch(field);
    }
    // The shared T1 row for kiwi-orchestrator TASK_DONE is null, so the line names no next step.
    const events = readFileSync(path.join(REPO_ROOT, rendering, "_shared", "kiwi", "pipeline-event.md"), "utf8").replace(/\r\n/g, "\n");
    const t1 = flat(section(events, /^##\s*4\. next_hint 결정표/));
    expect(t1, `${rendering}: the shared T1 row no longer ends a kiwi-orchestrator TASK_DONE`).toMatch(/\| kiwi-orchestrator \| TASK_DONE \| `null` \(종료\)/);
  });

  it.each(RENDERINGS)("FR-FLOW-242 AC-2 %s: the description, the --wt rule and the shared T1 row name the handoff", (rendering) => {
    const body = entry(rendering);
    expect(flat(body.split("\n").find((line) => /^description:/.test(line)) ?? ""), `${rendering}: the description omits the handoff`).toMatch(
      /기존 요구 몇 개를 고치는 간단한 작업이면 run 을 만들지 않고 PRD 와 함께 kiwi-pipeline 에 넘긴다|A simple change to a few existing requirements is handed to kiwi-pipeline with the PRD, without creating a run/
    );
    expect(flat(body), `${rendering}: the --wt rule still says there is no place to pass it`).toMatch(
      /오케스트레이터는 `kiwi-pipeline` 에 wave 를 위임하지 않고\(§4\.5\.3\), 맨 앞 「판정」 절의 넘기기에도 `--wt` 를 붙이지 않는다/
    );
    const events = readFileSync(path.join(REPO_ROOT, rendering, "_shared", "kiwi", "pipeline-event.md"), "utf8");
    const row = events.split(/\r?\n/).find((line) => /^\| kiwi-orchestrator \| TASK_DONE \|/.test(line)) ?? "";
    expect(row, `${rendering}: the shared T1 row does not cover the judgement line`).toMatch(
      /run 없이 `kiwi-pipeline` 에 넘길 때 남기는 판정 줄도 `null` 이다 — 다음 단계는 넘겨받은 `kiwi-pipeline` 이 정한다/
    );
  });

  it.each(RENDERINGS)("FR-FLOW-242 AC-5 %s: the Phase flow shows the judgement, section 16 lists --fast and --full, no fast-path.md", (rendering) => {
    const flow = section(entry(rendering), /^##\s*3\. Phase 흐름/);
    const lines = flow.split("\n");
    const judged = lines.findIndex((line) => /^\s+P\.2′ \(새 호출: §1 3 단계의 resume 이 재개할 run 이 없다고 답했을 때\) PRD → 판정/.test(line));
    const p2 = lines.findIndex((line) => /^\s+P\.2\s/.test(line));
    const p3 = lines.findIndex((line) => /^\s+P\.3\s/.test(line));
    expect(judged, `${rendering}: the Phase flow has no judgement step`).toBeGreaterThan(-1);
    expect(judged, `${rendering}: the judgement step is not after P.2`).toBeGreaterThan(p2);
    expect(judged, `${rendering}: the judgement step is not before P.3`).toBeLessThan(p3);
    expect(lines[judged] ?? "", `${rendering}: the handoff does not end the call in the Phase flow`).toMatch(/넘기면 Skill\(kiwi-pipeline\) 한 번으로 끝나고, 아래는 넘기지 않을 때만 돈다/);
    const options = tableRows(section(entry(rendering), /^##\s*16\. 옵션/)).map((row) => row.cells[0] ?? "");
    expect(options, `${rendering}: section 16 does not list --fast`).toContain("`--fast`");
    expect(options, `${rendering}: section 16 does not list --full`).toContain("`--full`");
    expect(existsSync(path.join(REPO_ROOT, rendering, "kiwi-orchestrator", "references", "fast-path.md")), `${rendering}: fast-path.md exists`).toBe(false);
  });
});
