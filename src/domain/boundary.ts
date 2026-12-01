import { matchesAnyGlob, normalizeRepoPath } from "./glob.js";

export interface GitStatusEntry {
	readonly status: string;
	readonly path: string;
	readonly origPath?: string;
}

export interface BoundaryViolation {
	readonly path: string;
	readonly status: string;
	readonly reason: "OUTSIDE_ALLOWED_PATHS" | "LOCKED_FILE_TOUCHED";
}

export interface BoundaryCheckResult {
	readonly ok: boolean;
	readonly emptyChanges: boolean;
	readonly touchedPaths: readonly string[];
	readonly untrackedPaths: readonly string[];
	readonly violations: readonly BoundaryViolation[];
}

export interface LockMismatch {
	readonly path: string;
	readonly reason: "MISSING" | "MODIFIED";
	readonly expectedHash: string;
	readonly actualHash: string | null;
}

export interface LockCheckResult {
	readonly ok: boolean;
	readonly mismatches: readonly LockMismatch[];
}

/**
 * Parses `git status --porcelain=v1 -uall -z` output including renames, copies, and untracked files.
 */
export function parseGitStatusPorcelainZ(buffer: string): GitStatusEntry[] {
	if (buffer.length === 0) {
		return [];
	}

	const records = buffer.split("\0");
	const entries: GitStatusEntry[] = [];
	let i = 0;

	while (i < records.length) {
		const record = records[i] ?? "";
		i += 1;
		if (record.length === 0) {
			continue;
		}
		if (record.length < 4 || record[2] !== " ") {
			throw new Error(`Malformed git status -z record: "${record}"`);
		}

		const status = record.slice(0, 2);
		const path = normalizeRepoPath(record.slice(3));
		const hasRenameOrCopy =
			status[0] === "R" ||
			status[0] === "C" ||
			status[1] === "R" ||
			status[1] === "C";

		if (hasRenameOrCopy) {
			const rawOrig = records[i];
			i += 1;
			if (rawOrig === undefined || rawOrig.length === 0) {
				throw new Error(
					`Missing source path for rename/copy entry: "${record}"`,
				);
			}
			entries.push({
				status,
				path,
				origPath: normalizeRepoPath(rawOrig),
			});
			continue;
		}

		entries.push({ status, path });
	}

	return entries;
}

/**
 * Verifies that all changed, created (untracked), deleted, and renamed paths stay inside allowed_paths
 * and never touch locked_files.
 */
export function evaluateBoundary(
	entries: readonly GitStatusEntry[],
	allowedPaths: readonly string[],
	lockedFiles: readonly string[],
): BoundaryCheckResult {
	if (entries.length === 0) {
		return {
			ok: false,
			emptyChanges: true,
			touchedPaths: [],
			untrackedPaths: [],
			violations: [],
		};
	}

	const lockedSet = new Set(lockedFiles.map((file) => normalizeRepoPath(file)));
	const touchedSet = new Set<string>();
	const untrackedPaths: string[] = [];
	const violations: BoundaryViolation[] = [];

	for (const entry of entries) {
		if (entry.status === "??") {
			untrackedPaths.push(entry.path);
		}
		const pathsToCheck =
			entry.origPath !== undefined
				? [entry.path, entry.origPath]
				: [entry.path];

		for (const candidate of pathsToCheck) {
			touchedSet.add(candidate);
			if (lockedSet.has(candidate)) {
				violations.push({
					path: candidate,
					status: entry.status,
					reason: "LOCKED_FILE_TOUCHED",
				});
				continue;
			}
			if (!matchesAnyGlob(candidate, allowedPaths)) {
				violations.push({
					path: candidate,
					status: entry.status,
					reason: "OUTSIDE_ALLOWED_PATHS",
				});
			}
		}
	}

	return {
		ok: violations.length === 0,
		emptyChanges: false,
		touchedPaths: [...touchedSet],
		untrackedPaths,
		violations,
	};
}

/**
 * Compares recorded SHA-256 digests of locked_files against post-execution digests.
 */
export function evaluateFileLocks(
	expectedHashes: ReadonlyMap<string, string>,
	actualHashes: ReadonlyMap<string, string | null>,
): LockCheckResult {
	const mismatches: LockMismatch[] = [];
	for (const [filePath, expectedHash] of expectedHashes) {
		const actualHash = actualHashes.get(filePath) ?? null;
		if (actualHash === null) {
			mismatches.push({
				path: filePath,
				reason: "MISSING",
				expectedHash,
				actualHash: null,
			});
		} else if (actualHash !== expectedHash) {
			mismatches.push({
				path: filePath,
				reason: "MODIFIED",
				expectedHash,
				actualHash,
			});
		}
	}
	return {
		ok: mismatches.length === 0,
		mismatches,
	};
}
