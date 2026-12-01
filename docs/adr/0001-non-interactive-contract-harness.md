# ADR 0001: Non-Interactive Contract-and-Gate Harness Architecture

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Interactive chat-based repair loops with autonomous coding CLIs suffer from context contamination, sycophantic over-correction, unverified mock-based passes, and diff-scoped review blind spots. We need a reusable CLI harness that enforces contract boundaries and deterministic verification before a human ever reads a diff.

## Decisions

### 1. Zero-Runtime-Dependency TypeScript CLI on Node.js 24+
- **Choice:** Implement `hide-codex` in strict TypeScript compiling to ESM JavaScript with zero runtime `dependencies`, keeping only `typescript`, `@types/node`, and `@biomejs/biome` as `devDependencies`.
- **Trade-off:** Schema validation and glob matching are written and unit-tested directly rather than delegated to external libraries like `zod` or `minimatch`. In exchange, users get zero transitive supply-chain exposure and instant execution on Node 24+.

### 2. Full Working-Tree Boundary Detection via `git status --porcelain=v1 -uall -z`
- **Choice:** Use NUL-delimited `git status --porcelain=v1 -uall -z` instead of `git diff --name-only`.
- **Rationale:** `git diff --name-only` ignores newly created untracked files, which is the primary vector for agents inventing unauthorized modules outside `allowed_paths`. `-uall -z` enumerates every untracked file individually and handles spaces, renames, and special characters unambiguously.

### 3. Fail-Closed Contract & Audit Validation
- **Choice:**
  - Require non-empty `verify_commands` in `CONTRACT.json` (at least one command must run).
  - Require `locked_files` to exist at `base_ref` and match SHA-256 hashes before and after execution.
  - Detect newly added Rule-Beating suppression directives (`@ts-ignore`, `eslint-disable`, `biome-ignore`, `# noqa`, `# type: ignore`, `#[allow(...)]`, `.skip(`) in both modified diffs and untracked files.
  - Reject audit responses that claim `PASS` without `evidence` entries or with non-empty `violations`, or fail JSON Schema validation.
- **Rationale:** A harness that silently passes on empty tests or unverified LGTM replies provides false confidence.

### 4. Heterogeneous Read-Only Audit Adapter (Default: `claude`)
- **Choice:** Abstract the Phase 3 auditor behind an `AuditorAdapter` port defaulting to `claude -p --output-format json --json-schema ... --no-session-persistence --permission-mode plan --tools Read,Grep,Glob --disallowedTools Edit,Write,NotebookEdit,Bash`, with first-class support for `gemini` and custom `command` adapters.
- **Rationale:** Separating the implementation model family from the audit model family avoids shared blind spots while forcing the auditor to search the full repository rather than judging the diff alone.

## Consequences

- Every task requires explicit upfront authoring of `SPEC.md`, `CONTEXT.md`, and `CONTRACT.json` (scaffolded via `hide-codex init`).
- Fake CLI scripts can plug into `adapter: "command"` to run full hermetic end-to-end tests in CI without calling external LLM APIs.
