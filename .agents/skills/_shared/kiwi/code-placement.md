# kiwi code-placement v1.0.0

The single source of where code goes and how large a file may grow (FR-FLOW-249). A skill that writes or changes code follows this document before and after it writes code, cites this path, and does not restate the rules. The code line limit is `codeLineLimit` in the MCP `get_work_mode` answer (the CLI `speckiwi code-size limit --json` when MCP is unavailable; 800 without a value, IR-CLI-131). The limit and the pre-commit size gate switch are changed with MCP `set_code_size` or the CLI `speckiwi code-size limit <n>` and `speckiwi code-size gate on|off`, and the agent changes them only when the user asks.

## 1. Before writing (before)

- For each new responsibility, decide where it goes and write it in the work report: the existing file it extends or the new file it creates, the reason for that choice, and the existing modules looked at for reuse with their line counts.
- A file whose line count is already over the limit is not extended. The new responsibility goes to a new file, and the symbols already in that file stay where they are.
- An existing file over the limit is reported, not split. Splitting it is a change outside the request.
- The line count is the file's total lines, blank and comment lines included. The total is an upper bound of the code lines, so this judgement leans to the safe side.

## 2. After writing (after)

- When the change is done, run `speckiwi code-size check` with the run's base commit as `--base` (MCP `check_code_size`). A run that keeps no base commit of its own uses `HEAD`.
- `violated` is a blocking finding, and that command's output is its evidence. The fix moves the new responsibility to a new file as section 1 says.
- `incomplete` is reported with the files that could not be counted (`unchecked`).
- The pre-commit size gate switch (`Size Gate`, IR-CLI-131) turns only the pre-commit hook on and off. This check runs whatever the switch says.
