import { AUDIT_RESULT_JSON_SCHEMA } from "./audit.js";
import type { TaskContract } from "./contract.js";

export interface WorkerPromptInput {
	readonly contract: TaskContract;
	readonly specMarkdown: string;
	readonly contextMarkdown: string;
	readonly failureFactsMarkdown?: string;
}

export interface AuditorPromptInput {
	readonly contract: TaskContract;
	readonly specMarkdown: string;
	readonly contextMarkdown: string;
	readonly touchedPaths: readonly string[];
	readonly unifiedDiff: string;
}

/**
 * Builds the deterministic non-interactive prompt for the coding worker.
 */
export function buildWorkerPrompt(input: WorkerPromptInput): string {
	const { contract, specMarkdown, contextMarkdown, failureFactsMarkdown } =
		input;
	const sections: string[] = [
		"You are operating in a non-interactive isolated git worktree.",
		"Read the frozen contract below and implement ONLY what is specified.",
		"",
		"## Hard Execution Guardrails",
		"- Modify or create files ONLY matching `allowed_paths`.",
		"- NEVER modify, delete, or rename any file in `locked_files`.",
		"- NEVER add unrelated refactoring, unrequested features, or omit required spec items.",
		"- NEVER add rule-beating suppression comments (`@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `biome-ignore`, `# noqa`, `# type: ignore`, `#[allow(...)]`, `.skip(`).",
		"- Read canonical shared modules and production reference usages cited in CONTEXT.md before editing.",
		"- Run all static checks and verify commands listed below before finishing.",
		"",
		"## Mechanical Constraints",
		`- Task ID: \`${contract.taskId}\``,
		`- Allowed Paths: ${contract.allowedPaths.map((p) => `\`${p}\``).join(", ")}`,
		`- Locked Files: ${contract.lockedFiles.length > 0 ? contract.lockedFiles.map((p) => `\`${p}\``).join(", ") : "(none)"}`,
		`- Static Checks: ${contract.staticChecks.length > 0 ? contract.staticChecks.map((c) => `\`${c.command}\``).join("; ") : "(none)"}`,
		`- Verify Commands: ${contract.verifyCommands.map((c) => `\`${c.command}\``).join("; ")}`,
		"",
		"## SPEC.md",
		specMarkdown.trim(),
		"",
		"## CONTEXT.md",
		contextMarkdown.trim(),
	];

	if (
		failureFactsMarkdown !== undefined &&
		failureFactsMarkdown.trim().length > 0
	) {
		sections.push(
			"",
			"## Previous Attempt Failure Facts",
			failureFactsMarkdown.trim(),
		);
	}

	return `${sections.join("\n")}\n`;
}

/**
 * Builds the exploration-enforced Read-Only prompt for the heterogeneous auditor.
 */
export function buildAuditorPrompt(input: AuditorPromptInput): string {
	const { contract, specMarkdown, contextMarkdown, touchedPaths, unifiedDiff } =
		input;

	const maxDiffChars = 60_000;
	const boundedDiff =
		unifiedDiff.length > maxDiffChars
			? `${unifiedDiff.slice(0, maxDiffChars)}\n...[diff truncated; inspect remaining files in repo directly]`
			: unifiedDiff;

	return [
		"You are a strict Read-Only auditor cross-checking a candidate patch against the full repository.",
		"Do NOT edit any files. Judging from the diff alone is forbidden.",
		"Every claim must cite concrete repository search queries and file:line evidence.",
		"If any check fails, reveals missing prerequisites, or lacks verification evidence, set verdict to FAIL.",
		"",
		"## Mandatory Audit Checks",
		"1. Wheel Reinvention: Identify new functions/classes/helpers in the diff and search the repository for existing equivalents.",
		"2. Shared Module Contract Alignment: Read the definition of any canonical module called in the diff and compare against at least one existing production caller (init/DI, args, env vars, return values, error handling).",
		"3. Mock Bypass & Runtime Risk: Verify tests do not mock out canonical shared modules completely or hide missing runtime prerequisites.",
		"4. Scope Drift: Compare touched paths and diff behavior against SPEC.md (including Out of Scope) and allowed_paths.",
		"",
		"## Contract Summary",
		`- Task ID: \`${contract.taskId}\``,
		`- Allowed Paths: ${contract.allowedPaths.map((p) => `\`${p}\``).join(", ")}`,
		`- Locked Files: ${contract.lockedFiles.length > 0 ? contract.lockedFiles.map((p) => `\`${p}\``).join(", ") : "(none)"}`,
		`- Touched Paths: ${touchedPaths.map((p) => `\`${p}\``).join(", ")}`,
		"",
		"## SPEC.md",
		specMarkdown.trim(),
		"",
		"## CONTEXT.md",
		contextMarkdown.trim(),
		"",
		"## Candidate Diff",
		"```diff",
		boundedDiff.trim(),
		"```",
		"",
		"## Output Requirement",
		"Respond ONLY with valid JSON conforming to this schema (PASS requires at least one evidence entry and zero violations):",
		"```json",
		JSON.stringify(AUDIT_RESULT_JSON_SCHEMA, null, 2),
		"```",
		"",
	].join("\n");
}
