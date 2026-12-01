import { normalizeRepoPath } from "./glob.js";

export type ReasoningEffort = "low" | "medium" | "high";
export type WorkerAdapterType = "codex" | "command";
export type AuditorAdapterType = "claude" | "gemini" | "command" | "none";

export interface CommandSpec {
	readonly name: string;
	readonly command: string;
	readonly timeoutSeconds: number;
}

export interface SuppressionCheckConfig {
	readonly enabled: boolean;
	readonly allowPaths: readonly string[];
}

export interface WorkerConfig {
	readonly adapter: WorkerAdapterType;
	readonly model?: string;
	readonly reasoningEffort: ReasoningEffort;
	readonly command?: string;
	readonly extraArgs: readonly string[];
	readonly timeoutSeconds: number;
}

export interface AuditorConfig {
	readonly adapter: AuditorAdapterType;
	readonly enabled: boolean;
	readonly model?: string;
	readonly command?: string;
	readonly timeoutSeconds: number;
}

export interface TaskContract {
	readonly version: 1;
	readonly taskId: string;
	readonly baseRef: string;
	readonly allowedPaths: readonly string[];
	readonly lockedFiles: readonly string[];
	readonly staticChecks: readonly CommandSpec[];
	readonly verifyCommands: readonly CommandSpec[];
	readonly suppressionCheck: SuppressionCheckConfig;
	readonly worker: WorkerConfig;
	readonly auditor: AuditorConfig;
	readonly maxRetries: number;
}

export type ParseResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly errors: readonly string[] };

const TASK_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const GLOB_META_RE = /[*?[\]{}]/;
const DEFAULT_COMMAND_TIMEOUT_SECONDS = 120;
const DEFAULT_WORKER_TIMEOUT_SECONDS = 300;
const DEFAULT_AUDITOR_TIMEOUT_SECONDS = 180;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(
	value: unknown,
	field: string,
	errors: string[],
): string | undefined {
	if (typeof value !== "string" || value.trim().length === 0) {
		errors.push(`${field} must be a non-empty string`);
		return undefined;
	}
	return value.trim();
}

function asOptionalNonEmptyString(
	value: unknown,
	field: string,
	errors: string[],
): string | undefined {
	if (value === undefined) {
		return undefined;
	}
	return asNonEmptyString(value, field, errors);
}

function asBoundedInt(
	value: unknown,
	field: string,
	min: number,
	max: number,
	fallback: number,
	errors: string[],
): number {
	if (value === undefined) {
		return fallback;
	}
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < min ||
		value > max
	) {
		errors.push(`${field} must be an integer between ${min} and ${max}`);
		return fallback;
	}
	return value;
}

function parseRepoPathArray(
	value: unknown,
	field: string,
	options: {
		readonly requiredNonEmpty: boolean;
		readonly rejectGlobs: boolean;
	},
	errors: string[],
): string[] {
	if (!Array.isArray(value)) {
		errors.push(`${field} must be an array of relative paths`);
		return [];
	}
	if (options.requiredNonEmpty && value.length === 0) {
		errors.push(`${field} must contain at least one path pattern`);
		return [];
	}

	const result: string[] = [];
	for (const [index, entry] of value.entries()) {
		if (typeof entry !== "string") {
			errors.push(`${field}[${index}] must be a string`);
			continue;
		}
		if (options.rejectGlobs && GLOB_META_RE.test(entry)) {
			errors.push(
				`${field}[${index}] must be an exact file path without glob wildcards`,
			);
			continue;
		}
		try {
			result.push(normalizeRepoPath(entry));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			errors.push(`${field}[${index}]: ${msg}`);
		}
	}
	return result;
}

