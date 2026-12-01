import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
	ProcessRunner,
	WorkerAdapter,
	WorkerExecutionRequest,
	WorkerExecutionResult,
} from "../../application/ports.js";

/**
 * Non-interactive worker adapter driving `codex exec --ephemeral`.
 */
export class CodexWorkerAdapter implements WorkerAdapter {
	constructor(private readonly runner: ProcessRunner) {}

	async execute(
		request: WorkerExecutionRequest,
	): Promise<WorkerExecutionResult> {
		const lastMessageFile = path.join(
			request.runDir,
			`codex-last-message-${request.attempt}.txt`,
		);
		const args: string[] = [
			"exec",
			"--ephemeral",
			"--sandbox",
			"workspace-write",
			"-C",
			request.worktreePath,
			"-c",
			`model_reasoning_effort="${request.config.reasoningEffort}"`,
			"-o",
			lastMessageFile,
		];

		if (request.config.model !== undefined) {
			args.push("-m", request.config.model);
		}
		if (request.config.extraArgs.length > 0) {
			args.push(...request.config.extraArgs);
		}
		args.push("-");

		const res = await this.runner.run({
			command: "codex",
			args,
			cwd: request.worktreePath,
			shell: false,
			timeoutMs: request.config.timeoutSeconds * 1000,
			stdin: request.prompt,
		});

		let lastMessage = "";
		try {
			lastMessage = await readFile(lastMessageFile, "utf8");
		} catch {
			lastMessage = res.stdout;
		}

		return {
			exitCode: res.exitCode,
			timedOut: res.timedOut,
			stdout: res.stdout,
			stderr: res.stderr,
			lastMessage,
			durationMs: res.durationMs,
		};
	}
}
