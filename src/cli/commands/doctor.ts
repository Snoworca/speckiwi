import type { Command } from "commander";
import { resolveProjectRoot } from "../../core/project-root.js";
import { runPackageDoctor } from "../../doctor/package-doctor.js";
import { parseWorkspace } from "../../core/parser/workspace-parser.js";
import { diagnoseHealth } from "../../core/health/doctor.js";
import { syncAgentInstructionFiles, type InitProjectOutput } from "../../core/bootstrap/init-project.js";
import { runFileTransaction } from "../../core/patch/file-transaction.js";
import type { CliContext } from "../command.js";
import { writeHuman, writeJson } from "../formatters.js";

// @req IR-CLI-065 / OPS-NODE-003
// `speckiwi doctor` reports a consolidated environment-health diagnosis (IR-CLI-065) alongside the
// package/MCP smoke checks (OPS-NODE-003). The env-health `checks` are exposed under `health` so the
// two check shapes (package `{id,status}` vs health `{topic,state,remediation}`) stay distinct. With
// `--fix`, only the agent workflow blocks are touched: missing/outdated ones are re-upserted (the
// idempotent init upsert) and a CLAUDE.md that imports AGENTS.md has its copy removed; Requirement Block
// data is never touched. A read-only diagnosis never writes and always exits 0.

// @req FR-NODE-355 AC-5 — the same file selection init makes, so a CLAUDE.md that imports AGENTS.md loses its block instead of gaining one.
async function fixWorkflowBlocks(rootPath: string): Promise<void> {
  const output: InitProjectOutput = { created: [], skipped: [], updated: [], removed: [] };
  await runFileTransaction(async (transaction) => {
    await syncAgentInstructionFiles(rootPath, output, transaction);
  });
}

export function registerDoctorCommand(command: Command, context: CliContext): void {
  command
    .command("doctor")
    .option("--json", "JSON output")
    .option("--fix", "re-upsert missing or outdated agent workflow blocks only; a CLAUDE.md that imports AGENTS.md has its copy removed instead")
    .action(async (options) => {
      const root = await resolveProjectRoot(process.cwd(), command.opts().root);
      if (options.fix) await fixWorkflowBlocks(root.root);

      const report = await runPackageDoctor(root);
      const workspace = await parseWorkspace(root);
      // IR-CLI-080 — the core check never reads the environment, so the CLI is what supplies the real
      // home. Without this the global comparison would silently never run.
      const homeDir = process.env.HOME ?? process.env.USERPROFILE;
      const codexHome = process.env.CODEX_HOME;
      const health = await diagnoseHealth(workspace, {
        ...(homeDir ? { installedSkillsHomeDir: homeDir } : {}),
        ...(codexHome ? { installedSkillsCodexHome: codexHome } : {})
      });
      const merged = { ...report, health: health.checks };

      if (options.json || command.opts().json) writeJson(context.io, merged);
      else writeHuman(context.io, merged);
    });
}
