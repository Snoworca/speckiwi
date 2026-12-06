import { summarizeDiagnostics } from "../core/diagnostic.js";
import type { Diagnostic, DiagnosticsSummary } from "../core/types.js";

export interface McpStructuredError {
  code: string;
  message: string;
}

export interface McpRecoveryHint {
  // Optional: some failures are recovered by an operator action (restart the server in the intended
  // directory), not by calling another tool. Naming a tool the server does not register would send
  // the caller after a recovery it cannot perform. @req FR-MCP-055
  tool?: string;
  message?: string;
  /** @req FR-NODE-345 AC-1 — other SRS roots of the repository, named for a requirement not found here. */
  otherSrsRoots?: string[];
  /** @req FR-NODE-345 AC-5 — present only when more roots exist than `otherSrsRoots` names. */
  otherSrsRootsTruncation?: { total: number; returned: number; limit: number };
}

export function toStructuredError(error: { code: string; message: string }): McpStructuredError {
  return { code: error.code, message: error.message };
}

type McpResultLike<T> = {
  ok: boolean;
  value?: T;
  diagnostics?: unknown;
  diagnosticsSummary?: unknown;
  patch?: unknown;
  mutation?: unknown;
  indexSync?: unknown;
  rollupSync?: unknown;
  error?: {
    code: string;
    message: string;
    diagnostics?: unknown;
    staleGuard?: unknown;
    lock?: unknown;
  };
};

function isDiagnosticsSummary(value: unknown): value is DiagnosticsSummary {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { errors?: unknown }).errors === "number" &&
    typeof (value as { warnings?: unknown }).warnings === "number" &&
    typeof (value as { byCode?: unknown }).byCode === "object" &&
    (value as { byCode?: unknown }).byCode !== null
  );
}

function diagnosticsFrom(result: McpResultLike<unknown>): Diagnostic[] {
  if (Array.isArray(result.diagnostics)) return result.diagnostics as Diagnostic[];
  if (!result.ok && Array.isArray(result.error?.diagnostics)) return result.error.diagnostics as Diagnostic[];
  return [];
}

function diagnosticsSummaryFrom(result: McpResultLike<unknown>, diagnostics: Diagnostic[]): DiagnosticsSummary {
  return isDiagnosticsSummary(result.diagnosticsSummary) ? result.diagnosticsSummary : summarizeDiagnostics(diagnostics);
}

function diagnosticNextActions(diagnostics: Diagnostic[]): unknown[] {
  return diagnostics
    .map((item) => (typeof item.details === "object" && item.details !== null ? (item.details as { nextAction?: unknown }).nextAction : undefined))
    .filter((item): item is unknown => item !== undefined);
}

function envelopeExtras(result: { patch?: unknown; mutation?: unknown; indexSync?: unknown; rollupSync?: unknown }): Record<string, unknown> {
  const extras: Record<string, unknown> = {};
  if ("patch" in result && result.patch !== undefined) extras.patch = result.patch;
  if ("mutation" in result && result.mutation !== undefined) extras.mutation = result.mutation;
  if ("indexSync" in result && result.indexSync !== undefined) extras.indexSync = result.indexSync;
  if ("rollupSync" in result && result.rollupSync !== undefined) extras.rollupSync = result.rollupSync;
  return extras;
}

function carriesDiagnostics(value: unknown): boolean {
  return typeof value === "object" && value !== null && Array.isArray((value as { diagnostics?: unknown }).diagnostics);
}

export function mcpSuccess<T>(value: T, diagnostics: Diagnostic[] = [], metadata: Record<string, unknown> = {}): unknown {
  const diagnosticsSummary = summarizeDiagnostics(diagnostics);
  // @req FR-MCP-070 AC-1 — a value that already lists the entries is their one copy; repeating them at
  // top level made a read response carry them three times.
  if (carriesDiagnostics(value)) return { ok: true, value, diagnosticsSummary, ...metadata };
  return { ok: true, value, diagnostics, diagnosticsSummary, ...metadata };
}

export function mcpFailure(
  code: string,
  message: string,
  options: { diagnostics?: Diagnostic[]; recovery?: McpRecoveryHint; metadata?: Record<string, unknown> } = {}
): unknown {
  const diagnostics = options.diagnostics ?? [];
  const nextActions = diagnosticNextActions(diagnostics);
  return {
    ok: false,
    error: { code, message },
    diagnostics,
    diagnosticsSummary: summarizeDiagnostics(diagnostics),
    ...(nextActions.length > 0 ? { nextActions } : {}),
    ...(options.recovery ? { recovery: options.recovery } : {}),
    ...(options.metadata ?? {})
  };
}

export function resultToMcp<T>(result: McpResultLike<T>): unknown {
  const diagnostics = diagnosticsFrom(result);
  const diagnosticsSummary = diagnosticsSummaryFrom(result, diagnostics);
  const extras = envelopeExtras(result);
  if (result.ok) return { ok: true, value: result.value, diagnostics, diagnosticsSummary, ...extras };
  const error = result.error ?? { code: "ERROR", message: "Unknown error" };
  const staleGuard = "staleGuard" in error ? error.staleGuard : undefined;
  const lock = "lock" in error ? error.lock : undefined;
  const nextActions = diagnosticNextActions(diagnostics);
  return {
    ok: false,
    error: { ...toStructuredError(error), ...(lock !== undefined ? { lock } : {}) },
    diagnostics,
    diagnosticsSummary,
    ...(nextActions.length > 0 ? { nextActions } : {}),
    ...(lock !== undefined ? { lock, recovery: { tool: "retry_mutation", message: "Retry after the SRS lock expires or rerun with ignoreLock when deliberately bypassing only the SRS lock." } } : {}),
    ...(staleGuard !== undefined ? { staleGuard, recovery: { tool: "retry_mutation", message: String((staleGuard as { retry?: unknown }).retry ?? "Retry the mutation.") } } : {}),
    ...extras
  };
}
