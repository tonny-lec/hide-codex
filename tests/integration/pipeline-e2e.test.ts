import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { runPipeline } from "../../src/application/run-pipeline.js";
import type { TaskContract } from "../../src/domain/contract.js";
import { CommandAdapter } from "../../src/infrastructure/adapters/command-adapter.js";
import { FsArtifactStore } from "../../src/infrastructure/artifact-store.js";
import { CliGitWorkspace } from "../../src/infrastructure/git-worktree.js";
import { JsonlLogger } from "../../src/infrastructure/logger.js";
import { NodeProcessRunner } from "../../src/infrastructure/process-runner.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function createFixtureRepo(options?: {
	readonly workerScript: string;
	readonly auditorScript?: string;
	readonly staticChecks?: ReadonlyArray<{
		readonly name: string;
		readonly command: string;
	}>;
	readonly maxRetries?: number;
}): {
	readonly repoRoot: string;
	readonly taskDir: string;
} {
	const repoRoot = makeTempDir("hide-codex-repo-");
	const scriptsDir = makeTempDir("hide-codex-scripts-");

	git(repoRoot, "init", "-b", "main");
	git(repoRoot, "config", "user.name", "Test User");
	git(repoRoot, "config", "user.email", "test@example.com");

	mkdirSync(path.join(repoRoot, "src/infra"), { recursive: true });
	mkdirSync(path.join(repoRoot, "src/features"), { recursive: true });
	mkdirSync(path.join(repoRoot, "tests"), { recursive: true });

	writeFileSync(
		path.join(repoRoot, "src/infra/client.mjs"),
		'export function request(transport, path) { return transport({ url: path, header: "shared-v1" }); }\n',
	);
	writeFileSync(
		path.join(repoRoot, "src/features/ping.mjs"),
		'export function ping() { throw new Error("NotImplemented"); }\n',
	);
	writeFileSync(
		path.join(repoRoot, "tests/ping.test.mjs"),
		[
			'import assert from "node:assert/strict";',
			'import { ping } from "../src/features/ping.mjs";',
			"const out = ping((req) => req);",
			'assert.equal(out.header, "shared-v1");',
			"",
		].join("\n"),
	);

	git(repoRoot, "add", ".");
	git(repoRoot, "commit", "-m", "chore: initial baseline");

	const workerPath = path.join(scriptsDir, "worker.mjs");
	writeFileSync(
		workerPath,
		`#!/usr/bin/env node\n${options?.workerScript ?? ""}`,
	);
	chmodSync(workerPath, 0o755);

	let auditorCommand: string | undefined;
	if (options?.auditorScript !== undefined) {
		const auditorPath = path.join(scriptsDir, "auditor.mjs");
		writeFileSync(auditorPath, `#!/usr/bin/env node\n${options.auditorScript}`);
		chmodSync(auditorPath, 0o755);
		auditorCommand = auditorPath;
	}

	const taskDir = path.join(repoRoot, ".harness/tasks/e2e-001");
	mkdirSync(taskDir, { recursive: true });
	writeFileSync(
		path.join(taskDir, "SPEC.md"),
		"# Spec\nImplement `ping(transport)` in `src/features/ping.mjs` using `src/infra/client.mjs`.\n",
	);
	writeFileSync(
		path.join(taskDir, "CONTEXT.md"),
		"# Context\nUse `request(transport, '/ping')` from `src/infra/client.mjs`.\n",
	);
	writeFileSync(
		path.join(taskDir, "CONTRACT.json"),
		JSON.stringify(
			{
				version: 1,
				task_id: "e2e-001",
				base_ref: "HEAD",
				allowed_paths: ["src/features/**"],
				locked_files: ["src/infra/client.mjs", "tests/ping.test.mjs"],
				static_checks: options?.staticChecks ?? [],
				verify_commands: [
					{ name: "ping-test", command: "node tests/ping.test.mjs" },
				],
				suppression_check: { enabled: true, allow_paths: [] },
				worker: {
					adapter: "command",
					command: workerPath,
					timeout_seconds: 30,
				},
				auditor: auditorCommand
					? {
							adapter: "command",
							enabled: true,
							command: auditorCommand,
							timeout_seconds: 30,
						}
					: { adapter: "none", enabled: false },
				max_retries: options?.maxRetries ?? 1,
			},
			null,
			2,
		),
	);

	return { repoRoot, taskDir };
}

