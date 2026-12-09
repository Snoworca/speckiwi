import { describe, expect, it } from "vitest";

import { RENDERINGS, skillFiles } from "./kiwi-renderings.js";

// @req FR-FLOW-245 — GitHub issue 65: the kiwi-pipeline review hop captured a full-suite baseline
// again after kiwi-coder had changed the tree, so failures kiwi-coder made counted as existing ones.
// The baseline kiwi-coder took before implementation now travels to the review hop; the narrowed
// scope does not, and --skip-regression is refused beside --close-reqs.
//
// Each rule is held as its whole line, so a sentence appended to it (an exception, a negation)
// turns the case red instead of passing beside the rule.

const lines = (rendering: string, skill: string) => skillFiles(rendering, skill).flatMap((doc) => doc.text.split("\n"));
const lineStarting = (rendering: string, skill: string, head: string) => lines(rendering, skill).map((line) => line.trim()).filter((line) => line.startsWith(head));

const CODER_FILE =
  "- **기준선 파일**: 캡처한 기준선은 `.kiwi/sessions/{run-id}/regression-baseline.json` 에도 쓰고, 부모가 pin 한 기준선을 받았으면 그 경로를 그대로 쓴다. 이 경로를 결과의 `regression_baseline_path` 로 돌려준다 — 캡처하지 못했으면(`regression_baseline = null`) `null` 이다. 부모 `kiwi-pm` 은 이 경로를 이벤트에 싣고, kiwi-pipeline 이 리뷰 홉에 넘긴다.";
const PM_EVENT =
  "- `artifacts.regression_baseline`: 자식 kiwi-coder 가 반환 JSON 에 실어 돌려준 `regression_baseline_path`(`state.run.regression_baseline_path`). `null` 이면 이 키를 싣지 않는다 — kiwi-pipeline 이 이 값을 리뷰 홉의 `--regression-baseline` 으로 넘긴다";
const LOOP_PARENT_TAIL =
  " `--base`/`--head` 로 diff 창을 받지 않은 실행(kiwi-pipeline 사이클의 리뷰 홉 등)은 받은 기준선을 그 `head_sha` 가 현재 HEAD 와 같을 때만 쓴다(kiwi-coder §6.1.0 과 같은 기준) — 다르면 이 우선 규칙의 예외로 받은 기준선을 쓰지 않고 자기 시점으로 캡처하며, 그 사유를 보고서에 적는다. `--base`/`--head` 를 받은 실행(오케스트레이터·wave-master 의 run 끝 리뷰)은 run 시작에 pin 한 기준선을 받으므로 HEAD 와 다른 것이 정상이라 비교하지 않고 그대로 쓴다.";
const LOOP_REFUSAL =
  "- **회귀 생략과 승급**: `--skip-regression` 을 `--close-reqs` 와 함께 받으면 시작하지 않고 거부한다 — 회귀를 돌지 않은 실행의 승급 증거가 전체 회귀로 읽히기 때문이다(`--regression-cmd` 를 `--close-reqs` 와 함께 거부하는 것과 같은 이유). preflight 는 회귀 테스트 실행 환경을 정하기 전에 이 조합을 검사한다.";

describe("FR-FLOW-245 AC-1 — kiwi-coder returns the path of the baseline it took before implementation", () => {
  it.each(RENDERINGS)("FR-FLOW-245 AC-1 %s: §3.5 writes the baseline file, reuses a pinned path, and returns regression_baseline_path or null", (rendering) => {
    expect(lineStarting(rendering, "kiwi-coder", "- **기준선 파일**"), `${rendering}: kiwi-coder does not write or return its baseline file as stated`).toEqual([CODER_FILE]);
  });
});

describe("FR-FLOW-245 AC-2 — kiwi-pm receives that path from its child and carries it in its event", () => {
  it.each(RENDERINGS)("FR-FLOW-245 AC-2 %s: the child's return JSON has the field, the run state keeps it, and the event carries it unless null", (rendering) => {
    expect(lineStarting(rendering, "kiwi-pm", "- `artifacts.regression_baseline`:"), `${rendering}: kiwi-pm does not carry the baseline path in its event as stated`).toEqual([PM_EVENT]);
    expect(lineStarting(rendering, "kiwi-pm", '"regression_baseline_path":'), `${rendering}: the kiwi-coder return JSON has no regression_baseline_path`).toEqual([
      '"regression_baseline_path": "<kiwi-coder §3.5 가 돌려준 기준선 파일 경로, 없으면 null>",'
    ]);
    expect(lineStarting(rendering, "kiwi-pm", "state.run.regression_baseline_path"), `${rendering}: TASK_DONE does not keep the path in the run state`).toEqual([
      "state.run.regression_baseline_path = result.regression_baseline_path"
    ]);
  });
});

