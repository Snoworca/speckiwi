# SpecKiwi Agent Notes

Requirements are Markdown SRS documents under `docs/spec/`, entered through `docs/spec/00.index.md`. Use the SpecKiwi MCP tools; fall back to the `speckiwi` CLI only when MCP is unavailable. Never bypass the SRS-MD rules, keep a second requirements source, or edit generated JSON as if it were the requirements.

Rules: [SRS-MD-Rules-v2.7.0.md](docs/rule/SRS-MD-Rules-v2.7.0.md). An SDS, written only when the user asks for one, follows [SDS-MD-Rules-v2.6.0.md](docs/rule/SDS-MD-Rules-v2.6.0.md).

`AGENTS.md` and `CLAUDE.md` are the canonical root instruction files. Lowercase `agents.md` is kept as a compatibility mirror for tools that still discover it.

## Releases

This file does not track the active target: read it with MCP `get_active_target` (CLI `speckiwi active-target --json`).

- **5.0.0** (shipped 2026-11-03): `kiwi-review-fix-loop` keeps a finding only when a run proves it — a failing test, a reproduction, or command output. It drops observations that are not functional defects, carries an unproven functional defect as a residual for the user, and passes when no kept finding remains (FR-FLOW-203).
- **5.1.0** (next): `kiwi-prd` records the user's request in a PRD file under `docs/prd/`: the user's words verbatim, at least one intent item, and in-scope and exclusion items that each quote their source (FR-FLOW-204). When `kiwi-srs`, `kiwi-orchestrator`, `kiwi-wave-master`, `kiwi-tdd` or `kiwi-step` gets no PRD path and its input is not a PRD, it calls `kiwi-prd` first, and no SRS is changed until the user approves the PRD; only `--auto` may go on with a PRD marked unapproved. `kiwi-srs` then judges the SRS against the PRD: an in-scope item that no requirement accepts, or that one contradicts, fails; an ungrounded expansion is dropped or left to the user; filling a hole, resolving a contradiction or fixing a defect in the request is accepted with its basis recorded. The loop ends pass or fail instead of on severity labels, and ends `NEEDS_USER` while a residual or an unpassed round cap remains (FR-FLOW-205). `kiwi-review-fix-loop` adds at most 3 clean-code rounds that never block its pass; they are skipped when the user confirms a request for speed (under `--auto` without asking), or when the run has no regression test command (FR-FLOW-206).
- **5.2.0**: tool improvements — ranked search (BM25, Korean-aware), scope rename (renumbering only to repair SRS-W070), smaller MCP and CLI read diagnostics, PRD tools, acceptance-criterion expiry, target rename and requirement retarget (IR-CLI-112). SRS root merge was withdrawn: the team that asked for it merged by script.

When a tool lacks a capability the work needs, record the gap as SRS work under the next tool-improvement target (currently 5.11.1) before relying on a manual workaround.

## Verification intensity policy

Code, contracts, SRS acceptance criteria and safety boundaries get the full bar: a failing test before the change, a mutation that turns each new assertion red, and verification by an independent subagent. That verification ends where the loop below says; work no loop below covers ends at zero CRITICAL and zero HIGH findings.

- **Code review** (`kiwi-review-fix-loop`): passes at zero blocking kept findings; a finding counts only when a run proves it, and a recorded finding (a declared limit) does not block the pass. A run that still holds a blocking kept finding when it reaches its round cap or exceeds its token budget, or whose blocking findings are mostly caused by earlier rounds' fixes, stops as NEEDS_USER instead of passing.
- **Requirement-authoring loops**: from 5.1.0 `kiwi-srs` passes on its PRD verdict plus zero kept findings backed by evidence; `kiwi-srs-feasibility` and `kiwi-srs-sync` keep their zero-CRITICAL, zero-HIGH gate.
- **Agent instructions** (`SKILL.md`, shared contracts): mechanical drift checks always (`speckiwi skills mirror --check`, the skill tests). LLM review is delta-scoped, at most 2 rounds, and stops at zero HIGH-or-above on one independent pass. A section that gates a safety boundary or a contract gets the full bar.
- **Human prose** (README and similar): mechanical checks, then one delta-scoped LLM round; LOW findings may remain. A paragraph documenting a destructive command such as `--force` gets safety-boundary review.
- **Research notes** (`docs/research/**`): never LLM-reviewed. They are unverified working notes and say so at the top; a claim is re-checked against code when it becomes a requirement. Mechanical checks (the notice, links) still apply.
- **Comments**: `@req` references must resolve (mechanical); a why-comment on a safety gate is checked once at write time; a comment that restates the code is deleted.
- Stop on evidence, not round count: recorded CRITICAL and HIGH catches came from mutation testing and adversarial execution, not from extra uniform review rounds (research 19).

