# Shared Module & Runtime Context: {{TASK_ID}}

## Mandatory Shared Modules (Do Not Reimplement)
- **Use (Canonical):** `src/infra/api/client.ts` (`ApiClient`)
- **Reference Usage (Production Code):**
  - `src/features/example/syncHandler.ts:1-60` — initializes `ApiClient` with config and maps errors
- **Runtime Prerequisites:**
  - Required env vars / config keys: document exact names and initialization order
  - Payload / error handling invariants: document required headers, fields, and error types
- **Forbidden:**
  - Creating standalone HTTP/API clients or calling `fetch`/`axios` directly outside `src/infra/api/**`
  - Mocking the canonical shared module directly in tests (mock only the outermost transport)