describe("FR-FLOW-245 AC-3 — kiwi-pipeline adds the baseline to the review hop only when the event carries it", () => {
  it.each(RENDERINGS)("FR-FLOW-245 AC-3 %s: the review hop calls, the T1 row and the pass-through table carry the path", (rendering) => {
    const pipe = lines(rendering, "kiwi-pipeline");
    const hop = pipe.find((line) => line.startsWith("1. 코드 리뷰 홉 `kiwi-review-fix-loop --close-reqs --req-filter <사이클 요구 ID>`")) ?? "";
    expect(hop, `${rendering}: the review hop does not end with taking the kiwi-pm baseline or leaving the capture to the loop`).toMatch(
      / 직전 `kiwi-pm` 이벤트에 `artifacts\.regression_baseline` 이 있으면 `--regression-baseline <그 경로>` 를 함께 붙인다 — kiwi-coder 가 구현 전에 잡은 기준선이므로 kiwi-coder 가 만든 실패도 새 실패로 잡히고, 전체 스위트를 다시 돌리지 않는다\. 그 키가 없으면 붙이지 않고 리뷰 루프가 스스로 캡처한다\.$/
    );
    const sds = pipe.find((line) => line.startsWith("3. 코드 리뷰 홉 `kiwi-review-fix-loop --close-reqs [--sds")) ?? "";
    expect(sds, `${rendering}: the SDS cycle's review hop does not take the baseline`).toMatch(/ 직전 `kiwi-pm` 이벤트의 `artifacts\.regression_baseline` 도 §2\.5\.4 1번과 같이 붙인다\.$/);
    const t1 = pipe.find((line) => line.startsWith("| kiwi-pm | TASK_DONE |")) ?? "";
    expect(t1, `${rendering}: the T1 kiwi-pm row does not carry the baseline`).toContain(
      "| kiwi-pm | TASK_DONE | `kiwi-review-fix-loop --close-reqs --req-filter <그 이벤트의 req_ids> [--regression-baseline <그 이벤트의 artifacts.regression_baseline>]`."
    );
    const table = pipe.find((line) => line.startsWith("| `--regression-baseline` |")) ?? "";
    expect(table, `${rendering}: §7.4 still ends the baseline path at kiwi-coder`).toBe(
      "| `--regression-baseline` | `kiwi-coder` / `kiwi-review-fix-loop` 의 회귀 델타 기준선 | kiwi-pipeline → `kiwi-pm` → `kiwi-coder`. 리뷰 홉에는 `kiwi-pm` 이벤트의 `artifacts.regression_baseline` → kiwi-pipeline → `kiwi-review-fix-loop` |"
    );
  });
});

describe("FR-FLOW-245 AC-4 — the review loop reuses a received baseline at the same HEAD, and a run-window pin as it is", () => {
  it.each(RENDERINGS)("FR-FLOW-245 AC-4 %s: the parent-baseline rule ends with the HEAD check for a cycle hop and the as-is rule for a run window", (rendering) => {
    const parent = lineStarting(rendering, "kiwi-review-fix-loop", "- **부모 기준선 우선**");
    expect(parent.length, `${rendering}: the review loop has no single parent-baseline rule`).toBe(1);
    expect(parent[0]?.endsWith(LOOP_PARENT_TAIL), `${rendering}: the parent-baseline rule does not end with the HEAD check and the run-window exception`).toBe(true);
  });
});

describe("FR-FLOW-245 AC-5 — --skip-regression is refused beside --close-reqs", () => {
  it.each(RENDERINGS)("FR-FLOW-245 AC-5 %s: the review loop refuses to start with both, checked by preflight", (rendering) => {
    expect(lineStarting(rendering, "kiwi-review-fix-loop", "- **회귀 생략과 승급**"), `${rendering}: the review loop does not refuse --skip-regression with --close-reqs as stated`).toEqual([LOOP_REFUSAL]);
  });
  it.each(RENDERINGS)("FR-FLOW-245 AC-5 %s: preflight refuses the combination before it settles the regression environment", (rendering) => {
    const all = lines(rendering, "kiwi-review-fix-loop");
    const ko = all.filter((line) => line.startsWith("3. 회귀 테스트 실행 환경: "));
    const en = all.filter((line) => line.trim().startsWith("the regression baseline before any code change (regression baseline section);"));
    expect(ko.length + en.length, `${rendering}: the review loop has no preflight regression step`).toBe(1);
    if (ko.length === 1) {
      expect(ko[0], `${rendering}: preflight step 3 does not open with the refusal`).toMatch(
        /^3\. 회귀 테스트 실행 환경: `--skip-regression` 과 `--close-reqs` 를 함께 받았으면 시작하지 않고 거부한다\(§6\.0 회귀 생략과 승급\)\. `--regression-cmd` 를 받았으면 /
      );
    } else {
      expect(en[0]?.trim(), `${rendering}: preflight step 1 does not refuse the combination first`).toMatch(
        /^the regression baseline before any code change \(regression baseline section\); `--skip-regression` together with `--close-reqs` is refused before the regression environment is settled \(회귀 생략과 승급 in that section\); a `--regression-cmd` is checked first/
      );
    }
  });
});