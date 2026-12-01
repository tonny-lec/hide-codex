/**
 * Normalizes a repository-relative path and rejects traversal or absolute paths.
 */
export function normalizeRepoPath(input: string): string {
	if (input.length === 0 || input.includes("\0")) {
		throw new Error(`Invalid repository path: "${input}"`);
	}
	const slashed = input.replaceAll("\\", "/").replace(/^\.\//, "");
	if (slashed.startsWith("/")) {
		throw new Error(`Absolute paths are forbidden: "${input}"`);
	}
	const trimmed = slashed.replace(/\/+$/, "");
	if (trimmed.length === 0) {
		throw new Error(`Empty repository path: "${input}"`);
	}
	const segments = trimmed.split("/");
	for (const segment of segments) {
		if (segment.length === 0 || segment === "." || segment === "..") {
			throw new Error(`Unsafe path segment "${segment}" in "${input}"`);
		}
	}
	return trimmed;
}

function escapeRegexChar(ch: string): string {
	return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

/**
 * Compiles a repository-relative glob pattern (`**`, `*`, `?`, `[abc]`) into a RegExp.
 */
export function compileGlob(pattern: string): RegExp {
	const normalized = normalizeRepoPath(pattern);
	let regex = "^";
	let i = 0;

	while (i < normalized.length) {
		const ch = normalized[i] ?? "";

		if (ch === "*") {
			const next = normalized[i + 1];
			if (next === "*") {
				const after = normalized[i + 2];
				if (after === "/") {
					regex += "(?:.*/)?";
					i += 3;
					continue;
				}
				regex += ".*";
				i += 2;
				continue;
			}
			regex += "[^/]*";
			i += 1;
			continue;
		}

		if (ch === "?") {
			regex += "[^/]";
			i += 1;
			continue;
		}

		if (ch === "[") {
			const closeIdx = normalized.indexOf("]", i + 1);
			if (closeIdx > i + 1) {
				const inner = normalized.slice(i + 1, closeIdx);
				const negated = inner.startsWith("!") || inner.startsWith("^");
				const body = negated ? inner.slice(1) : inner;
				regex += `[${negated ? "^" : ""}${body}]`;
				i = closeIdx + 1;
				continue;
			}
		}

		regex += escapeRegexChar(ch);
		i += 1;
	}

	regex += "$";
	return new RegExp(regex);
}

/**
 * Returns true if the normalized path matches at least one glob pattern.
 */
export function matchesAnyGlob(
	repoPath: string,
	patterns: readonly string[],
): boolean {
	const normalized = normalizeRepoPath(repoPath);
	return patterns.some((pattern) => compileGlob(pattern).test(normalized));
}
