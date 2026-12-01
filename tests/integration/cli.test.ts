import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function resolveCliPath(): string {
	const here = path.dirname(fileURLToPath(import.meta.url));
	return path.resolve(here, "../../../dist/cli.js");
}

function runCli(args: readonly string[], cwd: string) {
	return spawnSync(process.execPath, [resolveCliPath(), ...args], {
		cwd,
		encoding: "utf8",
	});
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) {
			rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("hide-codex CLI", () => {
	it("prints help and version", () => {
		const help = runCli(["--help"], process.cwd());
		assert.equal(help.status, 0);
		assert.equal(help.stdout.includes("hide-codex init"), true);

		const version = runCli(["--version"], process.cwd());
		assert.equal(version.status, 0);
		assert.equal(version.stdout.trim(), "0.1.0");
	});

	it("scaffolds with init and validates against a real git repo", () => {
		const repoRoot = makeTempDir("hide-codex-cli-");
		execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot });
		execFileSync("git", ["config", "user.name", "Test"], { cwd: repoRoot });
		execFileSync("git", ["config", "user.email", "test@example.com"], {
			cwd: repoRoot,
		});
		execFileSync("mkdir", ["-p", "src/infra/api"], { cwd: repoRoot });
		writeFileSync(
			path.join(repoRoot, "src/infra/api/client.ts"),
			"export const client = {};\n",
		);
		execFileSync("git", ["add", "."], { cwd: repoRoot });
		execFileSync("git", ["commit", "-m", "init"], { cwd: repoRoot });

		const initRes = runCli(
			["init", "task-cli-01", "--repo", repoRoot],
			repoRoot,
		);
		assert.equal(initRes.status, 0);

		const taskDir = path.join(repoRoot, ".harness/tasks/task-cli-01");
		assert.equal(existsSync(path.join(taskDir, "SPEC.md")), true);
		assert.equal(existsSync(path.join(taskDir, "CONTEXT.md")), true);
		assert.equal(existsSync(path.join(taskDir, "CONTRACT.json")), true);

		const valRes = runCli(["validate", taskDir, "--repo", repoRoot], repoRoot);
		assert.equal(valRes.status, 0);
		assert.equal(valRes.stdout.includes("Contract valid: task-cli-01"), true);
	});

	it("exits 2 on invalid contract", () => {
		const repoRoot = makeTempDir("hide-codex-cli-bad-");
		execFileSync("git", ["init", "-b", "main"], { cwd: repoRoot });
		const taskDir = path.join(repoRoot, ".harness/tasks/bad");
		runCli(["init", "bad", "--repo", repoRoot], repoRoot);

		const badVal = runCli(["validate", taskDir, "--repo", repoRoot], repoRoot);
		assert.equal(badVal.status, 2);
		assert.equal(badVal.stderr.includes("does not exist at base_ref"), true);
	});
});
