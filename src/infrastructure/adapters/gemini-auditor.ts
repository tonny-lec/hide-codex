import type {
	AuditorAdapter,
	AuditorExecutionRequest,
	AuditorExecutionResult,
	ProcessRunner,
} from "../../application/ports.js";
import { buildAuditorExecutionResult } from "./audit-result.js";

/**
 * Read-Only heterogeneous auditor adapter driving Gemini CLI in plan approval mode.
 */
export class GeminiAuditorAdapter implements AuditorAdapter {
	constructor(private readonly runner: ProcessRunner) {}

	async audit(
		request: AuditorExecutionRequest,
	): Promise<AuditorExecutionResult> {
		const args: string[] = [
			"-p",
			"Execute the Read-Only audit instructions provided on stdin and respond strictly with JSON.",
			"--approval-mode",
			"plan",
			"-o",
			"json",
		];

		if (request.config.model !== undefined) {
			args.push("-m", request.config.model);
		}

		const res = await this.runner.run({
			command: "gemini",
			args,
			cwd: request.worktreePath,
			shell: false,
			timeoutMs: request.config.timeoutSeconds * 1000,
			stdin: request.prompt,
		});

		return buildAuditorExecutionResult(res);
	}
}
