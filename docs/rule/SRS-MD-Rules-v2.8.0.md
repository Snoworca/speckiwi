# SRS-MD Authoring Rules v2.8.0

Subtitle: **Git-native Markdown SRS authoring rules based on an extended ISO/IEC/IEEE 29148**

---

## 0. Document Metadata

| Field | Value |
|---|---|
| Document ID | SRS-MD-RULES |
| Document Type | authoring_rules |
| Version | 1.0.0 |
| Status | stable |
| Audience | developers, reviewers, maintainers, AI coding agents |
| Primary Use | SRS authoring, review, search, status updates, implementation verification |
| Source Format | GitHub Flavored Markdown |
| Canonical Location | `docs/rule/SRS-MD-Rules-v2.8.0.md` |
| Last Updated | 2026-05-10 |

---

## 1. Purpose

This document defines the rules for authoring and maintaining a Software Requirements Specification, hereafter SRS, in Markdown inside a repository.

The purposes of these rules are as follows.

1. Keep SRS documents as Markdown that is easy for humans to read.
2. Let scripts and AI coding agents locate and interpret requirement blocks reliably.
3. Manage functional scope, target version, status, acceptance criteria, verification evidence, related documents, issues, and change rationale within a single requirement unit.
4. Distinguish implementation completion from verification completion.
5. Manage requirements in the smallest change unit suitable for Git diff and code review.
6. Make operation possible using only in-repository documents and optional repo-local scripts, without a separate global tool.

These rules condense and extend the requirements engineering principles of ISO/IEC/IEEE 29148 to suit Markdown-based operation. This document is not a replacement for the official standard; it is a practical authoring convention for use in a software development repository.

---

## 2. Core Principles

### 2.1 Markdown Source-of-Truth Principle

The SRS Markdown documents are the source of truth for requirements.

```text
SRS Markdown = source of truth
Index Markdown = navigation and summary
Repo-local scripts = validation and convenience tools
Git history = change history
Issue / PR / tests / docs = trace and evidence
```

Managing requirements must not presuppose a separate database, server, global CLI, or bidirectional conversion system.

### 2.2 Restricted Markdown Principle

An SRS document is not free-form Markdown. It must read naturally for humans, but requirement blocks follow a restricted Markdown structure that scripts can parse.

### 2.3 Single Requirement Principle

One Requirement Block expresses exactly one verifiable requirement. When multiple behaviors, multiple policies, or multiple system boundaries are mixed together, split the requirement.

### 2.4 Separation of Implementation Status and Verification Status Principle

The fact that code has been written differs from the fact that a requirement has been verified. These rules separate the `implemented` and `verified` statuses.

### 2.5 Minimal Change Principle

When modifying an SRS, change only the relevant Requirement Block. Avoid full-document rewrites, section reordering, and bulk formatting changes.

### 2.6 Traceability Principle

As far as possible, link requirements to GitHub Issues, Pull Requests, tests, implementation files, research/analysis documents, technical documents, and other requirements.

### 2.7 Verification Evidence First Principle

To mark a requirement as `verified`, the acceptance criteria must be satisfied and evidence supporting that fact must exist.

---

## 3. Terms

| Term | Definition |
|---|---|
| SRS | Software Requirements Specification. The specification of requirements that a system or software must satisfy. |
| SRS Index | The index document for navigating the whole SRS document set. The default file is `docs/spec/00.index.md`. |
| Scope SRS | The requirements document for each functional scope. Example: `docs/spec/01.auth.srs.md`. |
| Requirement Block | The Markdown block that expresses one requirement. It starts with a `### {ID} — {Title}` heading. |
| Requirement ID | The globally unique identifier of a requirement. Example: `FR-AUTH-001`. |
| Scope | The function, module, domain, component, package, or subsystem unit that groups requirements. |
| Target | The version, release, milestone, phase, or objective that a requirement targets. |
| Status | The implementation and verification progress of a requirement. |
| Acceptance Criteria | The acceptance criteria used to judge whether a requirement is satisfied. |
| Verification Evidence | The test, PR, code, review, analysis, demo, or operational evidence supporting that a requirement is satisfied. |
| Trace Links | The relationships between a requirement and issues, PRs, tests, documents, code, and other requirements. |
| Research / Analysis | The investigation, comparison, analysis, experiment, and decision rationale that support a requirement. |
| Implementation Notes | The design, constraints, and caveats an implementer needs to know. Not the requirement itself. |

---

## 4. Recommended Repository Structure

```text
docs/
├─ rule/
│  └─ SRS-MD-Rules-v2.8.0.md
│
├─ spec/
│  ├─ 00.index.md
│  ├─ 01.auth.srs.md
│  ├─ 02.user.srs.md
│  ├─ 03.payment.srs.md
│  ├─ 04.observability.srs.md
│  └─ 90.appendix.md
│
├─ analysis/
│  ├─ session-timeout-analysis.md
│  └─ payment-provider-comparison.md
│
├─ tech/
│  ├─ auth-token-design.md
│  └─ payment-webhook-design.md
│
└─ adr/
   ├─ 0001-use-session-cookie.md
   └─ 0002-payment-provider-selection.md

scripts/
└─ spec/
   ├─ validate-spec.js
   ├─ list-by-target.js
   ├─ list-by-status.js
   ├─ update-status.js
   ├─ summarize-target.js
   ├─ check-links.js
   └─ extract-requirements.js
```

The responsibility of each path is as follows.

| Path | Responsibility |
|---|---|
| `docs/rule/SRS-MD-Rules-v2.8.0.md` | SRS-MD authoring, parsing, validation, agent workflow rules |
| `docs/spec/00.index.md` | Entry point for the whole SRS document set, target list, scope document links, summary |
| `docs/spec/*.srs.md` | Source of truth for requirements per functional scope |
| `docs/spec/90.appendix.md` | Common terms, enums, status definitions, cross-scope map, supplementary rules |
| `docs/analysis/*.md` | Investigation, comparison, analysis, experiment results, rationale documents |
| `docs/tech/*.md` | Technical design, API design, data model, operational policy |
| `docs/adr/*.md` | Architectural decision records |
| `scripts/spec/*.js` | Helper scripts for document validation, search, summary, and status updates |

Keep `docs/` at the git top level, so that the SRS root and the top level of the repository are one directory. A `docs/spec/` below the git top level still parses and validates, but these parts assume the top level and go wrong there:

- An evidence reference resolves from the SRS root and cannot name a file outside it, such as a test in a sibling module (§22.4). Until the SRS moves, name such a file in words on a `Manual` row, such as `XTest in module-b`, with its path and command in Notes, or give its URL in the remote repository.
- Code trace paths and `@req` checks see only the files under the SRS root.
- `speckiwi init` installs no pre-commit hook there, because git runs hooks from the top level, and the `kiwi/` pipeline journal can split between that directory and the git top level.
- The orchestrator preflight refuses a root that is not the git top level.
- One MCP session reads one SRS root; a requirement under another root is handled from an agent session started in that directory.

---

## 5. File Naming Rules

### 5.1 SRS Index

The following index document filename is recommended.

```text
docs/spec/00.index.md
```

### 5.2 Scope SRS

Scope SRS filenames follow the following format.

```text
docs/spec/{NN}.{scope-slug}.srs.md
```

Example:

```text
docs/spec/01.auth.srs.md
docs/spec/02.agent-loop.srs.md
docs/spec/03.llm-provider.srs.md
docs/spec/04.observability.srs.md
```

Rules:

1. `{NN}` is a zero-padded ordering number, two digits at minimum. A number below ten carries a leading zero, so `01` sorts beside `02` rather than after `10`. A project with more than ninety-nine scope documents continues with three digits.
2. Allocate the number of a new scope document as one above the highest number already present among the project's scope documents. The first scope document of a project is `01`.
3. A number in use is never reused, and an existing document is never renumbered. A gap left by a removed document stays a gap, because the ordering position it held may already be cited elsewhere.
4. Two scope documents must not share a leading number. A document set in which they do is ambiguous to order and is reported as `SRS-W070`.
5. A project that already numbers its documents by tens (`10`, `20`, `30`) is valid and must not be renumbered. Its next document is the number one above its highest, not the next ten.
6. `{scope-slug}` uses lowercase kebab-case.
7. The filename must reveal the meaning of the scope.
8. One file represents one primary scope.
9. Place a cross-scope requirement in the scope document that carries the greatest responsibility for it.

---

## 6. Markdown Syntax Rules

### 6.1 Base Syntax

SRS documents are authored on the basis of GitHub Flavored Markdown, hereafter GFM.

### 6.2 Allowed Syntax

| Markdown Feature | Allowed | Use |
|---|---:|---|
| ATX headings, `#` to `####` | yes | Document, section, and requirement structure |
| Pipe tables | yes | metadata, evidence, trace links |
| Task lists | yes | Acceptance Criteria |
| Bullet lists | yes | Descriptions, notes, analysis links |
| Ordered lists | yes | Procedure descriptions |
| Fenced code blocks | yes | API examples, configuration examples, pseudo-code |
| Inline code | yes | Enums, filenames, endpoints, identifiers |
| Markdown links | yes | Links to documents, issues, PRs, and external material |

### 6.3 Restricted or Forbidden Syntax

| Markdown Feature | Rule | Reason |
|---|---|---|
| YAML front matter | forbidden | The source structure becomes scattered outside the Markdown body |
| Raw HTML | forbidden | Increases the divergence between renderer and parser results |
| Link inside a heading | forbidden | Unstable parsing of Requirement ID and title |
| Emoji inside a heading | forbidden | Unstable parsing of Requirement ID and title |
| Emphasis inside a heading | forbidden, except the tool-written markers of §30.1 and §30.2 | Unstable title normalization |
| Line break inside a metadata table cell | forbidden | Unstable table parser |
| Nested task list | forbidden | Unstable Acceptance Criteria evaluation |
| Complex list inside a metadata table | forbidden | Unstable value extraction |
| Duplicate section heading inside the same requirement | forbidden | Unstable block parser |

### 6.4 Blank Line Rules

1. Put one blank line before a heading.
2. Put one blank line before a table.
3. Put one blank line before and after a fenced code block.
4. Put the metadata table directly below the Requirement heading.
5. Put at most two blank lines between Requirement Blocks.

---

## 7. SRS Index Document Rules

`docs/spec/00.index.md` is the document for navigating the whole requirements document set. This document must not contain long requirement source text.

### 7.1 Required Structure

```md
# SRS Index

| Field | Value |
|---|---|
| Document Type | srs_index |
| Version | 1.0.0 |
| Active Target |  |
| Rules | [SRS-MD Authoring Rules v2.8.0](../rule/SRS-MD-Rules-v2.8.0.md) |
| Last Updated | YYYY-MM-DD |

## 1. Purpose

## 2. SRS Documents

## 3. Target Map

## 4. Scope Map

## 5. Status Summary

## 6. Requirement Type Summary

## 7. Completed Work Log

| Date | Target | Scope | Requirement IDs | Summary | Report Paths |
|---|---|---|---|---|---|

## 8. Cross-scope Dependencies

## 9. Open Questions

## 10. Reference Documents
```

The §7 Completed Work Log heading must be present in the index, but its inline data rows are optional. The rows may live in the separate history file `docs/spec/91.completed-work-log.md`, and the parser merges both sources — see §7.4.

The §5 Status Summary and §6 Requirement Type Summary sections are optional: a project may remove either or both, for example when parallel pull requests keep conflicting on their count rows. Without them, `speckiwi sync-index --dry-run --json` (MCP `sync_index` with `dryRun`) reports the counts over the whole SRS as `statusCounts` and `typeCounts`, and `speckiwi summary` (MCP `summarize_target`) reports them per target; both compute them from the requirement blocks. `speckiwi sync-index` and the rollup sync after a mutation update only a table that exists and never add one, and a table that exists is checked for drift (`SRS-W019`, `SRS-W020`). `speckiwi init` writes both tables into a new index.

