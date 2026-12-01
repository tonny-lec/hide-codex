import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	evaluateBoundary,
	evaluateFileLocks,
	parseGitStatusPorcelainZ,
} from "../../src/domain/boundary.js";

describe("parseGitStatusPorcelainZ", () => {
	it("parses modified, untracked, and rename pairs including spaces", () => {
		const raw =
			" M src/features/a.ts\0?? src/features/new file.ts\0R  src/features/renamed.ts\0src/infra/old.ts\0";
		const entries = parseGitStatusPorcelainZ(raw);
		assert.deepEqual(entries, [
			{ status: " M", path: "src/features/a.ts" },
			{ status: "??", path: "src/features/new file.ts" },
			{
				status: "R ",
				path: "src/features/renamed.ts",
				origPath: "src/infra/old.ts",
			},
		]);
	});
});

describe("evaluateBoundary", () => {
	it("fails on empty changes", () => {
		const res = evaluateBoundary([], ["src/features/**"], []);
		assert.equal(res.ok, false);
		assert.equal(res.emptyChanges, true);
	});

	it("blocks untracked files outside allowed_paths and rename sources from locked_files", () => {
		const entries = parseGitStatusPorcelainZ(
			"?? src/rogue/custom-client.ts\0R  src/features/moved.ts\0src/infra/client.ts\0",
		);
		const res = evaluateBoundary(
			entries,
			["src/features/**"],
			["src/infra/client.ts"],
		);
		assert.equal(res.ok, false);
		assert.deepEqual(res.untrackedPaths, ["src/rogue/custom-client.ts"]);
		assert.equal(
			res.violations.some(
				(v) =>
					v.path === "src/rogue/custom-client.ts" &&
					v.reason === "OUTSIDE_ALLOWED_PATHS",
			),
			true,
		);
		assert.equal(
			res.violations.some(
				(v) =>
					v.path === "src/infra/client.ts" &&
					v.reason === "LOCKED_FILE_TOUCHED",
			),
			true,
		);
	});
});

describe("evaluateFileLocks", () => {
	it("detects modified and missing locked files", () => {
		const expected = new Map([
			["a.ts", "hash1"],
			["b.ts", "hash2"],
			["c.ts", "hash3"],
		]);
		const actual = new Map<string, string | null>([
			["a.ts", "hash1"],
			["b.ts", "tampered"],
			["c.ts", null],
		]);
		const res = evaluateFileLocks(expected, actual);
		assert.equal(res.ok, false);
		assert.deepEqual(res.mismatches, [
			{
				path: "b.ts",
				reason: "MODIFIED",
				expectedHash: "hash2",
				actualHash: "tampered",
			},
			{
				path: "c.ts",
				reason: "MISSING",
				expectedHash: "hash3",
				actualHash: null,
			},
		]);
	});
});
