import { SAFETY_BYPASS_OPTION_HELP } from "../safety-bypass-options.js";
import { InvalidArgumentError, Option, type Command } from "commander";
import { resolveProjectRoot } from "../../core/project-root.js";
import { TARGET_STATUSES_SENTENCE, TARGET_TYPES_SENTENCE } from "../../core/target-types.js";
import { initProject } from "../../core/bootstrap/init-project.js";
import { upgradeProject } from "../../core/bootstrap/upgrade-project.js";
import { removeProject } from "../../core/bootstrap/remove-project.js";
import { mutationFail } from "../../core/mutation/guards.js";
import { ACCEPT_MENTIONS_OPTION_NOTE, REQUIREMENT_ID_OPTION_NOTE } from "../../core/mutation/requirement-id-availability.js";
import { updateStatus, restore } from "../../core/mutation/update-status.js";
import { updateStability } from "../../core/mutation/update-stability.js";
import { APPENDED_NOTE_DATE_RULE, appendSectionNote } from "../../core/mutation/append-section-note.js";
import { AC_ID_OPTION_NOTE, appendAcceptanceCriterion, setAcceptanceCriteriaChecked, editAcceptanceCriteria } from "../../core/mutation/check-ac.js";
import { addVerificationEvidence, EVIDENCE_ROW_EDIT_NOTE } from "../../core/mutation/add-evidence.js";
import { LOCAL_REFERENCE_FORMS } from "../../core/parser/file-references.js";
import { addTraceLink, setSupersede } from "../../core/mutation/add-trace.js";
import { addRequirement } from "../../core/mutation/add-requirement.js";
import { registerTarget, setActiveTarget, setTargetDescription } from "../../core/mutation/set-active-target.js";
import { setTargetGoal } from "../../core/mutation/set-target-goal.js";
import { setTargetStatus } from "../../core/mutation/set-target-status.js";
import { addCompletedWork } from "../../core/mutation/add-completed-work.js";
import { syncIndexRollups } from "../../core/mutation/sync-index.js";
import { editRequirementTableRows, replaceAcceptanceCriteria, ROW_OPERATIONS_SHAPE, updateRequirementFields } from "../../core/mutation/edit-requirement.js";
import { updateField, type UpdateFieldName } from "../../core/mutation/update-field.js";
import { retargetSelection } from "../../core/mutation/retarget.js";
import { supersedeRequirement } from "../../core/mutation/supersede-requirement.js";
import { scaffoldScope } from "../../core/mutation/scaffold-scope.js";
import { registerScopes } from "../../core/mutation/register-scopes.js";
import { renameScope } from "../../core/mutation/rename-scope.js";
import { renameTarget } from "../../core/mutation/rename-target.js";
import { expireAcceptanceCriterion } from "../../core/mutation/expire-ac.js";
import { markAcceptanceCriterionNonTest, unmarkAcceptanceCriterionNonTest } from "../../core/mutation/non-test-ac.js";
import { addRelatedDoc } from "../../core/mutation/add-related-doc.js";
import { addChangeNote } from "../../core/mutation/add-change-note.js";
import { validateReportPathToken } from "../../core/completed-work/report-paths.js";
import type { CliContext } from "../command.js";
import type { RequirementStatus, RequirementType } from "../../core/types.js";
import { writeHuman, writeJson } from "../formatters.js";
import { parseDate } from "../option-parsers.js";
import { runAgentCli } from "../agent-cli-runner.js";
import { markMutationCommands } from "../input-json.js";
import { CHANGE_NOTE_STRING_EXAMPLE } from "../../core/mutation/seed-rows.js";
import { acceptedSectionsText } from "../../core/rules/section-allowlist.js";

/** @req IR-CLI-106 AC-1 — one description for the flag on `init` and on `upgrade`. */
const PROJECT_INSTALL_HELP =
  "onboard at project scope as 4.1.0 did: kiwi skill copies in .claude/skills and .agents/skills, and the MCP server in .mcp.json, with no agent CLI run (the default is global skills and a user-scope registration)";

async function rootFrom(options: { root?: string }) {
  return resolveProjectRoot(process.cwd(), options.root);
}

function output(context: CliContext, commandOptions: { json?: boolean }, value: unknown): void {
  if (commandOptions.json) writeJson(context.io, value);
  else writeHuman(context.io, value);
}

function collect(value: unknown): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

function pushOption(value: string, previous: string[]): string[] {
  previous.push(value);
  return previous;
}

