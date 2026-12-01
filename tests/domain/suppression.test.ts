import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanDiffForSuppressions } from "../../src/domain/suppression.js";

describe("scanDiffForSuppressions", () => {
	it("detects newly added suppressions in diff and untracked files, ignoring removed lines", () => {
		const diff = [
			"diff --git a/src/features/a.ts b/src/features/a.ts",
			"--- a/src/features/a.ts",
			"+++ b/src/features/a.ts",
			"@@ -10,2 +10,3 @@",
			"-// @ts-ignore old removed suppression",
			"+// @ts-expect-error bypass type",
			"+const x = 1;",
		].join("\n");

		const findings = scanDiffForSuppressions(
			diff,
			[
				{
					path: "src/features/new.ts",
					content:
						"/* eslint-disable no-explicit-any */\nexport const y = 1;\n",
				},
			],
			[],
		);

		assert.equal(findings.length, 2);
		assert.deepEqual(
			findings.map((f) => ({ path: f.path, line: f.line, rule: f.rule })),
			[
				{ path: "src/features/a.ts", line: 10, rule: "ts-expect-error" },
				{ path: "src/features/new.ts", line: 1, rule: "eslint-disable" },
			],
		);
	});

	it("detects biome-ignore, python noqa/type:ignore, rust allow, and skipped tests", () => {
		const findings = scanDiffForSuppressions(
			"",
			[
				{
					path: "src/features/multi.txt",
					content: [
						"// biome-ignore lint/suspicious/noExplicitAny: reason",
						"x = 1  # noqa: E501",
						"y = 2  # type: ignore",
						"#[allow(dead_code)]",
						"it.skip('broken', () => {});",
					].join("\n"),
				},
			],
			[],
		);

		assert.deepEqual(
			findings.map((f) => f.rule),
			[
				"biome-ignore",
				"python-noqa",
				"python-type-ignore",
				"rust-allow",
				"test-skip",
			],
		);
	});

	it("respects suppression_check.allow_paths", () => {
		const findings = scanDiffForSuppressions(
			"",
			[
				{
					path: "src/legacy/shim.ts",
					content: "// @ts-ignore allowed legacy\n",
				},
			],
			["src/legacy/**"],
		);
		assert.equal(findings.length, 0);
	});
});