The `Rules` metadata row is required: it is what §30.5 reads to determine which rules version governs the package. `speckiwi init` writes it for a new project, `speckiwi upgrade` inserts it into an existing index that has none, and `speckiwi doctor` reports its absence — though a project that is also missing the rules document itself gets that report first, so fix the missing document and re-run before reading the row's state.

### 7.2 SRS Documents Section

```md
## 2. SRS Documents

| Scope | Document | Prefix | Description |
|---|---|---|---|
| Auth | [01.auth.srs.md](./01.auth.srs.md) | AUTH | Authentication, session, and authorization requirements |
| User | [02.user.srs.md](./02.user.srs.md) | USER | Profile and account requirements |
| Payment | [03.payment.srs.md](./03.payment.srs.md) | PAY | Payment, webhook, and settlement requirements |
| Observability | [04.observability.srs.md](./04.observability.srs.md) | OBS | Logging, metrics, and tracing requirements |
```

Rules:

1. Register every Scope SRS document in this table.
2. `Document` uses a relative link.
3. `Prefix` must match the scope segment of the Requirement ID.
4. When a document is deleted or renamed, update the index along with it.

### 7.3 Target Map Section

```md
## 3. Target Map

| Target | Type | Status | Description |
|---|---|---|---|
| v0.1 | version | active | Basic authentication and user features |
| v0.2 | version | planned | Payment webhook and observability improvements |
| MVP | milestone | planned | Minimum features required for the initial release |
```

Target status values:

| Status | Meaning |
|---|---|
| `planned` | Not started yet |
| `active` | Currently in progress |
| `frozen` | The scope is frozen. Changing it requires an explicit review |
| `completed` | The requirements of that target are complete |
| `released` | An immutable baseline target that passed release-readiness |
| `archived` | A past target. Normally not modified |

Rules:

1. The `Active Target` row of the index metadata table must always exist.
2. An empty `Active Target` value means that no active target is selected.
3. When the `Active Target` row exists but its value is empty, do not perform a Target Map fallback.
4. When the `Active Target` value is not empty, it must be one of the `Target` values in the Target Map.
5. The `Status` of the Target Map row that matches `Active Target` must be `active`.
6. A target that is complete and fixed as a release baseline may use `released`; `completed` is used for a target that is complete but has not been formalized as a release baseline.
7. Under the v1.2.0 hardening policy, the whole Target Map allows at most one `active` status row, and multiple active rows are subject to an index consistency diagnostic.

### 7.4 Completed Work Log Section

```md
## 7. Completed Work Log

| Date | Target | Scope | Requirement IDs | Summary | Report Paths |
|---|---|---|---|---|---|
| 2026-05-10 | v1.0.0 | CLI, MCP | IR-CLI-008, FR-MCP-008 | Connected the Active Target read/update UX to the CLI and MCP. | docs/reports/v1.0.0.md |
```

Rules:

1. The Completed Work Log is an index-level summary, not the source of truth for completion decisions.
2. Completion decisions give precedence to the Requirement Block `Status`, Acceptance Criteria, Verification Evidence, and Change Notes.
3. `Date` uses the `YYYY-MM-DD` format.
4. `Target` may be empty, and an empty row is interpreted as cross-target completed work.
5. `Scope` and `Requirement IDs` allow comma-separated values.
6. `Report Paths` is an optional column. The parser must read both the legacy five-column Completed Work Log and the six-column Completed Work Log with a trailing `Report Paths`.
7. The `Report Paths` cell is a comma-separated list of repository-relative POSIX paths. A blank cell is interpreted as an empty array.
8. A report path token must not use an absolute path, a `./` or `../` prefix, a `..` segment, a URL scheme, a backslash, a pipe, a comma, CR/LF, `#`, or a value that is empty after trimming.
9. Report a malformed report path as an `SRS-W024` warning. A report path is Completed Work Log summary metadata and is not Verification Evidence.
10. Do not put the pipe character `|` in a table cell.
11. The Completed Work Log may live inline in `00.index.md` §7, in the separate history file `docs/spec/91.completed-work-log.md`, or in both. The parser reads both sources and merges them into one completed-work list (dual-read).
12. The history file is a plain `.md` rather than a `.srs.md`, so it is not discovered as a scope or step file. It carries a read-only summary banner above its heading, stating that it is not the source of truth for completion decisions, and it follows the same table grammar as §7 — both the legacy five-column form and the six-column form with a trailing `Report Paths`.
13. The merge is an append-concatenation: index rows first, then history rows. Sorting and de-duplication happen in the query layer. A row duplicated across both sources — identical `Date`, `Target`, `Requirement IDs`, and `Summary` — is de-duplicated and reported as an `SRS-W025` warning.
14. A new completed-work row is written to the history file, bootstrapping the file with its banner when it is absent. Inline index rows continue to be read for backward compatibility but are no longer written. Migrating inline rows into the history file is opt-in and defaults to a dry run.
14a. One file outranks the history file. When a project already carries the legacy external log `docs/spec/05.completed-work.md`, the appended row goes there, in preference to `docs/spec/91.completed-work-log.md`, and the history file is not bootstrapped. The legacy file is read either way, so a project that has both ends up appending to the legacy one; remove it, once its rows are migrated, to move writes to the history file.
15. The history file is an append-only summary. It is per-row and status-independent, and it does not weaken the prohibition on bulk finalization in §30.3.
16. The §7 Completed Work Log diagnostics (`SRS-W011` through `SRS-W015`, and `SRS-W024`) report the originating file of each entry — the history file or the index — as the diagnostic location.

Target type values:

| Type | Meaning |
|---|---|
| `version` | A product or software version |
| `release` | A deployment bundle |
| `milestone` | A schedule-based or achievement-based milestone |
| `phase` | A development phase |
| `objective` | A specific objective |
| `experiment` | An experiment or validation stage |

---

## 8. Scope SRS Document Rules

A Scope SRS is the source of truth for the requirements of one functional scope.

### 8.1 Required Structure

```md
# Auth SRS

| Field | Value |
|---|---|
| Document Type | scope_srs |
| Scope | AUTH |
| Scope Name | Authentication |
| Version | 1.0.0 |
| Last Updated | YYYY-MM-DD |

## 1. Scope Overview

## 2. Scope Boundaries

## 3. Assumptions and Constraints

## 4. Requirements

## 5. Cross-scope Dependencies

## 6. Open Questions

## 7. Change Notes
```

### 8.2 Scope Overview

The Scope Overview describes the functional area that this document covers.

Authoring example:

```md
## 1. Scope Overview

This document defines the requirements related to user authentication, login sessions, token refresh, and authorization checks.
```

### 8.3 Scope Boundaries

Scope Boundaries distinguish what is in scope from what is out of scope.

```md
## 2. Scope Boundaries

### In Scope

- User login
- Session expiration handling
- Refresh token rotation
- Protected API access control

### Out of Scope

- Administrator permission model
- Payment authorization policy
- External SSO integration
```

### 8.4 Assumptions and Constraints

```md
## 3. Assumptions and Constraints

- The server operates in an HTTPS environment.
- Access tokens have a short lifetime.
- The refresh token storage method follows `docs/tech/auth-token-design.md`.
```

### 8.5 Requirements

Place every Requirement Block under `## 4. Requirements`.

The parser reads Requirement Block headings only inside a section whose title names requirements. A well-formed block placed in any other section is not parsed as a requirement: its id cannot be listed, shown or mutated. Such a heading is reported as `SRS-W071` — a warning rather than an error, because an illustrative heading elsewhere in a document is legitimate. Move the block into the Requirements section, or rename the heading so it is not requirement-shaped.

### 8.6 Cross-scope Dependencies

Summarize the main dependencies on other scopes at the document level.

```md
## 5. Cross-scope Dependencies

| From | To | Relation | Notes |
|---|---|---|---|
| AUTH | USER | depends_on | Reads user summary information after authentication. |
| AUTH | OBS | requires | Authentication failures and token errors must be recorded in logs. |
```

---

## 9. Requirement Block Overview

The Requirement Block is the smallest management unit of SRS-MD.

A block starts with the following heading.

```md
### FR-AUTH-001 — Require re-login when the session expires
```

The metadata table comes after the heading.

```md
| Field | Value |
|---|---|
| Type | functional |
| Target | v0.1 |
| Status | planned |
```

The fixed sections come next.

```md
#### Requirement

#### Rationale

#### Acceptance Criteria

#### Verification Evidence

#### Trace Links

#### Research / Analysis

#### Implementation Notes

#### Change Notes
```

### 9.1 Requirement Block Boundaries

A Requirement Block ends when it meets one of the following.

1. The next `### {RequirementID} — {Title}` heading
2. The end of the current Scope SRS file

Therefore, do not use a `###` heading inside a Requirement Block. Sections inside a Requirement Block must use a `####` heading.

---

## 10. Requirement Heading Rules

### 10.1 Format

A requirement heading must follow the following format.

```md
### {RequirementID} — {Title}
```

Example:

```md
### FR-AUTH-001 — Require re-login when the session expires
```

### 10.2 Regular Expression

The heading is recognised with the following regular expression. The type prefix is the closed set in §11.2, not an open run of capitals, and the optional trailing group is the marker slot that §30.1 and §30.2 write:

```regex
^###\s+(~~)?((?:FR|NFR|IR|DR|SEC|PERF|REL|OBS|OPS|MIG|CON)-[A-Z0-9][A-Z0-9-]{1,24}-[0-9]{3,4})\s+—\s+(.+?)(~~)?\s*(?:\[(DISCARDED|DRAFT)(?:[^\]]*)\])?\s*$
```

A heading written to a looser pattern — a type prefix outside the closed set, for instance — parses as prose rather than as a requirement, and the requirement it was meant to declare goes unseen.

### 10.3 Heading Rules

1. Use a three-level `###` heading.
2. Use an em dash `—` between the ID and the Title.
3. Do not use a hyphen `-`, an en dash `–`, or a colon `:`.
4. The title must be a single line.
5. Do not put a link, emoji, emphasis, or inline code in the title.
6. The title must express the core outcome of the requirement.
7. A title of 80 characters or fewer is recommended.
8. Rule 5 does not reach the heading strikethrough and the `[DISCARDED]` / `[DRAFT — pending decision]` markers of §30.1 and §30.2. Those are written and removed by the status and stability mutations, and a consumer must not add or strip them by hand.

---

## 11. Requirement ID Rules

### 11.1 Base Format

```text
{PREFIX}-{SCOPE}-{NNN}
```

Example:

```text
FR-AUTH-001
SEC-AUTH-001
IR-PAY-001
PERF-SEARCH-001
OBS-AGENT-001
```

### 11.2 ID Regular Expression

```regex
^(FR|NFR|IR|DR|SEC|PERF|REL|OBS|OPS|MIG|CON)-[A-Z0-9][A-Z0-9-]{1,24}-[0-9]{3,4}$
```

### 11.3 Prefix and Type Mapping

| Prefix | Type | Meaning |
|---|---|---|
| `FR` | `functional` | Functional requirement |
| `NFR` | `non_functional` | General non-functional requirement |
| `IR` | `interface` | External API, internal API, UI boundary, integration interface |
| `DR` | `data` | Data model, storage, retrieval, consistency, retention |
| `SEC` | `security` | Authentication, authorization, encryption, security policy |
| `PERF` | `performance` | latency, throughput, resource usage |
| `REL` | `reliability` | Failure recovery, fault tolerance, retry, availability |
| `OBS` | `observability` | logging, metrics, tracing, alerting |
| `OPS` | `operational` | Deployment, operations, configuration, runbook |
| `MIG` | `migration` | Data or system migration |
| `CON` | `constraint` | Technical, legal, organizational, and environmental constraints |

