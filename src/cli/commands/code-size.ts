import type { Command } from "commander";
import type { CodeSizeReport } from "../../core/code-size/check.js";
import { checkWorkspaceCodeSize } from "../../core/code-size/git-sources.js";
import { mutationOk } from "../../core/mutation/guards.js";
import { getWorkMode, setCodeSize } from "../../core/mutation/work-mode.js";
import { resolveProjectRoot } from "../../core/project-root.js";
import type { CliContext } from "../command.js";
import { exitCodeFor } from "../exit.js";
import { writeHuman, writeJson } from "../formatters.js";
import { failRead } from "./sds.js";

// @req IR-CLI-130 @req IR-CLI-131 — `speckiwi code-size check|gate|limit`: the size check of the changed
// production source files, and the pre-commit size gate switch and the code line limit it reads.

function formatReport(report: CodeSizeReport): string {
  return [
    `Code size ${report.verdict}: limit ${report.limit} code lines, ${report.base} against ${report.target}`,
    ...report.violations.map((violation) => `  ${violation.rule} ${violation.path}: ${violation.baseCodeLines === null ? "" : `${violation.baseCodeLines} -> `}${violation.codeLines}`),
    ...report.overLimit.map((file) => `  over the limit, not grown ${file.path}: ${file.codeLines}`),
    ...report.unchecked.map((file) => `  unchecked ${file.path}: ${file.reason}`),
    `  ${report.leftOut} changed file(s) left out (deleted, not source, tests, generated)`
  ].join("\n");
}

export function registerCodeSizeCommands(command: Command, context: CliContext): void {
  const codeSize = command.command("code-size").description("code line limit of production source files and its pre-commit gate");
  const jsonOf = (options: { json?: boolean }): boolean => Boolean(options.json) || Boolean(command.opts().json);

  codeSize
    .command("check")
    .description("judge the changed production source files against the code line limit; exits 1 on a violation")
    .option("--base <rev>", "the commit to compare with (default HEAD)")
    .option("--staged", "judge the index instead of the working tree")
    .option("--head <rev>", "judge the commit <rev> instead of the working tree")
    .option("--json", "JSON output")
    .action(async (options: { base?: string; staged?: boolean; head?: string; json?: boolean }) => {
      const json = jsonOf(options);
      const root = await resolveProjectRoot(process.cwd(), command.opts().root);
      const result = await checkWorkspaceCodeSize(root, {
        ...(options.base !== undefined ? { base: options.base } : {}),
        ...(options.head !== undefined ? { head: options.head } : {}),
        ...(options.staged === true ? { staged: true } : {})
      });
      if (!result.ok) {
        failRead(command, context, json, result.error);
        return;
      }
      if (json) writeJson(context.io, result.value);
      else context.io.stdout.write(`${formatReport(result.value)}\n`);
      if (result.value.verdict === "violated") command.setOptionValue("exitCode", 1);
    });

  for (const [verb, description, key] of [
    ["gate", "turn the pre-commit size gate on or off; without a value, show it", "gate"],
    ["limit", "set the code line limit; without a value, show it", "limit"]
  ] as const) {
    codeSize
      .command(verb)
      .argument("[value]", description)
      .option("--dry-run", "preview the change without writing")
      .option("--json", "JSON output")
      .action(async (value: string | undefined, options: { dryRun?: boolean; json?: boolean }) => {
        const json = jsonOf(options);
        const root = await resolveProjectRoot(process.cwd(), command.opts().root);
        const write = (body: unknown): void => (json ? writeJson(context.io, body) : writeHuman(context.io, body));
        if (value === undefined) {
          const { sizeGate, codeLineLimit } = await getWorkMode(root);
          write(mutationOk({ sizeGate, codeLineLimit }));
          return;
        }
        const result = await setCodeSize(root, { [key]: value, ...(options.dryRun === true ? { dryRun: true } : {}) });
        write(result);
        if (!result.ok) command.setOptionValue("exitCode", exitCodeFor(result.error?.code === "USAGE" ? "USAGE" : "MUTATION_DENIED"));
      });
  }
}
