import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { evaluateBoundary, evaluateFileLocks } from "../domain/boundary.js";
import type { TaskContract } from "../domain/contract.js";
import {
	type GateFailure,
	renderFailureFacts,
} from "../domain/failure-facts.js";
import { buildAuditorPrompt, buildWorkerPrompt } from "../domain/prompts.js";
import {
	scanDiffForSuppressions,
	type UntrackedFileContent,
} from "../domain/suppression.js";
import type {
	ArtifactStore,
	AttemptRecord,
	AuditorAdapter,
	GitWorkspace,
	Logger,
	PipelineReport,
	ProcessRunner,
	WorkerAdapter,
} from "./ports.js";
import { validateTaskContract } from "./validate-contract.js";

export interface RunPipelineOptions {
	readonly taskDir: string;
	readonly repoRoot: string;
	readonly apply: boolean;
	readonly keepWorktree: boolean;
	readonly noAudit: boolean;
}

export interface PipelineDependencies {
	readonly runner: ProcessRunner;
	readonly git: GitWorkspace;
	readonly workerFactory: (
		adapter: TaskContract["worker"]["adapter"],
	) => WorkerAdapter;
	readonly auditorFactory: (
		adapter: TaskContract["auditor"]["adapter"],
	) => AuditorAdapter;
	readonly createArtifactStore: (runDir: string) => ArtifactStore;
	readonly createLogger: (runDir: string) => Logger;
}

function makeRunId(taskId: string): string {
	const stamp = new Date()
		.toISOString()
		.replace(/[:.]/g, "-")
		.replace("T", "_")
		.slice(0, 19);
	const rand = Math.random().toString(36).slice(2, 6);
	return `${taskId}-${stamp}-${rand}`;
}

async function readUntrackedTextFiles(
	worktreePath: string,
	paths: readonly string[],
): Promise<UntrackedFileContent[]> {
	const results: UntrackedFileContent[] = [];
	for (const relPath of paths) {
		try {
			const buf = await readFile(path.join(worktreePath, relPath));
			if (buf.includes(0)) {
				continue;
			}
			results.push({ path: relPath, content: buf.toString("utf8") });
		} catch {
			// Ignore unreadable entries; boundary check already validated path state.
		}
	}
	return results;
}

async function captureLockedHashes(
	git: GitWorkspace,
	worktreePath: string,
	lockedFiles: readonly string[],
): Promise<Map<string, string | null>> {
	const hashes = new Map<string, string | null>();
	for (const file of lockedFiles) {
		hashes.set(file, await git.hashFile(worktreePath, file));
	}
	return hashes;
}

async function runDeterministicChecks(params: {
	readonly contract: TaskContract;
	readonly worktreePath: string;
	readonly git: GitWorkspace;
	readonly runner: ProcessRunner;
	readonly expectedHashes: ReadonlyMap<string, string>;
}): Promise<
	| {
			readonly ok: true;
			readonly touchedPaths: readonly string[];
			readonly unifiedDiff: string;
	  }
	| { readonly ok: false; readonly failure: GateFailure }