### 11.4 ID Operation Rules

1. A Requirement ID must be globally unique across the whole repository.
2. Do not reuse a discarded ID.
3. Keep the ID even when the wording of the same requirement is modified.
4. When a requirement is split in two, create a new ID.
5. When merging multiple requirements, keep one representative ID and handle the rest with `discarded` or `Superseded By`.
6. The prefix of the ID and the `Type` in the metadata table must match.
7. The scope segment of the ID must match a prefix registered in the Scope Map of the SRS Index.
8. A new requirement may take a number chosen by its author, such as one parallel worktrees agreed on, provided no SRS document of the checkout has used that number in the same prefix and scope, however it is padded (`FR-AUTH-0001` is the number `FR-AUTH-001` holds); unused numbers between IDs are valid and are not reported. A mention of the chosen number on a text line inside another requirement block is not a use when the author confirms that line, by its position, as a forward reference to the new requirement (`add_requirement` `acceptMentions`); a heading, a discarded heading and a mention outside every requirement block always are.

---

## 12. Metadata Table Rules

### 12.1 Base Format

Put the metadata table directly below the Requirement heading.

```md
| Field | Value |
|---|---|
| Type | functional |
| Target | v0.1 |
| Status | planned |
| Priority | high |
| Tags | auth, session, security |
```

### 12.2 Required Fields

| Field | Required | Description |
|---|---:|---|
| `Type` | yes | The requirement type. It must match the ID prefix. |
| `Target` | yes | The target version, release, milestone, phase, or objective. |
| `Status` | yes | The progress status of the requirement. |

### 12.3 Recommended Fields

| Field | Required | Description |
|---|---:|---|
| `Priority` | no | The priority. |
| `Tags` | no | Comma-separated tags for search and classification. |
| `Scope` | no | The scope code. State it explicitly when it differs from the primary scope of the file. |
| `Owner` | no | The owner, team, or role. |
| `Risk` | no | The risk level. |
| `Stability` | no | The stability of the requirement. |
| `Verification Method` | no | The verification method. |
| `GitHub Issue` | no | The tracking issue URL. |
| `Related Docs` | no | Links to related analysis, technical, and decision documents. |
| `Source` | no | The origin of the requirement. |
| `Supersedes` | no | The ID of the requirement that this requirement supersedes. |
| `Superseded By` | no | The ID of the requirement that supersedes this requirement. |
| `Last Reviewed` | no | The last review date, `YYYY-MM-DD`. |

### 12.4 Metadata Value Rules

1. Field names use the exact English key.
2. Write field values on a single line.
3. Do not put a line break inside a table cell.
4. Use `-` when there is no value.
5. Write `Tags` as comma-separated values.
6. Write `Related Docs` as a list of Markdown links.
7. Do not write long, complex sentences inside the metadata table.
8. Write detailed explanations that do not belong in the metadata table in the body sections.

---

## 13. Type Rules

Allowed Type values:

| Type | Meaning |
|---|---|
| `functional` | Functional behavior that a user sees or that the system performs |
| `non_functional` | A general non-functional requirement that does not belong to a specific quality attribute |
| `interface` | API, UI, protocol, external system boundary |
| `data` | Data structure, storage, retrieval, consistency, retention |
| `security` | Authentication, authorization, secret management, security controls |
| `performance` | Response time, throughput, load, resource usage |
| `reliability` | Failure recovery, retry, availability, consistency maintenance |
| `observability` | Logs, metrics, tracing, alerting |
| `operational` | Deployment, configuration, operations, runbook, admin task |
| `migration` | Data or system transition |
| `constraint` | Implementation method, technical, legal, organizational, and environmental constraints |

Rules:

1. Type values use lowercase snake_case.
2. The Type must match the ID prefix.
3. When a requirement spans two or more Types, choose one primary Type and support the rest with `Tags` or `Trace Links`.
4. When functional behavior and a quality criterion appear together, split the requirement.

---

## 14. Status Rules

### 14.1 Allowed Status Values

| Status | Meaning |
|---|---|
| `planned` | The requirement is defined but not yet implemented |
| `in_progress` | Implementation is in progress |
| `blocked` | Implementation or verification is blocked |
| `implemented` | Code implementation is complete but verification evidence is insufficient |
| `verified` | The acceptance criteria are satisfied and verification evidence is linked |
| `discarded` | Discarded. Recommended instead of physical deletion |

### 14.2 Status Transitions

The transitions below are an authoring convention. The list itself is not a gate: `update_status` does not consult it, so a transition it omits is not refused for being absent from it. What the tool refuses is a *shape*, and it refuses at the write:

- `update_status` to `verified` fails with `MUTATION_DENIED` unless the requirement already has at least one acceptance criterion, every criterion checked, and at least one non-empty Verification Evidence reference. So `planned -> verified` succeeds only for a requirement that is already in verified shape; on an unchecked one it is refused, not merely reported afterwards.
- `update_status` to `discarded` fails with `MUTATION_DENIED` for a protected requirement until the call passes `confirmDiscardVerified`.
- `update_status` to `implemented` is not gated: none of the §14.3 conditions is checked at the write.
- Validation reports the same shape after the fact for a document edited by hand: `SRS-E010` for a `verified` requirement with an unchecked criterion or no evidence, `SRS-E033` for one whose `Stability` is still `draft`.
- Step promotion refuses a step requirement with no verification evidence when the work-mode is `tdd`; outside `tdd` it promotes and attaches an advisory instead.

Treat the list as what a reviewer checks, and the five rules above as what a call will actually do.

Conventional transitions:

```text
planned -> in_progress
planned -> discarded
in_progress -> blocked
blocked -> in_progress
in_progress -> implemented
implemented -> in_progress
implemented -> verified
verified -> in_progress
verified -> discarded
```

### 14.3 implemented Conditions

To change to `implemented`, at least one of the following must exist.

1. A link to the related Pull Request
2. A link or path to the related implementation file
3. The related commit, branch, or code location
4. Implementation Notes left by the implementer

`implemented` does not mean “verification complete”.

No tool call refuses a transition to `implemented` that carries none of the four. Unlike the `verified` and `discarded` transitions in §14.2, this one has no write-time gate at all — it is a reviewer's checklist only.

### 14.4 verified Conditions

To change to `verified`, all of the following conditions must be satisfied.

1. The `#### Acceptance Criteria` section exists.
2. At least one acceptance criterion exists.
3. Every acceptance criterion is in the `- [x]` state.
4. The `#### Verification Evidence` section exists.
5. The Verification Evidence table has at least one evidence row.
6. The `Reference` value of the evidence row is not empty.
7. Where possible, each AC is covered in the `Covers` column of the evidence either directly or by `all`.
8. Every live criterion marked `[NON-TEST]` is named by an evidence row whose `Type` is not `Test` and whose `Covers` lists that criterion; `all` does not name it. The tool refuses `verified` otherwise and names the criterion.

---

## 15. Priority, Risk, and Stability Rules

### 15.1 Priority

| Priority | Meaning |
|---|---|
| `critical` | Absolutely required to achieve the target; release is impossible if it is missing |
| `high` | Important to core functionality or quality |
| `medium` | A normal requirement |
| `low` | A lower-priority requirement |
| `optional` | An optional improvement |

### 15.2 Risk

| Risk | Meaning |
|---|---|
| `low` | Implementation and verification risk is low |
| `medium` | Some uncertainty exists |
| `high` | Technical, schedule, policy, or external dependency risk is large |
| `critical` | A serious risk to the target or to system stability |

When `Risk = high` or `Risk = critical`, linking a rationale document in `Research / Analysis` or `Trace Links` is recommended.

### 15.3 Stability

Canonical `Stability` values are:

| Stability | Meaning |
|---|---|
| `draft` | A draft that must not yet be trusted as an implementation contract |
| `evolving` | Still being made concrete, but reviewable as an implementation candidate |
| `stable` | Stable enough to be implemented |
| `frozen` | Frozen within the target scope. A change requires review |
| `deprecated` | Can still be looked up explicitly, but excluded from new work candidates |

Legacy compatibility:

- `volatile` is a legacy value kept for compatibility with older documents.
- A new Requirement Block must not produce `volatile`.
- The validator reports an unknown `Stability` as an error, and reports legacy `volatile` as a migration warning.
- A `verified` requirement must not be `Stability=draft`.
- When a non-discarded `draft` requirement is in an active or released target, report a stability warning.
- An agent must not start implementing a non-discarded `draft` or `deprecated` requirement unless the user explicitly overrides that.

---

## 16. Target Rules

A Target means the implementation goal, release, version, phase, or milestone that a requirement belongs to.

Example:

```text
MVP
v0.1
v0.2
alpha-1
2026-Q2
phase-1
```

Rules:

1. By default, one requirement has only one `Target`.
2. Split a requirement that spans multiple targets as far as possible.
3. Register every Target value in the Target Map of `docs/spec/00.index.md`.
4. An unregistered Target is a validation warning.
5. When changing a requirement that belongs to a `frozen` target, record the reason for the change in `Change Notes`.
6. When the target changes, do not change only the `Target` row of the Requirement Block; also update `Rationale` or `Change Notes` when needed.

---

## 17. Tags Rules

Tags are a supplementary attribute that aids search and classification.

Example:

```md
| Tags | auth, session, security |
```

Rules:

1. Use comma-separated values.
2. lowercase kebab-case is recommended.
3. Trim the whitespace before and after a tag.
4. A tag does not replace status or target.
5. Five or fewer tags are recommended. This is a recommendation a reviewer applies; validation reports no diagnostic for exceeding it, and a requirement that already carries more is not a defect to repair — granular edits are refused on a verified requirement, so trimming its tags would mean demoting it.
6. Do not use duplicate tags.
7. Unify tags that have the same meaning into one. Example: choose one of `login` and `sign-in`.

---

## 18. Requirement Section Rules

### 18.1 Fixed Section List

Sections inside a Requirement Block use the following headings.

| Section | Required | Purpose |
|---|---:|---|
| `#### Requirement` | yes | The requirement statement |
| `#### Rationale` | recommended | Why the requirement is needed |
| `#### Acceptance Criteria` | yes | Verifiable acceptance criteria |
| `#### Verification Evidence` | required for `implemented`, `verified` | Implementation or verification evidence |
| `#### Trace Links` | recommended | Relationships to issues, PRs, code, documents, and other requirements |
| `#### Research / Analysis` | optional | Investigation, comparison, analysis, and experiment rationale |
| `#### Implementation Notes` | optional | Details for the implementer to refer to |

`SRS-W073` compares what a requirement says against the values the tool ships, and it reads the
sections that state what is true now: the Requirement statement, the Acceptance Criteria, a Trace
or evidence Reference, a Related Docs row, and anything in a spec document that no requirement block
covers. It leaves `Rationale`, `Research / Analysis`, `Implementation Notes`, `Change Notes` and the
Notes columns alone, because those describe what was true then — a Rationale regularly has to name
the broken value the requirement exists to repair.

That exemption is by section, not by tense. **Do not assert a current value in one of those
sections**: write "the bundled rules document" rather than its filename, or name the constant. A
present-tense claim written there goes unchecked, and if it carries no Markdown link the link
checker does not see it either.
| `#### Change Notes` | optional | A summary of the requirement change history |

### 18.2 Section Heading Rules

1. A section heading must use `####`.
2. Do not change section heading names.
3. Do not write the same section twice inside the same Requirement Block.
4. When a required section is empty, a validation error or warning occurs.

---

## 19. Requirement Statement Authoring Rules

### 19.1 Base Sentence Pattern

When the condition is stated ahead of the behavior, the following pattern is recommended.