function pushReportPathOption(value: string, previous: string[]): string[] {
  const trimmed = value.trim();
  const issue = validateReportPathToken(trimmed);
  if (issue) throw new InvalidArgumentError(`invalid report path: ${issue.reason}`);
  previous.push(trimmed);
  return previous;
}

function parseEvidenceOptions(rows: string[]) {
  return rows.map((row) => {
    const [type = "test", reference = "", covers = "all", notes = "-"] = row.split("|");
    return { type, reference, covers, notes };
  });
}

function parseTraceOptions(rows: string[]) {
  return rows.map((row) => {
    const [type = "Requirement", reference = "", relation = "related_to", notes = "-"] = row.split("|");
    return { type, reference, relation, notes };
  });
}

function parseJsonArrayOption(value: string, label: string): unknown[] {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed)) throw new InvalidArgumentError(`${label} must be a JSON array`);
  return parsed;
}

function parseRequirementIds(value?: string): string[] {
  return typeof value === "string" ? value.split(",").map((id) => id.trim()).filter(Boolean) : [];
}

/**
 * `--dry-run` for a command that writes only under `--apply`. The two contradict each other, so
 * commander refuses the pair as a usage error before the mutation runs, rather than one silently
 * winning. @req IR-CLI-110 AC-1 / IR-CLI-112 AC-4
 */
function dryRunAgainstApply(): Option {
  return new Option("--dry-run", "preview only; the default unless --apply is given").conflicts("apply");
}