> {
	const { contract, worktreePath, git, runner, expectedHashes } = params;

	const statusEntries = await git.statusPorcelainZ(worktreePath);
	const boundary = evaluateBoundary(
		statusEntries,
		contract.allowedPaths,
		contract.lockedFiles,
	);
	if (!boundary.ok) {
		return {
			ok: false,
			failure: {
				stage: "BOUNDARY_CHECK",
				emptyChanges: boundary.emptyChanges,
				violations: boundary.violations,
			},
		};
	}

	const actualHashes = await captureLockedHashes(
		git,
		worktreePath,
		contract.lockedFiles,
	);
	const lockCheck = evaluateFileLocks(expectedHashes, actualHashes);
	if (!lockCheck.ok) {
		return {
			ok: false,
			failure: {
				stage: "LOCK_CHECK",
				mismatches: lockCheck.mismatches,
			},
		};
	}

	if (contract.suppressionCheck.enabled) {
		const zeroContextDiff = await git.diffHead(worktreePath, { unified: 0 });
		const untrackedContents = await readUntrackedTextFiles(
			worktreePath,
			boundary.untrackedPaths,
		);
		const findings = scanDiffForSuppressions(
			zeroContextDiff,
			untrackedContents,
			contract.suppressionCheck.allowPaths,
		);
		if (findings.length > 0) {
			return {
				ok: false,
				failure: {
					stage: "SUPPRESSION_CHECK",
					findings,
				},
			};
		}
	}

	for (const check of contract.staticChecks) {
		const res = await runner.run({
			command: check.command,
			cwd: worktreePath,
			shell: true,
			timeoutMs: check.timeoutSeconds * 1000,
		});
		if (res.timedOut || res.exitCode !== 0) {
			return {
				ok: false,
				failure: {
					stage: "STATIC_CHECK",
					checkName: check.name,
					command: check.command,
					exitCode: res.exitCode,
					timedOut: res.timedOut,
					outputTail: `${res.stdout}\n${res.stderr}`.trim(),
				},
			};
		}
	}

	for (const verify of contract.verifyCommands) {
		const res = await runner.run({
			command: verify.command,
			cwd: worktreePath,
			shell: true,
			timeoutMs: verify.timeoutSeconds * 1000,
		});
		if (res.timedOut || res.exitCode !== 0) {
			return {
				ok: false,
				failure: {
					stage: "VERIFY_COMMAND",
					checkName: verify.name,
					command: verify.command,
					exitCode: res.exitCode,
					timedOut: res.timedOut,
					outputTail: `${res.stdout}\n${res.stderr}`.trim(),
				},
			};
		}
	}

	await git.intentToAdd(worktreePath, boundary.untrackedPaths);
	const unifiedDiff = await git.diffHead(worktreePath);
	return {
		ok: true,
		touchedPaths: boundary.touchedPaths,
		unifiedDiff,
	};
}

/**
 * Executes the full 5-phase non-interactive harness pipeline.
 */