function parseCommandSpecs(
	value: unknown,
	field: string,
	requiredNonEmpty: boolean,
	errors: string[],
): CommandSpec[] {
	if (value === undefined) {
		if (requiredNonEmpty) {
			errors.push(`${field} is required and must be non-empty`);
		}
		return [];
	}
	if (!Array.isArray(value)) {
		errors.push(`${field} must be an array`);
		return [];
	}
	if (requiredNonEmpty && value.length === 0) {
		errors.push(`${field} must contain at least one command`);
		return [];
	}

	const specs: CommandSpec[] = [];
	for (const [index, item] of value.entries()) {
		if (!isRecord(item)) {
			errors.push(`${field}[${index}] must be an object`);
			continue;
		}
		const name = asNonEmptyString(item.name, `${field}[${index}].name`, errors);
		const command = asNonEmptyString(
			item.command,
			`${field}[${index}].command`,
			errors,
		);
		const timeoutSeconds = asBoundedInt(
			item.timeout_seconds,
			`${field}[${index}].timeout_seconds`,
			5,
			1800,
			DEFAULT_COMMAND_TIMEOUT_SECONDS,
			errors,
		);
		if (name !== undefined && command !== undefined) {
			specs.push({ name, command, timeoutSeconds });
		}
	}
	return specs;
}

function parseWorkerConfig(value: unknown, errors: string[]): WorkerConfig {
	if (!isRecord(value)) {
		errors.push("worker must be an object");
		return {
			adapter: "codex",
			reasoningEffort: "medium",
			extraArgs: [],
			timeoutSeconds: DEFAULT_WORKER_TIMEOUT_SECONDS,
		};
	}

	const rawAdapter = value.adapter;
	let adapter: WorkerAdapterType = "codex";
	if (rawAdapter === "codex" || rawAdapter === "command") {
		adapter = rawAdapter;
	} else {
		errors.push('worker.adapter must be "codex" or "command"');
	}

	const rawEffort = value.reasoning_effort ?? "medium";
	let reasoningEffort: ReasoningEffort = "medium";
	if (rawEffort === "low" || rawEffort === "medium" || rawEffort === "high") {
		reasoningEffort = rawEffort;
	} else {
		errors.push('worker.reasoning_effort must be "low", "medium", or "high"');
	}

	const model = asOptionalNonEmptyString(value.model, "worker.model", errors);
	const command = asOptionalNonEmptyString(
		value.command,
		"worker.command",
		errors,
	);
	if (adapter === "command" && command === undefined) {
		errors.push('worker.command is required when worker.adapter is "command"');
	}

	const extraArgs: string[] = [];
	if (value.extra_args !== undefined) {
		if (!Array.isArray(value.extra_args)) {
			errors.push("worker.extra_args must be an array of strings");
		} else {
			for (const [idx, arg] of value.extra_args.entries()) {
				if (typeof arg !== "string") {
					errors.push(`worker.extra_args[${idx}] must be a string`);
				} else {
					extraArgs.push(arg);
				}
			}
		}
	}

	const timeoutSeconds = asBoundedInt(
		value.timeout_seconds,
		"worker.timeout_seconds",
		10,
		3600,
		DEFAULT_WORKER_TIMEOUT_SECONDS,
		errors,
	);

	return {
		adapter,
		...(model !== undefined ? { model } : {}),
		reasoningEffort,
		...(command !== undefined ? { command } : {}),
		extraArgs,
		timeoutSeconds,
	};
}

function parseAuditorConfig(value: unknown, errors: string[]): AuditorConfig {
	if (value === undefined) {
		return {
			adapter: "claude",
			enabled: true,
			timeoutSeconds: DEFAULT_AUDITOR_TIMEOUT_SECONDS,
		};
	}
	if (!isRecord(value)) {
		errors.push("auditor must be an object");
		return {
			adapter: "claude",
			enabled: true,
			timeoutSeconds: DEFAULT_AUDITOR_TIMEOUT_SECONDS,
		};
	}

	const rawAdapter = value.adapter ?? "claude";
	let adapter: AuditorAdapterType = "claude";
	if (
		rawAdapter === "claude" ||
		rawAdapter === "gemini" ||
		rawAdapter === "command" ||
		rawAdapter === "none"
	) {
		adapter = rawAdapter;
	} else {
		errors.push(
			'auditor.adapter must be "claude", "gemini", "command", or "none"',
		);
	}

	let enabled = adapter !== "none";
	if (value.enabled !== undefined) {
		if (typeof value.enabled !== "boolean") {
			errors.push("auditor.enabled must be a boolean");
		} else {
			enabled = value.enabled;
		}
	}
	if (adapter === "none") {
		enabled = false;
	}

	const model = asOptionalNonEmptyString(value.model, "auditor.model", errors);
	const command = asOptionalNonEmptyString(
		value.command,
		"auditor.command",
		errors,
	);
	if (enabled && adapter === "command" && command === undefined) {
		errors.push(
			'auditor.command is required when auditor.adapter is "command" and enabled',
		);
	}

	const timeoutSeconds = asBoundedInt(
		value.timeout_seconds,
		"auditor.timeout_seconds",
		10,
		1800,
		DEFAULT_AUDITOR_TIMEOUT_SECONDS,
		errors,
	);

	return {
		adapter,
		enabled,
		...(model !== undefined ? { model } : {}),
		...(command !== undefined ? { command } : {}),
		timeoutSeconds,
	};
}

