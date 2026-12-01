import type { AuditParseOutcome } from "../domain/audit.js";
import type { GitStatusEntry } from "../domain/boundary.js";
import type { AuditorConfig, WorkerConfig } from "../domain/contract.js";
import type { GateFailure } from "../domain/failure-facts.js";

export interface CommandRunRequest {
	readonly command: string;
	readonly args?: readonly string[];
	readonly cwd: string;
	readonly shell: boolean;
	readonly timeoutMs: number;
	readonly stdin?: string;
	readonly env?: Readonly<Record<string, string>>;
}

export interface CommandRunResult {
	readonly exitCode: number | null;
	readonly signal: NodeJS.Signals | null;
	readonly timedOut: boolean;
	readonly stdout: string;
	readonly stderr: string;
	readonly durationMs: number;
}

export interface ProcessRunner {
	run(request: CommandRunRequest): Promise<CommandRunResult>;
}

export interface GitWorkspace {
	createWorktree(
		repoRoot: string,
		worktreePath: string,
		baseRef: string,
	): Promise<void>;
	resetWorktree(worktreePath: string): Promise<void>;
	removeWorktree(repoRoot: string, worktreePath: string): Promise<void>;
	statusPorcelainZ(worktreePath: string): Promise<GitStatusEntry[]>;
	intentToAdd(worktreePath: string, paths: readonly string[]): Promise<void>;
	diffHead(
		worktreePath: string,
		options?: { readonly unified?: number },
	): Promise<string>;
	hashFile(worktreePath: string, repoPath: string): Promise<string | null>;
	fileExistsAtRef(
		repoRoot: string,
		ref: string,
		repoPath: string,
	): Promise<boolean>;
	isWorkingTreeClean(repoRoot: string): Promise<boolean>;
	applyPatch(repoRoot: string, patchFilePath: string): Promise<void>;
}

export interface WorkerExecutionRequest {
	readonly config: WorkerConfig;
	readonly worktreePath: string;
	readonly prompt: string;
	readonly runDir: string;
	readonly attempt: number;
}

export interface WorkerExecutionResult {
	readonly exitCode: number | null;
	readonly timedOut: boolean;
	readonly stdout: string;
	readonly stderr: string;
	readonly lastMessage: string;
	readonly durationMs: number;
}

export interface WorkerAdapter {
	execute(request: WorkerExecutionRequest): Promise<WorkerExecutionResult>;
}

export interface AuditorExecutionRequest {
	readonly config: AuditorConfig;
	readonly worktreePath: string;
	readonly prompt: string;
	readonly runDir: string;
	readonly attempt: number;
}

export interface AuditorExecutionResult {
	readonly exitCode: number | null;
	readonly timedOut: boolean;
	readonly stdout: string;
	readonly stderr: string;
	readonly parsed: AuditParseOutcome;
	readonly durationMs: number;
}

export interface AuditorAdapter {
	audit(request: AuditorExecutionRequest): Promise<AuditorExecutionResult>;
}

export interface AttemptRecord {
	readonly attempt: number;
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly outcome: "PASSED" | "FAILED";
	readonly failure?: GateFailure;
}

export interface PipelineReport {
	readonly taskId: string;
	readonly runId: string;
	readonly status: "PASSED" | "CIRCUIT_OPEN";
	readonly attempts: readonly AttemptRecord[];
	readonly patchPath?: string;
	readonly appliedToRepo: boolean;
	readonly worktreePath?: string;
	readonly startedAt: string;
	readonly finishedAt: string;
}

export interface ArtifactStore {
	readonly runDir: string;
	ensureRunDir(): Promise<void>;
	writeAttemptRecord(record: AttemptRecord): Promise<void>;
	writeFailureFacts(attempt: number, markdown: string): Promise<string>;
	writeAuditOutput(attempt: number, content: string): Promise<string>;
	writePatch(patchContent: string): Promise<string>;
	writeReport(report: PipelineReport): Promise<string>;
}

export interface Logger {
	event(
		type: string,
		fields?: Readonly<Record<string, unknown>>,
	): Promise<void>;
	info(message: string): void;
	error(message: string): void;
}
