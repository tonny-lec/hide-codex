# Prompt Template: Discover Shared Modules (`CONTEXT.md` Inventory)

Run this in a **read-only** session before writing `CONTEXT.md`.

```text
You are auditing existing repository assets to produce a canonical reuse inventory for CONTEXT.md.

## Target
- Domain / shared capability: {{e.g., External API client, Auth session helper, DB repository}}
- Upcoming task (optional): {{e.g., Add scheduled order sync handler}}

## Hard Constraints
- Do NOT edit, create, or delete any files (read and search only).
- Never guess file paths or symbol names. Cite only files you directly read.
- Prioritize production callers over test-only usages.
- If a prerequisite cannot be confirmed in code, write "UNCONFIRMED (no evidence found)".

## Procedure
1. Search the repository for all canonical definitions of shared clients/helpers in the target domain.
2. Locate 1-2 production callers demonstrating standard initialization and error handling.
3. Read both the canonical module and reference callers completely to extract runtime prerequisites (env vars, DI/initialization sequence, required headers/payload fields, retry/error contracts).
4. List concrete anti-patterns (custom client classes, direct fetch/axios calls, hardcoded endpoints) that must be forbidden.

## Output Format (Markdown for CONTEXT.md)
### Mandatory Shared Modules: {{Domain}}
- **Use (Canonical):** `path/to/module` (`SymbolName`)
- **Reference Usage (Production):**
  - `path/to/caller:start-end` — 1-line summary
- **Runtime Prerequisites:**
  - Initialization / call sequence: (with file:line citations)
  - Required env vars / config: (or "UNCONFIRMED")
  - Payload & error contract: (with file:line citations)
- **Forbidden:**
  - Bullet list of prohibited reimplementations
```
