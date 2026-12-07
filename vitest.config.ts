import { defineConfig } from "vitest/config";

const globalThreshold = {
  functions: 80,
  lines: 80,
  statements: 80
};

const parserWorkflowThreshold = {
  lines: 90,
  statements: 90
};

const validatorThreshold = {
  ...parserWorkflowThreshold,
  functions: 90
};

export default defineConfig({
  test: {
    // Suite-wide hermeticity guards: fail (and name the offending test) if any test
    // leaks SpecKiwi init/skill artifacts into the repo working tree instead of an
    // isolated temp root. setupFiles catches it per-test; globalSetup teardown is the
    // after-suite backstop for out-of-band (e.g. spawned-child) leaks.
    // The agent CLI sandbox does the same for the real home and the real `claude`/`codex` (FR-NODE-223 AC-8).
    // The orchestrator read guard fails a test that reads kiwi-orchestrator/SKILL.md raw instead of
    // expanded, which would miss the blocks moved into references/ (FR-FLOW-241 AC-3).
    setupFiles: ["./test/support/hermeticity-guard.ts", "./test/support/agent-cli-sandbox.ts", "./test/support/orchestrator-raw-read-guard.ts"],
    globalSetup: ["./test/support/hermeticity-global.ts"],
    // A subagent git worktree under .claude/worktrees carries a full copy of this suite. Without this
    // exclusion a run picks up those copies, so another agent's in-flight probe is reported as a
    // failure in this checkout — measured on 2026-07-30, and it makes a full run unreadable.
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/worktrees/**"],
    coverage: {
      provider: "v8",
      include: [
        "src/cli/**/*.ts",
        "src/core/mutation/**/*.ts",
        "src/core/orchestrator/**/*.ts",
        "src/core/parser/**/*.ts",
        "src/core/validator/**/*.ts",
        "src/core/workflow/**/*.ts",
        "src/mcp/**/*.ts"
      ],
      reporter: ["text", "json-summary"],
      thresholds: {
        ...globalThreshold,
        "src/core/mutation/**/*.ts": {
          functions: 90
        },
        // @req FR-NODE-106 — the orchestrator tree is the largest new executable surface, and it
        // shares the workflow tree's threshold object rather than a copy so raising one raises both.
        "src/core/orchestrator/**/*.ts": parserWorkflowThreshold,
        "src/core/parser/**/*.ts": parserWorkflowThreshold,
        "src/core/validator/**/*.ts": validatorThreshold,
        "src/core/workflow/**/*.ts": parserWorkflowThreshold
      }
    }
  }
});
