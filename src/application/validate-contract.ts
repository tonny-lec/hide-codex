import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseContract, type TaskContract } from "../domain/contract.js";
import type { GitWorkspace } from "./ports.js";

export interface LoadedTaskBundle {
	readonly taskDir: string;
	readonly contract: TaskContract;
	readonly specMarkdown: string;
	readonly contextMarkdown: string;
}

export type ValidationOutcome =
	| { readonly ok: true; readonly bundle: LoadedTaskBundle }
	| { readonly ok: false; readonly errors: readonly string[] };

async function readRequiredText(
	filePath: string,
	label: string,
	errors: string[],
): Promise<string> {
	try {
		const content = await readFile(filePath, "utf8");
		if (content.trim().length === 0) {
			errors.push(`${label} must not be empty (${filePath})`);
		}
		return content;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		errors.push(`Missing or unreadable ${label} (${filePath}): ${msg}`);
		return "";
	}
}

/**
 * Loads and validates SPEC.md, CONTEXT.md, CONTRACT.json, and locked_files existence at base_ref.
 */
export async function validateTaskContract(
	taskDir: string,
	repoRoot: string,
	git: GitWorkspace,
): Promise<ValidationOutcome> {
	const errors: string[] = [];
	const specMarkdown = await readRequiredText(
		path.join(taskDir, "SPEC.md"),
		"SPEC.md",
		errors,
	);
	const contextMarkdown = await readRequiredText(
		path.join(taskDir, "CONTEXT.md"),
		"CONTEXT.md",
		errors,
	);

	const contractPath = path.join(taskDir, "CONTRACT.json");
	let rawContractText = "";
	try {
		rawContractText = await readFile(contractPath, "utf8");
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		errors.push(
			`Missing or unreadable CONTRACT.json (${contractPath}): ${msg}`,
		);
		return { ok: false, errors };
	}

	let rawJson: unknown;
	try {
		rawJson = JSON.parse(rawContractText);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		errors.push(`Invalid JSON in CONTRACT.json: ${msg}`);
		return { ok: false, errors };
	}

	const parsed = parseContract(rawJson);
	if (!parsed.ok) {
		errors.push(...parsed.errors);
		return { ok: false, errors };
	}

	for (const lockedFile of parsed.value.lockedFiles) {
		const existsAtBase = await git.fileExistsAtRef(
			repoRoot,
			parsed.value.baseRef,
			lockedFile,
		);
		if (!existsAtBase) {
			errors.push(
				`locked_files entry "${lockedFile}" does not exist at base_ref "${parsed.value.baseRef}"`,
			);
		}
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}

	return {
		ok: true,
		bundle: {
			taskDir,
			contract: parsed.value,
			specMarkdown,
			contextMarkdown,
		},
	};
}
