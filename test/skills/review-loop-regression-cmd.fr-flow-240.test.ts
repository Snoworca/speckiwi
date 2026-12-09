import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSkillText } from "../support/skill-references.js";

// @req FR-FLOW-240 — GitHub issue 63: a project whose full suite takes two hours could not run a
// standalone review loop with clean-code rounds; it could only skip regression, which also skips them.

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TREES = ["skills/claude", "skills/codex", "skills/etc", ".agents/skills"];
const read = async (file: string) => (readSkillText(path.join(REPO_ROOT, file))).replace(/\r\n/g, "\n");
const reviewLoop = (tree: string) => read(`${tree}/kiwi-review-fix-loop/SKILL.md`);

/** The bullet of the baseline section that owns the option, from its head to the end of its line. */
async function rule(tree: string): Promise<string> {
  const text = await reviewLoop(tree);
  const start = text.indexOf("- **호출자 지정 명령**:");
  expect(start, tree).toBeGreaterThan(text.indexOf("- **부모 기준선 우선**:"));
  return text.slice(start, text.indexOf("\n", start));
}

describe("FR-FLOW-240 AC-1 — the option row", () => {
  it.each(TREES)("FR-FLOW-240 AC-1: %s lists --regression-cmd in its inputs table, one line of 1 to 500 characters, auto-detection by default", async (tree) => {
    const text = await reviewLoop(tree);
    const row = text.split("\n").find((line) => line.startsWith("| ") && line.includes("`--regression-cmd \"<명령>\"`"));
    expect(row, tree).toBeDefined();
    expect(row).toContain("한 줄 1~500자");
    expect(row).toMatch(/\| off \(자동 감지\) \|$/);
    const baselineRow = text.split("\n").findIndex((line) => line.startsWith("| 부모 기준선 | `--regression-baseline <path>`"));
    expect(text.split("\n")[baselineRow + 1]).toBe(row);
  });
});

describe("FR-FLOW-240 AC-2 — one command for every regression check", () => {
  it.each(TREES)("FR-FLOW-240 AC-2: %s runs the baseline, the regression run and the clean-code check with the given command", async (tree) => {
    const bullet = await rule(tree);
    expect(bullet).toContain("단독 실행에서 `--regression-cmd \"<명령>\"` 을 받으면 기준선 캡처, 회귀 테스트 실행, 클린 코드 수정의 회귀 테스트 확인이 모두 그 명령으로 돈다 — 자동 감지한 스위트를 쓰지 않고, 테스트 명령을 자동 감지하지 못해도 `--skip-regression` 을 자동으로 켜지 않는다.");
  });
});

describe("FR-FLOW-240 AC-3 — refused at the start", () => {
  it.each(TREES)("FR-FLOW-240 AC-3: %s refuses an empty, multi-line or over-long value and the three contradicting options before starting", async (tree) => {
    const bullet = await rule(tree);
    expect(bullet).toContain("preflight 는 회귀 테스트 실행 환경을 정하기 전에 이 옵션을 검사한다: 값이 비었거나 줄바꿈이 있거나 500자를 넘으면, 또는 `--skip-regression`");
    for (const option of ["`--skip-regression`(돌릴지 말지 알 수 없다)", "`--regression-baseline`(받은 기준선이 이미 명령을 갖고 있다)", "`--close-reqs`(승급 증거의 회귀 통과가 전체 회귀로 읽힌다)"]) {
      expect(bullet, option).toContain(option);
    }
    expect(bullet).toContain("와 함께 받으면 시작하지 않고 거부한다.");
  });
});

describe("FR-FLOW-240 AC-4 — the narrowed scope is recorded", () => {
  it.each(TREES)("FR-FLOW-240 AC-4: %s records the command and the scope in state.json, resumes with them, and reports them", async (tree) => {
    const bullet = await rule(tree);
    expect(bullet).toContain("`regression_cmd` 에 그 명령을, `regression_scope` 에 `\"caller-command\"` 를 기록하며, 기준선 캡처가 실패해 `regression_baseline` 이 `null` 이 되어도 이 두 값은 남는다.");
    expect(bullet).toContain("옵션 없이 자동 감지한 스위트를 돌리면 `regression_scope` 는 `\"full\"`, 회귀를 돌리지 않는 실행(`--skip-regression`, 자동 활성 포함)은 `null` 이다.");
    expect(bullet).toContain("재개된 실행은 기록된 `regression_cmd` 와 `regression_scope` 를 쓰고, 기록된 명령이 있으면 위의 거부 조합 검사를 다시 하며, 기록과 다른 `--regression-cmd`(기록이 `null` 인 실행에 준 것 포함)를 받으면 거부한다.");
    expect(bullet).toContain("보고서 앞머리에 `regression_cmd` 와 `regression_scope` 를 적고");
    expect(bullet).toContain("\"회귀 확인은 호출자가 지정한 명령의 범위로 한정됐다\"");
    expect(bullet).toContain("pipeline 이벤트 `notes` 에 `regression_scope` 를 싣는다.");
  });
});

