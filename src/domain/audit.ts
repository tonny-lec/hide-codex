export type AuditVerdict = "PASS" | "FAIL";

export interface AuditEvidence {
	readonly check: string;
	readonly query_or_file: string;
	readonly finding: string;
}

export interface AuditViolation {
	readonly location: string;
	readonly contract_ref: string;
	readonly description: string;
}

export interface AuditResult {
	readonly verdict: AuditVerdict;
	readonly summary: string;
	readonly evidence: readonly AuditEvidence[];
	readonly violations: readonly AuditViolation[];
}

export interface AuditParseOutcome {
	readonly ok: boolean;
	readonly result: AuditResult;
	readonly coercedFromPass: boolean;
	readonly parseError?: string;
}

export const AUDIT_RESULT_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["verdict", "summary", "evidence", "violations"],
	properties: {
		verdict: {
			type: "string",
			enum: ["PASS", "FAIL"],
		},
		summary: {
			type: "string",
		},
		evidence: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["check", "query_or_file", "finding"],
				properties: {
					check: { type: "string" },
					query_or_file: { type: "string" },
					finding: { type: "string" },
				},
			},
		},
		violations: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["location", "contract_ref", "description"],
				properties: {
					location: { type: "string" },
					contract_ref: { type: "string" },
					description: { type: "string" },
				},
			},
		},
	},
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tryJsonParse(text: string): unknown {
	const trimmed = text.trim();
	if (trimmed.length === 0) {
		return undefined;
	}
	try {
		return JSON.parse(trimmed);
	} catch {
		const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
		if (fenceMatch?.[1] !== undefined) {
			try {
				return JSON.parse(fenceMatch[1].trim());
			} catch {
				return undefined;
			}
		}
		const firstBrace = trimmed.indexOf("{");
		const lastBrace = trimmed.lastIndexOf("}");
		if (firstBrace >= 0 && lastBrace > firstBrace) {
			try {
				return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
			} catch {
				return undefined;
			}
		}
		return undefined;
	}
}

function unwrapCandidate(parsed: unknown): unknown {
	if (!isRecord(parsed)) {
		return parsed;
	}
	if ("verdict" in parsed) {
		return parsed;
	}
	if ("structured_output" in parsed && parsed.structured_output !== undefined) {
		return parsed.structured_output;
	}
	if (typeof parsed.result === "string") {
		const inner = tryJsonParse(parsed.result);
		if (inner !== undefined) {
			return unwrapCandidate(inner);
		}
	}
	if (isRecord(parsed.result)) {
		return unwrapCandidate(parsed.result);
	}
	if (typeof parsed.response === "string") {
		const inner = tryJsonParse(parsed.response);
		if (inner !== undefined) {
			return unwrapCandidate(inner);
		}
	}
	if (isRecord(parsed.response)) {
		return unwrapCandidate(parsed.response);
	}
	return parsed;
}

function failClosedResult(code: string, message: string): AuditParseOutcome {
	return {
		ok: false,
		coercedFromPass: false,
		parseError: message,
		result: {
			verdict: "FAIL",
			summary: message,
			evidence: [],
			violations: [
				{
					location: "auditor",
					contract_ref: code,
					description: message,
				},
			],
		},
	};
}

function validateEvidenceArray(raw: unknown): AuditEvidence[] | undefined {
	if (!Array.isArray(raw)) {
		return undefined;
	}
	const out: AuditEvidence[] = [];
	for (const item of raw) {
		if (!isRecord(item)) {
			return undefined;
		}
		if (
			typeof item.check !== "string" ||
			typeof item.query_or_file !== "string" ||
			typeof item.finding !== "string"
		) {
			return undefined;
		}
		out.push({
			check: item.check.trim(),
			query_or_file: item.query_or_file.trim(),
			finding: item.finding.trim(),
		});
	}
	return out;
}

function validateViolationsArray(raw: unknown): AuditViolation[] | undefined {
	if (!Array.isArray(raw)) {
		return undefined;
	}
	const out: AuditViolation[] = [];
	for (const item of raw) {
		if (!isRecord(item)) {
			return undefined;
		}
		if (
			typeof item.location !== "string" ||
			typeof item.contract_ref !== "string" ||
			typeof item.description !== "string"
		) {
			return undefined;
		}
		out.push({
			location: item.location.trim(),
			contract_ref: item.contract_ref.trim(),
			description: item.description.trim(),
		});
	}
	return out;
}

/**
 * Parses and validates heterogeneous auditor output in Fail-Closed mode.
 */
export function parseAuditOutput(rawStdout: string): AuditParseOutcome {
	const parsed = tryJsonParse(rawStdout);
	if (parsed === undefined) {
		return failClosedResult(
			"AUDIT_PARSE_ERROR",
			"Auditor output could not be parsed as JSON",
		);
	}

	const candidate = unwrapCandidate(parsed);
	if (!isRecord(candidate)) {
		return failClosedResult(
			"AUDIT_SCHEMA_ERROR",
			"Auditor payload is not a JSON object",
		);
	}

	if (candidate.verdict !== "PASS" && candidate.verdict !== "FAIL") {
		return failClosedResult(
			"AUDIT_SCHEMA_ERROR",
			'Auditor verdict must be "PASS" or "FAIL"',
		);
	}

	if (typeof candidate.summary !== "string") {
		return failClosedResult(
			"AUDIT_SCHEMA_ERROR",
			"Auditor summary must be a string",
		);
	}

	const evidence = validateEvidenceArray(candidate.evidence);
	const violations = validateViolationsArray(candidate.violations);
	if (evidence === undefined || violations === undefined) {
		return failClosedResult(
			"AUDIT_SCHEMA_ERROR",
			"Auditor evidence or violations array failed schema validation",
		);
	}

	if (candidate.verdict === "PASS" && violations.length > 0) {
		return {
			ok: false,
			coercedFromPass: true,
			result: {
				verdict: "FAIL",
				summary: `Coerced PASS to FAIL: ${violations.length} violation(s) reported`,
				evidence,
				violations,
			},
		};
	}

	if (candidate.verdict === "PASS" && evidence.length === 0) {
		return {
			ok: false,
			coercedFromPass: true,
			result: {
				verdict: "FAIL",
				summary:
					"Coerced PASS to FAIL: auditor returned PASS with zero search/file evidence",
				evidence,
				violations: [
					{
						location: "auditor",
						contract_ref: "AUDIT_MISSING_EVIDENCE",
						description:
							"PASS verdict requires at least one concrete repository search/file evidence entry",
					},
				],
			},
		};
	}

	return {
		ok: candidate.verdict === "PASS",
		coercedFromPass: false,
		result: {
			verdict: candidate.verdict,
			summary: candidate.summary.trim(),
			evidence,
			violations,
		},
	};
}
