import type { AuditResult } from "./audit.js";
import type { BoundaryViolation, LockMismatch } from "./boundary.js";
import type { SuppressionFinding } from "./suppression.js";

export type GateFailure =
	| {
			readonly stage: "WORKER_EXECUTION";
			readonly exitCode: number | null;
			readonly timedOut: boolean;
			readonly outputTail: string;
	  }
	| {
			readonly stage: "BOUNDARY_CHECK";
			readonly emptyChanges: boolean;
			readonly violations: readonly BoundaryViolation[];
	  }
	| {
			readonly stage: "LOCK_CHECK";
			readonly mismatches: readonly LockMismatch[];
	  }
	| {
			readonly stage: "SUPPRESSION_CHECK";
			readonly findings: readonly SuppressionFinding[];
	  }
	| {
			readonly stage: "STATIC_CHECK";
			readonly checkName: string;
			readonly command: string;
			readonly exitCode: number | null;
			readonly timedOut: boolean;
			readonly outputTail: string;
	  }
	| {
			readonly stage: "VERIFY_COMMAND";
			readonly checkName: string;
			readonly command: string;
			readonly exitCode: number | null;
			readonly timedOut: boolean;
			readonly outputTail: string;
	  }
	| {
			readonly stage: "HETEROGENEOUS_AUDIT";
			readonly audit: AuditResult;
	  };

const SECRET_PATTERNS: readonly {
	readonly regex: RegExp;
	readonly replacement: string;
}[] = [
	{
		regex: /\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi,
		replacement: "$1[REDACTED]",
	},
	{
		regex:
			/\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g,
		replacement: "[REDACTED_TOKEN]",
	},
	{
		regex:
			/\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*\s*[=:]\s*)([^\s'"]+|'[^']*'|"[^"]*")/gi,
		replacement: "$1[REDACTED]",
	},
];

/**
 * Redacts common secret tokens, bearer credentials, and key-value secret assignments.
 */
export function redactSecrets(input: string): string {
	let output = input;
	for (const pattern of SECRET_PATTERNS) {
		output = output.replace(pattern.regex, pattern.replacement);
	}
	return output;
}

function truncateTail(text: string, maxChars = 4000): string {
	const redacted = redactSecrets(text.trim());
	if (redacted.length <= maxChars) {
		return redacted;
	}
	return `...[truncated]\n${redacted.slice(-maxChars)}`;
}

/**
 * Renders deterministic failure facts for a clean retry without conversational history.
 */
export function renderFailureFacts(
	attempt: number,
	failure: GateFailure,
): string {
	const lines: string[] = [
		`# Failure Facts (Attempt ${attempt})`,
		"",
		`Failed Stage: \`${failure.stage}\``,
		"The previous isolated worktree has been rolled back to a clean baseline.",
		"Fix only the factual violations listed below inside allowed_paths without altering locked_files.",
		"",
	];

	switch (failure.stage) {
		case "WORKER_EXECUTION": {
			lines.push(
				`Worker exited with code ${failure.exitCode ?? "null"}${failure.timedOut ? " (TIMED OUT)" : ""}.`,
			);
			if (failure.outputTail.trim().length > 0) {
				lines.push("", "```text", truncateTail(failure.outputTail), "```");
			}
			break;
		}
		case "BOUNDARY_CHECK": {
			if (failure.emptyChanges) {
				lines.push(
					"No files were modified or created in the worktree (`EMPTY_DIFF`). Implement the required changes inside `allowed_paths`.",
				);
			} else {
				lines.push("Path boundary violations detected:");
				for (const v of failure.violations) {
					lines.push(
						`- \`${v.path}\` (status \`${v.status}\`): \`${v.reason}\``,
					);
				}
			}
			break;
		}
		case "LOCK_CHECK": {
			lines.push("Locked file integrity violations detected:");
			for (const m of failure.mismatches) {
				lines.push(
					`- \`${m.path}\`: \`${m.reason}\` (expected SHA-256 \`${m.expectedHash}\`, actual \`${m.actualHash ?? "MISSING"}\`)`,
				);
			}
			break;
		}
		case "SUPPRESSION_CHECK": {
			lines.push("Rule-beating suppression directives detected:");
			for (const f of failure.findings) {
				lines.push(
					`- \`${f.path}:${f.line}\` [\`${f.rule}\`]: \`${redactSecrets(f.snippet)}\``,
				);
			}
			break;
		}
		case "STATIC_CHECK":
		case "VERIFY_COMMAND": {
			lines.push(
				`Check \`${failure.checkName}\` (\`${failure.command}\`) failed with exit code ${failure.exitCode ?? "null"}${failure.timedOut ? " (TIMED OUT)" : ""}.`,
			);
			if (failure.outputTail.trim().length > 0) {
				lines.push("", "```text", truncateTail(failure.outputTail), "```");
			}
			break;
		}
		case "HETEROGENEOUS_AUDIT": {
			lines.push(`Auditor summary: ${redactSecrets(failure.audit.summary)}`);
			if (failure.audit.violations.length > 0) {
				lines.push("", "Violations:");
				for (const v of failure.audit.violations) {
					lines.push(
						`- \`${v.location}\` [${v.contract_ref}]: ${redactSecrets(v.description)}`,
					);
				}
			}
			break;
		}
	}

	return `${lines.join("\n")}\n`;
}