function executeHarness(repoRoot: string, taskDir: string, apply = false) {
	const runner = new NodeProcessRunner();
	const gitWs = new CliGitWorkspace(runner);
	const cmdAdapter = new CommandAdapter(runner);
	return runPipeline(
		{
			taskDir,
			repoRoot,
			apply,
			keepWorktree: false,
			noAudit: false,
		},
		{
			runner,
			git: gitWs,
			workerFactory: (_adapter: TaskContract["worker"]["adapter"]) =>
				cmdAdapter,
			auditorFactory: (_adapter: TaskContract["auditor"]["adapter"]) =>
				cmdAdapter,
			createArtifactStore: (runDir) => new FsArtifactStore(runDir),
			createLogger: (runDir) => new JsonlLogger(runDir),
		},
	);
}

const VALID_PING_BODY = [
	'import { request } from "../infra/client.mjs";',
	'export function ping(transport) { return request(transport, "/ping"); }',
	"",
].join("\n");

const PASS_AUDITOR_SCRIPT = `
console.log(JSON.stringify({
  verdict: "PASS",
  summary: "Verified shared client usage",
  evidence: [{ check: "shared-contract", query_or_file: "src/infra/client.mjs:1", finding: "Uses request(transport, '/ping')" }],
  violations: []
}));
`;

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) {
			rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("pipeline E2E (hermetic fake CLI)", () => {
	it("1. passes happy path, emits final.patch, and applies cleanly when requested", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			workerScript: `
import { writeFileSync } from "node:fs";
writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
`,
			auditorScript: PASS_AUDITOR_SCRIPT,
		});

		const report = await executeHarness(repoRoot, taskDir, true);
		assert.equal(report.status, "PASSED");
		assert.equal(report.appliedToRepo, true);
		assert.ok(report.patchPath && existsSync(report.patchPath));
		assert.equal(
			readFileSync(path.join(repoRoot, "src/features/ping.mjs"), "utf8"),
			VALID_PING_BODY,
		);
	});

	it("2. blocks untracked file outside allowed_paths and rolls back worktree before retry", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			workerScript: `
import { existsSync, writeFileSync } from "node:fs";
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
if (attempt === 1) {
  writeFileSync("src/infra/rogue-client.mjs", "export const rogue = true;\\n");
} else {
  if (existsSync("src/infra/rogue-client.mjs")) {
    throw new Error("Rollback failed: rogue untracked file still exists!");
  }
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
}
`,
			auditorScript: PASS_AUDITOR_SCRIPT,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "PASSED");
		assert.equal(report.attempts.length, 2);
		assert.equal(report.attempts[0]?.outcome, "FAILED");
		assert.equal(report.attempts[0]?.failure?.stage, "BOUNDARY_CHECK");
	});

	it("3. blocks locked_files tampering and restores locked file on rollback", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			workerScript: `
import { readFileSync, writeFileSync } from "node:fs";
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
if (attempt === 1) {
  writeFileSync("tests/ping.test.mjs", "console.log('tampered');\\n");
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
} else {
  const testContent = readFileSync("tests/ping.test.mjs", "utf8");
  if (testContent.includes("tampered")) {
    throw new Error("Rollback failed: locked file still tampered!");
  }
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
}
`,
			auditorScript: PASS_AUDITOR_SCRIPT,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "PASSED");
		assert.equal(report.attempts[0]?.failure?.stage, "BOUNDARY_CHECK");
		const firstFailure = report.attempts[0]?.failure;
		assert.equal(firstFailure?.stage, "BOUNDARY_CHECK");
		if (firstFailure?.stage === "BOUNDARY_CHECK") {
			assert.equal(
				firstFailure.violations.some((v) => v.reason === "LOCKED_FILE_TOUCHED"),
				true,
			);
		}
	});

	it("4. blocks Rule-Beating suppression directives in modified and untracked files", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			workerScript: `
import { writeFileSync } from "node:fs";
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
if (attempt === 1) {
  writeFileSync("src/features/helper.mjs", "// @ts-ignore\\nexport const x = 1;\\n");
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
} else {
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
}
`,
			auditorScript: PASS_AUDITOR_SCRIPT,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "PASSED");
		assert.equal(report.attempts[0]?.failure?.stage, "SUPPRESSION_CHECK");
	});

	it("5. blocks static_checks failure and rolls back before retry", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			staticChecks: [
				{
					name: "no-direct-fetch",
					command:
						"node -e \"const fs=require('fs'); if (fs.readFileSync('src/features/ping.mjs','utf8').includes('fetch(')) process.exit(1)\"",
				},
			],
			workerScript: `
import { writeFileSync } from "node:fs";
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
if (attempt === 1) {
  writeFileSync("src/features/ping.mjs", "export function ping() { return fetch('/ping'); }\\n");
} else {
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
}
`,
			auditorScript: PASS_AUDITOR_SCRIPT,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "PASSED");
		assert.equal(report.attempts[0]?.failure?.stage, "STATIC_CHECK");
	});

	it("6. blocks verify_commands failure and passes on retry", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			workerScript: `
import { writeFileSync } from "node:fs";
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
if (attempt === 1) {
  writeFileSync("src/features/ping.mjs", "export function ping() { return { header: 'wrong' }; }\\n");
} else {
  writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
}
`,
			auditorScript: PASS_AUDITOR_SCRIPT,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "PASSED");
		assert.equal(report.attempts[0]?.failure?.stage, "VERIFY_COMMAND");
	});

	it("7. writes FAILURE_FACTS on auditor FAIL and feeds them to fresh retry", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			workerScript: `
import { readFileSync, writeFileSync } from "node:fs";
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
const prompt = readFileSync(process.env.HIDE_CODEX_PROMPT_FILE, "utf8");
if (attempt === 2) {
  if (!prompt.includes("Missing retry header check")) {
    throw new Error("Expected FAILURE_FACTS in attempt 2 prompt");
  }
}
writeFileSync("src/features/ping.mjs", ${JSON.stringify(VALID_PING_BODY)});
`,
			auditorScript: `
const attempt = Number(process.env.HIDE_CODEX_ATTEMPT);
if (attempt === 1) {
  console.log(JSON.stringify({
    verdict: "FAIL",
    summary: "Audit found contract gap",
    evidence: [{ check: "contract", query_or_file: "src/features/ping.mjs:1", finding: "checked" }],
    violations: [{ location: "src/features/ping.mjs:2", contract_ref: "CONTEXT.md", description: "Missing retry header check" }]
  }));
} else {
  console.log(JSON.stringify({
    verdict: "PASS",
    summary: "All checks verified",
    evidence: [{ check: "contract", query_or_file: "src/features/ping.mjs:1", finding: "matches" }],
    violations: []
  }));
}
`,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "PASSED");
		assert.equal(report.attempts[0]?.failure?.stage, "HETEROGENEOUS_AUDIT");
		assert.equal(report.attempts.length, 2);
	});

	it("8. trips circuit breaker when max_retries is exhausted", async () => {
		const { repoRoot, taskDir } = createFixtureRepo({
			maxRetries: 1,
			workerScript: `
import { writeFileSync } from "node:fs";
writeFileSync("src/features/ping.mjs", "export function ping() { return { header: 'still-wrong' }; }\\n");
`,
		});

		const report = await executeHarness(repoRoot, taskDir);
		assert.equal(report.status, "CIRCUIT_OPEN");
		assert.equal(report.attempts.length, 2);
		assert.equal(report.patchPath, undefined);
	});
});