```text
The system shall, in {condition/context}, {perform/provide/guarantee} {behavior/result/constraint}.
```

When the behavior is stated first and the condition trails it, the following pattern is recommended.

```text
The system shall {behavior/result/constraint} when {condition/context}.
```

### 19.2 Good Example

```md
#### Requirement

The system shall return an HTTP 401 response for a request whose access token has expired.
```

Why it is good:

1. The system behavior is clear.
2. The condition is clear.
3. The expected result is clear.
4. It is testable.

### 19.3 Bad Example

```md
#### Requirement

The system shall handle tokens appropriately.
```

Why it is bad:

1. The meaning of “appropriately” is unclear.
2. Which token is meant is unclear.
3. What result is expected is unclear.
4. It is hard to build verification criteria.

### 19.4 Forbidden or Warned Expressions

Avoid the following expressions where possible.

| Expression | Reason |
|---|---|
| appropriately | The judgment criterion is unclear |
| sufficiently | There is no measurement criterion |
| quickly | There is no performance criterion |
| securely | There is no security criterion |
| user-friendly | There is no UX criterion |
| in most cases | The range of the condition is unclear |
| if possible | Whether it is mandatory is unclear |
| if needed | The condition is unclear |
| later | The target is unclear |
| for now | Whether the requirement is temporary is unclear |

When such an expression is necessary, make the criterion concrete in the Acceptance Criteria or the Measurement Criteria.

This list is applied by a reviewer, not by validation, and no diagnostic reports a match. Every one of these words has an ordinary use that is not a weasel: "merge later" names a sequence, "a sufficiently vague request" names a trigger condition. What makes an occurrence a defect is that the sentence leaves the criterion undecided, which is a judgment a matcher cannot make.

---

## 20. Quality Criteria for Good Requirements

A requirement must satisfy the following criteria.

| Quality | Rule |
|---|---|
| Atomic | One requirement contains only one verifiable demand. |
| Verifiable | It can be confirmed by at least one of test, analysis, inspection, demonstration, or review. |
| Unambiguous | It does not give rise to differing interpretations. |
| Necessary | It is connected to an actual system goal, quality, constraint, user value, or operational need. |
| Feasible | It is implementable within the current technology, schedule, and environment. |
| Bounded | Its scope of application and its exclusions are clear. |
| Consistent | It does not conflict with other requirements. |
| Traceable | It can be linked to issues, PRs, tests, code, docs, and other requirements. |
| Reviewable | A reviewer can quickly judge the change scope and the verification criteria. |
| Maintainable | It is traceable in a Git diff with minimal changes. |

---

## 21. Acceptance Criteria Rules

### 21.1 Base Format

Acceptance Criteria must be written as a task list.

```md
#### Acceptance Criteria

- [ ] AC-1: Calling `GET /api/me` with an expired access token returns HTTP 401.
- [ ] AC-2: Calling `GET /api/me` with a valid access token returns HTTP 200 and the user summary information.
- [ ] AC-3: Re-requesting with an expired token does not restore the session.
```

### 21.2 AC ID Rules

1. The `AC-{N}:` format is recommended for each item.
2. Numbers increase from 1 within a Requirement Block.
3. AC numbers are never renumbered or reused. A test line or a `Covers` cell that names `AC-{N}` would otherwise bind to whatever criterion takes the number next. A criterion that stops describing intended behaviour is expired (§21.7), not deleted, and `replace_acceptance_criteria` skips every number an expired criterion holds. Validation reports two criteria with the same number in one block, live or expired, as `SRS-E078`.
4. AC IDs may be referenced from the `Covers` column of Verification Evidence.

### 21.3 Authoring Rules

1. Write at least one.
2. One AC expresses only one expected result.
3. Where possible, include the condition, the input, and the expected result.
4. A non-functional requirement includes a measurable criterion.
5. In the `verified` status, every AC must be `- [x]`.
6. Deleting an AC in order to meet the `verified` conditions is forbidden. When the criterion has changed, record the reason in `Change Notes`. Rewording a checked AC with `edit_acceptance_criterion` keeps its tick and reports `SRS-W086`: check that the evidence covers the new sentence, and untick the AC until it does. Expiring an AC for that purpose is forbidden as well: expire a criterion only when it no longer describes intended behaviour.
7. A live AC longer than 4,000 characters is reported as `SRS-W083`: it usually carries design prose or several conditions. Split it into atomic conditions with `edit_acceptance_criterion` and `append_acceptance_criterion`, and move design prose to Implementation Notes. The warning never blocks a write, and no write route refuses an AC for its length.
8. An AC judges a result this repository produces. Another system's behaviour belongs to that system's requirement: move it there and expire the original criterion naming that requirement as successor (§21.7).
9. A declared limitation or a scope statement is not an AC: write it in `Rationale` or `Implementation Notes`, or in the scope document's `Out of Scope`.
10. The writing tools put the `AC-{N}:` head on the line; the text a caller sends does not carry it. A text that begins with the head of the number the tool gives it has that head removed once, with an `SRS-W085` note in the result; a head with another number is refused, because it would bind `Covers` cells and test citations to the wrong criterion. A line that already repeats its head (`- [ ] AC-1: AC-1: …`) is reported as `SRS-W084`, saying whether the repeated number is the same or different; reword it with `edit_acceptance_criterion`. The warning blocks neither a write nor a dispatch, and reading a line never removes the repeated head.

### 21.4 Functional Requirement AC Example

```md
- [ ] AC-1: When a signed-out user calls a protected API, HTTP 401 is returned.
- [ ] AC-2: When a signed-in user calls the same API, HTTP 200 is returned.
- [ ] AC-3: The 401 response does not expose the authentication failure reason.
```

### 21.5 Performance Requirement AC Example

```md
- [ ] AC-1: A load test confirms that the p95 response time is 300ms or less.
- [ ] AC-2: Confirm that the error rate is 1% or less under a condition of 500 concurrent users.
```

### 21.6 Security Requirement AC Example

```md
- [ ] AC-1: Refresh tokens are not recorded in logs in plaintext.
- [ ] AC-2: Only hashed or encrypted values are stored in the refresh token store.
- [ ] AC-3: When token rotation fails, the existing token becomes unusable for reuse.
```

### 21.7 Expired Acceptance Criteria

A criterion whose behaviour moved to another requirement, or was dropped, keeps its number and its text and is marked expired with the date it stopped applying:

```md
- [x] AC-1: The status can be updated.
- [x] AC-2: ~~Evidence can be added.~~ [EXPIRED 2026-11-04 → FR-ARCH-002]
- [ ] AC-3: ~~The legacy flag is honoured.~~ [EXPIRED 2026-11-04]
```

1. The expired marker is written and removed only by the tool: the `expire_acceptance_criterion` mutation (MCP tool `expire_acceptance_criterion`, CLI `speckiwi expire-ac <id> <acId> --reason <text> [--successor <REQ-ID>]`) writes it with the writer's local date and appends a Change Notes row `Expired AC-{N}` carrying the required reason in the same patch. No tool removes a marker, so there is no command to look for: an expired criterion stays expired. A marker typed by hand has the same grammar and is read the same way, so a hand edit bypasses the reason record; do not type one. To revive the behaviour, add a criterion with a new number and say so in `Change Notes`.
2. The grammar is `AC-{N}: ~~<text>~~ [EXPIRED <YYYY-MM-DD>]`, or `[EXPIRED <YYYY-MM-DD> → <REQ-ID>]` naming the requirement that carries the behaviour now. The id stays in front of the strikethrough. The parser allows any spacing after `AC-{N}:`, one or more spaces between the closing `~~` and `[`, and trailing spaces; inside the brackets it requires `EXPIRED`, one space and the date, and for a successor one space, `→`, one space and the id. The date must be a real calendar day. A line that does not meet these rules is a live criterion.
3. An expired criterion counts nowhere: not in the status conditions of §21.3, release readiness coverage or test sufficiency. A requirement always keeps at least one live criterion, so the last live criterion cannot be expired; discard or supersede the requirement instead. Expiring a criterion never requires a status change first.
4. Its checkbox stays as it was: checking it, unchecking it or editing its text is refused.
5. A test line that still cites an expired criterion is listed by test sufficiency as an expired citation, and is not coverage. A `Covers` cell that names one is history, not stale evidence.
6. A successor named in the marker must be another requirement that exists and has not been withdrawn under §30. The tool refuses to write any other successor, and validation reports one found in a document as `SRS-E012`, like a dangling trace link.

### 21.8 Non-test Acceptance Criteria

A criterion that this repository's automated tests cannot reproduce, such as a check against a real external service or one that needs a person to look, is marked non-test:

```md
- [x] AC-3: Sign-in completes against the production authorization server. [NON-TEST]
```

1. The marker is written and removed only by the tool: `mark_acceptance_criterion_non_test` (CLI `speckiwi mark-ac-non-test <id> <acId> --reason <text>`) appends it and a Change Notes row `Marked AC-{N} non-test` carrying the required reason in the same patch, and `unmark_acceptance_criterion_non_test` (CLI `speckiwi unmark-ac-non-test`) removes it with an `Unmarked AC-{N} non-test` row. Both refuse a `verified` requirement. A marker typed by hand has the same grammar and is read the same way, so a hand edit bypasses the reason record; do not type one.
2. The grammar is `AC-{N}: <text> [NON-TEST]`: one or more spaces and `[NON-TEST]` closing a line with text before it. Any other spelling is part of an ordinary criterion's text. A line that is also expired (§21.7) is expired only.
3. Mark only a check this repository's automated tests cannot reproduce. A check a test could make is not a non-test criterion, whatever the test would cost to write.
4. Test sufficiency leaves a marked criterion out of its gaps and lists it under `nonTest` with the evidence rows that name it. A row names it when its `Type` is not `Test` and its `Covers` lists the criterion; `all` does not name it (§22.3). The kind of check, such as manual, inspection or demo, is the row's `Type`, not a second marker.
5. Rewording a marked criterion keeps the marker. Replacing all criteria of a block that holds one is refused until it is unmarked, because the replacement would drop the marker and its recorded reason.

---

## 22. Verification Evidence Rules

### 22.1 Base Format

```md
#### Verification Evidence

| Evidence ID | Type | Reference | Covers | Notes |
|---|---|---|---|---|
| VE-1 | Test | `src/test/AuthSessionExpirationTest.java` | AC-1, AC-2 | Session expiration API test |
| VE-2 | PR | https://github.com/org/repo/pull/456 | all | Implementation and test PR |
```

### 22.2 Evidence Type

| Type | Meaning |
|---|---|
| `Test` | A test file, test case, or test execution result |
| `PR` | An implementation or verification Pull Request |
| `Issue` | A requirement tracking issue |
| `Code` | A core implementation file or code location |
| `Review` | A review result, approval, or checklist |
| `Analysis` | An analysis document, experiment result, or benchmark |
| `Demo` | A demo video, screenshot, or demonstration record |
| `Monitoring` | An operational log, metric, alert, or dashboard |
| `Manual` | A manual verification record |
| `Command` | A command that ran the verification, recorded as the evidence itself |

### 22.3 Evidence ID Rules

1. The `VE-{N}` format is recommended for an Evidence ID.
2. Numbers increase from 1 within a Requirement Block.
3. Use `AC-1`, `AC-2`, `all`, or `-` in `Covers`.
4. In the `verified` status, `Covers = all`, or having every AC covered by evidence, is recommended.
5. `all` does not cover a criterion marked `[NON-TEST]` (§21.8): name it in `Covers` of a non-test row.

### 22.4 Evidence Reference Rules