# SpecKiwi SRS workflow v1.17
Written by speckiwi 5.11.0.

This repository uses `docs/spec/` as the required source of truth for requirements.

SpecKiwi tool check (once per session, before the first SpecKiwi call):
1. Run `speckiwi --version`. If the command is not found, check `node --version`: SpecKiwi needs Node.js 22 or newer, so below 22 stop and report rather than changing the Node installation. Otherwise install the CLI with `npm install -g speckiwi@latest` and run `speckiwi --version` again; if the global install is refused, report it instead of retrying with elevated rights.
2. Compare the installed version with the `Written by` version above.
   - If the CLI is older, read `npm view speckiwi version` and run `npm install -g speckiwi@latest` only when that version is newer than the installed CLI; never install an older version over it. If npm has nothing newer, keep the installed CLI, report the difference, and run neither `speckiwi init` nor `speckiwi upgrade` with it: an older CLI rewrites this block, the rules documents and the agent setup back to its own version.
   - If the CLI is newer, this block, the rules documents and the skills are out of date: tell the user and propose `speckiwi upgrade`, show `speckiwi upgrade --dry-run` first, and upgrade only when the user agrees. It never edits requirements, but it rewrites AGENTS.md, CLAUDE.md and other tool-owned files and may remove the project's own skill copies and its `.mcp.json` speckiwi key. Those removals are changes to commit, after which each collaborator needs `speckiwi init` on their machine; `speckiwi upgrade --project-install` keeps the project copies instead.
3. If no directory from the working directory up to the git top level holds `docs/spec/00.index.md` and none exists elsewhere in the repository, the project has no SRS yet: propose `speckiwi init` at the git top level and run it only when the user agrees, showing `speckiwi init --dry-run` first, because init creates the SRS there, rewrites AGENTS.md and CLAUDE.md, writes git and agent hooks, installs the global skills and registers the MCP server at user scope. If no SpecKiwi MCP tools are listed in the session, propose the same `speckiwi init` — it registers the MCP server at user scope for Claude Code and Codex — run it only when the user agrees, then ask the user to restart the agent session; if init reports that registration as already present (`skipped`) while the SpecKiwi MCP tools are still missing, stop and report instead of running init again.
4. Every SpecKiwi MCP reply carries `mcpWorkspace.packageVersion`. If it differs from `speckiwi --version`, ask the user to restart the session once; if they still differ, report both versions before relying on behavior this block describes.

Before making any code, test, or documentation change, agents MUST:
1. Read `docs/spec/00.index.md`.
2. Find the relevant Requirement ID in the scope SRS files (MCP `search_requirements`, CLI `speckiwi search`). Search in both languages: put the words you would search for and their equivalents in the other language into the same query string (add English words to a Korean request; add Korean words to an English request or to a requirement you are writing in English).
3. Mention the Requirement ID in the work summary.
4. If no matching requirement exists, stop and ask whether to create/update an SRS requirement first.

Requirement metadata has two separate lifecycle fields:
- `Status` tracks implementation and verification progress.
- `Stability` tracks requirement maturity and change-control maturity.

Agents MUST stop before implementing a non-discarded requirement with `Stability=draft` or `Stability=deprecated` unless the user explicitly overrides that workflow.

TDD principle:
- Agents MUST follow TDD for behavior changes: write or update a failing automated test for the relevant Requirement ID before implementation, make the smallest change to pass, then refactor while keeping tests green.
- If no meaningful automated test can be written, agents MUST stop before implementation and explain the exception and alternative verification evidence.

