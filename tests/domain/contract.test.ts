import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseContract } from "../../src/domain/contract.js";

function validRawContract(): Record<string, unknown> {
	return {
		version: 1,
		task_id: "task-001",
		base_ref: "HEAD",
		allowed_paths: ["src/features/**"],
		locked_files: ["src/infra/client.ts"],
		static_checks: [{ name: "no-fetch", command: "echo ok" }],
		verify_commands: [{ name: "test", command: "npm test" }],
		worker: { adapter: "codex" },
		auditor: { adapter: "claude" },
	};
}

describe("parseContract", () => {
	it("parses valid contract with Fail-Closed defaults", () => {
		const res = parseContract(validRawContract());
		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.value.worker.reasoningEffort, "medium");
			assert.equal(res.value.suppressionCheck.enabled, true);
			assert.equal(res.value.auditor.enabled, true);
			assert.equal(res.value.maxRetries, 2);
		}
	});

	it("rejects empty verify_commands, unsafe base_ref, and wildcards in locked_files", () => {
		const broken = {
			...validRawContract(),
			base_ref: "--exec=evil",
			locked_files: ["src/infra/*.ts"],
			verify_commands: [],
		};
		const res = parseContract(broken);
		assert.equal(res.ok, false);
		if (!res.ok) {
			assert.equal(
				res.errors.some((e) => e.includes("base_ref")),
				true,
			);
			assert.equal(
				res.errors.some((e) => e.includes("locked_files")),
				true,
			);
			assert.equal(
				res.errors.some((e) => e.includes("verify_commands")),
				true,
			);
		}
	});

	it("requires command when worker or auditor adapter is command", () => {
		const broken = {
			...validRawContract(),
			worker: { adapter: "command" },
			auditor: { adapter: "command", enabled: true },
		};
		const res = parseContract(broken);
		assert.equal(res.ok, false);
		if (!res.ok) {
			assert.equal(res.errors.length >= 2, true);
		}
	});
});