1. Write a local file as an inline code path, relative to the project root. Example: `` `src/auth/session.ts` ``. A file name alone names a file at the project root and is not looked for anywhere else.
2. Write a GitHub Issue or PR as a URL.
3. Write a document as a Markdown link.
4. Do not write a file path that does not exist.
5. Do not write a false URL.
6. When evidence does not yet exist, do not change the status to `verified`.
7. On a `Test` row, the Reference names the test file and the command that ran it goes in Notes: a command written in the Reference, such as `./gradlew test`, is read as a path and refused unless it starts with `$` or a command name the tool knows. A command recorded as the evidence itself goes on a `Command` row, and release readiness reports a command its command evidence policy does not accept.

---

## 23. Trace Links Rules

Trace Links record the relationship between a requirement and an external artifact or another requirement.

### 23.1 Base Format

```md
#### Trace Links

| Type | Reference | Relation | Notes |
|---|---|---|---|
| Issue | https://github.com/org/repo/issues/123 | tracks | Tracks the session expiration requirement |
| PR | https://github.com/org/repo/pull/456 | implements | Implementation PR |
| Requirement | IR-FE-ROUTER-001 | depends_on | Depends on frontend routing handling |
| Doc | [Session policy analysis](../analysis/session-timeout-analysis.md) | informed_by | Policy decision rationale |
```

### 23.2 Trace Type

| Type | Meaning |
|---|---|
| `Issue` | A GitHub Issue, Linear ticket, Jira ticket, and the like |
| `PR` | Pull Request |
| `Commit` | Git commit |
| `Code` | A source file or code location |
| `Test` | A test file or test result |
| `Doc` | An analysis document, technical document, or operations document |
| `ADR` | architecture decision record |
| `Requirement` | Another requirement ID |
| `External` | An external standard, external document, or vendor document |

### 23.3 Relation Values

| Relation | Meaning |
|---|---|
| `tracks` | An issue or ticket tracks the requirement. |
| `implements` | A PR, commit, or code implements the requirement. |
| `verifies` | A test, review, analysis, or demo verifies the requirement. |
| `depends_on` | This requirement depends on another requirement. |
| `blocks` | This requirement blocks another requirement. |
| `conflicts_with` | It conflicts with another requirement. |
| `refines` | It makes another requirement more concrete. |
| `generalizes` | It generalizes another requirement further. |
| `supersedes` | It supersedes an existing requirement. |
| `superseded_by` | It is superseded by another requirement. |
| `informed_by` | It was informed by a document, an analysis, or external rationale. |
| `related_to` | A general related relationship. |
| `checked_compatible` | A compatibility cache row recording that two requirements were consistent with each other at a particular content revision. See §23.5. |

### 23.4 Relationship Rules

1. A `Requirement` reference must be a Requirement ID that actually exists.
2. Do not reference itself.
3. When a `depends_on` relationship forms a cycle, treat it as a warning or higher.
4. For a `conflicts_with` relationship, record the resolution plan in `Open Questions` or `Change Notes`.
5. When using `supersedes` or `superseded_by`, also updating `Supersedes` or `Superseded By` in the metadata is recommended.

### 23.5 checked_compatible (compatibility cache)

`checked_compatible` is an advisory cache relation recording that two requirements were consistent with each other at a particular content revision, identified by a `semanticSha`. Unlike the other relations it follows the rules below.

1. **Notes token grammar.** The `Notes` cell of the Trace Links row holds `key: value` items separated by `; ` (a semicolon and a space), and a key uses lowercase letters and hyphens only. The recognised keys are `fpv` (the formula version, for example `fpv1`), `self` (this requirement's semanticSha), `peer` (the other requirement's semanticSha), and `checked-at` (the time or marker of the check). The value character set is restricted to alphanumerics, hyphen, colon, and dot; arbitrary text is not accepted. The general cell-safety rule that rejects `|`, CR, and LF is not sufficient on its own, so a dedicated tokeniser enforces the character set.

2. **semanticSha normalisation contract (`fpv1`).** The `self` and `peer` pins are normalised content hashes of a requirement. Normalisation converts CRLF to LF, strips trailing whitespace from each line, collapses each run of whitespace to one space, and trims the ends. The hash input is the normalised requirement statement, the Acceptance Criteria text excluding their checked state, the scope, and the metadata excluding `Status` and `Stability`. Status and stability are deliberately excluded, so a lifecycle transition alone does not invalidate a pin — and neither does it re-validate one. Trace Links, Verification Evidence, and Change Notes are excluded too, so recording a check does not by itself invalidate the pin it records.

3. **Validation treatment.** A `checked_compatible` row is validated for referential existence only: the referenced Requirement ID must exist. Liveness — whether a pin has gone stale against the current content, and the status or stability of either endpoint — is not enforced and never blocks a release gate. A stale or missing pin surfaces as advisory data through the compatibility edge listing rather than as a validation error. Create, refresh, and revoke these rows with the dedicated compatibility mutations rather than by editing the table.

---

## 24. Research / Analysis Rules

### 24.1 Purpose

Research / Analysis links the investigation, experiment, comparison, technical analysis, and decision rationale that support a requirement.

### 24.2 Base Format

```md
#### Research / Analysis

- [Session expiration policy analysis](../analysis/session-timeout-analysis.md)
- [Comparison of JWT and opaque tokens](../analysis/token-strategy-comparison.md)
- [ADR on the token storage method](../adr/0001-use-session-cookie.md)
```

### 24.3 Rules

1. Research / Analysis is not required.
2. Writing it is recommended when `Risk = high`, `Risk = critical`, or `Stability = draft`.
3. When it depends on an external system, a vendor API, a security policy, or a performance figure, link the rationale document.
4. When the conclusion of an analysis document changes, re-review the linked requirements.
5. Do not put the research content itself at length into the Requirement Statement.

---

## 25. Implementation Notes Rules

Implementation Notes are the details for the implementer to refer to. This section is not the requirement itself.

```md
#### Implementation Notes

- The backend middleware detects token expiration.
- Frontend redirect handling is covered by `IR-FE-ROUTER-001`.
- The test uses an expired token fixture.
```

Rules:

1. Do not hide mandatory behavior that belongs in the Requirement Statement inside Implementation Notes.
2. When the implementation method is a mandatory condition, split it into a separate `constraint` requirement.
3. The meaning of the requirement must not change even when the implementation details change.
4. When implementation notes become excessively long, split them into `docs/tech/*.md`.

---

## 26. Change Notes Rules

Change Notes briefly record the reason for and the impact of a requirement change. Git is responsible for the detailed change history.

```md
#### Change Notes

| Date | Change | Reason |
|---|---|---|
| 2026-05-07 | Changed Target from `v0.1` to `v0.2` | Delay in finalizing the refresh token policy |
| 2026-05-10 | Added AC-3 | Need to prevent session restoration on re-request |
```

Rules:

1. It is not necessary to record every trivial wording fix.
2. Record it when the meaning of Target, Status, Acceptance Criteria, or Requirement Statement changes.
3. When a requirement of a `frozen` target is modified, write Change Notes.
4. Write the reason for the change concretely.

---

## 27. Complete Requirement Block Example

```md
### FR-AUTH-001 — Require re-login when the session expires

| Field | Value |
|---|---|
| Type | functional |
| Target | v0.1 |
| Status | in_progress |
| Priority | high |
| Tags | auth, session, security |
| Risk | medium |
| Stability | stable |
| Verification Method | test, inspection |
| GitHub Issue | https://github.com/org/repo/issues/123 |
| Related Docs | [Session policy analysis](../analysis/session-timeout-analysis.md), [Token design](../tech/auth-token-design.md) |

#### Requirement

The system shall return an HTTP 401 response for a request whose access token has expired.

#### Rationale

If access to protected APIs continues to be allowed in an expired authentication state, security and user state consistency problems arise.

#### Acceptance Criteria

- [ ] AC-1: Calling `GET /api/me` with an expired access token returns HTTP 401.
- [ ] AC-2: The HTTP 401 response does not expose the refresh token value.
- [ ] AC-3: Re-requesting with an expired access token does not restore the session.

#### Verification Evidence

| Evidence ID | Type | Reference | Covers | Notes |
|---|---|---|---|---|
| VE-1 | Test | `src/test/AuthSessionExpirationTest.java` | AC-1, AC-3 | Session expiration API test |
| VE-2 | Review | https://github.com/org/repo/pull/456 | AC-2 | Security response field review |

#### Trace Links

| Type | Reference | Relation | Notes |
|---|---|---|---|
| Issue | https://github.com/org/repo/issues/123 | tracks | Session expiration requirement |
| PR | https://github.com/org/repo/pull/456 | implements | Implementation PR |
| Doc | [Session policy analysis](../analysis/session-timeout-analysis.md) | informed_by | Policy decision rationale |

#### Research / Analysis

- [Session policy analysis](../analysis/session-timeout-analysis.md)
- [Token design](../tech/auth-token-design.md)

#### Implementation Notes

- The authentication middleware determines access token expiration.
- The refresh token reissue flow is covered by a separate requirement.

#### Change Notes

| Date | Change | Reason |
|---|---|---|
| 2026-05-07 | Initial authoring | Definition of authentication scope v0.1 |
```

---

## 28. Non-functional Requirement Authoring Rules

A non-functional requirement includes a measurable criterion as far as possible.

### 28.1 Performance

```md
### PERF-SEARCH-001 — Search response time criterion

| Field | Value |
|---|---|
| Type | performance |
| Target | v0.2 |
| Status | planned |
| Priority | high |
| Tags | search, performance |
| Verification Method | test, analysis |

#### Requirement

The system shall keep the p95 response time of a normal search request at 500ms or less on an index of 10,000 documents.

#### Rationale

When search responses are slow, the implementer's flow of exploring requirements is broken.

#### Acceptance Criteria

- [ ] AC-1: In a benchmark using a 10,000-document fixture, the p95 response time is 500ms or less.
- [ ] AC-2: The benchmark result is recorded in `docs/analysis/search-benchmark.md`.
```

### 28.2 Security

```md
### SEC-AUTH-001 — Forbid authentication token exposure in logs

| Field | Value |
|---|---|
| Type | security |
| Target | v0.1 |
| Status | planned |
| Priority | critical |
| Tags | auth, token, logging |
| Verification Method | test, inspection |

#### Requirement

The system shall not record raw access tokens and refresh tokens in the application log.

#### Acceptance Criteria

- [ ] AC-1: The authentication failure log does not contain a raw token.
- [ ] AC-2: The debug log does not contain a raw token either.
- [ ] AC-3: A related logging test exists.
```

### 28.3 Observability

```md
### OBS-AUTH-001 — Record authentication failure metrics

| Field | Value |
|---|---|
| Type | observability |
| Target | v0.1 |
| Status | planned |
| Priority | medium |
| Tags | auth, metrics |
| Verification Method | test, monitoring |

#### Requirement

The system shall record authentication failure events as metrics broken down by cause.

#### Acceptance Criteria

- [ ] AC-1: An expired-token failure is recorded as `auth_failure_total{reason="expired"}`.
- [ ] AC-2: An invalid-signature failure is recorded as `auth_failure_total{reason="invalid_signature"}`.
- [ ] AC-3: A metric label does not contain a raw token or user secret information.
```

---

## 29. Requirement Splitting and Merging Rules

### 29.1 Cases That Must Be Split

Split the requirement in the following cases.

1. Different actors are involved.
2. Different system boundaries are involved.
3. Different verification methods are required.
4. Functional behavior and a performance criterion are mixed together.
5. A single AC list becomes too long.
6. They must be placed in different targets.
7. One part is implemented while another part is blocked.

### 29.2 Cases That May Be Merged

Merging is allowed in the following cases.

1. The two requirements demand effectively the same behavior.
2. Even though they are separate, their verification criteria are completely identical.
3. One is a simple repetition of the other.
4. Keeping them causes duplicate implementation or conflict.

### 29.3 Merge Handling

