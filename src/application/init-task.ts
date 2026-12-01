import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface InitTaskOptions {
	readonly taskId: string;
	readonly targetDir: string;
	readonly force: boolean;
}

export interface InitTaskResult {
	readonly taskDir: string;
	readonly files: readonly string[];
}

const TASK_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

async function exists(filePath: string): Promise<boolean> {
	try {
		await access(filePath);
		return true;
	} catch {
		return false;
	}
}

async function resolvePackageRoot(): Promise<string> {
	let current = path.dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 6; i += 1) {
		if (await exists(path.join(current, "package.json"))) {
			return current;
		}
		const parent = path.dirname(current);
		if (parent === current) {
			break;
		}
		current = parent;
	}
	throw new Error("Could not locate hide-codex package root");
}

/**
 * Scaffolds SPEC.md, CONTEXT.md, and CONTRACT.json for a new task.
 */
export async function initTask(
	options: InitTaskOptions,
): Promise<InitTaskResult> {
	if (!TASK_ID_RE.test(options.taskId)) {
		throw new Error(
			`Invalid task_id "${options.taskId}": must match ^[a-zA-Z0-9._-]{1,80}$`,
		);
	}

	const pkgRoot = await resolvePackageRoot();
	const templatesDir = path.join(pkgRoot, "templates");
	const specTemplate = await readFile(
		path.join(templatesDir, "SPEC.md"),
		"utf8",
	);
	const contextTemplate = await readFile(
		path.join(templatesDir, "CONTEXT.md"),
		"utf8",
	);
	const contractTemplate = await readFile(
		path.join(templatesDir, "CONTRACT.json"),
		"utf8",
	);

	const contractJson = JSON.parse(contractTemplate) as Record<string, unknown>;
	contractJson.task_id = options.taskId;

	const outputs: ReadonlyArray<{
		readonly name: string;
		readonly content: string;
	}> = [
		{
			name: "SPEC.md",
			content: specTemplate.replaceAll("{{TASK_ID}}", options.taskId),
		},
		{
			name: "CONTEXT.md",
			content: contextTemplate.replaceAll("{{TASK_ID}}", options.taskId),
		},
		{
			name: "CONTRACT.json",
			content: `${JSON.stringify(contractJson, null, 2)}\n`,
		},
	];

	if (!options.force) {
		for (const file of outputs) {
			const target = path.join(options.targetDir, file.name);
			if (await exists(target)) {
				throw new Error(
					`File already exists: ${target} (pass --force to overwrite)`,
				);
			}
		}
	}

	await mkdir(options.targetDir, { recursive: true });
	const written: string[] = [];
	for (const file of outputs) {
		const target = path.join(options.targetDir, file.name);
		await writeFile(target, file.content, "utf8");
		written.push(target);
	}

	return {
		taskDir: options.targetDir,
		files: written,
	};
}
