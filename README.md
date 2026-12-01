# `hide-codex`

[English](README.md) | [日本語](README.ja.md)

A **non-interactive contract-and-gate harness** for Codex CLI (`codex exec`).

Instead of treating an autonomous coding CLI as a conversational partner—where mid-thread corrections trigger sycophancy loops, context pollution, wheel reinvention, and unverified edits—`hide-codex` demotes the coding agent to an **ephemeral patch compiler** bounded by frozen contracts, isolated `git worktree` execution, deterministic verification gates, heterogeneous Read-Only auditing, and automatic rollback retries.

## Pipeline Architecture

```mermaid
flowchart LR
    P0["Phase 0: Contract Freeze<br/>SPEC.md + CONTEXT.md + CONTRACT.json"] --> P1["Phase 1: Isolated One-Shot<br/>git worktree + codex exec --ephemeral"]
    P1 --> P2["Phase 2: Deterministic Gates<br/>Boundary / Hash Lock / Suppressions / Static / Verify"]
    P2 -->|PASS| P3["Phase 3: Heterogeneous Audit<br/>Read-Only Claude / Gemini JSON Schema"]
    P2 -->|FAIL| P4["Phase 4: Rollback & Retry<br/>Write FAILURE_FACTS.md + Reset Worktree"]
    P3 -->|FAIL| P4
    P4 -->|attempt <= max_retries| P1
    P4 -->|exhausted| CB["Circuit Breaker Open<br/>Preserve Artifacts & Exit Non-Zero"]
    P3 -->|PASS| OUT["final.patch + report.json"]
```

## Key Guarantees

- **Zero Interactive Chat:** Always runs `codex exec --ephemeral` in a clean `git worktree` with `model_reasoning_effort` defaulting to `medium`. Broken sessions are discarded and never resumed.
- **Full Working-Tree Boundary Enforcement:** Checks `git status --porcelain=v1 -uall -z` (catching **untracked files**, deletions, and both sides of renames—not just `git diff --name-only`). Empty diffs also fail.
- **Tamper-Proof Locked Files:** Records SHA-256 hashes of every file in `locked_files` before execution and verifies zero modification afterward.
- **Rule-Beating Suppression Gate:** Blocks newly added `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `biome-ignore`, `# noqa`, `# type: ignore`, `#[allow(...)]`, `.skip(`, `xit(`, `xdescribe(`, and `xtest(`.
- **Fail-Closed Verification & Audit:** Requires at least one `verify_commands` entry. Heterogeneous Read-Only audit (`claude` by default, or `gemini` / custom `command`) enforces repository-wide search evidence and coerces `PASS` without `evidence` or with `violations` to `FAIL`.
- **Circuit Breaker & Secret Redaction:** Extracts redacted `FAILURE_FACTS.md` across retries and halts with `CIRCUIT_OPEN` when `max_retries` is exhausted.
- **Zero Runtime Dependencies:** Pure TypeScript/Node.js 24+ built-ins only.

## Requirements

- **Node.js** `>= 24.0.0`
- **Git**
- **Worker CLI:** `codex` (for `worker.adapter: "codex"`) or any custom command (`worker.adapter: "command"`)
- **Auditor CLI (optional):** `claude` (default), `gemini`, or custom `command` (or set `auditor.enabled: false`)

## Installation & Quickstart

```bash
npm install
npm run build

# 1. Scaffold a task contract in your target repository
node dist/cli.js init task-001 --repo /path/to/your-repo

# 2. Edit .harness/tasks/task-001/{SPEC.md,CONTEXT.md,CONTRACT.json}
# 3. Validate the contract before running
node dist/cli.js validate /path/to/your-repo/.harness/tasks/task-001 --repo /path/to/your-repo

# 4. Run the non-interactive pipeline
node dist/cli.js run /path/to/your-repo/.harness/tasks/task-001 --repo /path/to/your-repo
```

Or install globally / link locally:

```bash
npm link
hide-codex --help
```

## CLI Commands

- `hide-codex init <task-id> [--repo <path>] [--out <dir>] [--force]` — Scaffolds `SPEC.md`, `CONTEXT.md`, and `CONTRACT.json`.
- `hide-codex validate <task-dir> [--repo <path>]` — Validates the contract schema and verifies all `locked_files` exist at `base_ref`.
- `hide-codex run <task-dir> [--repo <path>] [--apply] [--keep-worktree] [--no-audit]` — Executes the full 5-phase pipeline and writes `.harness/runs/<run-id>/report.json` + `final.patch` on success (`--apply` applies `final.patch` to a clean target repo).

## `CONTRACT.json` Schema

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `version` | `1` | Yes | Schema version (`1`) |
| `task_id` | `string` | Yes | `[a-zA-Z0-9._-]{1,80}` |
| `base_ref` | `string` | Yes | Git ref for worktree checkout (e.g., `HEAD`, `main`) |
| `allowed_paths` | `string[]` | Yes | Non-empty relative globs permitted to change/create |
| `locked_files` | `string[]` | Yes | Exact relative paths protected by SHA-256 hash lock |
| `static_checks` | `CommandSpec[]` | No | Boundary/anti-reinvention commands (`{ name, command, timeout_seconds? }`) |
| `verify_commands` | `CommandSpec[]` | Yes | Non-empty build/typecheck/test commands |
| `suppression_check` | `{ enabled?, allow_paths? }` | No | Rule-Beating suppression detector (`enabled: true` by default) |
| `worker` | `WorkerConfig` | Yes | `{ adapter: "codex" \| "command", model?, reasoning_effort?, command?, extra_args?, timeout_seconds? }` |
| `auditor` | `AuditorConfig` | No | `{ adapter: "claude" \| "gemini" \| "command" \| "none", enabled?, model?, command?, timeout_seconds? }` |
| `max_retries` | `0..5` | No | Fresh-session retries after failure (default `2`) |

## Adapters

- **Codex (`worker.adapter: "codex"`):** Runs `codex exec --ephemeral --sandbox workspace-write -C <worktree> -c model_reasoning_effort="<effort>" [-m <model>] -o <file> -` with the frozen contract prompt on stdin.
- **Claude Auditor (`auditor.adapter: "claude"`):** Runs `claude -p --output-format json --json-schema <schema> --no-session-persistence --permission-mode plan --tools Read,Grep,Glob --disallowedTools Edit,Write,NotebookEdit,Bash`.
- **Gemini Auditor (`auditor.adapter: "gemini"`):** Runs `gemini -p <prompt> --approval-mode plan -o json`.
- **Custom Command (`adapter: "command"`):** Executes any shell command with `HIDE_CODEX_WORKTREE`, `HIDE_CODEX_PROMPT_FILE`, `HIDE_CODEX_ATTEMPT`, and `HIDE_CODEX_RUN_DIR` environment variables.

## Prompt Templates

Reusable templates for Phase 0 discovery, static guard setup, and cross-check auditing live in [templates/prompts/](templates/prompts/):

- [discover-shared-modules.md](templates/prompts/discover-shared-modules.md)
- [setup-static-guard.md](templates/prompts/setup-static-guard.md)
- [audit-crosscheck.md](templates/prompts/audit-crosscheck.md)

## Documentation

- [Product Requirements Document (PRD)](docs/PRD.md)
- [ADR 0001: Non-Interactive Contract-and-Gate Harness Architecture](docs/adr/0001-non-interactive-contract-harness.md)
- [MIT License](LICENSE)