Keep the representative requirement and leave the removed requirement in the `discarded` status.

```md
| Status | discarded |
| Superseded By | FR-AUTH-001 |
```

Add the following to the Trace Links of the representative requirement.

```md
| Requirement | FR-AUTH-009 | supersedes | Merge of a duplicate requirement |
```

---

## 30. Deletion and Discard Rules

By default, handle requirement deletion as a change to the `discarded` status rather than as physical deletion.

Cases where physical deletion is allowed:

1. The requirement was added by mistake.
2. There is no related issue, PR, test, code, or evidence.
3. No other requirement references it.
4. It has no separate tracking value beyond Git history.

Otherwise, discard it as follows.

```md
| Status | discarded |
```

Record the reason for discarding in `Change Notes`.

```md
#### Change Notes

| Date | Change | Reason |
|---|---|---|
| 2026-05-07 | Changed Status to `discarded` | Merged into `FR-AUTH-001` |
```

### 30.1 Discarded Marker

When an `update_status` mutation moves a requirement to `Status=discarded`, the following marker is applied automatically to that Requirement Block's heading. The author never has to attach the marker with a separate `Edit`: one mutation call completes as one line patch, which preserves the Markdown-as-source principle in §2.1.

Base transformation:

```text
### REQ-ID — Title
  →  ### ~~REQ-ID — Title~~ [DISCARDED]
```

When a single `supersedes` trace link exists:

```text
### ~~REQ-ID — Title~~ [DISCARDED → see REQ-Y]
```

When several `supersedes` trace links exist, the count of the remaining ones is written as `+N`:

```text
### ~~REQ-ID — Title~~ [DISCARDED → see REQ-Y +2]
```

`REQ-Y` is the requirement that supersedes this one, and `N` is the number of further requirements that also supersede it. The successor is found by looking for rows that point **at** this requirement, not by reading this requirement's own table:

- Scan every requirement in the repository for a `Trace Links` row matching `Type=Requirement`, `Relation=supersedes`, `Reference=<this requirement's ID>`.
- Order the matches by source file path and then by line.
- The **owning** requirement of the first match — the one whose block the row sits in — fills the `see` slot.
- The number of remaining matches is `N`.

This is the direction §29.3 already asks you to author: the row lives on the requirement that supersedes, not on the one being superseded. A `supersedes` row placed in the discarded requirement's own table names no successor and leaves the marker bare.

On revival — a transition to any other status — the mutation removes both the strikethrough (`~~`) and the `[DISCARDED ...]` marker, restoring the original `### REQ-ID — Title` form.

Because the marker is part of the heading the tool writes, the heading emphasis restriction in §6.3 and §10.3 does not apply to it. A consumer must not strip a tool-written marker by hand: doing so breaks the coupling between the heading and the `Status` row that the mutation maintains.

### 30.2 Draft Marker

Any requirement at `Stability=draft` carries this marker, whether it reached draft by an `update_stability` mutation or was created that way. The marker states the stability, not how the requirement arrived at it. Unlike the discarded marker, no strikethrough is applied.

When `add_requirement` omits `stability` the tool applies `draft`, so a requirement created without an explicit stability is written with this marker and is subject to the draft gates in §14 and §30.2.

Base transformation:

```text
### REQ-ID — Title
  →  ### REQ-ID — Title [DRAFT — pending decision]
```

When a single `conflicts_with` trace link exists:

```text
### REQ-ID — Title [DRAFT — pending decision, see REQ-Y]
```

When several `conflicts_with` trace links exist:

```text
### REQ-ID — Title [DRAFT — pending decision, see REQ-Y +1]
```

The `see` slot and the `+N` count follow the same four steps as §30.1, matching `Relation=conflicts_with` rows that point at this requirement.

When the stability leaves draft, the mutation removes the `[DRAFT ...]` marker, restoring the original `### REQ-ID — Title` form.

### 30.3 Tool Compliance

The mutation, parser, validator, and renderer must recognise and produce the §30.1 and §30.2 notation together. An `update_status` call applies the following as a single line-patch transaction:

1. Toggle the marker on the heading line.
2. Update the `Status` row of the metadata table.
3. Append a row to the `Change Notes` table, when the call supplies a change note.

Those three changes all live in the requirement's own file, and they are applied on one snapshot with a temp-file-and-rename atomic write, so that file cannot be left partially updated. The index rollup is not part of that transaction: refreshing the Status Summary and Requirement Type Summary in `00.index.md` is a separate follow-up write to a different file, and it can fail after the requirement file has already been written. A call that reports a failed rollup has changed the requirement; re-run `sync_index` rather than re-running the status change.

**One mutation targets one requirement.** A mutation tool takes a single Requirement ID per call. Do not introduce or expose a bulk-archive or bulk-finalize tool that flips the `Status` or `Stability` of several requirements at once, or that empties the Active Target in one call. Such a tool becomes a route around the per-requirement evidence and stability gates. Express an operational scenario such as a release cleanup as repeated per-requirement calls, reporting through a dry run first.

**Mutation tool kinds.** The policy is expressed as a classification rather than as a negotiated exception list. Every mutation tool declares exactly one of three kinds in its schema metadata:

- `req-scoped` — atomically changes one Requirement Block. An `id` is required and an array is rejected. Examples: `update_status`, `update_stability`, `check_acceptance_criteria`, `add_verification_evidence`, `add_trace_link`, `append_section_note`.
- `log-append` — appends a row to an aggregate table. A legitimate array input such as `requirementIds` is allowed, because it carries no status or stability change. Example: `add_completed_work`.
- `workspace` — updates workspace or target scoped metadata and takes no `id`. Examples: `set_active_target`, `set_target_goal`, `init_project`, and `add_requirement`, which creates a new requirement rather than mutating a single existing one.

A tool classified `req-scoped` rejects an array `id` at schema validation. A new mutation tool must declare one of the three kinds.

**The compatibility-check exception.** `add_compatibility_check`, `refresh_compatibility_check` and `revoke_compatibility_check` are classified `req-scoped` but act on a requirement pair rather than on one requirement, so they take `aReqId` and `bReqId` instead of `id`. The `req-scoped` rule that an `id` is required and an array is rejected does not reach them; what carries over is the part that matters — one call names one edge, and neither tool accepts a list of edges.

### 30.4 Non-standard Markers

An existing SRS may carry notation that differs from §30.1 and §30.2 — `[OBSOLETE]`, `[deprecated]`, an empty strikethrough, and the like. Only `DISCARDED` and `DRAFT` are recognised as markers; any other `[...]` token is read as part of the requirement title, so the heading still parses and the requirement is still found.

Within the title portion of a heading (`### REQ-ID — Title`):

- The `[<REQ-ID>]` form, for example `[FR-AUTH-002]`, is a dependency citation or cross reference and is fine to keep.
- Any other `[...]` token, for example `[TBD]`, `[NOTE]`, or `[OBSOLETE]`, carries no meaning to the tool. It is not a status signal, and no mutation will ever add, change, or remove it. Do not use one where §30.1 or §30.2 already defines a marker: a requirement marked `[OBSOLETE]` by hand is not discarded, and every query and gate will treat it as live.

Validation does not report a non-standard marker. Nothing in the tool converts one to the standard form either — that is deliberate, so a parse or a validate run never rewrites a consumer's heading. Use `update_status` and `update_stability` to reach the standard markers.

### 30.5 Governing Rules Version

Which rules version governs an SRS package is determined by the version token in the file name that the `Rules` row of its metadata table links to. Front matter is not used, which preserves the Markdown-as-source principle in §2.1.

The `Rules` row appears in the metadata table of `docs/spec/00.index.md`, and a package may additionally carry one in `docs/spec/90.appendix.md`. The file name is matched with:

```text
SRS-MD-Rules-v(\d+\.\d+\.\d+)\.md
```

Recognition rules for the row:

- Key spelling: `| Rules | ... |` is canonical; `| rules | ... |` is accepted after case normalisation.
- Surrounding padding: cells are trimmed by the Markdown table parser before the expression is applied.
- Link body: both a relative path (`../rule/...`) and a repository-root path (`./docs/rule/...`) are accepted.

The markers in §30.1 and §30.2 are part of every rules version from `1.1.0` onward, so a package whose `Rules` row names this document governs by them. `speckiwi init` keeps the row aligned with the rules document it installs, so the row and the installed document do not drift apart.

The version token is read for exactly that alignment. No runtime behaviour selects rules by that version: a release bundles exactly one rules version, `init` writes the row that names it, `upgrade` repairs a row that names a document the release no longer ships, and `doctor` reports a row that has drifted. So the token tells a reader and a reviewer which version governs; it does not switch a parser or a validator between two rule sets.

---

## 31. Script Parsing Contract

This section is the contract that a repo-local script or an AI agent must follow when interpreting SRS documents.

### 31.1 Files the Parser Must Recognize

Default glob:

```text
docs/spec/**/*.srs.md
```

Index document:

```text
docs/spec/00.index.md
```

### 31.2 Minimum Fields the Parser Must Extract

| Field | Source |
|---|---|
| `id` | requirement heading |
| `title` | requirement heading |
| `file` | file path |
| `type` | metadata table |
| `target` | metadata table |
| `status` | metadata table |
| `priority` | metadata table |
| `tags` | metadata table |
| `githubIssue` | metadata table |
| `relatedDocs` | metadata table |
| `requirement` | `#### Requirement` section |
| `acceptanceCriteria` | task list under `#### Acceptance Criteria` |
| `verificationEvidence` | table under `#### Verification Evidence` |
| `traceLinks` | table under `#### Trace Links` |

### 31.3 Parsing Steps

1. Read the index metadata, Target Map, and Scope Map from `docs/spec/00.index.md`.
2. Find the list of `docs/spec/**/*.srs.md` files.
3. Find the Requirement headings in each file.
4. Extract the range from a heading up to just before the next Requirement heading as a block.
5. Read the first table of the block as the metadata table.
6. Extract the body of each `####` section heading.
7. Read the Acceptance Criteria task list.
8. Read the Verification Evidence and Trace Links tables.
9. Apply the validation rules.

In the v1.2.0 hardening target, the parser ignores heading-like text inside fenced code blocks and limits the Requirement Block boundary to the next valid requirement heading, the next relevant top-level `##` section, or the end of the file. Duplicate section headings inside the same Requirement Block, nested Acceptance Criteria, forbidden heading content, and malformed table rows must also be reported as diagnostics.

### 31.4 What the Parser Must Not Do

1. Do not automatically reorder the whole SRS document.
2. Do not change formatting arbitrarily.
3. Do not automatically translate section heading names.
4. Do not infer Markdown meaning to create hidden state.
5. Do not replace the source text by arbitrarily summarizing the Requirement Statement.
6. Do not generate links or evidence that do not exist.

---

## 32. Validation Script Specification

Repo-local scripts are not required, but when a repository provides them, the following behavior is recommended.

### 32.1 validate-spec

```bash
node scripts/spec/validate-spec.js
```

Validation items:

