import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "../application/ports.js";
import { redactSecrets } from "../domain/failure-facts.js";

function sanitizeValue(value: unknown): unknown {
	if (typeof value === "string") {
		return redactSecrets(value);
	}
	if (Array.isArray(value)) {
		return value.map((item) => sanitizeValue(item));
	}
	if (typeof value === "object" && value !== null) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = sanitizeValue(v);
		}
		return out;
	}
	return value;
}

/**
 * Emits redacted structured JSONL events to events.jsonl and concise status lines to stderr.
 */
export class JsonlLogger implements Logger {
	private readonly eventsFile: string;

	constructor(private readonly runDir: string) {
		this.eventsFile = path.join(runDir, "events.jsonl");
	}

	async event(
		type: string,
		fields?: Readonly<Record<string, unknown>>,
	): Promise<void> {
		await mkdir(this.runDir, { recursive: true });
		const payload = {
			timestamp: new Date().toISOString(),
			type,
			...(fields ? (sanitizeValue(fields) as Record<string, unknown>) : {}),
		};
		await appendFile(this.eventsFile, `${JSON.stringify(payload)}\n`, "utf8");
	}

	info(message: string): void {
		process.stderr.write(`[hide-codex] ${redactSecrets(message)}\n`);
	}

	error(message: string): void {
		process.stderr.write(`[hide-codex:ERROR] ${redactSecrets(message)}\n`);
	}
}