Work-mode and the TDD First (tdd) workflow:
1. Before starting work, read the persisted work-mode with the MCP `get_work_mode` tool, or CLI `speckiwi mode` when MCP is unavailable (stored in `docs/spec/steps/state.md`). When no mode is set the mode is wait and the sdd (SRS-first) rules in this document apply.
2. Switch modes with the MCP `set_work_mode` tool (mode plus an optional activeTask for vibe/tdd) or CLI `speckiwi mode <value>`. Any mode may switch to any other of sdd, vibe, wait, and tdd; a switch drops the Active Task line unless it moves to vibe or tdd naming a task, and an out-of-enum value is rejected with INVALID_MODE.
3. When the mode is `tdd`, step-scoped work follows the TDD First cycle: record EARS acceptance lines (`AC-<n>: WHEN … THE SYSTEM SHALL …`) in `docs/spec/steps/<task>/intent.md` under `## Acceptance` and check them with `speckiwi step validate`, translate them into failing tests and confirm they fail, implement the smallest change to green, run regression, then synthesize the step SRS and promote the step requirement with verification evidence. A step SDS (`design.md` per the installed SDS-MD Authoring Rules, `docs/rule/SDS-MD-Rules-v2.6.0.md`) is written only when the user asks for one.
4. tdd gates (all mandatory): no test before the step's acceptance contract exists — `STEP_ACCEPTANCE_MISSING` refuses a step without it; commit tests first and never weaken a test to reach green; never promote a step requirement without verification evidence.
5. In tdd mode the rule "do not implement behavior not covered by an SRS requirement" is satisfied for step-scoped work by the step's acceptance lines plus the mandatory post-hoc promotion, and in vibe mode by the step SRS synthesized before the commit (item 7); body-scope work keeps the sdd rules in this document.
6. Edits to existing body requirements and large architecture changes stay in sdd mode — never route them through a tdd step.
7. When the mode is `vibe`, code may come first for the Active Task, so the TDD principle and the stop-and-ask rule above do not hold that task back; the step SRS MUST still be synthesized (MCP `synthesize_step_srs`, or CLI `speckiwi step synthesize <task>` when MCP is unavailable) before the commit that lands the task, and before that synthesis, and before any earlier commit that carries the task's code, write the step's acceptance lines in its `intent.md` (one for any tagged code no line covers yet) and fill each `@step <task-name>:` tag with the AC numbers its code implements, because the synthesis copies the tags and never rewrites an existing step SRS; `check_vibe_gate` (CLI `speckiwi vibe-gate check`) only confirms that the Active Task's step directory exists, not that the synthesis ran. Switch to vibe only when the user asks for it.
When `get_work_mode` reports `codeComments: off`, write no explanatory comment in code you write or change: keep the trace tags with the AC numbers the code implements (`@req <REQ-ID> AC-<n>`, or `@step <task-name>: AC-<n>` for step work; the tag alone on its line), the `<REQ-ID> AC-<n>` citations on test lines and the directive comments a language or tool needs, and leave existing comments in place. Trace tags carry those AC numbers whatever the setting. Change the setting only when the user asks, with MCP `set_code_comments` (CLI `speckiwi comments on|off` when MCP is unavailable).

Scope SRS document naming:
1. A scope SRS document is named `docs/spec/{NN}.{scope-slug}.srs.md`, where `{NN}` is a two-digit ordering number. The full rules are in `docs/rule/SRS-MD-Rules-v2.7.0.md` §5.2.
2. Allocate `{NN}` as one above the highest number already present among the project's scope documents. The first scope document of a project is `01`, the next `02`. Do not number by tens.
3. Never reuse a number another scope document holds, and never renumber an existing document.
4. Prefer `speckiwi scaffold-scope <Name>:<PREFIX> --apply`, which allocates the number and registers the document in both index sections in one operation, over writing the file and the index rows by hand.

Agents MUST NOT:
- Implement behavior that is not covered by an SRS requirement (the tdd and vibe items above say how step-scoped work is covered).
- Create an alternate requirements source outside `docs/spec/`.
- Change an existing requirement's ID by hand.
- Mark requirements as verified without evidence.
- Flip several requirements to `verified`, or empty the Active Target, in one operation without per-requirement evidence and stability gate checks.

Parallel worktrees that agreed their Requirement ID numbers beforehand pass the agreed free number to MCP `add_requirement` as `requirementId` (CLI `add-requirement --requirement-id`); the tool checks it against this checkout only, so the agreement itself is what keeps worktrees apart.
Branches that agreed acceptance criterion numbers the same way pass an agreed criterion number to MCP `append_acceptance_criterion` as `acId` (CLI `append-ac --ac-id`); the tool checks it against this checkout only.