describe("FR-FLOW-240 AC-5 — the orchestrators keep one pinned command", () => {
  it.each(TREES)("FR-FLOW-240 AC-5: %s says the orchestrators do not pass it, and neither orchestrator names it", async (tree) => {
    expect(await rule(tree)).toContain("오케스트레이터와 wave-master 는 이 옵션을 넘기지 않는다 — run 전체가 명령 하나를 pin 한다.");
    expect(await read(`${tree}/kiwi-orchestrator/SKILL.md`)).not.toContain("--regression-cmd");
  });

  it.each(["skills/claude", "skills/codex", "skills/etc"])("FR-FLOW-240 AC-5: %s kiwi-wave-master does not pass it", async (tree) => {
    expect(await read(`${tree}/kiwi-wave-master/SKILL.md`)).not.toContain("--regression-cmd");
  });
});

describe("FR-FLOW-240 AC-2 AC-4 — the places an agent reads first lead to the rule", () => {
  it("FR-FLOW-240 AC-2 AC-4: the claude tree wires the option into preflight, the state schema, resume, Phase 7, the report, the event notes and the examples", async () => {
    const text = await reviewLoop("skills/claude");
    expect(text).toContain("3. 회귀 테스트 실행 환경: `--skip-regression` 과 `--close-reqs` 를 함께 받았으면 시작하지 않고 거부한다(§6.0 회귀 생략과 승급). `--regression-cmd` 를 받았으면 먼저 §6.0 의 호출자 지정 명령 규칙대로 검사하고(거부 조건이면 시작하지 않는다) 그 명령을 쓰며 자동 감지하지 않는다. 받지 않았으면 자동 감지");
    expect(text).toContain('  "regression_baseline": null,\n  "regression_cmd": null,\n  "regression_scope": null,\n');
    expect(text).toContain("8. `state.json.regression_cmd` 와 `regression_scope` 는 리셋하지 않는다 — 기록된 명령이 있으면 그 명령으로 회귀를 돌리고 거부 조합 검사를 다시 하며, 기록과 다른 `--regression-cmd` 를 받으면 거부한다 (§6.0 호출자 지정 명령)");
    expect(text).toContain("전체 회귀 스위트(`--regression-cmd` 가 있으면 그 명령 — 호출자 지정 명령)를 1회 실행해 기준선 결과를 저장한다");
    expect(text).toContain("2. `--skip-regression` 부재 시 영향 회귀 (변경 파일의 모든 테스트) 실행 — `--regression-cmd` 가 있으면 그 명령을 실행한다 (§6.0 호출자 지정 명령)");
    expect(text).toMatch(/\nregression_cmd: null \| "\.\.\." {2}# [^\n]+\nregression_scope: full \| caller-command \| null {2}# [^\n]+\n/);
    expect(text).toContain("7. 회귀 테스트 실행 결과 — `regression_scope` 가 `caller-command` 면 \"회귀 확인은 호출자가 지정한 명령의 범위로 한정됐다\" 고 적는다");
    expect(text).toContain("recheck_iter=M / regression_scope=full|caller-command|null\"");
    expect(text).toContain("\n/kiwi-review-fix-loop --regression-cmd \"npm test -- test/core\"\n");
  });

  it.each(["skills/codex", "skills/etc", ".agents/skills"])("FR-FLOW-240 AC-2 AC-4: %s wires the option into its workflow, inputs, state and event notes", async (tree) => {
    const text = await reviewLoop(tree);
    expect(text).toContain("a `--regression-cmd` is checked first and replaces auto-detection (호출자 지정 명령 in that section)");
    expect(text).toContain("when no test command is detected and no `--regression-cmd` is given)");
    expect(text).toContain("11. Run regression and affected tests. With `--regression-cmd`, run that command instead (호출자 지정 명령).");
    expect(text).toContain("전체 회귀 스위트(`--regression-cmd` 가 있으면 그 명령 — 호출자 지정 명령)를 1회 실행해 기준선 결과를 저장한다");
    const extended = await read(`${tree}/kiwi-review-fix-loop/references/extended-workflow.md`);
    expect(extended).toContain("- `report.md` (its front matter carries `regression_cmd` and `regression_scope`)");
    expect(extended).toContain("Record `regression_cmd` (the `--regression-cmd` value, or null) and `regression_scope` (`caller-command`, `full`, or null when no regression runs) in Phase 0; a resumed run uses the recorded `regression_cmd` and `regression_scope`, checks the refused combinations again when a command is recorded, and refuses a `--regression-cmd` that differs from the record, a null record included (SKILL.md 호출자 지정 명령).");
    expect(extended).toContain("| `notes` | carries `regression_scope` (SKILL.md 호출자 지정 명령) |");
  });
});