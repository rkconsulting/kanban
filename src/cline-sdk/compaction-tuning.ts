// How Kanban predicts a prompt's size, hand-edited on purpose: neither value has a Settings field.
//
// It lives in its own file for the same reason `new-projects.json` does: `runtime-config.ts` rebuilds
// `config.json` from a fixed key list on every save, so a key without a UI field would be dropped the
// next time any setting was saved.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

const positiveTokensSchema = z.number().int().positive().nullable();
const ratioSchema = z.number().gt(0).lt(1).nullable();

export const compactionTuningSchema = z.object({
	/**
	 * Output tokens a single request may reserve from the model's window. The catalog's `maxTokens`
	 * is a capability figure, so it is only an upper bound; null uses Kanban's ceiling.
	 */
	outputReserveTokens: positiveTokensSchema,
	/** Share of the compaction trigger a compacted conversation aims to keep. Null uses the default. */
	retentionRatio: ratioSchema,
});
export type CompactionTuning = z.infer<typeof compactionTuningSchema>;

export const DEFAULT_COMPACTION_TUNING: CompactionTuning = {
	outputReserveTokens: null,
	retentionRatio: null,
};

export function resolveCompactionTuningPath(): string {
	const configuredPath = process.env.KANBAN_COMPACTION_TUNING_PATH?.trim();
	if (configuredPath) {
		return resolve(configuredPath);
	}
	return join(homedir(), ".cline", "kanban", "compaction.json");
}

/**
 * Reads the tuning from disk. A missing, corrupt or out-of-range file yields the defaults: this is a
 * prediction aid, and refusing to start a session over it would be far worse than guessing.
 */
export function loadCompactionTuning(path = resolveCompactionTuningPath()): CompactionTuning {
	if (!existsSync(path)) {
		return { ...DEFAULT_COMPACTION_TUNING };
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return { ...DEFAULT_COMPACTION_TUNING };
	}
	const parsed = compactionTuningSchema.partial().safeParse(payload);
	if (!parsed.success) {
		return { ...DEFAULT_COMPACTION_TUNING };
	}
	return {
		outputReserveTokens: parsed.data.outputReserveTokens ?? null,
		retentionRatio: parsed.data.retentionRatio ?? null,
	};
}
