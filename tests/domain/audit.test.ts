import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAuditOutput } from "../../src/domain/audit.js";

describe("parseAuditOutput", () => {
	it("accepts valid PASS when evidence is present and violations are empty", () => {
		const payload = JSON.stringify({
			verdict: "PASS",
			summary: "Aligned with shared module.",
			evidence: [
				{
					check: "shared-contract",
					query_or_file: "src/infra/client.ts:1-20",
					finding: "Matches initialization and header contract.",
				},
			],
			violations: [],
		});
		const parsed = parseAuditOutput(payload);
		assert.equal(parsed.ok, true);
		assert.equal(parsed.coercedFromPass, false);
		assert.equal(parsed.result.verdict, "PASS");
	});

	it("unwraps Claude structured_output and Gemini response envelopes", () => {
		const claudeEnvelope = JSON.stringify({
			type: "result",
			subtype: "success",
			structured_output: {
				verdict: "PASS",
				summary: "Verified via Claude.",
				evidence: [
					{
						check: "wheel-reinvention",
						query_or_file: "rg Client src/",
						finding: "Only canonical client used.",
					},
				],
				violations: [],
			},
		});
		assert.equal(parseAuditOutput(claudeEnvelope).ok, true);

		const geminiEnvelope = JSON.stringify({
			response:
				'```json\n{"verdict":"FAIL","summary":"Bypass detected","evidence":[],"violations":[{"location":"src/a.ts:5","contract_ref":"CONTEXT.md","description":"Direct fetch call"}]}\n```',
		});
		const geminiParsed = parseAuditOutput(geminiEnvelope);
		assert.equal(geminiParsed.ok, false);
		assert.equal(geminiParsed.result.violations.length, 1);
	});

	it("coerces PASS without evidence or PASS with violations to FAIL (Fail-Closed)", () => {
		const emptyEvidence = parseAuditOutput(
			JSON.stringify({
				verdict: "PASS",
				summary: "LGTM",
				evidence: [],
				violations: [],
			}),
		);
		assert.equal(emptyEvidence.ok, false);
		assert.equal(emptyEvidence.coercedFromPass, true);
		assert.equal(emptyEvidence.result.verdict, "FAIL");

		const inconsistent = parseAuditOutput(
			JSON.stringify({
				verdict: "PASS",
				summary: "Mostly fine",
				evidence: [{ check: "c", query_or_file: "f", finding: "ok" }],
				violations: [
					{ location: "x.ts:1", contract_ref: "SPEC", description: "bug" },
				],
			}),
		);
		assert.equal(inconsistent.ok, false);
		assert.equal(inconsistent.coercedFromPass, true);
		assert.equal(inconsistent.result.verdict, "FAIL");
	});

	it("fails closed on malformed output", () => {
		const broken = parseAuditOutput("not json at all");
		assert.equal(broken.ok, false);
		assert.equal(broken.result.verdict, "FAIL");
		assert.equal(
			broken.result.violations[0]?.contract_ref,
			"AUDIT_PARSE_ERROR",
		);
	});
});
