import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	redactSecrets,
	renderFailureFacts,
} from "../../src/domain/failure-facts.js";

describe("redactSecrets & renderFailureFacts", () => {
	it("redacts API keys, bearer tokens, and secret assignments", () => {
		const input =
			"Bearer abc.def.ghi API_KEY=supersecret123 sk-1234567890abcdef123456";
		const out = redactSecrets(input);
		assert.equal(out.includes("abc.def.ghi"), false);
		assert.equal(out.includes("supersecret123"), false);
		assert.equal(out.includes("sk-1234567890abcdef123456"), false);
		assert.equal(out.includes("[REDACTED"), true);
	});

	it("renders concise factual Markdown for failed gates", () => {
		const md = renderFailureFacts(1, {
			stage: "BOUNDARY_CHECK",
			emptyChanges: false,
			violations: [
				{
					path: "src/infra/rogue.ts",
					status: "??",
					reason: "OUTSIDE_ALLOWED_PATHS",
				},
			],
		});
		assert.equal(md.includes("Failed Stage: `BOUNDARY_CHECK`"), true);
		assert.equal(md.includes("src/infra/rogue.ts"), true);
	});
});