function parseSuppressionConfig(
	value: unknown,
	errors: string[],
): SuppressionCheckConfig {
	if (value === undefined) {
		return { enabled: true, allowPaths: [] };
	}
	if (!isRecord(value)) {
		errors.push("suppression_check must be an object");
		return { enabled: true, allowPaths: [] };
	}
	let enabled = true;
	if (value.enabled !== undefined) {
		if (typeof value.enabled !== "boolean") {
			errors.push("suppression_check.enabled must be a boolean");
		} else {
			enabled = value.enabled;
		}
	}
	const allowPaths =
		value.allow_paths === undefined
			? []
			: parseRepoPathArray(
					value.allow_paths,
					"suppression_check.allow_paths",
					{ requiredNonEmpty: false, rejectGlobs: false },
					errors,
				);
	return { enabled, allowPaths };
}

/**
 * Validates and parses raw CONTRACT.json input in Fail-Closed mode.
 */
export function parseContract(raw: unknown): ParseResult<TaskContract> {
	const errors: string[] = [];
	if (!isRecord(raw)) {
		return { ok: false, errors: ["Contract root must be a JSON object"] };
	}

	if (raw.version !== 1) {
		errors.push("version must be 1");
	}

	const taskId = asNonEmptyString(raw.task_id, "task_id", errors);
	if (taskId !== undefined && !TASK_ID_RE.test(taskId)) {
		errors.push("task_id must match ^[a-zA-Z0-9._-]{1,80}$");
	}

	const baseRef = asNonEmptyString(raw.base_ref, "base_ref", errors);
	if (
		baseRef !== undefined &&
		(baseRef.startsWith("-") || /\s/.test(baseRef))
	) {
		errors.push("base_ref must not start with '-' or contain whitespace");
	}

	const allowedPaths = parseRepoPathArray(
		raw.allowed_paths,
		"allowed_paths",
		{ requiredNonEmpty: true, rejectGlobs: false },
		errors,
	);
	const lockedFiles = parseRepoPathArray(
		raw.locked_files,
		"locked_files",
		{ requiredNonEmpty: false, rejectGlobs: true },
		errors,
	);
	const staticChecks = parseCommandSpecs(
		raw.static_checks,
		"static_checks",
		false,
		errors,
	);
	const verifyCommands = parseCommandSpecs(
		raw.verify_commands,
		"verify_commands",
		true,
		errors,
	);
	const suppressionCheck = parseSuppressionConfig(
		raw.suppression_check,
		errors,
	);
	const worker = parseWorkerConfig(raw.worker, errors);
	const auditor = parseAuditorConfig(raw.auditor, errors);
	const maxRetries = asBoundedInt(
		raw.max_retries,
		"max_retries",
		0,
		5,
		2,
		errors,
	);

	if (errors.length > 0 || taskId === undefined || baseRef === undefined) {
		return { ok: false, errors };
	}

	return {
		ok: true,
		value: {
			version: 1,
			taskId,
			baseRef,
			allowedPaths,
			lockedFiles,
			staticChecks,
			verifyCommands,
			suppressionCheck,
			worker,
			auditor,
			maxRetries,
		},
	};
}
