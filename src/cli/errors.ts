import { summarizeDiagnostics } from "../core/diagnostic.js";
import type { Diagnostic } from "../core/types.js";
import type { CliIo } from "./index.js";
import { writeJson } from "./formatters.js";

export interface CliRecoveryHint {
  command: string;
  message?: string;
  /** @req FR-NODE-345 AC-1 — other SRS roots of the repository, named for a requirement not found here. */
  otherSrsRoots?: string[];
  /** @req FR-NODE-345 AC-5 — present only when more roots exist than `otherSrsRoots` names. */
  otherSrsRootsTruncation?: { total: number; returned: number; limit: number };
}

export interface CliStructuredError {
  ok: false;
  error: {
    code: string;
    message: string;
    /** @req FR-NODE-290 AC-1 — the path a filesystem error carries and its message does not name. */
    path?: string;
  };
  diagnostics: Diagnostic[];
  diagnosticsSummary: ReturnType<typeof summarizeDiagnostics>;
  recovery?: CliRecoveryHint;
}

export function cliStructuredError(code: string, message: string, options: { diagnostics?: Diagnostic[]; recovery?: CliRecoveryHint; path?: string } = {}): CliStructuredError {
  const diagnostics = options.diagnostics ?? [];
  return {
    ok: false,
    error: options.path === undefined ? { code, message } : { code, message, path: options.path },
    diagnostics,
    diagnosticsSummary: summarizeDiagnostics(diagnostics),
    ...(options.recovery ? { recovery: options.recovery } : {})
  };
}

export function writeCliStructuredError(io: CliIo, code: string, message: string, options: { diagnostics?: Diagnostic[]; recovery?: CliRecoveryHint; path?: string } = {}): void {
  writeJson(io, cliStructuredError(code, message, options));
}

export function readRecoveryForCommand(commandName: string): CliRecoveryHint {
  if (commandName === "show") return { command: "search", message: "Search for the requirement ID or title, then retry show with the exact ID." };
  if (commandName === "summary") return { command: "targets", message: "List registered targets before requesting a target summary." };
  if (commandName === "search") return { command: "search", message: "Retry search with valid filters and pagination options." };
  // @req IR-CLI-123 AC-5
  if (commandName === "validate" || commandName === "links check") return { command: commandName, message: `Write the baseline with speckiwi ${commandName} --json into a file first, then pass that file to --baseline.` };
  if (commandName === "active-target") return { command: "active-target", message: "Inspect the active target before selecting target-scoped work." };
  return { command: "list", message: "List requirements with valid filters before retrying the read command." };
}

/** The read commands whose usage error keeps the recovery `readRecoveryForCommand` names for them. */
const READ_RECOVERY_COMMANDS: ReadonlySet<string> = new Set(["show", "summary", "search", "active-target", "list"]);

/**
 * The recovery of a usage error, given the command path that failed (`["orchestrate", "run", "status"]`).
 * A read command keeps its own recovery; any other command points at its own `--help`, which lists
 * the options it takes, rather than at the requirement list. An empty path is a command the tree does
 * not know. @req IR-MCP-011 AC-6
 */
export function usageRecoveryForCommand(commandPath: readonly string[]): CliRecoveryHint {
  const name = commandPath[0];
  if (name === undefined) return { command: "--help", message: "Run speckiwi --help for the commands it knows, then retry." };
  if (READ_RECOVERY_COMMANDS.has(name)) return readRecoveryForCommand(name);
  const help = `${commandPath.join(" ")} --help`;
  return { command: help, message: `Run speckiwi ${help} for the options this command takes, then retry.` };
}
