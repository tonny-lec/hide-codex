# Prompt Template: Setup Static Anti-Reinvention Guard

Use this to add a deterministic `static_checks` rule (ESLint, Biome, Ruff, `ast-grep`, or script) that fails non-zero whenever a worker bypasses a canonical shared module.

```text
Build a mechanical static check (non-zero exit code) that blocks bypassing canonical shared modules outside their allowed directory.

## Target Rule
- Allowed directory/files for canonical implementation: {{e.g., src/infra/api/**}}
- Forbidden patterns outside allowed scope:
  - {{e.g., Custom *ApiClient classes or functions}}
  - {{e.g., Direct fetch / axios / HTTP client calls outside src/infra/api/**}}
  - {{e.g., Hardcoded endpoint paths such as /api/v1/items}}
- Remediation guidance to print on failure:
  - Canonical module: {{e.g., src/infra/api/client.ts}}
  - Reference usage: {{e.g., src/features/example/syncHandler.ts}}

## Hard Constraints
- Do NOT refactor or modify existing business code (add static check rules/scripts/config only).
- Stop after Step 1 for approval before editing files.
- Account for rule-beating suppression comments (`@ts-ignore`, `eslint-disable`, `biome-ignore`, `# noqa`).

## Step 1: Investigate & Propose (Stop Here)
1. Inspect repository language, existing linter/tooling, and CI/test commands.
2. Choose the lowest-false-positive mechanism (existing linter rule vs dedicated check script) and list exact files to add/modify.
3. Ensure violation errors print both the canonical module path and reference usage path.

## Step 2: Implement & Verify Red/Green (After Approval)
1. Implement the check and wire it into a single check command usable in `CONTRACT.json` `static_checks`.
2. **Red proof:** Temporarily introduce a dummy violation outside the allowed path, run the check, capture the non-zero exit output, and remove the dummy code completely.
3. **Green proof:** Run the check on the clean tree. If existing code violates the rule, report file paths and line numbers only without editing them.
```
