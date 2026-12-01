import { createHash } from "node:crypto";
import { lstat, readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import type { GitWorkspace, ProcessRunner } from "../application/ports.js";
import {
	type GitStatusEntry,
	parseGitStatusPorcelainZ,
} from "../domain/boundary.js";
import { normalizeRepoPath } from "../domain/glob.js";

const GIT_TIMEOUT_MS = 60_000;

/**
 * Git CLI wrapper operating on isolated worktrees with `shell: false`.
 */
export class CliGitWorkspace implements GitWorkspace {
	constructor(private readonly runner: ProcessRunner) {}

	private async runGit(
		cwd: string,
		args: readonly string[],
	): Promise<{ readonly stdout: string; readonly stderr: string }> {
		const res = await this.runner.run({
			command: "git",
			args,
			cwd,
			shell: false,
			timeoutMs: GIT_TIMEOUT_MS,
		});
		if (res.timedOut) {
			throw new Error(`git ${args[0] ?? ""} timed out`);
		}
		if (res.exitCode !== 0) {
			throw new Error(
				`git ${args.join(" ")} failed (exit ${res.exitCode ?? "null"}): ${res.stderr.trim() || res.stdout.trim()}`,
			);
		}
		return { stdout: res.stdout, stderr: res.stderr };
	}

	async createWorktree(
		repoRoot: string,
		worktreePath: string,
		baseRef: string,
	): Promise<void> {
		await this.runGit(repoRoot, [
			"worktree",
			"add",
			"--detach",
			worktreePath,
			baseRef,
		]);
	}

	async resetWorktree(worktreePath: string): Promise<void> {
		await this.runGit(worktreePath, ["reset", "--hard", "HEAD"]);
		await this.runGit(worktreePath, ["clean", "-fd"]);
	}

	async removeWorktree(repoRoot: string, worktreePath: string): Promise<void> {
		const res = await this.runner.run({
			command: "git",
			args: ["worktree", "remove", "--force", worktreePath],
			cwd: repoRoot,
			shell: false,
			timeoutMs: GIT_TIMEOUT_MS,
		});
		if (res.exitCode !== 0) {
			await rm(worktreePath, { recursive: true, force: true });
			await this.runner.run({
				command: "git",
				args: ["worktree", "prune"],
				cwd: repoRoot,
				shell: false,
				timeoutMs: GIT_TIMEOUT_MS,
			});
		}
	}

	async statusPorcelainZ(worktreePath: string): Promise<GitStatusEntry[]> {
		const res = await this.runGit(worktreePath, [
			"status",
			"--porcelain=v1",
			"-uall",
			"-z",
		]);
		return parseGitStatusPorcelainZ(res.stdout);
	}

	async intentToAdd(
		worktreePath: string,
		paths: readonly string[],
	): Promise<void> {
		if (paths.length === 0) {
			return;
		}
		await this.runGit(worktreePath, ["add", "-N", "--", ...paths]);
	}

	async diffHead(
		worktreePath: string,
		options?: { readonly unified?: number },
	): Promise<string> {
		const args = ["diff", "HEAD", "--binary"];
		if (options?.unified !== undefined) {
			args.push(`--unified=${options.unified}`);
		}
		const res = await this.runGit(worktreePath, args);
		return res.stdout;
	}

	async hashFile(
		worktreePath: string,
		repoPath: string,
	): Promise<string | null> {
		const normalized = normalizeRepoPath(repoPath);
		const worktreeReal = await realpath(worktreePath);
		const targetPath = path.resolve(worktreeReal, normalized);

		if (
			targetPath !== worktreeReal &&
			!targetPath.startsWith(`${worktreeReal}${path.sep}`)
		) {
			throw new Error(`Path escapes worktree root: "${repoPath}"`);
		}

		try {
			const stat = await lstat(targetPath);
			if (stat.isSymbolicLink() || !stat.isFile()) {
				return null;
			}
			const data = await readFile(targetPath);
			return createHash("sha256").update(data).digest("hex");
		} catch (err) {
			if (
				typeof err === "object" &&
				err !== null &&
				"code" in err &&
				err.code === "ENOENT"
			) {
				return null;
			}
			throw err;
		}
	}

	async fileExistsAtRef(
		repoRoot: string,
		ref: string,
		repoPath: string,
	): Promise<boolean> {
		const normalized = normalizeRepoPath(repoPath);
		const res = await this.runner.run({
			command: "git",
			args: ["cat-file", "-e", `${ref}:${normalized}`],
			cwd: repoRoot,
			shell: false,
			timeoutMs: GIT_TIMEOUT_MS,
		});
		return !res.timedOut && res.exitCode === 0;
	}

	async isWorkingTreeClean(repoRoot: string): Promise<boolean> {
		const entries = await this.statusPorcelainZ(repoRoot);
		return entries.length === 0;
	}

	async applyPatch(repoRoot: string, patchFilePath: string): Promise<void> {
		await this.runGit(repoRoot, ["apply", patchFilePath]);
	}
}
