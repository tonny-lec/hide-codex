import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
	ArtifactStore,
	AttemptRecord,
	PipelineReport,
} from "../application/ports.js";

/**
 * File-backed run artifact writer storing audit trails, failure facts, patches, and reports.
 */
export class FsArtifactStore implements ArtifactStore {
	constructor(readonly runDir: string) {}

	async ensureRunDir(): Promise<void> {
		await mkdir(this.runDir, { recursive: true });
	}

	async writeAttemptRecord(record: AttemptRecord): Promise<void> {
		const target = path.join(this.runDir, `attempt-${record.attempt}.json`);
		await writeFile(target, `${JSON.stringify(record, null, 2)}\n`, "utf8");
	}

	async writeFailureFacts(attempt: number, markdown: string): Promise<string> {
		const target = path.join(this.runDir, `FAILURE_FACTS-${attempt}.md`);
		await writeFile(target, markdown, "utf8");
		return target;
	}

	async writeAuditOutput(attempt: number, content: string): Promise<string> {
		const target = path.join(this.runDir, `audit-attempt-${attempt}.json`);
		await writeFile(target, content, "utf8");
		return target;
	}

	async writePatch(patchContent: string): Promise<string> {
		const target = path.join(this.runDir, "final.patch");
		await writeFile(target, patchContent, "utf8");
		return target;
	}

	async writeReport(report: PipelineReport): Promise<string> {
		const target = path.join(this.runDir, "report.json");
		await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
		return target;
	}
}
