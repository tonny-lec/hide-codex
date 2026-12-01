import type { AuditorExecutionResult } from "../../application/ports.js";
import { parseAuditOutput } from "../../domain/audit.js";

/**
 * Normalizes raw CLI exit/stdout/stderr into an AuditorExecutionResult (Fail-Closed).
 */
export function buildAuditorExecutionResult(params: {
	readonly exitCode: number | null;
	readonly timedOut: boolean;
	readonly stdout: string;
	readonly stderr: string;
	readonly durationMs: number;
}): AuditorExecutionResult {
	if (params.timedOut || params.exitCode !== 0) {
		const detail = (params.stderr.trim() || params.stdout.trim()).slice(-1000);
		const msg = params.timedOut
			? "Auditor CLI timed out"
			: `Auditor CLI exited with code ${params.exitCode ?? "null"}${detail ? `: ${detail}` : ""}`;
		return {
			...params,
			parsed: {
				ok: false,
				coercedFromPass: false,
				parseError: msg,
				result: {
					verdict: "FAIL",
					summary: msg,
					evidence: [],
					violations: [
						{
							location: "auditor",
							contract_ref: "AUDIT_EXECUTION_FAILED",
							description: msg,
						},
					],
				},
			},
		};
	}

	return {
		...params,
		parsed: parseAuditOutput(params.stdout),
	};
}
