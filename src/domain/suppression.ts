import { matchesAnyGlob, normalizeRepoPath } from "./glob.js";

export interface SuppressionFinding {
	readonly path: string;
	readonly line: number;
	readonly rule: string;
	readonly snippet: string;
}

export interface UntrackedFileContent {
	readonly path: string;
	readonly content: string;
}

interface SuppressionPattern {
	readonly rule: string;
	readonly regex: RegExp;
}

const SUPPRESSION_PATTERNS: readonly SuppressionPattern[] = [
	{ rule: "ts-ignore", regex: /@ts-ignore\b/ },
	{ rule: "ts-expect-error", regex: /@ts-expect-error\b/ },
	{ rule: "ts-nocheck", regex: /@ts-nocheck\b/ },
	{ rule: "eslint-disable", regex: /\beslint-disable(?:-next-line|-line)?\b/ },
	{ rule: "biome-ignore", regex: /\bbiome-ignore\b/ },
	{ rule: "python-noqa", regex: /#\s*noqa\b/ },
	{ rule: "python-type-ignore", regex: /#\s*type:\s*ignore\b/ },
	{ rule: "rust-allow", regex: /#\[allow\(/ },
	{ rule: "test-skip", regex: /\.skip\s*\(/ },
	{ rule: "test-x-prefix", regex: /\b(?:xit|xdescribe|xtest)\s*\(/ },
];

function matchLine(
	filePath: string,
	lineNumber: number,
	lineText: string,
): SuppressionFinding | undefined {
	for (const pattern of SUPPRESSION_PATTERNS) {
		if (pattern.regex.test(lineText)) {
			return {
				path: filePath,
				line: lineNumber,
				rule: pattern.rule,
				snippet: lineText.trim().slice(0, 160),
			};
		}
	}
	return undefined;
}

/**
 * Scans added diff lines and untracked files for newly introduced Rule-Beating suppression directives.
 */
export function scanDiffForSuppressions(
	unifiedDiff: string,
	untrackedFiles: readonly UntrackedFileContent[],
	allowPaths: readonly string[],
): SuppressionFinding[] {
	const findings: SuppressionFinding[] = [];
	let currentFile: string | undefined;
	let currentNewLine = 0;

	for (const rawLine of unifiedDiff.split("\n")) {
		if (rawLine.startsWith("+++ ")) {
			const target = rawLine.slice(4).trim();
			if (target === "/dev/null") {
				currentFile = undefined;
			} else {
				const stripped = target.startsWith("b/") ? target.slice(2) : target;
				currentFile = normalizeRepoPath(stripped);
			}
			continue;
		}

		if (rawLine.startsWith("@@ ")) {
			const match = /\+(\d+)(?:,\d+)?/.exec(rawLine);
			currentNewLine = match?.[1] !== undefined ? Number(match[1]) : 0;
			continue;
		}

		if (currentFile === undefined) {
			continue;
		}

		if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
			if (allowPaths.length === 0 || !matchesAnyGlob(currentFile, allowPaths)) {
				const hit = matchLine(currentFile, currentNewLine, rawLine.slice(1));
				if (hit !== undefined) {
					findings.push(hit);
				}
			}
			currentNewLine += 1;
			continue;
		}

		if (rawLine.startsWith(" ")) {
			currentNewLine += 1;
		}
	}

	for (const file of untrackedFiles) {
		const normalized = normalizeRepoPath(file.path);
		if (allowPaths.length > 0 && matchesAnyGlob(normalized, allowPaths)) {
			continue;
		}
		const lines = file.content.split("\n");
		for (const [index, lineText] of lines.entries()) {
			const hit = matchLine(normalized, index + 1, lineText);
			if (hit !== undefined) {
				findings.push(hit);
			}
		}
	}

	return findings;
}
