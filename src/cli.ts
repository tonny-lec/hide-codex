#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initTask } from "./application/init-task.js";
import type { AuditorAdapter, WorkerAdapter } from "./application/ports.js";
import { runPipeline } from "./application/run-pipeline.js";
import { validateTaskContract } from "./application/validate-contract.js";
import type { TaskContract } from "./domain/contract.js";
import { ClaudeAuditorAdapter } from "./infrastructure/adapters/claude-auditor.js";
import { CodexWorkerAdapter } from "./infrastructure/adapters/codex-worker.js";
import { CommandAdapter } from "./infrastructure/adapters/command-adapter.js";
import { GeminiAuditorAdapter } from "./infrastructure/adapters/gemini-auditor.js";
import { FsArtifactStore } from "./infrastructure/artifact-store.js";
import { CliGitWorkspace } from "./infrastructure/git-worktree.js";
import { JsonlLogger } from "./infrastructure/logger.js";
import { NodeProcessRunner } from "./infrastructure/process-runner.js";

const HELP_TEXT = `hide-codex — Non-interactive contract-and-gate harness for Codex CLI

Usage:
  hide-codex init <task-id> [--repo <path>] [--out <dir>] [--force]
  hide-codex validate <task-dir> [--repo <path>]
  hide-codex run <task-dir> [--repo <path>] [--apply] [--keep-worktree] [--no-audit]
  hide-codex --help
  hide-codex --version

Exit codes:
  0  Success (PASSED)
  1  Pipeline circuit breaker open or runtime failure
  2  Invalid CLI usage or contract validation error
`;

interface ParsedArgs {
	readonly positionals: string[];
	readonly flags: Map<string, string | boolean>;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
	const positionals: string[] = [];
	const flags = new Map<string, string | boolean>();
	let i = 0;
	while (i < argv.length) {
		const token = argv[i] ?? "";
		if (!token.startsWith("--")) {
			positionals.push(token);
			i += 1;
			continue;
		}
		const name = token.slice(2);
		if (
			name === "help" ||
			name === "version" ||
			name === "force" ||
			name === "apply" ||
			name === "keep-worktree" ||
			name === "no-audit"
		) {
			flags.set(name, true);
			i += 1;
			continue;
		}
		if (name === "repo" || name === "out") {
			const val = argv[i + 1];
			if (val === undefined || val.startsWith("--")) {
				throw new Error(`Flag --${name} requires a value`);
			}
			flags.set(name, val);
			i += 2;
			continue;
		}
		throw new Error(`Unknown option: ${token}`);
	}
	return { positionals, flags };
}

function getStringFlag(
	flags: ReadonlyMap<string, string | boolean>,
	key: string,
): string | undefined {
	const val = flags.get(key);
	return typeof val === "string" ? val : undefined;
}

async function readVersion(): Promise<string> {
	const here = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(here, "../package.json"),
		path.resolve(here, "../../package.json"),
	];
	for (const candidate of candidates) {
		try {
			const pkg = JSON.parse(await readFile(candidate, "utf8")) as {
				version?: string;
			};
			if (typeof pkg.version === "string") {
				return pkg.version;
			}
		} catch {
			// Continue searching.
		}
	}
	return "0.1.0";
}

function createWorkerFactory(runner: NodeProcessRunner) {
	return (adapter: TaskContract["worker"]["adapter"]): WorkerAdapter => {
		switch (adapter) {
			case "codex":
				return new CodexWorkerAdapter(runner);
			case "command":
				return new CommandAdapter(runner);
		}
	};
}

function createAuditorFactory(runner: NodeProcessRunner) {
	return (adapter: TaskContract["auditor"]["adapter"]): AuditorAdapter => {
		switch (adapter) {
			case "claude":
				return new ClaudeAuditorAdapter(runner);
			case "gemini":
				return new GeminiAuditorAdapter(runner);
			case "command":
				return new CommandAdapter(runner);
			case "none":
				throw new Error("Auditor adapter 'none' cannot be instantiated");
		}
	};
}

async function main(argv: readonly string[]): Promise<number> {
	if (argv.includes("-h") || argv.includes("--help") || argv.length === 0) {
		process.stdout.write(HELP_TEXT);
		return 0;
	}
	if (argv.includes("-v") || argv.includes("--version")) {
		process.stdout.write(`${await readVersion()}\n`);
		return 0;
	}

	let parsed: ParsedArgs;
	try {
		parsed = parseCliArgs(argv);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`Error: ${msg}\n\n${HELP_TEXT}`);
		return 2;
	}

	const [command, targetArg] = parsed.positionals;
	const repoRoot = path.resolve(
		getStringFlag(parsed.flags, "repo") ?? process.cwd(),
	);
	const runner = new NodeProcessRunner();
	const git = new CliGitWorkspace(runner);

	if (command === "init") {
		if (targetArg === undefined) {
			process.stderr.write("Error: init requires <task-id>\n");
			return 2;
		}
		const outDir = getStringFlag(parsed.flags, "out");
		const targetDir = path.resolve(
			outDir ?? path.join(repoRoot, ".harness", "tasks", targetArg),
		);
		try {
			const res = await initTask({
				taskId: targetArg,
				targetDir,
				force: parsed.flags.get("force") === true,
			});
			process.stdout.write(
				`Initialized task "${targetArg}" in ${res.taskDir}\n`,
			);
			return 0;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			process.stderr.write(`Error: ${msg}\n`);
			return 2;
		}
	}

	if (command === "validate") {
		if (targetArg === undefined) {
			process.stderr.write("Error: validate requires <task-dir>\n");
			return 2;
		}
		const taskDir = path.resolve(targetArg);
		const outcome = await validateTaskContract(taskDir, repoRoot, git);
		if (!outcome.ok) {
			process.stderr.write(
				`Contract validation failed:\n- ${outcome.errors.join("\n- ")}\n`,
			);
			return 2;
		}
		process.stdout.write(`Contract valid: ${outcome.bundle.contract.taskId}\n`);
		return 0;
	}

	if (command === "run") {
		if (targetArg === undefined) {
			process.stderr.write("Error: run requires <task-dir>\n");
			return 2;
		}
		const taskDir = path.resolve(targetArg);
		const preflight = await validateTaskContract(taskDir, repoRoot, git);
		if (!preflight.ok) {
			process.stderr.write(
				`Contract validation failed:\n- ${preflight.errors.join("\n- ")}\n`,
			);
			return 2;
		}

		try {
			const report = await runPipeline(
				{
					taskDir,
					repoRoot,
					apply: parsed.flags.get("apply") === true,
					keepWorktree: parsed.flags.get("keep-worktree") === true,
					noAudit: parsed.flags.get("no-audit") === true,
				},
				{
					runner,
					git,
					workerFactory: createWorkerFactory(runner),
					auditorFactory: createAuditorFactory(runner),
					createArtifactStore: (runDir) => new FsArtifactStore(runDir),
					createLogger: (runDir) => new JsonlLogger(runDir),
				},
			);
			process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
			return report.status === "PASSED" ? 0 : 1;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			process.stderr.write(`Error: ${msg}\n`);
			return 1;
		}
	}

	process.stderr.write(`Unknown command: ${command ?? ""}\n\n${HELP_TEXT}`);
	return 2;
}

const exitCode = await main(process.argv.slice(2));
process.exitCode = exitCode;