export function registerMutationCommands(command: Command, context: CliContext): void {
  // Everything this function registers is a mutation command, so the --input-json / --help --json
  // set is taken from the tree around the call rather than restated as a list. A command added
  // below — including one produced by a loop, like check-ac — is covered without a second edit.
  // @req IR-CLI-101
  const before = new Set(command.commands.map((sub) => sub.name()));
  command
    .command("init")
    .option("--target <target>")
    .option("--scope <scope>")
    .option("--force", SAFETY_BYPASS_OPTION_HELP.initOverwrite)
    .option("--no-skills", "skip installing the bundled kiwi skills")
    .option("--no-mcp", "skip registering the SpecKiwi MCP server (user scope, or .mcp.json under --project-install)")
    .option("--project-install", PROJECT_INSTALL_HELP)
    .option("-g, --global", "with --project-install, also install/update the bundled kiwi skills in each present agent's global skills directory")
    .option("--dry-run", "preview all init steps without writing to the filesystem")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const root = await resolveProjectRoot(process.cwd(), command.opts().root ?? process.cwd());
      const result = await initProject(root, {
        ...(typeof options.target === "string" ? { target: options.target } : {}),
        ...(typeof options.scope === "string" ? { scope: options.scope } : {}),
        force: Boolean(options.force),
        installSkills: options.skills !== false,
        installSkillsGlobal: Boolean(options.global),
        registerMcp: options.mcp !== false,
        ...(options.projectInstall ? { projectInstall: true } : {}),
        agentCli: runAgentCli,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req IR-CLI-088 — the migration init deliberately does not perform. It performs by default and
  // `--dry-run` prints the plan, matching `init`, the sibling this command delegates to. Under the
  // superseded IR-CLI-076 the bare command planned, and a plan naming every repair reads enough like
  // a performed run that an operator concludes the migration happened when nothing was written.
  command
    .command("upgrade")
    .option("--dry-run", "print the plan and write nothing")
    .option("--apply", "perform the plan; the default, accepted so callers written against IR-CLI-076 keep working")
    .option("--no-skills", "skip refreshing the bundled kiwi skills")
    .option("--no-mcp", "skip refreshing the SpecKiwi MCP registration (user scope, or .mcp.json under --project-install)")
    .option("--project-install", PROJECT_INSTALL_HELP)
    // @req IR-CLI-095 — additive, exactly as on `init`: the project migration still runs and the
    // global skills are refreshed as well. `remove` deliberately reads `-g` the other way, and says so.
    .option("-g, --global", "with --project-install, also refresh the bundled kiwi skills in each present agent's global skills directory")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      // Refused rather than settled by precedence: whichever way it resolved, half the callers would
      // get the run they did not ask for, and one of those two mistakes writes to the workspace.
      if (options.dryRun === true && options.apply === true) {
        output(
          context,
          { json: options.json || command.opts().json },
          mutationFail("USAGE", "--apply and --dry-run ask for opposite runs; pass at most one of them")
        );
        command.setOptionValue("exitCode", 5);
        return;
      }
      // `rootFrom`, not init's `cwd ?? cwd` form: an explicit root skips discovery entirely, so that
      // form would treat any subdirectory as the project and scaffold a second project inside it.
      // Scaffolding in cwd is init's intended semantic; a migration must find the existing project.
      const result = await upgradeProject(await rootFrom(command.opts()), {
        apply: options.dryRun !== true,
        installSkills: options.skills !== false,
        registerMcp: options.mcp !== false,
        ...(options.global ? { installSkillsGlobal: true } : {}),
        ...(options.projectInstall ? { projectInstall: true } : {}),
        agentCli: runAgentCli,
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req IR-CLI-096 — no default mode, and `-g` reads the opposite way to `init -g`.
  //
  // Both choices are the destructive-command reading of a rule the two shipped precedents disagree
  // about. `upgrade` performs by default because its worst misreading was that nothing happened;
  // `skills mirror` refuses a bare invocation because its destructive branch would otherwise be
  // reachable by a dropped flag. What removal deletes lives outside git or untracked, so a forgotten
  // flag here is not recoverable — and `-g` selects the global scope rather than adding it, because
  // when the flag is misread the version that removes less is the one to be wrong about.
  command
    .command("remove")
    .description("Remove what `speckiwi init` wired into this project (never your requirements)")
    .argument("[unsupported...]", "not accepted; see --help")
    .option("--dry-run", "print the plan and write nothing")
    .option("--apply", "perform the removal")
    .option("-g, --global", "remove the installed agents' global kiwi skills INSTEAD OF this project's (init -g adds the global scope; here it replaces it)")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (unsupported: string[], options) => {
      const json = options.json || command.opts().json;
      // Every neighbouring top-level command takes a requirement id, and `supersede --old <id>` even
      // describes itself as discarding one. `speckiwi remove FR-CLI-001` will be typed.
      if (unsupported.length > 0) {
        output(
          context,
          { json },
          mutationFail(
            "USAGE",
            `remove takes no arguments; it removes this project's speckiwi wiring, not a requirement. To discard a requirement use \`speckiwi supersede --old ${unsupported[0]}\`.`
          )
        );
        command.setOptionValue("exitCode", 2);
        return;
      }
      if (options.dryRun === true && options.apply === true) {
        output(context, { json }, mutationFail("USAGE", "--apply and --dry-run ask for opposite runs; pass at most one of them"));
        command.setOptionValue("exitCode", 5);
        return;
      }
      if (options.dryRun !== true && options.apply !== true) {
        output(
          context,
          { json },
          mutationFail("REMOVE_MODE_REQUIRED", "remove has no default: pass --dry-run to read the plan, or --apply to perform the removal")
        );
        command.setOptionValue("exitCode", 2);
        return;
      }
      const result = await removeProject(await rootFrom(command.opts()), {
        apply: options.apply === true,
        scope: options.global ? "global" : "project",
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
      // @req IR-CLI-096 AC-7 — a kept path means the removal did not finish. Exiting 0 here teaches a
      // caller the tool is gone, and the next thing they do is uninstall the package that could have
      // finished the job.
      else if (result.value && !result.value.complete) command.setOptionValue("exitCode", 5);
    });

  command
    .command("sync-index")
    .option("--expected-sha256 <sha>")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const result = await syncIndexRollups(await rootFrom(command.opts()), {
        ...(typeof options.expectedSha256 === "string" ? { expectedSha256: options.expectedSha256 } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("update-status")
    .argument("<id>")
    .argument("<status>")
    .option("--reason <text>", "Append a Change Notes row with the given reason (SRS-MD-Rules v1.1.0 §30.3)")
    .option("--confirm-discard-verified", "override the verified-regression guard when the status is discarded")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, status, options) => {
      // @req IR-CLI-103 AC-1
      const result = await updateStatus(await rootFrom(command.opts()), {
        id,
        status,
        ...(typeof options.reason === "string" ? { reason: options.reason } : {}),
        ...(options.confirmDiscardVerified === true ? { confirmDiscardVerified: options.confirmDiscardVerified } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("update-stability")
    .argument("<id>")
    .argument("<stability>")
    .option("--reason <text>", "Append a Change Notes row with the given reason")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, stability, options) => {
      const result = await updateStability(await rootFrom(command.opts()), {
        id,
        stability,
        ...(typeof options.reason === "string" ? { reason: options.reason } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("append-note")
    // @req IR-CLI-122 AC-3 — the name says append; the description says it also replaces a section.
    .description("append a note to a requirement section, or replace the whole section body with --mode replace (--section rationale --mode replace rewrites the Rationale)")
    .argument("<id>")
    .requiredOption("--section <section>", acceptedSectionsText())
    .requiredOption("--text <text>", `append: one note, max 500 UTF-16 code units; ${APPENDED_NOTE_DATE_RULE}; replace: the whole section body, uncapped, written as given`)
    .option("--mode <mode>", "append (default) or replace; any other value is refused. A replace that removes an item needs --confirm-replace; --dry-run shows removedItems and removedLines first")
    .option("--confirm-replace", "let a replace remove the items its dry run reports; refused with append")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await appendSectionNote(await rootFrom(command.opts()), {
        id,
        section: options.section,
        text: options.text,
        // The assertion is a claim about the type, not a check: `--mode` is free text here, unlike
        // the MCP enum. appendSectionNote rejects an unrecognised value rather than falling through
        // to `replace`, which is what makes passing it on safe. @req FR-NODE-202 AC-7
        ...(typeof options.mode === "string" ? { mode: options.mode as "append" | "replace" } : {}),
        ...(options.confirmReplace ? { confirmReplace: true } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("edit-requirement")
    // @req IR-CLI-126 AC-1 — the options are scalar fields only; the description names the route for a prose section.
    .description("edit the scalar fields of a requirement; rewrite a prose section such as the Rationale with append-note --section <section> --mode replace")
    .argument("<id>")
    .option("--title <title>")
    .option("--statement <statement>")
    .option("--priority <priority>")
    .option("--risk <risk>")
    .option("--tags <csv>")
    .option("--related-docs <csv>")
    .option("--verification-method <method>")
    .option("--github-issue <url>")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await updateRequirementFields(await rootFrom(command.opts()), {
        id,
        ...(typeof options.title === "string" ? { title: options.title } : {}),
        ...(typeof options.statement === "string" ? { statement: options.statement } : {}),
        ...(typeof options.priority === "string" ? { priority: options.priority } : {}),
        ...(typeof options.risk === "string" ? { risk: options.risk } : {}),
        ...(typeof options.tags === "string" ? { tags: options.tags.split(",").map((item: string) => item.trim()).filter(Boolean) } : {}),
        ...(typeof options.relatedDocs === "string" ? { relatedDocs: options.relatedDocs.split(",").map((item: string) => item.trim()).filter(Boolean) } : {}),
        ...(typeof options.verificationMethod === "string" ? { verificationMethod: options.verificationMethod } : {}),
        ...(typeof options.githubIssue === "string" ? { githubIssue: options.githubIssue } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("replace-acceptance-criteria")
    .argument("<id>")
    .requiredOption("--items <json>", "JSON array of {text, checked?}")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await replaceAcceptanceCriteria(await rootFrom(command.opts()), {
        id,
        items: parseJsonArrayOption(options.items, "items") as Array<{ text: string; checked?: boolean }>,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("edit-requirement-table-rows")
    .argument("<id>")
    .requiredOption("--section <section>", "verification_evidence, trace_links or change_notes")
    .requiredOption("--operations <json>", `JSON array of row operations. ${ROW_OPERATIONS_SHAPE}`)
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await editRequirementTableRows(await rootFrom(command.opts()), {
        id,
        section: options.section,
        operations: parseJsonArrayOption(options.operations, "operations") as never,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("set-active-target")
    .argument("<target>")
    .option("--create", "register the target in Target Map when missing")
    .option("--type <type>", `target type when --create is used: ${TARGET_TYPES_SENTENCE}`)
    .option("--description <text>", "target description when --create registers the target; refused for a registered target (use set-target-description)")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (target, options) => {
      const result = await setActiveTarget(await rootFrom(command.opts()), {
        target,
        create: Boolean(options.create),
        ...(typeof options.type === "string" ? { targetType: options.type } : {}),
        ...(typeof options.description === "string" ? { description: options.description } : {}),
        dryRun: Boolean(options.dryRun),
        ignoreLock: Boolean(options.ignoreLock)
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req FR-NODE-276 AC-2 — the MCP tool set_target_description is the normal path for an agent
  // (target-scoped SRS mutations go through MCP); this command is its CLI form.
  command
    .command("set-target-description")
    .argument("<target>")
    .requiredOption("--description <text>", "the new Target Map description of a registered target")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (target: string, options) => {
      const result = await setTargetDescription(await rootFrom(command.opts()), {
        target,
        description: options.description,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req IR-CLI-116 — CLI-only: registering an unregistered target is the one target-scoped mutation
  // the root instructions allow through the CLI.
  command
    .command("register-target")
    .argument("<target>")
    .option("--type <type>", `target type: ${TARGET_TYPES_SENTENCE}`)
    .option("--description <text>", "target description")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (target, options) => {
      const result = await registerTarget(await rootFrom(command.opts()), {
        target,
        ...(typeof options.type === "string" ? { targetType: options.type } : {}),
        ...(typeof options.description === "string" ? { description: options.description } : {}),
        dryRun: Boolean(options.dryRun),
        ignoreLock: Boolean(options.ignoreLock)
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req IR-CLI-081 — CLI-only, on the precedent `upgrade` set: marking a target released is a
  // release decision, author-owned rather than agent-owned.
  command
    .command("set-target-status")
    .argument("<target>")
    .argument("<status>", `target status: ${TARGET_STATUSES_SENTENCE}`)
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (target: string, status: string, options) => {
      const result = await setTargetStatus(await rootFrom(command.opts()), {
        target,
        status,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("set-target-goal")
    .argument("<target>")
    .requiredOption("--goal <text>", "goal text (max 500 UTF-16 code units)")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (target, options) => {
      const result = await setTargetGoal(await rootFrom(command.opts()), {
        target,
        goal: options.goal,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("add-completed-work")
    .requiredOption("--date <date>", "completion date as YYYY-MM-DD", parseDate)
    .requiredOption("--summary <summary>")
    .option("--target <target>")
    .option("--scope <scope>")
    .option("--requirements <ids>")
    .option("--report <path>", "completion report path; repeatable, stored comma-separated; forbids absolute paths, traversal, URL schemes, backslash, pipe, comma, newline, and #", pushReportPathOption, [])
    .option("--allow-incomplete", "allow historical or incomplete Completed Work Log references")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const result = await addCompletedWork(await rootFrom(command.opts()), {
        date: options.date,
        summary: options.summary,
        ...(typeof options.target === "string" ? { target: options.target } : {}),
        ...(typeof options.scope === "string" ? { scope: options.scope } : {}),
        requirementIds: parseRequirementIds(options.requirements),
        reportPaths: collect(options.report),
        allowIncomplete: Boolean(options.allowIncomplete),
        dryRun: Boolean(options.dryRun),
        ignoreLock: Boolean(options.ignoreLock)
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  for (const [name, checked] of [
    ["check-ac", true],
    ["uncheck-ac", false]
  ] as const) {
    command
      .command(name)
      .argument("<id>")
      .argument("[acIds...]")
      .option("--all")
      .option("--dry-run")
      .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
      .option("--json")
      .action(async (id, acIds, options) => {
        const result = await setAcceptanceCriteriaChecked(await rootFrom(command.opts()), {
          id,
          acIds: options.all ? ["all"] : collect(acIds),
          checked,
          ...(options.dryRun ? { dryRun: true } : {}),
          ...(options.ignoreLock ? { ignoreLock: true } : {})
        });
        output(context, { json: options.json || command.opts().json }, result);
        if (!result.ok) command.setOptionValue("exitCode", 5);
      });
  }

  command
    .command("add-evidence")
    .description(`add one Verification Evidence row to a requirement. ${EVIDENCE_ROW_EDIT_NOTE}`)
    .argument("<id>")
    .requiredOption("--type <type>")
    .option("--reference <reference>", `a local path is written relative to the project root as ${LOCAL_REFERENCE_FORMS}; several references are separated by ;`)
    .option("--ref <reference>", "alias for --reference")
    .option("--covers <covers>")
    .option("--notes <notes>")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const reference = options.reference ?? options.ref;
      if (!reference) command.error("required option '--reference <reference>' not specified", { exitCode: 2 });
      const result = await addVerificationEvidence(await rootFrom(command.opts()), {
        id,
        type: options.type,
        reference,
        covers: options.covers,
        notes: options.notes,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("add-trace")
    .argument("<id>")
    .requiredOption("--type <type>")
    .option("--reference <reference>")
    .option("--ref <reference>", "alias for --reference")
    .requiredOption("--relation <relation>")
    .option("--notes <notes>")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const reference = options.reference ?? options.ref;
      if (!reference) command.error("required option '--reference <reference>' not specified", { exitCode: 2 });
      const result = await addTraceLink(await rootFrom(command.opts()), {
        id,
        type: options.type,
        reference,
        relation: options.relation,
        notes: options.notes,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("add-requirement")
    .requiredOption("--type <type>")
    // @req FR-NODE-324 AC-3
    .requiredOption("--scope <scope>", "scope prefix from the index Scope Map, such as USAGE; not the scope name")
    .option("--target <target>")
    .option("--requirement-id <id>", `a free Requirement ID to use instead of the next one; checked against this checkout only. ${REQUIREMENT_ID_OPTION_NOTE}`)
    // @req FR-NODE-353 AC-6
    .option("--accept-mention <file:line>", `with --requirement-id only; repeatable: ${ACCEPT_MENTIONS_OPTION_NOTE}`, pushOption, [])
    .requiredOption("--title <title>")
    .option("--statement <statement>")
    .option("--requirement <requirement>")
    .option("--ac <criterion>", "acceptance criterion; repeatable", pushOption, [])
    .option("--checked-ac <criterion>", "checked AC id or text; repeatable", pushOption, [])
    .option("--status <status>")
    .option("--priority <priority>")
    .option("--tags <tags>")
    .option("--risk <risk>")
    .option("--stability <stability>")
    .option("--verification-method <method>")
    .option("--github-issue <issue>")
    .option("--related-docs <doc>", "related Markdown link; repeatable", pushOption, [])
    .option("--rationale <text>")
    .option("--implementation-notes <text>")
    .option("--research <text>")
    .option("--change-notes <text>", `change note as the string "date | change | reason" with a YYYY-MM-DD date, e.g. ${CHANGE_NOTE_STRING_EXAMPLE}`)
    .option("--evidence <row>", "evidence as type|reference|covers|notes; repeatable", pushOption, [])
    .option("--trace <row>", "trace as type|reference|relation|notes; repeatable", pushOption, [])
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const statement = options.requirement ?? options.statement;
      if (!statement) {
        command.error("required option '--requirement <requirement>' or '--statement <statement>' not specified", { exitCode: 2 });
      }
      const result = await addRequirement(await rootFrom(command.opts()), {
        type: options.type,
        scope: options.scope,
        ...(typeof options.target === "string" ? { target: options.target } : {}),
        ...(typeof options.requirementId === "string" ? { requirementId: options.requirementId } : {}),
        ...(collect(options.acceptMention).length > 0 ? { acceptMentions: collect(options.acceptMention) } : {}),
        title: options.title,
        statement,
        acceptanceCriteria: collect(options.ac),
        checkedAcceptanceCriteria: collect(options.checkedAc),
        status: options.status,
        priority: options.priority,
        tags: typeof options.tags === "string" ? options.tags.split(",").map((tag: string) => tag.trim()).filter(Boolean) : [],
        risk: options.risk,
        stability: options.stability,
        verificationMethod: options.verificationMethod,
        githubIssue: options.githubIssue,
        relatedDocs: collect(options.relatedDocs),
        rationale: options.rationale,
        implementationNotes: options.implementationNotes,
        research: options.research,
        changeNotes: options.changeNotes,
        changeNotesSurface: "cli",
        evidence: parseEvidenceOptions(collect(options.evidence)),
        trace: parseTraceOptions(collect(options.trace)),
        dryRun: Boolean(options.dryRun),
        ignoreLock: Boolean(options.ignoreLock)
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });


  command
    .command("edit-ac")
    .argument("<id>")
    .argument("<acId>")
    .requiredOption("--text <text>", "new acceptance criterion text")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, acId, options) => {
      const result = await editAcceptanceCriteria(await rootFrom(command.opts()), {
        id,
        acId,
        text: options.text,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req FR-MCP-072 AC-2 · FR-MCP-078 AC-1 AC-5
  command
    .command("append-ac")
    .argument("<id>")
    .requiredOption("--text <text>", "the new acceptance criterion text")
    .option("--ac-id <id>", `the criterion number to use instead of the next one, such as AC-9 that parallel branches reserved; refused when the block holds it, expired included. ${AC_ID_OPTION_NOTE}`)
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await appendAcceptanceCriterion(await rootFrom(command.opts()), {
        id,
        text: options.text,
        ...(options.acId !== undefined ? { acId: options.acId } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("add-related-doc")
    .argument("<id>")
    .requiredOption("--link <link>", "Related Docs reference to append")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await addRelatedDoc(await rootFrom(command.opts()), {
        id,
        reference: options.link,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("add-change-note")
    .argument("<id>")
    .requiredOption("--change <change>")
    .requiredOption("--reason <reason>")
    .option("--date <date>", "change-note date as YYYY-MM-DD (defaults to today)", parseDate)
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await addChangeNote(await rootFrom(command.opts()), {
        id,
        ...(typeof options.date === "string" ? { date: options.date } : {}),
        change: options.change,
        reason: options.reason,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("update-field")
    .argument("<id>")
    .requiredOption("--field <field>", "priority | risk | title | target | verification-method | type | scope")
    .requiredOption("--value <value>")
    .option("--apply", "apply a type/scope migration (still requires --confirm)")
    .option("--confirm", "confirm sign-off for a type/scope migration write")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const dryRun = options.dryRun ? true : options.apply ? false : undefined;
      const result = await updateField(await rootFrom(command.opts()), {
        id,
        field: options.field as UpdateFieldName,
        value: options.value,
        signOff: Boolean(options.confirm),
        ...(dryRun !== undefined ? { dryRun } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("retarget")
    .option("--from <target>", "source target whose requirements are moved; required unless --id names them")
    .requiredOption("--to <target>", "destination target")
    .requiredOption("--reason <text>")
    .option("--scope <scope>", "limit the move set to a scope prefix")
    .option("--status <status>", "limit the move set to a status")
    .option("--type <type>", "limit the move set to a requirement type")
    .option("--id <id>", "explicit requirement id to move; repeatable", pushOption, [])
    .option("--exclude <id>", "requirement id to exclude; repeatable", pushOption, [])
    .option("--apply")
    .addOption(dryRunAgainstApply())
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options, sub: Command) => {
      const explicitIds = collect(options.id);
      // @req IR-CLI-112 AC-3 — a single requirement is named by --id alone; --from selects a set.
      if (explicitIds.length === 0 && typeof options.from !== "string") {
        sub.error("error: retarget needs --from <target> or at least one --id <id>", { exitCode: 2, code: "commander.missingMandatoryOptionValue" });
      }
      // @req FR-MCP-073 AC-3 — the selection and its refusals are the core function MCP calls too.
      const result = await retargetSelection(await rootFrom(command.opts()), {
        ...(typeof options.from === "string" ? { from: options.from } : {}),
        to: options.to,
        reason: options.reason,
        ...(typeof options.scope === "string" ? { scope: options.scope } : {}),
        ...(typeof options.status === "string" ? { status: options.status } : {}),
        ...(typeof options.type === "string" ? { type: options.type } : {}),
        ids: explicitIds,
        exclude: collect(options.exclude),
        dryRun: options.apply !== true,
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) {
        command.setOptionValue("exitCode", 5);
      } else if (result.value?.items?.some((item) => item.skipReason === "target-not-registered")) {
        command.setOptionValue("exitCode", 5);
      }
    });

  command
    .command("supersede")
    .requiredOption("--old <id>", "requirement to supersede and discard")
    .requiredOption("--new-title <title>", "successor requirement title")
    .requiredOption("--new-statement <statement>", "successor requirement statement")
    .requiredOption("--scope <scope>", "successor scope prefix")
    .option("--type <type>", "successor requirement type")
    .option("--target <target>", "successor target (defaults to Active Target)")
    .option("--successor <id>", "intended successor identity for the self-reference guard")
    .option("--ac <criterion>", "successor acceptance criterion; repeatable", pushOption, [])
    .option("--reason <text>")
    .option("--apply")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--confirm-discard-verified", "override the verified-regression guard when discarding the old requirement")
    .option("--json")
    .action(async (options) => {
      const acceptanceCriteria = collect(options.ac);
      const result = await supersedeRequirement(await rootFrom(command.opts()), {
        oldId: options.old,
        scope: options.scope,
        target: typeof options.target === "string" ? options.target : "",
        title: options.newTitle,
        statement: options.newStatement,
        acceptanceCriteria: acceptanceCriteria.length > 0 ? acceptanceCriteria : [`Successor of ${options.old}.`],
        // @req IR-CLI-087 — the caller's choice, not a constant. This was the literal `true`, which
        // made the verified-regression guard unreachable from the CLI: the same supersede was guarded
        // through MCP and unguarded here, and there was no flag to ask for the guarded behaviour.
        confirmDiscardVerified: options.confirmDiscardVerified === true,
        // @req FR-NODE-176 — `--type` was declared by this command and by the ToolSpec registry and
        // then dropped here, so every CLI supersede minted a `functional` successor whatever it said.
        ...(typeof options.type === "string" ? { type: options.type as RequirementType } : {}),
        ...(typeof options.successor === "string" ? { successorId: options.successor } : {}),
        ...(typeof options.reason === "string" ? { reason: options.reason } : {}),
        dryRun: options.dryRun === true || options.apply !== true
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("set-supersede")
    .argument("<id>")
    .option("--supersedes <id>", "write the Supersedes metadata field")
    .option("--superseded-by <id>", "write the Superseded By metadata field")
    .option("--sync-trace", "also insert the matching Trace Link row")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await setSupersede(await rootFrom(command.opts()), {
        id,
        ...(typeof options.supersedes === "string" ? { supersedes: options.supersedes } : {}),
        ...(typeof options.supersededBy === "string" ? { supersededBy: options.supersededBy } : {}),
        ...(options.syncTrace ? { syncTrace: true } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  command
    .command("restore")
    .argument("<id>")
    .option("--to <status>", "active status to restore to (defaults to planned)")
    .option("--reason <text>")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, options) => {
      const result = await restore(await rootFrom(command.opts()), {
        id,
        reason: typeof options.reason === "string" ? options.reason : "",
        ...(typeof options.to === "string" ? { status: options.to as RequirementStatus } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });


  command
    .command("scaffold-scope")
    .argument("<name>", "scope name or name:PREFIX")
    .option("--apply", "create the scope file and register the index rows")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (name, options) => {
      const separator = name.indexOf(":");
      const scopeName = separator >= 0 ? name.slice(0, separator) : name;
      const prefix = separator >= 0 ? name.slice(separator + 1) : scopeName.slice(0, 4).toUpperCase();
      const result = await scaffoldScope(await rootFrom(command.opts()), {
        name: scopeName,
        prefix,
        apply: Boolean(options.apply) && options.dryRun !== true,
        // @req IR-CLI-078 — the mutation reads ignoreLock but nothing supplied it, so a held lock left
        // this one mutation with no way through where it previously took no lock at all.
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req IR-CLI-110 — moves a scope document and rewrites both index sections. Like scaffold-scope it
  // previews unless --apply is given.
  command
    .command("rename-scope")
    .requiredOption("--from <document>", "scope document file name under docs/spec, `.srs.md` optional")
    .requiredOption("--to <NN.slug>", "new file name as NN.slug, `.srs.md` optional")
    .option("--apply", "move the document and rewrite the index")
    .addOption(dryRunAgainstApply())
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const result = await renameScope(await rootFrom(command.opts()), {
        from: options.from,
        to: options.to,
        apply: options.apply === true,
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req IR-CLI-112 AC-1 / AC-2 / AC-4 — a rename touches many files, so writing is the --apply choice.
  command
    .command("rename-target")
    .requiredOption("--from <target>", "registered target to rename")
    .requiredOption("--to <target>", "new target name, not yet registered")
    .option("--apply", "rewrite every site that names the old target")
    .addOption(dryRunAgainstApply())
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const result = await renameTarget(await rootFrom(command.opts()), {
        from: options.from,
        to: options.to,
        dryRun: options.apply !== true,
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req FR-NODE-243 AC-6
  command
    .command("expire-ac")
    .argument("<id>")
    .argument("<acId>", "the live criterion to expire, e.g. AC-2")
    .requiredOption("--reason <text>", "why the criterion no longer holds; recorded in Change Notes")
    .option("--successor <id>", "an existing requirement that now carries the behaviour")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (id, acId, options) => {
      const result = await expireAcceptanceCriterion(await rootFrom(command.opts()), {
        id,
        acId,
        reason: options.reason,
        ...(typeof options.successor === "string" ? { successor: options.successor } : {}),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  // @req FR-NODE-315 AC-1 AC-3 AC-5
  for (const [name, mutate, help] of [
    ["mark-ac-non-test", markAcceptanceCriterionNonTest, "why this repository's automated tests cannot check it; recorded in Change Notes"],
    ["unmark-ac-non-test", unmarkAcceptanceCriterionNonTest, "why it goes back to test citation; recorded in Change Notes"]
  ] as const) {
    command
      .command(name)
      .argument("<id>")
      .argument("<acId>", "the live criterion, e.g. AC-2")
      .requiredOption("--reason <text>", help)
      .option("--dry-run")
      .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
      .option("--json")
      .action(async (id, acId, options) => {
        const result = await mutate(await rootFrom(command.opts()), {
          id,
          acId,
          reason: options.reason,
          ...(options.dryRun ? { dryRun: true } : {}),
          ...(options.ignoreLock ? { ignoreLock: true } : {})
        });
        output(context, { json: options.json || command.opts().json }, result);
        if (!result.ok) command.setOptionValue("exitCode", 5);
      });
  }

  command
    .command("register-scopes")
    .option("--apply", "insert the planned Scope Map rows")
    .option("--dry-run")
    .option("--ignore-lock", SAFETY_BYPASS_OPTION_HELP.mutationLock)
    .option("--json")
    .action(async (options) => {
      const result = await registerScopes(await rootFrom(command.opts()), {
        apply: Boolean(options.apply),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.ignoreLock ? { ignoreLock: true } : {})
      });
      output(context, { json: options.json || command.opts().json }, result);
      if (!result.ok) command.setOptionValue("exitCode", 5);
    });

  markMutationCommands(command.commands.filter((sub) => !before.has(sub.name())));
}
