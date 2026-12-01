# Product Requirements Document: `hide-codex`

## 1. Problem Statement

Using autonomous coding CLI agents (such as Codex CLI) in an interactive chat loop frequently breaks down in four recurring failure modes:

1. **Unplanned Scope Drift & Sycophancy Loops:** When a user corrects an agent mid-thread, the model prioritizes immediately appeasing the latest message over preserving the original specification and codebase invariants. It begins editing files speculatively without re-verifying assumptions, causing context pollution that cannot be recovered within the same thread.
2. **Wheel Reinvention (Ignoring Shared Modules):** Abstract instructions such as "use the shared client" are high-cost for an agent to follow if it must discover, read, and conform to undocumented conventions across a repository. Agents frequently invent a thin custom HTTP client or utility locally to make a single change pass in isolation.
3. **Unverified Runtime Contracts:** Even when an agent calls an existing shared module, mocking the shared module in unit tests masks missing initialization steps, environment prerequisites, payload invariants, or error-handling contracts.
4. **Diff Tunnel-Vision & Same-Model Blindness in Reviews:** Asking a separate session of the same model family to "review the diff carefully" evaluates local diff consistency without searching the repository for existing shared assets, allowing duplicated implementations and contract mismatches to pass unnoticed.

## 2. Core Design Principle

**Demote the coding agent from an interactive chat partner to a non-deterministic patch compiler bounded by frozen contracts and deterministic gates.**

Humans do not converse with the coding worker during execution. Humans interact exclusively with:
- Pre-execution **contract artifacts** (`SPEC.md`, `CONTEXT.md`, `CONTRACT.json`)
- Deterministic **static and runtime gates**
- Final **reviewed artifacts** (`final.patch`, `report.json`, audit reports)

When a run fails, the broken session is discarded completely, the isolated `git worktree` is rolled back to a clean state, and only extracted `FAILURE_FACTS.md` is passed to a fresh, ephemeral session up to a strict retry limit.

## 3. Target Users

- Software engineers using `codex exec` (or similar headless coding CLIs) in existing repositories with established internal libraries, architectural boundaries, and verification commands.
- Teams building deterministic Harness Engineering workflows around AI coding workers.

## 4. Architecture: 5-Phase Non-Interactive Pipeline

```text
[Phase 0: Contract Freeze]
  SPEC.md + CONTEXT.md + CONTRACT.json
          │
          ▼
[Phase 1: Isolated One-Shot Execution]
  git worktree (clean) ──▶ codex exec --ephemeral (medium)
          │
          ▼
[Phase 2: Deterministic Gates (Fail-Fast)]
  1. Path Boundary & Untracked File Check (git status --porcelain=v1 -uall -z)
  2. Locked Files SHA-256 Integrity Check
  3. Rule-Beating Suppression Directive Scan
  4. Project Static Checks (custom lint / ast-grep / dependency boundaries)
  5. Behavior & Integration Verification Commands (verify_commands)
          │ (any failure) ──▶ [Phase 4: Rollback & Retry]
          ▼ (all pass)
[Phase 3: Heterogeneous Read-Only Audit]
  Separate model family (Claude / Gemini / custom) in Read-Only mode
  Enforces repository-wide search + JSON Schema output (PASS | FAIL)
          │ (FAIL) ─────────▶ [Phase 4: Rollback & Retry]
          ▼ (PASS)
[Output Artifacts]
  final.patch + report.json + audit JSON + events.jsonl
```

### Phase Details

- **Phase 0 (Contract Freeze):** Validates `SPEC.md` (acceptance criteria + `Out of Scope`), `CONTEXT.md` (canonical shared modules, production reference usage, runtime prerequisites), and `CONTRACT.json` (allowed globs, locked file paths, static checks, required verification commands, worker/auditor settings, retry cap). Missing or invalid contracts fail before any worker executes.
- **Phase 1 (Isolated One-Shot Execution):** Creates an isolated `git worktree` at `base_ref`, records SHA-256 hashes of all `locked_files`, and invokes the worker non-interactively (`codex exec --ephemeral --sandbox workspace-write -c model_reasoning_effort="medium"` by default) with a deterministic prompt built solely from the frozen contract and any `FAILURE_FACTS.md`.
- **Phase 2 (Deterministic Gates):** Runs zero-LLM checks in ascending cost order:
  1. **Boundary & Untracked Check:** Inspects `git status --porcelain=v1 -uall -z` so newly created untracked files, deletions, and rename sources/destinations cannot escape `allowed_paths`. Empty diffs also fail.
  2. **Locked File Integrity Check:** Recomputes SHA-256 digests of every file in `locked_files` and rejects any modification or deletion.
  3. **Rule-Beating Suppression Scan:** Scans added diff lines and untracked files for newly introduced linter/type/test suppressions (`@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `biome-ignore`, `# noqa`, `# type: ignore`, `#[allow(...)]`, `.skip(`, `xit(`, `xdescribe(`, `xtest(`).
  4. **Static Checks:** Runs configured repository boundary/anti-reinvention checks.
  5. **Verification Commands:** Runs configured typecheck/build/test commands (at least one command is mandatory).
- **Phase 3 (Heterogeneous Read-Only Audit):** Invokes an independent model family (default: `claude` in `-p --permission-mode plan --tools Read,Grep,Glob` Read-Only mode with `--json-schema`, or `gemini` / custom `command`) to verify four invariants with repository-search evidence:
  1. No wheel reinvention / duplicate helpers across the repository.
  2. Shared module contract alignment against production reference callers.
  3. No mock-bypassed test gaps hiding runtime prerequisites.
  4. No scope drift outside `SPEC.md`.
  Audit parsing is **Fail-Closed**: malformed JSON, `PASS` with non-empty `violations`, or `PASS` with zero `evidence` entries are coerced to `FAIL`.
- **Phase 4 (Rollback Retry & Circuit Breaker):** On any Phase 2 or Phase 3 failure, writes redacted `FAILURE_FACTS.md` (never conversational feedback), resets the worktree cleanly (`git reset --hard HEAD && git clean -fd`), and launches a fresh session if `attempt <= max_retries`. Once retries are exhausted, the circuit breaker opens (`CIRCUIT_OPEN`), preserves artifacts for human diagnosis, cleans up the worktree, and exits non-zero.

## 5. Non-Functional Requirements

- **Zero Runtime Dependencies:** Core CLI uses Node.js 24 built-in modules only to minimize supply-chain risk and setup friction.
- **Secret Redaction:** `FAILURE_FACTS.md` and `events.jsonl` redact common API keys, bearer tokens, and secret environment assignments.
- **Bounded Execution:** Every external command (worker, static checks, verification commands, auditor) has explicit timeouts (`SIGTERM` -> `SIGKILL`) and bounded output capture.
- **Worktree Hygiene:** Temporary `git worktree` checkouts are always removed on exit unless `--keep-worktree` is explicitly passed.

## 6. Non-Goals (v0.1)

- Interactive chat or mid-run session resumption (`codex exec resume` is intentionally excluded).
- Automatic generation of `CONTEXT.md` or AST lint configs (supported today via reusable prompt templates in `templates/prompts/`).
- Automatically committing or pushing patches to remote branches.