| Code | Severity | Title |
|---|---|---|
| `SRS-E001` | error | Malformed requirement heading |
| `SRS-E002` | error | Duplicate requirement ID |
| `SRS-E003` | error | Required metadata field missing |
| `SRS-E004` | error | Type does not match requirement ID prefix |
| `SRS-E005` | error | Invalid requirement status |
| `SRS-E006` | error | Invalid requirement priority |
| `SRS-E007` | error | Invalid requirement risk |
| `SRS-E008` | error | Acceptance Criteria section missing |
| `SRS-E010` | error | Verified requirement lacks checked AC or evidence |
| `SRS-E011` | error | Invalid requirement stability |
| `SRS-E012` | error | Trace requirement reference missing |
| `SRS-E013` | error | Target Map table missing |
| `SRS-E014` | error | Scope Map table missing |
| `SRS-E015` | error | Scope prefix is not registered |
| `SRS-E016` | error | Scope document is missing |
| `SRS-E017` | error | Active Target is not registered |
| `SRS-E018` | error | Duplicate requirement section |
| `SRS-E019` | error | Nested acceptance criterion |
| `SRS-E020` | error | Forbidden requirement heading content |
| `SRS-E021` | error | Malformed metadata table row |
| `SRS-E022` | error | Duplicate Target Map target |
| `SRS-E023` | error | Duplicate Scope Map prefix |
| `SRS-E024` | error | Multiple active targets |
| `SRS-E025` | error | Scope document file missing |
| `SRS-E032` | error | Stale mutation snapshot |
| `SRS-E033` | error | Verified draft requirement |
| `SRS-E050` | error | Workflow artifact path escapes workspace |
| `SRS-E051` | error | Ambiguous workflow artifact |
| `SRS-E065` | error | SRS mutation lock active |
| `SRS-E070` | error | Workflow mutation owner denied |
| `SRS-E071` | error | Invalid workflow mutation request |
| `SRS-E072` | error | Workflow mutation idempotency mismatch |
| `SRS-E073` | error | Workflow logical-delete denied |
| `SRS-E074` | error | Workflow dependency blocked |
| `SRS-E075` | error | MCP workspace root override rejected |
| `SRS-E076` | error | Ambiguous Requirement ID reference |
| `SRS-E077` | error | MCP server unbound |
| `SRS-E078` | error | Duplicate acceptance criterion number |
| `SRS-E079` | error | Unresolved Git conflict marker |
| `SRS-E080` | error | MCP write fenced |
| `SRS-W001` | warning | Rationale section missing |
| `SRS-W002` | warning | Target is not registered |
| `SRS-W003` | warning | Related Docs local link missing |
| `SRS-W004` | warning | GitHub Issue URL format invalid |
| `SRS-W008` | warning | High risk requirement lacks Research / Analysis |
| `SRS-W009` | warning | Frozen target changed without Change Notes |
| `SRS-W010` | warning | Active Target row is not active |
| `SRS-W011` | warning | Completed Work Log date is invalid |
| `SRS-W012` | warning | Completed Work Log target is not registered |
| `SRS-W013` | warning | Completed Work Log scope is not registered |
| `SRS-W014` | warning | Completed Work Log requirement is missing |
| `SRS-W015` | warning | Completed Work Log requirement is not completed |
| `SRS-W016` | warning | Malformed Verification Evidence table row |
| `SRS-W017` | warning | Malformed Trace Links table row |
| `SRS-W018` | warning | Unregistered scope SRS document |
| `SRS-W019` | warning | Status Summary drift |
| `SRS-W020` | warning | Requirement Type Summary drift |
| `SRS-W022` | warning | Legacy volatile stability |
| `SRS-W023` | warning | Draft requirement in active or released target |
| `SRS-W024` | warning | Malformed Completed Work Log report path |
| `SRS-W025` | warning | Completed Work Log duplicate across index and history |
| `SRS-W040` | warning | Target Goal block conflict between index and appendix |
| `SRS-W041` | warning | Completed Work Log duplicate source |
| `SRS-W044` | warning | Step requirement shadows a body requirement id |
| `SRS-W045` | warning | Step carries too many requirements |
| `SRS-W050` | warning | Workflow artifact parse warning |
| `SRS-W051` | warning | Workflow artifact companion missing |
| `SRS-W052` | warning | Invalid workflow JSONL line |
| `SRS-W053` | warning | Duplicate workflow JSONL event key |
| `SRS-W054` | warning | Invalid workflow JSONL correction chain |
| `SRS-W055` | warning | Unsupported workflow JSONL schema version |
| `SRS-W056` | warning | Workflow JSONL missing trailing LF |
| `SRS-W057` | warning | Workflow task dependency issue |
| `SRS-W058` | warning | Workflow PM and coder state conflict |
| `SRS-W059` | warning | Workflow artifact hash is stale |
| `SRS-W060` | warning | Workflow plan checkbox drift |
| `SRS-W061` | warning | Workflow legacy trace field |
| `SRS-W062` | warning | Workflow stale lock |
| `SRS-W063` | warning | Workflow worklog audit mismatch |
| `SRS-W064` | warning | Workflow task missing req_ids |
| `SRS-W065` | warning | SRS status cache fallback |
| `SRS-W066` | warning | SRS status cache write failed |
| `SRS-W067` | warning | SRS mutation lock bypassed |
| `SRS-W068` | warning | Stale SRS mutation lock recovered |
| `SRS-W069` | warning | Invalid workflow deleted status |
| `SRS-W070` | warning | Scope documents share a leading number |
| `SRS-W071` | warning | Requirement heading outside a Requirements section |
| `SRS-W072` | warning | Numbered document shares a leading number with a scope document |
| `SRS-W073` | warning | Requirement text quotes a stale value of a shipped constant |
| `SRS-W074` | warning | Trace link path missing |
| `SRS-W075` | warning | Malformed Change Notes table row |
| `SRS-W076` | warning | SRS mutation lock left after its mutation |
| `SRS-W077` | warning | Verification Evidence covers a range of criteria |
| `SRS-W078` | warning | Dependency stated only in prose |
| `SRS-W079` | warning | PRD reference names a missing file or item |
| `SRS-W080` | warning | depends_on Trace Link row names no requirement |
| `SRS-W081` | warning | Trace Link row points at a discarded requirement |
| `SRS-W082` | warning | Verification Evidence reference does not resolve yet |
| `SRS-W083` | warning | Acceptance criterion is longer than the threshold |
| `SRS-W084` | warning | Acceptance criterion repeats its line head |
| `SRS-W085` | info | Acceptance criterion head removed from the written text |
| `SRS-W086` | warning | Checked acceptance criterion reworded |
| `SRS-W087` | warning | Lines still name the old id after a Requirement ID collision repair |
| `SRS-W088` | warning | Collision repair plan leaves ambiguous references |

This table lists every code `validate-spec` can emit, and only those. A code the runtime cannot produce is not listed, because a listed code reads as an enforced check.

Three rows above are the exception: they are registered `SRS-` codes that a writing tool reports with its own result and `validate-spec` never emits, `SRS-W086` when `edit_acceptance_criterion` rewords a checked criterion, `SRS-W087` when a Requirement ID collision repair leaves code, test or completed-work lines naming the old id, and `SRS-W088` when a collision repair plan leaves ambiguous references that apply will refuse.

Three surfaces report findings that this table does not cover, and none is a gap in it:

- Release readiness returns its findings as typed result fields rather than as codes. An empty release target arrives as a blocking reason, and coverage gaps, missing evidence references, command evidence policy violations and broken trace links arrive as `acCoverageGaps`, `missingEvidenceReferences`, `commandEvidencePolicyViolations` and `brokenTraceLinks`, which is also what its `ready` flag is computed from.
- Step validation reports step-scoped diagnostics, which `validate-spec` never produces. Most of them are advisories and one is not: `STEP_ACCEPTANCE_MISSING` is raised at `error` severity when a `tdd` step has no authored `design.md` and its `intent.md` carries no `## Acceptance` section with an `AC-<n>: WHEN … SHALL …` line, and it fails the `speckiwi step validate` exit code. Two of the advisories are `SRS-` codes and so are registered and listed in the table above — `SRS-W044` for a step requirement that shadows a body requirement id, and `SRS-W045` for a step carrying too many requirements — even though the row belongs to step validation rather than to `validate-spec`. The rest live in namespaces this table does not cover: `STEP_DIRECT_CONFLICT` for two active steps on one requirement, `SDS-W051` through `SDS-W053` for step design advisories, `STEP_ACCEPTANCE_MISSING` for a step without a written acceptance contract, and `STEP_PROMOTE_NO_EVIDENCE` when a step is promoted without evidence outside `tdd` mode.
- The roadmap check reads `docs/roadmap.md`, which `validate-spec` never reads, and reports `ROADMAP-` codes. They are registered, so `explain` resolves them, and they are listed in Appendix A rather than here.

In the v1.2.0 hardening target, the diagnostic code table above is aligned with the code-level diagnostic registry through a contract-tested or generated relationship. A registry entry must include the code, severity, title, message template, source rule, and since values, and every code in the `SRS-` namespace that any surface emits must be registered, which is why step validation's two `SRS-` advisories appear above. The `SDS-` and `STEP_` namespaces are outside this contract and are not required to be registered. The `ROADMAP-` namespace is registered as well, and its codes are aligned with Appendix A instead of this table.

In the v1.2.0 hardening target, index consistency diagnostics are extended as well. A duplicate Target Map target, a duplicate Scope Map prefix, multiple active target rows, a missing scope document file, an unregistered `.srs.md` file, Status Summary drift, and Requirement Type Summary drift must be reported as diagnostics.

### 32.2 list-by-target

```bash
node scripts/spec/list-by-target.js v0.1
```

Recommended output:

```text
Target: v0.1

planned
- FR-AUTH-001 Require re-login when the session expires

in_progress
- SEC-AUTH-001 Forbid authentication token exposure in logs

verified
- OBS-AUTH-001 Record authentication failure metrics
```

Recommended JSON output:

```bash
node scripts/spec/list-by-target.js v0.1 --json
```

### 32.3 list-by-status

```bash
node scripts/spec/list-by-status.js in_progress
```

### 32.4 update-status

```bash
node scripts/spec/update-status.js FR-AUTH-001 implemented
```

Rules:

1. Find the block by Requirement ID.
2. Modify only the `Status` row of the metadata table.
3. On the transition to `verified`, validate the Acceptance Criteria and the Verification Evidence.
4. On failure, do not change the document.
5. Do not change the formatting of the whole document.

### 32.5 summarize-target

```bash
node scripts/spec/summarize-target.js v0.1
```

Output items:

1. Total count per target
2. Count per status
3. Count per type
4. List of blocked requirements
5. List of implemented but not verified requirements
6. List of verified requirements
7. List of requirements with missing evidence

### 32.6 extract-requirements

```bash
node scripts/spec/extract-requirements.js --json
```

Outputs JSON for machine processing. This output is a derived result, not the source of truth.

---

## 33. AI Coding Agent Work Rules

### 33.1 Before Implementation

Before implementation, the AI coding agent performs the following.

1. Check `docs/spec/00.index.md`.
2. Find the Scope SRS document related to the work.
3. Read the related Requirement Block.
4. Check `Requirement`, `Rationale`, `Acceptance Criteria`, `Trace Links`, and `Implementation Notes`.
5. When multiple requirements are involved, decide the implementation order on the basis of target and status.

### 33.2 During Implementation

1. Use the Acceptance Criteria as the implementation criteria.
2. Do not add large behavior that is not in the specification.
3. When a requirement is ambiguous, first consider adding an `Open Question` or `Change Notes` to the Requirement Block.
4. When a constraint discovered during implementation changes the meaning of the requirement, update the SRS along with it.

### 33.3 After Implementation

1. Add the related test, PR, and code path to the Verification Evidence.
2. Update satisfied Acceptance Criteria to `- [x]`.
3. When the code is implemented but verification evidence is insufficient, leave it as `implemented`.
4. When every AC is satisfied and evidence exists, it may be changed to `verified`.
5. When the reason for a change is important, record it in `Change Notes`.

### 33.4 Forbidden Actions

The AI coding agent must not do the following.

1. Do not arbitrarily rewrite the whole SRS document.
2. Do not reuse a Requirement ID.
3. Do not delete Acceptance Criteria in order to meet the `verified` conditions.
4. Do not fabricate issues, PRs, tests, code paths, or evidence.
5. Do not write a local file link that does not exist.
6. Do not arbitrarily change heading, metadata table, or section heading names.
7. Do not add YAML front matter or raw HTML.
8. Do not use a disallowed status such as `done`.

