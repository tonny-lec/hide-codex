import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	compileGlob,
	matchesAnyGlob,
	normalizeRepoPath,
} from "../../src/domain/glob.js";

describe("normalizeRepoPath", () => {
	it("normalizes slashes and leading ./", () => {
		assert.equal(normalizeRepoPath("./src\\infra\\api.ts"), "src/infra/api.ts");
		assert.equal(normalizeRepoPath("src/features/"), "src/features");
	});

	it("rejects traversal, absolute, and NUL paths", () => {
		assert.throws(() => normalizeRepoPath("../secret.ts"));
		assert.throws(() => normalizeRepoPath("src/../secret.ts"));
		assert.throws(() => normalizeRepoPath("/etc/passwd"));
		assert.throws(() => normalizeRepoPath(""));
		assert.throws(() => normalizeRepoPath("src/a\0b.ts"));
	});
});

describe("compileGlob & matchesAnyGlob", () => {
	it("matches single-segment and recursive globs accurately", () => {
		const single = compileGlob("src/features/*.ts");
		assert.equal(single.test("src/features/ping.ts"), true);
		assert.equal(single.test("src/features/nested/ping.ts"), false);

		const recursive = compileGlob("src/features/**/*.ts");
		assert.equal(recursive.test("src/features/ping.ts"), true);
		assert.equal(recursive.test("src/features/a/b/ping.ts"), true);
		assert.equal(recursive.test("src/infra/ping.ts"), false);
	});

	it("escapes regex metacharacters and supports character classes", () => {
		assert.equal(
			matchesAnyGlob("src/v1.0/item[1].ts", ["src/v1.0/item[[]1].ts"]),
			true,
		);
		assert.equal(matchesAnyGlob("src/v1X0/item.ts", ["src/v1.0/*.ts"]), false);
	});
});