When SpecKiwi MCP tools are available, agents MUST use them for requirement lookup and safe SRS updates. Normal target-scoped SRS mutations go through MCP only: the `speckiwi` CLI diagnoses installation, version and configuration (see the tool check above) and is not a normal replacement for an MCP mutation. Four target-scoped SRS mutations may use the CLI: registering an unregistered target, which the target workflow below names, and renaming a target (`speckiwi rename-target`), setting a target's status (`speckiwi set-target-status`) or repairing references that a moved file or a discarded requirement left stale (`speckiwi repair references`), which have no MCP tool; a worktree where no agent session can start is written with the CLI run from that worktree (Per-call workspace root item 4), and a nested SRS root where no agent session can start is written with the CLI run from that directory (Per-call workspace root item 7); the CLI forms this block gives for work-mode, code-comment, step and ID-collision repair commands are for when MCP is unavailable. CLI reads remain available for lookup while MCP is being repaired.

Per-call workspace root:
1. The MCP server binds once, at startup, to the nearest directory at or above its working directory that holds `docs/spec/00.index.md` — never the home directory — and writes SRS only there.
2. The `workflow_*` family accepts an optional absolute `workspaceRoot` on every tool, and the `orchestrate_*` family on every tool except `orchestrate_replay_apply` and `orchestrate_preflight`.
3. The SRS query tools also accept it: `list_requirements`, `search_requirements`, `get_requirement`, `validate_spec`, `summarize_target`, `get_active_target`, `list_targets`, `list_roadmap_items`, `get_roadmap_item`, `check_roadmap`, `list_completed_work`, `validate_step`, `get_work_mode`, `check_vibe_gate`, `list_dirty_edges`, `list_compat_edges`, `list_steps`, `check_sds`, `check_test_sufficiency` and `check_review_round` — each reading the named checkout and writing nothing.
4. Every other tool refuses `workspaceRoot`, including every tool that writes under `docs/spec` or allocates a Requirement ID: writes stay in the checkout the MCP server was started in, because a write that omitted the argument would land in that checkout unnoticed and an orchestrator lane sharing the server could write its own worktree's SRS. Run those from a session started in that checkout; to write in a worktree, start an agent session in that worktree, and repair IDs that collide between branches at merge with the duplicate Requirement ID repair workflow below. The server binds once, when the session starts, so moving into a worktree during the session leaves it bound to the checkout it started in. When no agent session can be started in a worktree, as in an automated subagent flow, a `speckiwi` CLI mutation run with that worktree as its working directory, not pointed at it with `--root` from elsewhere, is the sanctioned way to write that worktree's SRS: confirm the checkout from `workspace.root` of `speckiwi doctor --json` run there instead of from `mcpWorkspace`. An orchestrator run keeps its own rule: a lane defers its SRS writes with `--defer-srs-mutation`, and a run rooted in a worktree is opened by a session started there.
5. An accepted `workspaceRoot` MUST be the absolute git top level of a worktree of the same repository; a refused call names its reason.
6. Agents MUST confirm workspace identity from the `mcpWorkspace` envelope — `workspaceRoot` plus `rootSource` — before any target-scoped read or mutation. `rootSource` reads `per-call-workspace-root` exactly when a supplied `workspaceRoot` passed every gate, `server-cwd-discovery` when the server found the SRS from its working directory, and `unbound` when it found none. An unbound server answers every call with `MCP_WORKSPACE_UNBOUND` and creates nothing: start the agent session (or set the MCP server's working directory) in the project directory, propose `speckiwi init` there first if the project has no SRS yet (tool check item 3), then restart the session. On the CLI path of item 4 the identity is `workspace.root` of `speckiwi doctor --json` instead.
7. Keep `docs/spec/` at the git top level: one SRS at the git top level is the supported layout. Below it, evidence references cannot name files outside it, code trace paths and `@req` checks see only it, `speckiwi init` installs no pre-commit hook there, the orchestrator preflight refuses it, and the `kiwi/` pipeline journal can split between it and the git top level; `speckiwi doctor` reports the layout. A sub-directory that holds its own `docs/spec/00.index.md` is a separate SRS root that a session bound elsewhere does not read: there MCP `get_requirement` and CLI `show` answer NOT_FOUND and name the other SRS roots of the repository, the first five of them. Read and write it, and run `kiwi-pm` on it, from an agent session started in that directory; where no agent session can start, the `speckiwi` CLI run from that directory, not pointed at it with `--root` from elsewhere, writes it, as for a worktree in item 4.

Current work status workflow:
1. Read the active target with MCP `get_active_target`, or CLI `speckiwi active-target --json` if MCP is unavailable.
2. If `activeTarget` is empty, report that no active target is set and ask which target to use before making target-scoped changes.
3. Read `summary.countsByStatus`, `summary.countsByStability`, `summary.stabilityBlockers`, `summary.stabilityWarnings`, and `summary.newWorkCandidates` before selecting work.
4. Read open work with MCP `list_requirements` for `status=in_progress`, `status=blocked`, and `status=implemented`; CLI fallback is `speckiwi list --status <status> --json`.
5. Check missing verification evidence through `summary` or MCP `summarize_target` before saying work is complete.
6. Read recent completed work with MCP `list_completed_work`; CLI fallback is `speckiwi completed-work --json`.

Next target authoring workflow:
1. If the user asks to set the next target, first read the current Active Target and Target Map.
2. If the target is not registered, register it with MCP `set_active_target` (`create: true`) or CLI `speckiwi set-active-target <target> --create`.
3. If the configured MCP/CLI cannot register the target, stop before target-scoped SRS changes and report the tool gap, unless the user explicitly authorizes a minimal SRS-MD patch.
4. After target assignment, confirm the resolved Active Target with MCP `get_active_target`, or CLI `speckiwi active-target --json` if MCP is unavailable.
5. When the user provides a target goal, record it with MCP `set_target_goal`. Recording a goal is a mutation, so it waits for MCP rather than moving to the command line; if MCP cannot be repaired, report the gap instead.
6. `add_requirement` files a new requirement under the Active Target when `target` is omitted; pass the target explicitly when in doubt.
7. If the user provides an explicit different target for a requirement, the explicit target wins over Active Target.

Merge-time duplicate Requirement ID repair workflow:
1. Run `speckiwi validate --json` or MCP `validate_spec` first. Use repair only when `SRS-E002` duplicate Requirement ID diagnostics exist, or when a named duplicate ID is confirmed in parsed diagnostics.
2. Resolve normal Git conflict markers before repair. Then run MCP `diagnose_requirement_id_collisions` or CLI `speckiwi repair requirement-id-collisions diagnose --json`.
3. Select explicit keep and rename occurrences by `filePath`, `headingLine`, and `blockHash`. A duplicate ID alone is never enough to write.
4. Create a dry-run plan with MCP `plan_requirement_id_collision_repair` or CLI `speckiwi repair requirement-id-collisions plan --duplicate-id <id> --keep <file:line:blockHash> --rename <file:line:blockHash> [--replacement-id <id>|--allocate-next] --write-plan <path> --json`. Each ambiguous reference of the plan carries an `origin` saying which side of git history wrote the line; it is a hint that does not decide what a line means, and while ambiguous references remain the plan warns with SRS-W088 that apply will refuse them until each is named with `--reference-edit` or `--keep-reference`.
5. Apply only from the explicit plan or equivalent explicit mapping with MCP `apply_requirement_id_collision_repair` or CLI `speckiwi repair requirement-id-collisions apply --plan <path> --json`. `--ignore-lock` is allowed only on apply and bypasses only the SRS mutation lock. After apply, change each code or test line in `followUp.codeReferences` that meant the renamed requirement to its replacement id by hand (SRS-W087); the rows in `followUp.historyReferences` are in the Completed Work Log, which is never edited by hand, so report those completed-work rows to the user; and check the requirements in `followUp.rewordedRequirements` for a Change Note.
6. Do not use collision repair for general renumbering, gap filling, ID beautification, bulk archive, bulk finalize, or Status/Stability changes. When two duplicate logical requirements should be merged or discarded, first repair IDs to uniqueness, then use separate guarded SRS mutations for discard, supersedes, Status, Stability, AC, or evidence changes.
7. Do not hand-edit Requirement IDs. If the user explicitly authorizes a degraded SRS-MD patch, limit it to the selected occurrence and explicitly mapped references.
8. Finish with `speckiwi validate --fail-on-warning --json`, `speckiwi summary --target <target> --json` (MCP `summarize_target`), and `speckiwi links check --json` (CLI only). Evidence must show duplicate IDs are zero and ambiguous references were reported or explicitly mapped.

The Completed Work Log — inline in `docs/spec/00.index.md` §7 and its split history file `docs/spec/91.completed-work-log.md` — is a read-only summary for agents; add rows only with MCP `add_completed_work`, never by hand. Requirement Block status, Acceptance Criteria, Verification Evidence, and Change Notes remain the source of truth for completion.

<!-- /SpecKiwi SRS workflow -->
