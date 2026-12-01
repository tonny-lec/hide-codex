import { spawn } from "node:child_process";
import type {
	CommandRunRequest,
	CommandRunResult,
	ProcessRunner,
} from "../application/ports.js";

const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const KILL_GRACE_MS = 2000;

function appendBounded(
	chunks: Buffer[],
	currentBytes: number,
	chunk: Buffer,
): number {
	if (currentBytes >= MAX_BUFFER_BYTES) {
		return currentBytes;
	}
	const remaining = MAX_BUFFER_BYTES - currentBytes;
	if (chunk.length <= remaining) {
		chunks.push(chunk);
		return currentBytes + chunk.length;
	}
	chunks.push(chunk.subarray(0, remaining));
	return MAX_BUFFER_BYTES;
}

/**
 * Node.js child_process runner with bounded output capture and SIGTERM->SIGKILL timeouts.
 */
export class NodeProcessRunner implements ProcessRunner {
	async run(request: CommandRunRequest): Promise<CommandRunResult> {
		const started = Date.now();
		const stdoutChunks: Buffer[] = [];
		const stderrChunks: Buffer[] = [];
		let stdoutBytes = 0;
		let stderrBytes = 0;
		let timedOut = false;

		return await new Promise<CommandRunResult>((resolve, reject) => {
			const child = spawn(request.command, [...(request.args ?? [])], {
				cwd: request.cwd,
				shell: request.shell,
				env: request.env ? { ...process.env, ...request.env } : process.env,
				stdio: ["pipe", "pipe", "pipe"],
			});

			let killTimer: NodeJS.Timeout | undefined;
			const timeoutTimer = setTimeout(() => {
				timedOut = true;
				child.kill("SIGTERM");
				killTimer = setTimeout(() => {
					child.kill("SIGKILL");
				}, KILL_GRACE_MS);
				killTimer.unref();
			}, request.timeoutMs);
			timeoutTimer.unref();

			child.stdout.on("data", (chunk: Buffer) => {
				stdoutBytes = appendBounded(stdoutChunks, stdoutBytes, chunk);
			});

			child.stderr.on("data", (chunk: Buffer) => {
				stderrBytes = appendBounded(stderrChunks, stderrBytes, chunk);
			});

			child.on("error", (err) => {
				clearTimeout(timeoutTimer);
				if (killTimer !== undefined) {
					clearTimeout(killTimer);
				}
				reject(err);
			});

			child.on("close", (exitCode, signal) => {
				clearTimeout(timeoutTimer);
				if (killTimer !== undefined) {
					clearTimeout(killTimer);
				}
				resolve({
					exitCode,
					signal,
					timedOut,
					stdout: Buffer.concat(stdoutChunks).toString("utf8"),
					stderr: Buffer.concat(stderrChunks).toString("utf8"),
					durationMs: Date.now() - started,
				});
			});

			if (request.stdin !== undefined) {
				child.stdin.end(request.stdin, "utf8");
			} else {
				child.stdin.end();
			}
		});
	}
}