---

## 34. Review Rules

Check the following when reviewing an SRS change.

| Check | Question |
|---|---|
| ID | Is the ID globally unique? |
| Type | Do the ID prefix and the Type match? |
| Scope | Is it in the correct scope document? |
| Target | Is it a target registered in the Target Map? |
| Status | Does it match the actual implementation/verification state? |
| Statement | Is it a single requirement, and is it free of ambiguity? |
| AC | Are the acceptance criteria verifiable? |
| Evidence | Is there evidence appropriate to the status? |
| Trace | Are the related issues, PRs, tests, and docs linked? |
| Diff | Is it free of unnecessary bulk formatting changes? |
| Conflict | Is it free of conflicts with other requirements? |

---

## 35. Baseline and Release Operations

### 35.1 Baseline

A baseline means the state of the SRS at a specific point in time. Managing it with a Git tag or a release branch is recommended.

Example:

```bash
git tag srs-v0.1-baseline
```

### 35.2 Target Freeze

When a Target is `frozen`, apply the following rules.

1. Adding a new requirement requires review.
2. Changing Acceptance Criteria requires Change Notes.
3. Status changes are allowed, but the evidence conditions must be observed.
4. Reviewer confirmation is recommended for moving a Target.

### 35.3 Release Check

To judge a specific target as a release candidate, check the following.

1. Are there no `blocked` requirements?
2. Do any `planned` or `in_progress` requirements remain in the release scope?
3. Among the `implemented` requirements, is there any that needs verification?
4. Is the evidence of the `verified` requirements valid?
5. Have all critical/high priority requirements been handled?

---

## 36. Anti-patterns

### 36.1 Oversized Requirement

Bad example:

```md
### FR-AUTH-001 — Implement the authentication system
```

Problems:

1. It is too broad.
2. The number of ACs becomes excessive.
3. It is hard to distinguish the parts that are implemented from the parts that are not.

Improvement:

```md
### FR-AUTH-001 — Issue an access token on successful login
### FR-AUTH-002 — Require re-login when the session expires
### FR-AUTH-003 — Handle refresh token rotation
```

### 36.2 Unmeasurable Quality Requirement

Bad example:

```md
The system shall respond quickly.
```

Improvement:

```md
The system shall keep the p95 response time of a normal search request at 500ms or less on an index of 10,000 documents.
```

### 36.3 Marking Complete Without Verification

Bad example:

```md
| Status | verified |

#### Acceptance Criteria

- [ ] AC-1: On login failure, HTTP 401 is returned.
```

Problems:

1. The AC is not checked.
2. There is no evidence.
3. The verified conditions are not satisfied.

### 36.4 Hiding a Requirement in Implementation Notes

Bad example:

```md
#### Requirement

The system shall provide a login feature.

#### Implementation Notes

- On failure it must return 401.
- The token must expire after 30 minutes.
```

Improvement:

1. Split the 401 response requirement into a separate requirement.
2. Split the token expiration policy into a separate security or functional requirement.

---

## 37. Minimal Template

Use the following template when adding a new requirement.

```md
### FR-SCOPE-001 — Requirement title

| Field | Value |
|---|---|
| Type | functional |
| Target | v0.1 |
| Status | planned |
| Priority | medium |
| Tags | example |
| Risk | medium |
| Stability | evolving |
| Verification Method | test |
| GitHub Issue | - |
| Related Docs | - |

#### Requirement

The system shall perform {expected behavior} in {condition}.

#### Rationale

Write the reason why this requirement is needed.

#### Acceptance Criteria

- [ ] AC-1: When {condition}, {expected result} occurs.

#### Verification Evidence

| Evidence ID | Type | Reference | Covers | Notes |
|---|---|---|---|---|

#### Trace Links

| Type | Reference | Relation | Notes |
|---|---|---|---|

#### Research / Analysis

- -

#### Implementation Notes

- -

#### Change Notes

| Date | Change | Reason |
|---|---|---|
```

---

## 38. Extended ISO/IEC/IEEE 29148 Mapping

These rules map the practical purposes of the requirements engineering standard onto Git-native Markdown as follows.

| Requirements Engineering Concern | SRS-MD Representation |
|---|---|
| Requirement identification | Requirement ID heading |
| Requirement statement | `#### Requirement` |
| Requirement attributes | metadata table |
| Scope context | Scope SRS document and Scope Overview |
| Requirement rationale | `#### Rationale` |
| Verification planning | `Verification Method` and `#### Acceptance Criteria` |
| Verification evidence | `#### Verification Evidence` |
| Traceability | `#### Trace Links` |
| Change management | Git history and `#### Change Notes` |
| Baseline management | Git tag, branch, release, target freeze |
| Stakeholder review | Pull Request review and Review evidence |
| Requirements quality | Section 20 quality criteria |
| Iterative refinement | Status, Stability, Change Notes |

---

## 39. Reference Basis

This document takes the following public documents as its reference basis.

- ISO/IEC/IEEE 29148:2018, Systems and software engineering — Life cycle processes — Requirements engineering: https://www.iso.org/standard/72089.html
- IEEE/ISO/IEC 29148-2018 standard page: https://standards.ieee.org/ieee/29148/6937/
- GitHub Flavored Markdown Spec: https://github.github.com/gfm/
- GitHub Docs, Basic writing and formatting syntax: https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax
- GitHub Docs, Organizing information with tables: https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/organizing-information-with-tables

---

## 40. AGENTS.md / CLAUDE.md Additional Statements

`speckiwi init` writes a managed SpecKiwi workflow block into `AGENTS.md`, `CLAUDE.md`, or both at the repository root, and `speckiwi upgrade` and `speckiwi doctor --fix` refresh it. The block runs from its versioned SpecKiwi SRS workflow heading through its end marker. When the existing block differs from the one the installed tool renders, or carries a legacy unversioned heading, the tool replaces everything from the heading through the end marker.

This document carries no copy of the block, because a copy drifts from the tool. Read the block in the repository's `AGENTS.md` or `CLAUDE.md`; `speckiwi doctor` warns when it differs from the installed tool's output.

---

## 41. Document End

This document is the reference document for SRS-MD Authoring Rules v2.8.0. Detailed enums, scope prefixes, and target naming that suit each repository's situation may be extended in `docs/spec/00.index.md` and `docs/spec/90.appendix.md`. However, the Requirement Block heading format, the metadata table, the status meanings, and the Acceptance Criteria, Verification Evidence, and Trace Links rules must be kept for compatibility.

---

## Appendix A. Roadmap Document

A project may keep one roadmap document, `docs/roadmap.md`, outside `docs/spec`. It is a plan record, not a requirement source: it groups targets and requirements into milestones and features and records when that work is planned and when it actually started and ended. No requirement query or mutation reads it, `speckiwi init` does not create it, and the roadmap tools create it with its banner on their first `add`.

The roadmap holds no requirement status, no target status, no target goal, no acceptance criterion and no requirement statement. What to build is decided by the SRS, and each item's status, acceptance-criterion progress and schedule health are computed from the SRS and the Target Map, never written. Only `paused` and `cancelled` are written by hand, through `Lifecycle`. An item that names exactly one target and whose Purpose is `-` is shown with that target's goal.

### A.1 Item Heading

Each item starts with a heading outside a code fence:

```markdown
### RM-<n> — <title>
```

It must match `^### (RM-([1-9]\d*)) — (\S.*)$`, with an em dash between the ID and the title. Item numbers are 1..N in document order, without a gap or a duplicate. The roadmap tools allocate the next number and never delete, reuse or renumber an item; an item is closed by setting `Lifecycle` to `cancelled` and stays in the document.

### A.2 Metadata Table

The heading is followed by a `| Field | Value |` table holding every row below. `-` is the empty value, and a list holds entries separated by `, `.

| Field | Value forms |
|---|---|
| `Kind` | `milestone` or `feature`; a feature may belong to a milestone, and a milestone belongs to nothing |
| `Milestone` | `-`, or the ID of a `milestone` item; a milestone item has `-` |
| `Targets` | `-`, or a list of Target Map target names |
| `Requirements` | `-`, or a list of Requirement IDs |
| `PRD` | `-`, or a list of PRD file paths `docs/prd/<file>.prd.md` |
| `Depends On` | `-`, or a list of item IDs |
| `Owner` | `-`, or free text |
| `GitHub Issue` | `-`, or a list such as `#12, #15` |
| `Planned Start` | `-`, `YYYY-MM-DD`, `YYYY-MM` or `YYYY-Qn` |
| `Planned End` | `-`, `YYYY-MM-DD`, `YYYY-MM` or `YYYY-Qn` |
| `Actual Start` | `-` or `YYYY-MM-DD` |
| `Actual End` | `-` or `YYYY-MM-DD` |
| `Lifecycle` | `open`, `paused` or `cancelled` |

A month or a quarter stands for the day range it covers. Two dates are compared on those ranges, and one is earlier than another only when its whole range ends before the other's begins.

### A.3 Sections

After the table an item may carry these sections, each once and in any order:

- `#### Purpose` — why the item exists, or `-`.
- `#### Description` — free prose.
- `#### Features` — a list of what the item delivers, without acceptance criteria.
- `#### Change History` — the record of every change the roadmap tools made.

### A.4 Change History

```markdown
| Date | Field | From | To | Reason |
|---|---|---|---|---|
| 2026-11-04 | Created | - | - | Planned for the 5.3 release |
| 2026-11-10 | Planned End | 2026-11-20 | 2026-11-27 | Review took a week longer |
```

Each row has the five cells `Date` (`YYYY-MM-DD`), `Field` (a metadata field, `Title` or `Created`), `From`, `To` and `Reason`. The tools add one row per changed field, and a change of `Planned Start`, `Planned End`, `Actual Start`, `Actual End`, `Lifecycle`, `Milestone` or `Targets` needs a reason. The baseline of a date field is the `From` of its first row, and the number of `Planned End` rows is how often the plan's end moved. When a date or `Lifecycle` field has rows, its value must equal the `To` of its last row; a value that does not was changed by hand.

### A.5 Roadmap Diagnostics

The roadmap check reads no clock: lateness is a computed schedule health, never a diagnostic, so a check does not turn red because a date passed. These codes are registered, so `speckiwi explain` resolves them; `validate-spec` does not read the roadmap and does not emit them.

| Code | Severity | Title |
|---|---|---|
| `ROADMAP-E001` | error | Malformed roadmap item heading |
| `ROADMAP-E002` | error | Roadmap item numbers are not 1..N |
| `ROADMAP-E003` | error | Roadmap metadata row or section missing or unknown |
| `ROADMAP-E004` | error | Invalid roadmap Kind or Lifecycle |
| `ROADMAP-E005` | error | Malformed roadmap date |
| `ROADMAP-E006` | error | Roadmap end date earlier than its start |
| `ROADMAP-E007` | error | Roadmap item reference is invalid |
| `ROADMAP-E008` | error | Roadmap dependency cycle |
| `ROADMAP-W009` | warning | Roadmap target is not in the Target Map |
| `ROADMAP-W010` | warning | Roadmap requirement is missing or discarded |
| `ROADMAP-W011` | warning | Roadmap PRD path names no PRD file |
| `ROADMAP-W012` | warning | Roadmap item starts before an item it depends on ends |
| `ROADMAP-W013` | warning | Roadmap feature planned outside its milestone |
| `ROADMAP-W015` | warning | Roadmap Actual End set on an unfinished item |
| `ROADMAP-E016` | error | Malformed roadmap Change History row |
| `ROADMAP-W016` | warning | Roadmap value differs from its last history row |
| `ROADMAP-E017` | error | Status or acceptance criterion in the roadmap |
