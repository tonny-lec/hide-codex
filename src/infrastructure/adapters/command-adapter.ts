import { writeFile } from "node:fs/promises";
import path from "node:path";
import type {
	AuditorAdapter,
	AuditorExecutionRequest,
	AuditorExecutionResult,
	ProcessRunner,
	WorkerAdapter,
	WorkerExecutionRequest,
	WorkerExecutionResult,
} from "../../application/ports.js";
import { buildAuditorExecutionResult } from "./audit-result.js";

/**
 * Executes a custom shell command as either a worker or Read-Only auditor.
 */
export class CommandAdapter implements WorkerAdapter, AuditorAdapter {
	constructor(private readonly runner: ProcessRunner) {}

	async execute(
		request: WorkerExecutionRequest,
	): Promise<WorkerExecutionResult> {
		const command = request.config.command;
		if (command === undefined) {
			throw new Error("worker.command is required for command adapter");
		}
		const promptFile = path.join(
			request.runDir,
			`worker-prompt-${request.attempt}.md`,
		);
		await writeFile(promptFile, request.prompt, "utf8");

		const res = await this.runner.run({
			command,
			cwd: request.worktreePath,
			shell: true,
			timeoutMs: request.config.timeoutSeconds * 1000,
			stdin: request.prompt,
			env: {
				HIDE_CODEX_WORKTREE: request.worktreePath,
				HIDE_CODEX_PROMPT_FILE: promptFile,
				HIDE_CODEX_ATTEMPT: String(request.attempt),
				HIDE_CODEX_RUN_DIR: request.runDir,
			},
		});

		return {
			exitCode: res.exitCode,
			timedOut: res.timedOut,
			stdout: res.stdout,
			stderr: res.stderr,
			lastMessage: res.stdout,
			durationMs: res.durationMs,
		};
	}

	async audit(
		request: AuditorExecutionRequest,
	): Promise<AuditorExecutionResult> {
		const command = request.config.command;
		if (command === undefined) {
			throw new Error("auditor.command is required for command adapter");
		}
		const promptFile = path.join(
			request.runDir,
			`auditor-prompt-${request.attempt}.md`,
		);
		await writeFile(promptFile, request.prompt, "utf8");

		const res = await this.runner.run({
			command,
			cwd: request.worktreePath,
			shell: true,
			timeoutMs: request.config.timeoutSeconds * 1000,
			stdin: request.prompt,
			env: {
				HIDE_CODEX_WORKTREE: request.worktreePath,
				HIDE_CODEX_PROMPT_FILE: promptFile,
				HIDE_CODEX_ATTEMPT: String(request.attempt),
				HIDE_CODEX_RUN_DIR: request.runDir,
			},
		});

		return buildAuditorExecutionResult(res);
	}
}