export async function runPipeline(
	options: RunPipelineOptions,
	deps: PipelineDependencies,
): Promise<PipelineReport> {
	const startedAt = new Date().toISOString();
	const validation = await validateTaskContract(
		options.taskDir,
		options.repoRoot,
		deps.git,
	);
	if (!validation.ok) {
		throw new Error(
			`Contract validation failed:\n- ${validation.errors.join("\n- ")}`,
		);
	}

	const { contract, specMarkdown, contextMarkdown } = validation.bundle;
	const runId = makeRunId(contract.taskId);
	const runDir = path.join(options.repoRoot, ".harness", "runs", runId);
	const worktreePath = path.join(os.tmpdir(), "hide-codex-worktrees", runId);

	const store = deps.createArtifactStore(runDir);
	const logger = deps.createLogger(runDir);
	await store.ensureRunDir();
	await logger.event("PIPELINE_START", {
		taskId: contract.taskId,
		runId,
		baseRef: contract.baseRef,
		maxRetries: contract.maxRetries,
	});
	logger.info(`Starting run ${runId} (task: ${contract.taskId})`);

	const attempts: AttemptRecord[] = [];
	let patchPath: string | undefined;
	let appliedToRepo = false;
	let passed = false;

	try {
		await deps.git.createWorktree(
			options.repoRoot,
			worktreePath,
			contract.baseRef,
		);
		const rawHashes = await captureLockedHashes(
			deps.git,
			worktreePath,
			contract.lockedFiles,
		);
		const expectedHashes = new Map<string, string>();
		for (const [file, digest] of rawHashes) {
			if (digest === null) {
				throw new Error(
					`Locked file "${file}" could not be hashed inside worktree`,
				);
			}
			expectedHashes.set(file, digest);
		}

		const workerAdapter = deps.workerFactory(contract.worker.adapter);
		const auditEnabled =
			!options.noAudit &&
			contract.auditor.enabled &&
			contract.auditor.adapter !== "none";
		const auditorAdapter = auditEnabled
			? deps.auditorFactory(contract.auditor.adapter)
			: undefined;

		let previousFailureFacts: string | undefined;
		const maxAttempts = contract.maxRetries + 1;

		for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
			const attemptStart = new Date().toISOString();
			logger.info(
				`Attempt ${attempt}/${maxAttempts}: running worker (${contract.worker.adapter})`,
			);
			await logger.event("ATTEMPT_START", { attempt });

			const workerPrompt = buildWorkerPrompt({
				contract,
				specMarkdown,
				contextMarkdown,
				...(previousFailureFacts !== undefined
					? { failureFactsMarkdown: previousFailureFacts }
					: {}),
			});

			const workerRes = await workerAdapter.execute({
				config: contract.worker,
				worktreePath,
				prompt: workerPrompt,
				runDir,
				attempt,
			});

			let failure: GateFailure | undefined;
			let diffForPatch: string | undefined;

			if (workerRes.timedOut || workerRes.exitCode !== 0) {
				failure = {
					stage: "WORKER_EXECUTION",
					exitCode: workerRes.exitCode,
					timedOut: workerRes.timedOut,
					outputTail: `${workerRes.stdout}\n${workerRes.stderr}`.trim(),
				};
			} else {
				const gateRes = await runDeterministicChecks({
					contract,
					worktreePath,
					git: deps.git,
					runner: deps.runner,
					expectedHashes,
				});
				if (!gateRes.ok) {
					failure = gateRes.failure;
				} else {
					diffForPatch = gateRes.unifiedDiff;
					if (auditorAdapter !== undefined) {
						logger.info(
							`Attempt ${attempt}/${maxAttempts}: running Read-Only audit (${contract.auditor.adapter})`,
						);
						const auditPrompt = buildAuditorPrompt({
							contract,
							specMarkdown,
							contextMarkdown,
							touchedPaths: gateRes.touchedPaths,
							unifiedDiff: gateRes.unifiedDiff,
						});
						const auditRes = await auditorAdapter.audit({
							config: contract.auditor,
							worktreePath,
							prompt: auditPrompt,
							runDir,
							attempt,
						});
						await store.writeAuditOutput(
							attempt,
							`${JSON.stringify(auditRes.parsed.result, null, 2)}\n`,
						);
						if (!auditRes.parsed.ok) {
							failure = {
								stage: "HETEROGENEOUS_AUDIT",
								audit: auditRes.parsed.result,
							};
						}
					}
				}
			}

			const attemptFinish = new Date().toISOString();
			if (failure === undefined && diffForPatch !== undefined) {
				const record: AttemptRecord = {
					attempt,
					startedAt: attemptStart,
					finishedAt: attemptFinish,
					outcome: "PASSED",
				};
				attempts.push(record);
				await store.writeAttemptRecord(record);
				patchPath = await store.writePatch(diffForPatch);

				if (options.apply) {
					const mainEntries = await deps.git.statusPorcelainZ(options.repoRoot);
					const dirtyEntries = mainEntries.filter(
						(entry) =>
							!entry.path.startsWith(".harness/") && entry.path !== ".harness",
					);
					if (dirtyEntries.length > 0) {
						throw new Error(
							`Cannot --apply patch: target repository has uncommitted changes (${dirtyEntries.map((e) => e.path).join(", ")})`,
						);
					}
					await deps.git.applyPatch(options.repoRoot, patchPath);
					appliedToRepo = true;
				}

				passed = true;
				await logger.event("ATTEMPT_PASSED", { attempt, patchPath });
				logger.info(`Attempt ${attempt} PASSED. Patch saved to ${patchPath}`);
				break;
			}

			const resolvedFailure: GateFailure = failure ?? {
				stage: "WORKER_EXECUTION",
				exitCode: workerRes.exitCode,
				timedOut: workerRes.timedOut,
				outputTail: "Unknown pipeline failure",
			};
			const record: AttemptRecord = {
				attempt,
				startedAt: attemptStart,
				finishedAt: attemptFinish,
				outcome: "FAILED",
				failure: resolvedFailure,
			};
			attempts.push(record);
			await store.writeAttemptRecord(record);
			const facts = renderFailureFacts(attempt, resolvedFailure);
			previousFailureFacts = facts;
			await store.writeFailureFacts(attempt, facts);
			await logger.event("ATTEMPT_FAILED", {
				attempt,
				stage: resolvedFailure.stage,
			});
			logger.error(
				`Attempt ${attempt} FAILED at ${resolvedFailure.stage}; rolling back worktree`,
			);
			await deps.git.resetWorktree(worktreePath);
		}
	} finally {
		if (!options.keepWorktree) {
			await deps.git.removeWorktree(options.repoRoot, worktreePath);
		}
	}

	const report: PipelineReport = {
		taskId: contract.taskId,
		runId,
		status: passed ? "PASSED" : "CIRCUIT_OPEN",
		attempts,
		...(patchPath !== undefined ? { patchPath } : {}),
		appliedToRepo,
		...(options.keepWorktree ? { worktreePath } : {}),
		startedAt,
		finishedAt: new Date().toISOString(),
	};
	const reportPath = await store.writeReport(report);
	await logger.event("PIPELINE_FINISHED", {
		status: report.status,
		reportPath,
	});
	logger.info(`Run finished with status ${report.status} (${reportPath})`);
	return report;
}
