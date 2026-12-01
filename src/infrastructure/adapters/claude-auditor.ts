import type {
	AuditorAdapter,
	AuditorExecutionRequest,
	AuditorExecutionResult,
	ProcessRunner,
} from "../../application/ports.js";
import { AUDIT_RESULT_JSON_SCHEMA } from "../../domain/audit.js";
import { buildAuditorExecutionResult } from "./audit-result.js";

/**
 * Read-Only heterogeneous auditor adapter driving Claude Code CLI in plan mode.
 */
export class ClaudeAuditorAdapter implements AuditorAdapter {
	constructor(private readonly runner: ProcessRunner) {}

	async audit(
		request: AuditorExecutionRequest,
	): Promise<AuditorExecutionResult> {
		const args: string[] = [
			"-p",
			"--output-format",
			"json",
			"--json-schema",
			JSON.stringify(AUDIT_RESULT_JSON_SCHEMA),
			"--no-session-persistence",
			"--permission-mode",
			"plan",
			"--tools",
			"Read,Grep,Glob",
			"--disallowedTools",
			"Edit,Write,NotebookEdit,Bash",
		];

		if (request.config.model !== undefined) {
			args.push("--model", request.config.model);
		}

		const res = await this.runner.run({
			command: "claude",
			args,
			cwd: request.worktreePath,
			shell: false,
			timeoutMs: request.config.timeoutSeconds * 1000,
			stdin: request.prompt,
		});

		return buildAuditorExecutionResult(res);
	}
}
